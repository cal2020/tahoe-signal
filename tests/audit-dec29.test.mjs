// Regression replay of dated December 29 audit examples; no external calls.
// Synthetic clock/inventories; exact historical snippets are labeled. No network or writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const load=p=>import(pathToFileURL(resolve(p)).href);
const {routeStatus,scopedReturnReport}=await load('worker/road-scope.js');
const {reconcileCheckpointStatus,checkpointsVerified}=await load('worker/road-policy.js');
const {summarizeSkiDay}=await load('worker/ski-day.js');
const {stormWindows}=await load('worker/storms.js');
const {page,checkpoints}=await load('tests/page-harness.mjs');
const rows=[];
function check(id,actual,expected,note=''){
 const pass=JSON.stringify(actual)===JSON.stringify(expected);
 test(id,()=>assert.deepEqual(actual,expected,note));
}
const stamp='2026-12-30T01:53:00Z',now=Date.parse(stamp);
const originalNow=Date.now;Date.now=()=>now;
const text='Is closed to westbound single drive axle tractor-semitrailers towing double trailers at Mogul (Washoe Co) - Due to snow\nChains are required on all vehicles except 4-wheel-drive vehicles with snow tires on all 4 wheels from Truckee (Nevada Co) to 2.1 mi east of Baxter (Placer Co)';
check('F01-truck-only',routeStatus(text),'chains','Passenger-car constraint should be chains, with separate truck-only prohibition; never general closure.');
check('F01-template',routeStatus('Is closed (direction) to all tractor-semitrailer combinations at (location) (county) - Due to (reason)'),'report','Unfilled template cannot prove an active restriction.');
const base={id:'88',status:'clear',report:'No traffic restrictions are reported for this area.',fetchedAt:stamp};
const feed={data:checkpoints(stamp,[{route:'SR-88',name:'KIRKWOOD - CARSON SPUR',direction:'West',status:'ROAD CLOSED'},{route:'SR-88',name:'COOK\'S STATION',direction:'East',status:'R-2'}])};
check('F02-ROAD-CLOSED',reconcileCheckpointStatus(base,feed,'SR-88',()=> 'Closure reported',x=>x).status,'closure','Observed official code; synthetic bulletin omits closure.');
check('F02-TTA-known',checkpointsVerified('80',{data:checkpoints(stamp,[{route:'I-80',name:'Truckee',direction:'West',status:'TTA'}])},'I-80'),true,'Observed TTA code; requires mapping to documented vehicle-class restriction, not all clear.');
const sr89={data:checkpoints(stamp,[{route:'SR-89',name:'Emerald Bay',direction:'North',status:'RC'},{route:'SR-89',name:'Bliss State Park',direction:'South',status:'RC'},{route:'SR-89',name:'Tahoe City',direction:'North',status:'R-2'}])};
check('R08-89',reconcileCheckpointStatus({...base,id:'89'},sr89,'SR-89',()=> 'Closure reported',x=>x).status,'closure');
const ca28={data:checkpoints(stamp,['Tahoe City','Lardin Way E','Lardin Way W','State Line'].map(name=>({route:'SR-28',name,direction:'East',status:'R-2'})))};
check('R08-28',reconcileCheckpointStatus({...base,id:'28'},ca28,'SR-28',()=> 'Closure reported',x=>x).status,'chains');
const county='[IN THE SAN FRANCISCO BAY AREA - SOLANO CO]\nA high wind advisory is in effect from the Yolo/Napa Co Line to Reed Ave /in West Sacramento/ - Travel is not recommended for campers, trailers, or permit loads';
check('F07-return-high-wind',scopedReturnReport('80',county).report.includes('high wind advisory'),true,'For return-trip scope, the corridor must retain official downstream advisory. Mountain-only filter may exclude it by design; separate return bulletin needed.');
Date.now=originalNow;
const date='2026-12-29',ids=['kirkwood','heavenly','northstar','alpine','palisades','rose'],den=[12,27,19,13,26,7];
const counts=(a,b)=>({open:a,total:b,percent:Math.round(100*a/b)});
const sample=(id,issuedAt,lifts,trails=null,dateKey=date)=>({id,date:dateKey,issuedAt,observedAt:issuedAt,lifts,trails,held:0,source:'https://example.invalid/fixture'});
const series=[['2026-12-29T18:00:00Z',[9,14,14,7,7,5]],['2026-12-29T19:00:00Z',[9,18,13,6,7,2]]].flatMap(([t,ns])=>ns.map((n,i)=>sample(ids[i],t,counts(n,den[i]))));
let result=summarizeSkiDay(ids.map(id=>({id})),series,now);
check('F08-regional-same-window',result.overall.simultaneous.lifts.lifts.open,56,'The existing label describes sum of local peaks; new metric would be peak combined sample.');
const trail=sample('alpine','2026-12-29T18:00:00Z',null,counts(5,10));
result=summarizeSkiDay([{id:'alpine'}],[trail],now);
check('F08-trail-only',result.overall.trails?.open??null,5);
const past=[sample('heavenly','2027-03-13T18:00:00Z',counts(5,20),null,'2027-03-13'),sample('heavenly','2027-03-14T18:00:00Z',counts(10,20),null,'2027-03-14')];
result=summarizeSkiDay([{id:'heavenly'}],past,Date.parse('2027-03-15T07:30:00Z'));
check('F09-DST',result.overall.date,'2027-03-14');
const historical=[11,11,13,5,6,5],trails=[109,95,91,13,95,null],trailDen=[110,113,105,109,187,null];
result=summarizeSkiDay(ids.map(id=>({id})),ids.map((id,i)=>sample(id,'2026-12-29T00:00:00Z',counts(historical[i],den[i]),trailDen[i]?counts(trails[i],trailDen[i]):null,'2026-12-28')),Date.parse('2026-12-29T02:00:00Z'));
check('R07-lifts',result.overall.lifts?.open??null,51);
check('R07-trails',result.overall.trails?.open??null,403);
const a=page({now:'2026-12-30T01:30:00Z'});await a.settle();
const sampleNv=(minute,stale,status)=>{
 a.clock.now=Date.parse('2026-12-30T01:'+minute+':00Z');const ts=new Date(a.clock.now).toISOString();
 const data={retrievedAt:ts,groups:[{route:'SR-431',segments:[{id:'431-A',segment:'A',status,stale,observedAt:stale?new Date(a.clock.now-3600000).toISOString():ts},{id:'431-B',segment:'B',status:'Dry',stale:false,observedAt:ts}]}]};
 a.run('sampleNevada('+JSON.stringify(data)+')')
};
sampleNv(30,false,'Dry');sampleNv(31,true,'Dry');sampleNv(32,false,'Road Closed');
check('F06-NV-gap',a.run('coverageChanges.length'),1,'Coverage gap must preserve last verified per-segment state for comparisons, not for display.');
check('F06-NV-gap-qualified',a.run('coverageChanges[0].kind'), 'recovery','Two verified readings after a gap are comparable, but cannot establish the transition time.');
check('F06-NV-gap-no-alert',a.run('watchInbox.length'),0,'No ordinary change alert for a recovery comparison.');
const onset='2026-12-29T18:00:00Z',end='2027-01-02T12:00:00Z';
const vals=Array.from({length:15},(_,i)=>({validTime:new Date(Date.parse(onset)+i*21600000).toISOString()+'/PT6H',value:25.4}));
const property={updateTime:'2026-12-29T17:00:00Z',snowfallAmount:{uom:'wmoUnit:mm',values:vals}};
const w=stormWindows(property,{start:onset,end,startVerified:true},Date.parse('2026-12-29T17:30:00Z'));
check('R05-grid-mm',w.full?.inches,15,'Synthetic 15 contiguous six-hour amounts, 25.4mm each.');
const gap=stormWindows({...property,snowfallAmount:{uom:'wmoUnit:mm',values:vals.filter((_,i)=>i!==6)}},{start:onset,end,startVerified:true},Date.parse('2026-12-29T17:30:00Z'));
check('R05-gap',gap.full?.inches??null,null);
test('F03 dated ski closures block parking and plans without implying reopening',()=>{for(const area of ['alpine','palisades','rose']){assert.equal(a.run("dayPlanBasis('"+area+"','2026-12-30').mode"),'shut');assert.equal(a.run("dayPlanPark('"+area+"','"+area+"','2026-12-30').booking"),null);assert.equal(a.run("skiClosure('"+area+"','2026-12-31')"),null)}});
test('F11 same source timestamp keeps both numeric variants',async()=>{
 const {database}=await import('./database.mjs');
 const {archiveSnowHour,withSnowHistory}=await import('../worker/ski-day.js');
 const db=database(),issuedAt='2026-12-29T13:33:00Z';
 const original={id:'kirkwood',source:'https://example.org/kirkwood',issuedAt,observedAt:'2026-12-29T22:00:00Z',stations:[{name:'Mountain',overnight:'7',last24:'7',last48:'7'}]};
 const revised={...original,observedAt:'2026-12-29T23:05:00Z',stations:[{...original.stations[0],overnight:'0'}]};
 await archiveSnowHour(db,{reports:[original],retrievedAt:'2026-12-29T22:00:00Z'},Date.parse('2026-12-29T22:00:00Z'));
 const report=(await withSnowHistory(db,{reports:[revised]},Date.parse('2026-12-29T23:05:00Z'))).reports[0];
 assert.equal(report.stations[0].overnight,'0');
 assert.equal(report.sameStampRevisions[0].stations[0].overnight,'7');
 assert.equal(report.sameStampRevisions[0].issuedAt,issuedAt);db.sql.close();
});
