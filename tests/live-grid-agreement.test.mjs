import test from 'node:test';
import assert from 'node:assert/strict';
import {compareGrid,checkLiveGridAgreement} from '../scripts/live-grid-agreement.mjs';
import {forecastPoints} from '../worker/forecast-history.js';
const now=Date.parse('2026-12-31T14:00:00Z'),issue='2026-12-31T13:30:00Z';
const init='2026-12-31T12:00:00Z',next='2026-12-31T18:00:00Z',end='2027-01-01T00:00:00Z';
const point=forecastPoints('upper')[0];
const source=p=>'https://api.weather.gov/gridpoints/'+p.office+'/'+p.x+','+p.y;
function pair(p=point){
 return {raw:{properties:{gridId:p.office,gridX:p.x,gridY:p.y,updateTime:issue,elevation:{unitCode:'wmoUnit:m',value:2500},snowfallAmount:{uom:'wmoUnit:mm',values:[
  {validTime:init+'/PT6H',value:25.4},{validTime:next+'/PT6H',value:50.8}
 ]}}},app:{...p,source:source(p),issuedAt:issue,gridElevationFt:8202,intervals:[
  {start:init,end:next,inches:1},{start:next,end,inches:2}
 ],complete24:{start:init,end,inches:3},remaining:{start:'2026-12-31T14:00:00Z',end,inches:null}}};
}
test('independent raw grid amounts and full exact sums match only the same grid, elevation, issue and window',()=>{
 const {raw,app}=pair();
 const r=compareGrid(point,app,raw,now);
 assert.equal(r.state,'matched-source');assert.equal(r.numericIntervals,2);
 assert.deepEqual(r.intervals,{matched:2,expected:2,extra:0,invalid:0});
 assert.deepEqual(r.totals,{matched:1,unknown:1,mismatch:0});
 assert.equal(compareGrid(point,{...app,issuedAt:'2026-12-31T13:00:00Z'},raw,now).state,'different-issue');
 assert.equal(compareGrid(point,{...app,source:'https://api.weather.gov/gridpoints/STO/91,63'},raw,now).state,'grid-mismatch');
 assert.equal(compareGrid(point,{...app,gridElevationFt:9000},raw,now).state,'elevation-unverified');
 assert.equal(compareGrid(point,{...app,gridDisputes:[{}]},raw,now).state,'same-issue-disputed');
 assert.equal(compareGrid(point,app,null,now).state,'source-unavailable');
});
test('wrong amount, incomplete interval set or fabricated partial accumulation fails independent comparison',()=>{
 const {raw,app}=pair();
 for(const report of [
  {...app,intervals:app.intervals.map((v,i)=>i?{...v,inches:2.1}:v)},
  {...app,intervals:app.intervals.slice(0,1)},
  {...app,intervals:[...app.intervals,app.intervals[0]]},
  {...app,complete24:{...app.complete24,inches:2.5}},
  {...app,remaining:{...app.remaining,inches:2}},
  {...app,remaining:{...app.remaining,inches:0}}
 ])assert.equal(compareGrid(point,report,raw,now).state,'amount-mismatch');
});
test('preserve true zero, unavailable values and ambiguous overlaps without counting duplicate retransmissions',()=>{
 const {raw,app}=pair(),field=raw.properties.snowfallAmount;
 field.values.push({...field.values[0]}, {validTime:'2026-12-31T17:00:00Z/PT2H',value:0},
  {validTime:end+'/PT6H',value:0}, {validTime:'2027-01-01T06:00:00Z/PT6H',value:null});
 app.intervals=[
  ...app.intervals.map(v=>({...v,inches:null})),
  {start:'2026-12-31T17:00:00Z',end:'2026-12-31T19:00:00Z',inches:null},
  {start:end,end:'2027-01-01T06:00:00Z',inches:0},
  {start:'2027-01-01T06:00:00Z',end:'2027-01-01T12:00:00Z',inches:null}
 ];
 app.complete24={start:end,end:'2027-01-01T06:00:00Z',inches:0};
 assert.equal(compareGrid(point,app,raw,now).state,'matched-source');
 app.intervals[0].inches=1;
 assert.equal(compareGrid(point,app,raw,now).state,'amount-mismatch');
 field.values.push({validTime:init+'/PT0H',value:0});
 assert.equal(compareGrid(point,app,raw,now).state,'raw-intervals-unverified');
});
test('three public forecast reads and distinct direct official grid calls verify all named targets without alerts',async()=>{
 const reads=[],bands=['base','mid','upper'],points=bands.flatMap(forecastPoints);
 const fetcher=async (url,options)=>{
  reads.push(url);
  assert.match(options.headers['user-agent'],/TahoeSignalAudit/);
  const band=url==='https://fixture.test/api/storm-brief'?'upper':url.includes('https://fixture.test/api/storm-')?url.split('-').at(-1):null;
  if(band)return Response.json({band,retrievedAt:new Date(now).toISOString(),reports:forecastPoints(band).map(p=>pair(p).app)});
  const p=points.find(v=>source(v)===url);
  assert.ok(p,'only a configured NWS grid may be queried');
  return Response.json(pair(p).raw);
 };
 const options={fetcher,origin:'https://fixture.test',clock:()=>now};
 const r=await checkLiveGridAgreement(options);
 assert.equal(r.status,'grid-source-agreement-verified');assert.equal(r.matched,18);assert.equal(r.total,18);
 assert.equal(r.independentGridRequests,new Set(points.map(source)).size);
 assert.equal(reads.length,3+r.independentGridRequests);
 assert.equal(new Set(reads).size,reads.length);
 const missing=await checkLiveGridAgreement({...options,fetcher:async (url,opt)=>url===source(point)?new Response(null,{status:503}):fetcher(url,opt)});
 assert.equal(missing.status,'grid-source-agreement-incomplete');assert.ok(missing.matched<18);
});
test('older cached grid responses revalidate once through explicit GeoJSON, retaining both source receipts',async()=>{
 const bands=['base','mid','upper'],points=bands.flatMap(forecastPoints),calls=[];
 const fetcher=async(url,opt)=>{
  calls.push([url,opt.headers.accept]);
  if(url.startsWith('https://fixture.test/')){
   const band=url.endsWith('storm-brief')?'upper':url.split('-').at(-1);
   return Response.json({band,retrievedAt:new Date(now).toISOString(),reports:forecastPoints(band).map(p=>pair(p).app)});
  }
  const p=points.find(p=>source(p)===url),raw=pair(p).raw;
  if(opt.headers.accept!=='application/geo+json')raw.properties.updateTime='2026-12-31T13:00:00Z';
  return Response.json(raw,{headers:{date:new Date(now).toUTCString()}});
 };
 const r=await checkLiveGridAgreement({fetcher,origin:'https://fixture.test',clock:()=>now});
 assert.equal(r.matched,18);assert.equal(r.revalidationRequests,r.initialGridRequests);
 assert.equal(r.independentGridRequests,2*r.initialGridRequests);
 assert.ok(r.targets.every(t=>t.initialState==='different-issue'&&t.revalidation.state==='matched-source'&&t.sourceReceipt.date&&t.revalidation.receipt.accept==='application/geo+json'));
 const partial=await checkLiveGridAgreement({fetcher:async(url,opt)=>{
  if(url===source(point)&&opt.headers.accept==='application/geo+json')return new Response(null,{status:403});
  return fetcher(url,opt);
 },origin:'https://fixture.test',clock:()=>now});
 assert.ok(partial.matched<18);assert.equal(partial.targets.find(t=>t.id===point.id&&t.band===point.band).revalidation.receipt.status,403);
});


test('archive receipt is a separate check and must match exact source, issue and direct interval counts',()=>{
 const {raw,app}=pair();
 const r={state:'retained',issue:app.issuedAt,checkedAt:new Date(now).toISOString(),source:app.source,intervals:2,numericIntervals:2};
 assert.equal(compareGrid(point,{...app,rawGridArchive:r},raw,now).archiveReceipt,'matched-receipt');
 for(const wrong of [{...r,intervals:3},{...r,issue:'2026-12-31T13:00:00Z'},{...r,source:'https://api.weather.gov/gridpoints/REV/1,2'},{...r,checkedAt:'2026-12-31T13:00:00Z'}]){const x=compareGrid(point,{...app,rawGridArchive:wrong},raw,now);assert.equal(x.state,'matched-source');assert.equal(x.archiveReceipt,'unverified');}
});

test('bounded JSON-LD alternate tries only persistently older valid official cells and preserves all three observations',async()=>{
 const bands=['base','mid','upper'],points=bands.flatMap(forecastPoints),shared=source(forecastPoints('mid').find(p=>p.id==='rose')),oldIssue='2026-12-31T13:00:00Z';
 const fetcher=(mode,calls)=>async(url,opt)=>{
  calls.push([url,opt.headers.accept]);
  if(url.startsWith('https://fixture.test/')){
   const band=url.endsWith('storm-brief')?'upper':url.split('-').at(-1);
   return Response.json({band,retrievedAt:new Date(now).toISOString(),reports:forecastPoints(band).map(p=>pair(p).app)});
  }
  const p=points.find(p=>source(p)===url),raw=pair(p).raw;
  if(url!==shared)return Response.json(raw);
  if(opt.headers.accept==='application/ld+json'){
   if(mode==='denied')return new Response(null,{status:403});
   const data={'@context':{},...raw.properties};
   if(mode==='older')data.updateTime=oldIssue;
   if(mode==='wrong-grid')data.gridX+=1;
   if(mode==='wrong-amount')data.snowfallAmount.values[0].value=900;
   return Response.json(data,{headers:{'content-type':mode==='wrong-mime'?'application/json':'application/ld+json'}});
  }
  if(mode==='geo-denied'&&opt.headers.accept==='application/geo+json')return new Response(null,{status:403});
  raw.properties.updateTime=oldIssue;return Response.json(raw);
 };
 for(const mode of ['match','denied','older','wrong-grid','wrong-mime','wrong-amount','geo-denied']){
  const calls=[],result=await checkLiveGridAgreement({fetcher:fetcher(mode,calls),origin:'https://fixture.test',clock:()=>now}),targets=result.targets.filter(t=>t.grid==='REV/41/97');
  assert.equal(result.matched,mode==='match'?18:16,mode);
  assert.equal(result.revalidationRequests,1);assert.equal(result.alternateRepresentationRequests,mode==='geo-denied'?0:1);assert.equal(result.independentGridRequests,result.initialGridRequests+1+(mode==='geo-denied'?0:1));
  assert.deepEqual(calls.filter(([u])=>u===shared).map(([,accept])=>accept),['application/geo+json, application/json','application/geo+json',...(mode==='geo-denied'?[]:['application/ld+json'])]);
  assert.ok(targets.every(t=>t.initialState==='different-issue'&&Date.parse(t.initialSourceIssue)===Date.parse(oldIssue)));
  if(mode==='match')assert.ok(targets.every(t=>t.state==='matched-source'&&t.alternateRepresentation.state==='matched-source'&&t.alternateRepresentation.receipt.contentType==='application/ld+json'));
 }
});
test('newer alternate publication of a shared cell invalidates an earlier matched older target',async()=>{
 const bands=['base','mid','upper'],points=bands.flatMap(forecastPoints),shared=source(forecastPoints('mid').find(p=>p.id==='rose')),old='2026-12-31T13:00:00Z';
 const fetcher=async(url,opt)=>{
  if(url.startsWith('https://fixture.test/')){
   const band=url.endsWith('storm-brief')?'upper':url.split('-').at(-1);
   const reports=forecastPoints(band).map(p=>({...pair(p).app,...(p.id==='rose'&&band==='mid'?{issuedAt:old}:{})}));
   return Response.json({band,retrievedAt:new Date(now).toISOString(),reports});
  }
  const p=points.find(p=>source(p)===url),raw=pair(p).raw;
  if(url!==shared)return Response.json(raw);
  if(opt.headers.accept==='application/ld+json')return Response.json({'@context':{},...raw.properties},{headers:{'content-type':'application/ld+json'}});
  raw.properties.updateTime=old;return Response.json(raw);
 };
 const result=await checkLiveGridAgreement({fetcher,origin:'https://fixture.test',clock:()=>now}),mid=result.targets.find(t=>t.id==='rose'&&t.band==='mid'),upper=result.targets.find(t=>t.id==='rose'&&t.band==='upper');
 assert.equal(result.matched,17);assert.equal(mid.initialState,'matched-source');assert.equal(mid.state,'different-issue');assert.equal(upper.state,'matched-source');
 assert.equal(mid.alternateRepresentation.state,'different-issue');assert.equal(upper.alternateRepresentation.state,'matched-source');
});

test('a transient exact-grid source failure gets one verified GeoJSON retry, never on denial, rate limit or requested delay',async()=>{
 const points=['base','mid','upper'].flatMap(forecastPoints),target=source(point);
 for(const [mode,expected] of [['recover',18],['wrong-grid',17],['unavailable',17],['403',17],['429',17],['retry-after',17],['invalid',17]]){
  const calls=[];const fetcher=async(url,opt)=>{
   if(url.startsWith('https://fixture.test/')){
    const band=url.endsWith('storm-brief')?'upper':url.split('-').at(-1);
    return Response.json({band,retrievedAt:new Date(now).toISOString(),reports:forecastPoints(band).map(p=>pair(p).app)});
   }
   const raw=pair(points.find(p=>source(p)===url)).raw;
   if(url===target){
    calls.push(opt.headers.accept);assert.equal(opt.cache,'no-store');
    if(calls.length===1){
     if(mode==='invalid')return new Response('bad-json',{status:200});
     return new Response(null,{status:mode==='403'?403:mode==='429'?429:503,headers:mode==='retry-after'?{'retry-after':'60'}:{}});
    }
    if(mode==='wrong-grid')raw.properties.gridX++;
    if(mode==='unavailable')return new Response(null,{status:503});
   }
   return Response.json(raw);
  };
  const result=await checkLiveGridAgreement({fetcher,origin:'https://fixture.test',clock:()=>now});
  const actual=result.targets.find(t=>t.id===point.id&&t.band===point.band);
  if(['403','429'].includes(mode)){assert.ok(result.matched<=expected&&result.matched<18,mode);assert.equal(result.accessBlocked.httpStatus,+mode)}else assert.equal(result.matched,expected,mode);
  const retry=['recover','wrong-grid','unavailable'].includes(mode);
  assert.equal(calls.length,retry?2:1,mode);assert.equal(result.revalidationRequests,retry?1:0,mode);
  assert.equal(result.alternateRepresentationRequests,0);
  if(retry){assert.equal(actual.sourceReceipt.status,503);assert.equal(actual.revalidation.receipt.accept,'application/geo+json');assert.equal(actual.initialState,'source-unavailable');}
  if(mode==='recover')assert.equal(actual.state,'matched-source');
  if(mode==='wrong-grid')assert.equal(actual.state,'grid-mismatch');
  if(mode==='invalid')assert.equal(actual.sourceReceipt.state,'response-invalid');
 }
});
test('JSON-LD requires the correct MIME and context even when a properties wrapper exists',async()=>{
 const points=['base','mid','upper'].flatMap(forecastPoints),target=source(point);
 for(const mode of ['wrong-mime','no-context','valid']){
  const fetcher=async(url,opt)=>{
   if(url.startsWith('https://fixture.test/')){
    const band=url.endsWith('storm-brief')?'upper':url.split('-').at(-1);
    return Response.json({band,retrievedAt:new Date(now).toISOString(),reports:forecastPoints(band).map(p=>pair(p).app)});
   }
   const raw=pair(points.find(p=>source(p)===url)).raw;
   if(url!==target)return Response.json(raw);
   if(opt.headers.accept==='application/ld+json')return Response.json({...(mode==='no-context'?{}:{'@context':{}}),properties:raw.properties},{headers:{'content-type':mode==='wrong-mime'?'application/json':'application/ld+json'}});
   raw.properties.updateTime='2026-12-31T13:00:00Z';return Response.json(raw);
  };
  const result=await checkLiveGridAgreement({fetcher,origin:'https://fixture.test',clock:()=>now});
  assert.equal(result.matched,mode==='valid'?18:17);
  const x=result.targets.find(t=>t.id===point.id&&t.band===point.band);
  if(mode!=='valid')assert.equal(x.alternateRepresentation.receipt.state,'representation-invalid');
 }
});


test('app forecast audit retains per-band HTTP, clock and target inventory failure diagnostics',async()=>{
 const bands=['base','mid','upper'],points=bands.flatMap(forecastPoints);
 let concurrent=0,peak=0;
 const r=await checkLiveGridAgreement({origin:'https://fixture.test',clock:()=>now,fetcher:async url=>{
  if(url.startsWith('https://fixture.test/')){
   concurrent++;peak=Math.max(peak,concurrent);await new Promise(done=>setImmediate(done));concurrent--;
   const band=url.endsWith('storm-brief')?'upper':url.split('-').at(-1),reports=forecastPoints(band).map(p=>pair(p).app);
   if(band==='mid')return new Response(null,{status:503});
   if(band==='upper')return Response.json({band,retrievedAt:new Date(now-16*60000).toISOString(),reports});
   return Response.json({band,retrievedAt:new Date(now).toISOString(),reports:[...reports,...reports.slice(0,1)]});
  }
  return Response.json(pair(points.find(p=>source(p)===url)).raw);
 }});
 assert.equal(peak,1);assert.equal(r.matched,5);assert.equal(r.appBands.find(b=>b.band==='mid').receipt.status,503);
 assert.ok(r.targets.filter(t=>t.band==='mid').every(t=>t.appCheck.reason==='http-error'&&t.appCheck.receipt.status===503&&t.sourceReceipt.status===200));
 assert.ok(r.targets.filter(t=>t.band==='upper').every(t=>t.appCheck.reason==='retrieval-clock-expired'));
 assert.equal(r.targets.find(t=>t.band==='base'&&t.id==='kirkwood').appCheck.reason,'target-duplicate');
 assert.equal(r.status,'grid-source-agreement-incomplete');
});
test('independent NWS refusal suppresses not-yet-started source reads, not app endpoint evidence',async()=>{
 const points=['base','mid','upper'].flatMap(forecastPoints),calls=[];
 const r=await checkLiveGridAgreement({origin:'https://fixture.test',clock:()=>now,fetcher:async url=>{
  if(url.startsWith('https://fixture.test/')){
   const band=url.endsWith('storm-brief')?'upper':url.split('-').at(-1);
   return Response.json({band,retrievedAt:new Date(now).toISOString(),reports:forecastPoints(band).map(p=>pair(p).app)});
  }
  calls.push(url);
  if(url===source(points[0]))return new Response(null,{status:403});
  return Response.json(pair(points.find(p=>source(p)===url)).raw);
 }});
 assert.equal(r.accessBlocked.httpStatus,403);assert.equal(r.independentGridRequests,calls.length);assert.ok(calls.length<16);
 assert.equal(r.revalidationRequests,0);assert.ok(r.targets.some(t=>t.sourceReceipt.state==='suppressed-after-denial'&&t.sourceReceipt.requested===false));
 assert.ok(r.appBands.every(b=>b.receipt.status===200));assert.notEqual(r.status,'grid-source-agreement-verified');
});