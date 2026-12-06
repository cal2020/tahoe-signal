import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import site from '../dist/server/index.js';
const original=globalThis.fetch;
const env={BACKGROUND_MONITOR_URL:'https://backend.test',MONITOR_SERVICE_TOKEN:'test-service'};
test('resort reads continue from real-source adapters during archive failure and never claim archived coverage',async()=>{
 let sourceCalls=0;
 globalThis.fetch=async url=>{
  const u=new URL(url);if(u.hostname==='backend.test')return Response.json({code:'STORAGE_LIMIT'},{status:503});sourceCalls++;
  if(u.hostname==='v4.mtnfeed.com')return Response.json({resortIds:[61],bearerToken:'fixture-config-value'});
  if(u.hostname==='mtnpowder.com')return new Response(readFileSync('tests/fixtures/palisades.json'));
  for(const [host,name]of [['skiheavenly.com','heavenly'],['kirkwood.com','kirkwood'],['northstarcalifornia.com','northstar']])if(u.hostname.endsWith(host))return new Response(readFileSync('tests/fixtures/'+name+'-lifts.html'));
  throw Error('relay unavailable');
 };
 try{
  const responses=await Promise.all(Array.from({length:12},()=>site.fetch(new Request('https://site.test/api/monitor/resorts'),env)));
  const d=await responses[0].json();assert.equal(d.archiveAvailable,false);assert.equal(d.resorts.length,4);assert.ok(d.resorts.every(r=>r.lifts?.total>0&&!r.liftStale));assert.equal(d.resorts.find(r=>r.id==='heavenly').latestAccess,null);assert.equal(d.resorts.find(r=>r.id==='heavenly').relay,null);assert.ok(sourceCalls<12,'coalesce source reads, rather than fetching every resort per viewer');assert.doesNotMatch(JSON.stringify(d),/fixture-config-value/);
 }finally{globalThis.fetch=original}
});
test('total source failure never invents lift, road, parking or sample data',async()=>{
 const worker=(await import('../dist/server/index.js?failed-resort-sources')).default;
 globalThis.fetch=async url=>{if(new URL(url).hostname==='backend.test')return new Response('storage unavailable',{status:503});throw Error('source unavailable')};
 try{const r=await worker.fetch(new Request('https://site.test/api/monitor/resorts'),env);const d=await r.json();assert.equal(d.archiveAvailable,false);assert.ok(d.resorts.every(x=>x.lifts===null&&x.liftStale&&x.posts.length===0&&x.latestAccess===null&&x.latestParking===null))}finally{globalThis.fetch=original}
});
