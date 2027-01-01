import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain,mountain} from './page-harness.mjs';
const now='2027-01-16T16:00:00Z',day='2027-01-16',next='2027-01-17T18:00:00Z',q=JSON.stringify;
const forecast={reports:[{id:'heavenly',name:'Heavenly',source:'https://forecast.weather.gov/MapClick.php?lat=38.9&lon=-119.9',forecastSource:'https://api.weather.gov/gridpoints/REV/20,30/forecast',issuedAt:'2027-01-16T14:00:00Z',generatedAt:'2027-01-16T14:01:00Z',office:'REV',x:20,y:30,gridElevationFt:8500,periods:[{name:'Saturday',startTime:'2027-01-16T16:00:00Z',endTime:'2027-01-17T00:00:00Z',temperature:30,temperatureUnit:'F',windDirection:'SW',windSpeed:'10 mph',shortForecast:'Snow',detailedForecast:'New snow accumulation of 1 to 3 inches possible.'}]}]};
async function setup(){
 const p=page({now,forecast});await p.settle();
 const r=mountain(p.run,'heavenly',{'*':'Scheduled'},{now:Date.parse(now)});
 p.run("Object.assign(tripChoices,{area:'heavenly',base:'ca',approach:'west',origin:'123 Private Street',parkingTarget:'987 Private Lot',departure:'2027-01-16T07:00'});dayPlan.pick='2027-01-16';dayPlanSeen={};liftView.reports.heavenly="+q(r)+";supplementalState.forecast={data:"+q(forecast)+",at:Date.now()};state.roads=[{id:'50',status:'chains',report:'R-2 at Echo Summit',fetchedAt:new Date().toISOString()}]");
 const receipt=plain(p.run("decisionReceipt('heavenly','ca','2027-01-16',['50','SR-207'],tripSelectedParking('heavenly','ca','2027-01-16'),dayPlanWeather('heavenly','2027-01-16'),dayPlanBasis('heavenly','2027-01-16'),displayLiftReport('heavenly'),'Original displayed plan','Road checks')"));
 return {p,r,receipt};
}
test('W20 saved receipt freezes the selected date, exact narrative period, build, lift report and corridor without private addresses',async()=>{
 const {p,receipt}=await setup();
 assert.equal(receipt.capturedAt,new Date(now).toISOString());assert.equal(receipt.build,p.run('ridgepopPageBuild'));assert.equal(receipt.day,day);assert.equal(receipt.departure,'07:00');
 assert.equal(receipt.weather.grid,'REV/20,30');assert.equal(receipt.weather.elevation,8500);assert.equal(receipt.weather.period.startTime,now);assert.match(receipt.weather.period.detailedForecast,/1 to 3 inches/);
 assert.equal(receipt.operations.mode,'planned');assert.equal(receipt.operations.lifts[0].status,'Scheduled');assert.match(receipt.roads[0].report,/R-2/);assert.doesNotMatch(q(receipt),/Private Street|Private Lot|google.com\/maps/);
 receipt.parking.checked='2027-01-15';
 const old=q(receipt);
 p.run("liftView.reports.heavenly.lifts[0].status='Hold';supplementalState.forecast.data.reports[0].periods[0].detailedForecast='Changed';dayPlan.pick='2027-01-17'");
 const html=p.run("decisionReceiptMarkup({receipt:"+old+",at:Date.now(),legs:['50'],text:'Original displayed plan'},['80'])");
 assert.match(html,/2027-01-15 · date only/);assert.match(html,/Original displayed plan/);assert.match(html,/Forecast period Saturday/);assert.match(html,/1 to 3 inches/);assert.match(html,/published plan/);assert.doesNotMatch(html,/Changed|Private Street/);assert.equal(q(receipt),old);
 assert.match(p.run("decisionReceiptMarkup({at:Date.now(),legs:['50'],text:'Old text'},['50'])"),/Legacy summary only/);
 const markup=p.run("decisionPanel('heavenly','ca','2027-01-16',['50'],tripSelectedParking('heavenly','ca','2027-01-16'),dayPlanWeather('heavenly','2027-01-16'),dayPlanBasis('heavenly','2027-01-16'),displayLiftReport('heavenly'))");
 assert.match(markup,/data-decision-receipt=/);
});
test('W20 later matching date observations distinguish a reported hold and changed lift, disputed snowfall and later source publication; incomplete road review is not clearance',async()=>{
 const {p,r,receipt}=await setup();const issued='2027-01-16T20:00:00Z',observed='2027-01-16T20:05:00Z';
 const inventory=r.lifts.map((l,i)=>({...l,status:i===0?'Hold':'Open'})),sample={date:day,source:r.source,issuedAt:issued,observedAt:observed,lifts:{open:inventory.length-1,total:inventory.length},held:1,rawOperations:{state:'reported',inventory}};
 const lift={reports:[{...r,issuedAt:'2027-01-17T16:00:00Z',observedAt:next,skiDay:{date:day,high:sample,latest:sample}}],closures:[{date:day,areas:['heavenly'],status:'closed',source:'https://x.test/notice',text:'Dated notice',issuedAt:issued}]};
 const snow={reports:[{id:'heavenly',source:'https://x.test/snow',issuedAt:issued,observedAt:observed,stations:[{name:'Summit',elevationFt:10000,last24:'4',overnight:'2'}],sameStampRevisions:[{issuedAt:issued,stations:[{name:'Summit',elevationFt:10000,last24:'7'}]}]}]};
 const roads=[{id:'50',data:{since:now,until:observed,truncated:true,coverage:{roads:[{road:'50',coveredMs:3600000,unknownMs:3600000}]},events:[{id:'a',road:'50',time:observed,published:issued,kind:'change',new_status:'closure',report:'Echo closure',source:'https://roads.dot.ca.gov/'},{id:'b',road:'50',time:observed,published:'2027-01-16T15:00:00Z',kind:'change',new_status:'chains',report:'Earlier bulletin',source:'https://roads.dot.ca.gov/'},{id:'bad',road:'80',time:observed,kind:'change'}]}},{id:'SR-207',data:null}];
 const result=plain(p.run("decisionOutcome("+[receipt,lift,snow,roads,Date.parse(next)].map(q).join(',')+")"));
 assert.equal(result.ops.length,2);assert.equal(result.changed[0].after,'Hold');assert.equal(result.notices.length,1);assert.equal(result.snow[0].stations[0].values.last24,'Disputed');assert.equal(result.events.length,2);assert.equal(result.events[0].timing,'Later-issued update');assert.match(result.events[1].timing,/cause not established/);
 const html=p.run('decisionOutcomeMarkup('+q(receipt)+','+q(result)+')');
 assert.match(html,/Scheduled → Hold/);assert.match(html,/Forecast accuracy not scored/);assert.match(html,/truncated/);assert.match(html,/SR-207 · Archive unavailable/);assert.match(html,/No independent proof of an app error/);assert.match(html,/Dated notice/);assert.match(html,/Last 24h: Disputed/);
});
test('W20 rejects stale unrelated dates, unobserved or different-source samples and empty history; failed forecast never becomes a saved numerical prediction',async()=>{
 const {p,r,receipt}=await setup();
 const result=plain(p.run("decisionOutcome("+[receipt,{reports:[{...r,issuedAt:'2027-01-15T16:00:00Z',observedAt:next}]},{reports:[{id:'heavenly',source:'https://x.test/snow',issuedAt:'2027-01-17T16:00:00Z',observedAt:next,stations:[{name:'Summit',last24:'12'}]}]},[{id:'50',data:null}],Date.parse(next)].map(q).join(',')+")"));
 assert.equal(result.ops.length,0);assert.equal(result.snow.length,0);assert.equal(result.events.length,0);
 let html=p.run('decisionOutcomeMarkup('+q(receipt)+','+q(result)+')');assert.match(html,/No qualifying later operations sample/);assert.match(html,/not proof of clear roads/);
 p.run("supplementalState.forecast.failed=true");const failed=plain(p.run("decisionReceipt('heavenly','ca','2027-01-16',[],tripSelectedParking('heavenly','ca','2027-01-16'),dayPlanWeather('heavenly','2027-01-16'),dayPlanBasis('heavenly','2027-01-16'),displayLiftReport('heavenly'),'summary','')"));
 assert.equal(failed.weather.period,null);assert.match(failed.weather.text,/refresh failed/);
});

test('W20 saved receipt does not identify stale, missing, conflicting or superseded Nevada segments as current',async()=>{
 const {p}=await setup();
 const fresh={id:'a',segment:'Stateline – Kingsbury',direction:'Eastbound',status:'Chains required',secondary:[],observedAt:now,sourceStale:false};
 const variants=[{...fresh,observedAt:'2027-01-16T14:00:00Z'},{...fresh,status:'No Report'},{...fresh,sourceConflict:['Chains required','Closure notice']},{...fresh,missingFromLatest:true},{...fresh,supersededBy:'b'}];
 const capture=rows=>{
  p.run("supplementalState.nevada={data:"+q({retrievedAt:now,groups:[{route:'SR-207',segments:rows,incidentsAt:now,incidents:[]}]})+"}");
  return plain(p.run("decisionReceipt('heavenly','ca','2027-01-16',['50','SR-207'],tripSelectedParking('heavenly','ca','2027-01-16'),dayPlanWeather('heavenly','2027-01-16'),dayPlanBasis('heavenly','2027-01-16'),displayLiftReport('heavenly'),'Original plan','Road checks')"));
 };
 for(const row of variants){
  const r=capture([row]);assert.equal(r.roads[1].current,false);assert.equal(r.roads[1].evidence.recent,0);assert.equal(r.roads[1].evidence.segments[0].recent,false);
 }
 const mixed=capture([fresh,{...variants[0],id:'b',direction:'Westbound'}]);assert.equal(mixed.roads[1].current,false);assert.equal(mixed.roads[1].evidence.recent,1);
 const html=p.run("decisionReceiptMarkup({receipt:"+q(mixed)+",at:Date.now(),legs:['50','SR-207'],text:'Original plan'},['50'])");
 assert.match(html,/Saved decision \(unchanged\)/);assert.match(html,/1 of 2 listed segments qualified/);assert.match(html,/Incomplete or unverified road evidence/);assert.match(html,/Eastbound/);assert.match(html,/Westbound/);assert.match(html,/Older, conflicting or unverified/);assert.match(html,/Parking shown/);assert.match(html,/Source retrieval/);assert.match(html,/Captured highway report/);
 const oldClear=capture([{...fresh,status:'No restrictions',observedAt:null}]);assert.doesNotMatch(q(oldClear),/No restrictions/);assert.match(oldClear.roads[1].evidence.segments[0].status,/clear condition not verified/);
 const current=capture([fresh]);assert.equal(current.roads[1].current,true);
 p.run("supplementalState.nevada.data.groups[0].missingStretches=['other stretch']");
 const gap=plain(p.run("decisionNvRoadEvidence(supplementalState.nevada.data.groups[0],false)"));
 assert.equal(gap.restrictionsComplete,false);assert.equal(gap.missing,1);
 p.run("supplementalState.nevada.data.groups[0].incidentsAt='2027-01-16T14:00:00Z'");
 assert.equal(p.run("decisionNvRoadEvidence(supplementalState.nevada.data.groups[0],false).incidentsQualified"),false);
 delete current.roads[1].evidence;
 assert.match(p.run("decisionReceiptMarkup({receipt:"+q(current)+",at:Date.now(),legs:['SR-207'],text:'Original plan'},['SR-207'])"),/Legacy receipt · contemporaneous freshness not independently established/);
});
test('W20 later review discloses requested roads omitted from the bounded archive lookup',async()=>{
 const {p,receipt}=await setup();const result=plain(p.run("decisionOutcome("+[receipt,null,null,[{id:'50',data:null}],Date.parse(next)].map(q).join(',')+")"));
 assert.equal(result.coverage.find(c=>c.id==='SR-207').reason,'Not checked in this later review');
 assert.match(p.run('decisionOutcomeMarkup('+q(receipt)+','+q(result)+')'),/SR-207 · Archive unavailable · Not checked in this later review/);
});
