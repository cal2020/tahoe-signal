import test from 'node:test';
import assert from 'node:assert/strict';
import site from '../dist/server/index.js';
import {rosePageFixture} from './rose-page-fixture.mjs';
const origin='https://site.test',path='/api/lift-terrain';
test('explicit lift refresh bypasses edge response cache, revalidates exact Vail sources, and preserves shared raw source clocks',async t=>{
 let now=Date.now();t.mock.method(Date,'now',()=>now);const clock=new Date(now-120000).toISOString();
 const routeIds={'www.kirkwood.com':9,'www.skiheavenly.com':7,'www.northstarcalifornia.com':12};
 const raw=(id)=>'FR.TerrainStatusFeed = '+JSON.stringify({IsSuccessful:true,ResortId:id,Date:clock,Lifts:[{Id:1,Name:'Chair',Status:'OnHold'}]});
 const pal={Resorts:[{Name:'Palisades Tahoe',LastUpdate:clock,MountainAreas:[{Name:'Palisades Peak',Lifts:[{Id:3,Name:'Chair P',Status:'Closed'}]},{Name:'Summit Peak',Lifts:[{Id:4,Name:'Chair A',Status:'Open'}]}]}]};
 const reads=[],snowReads=[],roseReads=[],palReads=[],matches=[],puts=[];
 const fetchBefore=globalThis.fetch,cachesBefore=Object.getOwnPropertyDescriptor(globalThis,'caches');
 Object.defineProperty(globalThis,'caches',{configurable:true,writable:true,value:{default:{match:async request=>{matches.push(request.url);return Response.json({cached:true,retrievedAt:'2000-01-01T00:00:00Z'})},put:async(request)=>{puts.push(request.url)}}}});
 globalThis.fetch=async(url,options={})=>{
  const u=new URL(url);
  if(routeIds[u.hostname]&&u.pathname.endsWith('/terrain-and-lift-status.aspx')){
   reads.push({url:u.href,cache:options.cache,control:options.headers?.['Cache-Control']});
   return new Response(raw(routeIds[u.hostname]));
  }
  if(routeIds[u.hostname]&&u.pathname.endsWith('/snow-and-weather-report.aspx')){snowReads.push({url:u.href,cache:options.cache,control:options.headers?.['Cache-Control']});return new Response(raw(routeIds[u.hostname]),{headers:{'Cache-Control':'no-store'}})}
  if(u.hostname==='v4.mtnfeed.com'){palReads.push({source:'public configuration',cache:options.cache,control:options.headers?.['Cache-Control']});return Response.json({resortIds:[61],bearerToken:'fixture-only'})}
  if(u.hostname==='mtnpowder.com'){assert.equal(u.searchParams.get('resortId[]'),'61');palReads.push({source:'official operations',cache:options.cache,control:options.headers?.['Cache-Control']});return Response.json(pal)}
  if(u.href==='https://skirose.com/snow-report/'){roseReads.push({url:u.href,cache:options.cache,control:options.headers?.['Cache-Control']});return new Response(rosePageFixture());}
  if(u.href==='https://skirose.com/feed/snow-report-xml'){roseReads.push({url:u.href,cache:options.cache,control:options.headers?.['Cache-Control']});return new Response('<Skirose><Updated_Time>'+clock+'</Updated_Time><Lift_Status><Northwest_Express>Closed</Northwest_Express></Lift_Status></Skirose>');}
  return new Response('',{status:404});
 };
 const pending=[],ctx={waitUntil:p=>pending.push(p)};
 const get=(headers={})=>site.fetch(new Request(origin+path,{headers}),{},ctx);
 try{
  let r=await get();assert.equal((await r.json()).cached,true);assert.deepEqual(matches,[origin+path]);assert.equal(reads.length,0);
  r=await get({'Cache-Control':'no-cache'});assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');
  const fresh=await r.json(),byId=id=>fresh.reports.find(x=>x.id===id);
  for(const id of ['kirkwood','heavenly','northstar']){assert.equal(byId(id).issuedAt,clock);assert.equal(byId(id).lifts[0].status,'Hold');}
  assert.equal(roseReads.length,2);assert.ok(roseReads.every(x=>x.cache==='no-store'&&x.control==='no-cache'));
  assert.equal(reads.length,3);assert.ok(reads.every(x=>x.cache==='no-store'&&x.control==='no-cache'));
  assert.deepEqual(palReads.map(x=>x.source).sort(),['official operations','public configuration']);assert.ok(palReads.every(x=>x.cache==='no-store'&&x.control==='no-cache'));
  assert.equal(byId('alpine').issuedAt,clock);assert.equal(byId('palisades').issuedAt,clock);
  assert.deepEqual(matches,[origin+path]);assert.equal(puts.length,0);
  for(const headers of [{'Cache-Control':'max-age=0'}, {'Cache-Control':'no-store'}, {'Pragma':'no-cache'}]){
   r=await get(headers);const next=await r.json();assert.equal(r.headers.get('Cache-Control'),'no-store');assert.equal(next.reports.find(x=>x.id==='northstar').observedAt,byId('northstar').observedAt);
  }
  assert.equal(roseReads.length,2,'explicit refreshes share the Rose success lease');assert.equal(reads.length,3,'explicit refreshes share the bounded raw-source lease rather than hammering Vail');assert.equal(palReads.length,2,'both Palisades-mtnfeed results retain the same bounded source lease');
  now+=5001;r=await get({'Cache-Control':'no-cache'});const latest=await r.json();
  assert.equal(roseReads.length,4);assert.equal(reads.length,6);assert.equal(palReads.length,4);assert.notEqual(latest.reports.find(x=>x.id==='northstar').observedAt,byId('northstar').observedAt);assert.equal(latest.reports.find(x=>x.id==='northstar').issuedAt,clock);
  assert.deepEqual(matches,[origin+path]);await Promise.all(pending);assert.equal(puts.length,0);
  r=await site.fetch(new Request(origin+'/api/operations-news',{headers:{'Cache-Control':'no-cache'}}),{},ctx);
  assert.equal((await r.json()).cached,true,'other endpoint cache behavior is unchanged');
  const getSnow=(headers={})=>site.fetch(new Request(origin+'/api/snow',{headers}),{},ctx);
  r=await getSnow();assert.equal((await r.json()).cached,true);
  r=await getSnow({'Cache-Control':'no-cache'});assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');
  const firstSnow=await r.json();assert.equal(snowReads.length,3);assert.ok(snowReads.every(x=>x.cache==='no-store'&&x.control==='no-cache'));assert.equal(roseReads.length,4);assert.equal(palReads.length,4);
  const observed=firstSnow.reports.find(x=>x.id==='rose').officialSnowSources.map(x=>x.checkedAt);
  now+=5001;const [liftUpdate,snowUpdate]=await Promise.all([get({'Cache-Control':'no-cache'}),getSnow({Pragma:'no-cache'})]);
  const [l,n]=await Promise.all([liftUpdate.json(),snowUpdate.json()]);assert.equal(liftUpdate.headers.get('Cache-Control'),'no-store');assert.equal(snowUpdate.headers.get('Cache-Control'),'no-store');
  assert.equal(snowReads.length,6);assert.equal(roseReads.length,6);assert.equal(palReads.length,6);
  const sourceTimes=n.reports.find(x=>x.id==='rose').officialSnowSources.map(x=>x.checkedAt);
  assert.notDeepEqual(sourceTimes,observed);assert.deepEqual(sourceTimes,l.reports.find(x=>x.id==='rose').officialOperationSources.map(x=>x.checkedAt));
  assert.equal(puts.length,0);
 }finally{globalThis.fetch=fetchBefore;if(cachesBefore)Object.defineProperty(globalThis,'caches',cachesBefore);else delete globalThis.caches}
});
