import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchNVEvidence,parseNVEvents} from '../worker/road-evidence.js';
import {page} from './page-harness.mjs';
import {database} from './database.mjs';
const now=Date.parse('2026-12-30T18:00:00Z'),stamp=new Date(now).toISOString(),pt='12/30/26, 9:55 AM';
const event=(id,roadwayName,locationDescription,extra={})=>({DT_RowId:String(id),region:'Reno',state:'Nevada',roadwayName,direction:'Westbound',locationDescription,laneDescription:'All Lanes Closed',description:'Road closed near '+locationDescription,eventSubType:'roadClosure',layerName:'Closures',isFullClosure:true,lastUpdated:pt,startDate:'12/30/26, 9:50 AM',latitude:38.84,longitude:-119.76,...extra});
const sr88=event(700,'SR-88','Mottsville Lane'),rose=event(701,'SR-431','Mt Rose Summit',{isFullClosure:false,laneDescription:'1 Lane Closed'});
const mock=(traffic,rows=[])=>async url=>{
 const kind=new URL(url).pathname.split('/').at(-1);
 if(kind==='traffic'&&traffic===null)throw Error('traffic list offline');
 const data=kind==='traffic'?traffic:kind==='RoadConditions'?rows:[];
 return {recordsFiltered:data.length,data};
};
test('Nevada SR-88 incident is independently reported for the Kirkwood approach even without a current segment report',async()=>{
 const d=await fetchNVEvidence(mock([sr88]),null,now);
 assert.equal(d.groups.length,6);assert.equal(d.approach88.incidentsAt,stamp);
 assert.equal(d.approach88.incidents[0].fullClosure,true);
 assert.equal(d.coverage.incidents.current,1);
 assert.equal(parseNVEvents([{...sr88,state:'California'}],now).length,0);
 assert.equal(parseNVEvents([{...sr88,roadwayName:'NV-88'}],now)[0].route,'SR-88');
 const a=page({now:stamp});await a.settle();a.run('supplementalState.nevada={data:'+JSON.stringify(d)+'}');
 assert.match(a.run("tripRoadGate(['SR-88'],'kirkwood')"),/^Closure or hold reported on SR-88 NV.*Unverified coverage/s);
 assert.match(a.run("tripRoadMarkup('SR-88')"),/Closure notice.*Mottsville Lane/s);
});
test('the public Nevada traffic list retains a previously current event as unverified when lost or omitted, never as active',async()=>{
 const db=database();await fetchNVEvidence(mock([sr88,rose]),db,now);
 for(const traffic of [null,[]]){
  const d=await fetchNVEvidence(mock(traffic),db,now+60000);
  assert.equal(d.approach88.incidents.length,0);assert.equal(d.approach88.previousIncidents.length,1);
  assert.equal(d.approach88.previousIncidents[0].observedAt,'2026-12-30T17:55:00.000Z');
  assert.equal(d.approach88.previousIncidents[0].stale,true);
  assert.equal(d.coverage.incidents.current,0);
  const a=page({now:new Date(now+60000).toISOString()});await a.settle();a.run('supplementalState.nevada={data:'+JSON.stringify(d)+'}');
  assert.doesNotMatch(a.run("tripRoadGate(['SR-88'],'kirkwood')"),/^Closure or hold reported/);
  assert.match(a.run("tripRoadMarkup('SR-88')"),/Earlier traffic listing.*Mottsville Lane/is);
 }
 const d=await fetchNVEvidence(mock([sr88]),db,now+120000);
 assert.equal(d.approach88.previousIncidents.length,0);
});
test('Nevada-only Plan shows the selected current event and no other state or corridor incidents without opening road details',async()=>{
 const d=await fetchNVEvidence(mock([sr88,rose]),null,now);
 const a=page({now:stamp});await a.settle();
 a.run("tripChoices.area='rose';tripChoices.base='main';useTripOrigin('Reno');supplementalState.nevada={data:"+JSON.stringify(d)+"};renderChpPanels(null,true)");
 const panel=()=>a.elements.get('returnIncidents').innerHTML;
 assert.match(panel(),/Trip incidents · Nevada/);assert.match(panel(),/No California corridors in the selected approach/);
 assert.match(panel(),/Westbound.*Mt Rose Summit.*Nevada 511 source/s);
 assert.doesNotMatch(panel(),/Mottsville Lane|CHP feed unavailable|No matching incidents in the available reports/);
 assert.match(panel(),/not an all-clear/i);
 a.run("tripChoices.area='kirkwood';tripChoices.base='timber';renderChpPanels(null,true)");
 assert.match(panel(),/Trip incidents · California/);assert.match(panel(),/Trip incidents · Nevada/);assert.match(panel(),/Mottsville Lane/);
 assert.doesNotMatch(panel(),/Mt Rose Summit/);
});
test('missing Nevada traffic coverage and older closure are explicitly unverified in the main trip panel',async()=>{
 const db=database();await fetchNVEvidence(mock([sr88]),db,now);
 const d=await fetchNVEvidence(mock(null),db,now+60000),a=page({now:new Date(now+60000).toISOString()});await a.settle();
 a.run("tripChoices.area='kirkwood';tripChoices.base='timber';useTripOrigin('Carson City');supplementalState.nevada={data:"+JSON.stringify(d)+"};renderChpPanels(null,true)");
 const panel=a.elements.get('returnIncidents').innerHTML;
 assert.match(panel,/Traffic list unavailable or stale.*NV-88/s);
 assert.match(panel,/Earlier traffic listing.*current impact unknown.*Mottsville Lane/is);
 assert.doesNotMatch(panel,/No recently updated traffic events returned/);
});

test('in-page fallback retains source-dated event during a shared history gap, but never upgrades a stale event or duplicates a current listing',async()=>{
 const prior=await fetchNVEvidence(mock([sr88,rose]),null,now);
 const next=await fetchNVEvidence(mock([]),null,now+60000);
 const a=page({now:new Date(now+60000).toISOString()});await a.settle();
 a.run("window.oldNv="+JSON.stringify(prior)+";window.newNv="+JSON.stringify(next)+";retainNvEventContext(window.newNv,window.oldNv)");
 assert.equal(a.run('window.newNv.approach88.previousIncidents.length'),1);
 assert.equal(a.run('window.newNv.approach88.previousIncidents[0].stale'),true);
 assert.equal(a.run('nvActiveEvents(window.newNv.approach88,false).length'),0);
 a.run("window.newNv.approach88.incidents=window.oldNv.approach88.incidents;retainNvEventContext(window.newNv,window.oldNv)");
 assert.equal(a.run('window.newNv.approach88.previousIncidents.length'),0);
 a.run("window.oldNv.approach88.incidents[0].stale=true;window.newNv.approach88.incidents=[];retainNvEventContext(window.newNv,window.oldNv)");
 assert.equal(a.run('window.newNv.approach88.previousIncidents.length'),0);
});

test('vehicle-specific and shoulder closures cannot suppress an independent full blockage',()=>{
 const parse=(description,laneDescription='')=>parseNVEvents([event(711,'I-80','Cabela Dr',{description,laneDescription})],now)[0];
 const truck=parse('Road closed to high-profile vehicles near Verdi.');
 assert.equal(truck.vehicleOnly,true);assert.equal(truck.fullClosure,false);
 assert.equal(parse('Closed to trucks. Highway closed at Verdi.').fullClosure,true);
 assert.equal(parse('Road closed to all traffic except trucks').fullClosure,true);
 for(const s of ['Closed to vehicles over 10,000 lbs','Closed to all vehicles towing trailers']){assert.equal(parse(s).vehicleOnly,true);assert.equal(parse(s).fullClosure,false)}
 assert.equal(parse('Road closed to trucks','All lanes blocked, shoulder open').fullClosure,true);
 assert.equal(parse('Shoulder closed','Right shoulder closed').fullClosure,false);
 assert.equal(parse('All lanes reopened').fullClosure,false);
});
