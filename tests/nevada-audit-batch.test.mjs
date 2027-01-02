import test from 'node:test';
import assert from 'node:assert/strict';
import {checkLiveNevadaPublicAudit,readNevadaAuditPause,writeNevadaAuditPause,resolveNevadaAuditPause} from '../scripts/live-nevada-public-audit.mjs';
import {createNevadaAuditSession,nevadaAuditReader,normalizeNevadaAuditPause} from '../scripts/nevada-audit-reader.mjs';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const now=Date.parse('2027-01-01T15:30:00Z');
const routes=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
test('one independent audit session respects real Nevada denial for all scopes, preserves unknown group denominators and still reads the app',async()=>{
 for(const status of [401,403,429,451]){
  const calls=[];
  const reports=await checkLiveNevadaPublicAudit({clock:()=>now,fetcher:async url=>{
   const u=new URL(url);calls.push(u);
   return u.hostname==='ridgepop.com'?{ok:true,json:async()=>({retrievedAt:new Date(now).toISOString(),groups:[]})}:{ok:false,status};
  }});
  assert.equal(reports.length,3);
  const [road,weather,sign]=reports;
  assert.ok(reports.every(r=>r.status!==r.requiredStatus));
  assert.ok(reports.every(r=>r.accessBlocked.httpStatus===status&&r.accessBlocked.checkedAt===new Date(now).toISOString()));
  assert.deepEqual(reports.map(r=>r.publicListRequests),[2,0,0]);
  assert.equal(calls.filter(u=>u.hostname==='www.nvroads.com').length,2);
  assert.equal(calls.filter(u=>u.hostname==='ridgepop.com').length,3);
  assert.equal(calls.filter(u=>u.hostname==='prod-nv.ibi511.com').length,0);
  assert.equal(road.segmentsTotal,null);assert.equal(road.closuresTotal,null);
  for(const route of routes){assert.equal(road.groupCounts[route].listed,null);assert.equal(sign.groups[route].listed,null);assert.equal(sign.groups[route].matched,null);}
  for(const route of routes.slice(0,6)){assert.equal(weather.groupCounts[route].listed,null);assert.equal(weather.groupCounts[route].current,null)}
  assert.equal(sign.matched,null);
  assert.equal(weather.sourceInventoryComplete,false);
  assert.ok([...weather.failures,...sign.failures].every(f=>f.reason==='provider-access-paused'&&f.networkRequested===false&&f.denialCheckedAt===road.accessBlocked.checkedAt));
 }
});
test('independent audit when list access is allowed still queries each distinct official scope',async()=>{
 const calls=[];
 const reports=await checkLiveNevadaPublicAudit({clock:()=>now,fetcher:async url=>{
  const u=new URL(url);calls.push(u);return {ok:true,json:async()=>u.hostname==='ridgepop.com'?{retrievedAt:new Date(now).toISOString(),groups:[]}:{recordsFiltered:0,data:[]}};
 }});
 assert.ok(reports.every(r=>r.accessBlocked===null));
 assert.deepEqual(reports.map(r=>r.publicListRequests),[2,1,10]);
 assert.equal(calls.filter(u=>u.hostname==='www.nvroads.com').length,13);
 assert.equal(calls.filter(u=>u.hostname==='ridgepop.com').length,3);
 assert.equal(reports[0].sourceInventoryComplete.segments,true);
 assert.equal(reports[1].sourceInventoryComplete,true);
 assert.ok(Object.values(reports[2].sourceInventoryComplete).every(Boolean));
 assert.ok(reports.every(r=>r.status!==r.requiredStatus),'empty official data cannot independently verify app coverage');
});
test('independent session limits sign requests in flight while preserving a first denial',async()=>{
 let active=0,max=0,finish;const gate=new Promise(r=>{finish=r});
 const session=createNevadaAuditSession(()=>now),requests=[];
 const a=nevadaAuditReader(async url=>{requests.push(url);active++;max=Math.max(max,active);await gate;active--;return {ok:false,status:403}},session);
 const checks=Array.from({length:12},(_,i)=>a.official('MessageSigns',String(i)));
 await Promise.resolve();assert.equal(active,3);finish();const reports=await Promise.all(checks);
 assert.ok(reports.every(r=>r.rows===null));
 assert.equal(max,3);assert.equal(requests.length,3);assert.equal(a.publicRequests(),3);
 assert.equal(a.failures.filter(f=>f.reason==='provider-access-paused').length,9);
});

test('a real denial receipt survives a separate audit run without either host being retried before Retry-After',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ridgepop-nv-audit-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const file=join(dir,'pause.json'),clock=()=>now;
 assert.equal((await readNevadaAuditPause(file,clock)).state,'no-cached-receipt');
 const session=createNevadaAuditSession(clock),calls=[];
 const fetcher=async url=>{
  const u=new URL(url);calls.push(u.hostname);
  return u.hostname==='ridgepop.com'?{ok:true,json:async()=>({retrievedAt:new Date(now).toISOString(),groups:[]})}:{ok:false,status:403,headers:new Headers({'Retry-After':'7200'})};
 };
 const first=await checkLiveNevadaPublicAudit({clock,fetcher,session});
 const receipt=first[0].accessBlocked;assert.equal(receipt.retryAt,new Date(now+7200000).toISOString());
 assert.equal(receipt.checkedAt,new Date(now).toISOString());assert.equal(await writeNevadaAuditPause(file,session,clock),true);
 const bytes=await readFile(file,'utf8');assert.deepEqual(Object.keys(JSON.parse(bytes)).sort(),['checkedAt','host','httpStatus','path','retryAt']);
 const later=()=>now+60000,loaded=await readNevadaAuditPause(file,later);
 assert.equal(loaded.state,'restored-active');assert.deepEqual(loaded.priorDenial,receipt);
 const secondSession=createNevadaAuditSession(later,loaded);calls.length=0;
 const second=await checkLiveNevadaPublicAudit({clock:later,fetcher,session:secondSession,pauseState:loaded.state});
 assert.deepEqual(calls,['ridgepop.com','ridgepop.com','ridgepop.com']);
 assert.ok(second.every(r=>r.status!==r.requiredStatus&&r.auditPauseState==='restored-active'&&r.publicListRequests===0));
 assert.ok(second.every(r=>r.accessBlocked.checkedAt===receipt.checkedAt&&r.accessBlocked.retryAt===receipt.retryAt));
 assert.ok(second.flatMap(r=>r.failures).every(f=>f.reason==='provider-access-paused'&&f.networkRequested===false&&f.retryAt===receipt.retryAt));
 assert.equal(second[0].segmentsTotal,null);assert.equal(second[1].total,null);assert.equal(second[2].total,null);
 assert.equal(await writeNevadaAuditPause(file,secondSession,later),false);assert.equal(await readFile(file,'utf8'),bytes);
 const expiry=()=>now+7200000,expired=await readNevadaAuditPause(file,expiry);
 assert.equal(expired.state,'restored-expired');
 calls.length=0;const resumed=createNevadaAuditSession(expiry,expired);
 const third=await checkLiveNevadaPublicAudit({clock:expiry,session:resumed,fetcher:async url=>{
  const u=new URL(url);calls.push(u.hostname);return {ok:true,json:async()=>u.hostname==='ridgepop.com'?{retrievedAt:new Date(expiry()).toISOString(),groups:[]}:{recordsFiltered:0,data:[]}};
 }});
 assert.equal(calls.filter(h=>h==='www.nvroads.com').length,13);
 assert.ok(third.every(r=>r.accessBlocked===null));assert.equal(resumed.newDenial(),false);
});
test('Retry-After absolute date may extend a concurrent minimum but never shorten or replace the first refusal receipt',()=>{
 let instant=now;const session=createNevadaAuditSession(()=>instant);
 const failure={host:'www.nvroads.com',path:'/List/GetData/RoadConditions',httpStatus:403};
 const first=session.deny(failure,'1');assert.equal(first.retryAt,new Date(now+1800000).toISOString());
 instant+=1000;
 const extension=new Date(now+10800000).toUTCString();
 const longer=session.deny({host:'www.nvroads.com',path:'/List/GetData/traffic',httpStatus:429},extension);
 assert.equal(longer.retryAt,new Date(now+10800000).toISOString());assert.equal(longer.checkedAt,first.checkedAt);assert.equal(longer.path,first.path);assert.equal(longer.httpStatus,403);
 assert.equal(session.deny(failure,'invalid').retryAt,longer.retryAt);
 for(const bad of [{...first,host:'unrelated.example'},{...first,path:'/List/GetData/invalid'},{...first,httpStatus:'403'},{...first,checkedAt:new Date(now+60000).toISOString()},{...first,retryAt:first.checkedAt}])assert.equal(normalizeNevadaAuditPause(bad,instant),null);
});
test('invalid or unavailable pause restoration stays incomplete without inventing an HTTP denial or independent listing counts',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ridgepop-nv-audit-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const file=join(dir,'pause.json');await writeFile(file,'{"httpStatus":403}');
 const loaded=await readNevadaAuditPause(file,()=>now);assert.equal(loaded.state,'invalid');assert.equal(loaded.pauseStateUnverified,true);
 for(const state of [loaded,{state:'restore-failed',pauseStateUnverified:true}]){
  const calls=[],session=createNevadaAuditSession(()=>now,state);
  const reports=await checkLiveNevadaPublicAudit({clock:()=>now,session,pauseState:state.state,fetcher:async url=>{const u=new URL(url);calls.push(u.hostname);return {ok:true,json:async()=>({retrievedAt:new Date(now).toISOString(),groups:[]})}}});
  assert.deepEqual(calls,['ridgepop.com','ridgepop.com','ridgepop.com']);
  assert.ok(reports.every(r=>r.accessBlocked===null&&r.status!==r.requiredStatus&&r.publicListRequests===0&&r.auditPauseState===state.state));
  assert.ok(reports.flatMap(r=>r.failures).every(f=>f.reason==='provider-pause-state-unverified'&&f.networkRequested===false));
  assert.equal(await writeNevadaAuditPause(file,session,()=>now),false);
 }
});

test('pre-cache historical refusal seed expires naturally and cannot mask a missing restored file',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ridgepop-nv-audit-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const file=join(dir,'pause.json'),seed=join(dir,'seed.json');
 const receipt={host:'www.nvroads.com',path:'/List/GetData/RoadConditions',httpStatus:403,checkedAt:new Date(now).toISOString(),retryAt:new Date(now+1800000).toISOString()};
 await writeFile(seed,JSON.stringify({...receipt,evidence:'historical log'}));
 const active=await resolveNevadaAuditPause({file,seed,clock:()=>now+1000});
 assert.equal(active.state,'historical-seed-active');assert.deepEqual(active.priorDenial,receipt);
 const session=createNevadaAuditSession(()=>now+1000,active);assert.deepEqual(session.blocked(),receipt);assert.equal(session.newDenial(),false);
 const expired=await resolveNevadaAuditPause({file,seed,clock:()=>now+1800000});assert.equal(expired.state,'historical-seed-expired');assert.equal(createNevadaAuditSession(()=>now+1800000,expired).blocked(),null);
 const missing=await resolveNevadaAuditPause({file,seed,cacheExpected:true,clock:()=>now+1000});assert.equal(missing.state,'restored-file-missing');assert.equal(missing.pauseStateUnverified,true);
 const newest={...receipt,checkedAt:new Date(now+2000).toISOString(),retryAt:new Date(now+1802000).toISOString()};await writeFile(file,JSON.stringify(newest));
 const restored=await resolveNevadaAuditPause({file,seed,cacheExpected:true,clock:()=>now+3000});assert.equal(restored.state,'restored-active');assert.deepEqual(restored.priorDenial,newest);
});
