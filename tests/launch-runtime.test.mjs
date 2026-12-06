import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import site from '../dist/server/index.js';
import background from '../dist/background/index.js';
const before=globalThis.fetch;
const unavailable={prepare(){throw Error("Your account has exceeded D1's free tier daily row read limit")}};
const envFor=DB=>({DB,MONITOR_SERVICE_TOKEN:'runtime-test-service',ALERT_TO_EMAIL:'owner@example.test'});
const auth={'Authorization':'Bearer runtime-test-service'};
test('storage quota errors are actionable 503 responses, never a generic success or leaked SQL',async()=>{
 const env=envFor(unavailable);
 for(const path of ['/api/monitor/status','/api/monitor/subscription']){
  const r=await background.fetch(new Request('https://backend.test'+path,{headers:auth}),env);assert.equal(r.status,503);const d=await r.json();assert.equal(d.code,'STORAGE_LIMIT');assert.doesNotMatch(JSON.stringify(d),/SELECT|owner@example/);assert.equal(r.headers.get('Retry-After'),'60');
 }
 const r=await site.fetch(new Request('https://site.test/api/subscription',{headers:{'oai-authenticated-user-id':'alice','oai-authenticated-user-email':'alice@example.test'}}),{DB:unavailable});assert.equal(r.status,503);assert.equal((await r.json()).code,'STORAGE_LIMIT');
});
test('public backend reads coalesce concurrent requests behind authentication; private subscription reads never cache',async()=>{
 const DB=database(),env=envFor(DB);let calls=0;const original=DB.prepare.bind(DB);DB.prepare=q=>{calls++;return original(q)};
 const request=()=>new Request('https://backend.test/api/monitor/status',{headers:auth});
 const results=await Promise.all(Array.from({length:20},()=>background.fetch(request(),env)));assert.ok(results.every(r=>r.status===200));const firstCalls=calls;assert.ok(firstCalls>0);assert.deepEqual(await results[0].json(),await results[19].json());
 assert.equal((await background.fetch(request(),env)).status,200);assert.equal(calls,firstCalls);
 assert.equal((await background.fetch(new Request('https://backend.test/api/monitor/status'),env)).status,401);assert.equal(calls,firstCalls);
 for(const user of ['alice','bob']){const r=await background.fetch(new Request('https://backend.test/api/monitor/subscription',{headers:{...auth,'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.test'}}),env);assert.equal((await r.json()).email,user+'@example.test')}
 assert.ok(calls>firstCalls);
});
test('backend mutations invalidate read snapshots and failed requests are not cached',async()=>{
 const DB=database(),env=envFor(DB),request=()=>new Request('https://backend.test/api/monitor/status',{headers:auth});
 assert.equal((await(await background.fetch(request(),env)).json()).settings.enabled,true);
 const r=await background.fetch(new Request('https://backend.test/api/monitor/settings',{method:'POST',headers:{...auth,'oai-authenticated-user-id':'owner'},body:JSON.stringify({enabled:false,emailEnabled:false,roads:['80']})}),env);assert.equal(r.status,200);
 assert.equal((await(await background.fetch(request(),env)).json()).settings.enabled,false);
 const bad=envFor(unavailable);assert.equal((await background.fetch(request(),bad)).status,503);bad.DB=DB;assert.equal((await background.fetch(request(),bad)).status,200);
});
test('database outages retain live Caltrans reports and coalesce fallback fetches without claiming archived coverage',async()=>{
 let reads=0;globalThis.fetch=async url=>{
  if(new URL(url).hostname==='backend.test')return Response.json({code:'STORAGE_LIMIT'},{status:503});reads++;return new Response('<p>[IN THE NORTHERN CALIFORNIA AREA &amp; SIERRA NEVADA]</p><p>No traffic restrictions are reported for this area.</p>');
 };
 try{const env={BACKGROUND_MONITOR_URL:'https://backend.test',MONITOR_SERVICE_TOKEN:'key'};const responses=await Promise.all(Array.from({length:10},()=>site.fetch(new Request('https://site.test/api/roads'),env)));const d=await responses[0].json();assert.equal(d.archiveAvailable,false);assert.equal(d.roads.length,5);assert.ok(d.roads.every(r=>r.fetchedAt&&r.status==='clear'));assert.equal(reads,5)}finally{globalThis.fetch=before}
});

test('anonymous signup remains reachable without storage and cannot mutate a subscription',async()=>{const env={DB:unavailable};const r=await site.fetch(new Request('https://site.test/api/subscription'),env);assert.equal(r.status,200);assert.equal((await r.json()).signedIn,false);assert.equal((await site.fetch(new Request('https://site.test/api/subscription',{method:'POST'}),env)).status,401)});

test('dashboard proxy preserves safe retry guidance for a storage outage',async()=>{globalThis.fetch=async()=>Response.json({code:'STORAGE_LIMIT'},{status:503,headers:{'Retry-After':'60'}});try{const r=await site.fetch(new Request('https://site.test/api/subscription',{headers:{'oai-authenticated-user-id':'alice','oai-authenticated-user-email':'alice@example.test'}}),{BACKGROUND_MONITOR_URL:'https://backend.test',MONITOR_SERVICE_TOKEN:'key'});assert.equal(r.status,503);assert.equal(r.headers.get('Retry-After'),'60')}finally{globalThis.fetch=before}});


test('cold live road fallback retries each failed source once and coalesces concurrent visitors',async()=>{
 const {default:coldSite}=await import('../dist/server/index.js?cold-road-retry');const counts=new Map();globalThis.fetch=async url=>{
  const u=new URL(url);if(u.hostname==='backend.test')return Response.json({code:'STORAGE_LIMIT'},{status:503});const id=u.searchParams.get('roadnumber'),count=(counts.get(id)||0)+1;counts.set(id,count);if(count===1)return new Response('Transient upstream unavailable',{status:503});return new Response('<p>[IN THE NORTHERN CALIFORNIA AREA &amp; SIERRA NEVADA]</p><p>No traffic restrictions are reported for this area.</p>');
 };
 try{const env={BACKGROUND_MONITOR_URL:'https://backend.test',MONITOR_SERVICE_TOKEN:'key'},results=await Promise.all(Array.from({length:5},()=>coldSite.fetch(new Request('https://site.test/api/roads'),env)));const d=await results[0].json();assert.equal(d.archiveAvailable,false);assert.ok(d.roads.every(r=>r.fetchedAt&&r.status==='clear'));assert.equal(counts.size,5);assert.ok([...counts.values()].every(count=>count===2));}finally{globalThis.fetch=before}
});
test('persistent source failures stop after the bounded retry and never produce verified roads',async()=>{
 const {default:coldSite}=await import('../dist/server/index.js?persistent-road-failure');let reads=0;globalThis.fetch=async url=>{if(new URL(url).hostname==='backend.test')return Response.json({code:'STORAGE_LIMIT'},{status:503});reads++;return new Response('Unavailable',{status:503})};
 try{const r=await coldSite.fetch(new Request('https://site.test/api/roads'),{BACKGROUND_MONITOR_URL:'https://backend.test',MONITOR_SERVICE_TOKEN:'key'}),d=await r.json();assert.equal(reads,10);assert.ok(d.roads.every(r=>r.status==='unavailable'&&!r.fetchedAt));}finally{globalThis.fetch=before}
});
