import {datedBulletin} from './caltrans-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import worker from '../dist/server/index.js';
const nativeFetch=globalThis.fetch;
const call=path=>worker.fetch(new Request('https://tahoe.test'+path));
test('frontend module parses',async()=>{let h=await readFile('app.html','utf8');let js=h.match(/<script type="module">([\s\S]*?)<\/script>/)[1];new vm.SourceTextModule(js)});
test('Caltrans reports preserve restrictions and exclude the Bay Area, but missing checkpoint coverage never verifies clear',async()=>{
 const reports={'80':'Chains are required on all vehicles except four-wheel drive.','50':'Is closed from Meyers to Twin Bridges.','89':'One-way traffic control is in effect.'};
 globalThis.fetch=async url=>{
  const u=new URL(url);
  if(u.hostname!=='roads.dot.ca.gov')return new Response('Supplemental source offline',{status:503});
  const body=reports[u.searchParams.get('roadnumber')]||'No traffic restrictions are reported for this area.';
  return new Response(datedBulletin('<p>[IN THE SAN FRANCISCO BAY AREA]</p><p>Is closed at the Bay Bridge.</p><p>[IN THE NORTHERN CALIFORNIA AREA &amp; SIERRA NEVADA]</p><p>'+body+'</p>'));
 };
 try{
  const d=await (await call('/api/roads')).json();
  assert.deepEqual(d.roads.map(x=>[x.id,x.status]),[['80','chains'],['50','closure'],['88','report'],['89','advisory'],['267','report'],['28','report']]);
  assert.ok(d.roads.every(x=>x.fetchedAt&&!x.report.includes('Bay Bridge')));
  for(const road of d.roads.filter(x=>x.status==='report'))assert.match(road.report,/checkpoint data is missing/i);
  assert.ok(d.roads.every(x=>!x.evidence.pointsVerified&&!x.evidence.chpCovered));
 }finally{globalThis.fetch=nativeFetch}
});
test('failed and malformed feeds never turn into clear reports',async()=>{globalThis.fetch=async()=>new Response('<h1>Temporarily unavailable</h1>');try{let d=await(await call('/api/roads')).json();assert.ok(d.roads.every(x=>x.status==='unavailable'&&!x.fetchedAt))}finally{globalThis.fetch=nativeFetch}});
test('weather failure returns 502, not sample weather',async()=>{globalThis.fetch=async()=>{throw Error('offline')};try{let r=await call('/api/weather');assert.equal(r.status,502);assert.equal((await r.json()).error,'Feed unavailable')}finally{globalThis.fetch=nativeFetch}});
test('camera feed is constrained to Tahoe coordinates',async()=>{globalThis.fetch=async url=>Response.json({data:String(url).includes('/d3/')?[{cctv:{location:{latitude:'38.85',longitude:'-120.2',route:'US-50'},imageData:{static:{currentImageURL:'https://cwwp2.dot.ca.gov/cam.jpg'}}}}]:[{cctv:{location:{latitude:'34.1',longitude:'-118.2',route:'I-5'},imageData:{static:{currentImageURL:'https://cwwp2.dot.ca.gov/unrelated.jpg'}}}}]});try{let d=await(await call('/api/cameras')).json();assert.equal(d.cameras.length,1)}finally{globalThis.fetch=nativeFetch}});
test('unknown endpoints return 404 and homepage serves dashboard',async()=>{assert.equal((await call('/api/unknown')).status,404);let r=await call('/');assert.match(await r.text(),/Know before you go/);assert.match(r.headers.get('Content-Type'),/text\/html/);assert.equal(r.headers.get('Cache-Control'),'private, no-store')});
test('dashboard road cards use background snapshots and flag old observations',async()=>{let env={BACKGROUND_MONITOR_URL:'https://backend.example.test',MONITOR_SERVICE_TOKEN:'test'},original=globalThis.fetch;globalThis.fetch=async()=>Response.json({available:true,roads:[{road:'80',status:'chains',report:'Chains are required',source:'https://roads.dot.ca.gov/?roadnumber=80',observed:new Date().toISOString()},{road:'50',status:'clear',report:'Old report',source:'https://roads.dot.ca.gov/?roadnumber=50',observed:'2020-01-01T00:00:00Z'}]});try{let r=await worker.fetch(new Request('https://tahoe.test/api/roads'),env),d=await r.json();assert.equal(d.roads[0].status,'chains');assert.ok(d.roads[0].fetchedAt);assert.equal(d.roads[1].status,'unavailable');assert.equal(d.roads[1].fetchedAt,undefined);assert.match(d.roads[1].report,/over 10 minutes old/);assert.equal(r.headers.get('Cache-Control'),'private, no-store')}finally{globalThis.fetch=original}});

test('public readers cannot write, trigger sends, or learn the alert recipient',async()=>{let worker=(await import('../dist/server/index.js?public-security')).default;let env={ALERT_OWNER_EMAIL:'owner@test.invalid',BACKGROUND_MONITOR_URL:'https://backend.test',MONITOR_SERVICE_TOKEN:'service-secret'},before=globalThis.fetch,calls=0;globalThis.fetch=async()=>{calls++;return Response.json({email:{recipient:'private@test.invalid'},settings:{enabled:true},roads:[]})};try{for(let path of ['/api/monitor/run','/api/monitor/settings','/api/monitor/test-email','/mcp']){let r=await worker.fetch(new Request('https://site.test'+path,{method:'POST',headers:{'oai-authenticated-user-email':'other@test.invalid','oai-authenticated-user-id':'other'}}),env);assert.equal(r.status,403)}assert.equal(calls,0);let r=await worker.fetch(new Request('https://site.test/api/monitor/status'),env);assert.equal(r.status,200);let d=await r.json();assert.equal(d.canManage,false);assert.equal(d.email.recipient,undefined)}finally{globalThis.fetch=before}});

test('weather and camera feeds work when hosting denies default cache access',async()=>{
 const prior=Object.getOwnPropertyDescriptor(globalThis,'caches'),original=globalThis.fetch;let requests=[];
 Object.defineProperty(globalThis,'caches',{configurable:true,value:{get default(){throw Error('This Worker is not permitted to access the default cache.')}}});
 globalThis.fetch=async url=>{requests.push(String(url));if(String(url)==='https://api.weather.gov/gridpoints/REV/34,81/forecast')return Response.json({properties:{updateTime:new Date(Date.now()-60000).toISOString(),periods:[{name:'Today',startTime:new Date(Date.now()-3600000).toISOString(),endTime:new Date(Date.now()+3600000).toISOString(),temperature:32,temperatureUnit:'F',isDaytime:true,shortForecast:'Snow'}]}});return Response.json({data:[{cctv:{location:{latitude:String(url).includes('/d3/')?'38.85':'34.1',longitude:'-120.2',route:'US-50'},imageData:{static:{currentImageURL:'https://cwwp2.dot.ca.gov/cam.jpg'}}}}]})};
 try{let w=await call('/api/weather');assert.equal(w.status,200);assert.equal((await w.json()).periods[0].temperature,32);let c=await call('/api/cameras');assert.equal(c.status,200);assert.equal((await c.json()).cameras.length,1);assert.equal(requests.length,3)}finally{globalThis.fetch=original;if(prior)Object.defineProperty(globalThis,'caches',prior);else delete globalThis.caches}
});
test('cache lookup and background cache-write failures do not fail source responses',async()=>{
 const prior=Object.getOwnPropertyDescriptor(globalThis,'caches'),original=globalThis.fetch;let writes=[];
 globalThis.fetch=async()=>Response.json({data:[{cctv:{location:{latitude:'38.85',longitude:'-120.2',route:'US-50'},imageData:{static:{currentImageURL:'https://cwwp2.dot.ca.gov/cam.jpg'}}}}]});
 try{Object.defineProperty(globalThis,'caches',{configurable:true,value:{default:{match:async()=>{throw Error('Cache read denied')}}}});assert.equal((await call('/api/cameras')).status,200);
 Object.defineProperty(globalThis,'caches',{configurable:true,value:{default:{match:async()=>undefined,put:()=>{throw Error('Cache write denied')}}}});let r=await worker.fetch(new Request('https://tahoe.test/api/cameras'),{},{waitUntil:p=>writes.push(p)});assert.equal(r.status,200);await Promise.all(writes);assert.equal(writes.length,1);
 }finally{globalThis.fetch=original;if(prior)Object.defineProperty(globalThis,'caches',prior);else delete globalThis.caches}
});

test('personal subscription routes forward only the signed-in identity and keep admin writes protected',async()=>{const env={ALERT_OWNER_EMAIL:'owner@example.test',BACKGROUND_MONITOR_URL:'https://backend.test',MONITOR_SERVICE_TOKEN:'private-service-key'},original=globalThis.fetch,calls=[];globalThis.fetch=async(url,options)=>{calls.push({url:String(url),options});return Response.json({signedIn:true,email:'alice@example.test'})};try{let r=await worker.fetch(new Request('https://site.test/api/subscription',{method:'POST',headers:{Origin:'https://site.test','oai-authenticated-user-id':'alice','oai-authenticated-user-email':'alice@example.test','Content-Type':'application/json'},body:'{"id":"owner","email":"victim@example.test"}'}),env);assert.equal(r.status,200);assert.ok(calls[0].url.endsWith('/api/monitor/subscription'));assert.equal(calls[0].options.headers.get('oai-authenticated-user-email'),'alice@example.test');assert.equal(calls[0].options.headers.get('Authorization'),'Bearer private-service-key');let bad=await worker.fetch(new Request('https://site.test/api/subscription',{method:'POST',headers:{Origin:'https://other.test'}}),env);assert.equal(bad.status,403);assert.equal(calls.length,1);assert.equal((await worker.fetch(new Request('https://site.test/api/monitor/settings',{method:'POST',headers:{'oai-authenticated-user-id':'alice','oai-authenticated-user-email':'alice@example.test'}}),env)).status,403)}finally{globalThis.fetch=original}});

test('road polling uses a bounded timeout per source instead of array indexes',async()=>{
 const nativeTimeout=AbortSignal.timeout,deadlines=new Map(),calls=[];
 AbortSignal.timeout=ms=>{const signal=nativeTimeout(ms);deadlines.set(signal,ms);return signal};
 globalThis.fetch=async(url,init)=>{
  const host=new URL(url).hostname;
  calls.push([host==='cwwp2.dot.ca.gov'?host+new URL(url).pathname.match(/\.(json|txt)$/)?.[0]:host,deadlines.get(init.signal)]);
  return host==='roads.dot.ca.gov'?new Response(datedBulletin('<p>[IN THE NORTHERN CALIFORNIA AREA &amp; SIERRA NEVADA]</p><p>No traffic restrictions are reported for this area.</p>')):new Response('Offline',{status:503});
 };
 try{
  const r=await call('/api/roads');
  assert.equal(r.status,200);
  assert.ok((await r.json()).roads.every(r=>r.fetchedAt));
  const expected=[['roads.dot.ca.gov',6000,6],['cwwp2.dot.ca.gov.json',6000,4],['cwwp2.dot.ca.gov.txt',6000,2],['m.chp.ca.gov',6000,4],['media.chp.ca.gov',5500,1],['quickmap.dot.ca.gov',5500,1]];
  assert.deepEqual(calls.sort(),expected.flatMap(([host,ms,count])=>Array(count).fill([host,ms])).sort());
 }finally{AbortSignal.timeout=nativeTimeout;globalThis.fetch=nativeFetch}
});
test('radar metadata returns independently dated actual archive and short/extended runs',async()=>{globalThis.fetch=async url=>{let u=String(url);if(u.includes('mrms/lcref'))return Response.json({meta:{end_valid:'2026-12-21T13:14:00Z'}});return Response.json({model_init_utc:'2026-12-21T06:00:00Z',model_forecast_utc:u.includes('2880')?'2026-12-23T06:00:00Z':'2026-12-22T00:00:00Z',forecast_minute:u.includes('2880')?2880:1080})};try{const r=await call('/api/radar-meta'),d=await r.json();assert.equal(r.status,200);assert.equal(d.observedAt,'2026-12-21T13:14:00Z');assert.equal(d.models.length,2);assert.equal(d.models[1].minutes,2880)}finally{globalThis.fetch=nativeFetch}})
