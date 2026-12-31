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


test('Caltrans standard page recovers only fresh matching highway bulletins with official issue time',async t=>{
 const now=Date.parse('2026-12-31T10:50:00Z');t.mock.timers.enable({apis:['Date'],now});
 const {default:site}=await import('../worker/index.js?standard-bulletin-fallback');
 const calls=[],region='<p>[IN THE NORTHERN CALIFORNIA AREA &amp; SIERRA NEVADA]</p>',clear='<p>No traffic restrictions are reported for this area.</p>';
 const standard=(heading,body,at)=>datedBulletin('<h3>'+heading+'</h3>'+region+body+'<hr><p>Back to Top</p><p>Is closed at Truckee.</p>',new Date(at));
 t.mock.method(globalThis,'fetch',async input=>{
  const u=new URL(input);
  if(u.hostname!=='roads.dot.ca.gov')return new Response(null,{status:503});
  const id=u.searchParams.get('roadnumber'),mobile=u.pathname.includes('roadscell.php');
  calls.push([id,mobile?'mobile':'standard']);
  if(mobile){
   if(['80','88'].includes(id))return new Response(null,{status:503});
   if(['50','89'].includes(id))return new Response(datedBulletin(region+clear,new Date(now-3600000)));
   return new Response(datedBulletin(region+clear,new Date(now)));
  }
  if(id==='80')return new Response(standard('I 80','<p>Chains are required from Baxter to the Nevada State Line.</p>',now-120000));
  if(id==='50')return new Response(standard('US 50',clear,now-180000));
  if(id==='88')return new Response(standard('SR 89',clear,now));
  if(id==='89')return new Response(standard('SR 89',clear,now-1800000));
  throw Error('Unexpected standard page fetch');
 });
 const d=await (await site.fetch(new Request('https://site.test/api/roads'),{})).json(),row=id=>d.roads.find(r=>r.id===id);
 assert.equal(row('80').status,'chains');assert.match(row('80').report,/Baxter/);assert.doesNotMatch(row('80').report,/Is closed at Truckee/);
 assert.equal(row('80').evidence.bulletinPublishedAt,'2026-12-31T10:48:00.000Z');
 assert.equal(row('80').evidence.bulletinSource,'https://roads.dot.ca.gov/?roadnumber=80');
 assert.equal(row('80').evidence.bulletinSourceFormat,'standard');
 assert.equal(row('50').evidence.bulletinPublishedAt,'2026-12-31T10:47:00.000Z');
 assert.equal(row('50').evidence.bulletinPrimarySource,'https://roads.dot.ca.gov/roadscell.php?roadnumber=50');
 for(const id of ['88','89']){assert.equal(row(id).status,'unavailable');assert.equal(row(id).evidence.bulletinAt,null);assert.equal(row(id).fetchedAt,undefined)}
 for(const id of ['80','50','88','89'])assert.deepEqual(calls.filter(c=>c[0]===id).map(c=>c[1]),['mobile','standard']);
 for(const id of ['267','28'])assert.deepEqual(calls.filter(c=>c[0]===id).map(c=>c[1]),['mobile']);
});
