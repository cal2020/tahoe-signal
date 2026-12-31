import test from 'node:test';
import assert from 'node:assert/strict';
import {bulletinPublishedAt} from '../worker/road-scope.js';
import {datedBulletin} from './caltrans-fixture.mjs';

test('Caltrans full bulletin issue date uses actual Pacific time, including DST',()=>{
 assert.equal(bulletinPublishedAt('Latest reported as of Thursday, December 31st, 2026 at 12:27 AM.',Date.parse('2026-12-31T08:30:00Z')),'2026-12-31T08:27:00.000Z');
 assert.equal(bulletinPublishedAt('Latest reported as of July 6, 2026 at 12:30 PM',Date.parse('2026-07-06T19:31:00Z')),'2026-07-06T19:30:00.000Z');
 assert.equal(bulletinPublishedAt('Latest reported as of Friday at 6 PM.',Date.now()),null);
 assert.equal(bulletinPublishedAt('Latest reported as of February 31, 2026 at 6:00 PM.',Date.now()),null);
 assert.equal(bulletinPublishedAt('Latest reported as of November 1, 2026 at 1:30 AM.',Date.parse('2026-11-01T10:00:00Z')),'2026-11-01T08:30:00.000Z');
});
test('successful stale or undated bulletin cannot establish highway clearance',async t=>{
 const now=Date.parse('2026-12-31T08:30:00Z');t.mock.timers.enable({apis:['Date'],now});
 const {default:site}=await import('../worker/index.js?dated-bulletin');
 const body='[IN THE NORTHERN CALIFORNIA AREA & SIERRA NEVADA] No traffic restrictions are reported for this area.';
 t.mock.method(globalThis,'fetch',async url=>{
  const u=new URL(url);if(u.hostname!=='roads.dot.ca.gov')return new Response(null,{status:503});
  const id=u.searchParams.get('roadnumber');return new Response(id==='80'?datedBulletin(body,new Date(now-3600000)):id==='50'?body:datedBulletin(body,new Date(now)));
 });
 const d=await (await site.fetch(new Request('https://site.test/api/roads'),{})).json();
 for(const id of ['80','50']){const r=d.roads.find(x=>x.id===id);assert.equal(r.status,'unavailable');assert.equal(r.evidence.bulletinAt,null);assert.equal(r.fetchedAt,undefined)}
 const current=d.roads.find(x=>x.id==='88');assert.equal(current.status,'report');assert.equal(current.evidence.bulletinAt,'2026-12-31T08:30:00.000Z');
});
