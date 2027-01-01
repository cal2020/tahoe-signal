import {datedBulletin} from './caltrans-fixture.mjs';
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
const caRoads=['80','50','88','89','267','28'];
const dispatches={TKCC:'Truckee',SACC:'Sacramento',GGCC:'Bay Area',STCC:'Stockton'};
const roadEnv={BACKGROUND_MONITOR_URL:'https://backend.test',MONITOR_SERVICE_TOKEN:'key'};
function checkpointFixture(district){
 const stamp=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23',minute:'2-digit',second:'2-digit'});
 const p=Object.fromEntries(stamp.formatToParts(Date.now()).map(v=>[v.type,v.value]));
 const recordTimestamp={recordDate:[p.year,p.month,p.day].join('-'),recordTime:[p.hour,p.minute,p.second].join(':')};
 const points=district==='10'?[['SR-88','Kirkwood',38.70,-120.07]]:[
  ['I-80','Donner Summit',39.34,-120.33],['US-50','Meyers',38.85,-120.02],
  ['SR-89','Emerald Bay',38.95,-120.10],['SR-267','Northstar',39.28,-120.11],['SR-28','Kings Beach',39.24,-120.03]
 ];
 return Response.json({data:points.map(([route,locationName,latitude,longitude],index)=>({cc:{
  inService:'true',index:district+'-'+index,recordTimestamp,statusData:{status:'R-0'},
  location:{route,locationName,latitude,longitude,direction:['SR-89','SR-267'].includes(route)?'North':'West'}
 }}))});
}
function roadSources(mode){
 const counts=new Map();
 globalThis.fetch=async url=>{
  const u=new URL(url);
  if(u.hostname==='backend.test')return Response.json({code:'STORAGE_LIMIT'},{status:503});
  const key=u.hostname==='roads.dot.ca.gov'?'road:'+u.searchParams.get('roadnumber')+':'+(u.pathname.includes('roadscell.php')?'mobile':'standard'):
   u.hostname==='cwwp2.dot.ca.gov'?'checkpoint:'+u.pathname.match(/\/d(\d+)\/cc\//)?.[1]+':'+u.pathname.split('.').at(-1):
   u.hostname==='m.chp.ca.gov'?'dispatch:'+u.searchParams.get('DispatchId'):u.hostname==='media.chp.ca.gov'?'dispatch-xml':u.hostname==='quickmap.dot.ca.gov'&&u.pathname==='/data/chp-only.kml'?'quickmap-incidents':'unexpected';
  const count=(counts.get(key)||0)+1;
  counts.set(key,count);
  if(mode==='persistent'||mode==='transient'&&key.startsWith('road:')&&key.endsWith(':mobile')&&count===1)return new Response('Unavailable',{status:503});
  if(key==='quickmap-incidents'||key==='dispatch-xml')return new Response('Unavailable',{status:503});
  if(key.startsWith('checkpoint:'))return checkpointFixture(key.split(':')[1]);
  if(key.startsWith('dispatch:'))return new Response('<h2>Traffic for '+dispatches[key.split(':')[1]]+'</h2><ul><li></li></ul><a>Back to Top</a>');
  const roadID=u.searchParams.get('roadnumber'),heading=u.pathname==='/'?'<h3>'+(roadID==='80'?'I':roadID==='50'?'US':'SR')+' '+roadID+'</h3>':'';
  return new Response(datedBulletin(heading+'<p>[IN THE NORTHERN CALIFORNIA AREA &amp; SIERRA NEVADA]</p><p>No traffic restrictions are reported for this area.</p>'));
 };
 return attempts=>{
  const expected=new Map(caRoads.map(id=>['road:'+id+':mobile',1]));
  if(attempts===2)for(const id of caRoads)expected.set('road:'+id+':standard',1);
  for(const district of [3,10]){expected.set('checkpoint:'+district+':json',mode==='persistent'?2:1);if(mode==='persistent')expected.set('checkpoint:'+district+':txt',1);}
  for(const id of Object.keys(dispatches))expected.set('dispatch:'+id,1);
  expected.set('dispatch-xml',1);expected.set('quickmap-incidents',1);
  assert.deepEqual(counts,expected);
 };
}
test('database outages retain live Caltrans reports and coalesce fallback fetches without claiming archived coverage',async()=>{
 const verifyReads=roadSources();
 try{
  const responses=await Promise.all(Array.from({length:10},()=>site.fetch(new Request('https://site.test/api/roads'),roadEnv)));
  for(const response of responses){
   const d=await response.json();assert.equal(d.archiveAvailable,false);
   assert.deepEqual(d.roads.map(r=>r.id),caRoads);
   assert.ok(d.roads.every(r=>r.fetchedAt&&r.status==='clear'&&r.evidence.pointsVerified&&r.evidence.chpCovered));
  }
  verifyReads(1);
 }finally{globalThis.fetch=before}
});

test('anonymous signup remains reachable without storage and cannot mutate a subscription',async()=>{const env={DB:unavailable};const r=await site.fetch(new Request('https://site.test/api/subscription'),env);assert.equal(r.status,200);assert.equal((await r.json()).signedIn,false);assert.equal((await site.fetch(new Request('https://site.test/api/subscription',{method:'POST'}),env)).status,401)});

test('dashboard proxy preserves safe retry guidance for a storage outage',async()=>{globalThis.fetch=async()=>Response.json({code:'STORAGE_LIMIT'},{status:503,headers:{'Retry-After':'60'}});try{const r=await site.fetch(new Request('https://site.test/api/subscription',{headers:{'oai-authenticated-user-id':'alice','oai-authenticated-user-email':'alice@example.test'}}),{BACKGROUND_MONITOR_URL:'https://backend.test',MONITOR_SERVICE_TOKEN:'key'});assert.equal(r.status,503);assert.equal(r.headers.get('Retry-After'),'60')}finally{globalThis.fetch=before}});


test('cold live road fallback retries each failed bulletin once and coalesces supplemental reads for concurrent visitors',async()=>{
 const {default:coldSite}=await import('../dist/server/index.js?cold-road-retry');
 const verifyReads=roadSources('transient');
 try{
  const results=await Promise.all(Array.from({length:5},()=>coldSite.fetch(new Request('https://site.test/api/roads'),roadEnv)));
  const d=await results[0].json();assert.equal(d.archiveAvailable,false);
  assert.deepEqual(d.roads.map(r=>r.id),caRoads);
  assert.ok(d.roads.every(r=>r.fetchedAt&&r.status==='clear'));
  verifyReads(2);
 }finally{globalThis.fetch=before}
});
test('persistent source failures stop after the bounded retry and never produce verified roads',async()=>{
 const {default:coldSite}=await import('../dist/server/index.js?persistent-road-failure');
 const verifyReads=roadSources('persistent');
 try{
  const r=await coldSite.fetch(new Request('https://site.test/api/roads'),roadEnv),d=await r.json();
  verifyReads(2);
  assert.deepEqual(d.roads.map(r=>r.id),caRoads);
  assert.ok(d.roads.every(r=>r.status==='unavailable'&&!r.fetchedAt));
 }finally{globalThis.fetch=before}
});
