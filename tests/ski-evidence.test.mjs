import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
import {fetchNVEvidence} from '../worker/road-evidence.js';
import {quantitativeSnowfallWindows} from '../worker/observations.js';
import {pushSnapshot} from '../worker/push.js';
import {parseVailSnow} from '../worker/snow.js';
const now='2026-12-29T18:00:00Z';
test('all six Nevada routes separate expired chain notices from live segments and the Kirkwood approach',async()=>{
 const routes=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
 const rows=routes.map((roadway,id)=>({id,roadway,area:'Reno',description:id===5?'Eastlake Blvd':'California border to US-395',lastUpdated:'12/29/26, 8:00 AM',primaryCondition:'Chains Required'}));
 const result=await fetchNVEvidence(async url=>url.includes('RoadConditions')?{data:rows,recordsFiltered:7}:{data:[],recordsFiltered:0},null,Date.parse(now));
 const a=page({now});await a.settle();
 assert.equal(result.groups.length,6);assert.equal(result.approach88.segments.length,1);
 for(const g of result.groups){
  assert.equal(result.coverage.roads[g.route].expired,1);
  assert.doesNotMatch(a.run("nvCoverageText("+JSON.stringify(g)+",false)"),/PT PT/);
  assert.match(a.run('nvCoverageText('+JSON.stringify(g)+',false)'),/0\/1 recently updated.*511 lists 1 earlier/);
  assert.equal(a.run('nvHeadline('+JSON.stringify(g)+',false).tone'),'unavailable');
 }
});
test('delay, buffer and PT cutoffs limit usable time and changing area resets confirmations',async()=>{
 const a=page({now});await a.settle();
 a.run("tripChoices.departure='2026-12-29T06:00';Object.assign(tripBudget,{drive:'120',delay:'30',cross:'90',queue:'10',park:'15',walk:'15',first:'09:00',last:'15:00',exit:'15:30',toCar:'20',transfer:'30',reserve:'15',ticket:'yes'})");
 const run=()=>a.run("skiBudget('2026-12-29',['80'])");
 assert.match(run(),/8:30 AM.*9:10 AM.*2:14 PM.*304 min.*8:00 AM/);
 a.run("tripBudget.delay='400'");assert.match(run(),/No time left/);
 assert.ok(a.run("Number.isNaN(tripInstant('2026-03-08','02:30'))"));
 a.run("tripWorkspaceChange('area','rose')");assert.equal(a.run('tripBudget.ticket'),'');
});
test('known snow after a gap counts as partial, no invented total',()=>{
 const values=[0,2,3].map(i=>({validTime:new Date(Date.parse(now)+21600000*i).toISOString()+'/PT6H',value:25.4}));
 const w=quantitativeSnowfallWindows({updateTime:now,snowfallAmount:{uom:'wmoUnit:mm',values}},Date.parse(now)).windows[0];
 assert.equal(w.inches,null);assert.equal(w.partialInches,1);assert.equal(w.knownInches,3);assert.equal(w.knownHours,18);
});
test('trace and upper bounds survive source parsing and since-close reaches phone snapshots',()=>{
 const r=parseVailSnow('FR.snowReportSettings = {"HideSnowReport":false,"Show12Hr":true,"TwelveHrSnowfallLabel":"Overnight Snowfall","Show24Hr":true,"Show48Hr":true,"Show7Day":true,"BaseDepth":true,"ShowTotalSeasonSnowfall":true};\nFR.snowReportData = {"LastUpdatedText":"Updated December 29, 2026 at 6:56 AM PST","OvernightSnowfall":{"Inches":"T"},"TwentyFourHourSnowfall":{"Inches":"<0.5"}};','northstar');
 assert.equal(r.stations[0].last24,'<0.5');assert.equal(r.stations[0].overnight,'Trace');
 const snapshot=pushSnapshot({kind:'snow',area:'alpine'},{snow:{reports:[{id:'alpine',issuedAt:now,observedAt:now,stations:[{name:'Top',sinceLiftsClosed:7}]}]}},Date.parse(now));
 assert.equal(snapshot['Top Since lifts closed'],'7″');
});
test('shared choices need consent and never include the private map origin',async()=>{
 const a=page({now});await a.settle();
 a.run("tripChoices.origin='Private address'; dayPlan.level='green';dayPlan.arrival='09:30'");
 const url=a.run("dayPlanText('heavenly')").split('#').at(-1);
 assert.ok(!url.includes('Private'));assert.match(url,/green\/09:30$/);
 a.run("dayPlan.level='any';navigate("+JSON.stringify(url)+")");
 assert.equal(a.run('pendingSharedDay.level'),'green');assert.equal(a.run('dayPlan.level'),'any');
});
test('display-only snow qualifiers cannot enter computed rolling totals',async()=>{
 const a=page({now});await a.settle();
 for(const value of ['Trace','<0.5']){
  const w=a.run('pastSnowWindows({last24:'+JSON.stringify(value)+'})[0]');
  assert.equal(w.range,null);assert.ok(w.display.startsWith(value));
 }
});
test('Truckee ski access highlights local checks separately from southern closures',async()=>{
 const a=page({now});await a.settle();
 a.run("roadDisplay=()=>({status:'closure',fetchedAt:new Date().toISOString(),report:'Emerald Bay closed',points:[{name:'Olympic Valley',status:'R-2'}]});roadEvidence=()=>'';roadStatusLabel=()=>'Closed at Emerald Bay'");
 assert.match(a.run("tripRoadMarkup('89',true)"),/Truckee approach · R-2.*south of this approach/);
 assert.doesNotMatch(a.run("tripRoadMarkup('89',false)"),/south of this approach/);
});

test('Plan expands chain code meaning before opening details and summarizes northern checkpoints',async()=>{
 const a=page({now});await a.settle();
 a.run("roadDisplay=()=>({status:'closure',fetchedAt:new Date().toISOString(),report:'Emerald Bay closed',points:[{name:'Olympic Valley',status:'R-2'},{name:'Tahoe City',status:'R-2'}]});roadEvidence=()=>'';roadStatusLabel=()=>'Closed at Emerald Bay'");
 const markup=a.run("tripRoadMarkup('89',true)"),summary=markup.split('</summary>')[0];
 assert.match(summary,/R-2 at 2 checkpoints/);
 assert.match(summary,/Chains required except qualifying AWD\/4WD with snow tires on all four wheels/);
 assert.match(summary,/Carry chains/);assert.match(summary,/towing and truck rules differ/);
 assert.match(summary,/Emerald Bay and Bliss are south of this approach/);
 assert.match(a.run("planChainGuidance('R-1 · R-3')"),/qualifying cars\/light trucks.*all vehicles; no exceptions/);
 assert.equal(a.run("planChainGuidance('No report')"),'');
});
test('a posted cutoff needs a coherent crossing before showing usable ski time',async()=>{
 const a=page({now});await a.settle();
 a.run("tripChoices.departure='2026-12-29T06:00';Object.assign(tripBudget,{drive:'120',delay:'0',closureAt:'08:00',queue:'10',park:'15',walk:'15',first:'09:00',last:'15:00',exit:'15:30',toCar:'20',transfer:'30',reserve:'15'})");
 const run=()=>a.run("skiBudget('2026-12-29',['80'])");
 for(const [cross,reason] of [['',/Closure timing unknown/],['121',/Crossing falls after arrival/],['120',/at or after your entered closure/]]){
  a.run('tripBudget.cross='+JSON.stringify(cross));
  const text=run();assert.match(text,reason);assert.doesNotMatch(text,/maximum ski window|Estimated first ride|before your entered closure/);
 }
 a.run("tripBudget.cross='119'");assert.match(run(),/304 min.*before your entered closure/);
});
test('return budget includes the final leg, honors an earlier planned start and rejects missed deadlines',async()=>{
 const a=page({now});await a.settle();
 a.run("dayPlan.arrival='10:00';Object.assign(tripBudget,{park:'0',walk:'0',first:'09:00',queue:'0',last:'15:00',exit:'15:15',transfer:'20',reserve:'10'})");
 const run=()=>a.run("skiBudget('2026-12-29',[])");
 assert.match(run(),/wait, ride and walk/);assert.doesNotMatch(run(),/maximum ski window/);
 a.run("tripBudget.toCar='45'");assert.match(run(),/2:00 PM.*240 min/);
 a.run("tripBudget.startBack='13:30'");assert.match(run(),/2:45 PM.*210 min/);
 a.run("tripBudget.startBack='14:01'");assert.match(run(),/too late.*After your car deadline/);assert.doesNotMatch(run(),/maximum ski window/);
 a.run("tripBudget.toCar='0';tripBudget.startBack='14:30'");assert.match(run(),/Possible missed.*2:29 PM/);assert.doesNotMatch(run(),/maximum ski window/);
});
