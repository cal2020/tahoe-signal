import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
import {monitorAPI} from '../worker/monitor.js';
import {latestForecastSweep} from '../worker/forecast-history.js';

const now=Date.now(),at=m=>new Date(now+m*60000).toISOString(),pt=at(0);
test('recent road selection keeps both reported closure and reopening ahead of new lower priority updates and ignores unrelated roads',async()=>{
 const DB=database(),insert=DB.sql.prepare("INSERT INTO road_events(id,road,time,old_status,new_status,report,source,kind) VALUES(?,?,?,?,?,'reported','official','change')");
 for(let i=1;i<=4;i++)insert.run('advisory'+i,'80',at(-i),'report','advisory');
 insert.run('closed','50',at(-25),'report','closure');
 insert.run('reopened','50',at(-20),'closure','report');
 insert.run('unrelated','private',at(-1),'report','closure');
 const d=await (await monitorAPI(new Request('https://example.org/api/monitor/latest'),{DB})).json();
 assert.deepEqual(d.latest.map(x=>x.id),['advisory1','reopened','closed']);
 const p=page({now:pt});await p.settle();
 p.run('state.latestServerEvents='+JSON.stringify(d.latest.map(e=>({id:e.road,serverId:e.id,from:e.old_status,to:e.new_status,time:e.time,text:e.id}))));
 const h=p.run('wxRecent()');
 assert.ok(h.indexOf('reopened')<h.indexOf('closed'));assert.ok(h.indexOf('closed')<h.indexOf('advisory1'));
 assert.match(h,/not a current passage report/);
});
test('partial, nonadjacent or missing NV-88 receipt cannot certify no change in recent output',async()=>{
 const DB=database(),insert=DB.sql.prepare("INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)");
 const a={checkedAt:at(-1),previousCheckedAt:at(-2),report:'Reported restriction',segments:[['id',at(-2),'Westbound · California border to US-395']],incidentsAt:at(-1),status:'report',restrictionsVerified:false,incidentsVerified:true,comparison:'unchanged'};
 insert.run('partial',at(-1.5),pt,'ok',JSON.stringify({changes:0,comparisonComplete:true,coverage:{approach88:a}}));
 const {lastRun}=await (await monitorAPI(new Request('https://example.org/api/monitor/latest'),{DB})).json();
 assert.equal(lastRun.approach88.comparison,'unverified');assert.equal(lastRun.comparisonComplete,false);
 const p=page({now:pt});await p.settle();
 p.run('Object.assign(state,{latestError:false,latestLoading:false,latestCheckedAt:Date.now(),latestObserved:'+JSON.stringify(pt)+',latestStatus:"ok",latestGaps:[],latestChangeCount:0,latestComparisonComplete:true,latestApproach88:'+JSON.stringify(a)+'})');
 assert.match(p.run('recentCheckStatus()'),/Archive coverage incomplete.*NV-88/);
 assert.match(p.run('wxApproach88Receipt()'),/Comparison unverified.*Restrictions unverified/s);
 p.run('state.latestApproach88.restrictionsVerified=true;state.latestApproach88.previousCheckedAt=state.latestApproach88.checkedAt');
 assert.doesNotMatch(p.run('recentCheckStatus()'),/No changes in the verified/);
 assert.match(p.run('wxApproach88Receipt()'),/Comparison unverified/);
 p.run('state.latestApproach88.previousCheckedAt='+JSON.stringify(at(-2)));
 assert.match(p.run('wxApproach88Receipt()'),/No material change/);
});
test('forecast archive is tied to the exact canonical key; bad JSON and foreign keys do not overwrite other areas or office clocks',async()=>{
 const db=database(),put=db.sql.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)');
 const row=(id,band)=>({id,band,state:'ok',gridState:'ok',warningState:'ok',pointState:'ok',checkedAt:pt,issuedAt:at(-60)});
 const discussion=(office,issuedAt)=>({office,checkedAt:pt,issuedAt,summary:'Regional forecast',state:'reported'});
 put.run('forecast-sweep:rose:upper',JSON.stringify({...row('rose','upper'),discussion:discussion('REV',at(30))}),pt);
 put.run('forecast-sweep:kirkwood:base',JSON.stringify(row('kirkwood','base')),pt);
 put.run('forecast-sweep:palisades:upper',JSON.stringify({...row('kirkwood','upper'),discussion:discussion('STO',at(-10))}),pt);
 put.run('forecast-sweep:kirkwood:upper','not json',pt);
 for(let i=0;i<20;i++)put.run('forecast-sweep:foreign:'+i,JSON.stringify(row('palisades','upper')),pt);
 const a=await latestForecastSweep(db,now);
 assert.equal(a.targets.length,18);assert.equal(a.count,2);
 assert.equal(a.targets.find(r=>r.id==='palisades'&&r.band==='upper').receiptIdentityUnverified,true);
 assert.equal(a.targets.find(r=>r.id==='kirkwood'&&r.band==='upper').state,'disputed');
 assert.equal(a.discussions.find(d=>d.office==='REV').state,'time-unverified');
 assert.equal(a.discussionCount,0);
 const p=page({now:pt});await p.settle();
 p.run('state.latestError=false;state.latestForecastSweep='+JSON.stringify({...a,discussions:[discussion('REV',at(-60)),discussion('REV',at(-50)),discussion('STO',at(-60)),discussion('OTHER',at(-60))]}));
 assert.match(p.run('wxDiscussionReceipt()'),/1\/3 current.*duplicate receipts · unverified/s);
 assert.match(p.run('wxDiscussionReceipt()'),/NWS Bay Area \/ Monterey.*missing/);
 assert.doesNotMatch(p.run('wxDiscussionReceipt()'),/OTHER/);
 assert.match(p.run('wxDiscussion()'),/Duplicate office receipts/);
});

test('road gap details surface exact reconciliation reasons rather than clearing a previously listed incident',async()=>{
 const p=page({now:pt});await p.settle();
 p.run('Object.assign(state,{latestError:false,latestObserved:'+JSON.stringify(pt)+',latestGaps:["80"],latestGapSources:{"80":["CHP incidents"]},latestGapDiagnostics:{"80":{priorIncidentCount:1,reconciliation:{"awaiting-second-dispatch-check":1},missingCenters:["TKCC"],bulletinClockConflict:true}}})');
 const h=p.run('wxRoadGaps()');assert.match(h,/1 previously listed incident awaiting reconciliation · not confirmed cleared/);
 assert.match(h,/Waiting for a second independent-in-time dispatch read/);assert.match(h,/Incomplete CHP centers · Truckee/);assert.match(h,/Caltrans bulletin clock conflict · chronology unverified/);
});


test('forecast gap details expose only current scoped warning diagnostics and no arbitrary source text',async()=>{
 const p=page({now:pt});await p.settle();
 const warningCheck={reasons:['active-warning-access-refused','point-listing-unverified','<script>UNTRUSTED</script>'],point:{state:'unavailable',attempts:[{state:'unavailable',transportFailure:'http-status',httpStatus:503},{state:'unavailable',transportFailure:'http-status',httpStatus:403,message:'SECRET'}]}};
 const row={id:'palisades',band:'base',checkedAt:pt,gridState:'ok',warningState:'partial',pointState:'ok',state:'partial',warningCheck};
 p.run('state.latestError=false;state.latestForecastSweep='+JSON.stringify({targets:[row]}));
 let h=p.run('wxHourlyReceipt()');assert.match(h,/Palisades Olympic Valley · Base · grid checked · all hazards incomplete/);assert.match(h,/NWS refused the active-warning request/);assert.match(h,/Point active listing: HTTP 503 → HTTP 403/);assert.match(h,/Incomplete scope is not an all-clear/);assert.doesNotMatch(h,/UNTRUSTED|SECRET/);
 p.run('state.latestForecastSweep.targets[0].checkedAt='+JSON.stringify(at(-31)));assert.doesNotMatch(p.run('wxHourlyReceipt()'),/NWS refused the active-warning request/);
 p.run('state.latestForecastSweep.targets[0].checkedAt='+JSON.stringify(pt)+';state.latestForecastSweep.targets.push(state.latestForecastSweep.targets[0])');assert.doesNotMatch(p.run('wxHourlyReceipt()'),/NWS refused the active-warning request/);
 p.run('state.latestForecastSweep.targets.pop();state.latestForecastSweep.targets[0].receiptIdentityUnverified=true');assert.doesNotMatch(p.run('wxHourlyReceipt()'),/NWS refused the active-warning request/);
});

test('one NV-88 summary identifies the separate missing receipts without listing one corridor twice',async()=>{
 const p=page({now:pt});await p.settle();
 const a={checkedAt:at(-1),previousCheckedAt:at(-2),restrictionsVerified:false,incidentsVerified:true,comparison:'unverified'};
 p.run('Object.assign(state,{latestError:false,latestLoading:false,latestCheckedAt:Date.now(),latestObserved:'+JSON.stringify(pt)+',latestStatus:"partial",latestGaps:["nv:I-580","nv:SR-88"],latestChangeCount:0,latestComparisonComplete:false,latestApproach88:'+JSON.stringify(a)+'})');
 let h=p.run('recentCheckStatus()');
 assert.match(h,/I-580 NV, NV-88 Kirkwood approach \(road listings and approach check\).*Changes may be missing/);
 assert.equal((h.match(/NV-88/g)||[]).length,1);assert.doesNotMatch(h,/SR-88 NV/);
 p.run('state.latestGaps=["nv:I-580"]');
 assert.match(p.run('recentCheckStatus()'),/NV-88 Kirkwood approach \(approach check\)/);
 p.run('state.latestGaps=["nv:SR-88"];state.latestApproach88.restrictionsVerified=true');
 assert.match(p.run('recentCheckStatus()'),/NV-88 Kirkwood approach \(road listings\)/);
 assert.doesNotMatch(p.run('recentCheckStatus()'),/No changes in the verified archive/);
});
