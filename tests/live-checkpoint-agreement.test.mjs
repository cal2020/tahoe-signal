import test from 'node:test';
import assert from 'node:assert/strict';
import {compareCheckpoints,checkLiveCheckpointAgreement,recordInstant} from '../scripts/live-checkpoint-agreement.mjs';
const now=Date.parse('2026-12-31T14:07:05Z');
const source=d=>'https://cwwp2.dot.ca.gov/data/d'+d+'/cc/ccStatusD'+String(d).padStart(2,'0')+'.json';
const roster=[
 [3,'I-80','Drum (Whitmore)','West',39.254250,-120.737360,'R-2'],
 [3,'US-50','Meyers','West',38.849540,-120.025480,'R-2'],
 [10,'SR-88','PINE GROVE','East',38.407900,-120.650300,'R-0'],
 [10,'SR-88','RED CORRAL','West',38.415100,-120.611200,'R-0'],
 [10,'SR-88','CEDAR MILL','East',38.434140,-120.561130,'R-0'],
 [10,'SR-88','BUCKHORN','East',38.445100,-120.531600,'R-0'],
 [10,'SR-88','PAYNESVILLE','West',38.812600,-119.779130,'R-2'],
 [3,'SR-89','Prosser Dam Road - Truckee','North',39.341420,-120.172420,'R-2'],
 [3,'SR-267','Martis Creek','South',39.302809,-120.123446,'R-2'],
 [3,'SR-28','Nevada Stateline','West',39.227059,-120.006496,'R-2'],
 [3,'SR-89','Hobart Mills','North',39.397970,-120.187730,'R-2'],
 [10,'SR-88','6 MILES EO JACKSON','East',38.385300,-120.687600,'R-0']
];
function fixture(){
 const points=[],districtReads=[{district:3,data:{data:[]}},{district:10,data:{data:[]}}];
 roster.forEach(([d,route,name,direction,lat,lon,status],i)=>{
  const id='point-'+i,recordTime={recordDate:'2026-12-31',recordTime:'06:05:02'},issueTime={statusDate:'2026-12-30',statusTime:'07:14:07'},description='source '+status;
  districtReads.find(x=>x.district===d).data.data.push({cc:{index:id,inService:true,location:{route,locationName:name,direction,latitude:lat,longitude:lon},statusData:{status,statusDescription:description,statusTimestamp:issueTime},recordTimestamp:recordTime}});
  if(i<10)points.push({id,route,name,direction,lat,lon,status,description,issueTime:{...issueTime},recordTime:{...recordTime},source:source(d)});
 });
 return {districtReads,app:{points,retrievedAt:new Date(now).toISOString()}};
}
test('independent comparison checks every scoped direction and record, not both excluded endpoints',()=>{
 const {districtReads,app}=fixture(),r=compareCheckpoints(districtReads,app,now);
 assert.equal(r.status,'checkpoint-source-agreement-verified');
 assert.equal(r.matched,10);
 assert.deepEqual(r.routeCounts['SR-88'],{expected:5,matched:5});
 app.points.push({...app.points[7],id:'point-10',name:'Hobart Mills'});
 const result=compareCheckpoints(districtReads,app,now);
 assert.equal(result.status,'checkpoint-source-agreement-incomplete');
 assert.equal(result.extras[0].state,'outside-reviewed-corridor');
});
test('missing Paynesville, same-clock conflicting restrictions, opposite direction, stale or changed clocks fail',()=>{
 for(const [mutate,state] of [
  [a=>a.points.splice(6,1),'missing-app-row'],
  [a=>a.points[6].status='R-0','status-or-issue-mismatch'],
  [a=>a.points[6].direction='East','identity-mismatch'],
  [a=>a.points[6].recordTime.recordTime='06:04:02','different-record-time'],
  [a=>a.points[6].recordTime.recordTime='05:04:02','stale-or-unverified-record'],
  [a=>a.points[6].issueTime.statusDate='2026-12-31','status-or-issue-mismatch'],
  [a=>a.points[6].source=source(3),'identity-mismatch']
 ]){
  const {districtReads,app}=fixture();mutate(app);
  const r=compareCheckpoints(districtReads,app,now);assert.equal(r.status,'checkpoint-source-agreement-incomplete');assert.ok(r.discrepancies.some(x=>x.id==='point-6'&&x.state===state));
 }
});
test('unknown source checkpoint, malformed or absent district and duplicate app IDs cannot pass',()=>{
 const {districtReads,app}=fixture();
 districtReads[1].data.data.push({cc:{...districtReads[1].data.data[0].cc,index:'new',location:{route:'SR-88',locationName:'New checkpoint'}}});
 assert.equal(compareCheckpoints(districtReads,app,now).unclassified.length,1);
 assert.deepEqual(compareCheckpoints(districtReads.slice(0,1),app,now).failedDistricts,[10]);
 app.points.push(app.points[0]);assert.equal(compareCheckpoints(districtReads,app,now).duplicates.length,1);
});
test('local Pacific clock is independent of issue time and invalid/future/stale clock cannot verify',()=>{
 assert.equal(recordInstant({recordDate:'2026-12-31',recordTime:'06:05:02'},now),Date.parse('2026-12-31T14:05:02Z'));
 assert.equal(recordInstant({recordDate:'2026-12-31',recordTime:'05:05:02'},now),null);
 assert.equal(recordInstant({recordDate:'2026-12-31',recordTime:'07:05:02'},now),null);
 assert.equal(recordInstant({recordDate:'2026-12-32',recordTime:'06:05:02'},now),null);
});
test('live runner uses three official/public read-only endpoints',async()=>{
 const {districtReads,app}=fixture(),seen=[];
 const r=await checkLiveCheckpointAgreement({clock:()=>now,fetcher:async(url,options)=>{
  seen.push(url);assert.equal(options.method,undefined);
  const body=url.endsWith('/api/chain-points')?app:districtReads.find(d=>url===source(d.district))?.data;
  return {ok:!!body,json:async()=>body};
 }});
 assert.equal(r.status,'checkpoint-source-agreement-verified');assert.equal(seen.length,3);
});

test('app district retrieval failure is distinct from silently missing a scoped checkpoint',()=>{
 const {districtReads,app}=fixture();app.districts=[{district:3,count:5},{district:10,unavailable:true,count:0}];app.points=app.points.filter(p=>p.source===source(3));
 const result=compareCheckpoints(districtReads,app,now);
 assert.equal(result.status,'checkpoint-source-agreement-incomplete');assert.equal(result.matched,5);assert.ok(result.discrepancies.every(p=>p.state==='app-district-unavailable'));assert.deepEqual(result.appDistricts[1],{district:10,unavailable:true,partial:false,rejected:null,count:0});
 // Contradictory data in an explicitly unavailable district cannot certify it.
 const full=fixture().app;full.districts=app.districts;const contradiction=compareCheckpoints(districtReads,full,now);assert.equal(contradiction.matched,5);assert.equal(contradiction.status,'checkpoint-source-agreement-incomplete');
});

test('clock-only republishing permits one complete retry and retains the original mismatch',async()=>{
 const {districtReads,app}=fixture();let calls=0;
 const old=structuredClone(app);for(const p of old.points)p.recordTime.recordTime='06:04:02';
 const r=await checkLiveCheckpointAgreement({clock:()=>now,fetcher:async(url)=>{
  const attempt=Math.floor(calls++/3),body=url.endsWith('/api/chain-points')?(attempt===0?old:app):districtReads.find(d=>url===source(d.district))?.data;
  return {ok:!!body,json:async()=>body};
 }});
 assert.equal(calls,6);assert.equal(r.status,'checkpoint-source-agreement-verified');assert.equal(r.matched,10);
 assert.equal(r.firstAttempt.matched,0);assert.equal(r.firstAttempt.discrepancies.length,10);
});
test('a restriction mismatch with different record clocks is not a clock-only retry',async()=>{
 const {districtReads,app}=fixture();let calls=0;app.points[6].recordTime.recordTime='06:04:02';app.points[6].status='R-0';
 const r=await checkLiveCheckpointAgreement({clock:()=>now,fetcher:async(url)=>{
  calls++;const body=url.endsWith('/api/chain-points')?app:districtReads.find(d=>url===source(d.district))?.data;
  return {ok:!!body,json:async()=>body};
 }});
 assert.equal(calls,3);assert.equal(r.status,'checkpoint-source-agreement-incomplete');assert.equal(r.discrepancies[0].state,'status-or-issue-mismatch');
});

test('a partial app district cannot certify complete coverage even when every independent scoped row matches',()=>{
 const {districtReads,app}=fixture();
 app.districts=[{district:3,count:5,partial:true,rejected:1},{district:10,count:5}];
 const r=compareCheckpoints(districtReads,app,now);
 assert.equal(r.matched,10);
 assert.equal(r.status,'checkpoint-source-agreement-incomplete');
 assert.equal(r.appDistricts[0].partial,true);assert.equal(r.appDistricts[0].rejected,1);
});
