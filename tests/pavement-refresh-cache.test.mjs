import test from 'node:test';
import assert from 'node:assert/strict';
import site from '../dist/server/index.js';
test('explicit pavement refresh bypasses edge cache and respects official direct denial across requests',async()=>{
 const base='https://site.test/api/pavement',reads=[],matches=[],puts=[];
 const fetchBefore=globalThis.fetch,cachesBefore=Object.getOwnPropertyDescriptor(globalThis,'caches');
 Object.defineProperty(globalThis,'caches',{configurable:true,writable:true,value:{default:{
  match:async req=>{matches.push(req.url);return Response.json({cached:true})},
  put:async req=>{puts.push(req.url)}
 }}});
 globalThis.fetch=async(url,opt={})=>{
  if(new URL(url).hostname==='cwwp2.dot.ca.gov'){
   reads.push({url,cache:opt.cache,control:opt.headers?.['Cache-Control']});
   return new Response('',{status:403,headers:{'Retry-After':'7200'}});
  }
  return new Response('',{status:403});
 };
 const pending=[],ctx={waitUntil:p=>pending.push(p)},get=headers=>site.fetch(new Request(base,{headers}),{},ctx);
 try{
  assert.equal((await (await get({})).json()).cached,true);assert.deepEqual(matches,[base]);assert.equal(reads.length,0);
  let r=await get({'Cache-Control':'no-cache'});assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');
  const denied=await r.json();assert.equal(denied.directSourceAccess.httpStatus,403);assert.ok(reads.length>=1&&reads.length<=4);
  assert.ok(reads.every(x=>x.cache==='no-store'&&x.control==='no-cache'&&/\.(?:json|csv)$/.test(x.url)));
  const count=reads.length;
  r=await get({'Cache-Control':'max-age=0'});assert.equal(r.headers.get('Cache-Control'),'no-store');const again=await r.json();
  assert.deepEqual(again.directSourceAccess,denied.directSourceAccess);assert.equal(reads.length,count);
  assert.deepEqual(matches,[base]);await Promise.all(pending);assert.deepEqual(puts,[]);
 }finally{globalThis.fetch=fetchBefore;if(cachesBefore)Object.defineProperty(globalThis,'caches',cachesBefore);else delete globalThis.caches}
});
