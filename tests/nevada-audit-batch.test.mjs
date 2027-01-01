import test from 'node:test';
import assert from 'node:assert/strict';
import {checkLiveNevadaPublicAudit} from '../scripts/live-nevada-public-audit.mjs';
import {createNevadaAuditSession,nevadaAuditReader} from '../scripts/nevada-audit-reader.mjs';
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
