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

test('exact corridor product lag recovery validates JSON-LD at the same cell, exposes receipts and withholds unresolved raw metrics',async()=>{
 const now=Date.now(),hour=3600000,iso=n=>new Date(n).toISOString(),old=iso(now-5*hour),fresh=iso(now-hour),start=Math.floor(now/hour)*hour;
 const fetchBefore=globalThis.fetch,cachesBefore=Object.getOwnPropertyDescriptor(globalThis,'caches');
 try{
  delete globalThis.caches;
  for(const mode of ['recover','same-issue','wrong-cell','wrong-height','wrong-mime','denied','unchanged','already-current','initial-denied']){
   const reads=[];
   globalThis.fetch=async(url,opt)=>{
    const u=new URL(url),accept=opt?.headers?.Accept;
    if(u.pathname.startsWith('/points/'))return Response.json({properties:{gridId:'REV',gridX:41,gridY:98}});
    if(u.pathname.startsWith('/alerts/'))return Response.json({features:[]});
    reads.push({url:u.href,accept,cache:opt.cache,control:opt.headers['Cache-Control']});
    const elevation={unitCode:'wmoUnit:ft',value:8500},identity={gridId:'REV',gridX:41,gridY:98};
    if(u.pathname.endsWith('/forecast/hourly'))return Response.json({properties:{...identity,updateTime:fresh,elevation,periods:[{startTime:iso(start),endTime:iso(start+hour),temperature:28,temperatureUnit:'F',isDaytime:false,shortForecast:'Snow'}]}});
    const alt=accept==='application/ld+json',issued=mode==='already-current'||alt&&mode!=='same-issue'&&mode!=='unchanged'?fresh:old;
    if(mode==='initial-denied'&&!alt||mode==='denied'&&alt)return new Response('',{status:403});
    const p={...identity,updateTime:issued,elevation,windGust:{uom:'wmoUnit:mi_h-1',values:[{validTime:iso(start)+'/PT1H',value:alt&&mode!=='unchanged'?39:12}]},snowLevel:{uom:'wmoUnit:ft',values:[{validTime:iso(start)+'/PT1H',value:4500}]}};
    if(alt&&mode==='wrong-cell')p.gridX=42;
    if(alt&&mode==='wrong-height')p.elevation={...elevation,value:8600};
    return alt?Response.json({'@context':{},...p},{headers:{'content-type':mode==='wrong-mime'?'application/json':'application/ld+json'}}):Response.json({properties:p});
   };
   const r=await site.fetch(new Request(origin+path),{},{}),d=await r.json();
   assert.equal(r.status,200,mode);assert.equal(d.points.length,4);
   const check=d.points[0].gridRepresentationCheck,expectedCalls=['already-current','initial-denied'].includes(mode)?2:3;
   assert.equal(reads.length,expectedCalls,mode+' shared cell read count');
   assert.ok(reads.every(x=>x.cache==='no-store'&&x.control==='no-cache'));
   assert.equal(reads[1].accept,'application/geo+json');
   if(expectedCalls===3){assert.equal(reads[2].accept,'application/ld+json');assert.equal(reads[2].url,reads[1].url)}
   for(const point of d.points){
    assert.equal(point.issuedAt,fresh);
    if(mode==='recover'){assert.equal(point.gridIssuedAt,fresh);assert.equal(point.hours[0].gustMph,39);assert.equal(check.state,'recovered');assert.equal(check.selected,'jsonld')}
    else if(mode==='already-current'){assert.equal(point.gridIssuedAt,fresh);assert.equal(point.hours[0].gustMph,12);assert.equal(check,undefined)}
    else if(mode==='initial-denied'){assert.equal(point.gridIssuedAt,null);assert.equal(point.hours[0].gustMph,null);assert.equal(check,undefined)}
    else{
     assert.equal(point.gridIssuedAt,old);assert.equal(point.hours[0].gustMph,null);assert.equal(point.hours[0].snowLevelFt,null);
     assert.equal(check.state,mode==='same-issue'?'same-issue-grid-conflict':'older-grid-unresolved');
     assert.equal(r.headers.get('Cache-Control'),'no-store');
    }
   }
  }
 }finally{globalThis.fetch=fetchBefore;if(cachesBefore)Object.defineProperty(globalThis,'caches',cachesBefore);else delete globalThis.caches}
});

test('both hourly and raw corridor products lag same-office peer: exact target reread only, otherwise withhold',async()=>{
 const now=Date.now(),hour=3600000,iso=n=>new Date(n).toISOString(),old=iso(now-6*hour),fresh=iso(now-hour),start=Math.floor(now/hour)*hour;
 const originalFetch=globalThis.fetch,cachesBefore=Object.getOwnPropertyDescriptor(globalThis,'caches');
 const points=[['39.4498,-119.7766',46,102],['39.3379,-119.8616',42,98],['39.3280,-119.8850',41,98],['39.3116,-119.8998',40,97]];
 const target='/gridpoints/REV/41,98';
 try{
  delete globalThis.caches;
  for(const mode of ['recover','unchanged','wrong-height','denied','initial-other-denial']){
   const calls=[];
   globalThis.fetch=async(url,opt)=>{
    const u=new URL(url);
    if(u.pathname.startsWith('/points/')){const row=points.find(x=>u.pathname.endsWith(x[0]));return Response.json({properties:{gridId:'REV',gridX:row[1],gridY:row[2]}});}
    if(u.pathname.startsWith('/alerts/'))return Response.json({features:[]});
    const row=points.find(x=>u.pathname.includes('/REV/'+x[1]+','+x[2]));assert.ok(row);
    calls.push(u.pathname);const recheck=calls.filter(x=>x===u.pathname).length===2;
    if(recheck&&mode==='denied'||mode==='initial-other-denial'&&u.pathname==='/gridpoints/REV/40,97')return new Response('',{status:403});
    const lag=u.pathname.includes(target),issue=lag&&(!recheck||mode==='unchanged')?old:fresh;
    const identity={gridId:'REV',gridX:row[1],gridY:row[2]},elevation={unitCode:'wmoUnit:ft',value:lag&&recheck&&mode==='wrong-height'?8600:8500};
    if(u.pathname.endsWith('/forecast/hourly'))return Response.json({properties:{...identity,updateTime:issue,elevation,periods:[{startTime:iso(start),endTime:iso(start+hour),temperature:lag?31:60,temperatureUnit:'F',isDaytime:true,shortForecast:'Snow'}]}});
    return Response.json({properties:{...identity,updateTime:issue,elevation,windGust:{uom:'wmoUnit:mi_h-1',values:[{validTime:iso(start)+'/PT1H',value:lag?14:39}]}}});
   };
   const r=await site.fetch(new Request(origin+path,{headers:{'Cache-Control':'no-cache'}}),{},{}),d=await r.json();
   assert.equal(r.status,200,mode);const lag=d.points.find(p=>p.gridId==='REV/41,98');assert.ok(lag,mode);
   assert.equal(lag.officePeerLag.initialHourlyIssue,old);assert.equal(lag.officePeerLag.initialGridIssue,old);
   assert.equal(calls.filter(x=>x===target).length,mode==='initial-other-denial'?1:2);
   assert.equal(calls.filter(x=>x===target+'/forecast/hourly').length,mode==='initial-other-denial'?1:2);
   assert.equal(calls.length,mode==='initial-other-denial'?8:10);
   if(mode==='recover'){assert.equal(lag.officePeerLag.state,'recovered');assert.equal(lag.issuedAt,fresh);assert.equal(lag.gridIssuedAt,fresh);assert.equal(lag.hours[0].temperatureF,31);assert.equal(lag.hours[0].gustMph,14);}
   else{assert.equal(lag.officePeerLag.state,'unresolved',mode);assert.equal(lag.unavailable,true);assert.deepEqual(lag.hours,[]);assert.equal(lag.issuedAt,old);}
   if(mode==='initial-other-denial')assert.equal(lag.officePeerLag.reason,'suppressed-after-denial');
  }
 }finally{globalThis.fetch=originalFetch;if(cachesBefore)Object.defineProperty(globalThis,'caches',cachesBefore);else delete globalThis.caches}
});
