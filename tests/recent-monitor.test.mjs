import test from 'node:test';
import assert from 'node:assert/strict';
import {monitorAPI} from '../worker/monitor.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
test('a burst of highway updates cannot displace resort changes or expose private run details',async()=>{
 const DB=database(),at=n=>new Date(Date.now()-60000*n).toISOString();
 const event=DB.sql.prepare("INSERT INTO road_events(id,road,time,new_status,report,source,kind) VALUES(?,?,?,'advisory','check','source',?)");
 for(let i=1;i<=5;i++)event.run('road'+i,'80',at(i),'change');
 event.run('lift','resort:rose',at(6),'lift-change');
 event.run('old','resort:rose',at(190),'lift-change');
 event.run('initial','resort:rose',at(2),'lift-baseline');
 const run=DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)');
 run.run('one',at(3),at(2),'partial',JSON.stringify({changes:0,comparisonComplete:true,unavailableRoads:['nv:I-80','private'],incomplete:['nv:I-80','50'],resorts:{failed:['northstar:operations','private']},other:'private'}));
 run.run('two',at(1),null,'running','private');
 const d=await (await monitorAPI(new Request('https://example.org/api/monitor/latest'),{DB})).json();
 assert.deepEqual(d.latest.map(e=>e.id),['road1','road2','road3','lift']);
 assert.deepEqual(d.lastRun.gaps,['50','nv:I-80']);assert.equal(d.lastRun.status,'partial');
 assert.deepEqual(d.lastRun.resortGaps,['northstar:operations']);assert.equal(d.lastRun.changes,0);assert.equal(d.lastRun.comparisonComplete,false);
 assert.doesNotMatch(JSON.stringify(d),/private/);
});
test('a completed receipt only certifies zero changes when explicitly comparable; old receipts are unknown',async()=>{
 const DB=database(),at=n=>new Date(Date.now()-60000*n).toISOString();
 const run=DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)');
 const read=async()=> (await (await monitorAPI(new Request('https://example.org/api/monitor/latest'),{DB})).json()).lastRun;
 run.run('legacy',at(5),at(4),'ok',JSON.stringify({changes:0}));
 assert.equal((await read()).comparisonComplete,false);
 run.run('verified',at(3),at(2),'ok',JSON.stringify({changes:0,comparisonComplete:true,resorts:{failed:[]}}));
 assert.equal((await read()).comparisonComplete,true);
 run.run('malformed',at(1),at(0),'ok',JSON.stringify({changes:null,comparisonComplete:true}));
 assert.equal((await read()).comparisonComplete,false);assert.equal((await read()).changes,null);
});
test('zero archived changes does not mean unchanged if a source or baseline is missing',async()=>{
 const p=page({now:'2026-12-31T04:00:00Z'});await p.settle();
 p.run("Object.assign(state,{latestError:false,latestLoading:false,latestCheckedAt:Date.now(),latestObserved:new Date().toISOString(),latestStatus:'partial',latestGaps:['nv:I-80'],latestResortGaps:['northstar:operations'],latestChangeCount:0,latestComparisonComplete:false,latestServerEvents:[]})");
 let html=p.run('wxRecent()');assert.match(html,/Northstar operations.*0 changes recorded.*Changes may be missing/);assert.doesNotMatch(html,/No changes in the verified/);
 p.run("Object.assign(state,{latestStatus:'ok',latestGaps:[],latestResortGaps:[]})");
 html=p.run('wxRecent()');assert.match(html,/Complete comparison not verified/);assert.doesNotMatch(html,/No changes in the verified/);
 p.run('state.latestComparisonComplete=true');html=p.run('wxRecent()');assert.match(html,/No changes in the verified archive comparison/);assert.match(html,/four resort feeds.*Separate hourly snow and lift source checks cover all six ski areas/);
 p.run('state.latestError=true');assert.doesNotMatch(p.run('wxRecent()'),/No changes in the verified/);
});
test('missing coverage remains visible with events and after a failed refresh',async()=>{
 const p=page({now:'2026-12-31T04:00:00Z'});await p.settle();
 p.run("Object.assign(state,{latestError:false,latestLoading:false,latestCheckedAt:Date.now(),latestObserved:new Date().toISOString(),latestStatus:'partial',latestGaps:['nv:I-80','50'],latestServerEvents:[{serverId:'a',text:'Wind advisory',time:new Date().toISOString()}]})");
 assert.match(p.run('wxRecent()'),/coverage incomplete.*I-80 NV, US-50 CA.*Wind advisory/);
 p.run('state.latestError=true');assert.match(p.run('wxRecent()'),/could not be checked.*Previous.*Wind advisory/);
});
test('partial runs group missing sources by corridor without exposing provider payloads',async()=>{
 const DB=database(),t=new Date().toISOString();
 const detail={changes:0,incomplete:['nv:SR-431','nv:I-80','50','return:50'],coverage:{byRoad:{
  'nv:SR-431':{restrictionsIncomplete:true,incidentCovered:true},
  'nv:I-80':{restrictionsIncomplete:true,incidentCovered:false},
  '50':{pointsVerified:false,bulletinAt:null,chpCovered:false,chpMissing:['private']},
  'return:50':{chpCovered:false},private:{chpCovered:false}
 }}};
 DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)').run('gap',t,t,'partial',JSON.stringify(detail));
 const {lastRun}=await (await monitorAPI(new Request('https://example.org/api/monitor/latest'),{DB})).json();
 assert.deepEqual(lastRun.gapSources['50'],['Caltrans bulletin','QuickMap checkpoints','CHP incidents']);
 assert.doesNotMatch(JSON.stringify(lastRun),/private/);
 const p=page({now:t});await p.settle();
 p.run('Object.assign(state,{latestError:false,latestObserved:new Date().toISOString(),latestGaps:'+JSON.stringify(lastRun.gaps)+',latestGapSources:'+JSON.stringify(lastRun.gapSources)+'})');
 const html=p.run('wxRoadGaps()');
 assert.match(html,/Nevada 511 restrictions · I-80, SR-431/);
 assert.match(html,/Nevada 511 incidents · I-80</);
 assert.match(html,/CHP incidents · US-50, Valley US-50/);
 p.run('state.latestError=true');assert.equal(p.run('wxRoadGaps()'),'');
});

test('latest background road receipt and trip displays retain bounded CHP failure and alternate freshness evidence',async()=>{
 const DB=database(),t=new Date().toISOString(),older=new Date(Date.parse(t)-16*60000).toISOString();
 const coverage={byRoad:{'80':{chpCovered:false},'return:80':{chpCovered:false}},chpAt:t,centers:[
  {center:'TKCC',status:'unknown',reason:'CHP HTTP 500',mobileCheck:{httpStatus:500,transportFailure:'http-status',checkedAt:t,attempts:1,raw:'private'}},
  {center:'SACC',status:'unknown',reason:'CHP HTTP 500',mobileCheck:{httpStatus:500,transportFailure:'http-status',checkedAt:t,attempts:1}},
  {center:'foreign',name:'private'}],
  chpDispatchCheck:{state:'stale',reason:'Stale Last-Modified header',lastModified:older,responseDate:t,checkedAt:t,raw:'private',attempts:2,firstAttempt:{state:'unavailable',transportFailure:'timeout',checkedAt:new Date(Date.parse(t)-7000).toISOString(),raw:'private'}}};
 DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)').run('chp-gap',t,t,'partial',JSON.stringify({changes:0,incomplete:['80','return:80'],coverage}));
 const {lastRun}=await (await monitorAPI(new Request('https://example.org/api/monitor/latest'),{DB})).json();
 assert.equal(lastRun.chpCheck.dispatchCheck.lastModified,older);assert.equal(lastRun.chpCheck.coverage.length,2);
 assert.equal(lastRun.chpCheck.dispatchCheck.firstAttempt.transportFailure,'timeout');
 assert.doesNotMatch(JSON.stringify(lastRun.chpCheck),/private/);assert.equal(lastRun.comparisonComplete,false);
 const p=page({now:t});await p.settle();
 p.run('Object.assign(state,{latestError:false,latestObserved:new Date().toISOString(),latestGaps:'+JSON.stringify(lastRun.gaps)+',latestGapSources:'+JSON.stringify(lastRun.gapSources)+',latestChpCheck:'+JSON.stringify(lastRun.chpCheck)+',chp:'+JSON.stringify({...lastRun.chpCheck,incidents:[],partial:true,unavailable:true})+'})');
 for(const html of [p.run('wxRoadGaps()'),p.run('returnValleyIncidents()')]){
  assert.match(html,/Truckee.*HTTP 500/);assert.match(html,/Official dispatch XML.*stale · not used.*Last-Modified.*PT/s);assert.match(html,/First attempt.*timed? ?out|First attempt.*timeout/i);assert.doesNotMatch(html,/No listed westbound|No matching incidents/);
 }
});
