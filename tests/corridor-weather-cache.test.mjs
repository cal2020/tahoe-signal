import test from 'node:test';
import assert from 'node:assert/strict';
import site from '../dist/server/index.js';
const origin='https://site.test',path='/api/return-weather-rose';
test('explicit corridor refresh bypasses cached response, revalidates exact NWS products and retains independent issue clocks',async()=>{
 const now=Date.now(),hour=3600000,iso=n=>new Date(n).toISOString(),hourlyIssue=iso(now-hour),gridIssue=iso(now-2*hour);
 const start=Math.floor(now/hour)*hour,reads=[],matches=[],puts=[],pending=[];
 const points=[['39.4498,-119.7766',46,102],['39.3379,-119.8616',42,98],['39.3280,-119.8850',41,98],['39.3116,-119.8998',40,97]];
 let cached=true,failed=false;
 const fetchBefore=globalThis.fetch,cachesBefore=Object.getOwnPropertyDescriptor(globalThis,'caches');
 Object.defineProperty(globalThis,'caches',{configurable:true,writable:true,value:{default:{match:async request=>{matches.push(request.url);return cached?Response.json({cached:true,retrievedAt:iso(now-600000)}):undefined},put:async(request)=>{puts.push(request.url)}}}});
 globalThis.fetch=async(url,options={})=>{
  const u=new URL(url);assert.equal(u.origin,'https://api.weather.gov');
  reads.push({url:u.href,cache:options.cache,control:options.headers?.['Cache-Control'],accept:options.headers?.Accept});
  if(u.pathname.startsWith('/points/')){
   const row=points.find(x=>u.pathname.endsWith(x[0]));assert.ok(row);return Response.json({properties:{gridId:'REV',gridX:row[1],gridY:row[2]}});
  }
  if(u.pathname.startsWith('/alerts/'))return failed?new Response('',{status:503}):Response.json({features:[]});
  const row=points.find(x=>u.pathname.includes('/REV/'+x[1]+','+x[2]));assert.ok(row);
  if(u.pathname.endsWith('/forecast/hourly'))return Response.json({properties:{updateTime:hourlyIssue,elevation:{unitCode:'wmoUnit:ft',value:8500},periods:[{startTime:iso(start),endTime:iso(start+hour),temperature:28,temperatureUnit:'F',isDaytime:false,shortForecast:'Snow',windSpeed:'10 mph',windDirection:'SW'}]}});
  return Response.json({properties:{gridId:'REV',gridX:row[1],gridY:row[2],updateTime:gridIssue,windGust:{uom:'wmoUnit:mi_h-1',values:[{validTime:iso(start)+'/PT1H',value:24}]},snowLevel:{uom:'wmoUnit:ft',values:[{validTime:iso(start)+'/PT1H',value:4500}]}}});
 };
 const ctx={waitUntil:p=>pending.push(p)},get=(headers={})=>site.fetch(new Request(origin+path,{headers}),{},ctx);
 try{
  let r=await get();assert.equal((await r.json()).cached,true);assert.deepEqual(matches,[origin+path]);assert.equal(reads.length,0);
  r=await get({'Cache-Control':'no-cache'});assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');
  let d=await r.json();assert.equal(d.group,'rose');assert.equal(d.points.length,4);assert.ok(d.points.every(p=>p.issuedAt===hourlyIssue&&p.gridIssuedAt===gridIssue&&!p.unavailable&&!p.incomplete));
  assert.equal(reads.length,16);
  const stable=reads.filter(x=>x.url.includes('/points/')),fresh=reads.filter(x=>!x.url.includes('/points/'));
  assert.equal(stable.length,4);assert.ok(stable.every(x=>!x.cache&&!x.control));
  assert.equal(fresh.length,12);assert.ok(fresh.every(x=>x.cache==='no-store'&&x.control==='no-cache'));
  assert.ok(fresh.filter(x=>/\/gridpoints\/REV\/\d+,\d+$/.test(x.url)).every(x=>x.accept==='application/geo+json'));
  assert.deepEqual(matches,[origin+path]);assert.equal(puts.length,0);
  // A partial alert listing is not put in the edge cache even without an
  // explicit refresh. It is returned with the known forecast clock intact.
  cached=false;failed=true;r=await get();assert.equal(r.headers.get('Cache-Control'),'no-store');d=await r.json();assert.ok(d.points.every(p=>p.incomplete&&p.issuedAt===hourlyIssue));
  await Promise.all(pending);assert.equal(puts.length,0);
  cached=true;r=await site.fetch(new Request(origin+'/api/operations-news',{headers:{'Cache-Control':'no-cache'}}),{},ctx);assert.equal((await r.json()).cached,true);
 }finally{globalThis.fetch=fetchBefore;if(cachesBefore)Object.defineProperty(globalThis,'caches',cachesBefore);else delete globalThis.caches}
});
