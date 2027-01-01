import test from 'node:test';
import assert from 'node:assert/strict';
import {checkRelayArchives} from '../scripts/live-relay-archive.mjs';
const now=Date.parse('2027-01-01T12:00:00Z'),clock=()=>now;
const old='From test Thu Dec 31 19:00:00 2026\nDate: Thu, 31 Dec 2026 19:00:00 -0800\nMessage-ID: <one@source.invalid>\n\nParking report\n';
const current='From test Fri Jan 1 02:00:00 2027\nDate: Fri, 1 Jan 2027 02:00:00 -0800\nMessage-ID: <two@source.invalid>\n\nLift report\n';
test('independent relay check records prior-month history but never repairs missing current archive',async()=>{
 const calls=[];
 const f=async (url,opts)=>{calls.push({url,opts});return url.endsWith('December.txt')?{ok:true,text:async()=>old}:url.includes('hvconditions')?{ok:false,status:404}:{ok:true,text:async()=>current}};
 const r=await checkRelayArchives({clock,fetcher:f});
 assert.equal(r.status,'relay-current-month-coverage-incomplete');assert.equal(r.verified,1);
 assert.equal(r.resorts[0].current.httpStatus,404);assert.equal(r.resorts[0].previousArchive.latestPublishedAt,'2027-01-01T03:00:00.000Z');
 assert.equal(r.resorts[1].current.latestPublishedAt,'2027-01-01T10:00:00.000Z');assert.equal(r.resorts[1].previousArchive,undefined);
 assert.equal(calls.length,3);assert.ok(calls.every(x=>x.opts.cache==='no-store'));assert.doesNotMatch(JSON.stringify(r),/Parking report|Lift report/);
});
test('independent relay check does not bypass access denial or throttle or use a malformed month archive as evidence',async()=>{
 for(const status of [403,429,503]){
  const calls=[];const r=await checkRelayArchives({clock,fetcher:async url=>{calls.push(url);return {ok:false,status}}});
  assert.equal(r.verified,0);assert.equal(calls.length,2);assert.ok(r.resorts.every(x=>!x.previousArchive));
 }
 const r=await checkRelayArchives({clock,fetcher:async url=>({ok:true,text:async()=>url.endsWith('January.txt')?old:current})});
 assert.equal(r.verified,0);assert.ok(r.resorts.every(x=>x.current.state==='no-current-month-posts'&&x.previousArchive.state==='no-current-month-posts'));
});
