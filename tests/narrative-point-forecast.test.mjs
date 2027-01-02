import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchMountainForecasts,fetchWinterWarnings} from '../worker/observations.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';

// Exact metadata and forecast-grid elevation verified from NWS /points and
// /gridpoints/.../forecast on Dec 31, 2026 at 11:26 PM Pacific.
const points=[
 ['kirkwood',38.69,-120,'STO',94,63,'CAZ136',8802,8360],
 ['heavenly',38.92,-119.92,'REV',36,80,'CAZ072',8146,8540],
 ['northstar',39.3,-120.18,'REV',30,98,'CAZ072',6483,6500],
 ['alpine',39.14,-120.22,'REV',28,92,'CAZ072',7379,6750],
 ['palisades',39.19,-120.27,'STO',88,87,'CAZ133',8599,8010],
 ['rose',39.32,-119.89,'REV',41,97,'NVZ002',9416,8810]
];
const now=Date.parse('2027-01-01T07:30Z'),hour=3600000,at=h=>new Date(now+h*hour).toISOString();
const pointURL=p=>'https://api.weather.gov/points/'+p[1]+','+p[2];
const gridURL=p=>'https://api.weather.gov/gridpoints/'+p[3]+'/'+p[4]+','+p[5]+'/forecast';
const metadata=p=>({geometry:{type:'Point',coordinates:[p[2],p[1]]},properties:{gridId:p[3],gridX:p[4],gridY:p[5],forecastZone:'https://api.weather.gov/zones/forecast/'+p[6],forecast:gridURL(p)}});
const grid=p=>({properties:{gridId:p[3],gridX:p[4],gridY:p[5],elevation:{unitCode:'wmoUnit:m',value:p[7]*0.3048},updateTime:at(-1),periods:[{name:'Tonight',startTime:at(-2),endTime:at(6),shortForecast:'Snow',detailedForecast:'Snow. New snow accumulation of 1 to 3 inches possible.',temperature:24,temperatureUnit:'F'}]}});
const reader=async url=>{const p=points.find(p=>pointURL(p)===url||gridURL(p)===url);if(!p)throw Error('wrong URL '+url);return url===pointURL(p)?metadata(p):grid(p)};

test('legacy narrative point forecasts keep original geographic targets but use the actual NWS grid elevation, not the nearby SNOTEL elevation',async()=>{
 const db=database(),brief=await fetchMountainForecasts(reader,db,now);
 assert.equal(brief.reports.length,6);
 for(const [i,p] of points.entries()){
  const r=brief.reports[i];assert.equal(r.id,p[0]);assert.equal(r.gridElevationFt,p[7]);assert.equal(r.elevation,p[7]);assert.equal(r.stationElevationFt,p[8]);assert.equal(r.forecastSource,gridURL(p));assert.equal(r.pointZoneMapping.source,pointURL(p));assert.equal(r.pointZoneMapping.cached,false);assert.equal(r.issuedAt,at(-1));assert.equal(r.periods.length,1);
 }
 const app=page({now:at(0)});await app.settle();
 app.run('renderOutlook('+JSON.stringify(brief)+')');const html=app.elements.get('resortOutlook').innerHTML;
 assert.match(html,/8,802 ft NWS forecast elevation/);assert.match(html,/8,146 ft NWS forecast elevation/);assert.match(html,/9,416 ft NWS forecast elevation/);assert.match(html,/not a resort stake or summit reading/);assert.match(html,/NWS forecast data \(live link\)/);assert.doesNotMatch(html,/8360 ft|8540 ft|8810 ft|8,360 ft|8,540 ft|8,810 ft/);
});

test('a transport outage on /points preserves exact official forecast retrieval, records retained mapping, and cannot verify clear warning coverage',async()=>{
 const db=database(),read=async url=>{if(url.includes('/points/'))throw Error('point unavailable');return reader(url)};
 const brief=await fetchMountainForecasts(read,db,now);
 assert.ok(brief.reports.every(r=>!r.unavailable&&r.pointZoneMapping.cached&&r.periods.length===1));
 const warnings=await fetchWinterWarnings(async()=>({features:[]}),brief.reports);assert.ok(warnings.groups.every(g=>g.unavailable&&g.mappingIncomplete));
 const app=page({now:at(0)});await app.settle();app.run('renderOutlook('+JSON.stringify(brief)+')');
 assert.match(app.elements.get('resortOutlook').innerHTML,/Last verified NWS point zone/);
});

test('a contradictory live point, wrong forecast grid, future issue, or no periods is unavailable rather than rescued using a different target',async()=>{
 const p=points[0];
 for(const patch of [m=>({...m,geometry:{type:'Point',coordinates:[-119,38]}}),m=>({...m,properties:{...m.properties,forecast:gridURL(points[1])}})]){
  const brief=await fetchMountainForecasts(async url=>url===pointURL(p)?patch(metadata(p)):reader(url),database(),now);assert.equal(brief.reports[0].unavailable,true);assert.equal(brief.reports[0].pointZoneMapping,undefined);
 }
 for(const patch of [f=>({...f,properties:{...f.properties,gridX:1}}),f=>({...f,properties:{...f.properties,updateTime:at(10)}}),f=>({...f,properties:{...f.properties,periods:[]}})]){
  const brief=await fetchMountainForecasts(async url=>url===gridURL(p)?patch(grid(p)):reader(url),database(),now);assert.equal(brief.reports[0].unavailable,true);assert.equal(brief.reports[0].elevation,null);
 }
 const missingHeight=await fetchMountainForecasts(async url=>url===gridURL(p)?{properties:{...grid(p).properties,elevation:null}}:reader(url),database(),now);
 assert.equal(missingHeight.reports[0].gridElevationFt,null);assert.equal(missingHeight.reports[0].elevation,null);assert.equal(missingHeight.reports[0].stationElevationFt,8360);
 const app=page({now:at(0)});await app.settle();app.run('renderOutlook('+JSON.stringify(missingHeight)+')');assert.match(app.elements.get('resortOutlook').innerHTML,/NWS forecast elevation unavailable/);
});

test('an actual grid transport failure exposes only a dated prior narrative; no current planning or forecast-watch value is borrowed',async()=>{
 const db=database(),first=await fetchMountainForecasts(reader,db,now),p=points[0];
 const next=now+60000,brief=await fetchMountainForecasts(async url=>{if(url===gridURL(p))throw Error('Source returned 503');return reader(url)},db,next);
 const r=brief.reports[0];assert.equal(r.unavailable,true);assert.equal(r.forecastRead,'transport-unavailable');assert.equal(r.periods,undefined);assert.equal(r.issuedAt,undefined);assert.equal(r.checkedAt,new Date(next).toISOString());
 assert.equal(r.priorForecast.issuedAt,first.reports[0].issuedAt);assert.equal(r.priorForecast.savedAt,at(0));assert.equal(r.priorForecast.gridElevationFt,8802);assert.deepEqual(r.priorForecast.periods,JSON.parse(JSON.stringify(first.reports[0].periods)));
 assert.ok(brief.reports.slice(1).every(x=>x.forecastRead==='direct'&&!x.priorForecast));
 const {pushSnapshot}=await import('../worker/push.js');
 assert.equal(pushSnapshot({kind:'forecast',area:'kirkwood'},{'mountain-forecast':brief},next),null);
 const app=page({now:new Date(next).toISOString()});await app.settle();
 app.run('renderOutlook('+JSON.stringify(brief)+')');
 const html=app.elements.get('resortOutlook').innerHTML;
 assert.match(html,/Kirkwood<\/strong> · Forecast unavailable · saved reference available/);assert.match(html,/Last verified forecast/);assert.match(html,/Prior reference only, not current weather or a travel window/);assert.match(html,/8,802 ft NWS forecast elevation/);
 assert.equal(app.run('planWeather("kirkwood","2027-01-01",'+JSON.stringify(brief)+')'),null);
 const restored=await fetchMountainForecasts(reader,db,next+60000);
 assert.equal(restored.reports[0].forecastRead,'direct');assert.equal(restored.reports[0].priorForecast,undefined);
});

test('a rollback is not current, and invalid, corrupt or expired evidence never substitutes for a current grid',async()=>{
 const db=database(),p=points[0],later=now+60000;await fetchMountainForecasts(reader,db,now);
 const older=await fetchMountainForecasts(async url=>url===gridURL(p)?{properties:{...grid(p).properties,updateTime:at(-2)}}:reader(url),db,later);
 assert.equal(older.reports[0].forecastRead,'older-issue-returned');assert.equal(older.reports[0].returnedIssue,at(-2));assert.equal(older.reports[0].priorForecast.issuedAt,at(-1));assert.equal(older.reports[0].unavailable,true);
 const wrong=await fetchMountainForecasts(async url=>url===gridURL(p)?{properties:{...grid(p).properties,gridX:999}}:reader(url),db,later);
 assert.equal(wrong.reports[0].forecastRead,'grid-unverified');assert.equal(wrong.reports[0].priorForecast,undefined);
 const wrongPoint=await fetchMountainForecasts(async url=>url===pointURL(p)?{...metadata(p),properties:{...metadata(p).properties,forecast:gridURL(points[1])}}:reader(url),db,later);
 assert.equal(wrongPoint.reports[0].forecastRead,'point-unverified');assert.equal(wrongPoint.reports[0].priorForecast,undefined);
 const expired=await fetchMountainForecasts(async url=>{if(url===gridURL(p))throw Error();return reader(url)},db,now+25*hour);
 assert.equal(expired.reports[0].priorForecast,undefined);
 db.sql.prepare("UPDATE evidence_cache SET payload=json_set(payload,'$.grid[1]',999) WHERE cache_key LIKE 'nws-narrative:kirkwood:%'").run();
 const corrupt=await fetchMountainForecasts(async url=>{if(url===gridURL(p))throw Error();return reader(url)},db,later);
 assert.equal(corrupt.reports[0].priorForecast,undefined);
});

test('an exact narrative rollback receives one bounded revalidation, preserving actual rolling period times',async()=>{
 const db=database(),p=points[0],later=now+60000;
 await fetchMountainForecasts(reader,db,now);
 const calls=[];
 const result=await fetchMountainForecasts(async(url,revalidate)=>{
  if([gridURL(p),gridURL(p)+'?units=us'].includes(url)){
   calls.push({url,revalidate});
   if(calls.length===1)return {properties:{...grid(p).properties,updateTime:at(-2)}};
   const f=grid(p);f.properties.generatedAt=new Date(later).toISOString();f.properties.periods[0].startTime=at(-1);
   return f;
  }return reader(url);
 },db,later);
 const r=result.reports[0];
 assert.deepEqual(calls,[{url:gridURL(p),revalidate:true},{url:gridURL(p)+'?units=us',revalidate:true}]);
 assert.equal(r.forecastRead,'direct');assert.equal(r.issuedAt,at(-1));
 assert.equal(r.generatedAt,new Date(later).toISOString());
 assert.equal(r.periods[0].startTime,at(-1));
 assert.deepEqual(r.revalidation,{source:gridURL(p)+'?units=us',reason:'rollback',initialIssue:at(-2),initialGeneratedAt:null,initialReadAt:new Date(later).toISOString(),returnedIssue:at(-1),returnedGeneratedAt:new Date(later).toISOString(),readAt:new Date(later).toISOString(),recovered:true});
 assert.equal(r.forecastReadSource,gridURL(p)+'?units=us');
 assert.equal(r.priorForecast,undefined);
});
test('failed, incorrect-grid, incomplete or still-older revalidation never publishes a current forecast',async()=>{
 const p=points[0],later=now+60000;
 for(const bad of ['wrong','empty','older','transport','unidentified']){
  const db=database();await fetchMountainForecasts(reader,db,now);let calls=0;
  const result=await fetchMountainForecasts(async(url,refresh)=>{
   if(![gridURL(p),gridURL(p)+'?units=us'].includes(url))return reader(url);
   assert.equal(refresh,true);calls++;
   if(calls===1||bad==='older')return {properties:{...grid(p).properties,updateTime:at(-2)}};
   if(bad==='transport')throw Error('transport');
   const f=grid(p);
   if(bad==='wrong')f.properties.gridX=999;
   if(bad==='empty')f.properties.periods=[];
   if(bad==='unidentified'){delete f.properties.gridId;delete f.properties.gridX;delete f.properties.gridY}
   return f;
  },db,later);
  const r=result.reports[0];assert.equal(calls,2,bad);assert.equal(r.forecastRead,'older-issue-returned',bad);
  assert.equal(r.revalidation.recovered,false,bad);assert.equal(r.periods,undefined,bad);
  assert.equal(r.priorForecast.issuedAt,at(-1),bad);
 }
});

test('documented US units representation preserves newer source generation and exact first period, even with same issue',async()=>{
 const db=database(),p=points[0],t=now+hour,oldGenerated=at(-.2),newGenerated=at(1),calls=[];
 const make=(generated,start)=>{const f=grid(p);f.properties.generatedAt=generated;f.properties.periods[0].startTime=start;return f};
 const next=await fetchMountainForecasts(async(url,refresh)=>{
  if(url===gridURL(p)||url===gridURL(p)+'?units=us'){
   calls.push({url,refresh});return url.endsWith('?units=us')?make(newGenerated,at(.5)):make(oldGenerated,at(-.5));
  }return reader(url);
 },db,t);
 const r=next.reports[0];
 assert.equal(r.issuedAt,at(-1));assert.equal(r.generatedAt,newGenerated);assert.equal(r.forecastReadSource,gridURL(p)+'?units=us');assert.equal(r.periods[0].startTime,at(.5));assert.equal(r.revalidation.reason,'rolling-generation');assert.equal(r.revalidation.recovered,true);
 assert.deepEqual(calls,[{url:gridURL(p),refresh:true},{url:gridURL(p)+'?units=us',refresh:true}]);
 const h=page({now:at(1)});await h.settle();h.run('renderOutlook('+JSON.stringify(next)+')');const html=h.elements.get('resortOutlook').innerHTML;
 assert.match(html,/forecast\?units=us" target="_blank"/);assert.match(html,/generated Jan 1, 12:30 AM PT/);
 const subsequent=await fetchMountainForecasts(async(url)=>[gridURL(p),gridURL(p)+'?units=us'].includes(url)?make(oldGenerated,at(-.5)):reader(url),db,t+60000);
 const prior=subsequent.reports[0];assert.equal(prior.forecastRead,'older-generation-returned');assert.equal(prior.periods,undefined);assert.equal(prior.priorForecast.generatedAt,newGenerated);assert.equal(prior.priorForecast.readSource,gridURL(p)+'?units=us');assert.equal(prior.priorForecast.periods[0].startTime,at(.5));
});
test('transport failure can recover from exact documented representation, but wrong-grid alternate cannot',async()=>{
 const p=points[0];for(const wrong of [false,true]){
  const x=await fetchMountainForecasts(async(url)=>{if(url===gridURL(p))throw Error('canonical failed');if(url===gridURL(p)+'?units=us'){const f=grid(p);if(wrong)f.properties.gridY=88;return f}return reader(url)},database(),now);
  const r=x.reports[0];assert.equal(r.revalidation.reason,'transport');assert.equal(r.revalidation.recovered,!wrong);if(wrong){assert.equal(r.unavailable,true);assert.equal(r.periods,undefined)}else{assert.equal(r.forecastReadSource,gridURL(p)+'?units=us');assert.equal(r.issuedAt,at(-1))}
 }
});

test('same-issue identical active period representation remains current when cached generation is seconds newer, including alternate recovery',async()=>{
 const p=points[0],db=database(),t=now+hour;
 const make=(gen,start=at(.5))=>{const f=grid(p);f.properties.generatedAt=gen;f.properties.periods[0].startTime=start;return f};
 const savedGen=new Date(t-1000).toISOString(), earlierGen=new Date(t-5000).toISOString(),oldGen=at(-.2);
 const read=(canonical,alternate)=>async url=>url===gridURL(p)?canonical:url===gridURL(p)+'?units=us'?alternate:reader(url);
 const saved=await fetchMountainForecasts(read(make(savedGen),make(savedGen)),db,t);
 assert.equal(saved.reports[0].generatedAt,savedGen);
 const equivalent=await fetchMountainForecasts(read(make(earlierGen),make(earlierGen)),db,t+1000);
 const same=equivalent.reports[0];assert.equal(same.forecastRead,'direct');assert.equal(same.generatedAt,earlierGen);assert.equal(same.lastVerifiedGenerationAt,savedGen);assert.equal(same.generationAgreement,'same-active-periods');
 const recovered=await fetchMountainForecasts(read(make(oldGen,at(-.5)),make(earlierGen)),db,t+2000);
 const r=recovered.reports[0];assert.equal(r.forecastRead,'direct');assert.equal(r.generatedAt,earlierGen);assert.equal(r.forecastReadSource,gridURL(p)+'?units=us');assert.equal(r.revalidation.recovered,true);assert.equal(r.generationAgreement,'same-active-periods');assert.deepEqual(r.periods,saved.reports[0].periods);
 const cache=db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key LIKE 'nws-narrative:kirkwood:%'").get();assert.equal(JSON.parse(cache.payload).generatedAt,savedGen);
 const h=page({now:new Date(t+2000).toISOString()});await h.settle();h.run('renderOutlook('+JSON.stringify(recovered)+')');assert.match(h.elements.get('resortOutlook').innerHTML,/same issue and active periods independently re-read/);
 for(const mutate of [f=>f.properties.periods[0].temperature++,f=>f.properties.periods[0].detailedForecast+=' changed',f=>f.properties.periods[0].startTime=at(-.5),f=>f.properties.elevation.value++,f=>delete f.properties.generatedAt]){
  const different=make(earlierGen);mutate(different);const response=await fetchMountainForecasts(read(different,different),db,t+3000);
  assert.equal(response.reports[0].forecastRead,'older-generation-returned');assert.equal(response.reports[0].periods,undefined);assert.equal(response.reports[0].priorForecast.generatedAt,savedGen);
 }
});

test('public nearby forecast requests bypass the HTTP cache only on exact daily grid products',async t=>{
 t.mock.timers.enable({apis:['Date'],now});
 const seen=[];
 t.mock.method(globalThis,'fetch',async(url,options={})=>{
  seen.push({url:String(url),cache:options.cache,header:options.headers?.['Cache-Control']});
  if(String(url).includes('/alerts/active?'))return Response.json({features:[]});
  try{return Response.json(await reader(String(url)))}catch{return new Response(null,{status:503})}
 });
 const {default:site}=await import('../worker/index.js?fresh-narrative-cache');
 const response=await site.fetch(new Request('https://site.test/api/mountain-forecast'),{});
 assert.equal(response.status,200);
 const data=await response.json();assert.ok(data.reports.every(r=>r.forecastRead==='direct'));
 const daily=seen.filter(r=>points.some(p=>gridURL(p)===r.url));assert.equal(daily.length,6);
 assert.ok(daily.every(r=>r.cache==='no-store'&&r.header==='no-cache'));
 assert.ok(seen.filter(r=>!daily.includes(r)).every(r=>r.cache===undefined));
});

test('matching exact future narrative periods survive a stale rolling first window without enabling watches or trip forecasts',async()=>{
 const p=points[0],db=database(),later=now+hour;
 const make=(gen,start=at(.5))=>{const f=grid(p);f.properties.generatedAt=gen;const first=f.properties.periods[0];first.startTime=start;first.endTime=at(6);f.properties.periods.push({...first,name:'Friday',startTime:at(6),endTime:at(18)},{...first,name:'Friday Night',startTime:at(18),endTime:at(30),temperature:18});return f};
 const saved=make(at(.9)),canonical=make(at(.1),at(-.5)),alternate=make(at(.2),at(-.5));
 const read=(a,b)=>async url=>url===gridURL(p)?a:url===gridURL(p)+'?units=us'?b:reader(url);
 await fetchMountainForecasts(read(saved,saved),db,later);
 const result=await fetchMountainForecasts(read(canonical,alternate),db,later+1000),r=result.reports[0];
 assert.equal(r.forecastRead,'older-generation-returned');assert.equal(r.unavailable,true);assert.equal(r.periods,undefined);assert.equal(r.issuedAt,undefined);
 assert.equal(r.partialForecast.state,'matched-future-periods-only');assert.deepEqual(r.partialForecast.periods.map(p=>p.name),['Friday','Friday Night']);assert.equal(r.partialForecast.issuedAt,r.priorForecast.issuedAt);assert.equal(r.partialForecast.gridElevationFt,8802);assert.equal(r.partialForecast.reads.length,2);assert.equal(r.partialForecast.savedActivePeriods,3);
 assert.equal(r.forecastReadSource,gridURL(p));assert.equal(r.partialForecast.basis,'saved-issue');assert.equal(r.partialForecast.readSource,r.forecastReadSource);
 assert.equal(r.partialForecast.savedSourceReadAt,r.priorForecast.sourceReadAt);assert.equal(r.partialForecast.savedSource,r.priorForecast.readSource);
 assert.equal(r.partialForecast.reads.find(x=>x.source===r.forecastReadSource).readAt,r.sourceReadAt);
 const {pushSnapshot}=await import('../worker/push.js');assert.equal(pushSnapshot({kind:'forecast',area:'kirkwood'},{'mountain-forecast':result},later+1000),null);
 const h=page({now:new Date(later+1000).toISOString()});await h.settle();h.run('renderOutlook('+JSON.stringify(result)+')');const html=h.elements.get('resortOutlook').innerHTML;
 assert.match(html,/Kirkwood<\/strong> · 2 matching future periods · near-term unverified/);assert.match(html,/2 matching future forecast periods/);assert.match(html,/Near-term forecast unverified/);assert.match(html,/not a complete current forecast or a travel recommendation/i);assert.match(html,/8,802 ft NWS forecast elevation/);assert.match(html,/Source and generation times/);
 assert.equal(h.run('planWeather("kirkwood","2027-01-01",'+JSON.stringify(result)+')'),null);
 // A failed refresh or expired receipt cannot advertise even these prior matches.
 h.run('renderOutlook('+JSON.stringify(result)+',true)');assert.doesNotMatch(h.elements.get('resortOutlook').innerHTML,/matching future period/);
 const expired=page({now:new Date(later+21*60000).toISOString()});await expired.settle();expired.run('renderOutlook('+JSON.stringify(result)+')');assert.doesNotMatch(expired.elements.get('resortOutlook').innerHTML,/matching future period/);
 // One conflicting same-issue alternate excludes that entire window, not just the differing field.
 const changed=structuredClone(alternate);changed.properties.periods[1].temperature++;
 const partial=await fetchMountainForecasts(read(canonical,changed),db,later+2000);
 assert.deepEqual(partial.reports[0].partialForecast.periods.map(p=>p.name),['Friday Night']);
 // A duplicate/overlapping interval is not counted as matching evidence.
 const duplicated=structuredClone(alternate);duplicated.properties.periods.push(duplicated.properties.periods[2]);
 const one=await fetchMountainForecasts(read(canonical,duplicated),db,later+3000);assert.deepEqual(one.reports[0].partialForecast.periods.map(p=>p.name),['Friday']);
 for(const mutate of [f=>f.properties.updateTime=at(-2),f=>f.properties.elevation.value++,f=>delete f.properties.generatedAt,f=>{delete f.properties.gridId;delete f.properties.gridX;delete f.properties.gridY}]){
  const invalid=structuredClone(canonical);mutate(invalid);const out=await fetchMountainForecasts(read(invalid,invalid),db,later+4000);assert.equal(out.reports[0].partialForecast,undefined);
 }
 const wrongAlt=structuredClone(alternate);wrongAlt.properties.elevation.value++;
 const out=await fetchMountainForecasts(read(canonical,wrongAlt),db,later+5000);assert.equal(out.reports[0].partialForecast,undefined);
});

test('narrative source refusal does not trigger a same-host alternate and retains only saved reference',async()=>{
 const p=points[0],db=database();await fetchMountainForecasts(reader,db,now);
 for(const status of [401,403,404,429,451]){
  const seen=[];
  const x=await fetchMountainForecasts(async url=>{
   seen.push(url);
   if(url===gridURL(p))throw Error('Source returned '+status);
   return reader(url);
  },db,now+60000);
  const r=x.reports[0];assert.equal(r.unavailable,true);assert.equal(r.forecastRead,'transport-unavailable');
  assert.equal(r.transportFailure.httpStatus,status);
  assert.equal(r.periods,undefined);assert.equal(r.priorForecast.issuedAt,at(-1));
  assert.ok(!seen.includes(gridURL(p)+'?units=us'));
 }
});

test('prior-hour current window after bounded revalidation exposes only matching complete future periods, even without a retained issue',async()=>{
 const p=points[0],db=database(),t=now+hour;
 const feature=(gen,start,description)=>{const f=grid(p);f.properties.generatedAt=gen;Object.assign(f.properties.periods[0],{name:'Current',startTime:start,detailedForecast:description});const first=f.properties.periods[0];f.properties.periods.push({...first,name:'Friday',startTime:at(6),endTime:at(18),detailedForecast:'Snow tonight'},{...first,name:'Friday Night',startTime:at(18),endTime:at(30),temperature:18,detailedForecast:'Snow showers'});return f};
 const canonical=feature(at(-.1),at(-.5),'Snow and wind'),alt=feature(at(.2),at(.25),'Snow');
 const read=(a,b,calls)=>async url=>{if(url===gridURL(p)||url===gridURL(p)+'?units=us'){calls?.push(url);return url.endsWith('?units=us')?b:a}return reader(url)};
 const calls=[],result=await fetchMountainForecasts(read(canonical,alt,calls),db,t),r=result.reports[0];
 assert.deepEqual(calls,[gridURL(p),gridURL(p)+'?units=us']);
 assert.equal(r.forecastRead,'rolling-generation-unverified');assert.equal(r.forecastReadSource,gridURL(p)+'?units=us');
 assert.equal(r.unavailable,true);assert.equal(r.periods,undefined);assert.equal(r.priorForecast,undefined);
 assert.equal(r.returnedGeneratedAt,at(.2));assert.equal(r.partialForecast.basis,'two-presentations');
 assert.equal(r.partialForecast.referenceGenerationAt,at(.2));assert.equal(r.partialForecast.readSource,r.forecastReadSource);
 assert.deepEqual(r.partialForecast.periods.map(v=>v.name),['Friday','Friday Night']);
 assert.equal(r.partialForecast.savedGenerationAt,undefined);
 assert.equal(db.sql.prepare("SELECT COUNT(*) n FROM evidence_cache WHERE cache_key LIKE 'nws-narrative:kirkwood:%'").get().n,0);
 const {pushSnapshot}=await import('../worker/push.js');assert.equal(pushSnapshot({kind:'forecast',area:'kirkwood'},{'mountain-forecast':result},t),null);
 const h=page({now:new Date(t).toISOString()});await h.settle();h.run('renderOutlook('+JSON.stringify(result)+')');
 const html=h.elements.get('resortOutlook').innerHTML;assert.match(html,/2 matching future periods · near-term unverified/);assert.match(html,/two representations of the same NWS issue/);assert.match(html,/from an earlier hour/);assert.match(html,/Selected source generation/);assert.doesNotMatch(html,/Last verified forecast/);
 assert.equal(h.run('planWeather("kirkwood","2027-01-01",'+JSON.stringify(result)+')'),null);
 const wrong=structuredClone(alt);wrong.properties.periods[1].temperature++;
 const partial=await fetchMountainForecasts(read(canonical,wrong),db,t+1000);
 assert.deepEqual(partial.reports[0].partialForecast.periods.map(v=>v.name),['Friday Night']);
 for(const mutate of [f=>f.properties.gridX=999,f=>f.properties.elevation.value++,f=>f.properties.updateTime=at(-2)]){
  const bad=structuredClone(alt);mutate(bad);const result=await fetchMountainForecasts(read(canonical,bad),db,t+2000);assert.equal(result.reports[0].unavailable,true);assert.equal(result.reports[0].partialForecast,undefined);
 }
 const fresh=feature(at(1),at(.5),'Current forecast');const recovered=await fetchMountainForecasts(read(canonical,fresh),db,t+3000);
 assert.equal(recovered.reports[0].forecastRead,'direct');assert.equal(recovered.reports[0].periods[0].startTime,at(.5));assert.equal(recovered.reports[0].partialForecast,undefined);
});


test('raw narrative completeness is checked before projection can drop an invalid edge interval',async()=>{
 const brief=await fetchMountainForecasts(async url=>{
  const raw=await reader(url);if(url===gridURL(points[0]))raw.properties.periods.push({name:'Missing trailing period',startTime:at(6),endTime:'invalid',shortForecast:'Snow'});
  return raw;
 },null,now);
 assert.equal(brief.reports[0].periods,undefined);assert.equal(brief.reports[0].unavailable,true);assert.equal(brief.reports[0].forecastRead,'period-sequence-unverified');
 assert.equal(brief.reports[0].narrativeSequenceVerified,false);
 const app=page({now:at(0)});await app.settle();app.run('renderOutlook('+JSON.stringify(brief)+')');const html=app.elements.get('resortOutlook').innerHTML;assert.match(html,/Kirkwood<\/strong> · Forecast unavailable/);assert.match(html,/Current forecast withheld/);
 assert.ok(brief.reports.slice(1).every(r=>r.narrativeSequenceVerified===true));
 const {pushSnapshot}=await import('../worker/push.js');
 assert.equal(pushSnapshot({kind:'forecast',area:'kirkwood'},{'mountain-forecast':brief},now),null);
 assert.ok(pushSnapshot({kind:'forecast',area:'heavenly'},{'mountain-forecast':brief},now));
});

test('same issue and generation with conflicting exact active forecasts stays quarantined across independent refreshes until a verified newer clock',async()=>{
 const p=points[0],db=database(),t=now+hour,gen=at(.9);
 const make=(generation=gen)=>{const f=grid(p);f.properties.generatedAt=generation;f.properties.periods[0].startTime=at(.5);return f};
 const read=f=>async url=>[gridURL(p),gridURL(p)+'?units=us'].includes(url)?structuredClone(f):reader(url);
 const saved=make(),conflict=make();conflict.properties.periods[0].temperature=20;
 const first=await fetchMountainForecasts(read(saved),db,t);
 assert.equal(first.reports[0].forecastRead,'direct');
 const before=await fetchMountainForecasts(read(saved),db,t+500);
 assert.equal(before.reports[0].forecastRead,'direct','exact replay without conflict remains current');
 const atConflict=t+1000,disputed=await fetchMountainForecasts(read(conflict),db,atConflict);
 const r=disputed.reports[0];assert.equal(r.forecastRead,'same-generation-disputed');assert.equal(r.unavailable,true);assert.equal(r.periods,undefined);assert.equal(r.partialForecast,undefined);
 assert.equal(r.priorForecast.generationDisputed,true);assert.equal(r.priorForecast.disputeCheckedAt,new Date(atConflict).toISOString());
 const archived=()=>JSON.parse(db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key LIKE 'nws-narrative:kirkwood:%'").get().payload);
 assert.equal(archived().generationDisputed,true);assert.equal(archived().generatedAt,gen);assert.equal(archived().periods[0].temperature,24);
 const {compareNarrative}=await import('../scripts/live-narrative-agreement.mjs');
 assert.equal(compareNarrative('kirkwood',r,saved,new Date(atConflict).toISOString()).state,'same-generation-disputed');
 const {pushSnapshot}=await import('../worker/push.js');
 assert.equal(pushSnapshot({kind:'forecast',area:'kirkwood'},{'mountain-forecast':disputed},atConflict),null);
 const h=page({now:new Date(atConflict).toISOString()});await h.settle();h.run('renderOutlook('+JSON.stringify(disputed)+')');
 const html=h.elements.get('resortOutlook').innerHTML;assert.match(html,/Kirkwood<\/strong> · Forecast unavailable · source conflict/);assert.match(html,/Current and saved forecast values are withheld/);
 assert.equal(h.run('planWeather("kirkwood","2027-01-01",'+JSON.stringify(disputed)+')'),null);
 const unidentified=make(new Date(t+1500).toISOString());delete unidentified.properties.gridId;delete unidentified.properties.gridX;delete unidentified.properties.gridY;
 for(const v of [saved,conflict,make(at(.8)),unidentified]){
  const next=await fetchMountainForecasts(read(v),db,t+2000);
  assert.equal(next.reports[0].forecastRead,'same-generation-disputed');assert.equal(next.reports[0].periods,undefined);assert.equal(next.reports[0].partialForecast,undefined);assert.equal(archived().disputeCheckedAt,new Date(atConflict).toISOString());
 }
 const outage=await fetchMountainForecasts(async url=>{if([gridURL(p),gridURL(p)+'?units=us'].includes(url))throw Error('transport');return reader(url)},db,t+2500);
 assert.equal(outage.reports[0].priorForecast.generationDisputed,true);
 h.run('renderOutlook('+JSON.stringify(outage)+')');assert.match(h.elements.get('resortOutlook').innerHTML,/Current and saved forecast values are withheld/);
 const recovered=await fetchMountainForecasts(read(make(new Date(t+3000).toISOString())),db,t+4000);
 assert.equal(recovered.reports[0].forecastRead,'direct');assert.equal(recovered.reports[0].priorForecast,undefined);assert.equal(archived().generationDisputed,undefined);assert.equal(archived().generatedAt,new Date(t+3000).toISOString());
});
test('an incomplete repeated generation cannot establish a publisher conflict or a current complete forecast',async()=>{
 const p=points[0],db=database(),t=now+hour;
 const saved=grid(p);saved.properties.generatedAt=at(.9);saved.properties.periods[0].startTime=at(.5);
 const read=f=>async url=>[gridURL(p),gridURL(p)+'?units=us'].includes(url)?structuredClone(f):reader(url);
 await fetchMountainForecasts(read(saved),db,t);
 const bad=structuredClone(saved);bad.properties.periods[0].temperature=null;
 const r=(await fetchMountainForecasts(read(bad),db,t+1000)).reports[0];
 assert.equal(r.forecastRead,'generation-unverified');assert.equal(r.periods,undefined);assert.equal(r.priorForecast.generationDisputed,undefined);
 assert.equal((await fetchMountainForecasts(read(saved),db,t+2000)).reports[0].forecastRead,'direct');
});

test('a conflicting exact alternate response at the archived generation is not hidden behind a matching rolling canonical replay',async()=>{
 const p=points[0],db=database(),t=now+hour;
 const saved=grid(p);saved.properties.generatedAt=at(.9);saved.properties.periods[0].startTime=at(.5);
 const conflicting=structuredClone(saved);conflicting.properties.periods[0].shortForecast='Rain';
 const read=(c,a)=>async url=>url===gridURL(p)?structuredClone(c):url===gridURL(p)+'?units=us'?structuredClone(a):reader(url);
 assert.equal((await fetchMountainForecasts(read(saved,saved),db,t)).reports[0].forecastRead,'direct');
 const result=await fetchMountainForecasts(read(saved,conflicting),db,t+hour);
 assert.equal(result.reports[0].revalidation.reason,'rolling-generation');assert.equal(result.reports[0].forecastRead,'same-generation-disputed');assert.equal(result.reports[0].partialForecast,undefined);
 assert.equal(result.reports[0].priorForecast.generationDisputed,true);
});

test('first capture of conflicting exact same-clock NWS representations quarantines both and persists only a dispute marker',async()=>{
 const p=points[0],db=database(),t=now+hour,gen=at(.2),url=gridURL(p),altURL=url+'?units=us';
 const canonical=grid(p);canonical.properties.generatedAt=gen;canonical.properties.periods.push({...canonical.properties.periods[0],name:'Friday',startTime:at(6),endTime:at(18)});
 const alternate=structuredClone(canonical);alternate.properties.periods[0].temperature=18;
 const calls=[],read=(c,a)=>async u=>{if(u===url||u===altURL){calls.push(u);return structuredClone(u===url?c:a)}return reader(u)};
 const result=await fetchMountainForecasts(read(canonical,alternate),db,t),r=result.reports[0];
 assert.deepEqual(calls,[url,altURL]);assert.equal(r.forecastRead,'same-generation-disputed');assert.equal(r.unavailable,true);
 assert.equal(r.periods,undefined);assert.equal(r.partialForecast,undefined);assert.equal(r.priorForecast,undefined);
 assert.deepEqual(r.generationConflict,{issue:at(-1),generatedAt:gen,checkedAt:at(1),sources:[url,altURL]});
 const archived=()=>JSON.parse(db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key LIKE 'nws-narrative:kirkwood:%'").get().payload);
 assert.equal(archived().generationDisputed,true);assert.equal(archived().generatedAt,gen);assert.equal(archived().disputeCheckedAt,at(1));assert.deepEqual(archived().periods,[]);
 const {pushSnapshot}=await import('../worker/push.js');assert.equal(pushSnapshot({kind:'forecast',area:'kirkwood'},{'mountain-forecast':result},t),null);
 const h=page({now:at(1)});await h.settle();h.run('renderOutlook('+JSON.stringify(result)+')');
 const html=h.elements.get('resortOutlook').innerHTML;assert.match(html,/Kirkwood<\/strong> · Forecast unavailable · source conflict/);assert.match(html,/same issue and generation.*Issue .*generation/);
 assert.equal(h.run('planWeather("kirkwood","2027-01-01",'+JSON.stringify(result)+')'),null);
 const replay=await fetchMountainForecasts(read(canonical,canonical),db,t+1000);
 assert.equal(replay.reports[0].forecastRead,'same-generation-disputed');assert.equal(replay.reports[0].partialForecast,undefined);assert.equal(replay.reports[0].priorForecast.generationDisputed,true);assert.equal(archived().disputeCheckedAt,at(1));
 // The exact newer publisher clock may recover; an older disputed pair
 // must not overwrite that recently verified archive.
 const newer=structuredClone(canonical);newer.properties.generatedAt=at(1);
 const recovered=await fetchMountainForecasts(read(newer,newer),db,t+2000);
 assert.equal(recovered.reports[0].forecastRead,'direct');assert.equal(archived().generationDisputed,undefined);assert.equal(archived().generatedAt,at(1));
 const older=await fetchMountainForecasts(read(canonical,alternate),db,t+3000),old=older.reports[0];
 assert.equal(old.forecastRead,'older-generation-returned');assert.equal(old.generationConflict.generatedAt,gen);assert.equal(old.partialForecast,undefined);assert.equal(old.priorForecast.generationDisputed,undefined);assert.equal(archived().generatedAt,at(1));
 h.run('renderOutlook('+JSON.stringify(older)+')');assert.match(h.elements.get('resortOutlook').innerHTML,/Two official NWS representations disagree at an older issue or generation/);
 const noStorage=await fetchMountainForecasts(read(canonical,alternate),null,t);assert.equal(noStorage.reports[0].forecastRead,'same-generation-disputed');
 // A malformed representation is not qualified evidence of a same-clock dispute.
 const broken=structuredClone(alternate);broken.properties.periods[0].temperature=null;
 const invalid=await fetchMountainForecasts(read(canonical,broken),database(),t);assert.notEqual(invalid.reports[0].forecastRead,'same-generation-disputed');
 const db2=database(),laterConflict=structuredClone(canonical),laterAlternate=structuredClone(alternate);
 laterConflict.properties.generatedAt=laterAlternate.properties.generatedAt=at(.3);
 await fetchMountainForecasts(read(laterConflict,laterAlternate),db2,t);
 const olderPair=await fetchMountainForecasts(read(canonical,alternate),db2,t+1000);
 assert.equal(olderPair.reports[0].priorForecast.generationDisputed,true);
 assert.equal(olderPair.reports[0].priorForecast.generatedAt,at(.3));
 const warning=h.run('pointForecastPriorMarkup('+JSON.stringify(olderPair.reports[0])+')');
 assert.ok(warning.includes('generation '+h.run('dateTime('+JSON.stringify(at(.3))+')')));
 assert.ok(!warning.includes('generation '+h.run('dateTime('+JSON.stringify(gen)+')')));
});

test('unidentified grid, missing or invalid elevation, future issue or malformed supplied generation never becomes current planning or watch evidence',async()=>{
 const p=points[0],url=gridURL(p),fixture=()=>{const f=grid(p);f.properties.periods[0].endTime=at(20);return f};
 const {pushSnapshot}=await import('../worker/push.js');
 const h=page({now:at(0)});await h.settle();
 const healthy=await fetchMountainForecasts(async u=>u===url?fixture():reader(u),database(),now);
 assert.equal(healthy.reports[0].forecastRead,'direct');assert.equal(healthy.reports[0].generationClock,'not-published');
 assert.ok(h.run('planWeather("kirkwood","2027-01-01",'+JSON.stringify(healthy)+')'));
 assert.ok(pushSnapshot({kind:'forecast',area:'kirkwood'},{'mountain-forecast':healthy},now));
 const cases=[
  ['grid-identity',f=>{delete f.properties.gridId;delete f.properties.gridX;delete f.properties.gridY},/did not verify the returned forecast grid identity/],
  ['grid-identity',f=>{delete f.properties.gridX},/did not verify the returned forecast grid identity/],
  ['grid-elevation',f=>{f.properties.elevation=null},/NWS forecast elevation unavailable or invalid/],
  ['grid-elevation',f=>{f.properties.elevation.value='8802'},/NWS forecast elevation unavailable or invalid/],
  ['issue-clock',f=>{f.properties.updateTime=new Date(now+1000).toISOString()},/issue time after this check/],
  ['generation-clock',f=>{f.properties.generatedAt=new Date(now+1000).toISOString()},/invalid or future forecast generation time/],
  ['generation-clock',f=>{f.properties.generatedAt='2027-01-01T07:00:00'},/invalid or future forecast generation time/],
  ['generation-clock',f=>{f.properties.generatedAt=at(-2)},/invalid or future forecast generation time/]
 ];
 for(const [detail,patch,notice] of cases){
  const db=database(),bad=fixture();patch(bad);
  const result=await fetchMountainForecasts(async u=>u===url?bad:reader(u),db,now),r=result.reports[0];
  assert.equal(r.forecastRead,'source-details-unverified',detail);assert.equal(r.sourceDetail,detail);
  assert.equal(r.unavailable,true);assert.equal(r.periods,undefined);assert.equal(r.issuedAt,undefined);
  assert.equal(r.partialForecast,undefined);
  assert.equal(db.sql.prepare("SELECT COUNT(*) n FROM evidence_cache WHERE cache_key LIKE 'nws-narrative:kirkwood:%'").get().n,0);
  assert.equal(h.run('planWeather("kirkwood","2027-01-01",'+JSON.stringify(result)+')'),null);
  assert.equal(pushSnapshot({kind:'forecast',area:'kirkwood'},{'mountain-forecast':result},now),null);
  const html=h.run('pointForecastPriorMarkup('+JSON.stringify(r)+')');assert.match(html,notice);assert.match(html,/Current forecast withheld/);
  assert.doesNotMatch(h.run('pointForecastSources('+JSON.stringify(r)+')'),/Exact issued NWS forecast data/);
  assert.ok(result.reports.slice(1).every(r=>!r.unavailable),'valid unrelated areas remain available');
 }
 const db=database();await fetchMountainForecasts(async u=>u===url?fixture():reader(u),db,now);
 const bad=fixture();delete bad.properties.gridY;
 const prior=(await fetchMountainForecasts(async u=>u===url?bad:reader(u),db,now+60000)).reports[0];
 assert.equal(prior.sourceDetail,'grid-identity');assert.equal(prior.priorForecast.issuedAt,at(-1));
 assert.match(h.run('pointForecastPriorMarkup('+JSON.stringify(prior)+')'),/Prior reference only, not current weather or a travel window/);
});

test('matching two malformed future rows cannot escape qualification as a verified future subset',async()=>{
 const p=points[0],url=gridURL(p),t=now+hour;
 const make=(gen)=>{const f=grid(p);f.properties.generatedAt=gen;const first=f.properties.periods[0];
  f.properties.periods.push({...first,name:'Invalid future',startTime:at(6),endTime:at(18),temperature:1000},
   {...first,name:'Valid future',startTime:at(18),endTime:at(30),temperature:18});return f};
 const result=await fetchMountainForecasts(async u=>u===url?make(at(.1)):u===url+'?units=us'?make(at(.2)):reader(u),database(),t),r=result.reports[0];
 assert.equal(r.forecastRead,'rolling-generation-unverified');assert.equal(r.unavailable,true);assert.equal(r.periods,undefined);
 assert.deepEqual(r.partialForecast.periods.map(p=>p.name),['Valid future']);
});

test('a forecast generated in flight uses the actual source receipt clock, not the sweep start; future source clocks remain rejected',async()=>{
 const p=points[0],u=gridURL(p),db=database(),t=now+10000;let wall=t;
 const f=grid(p);f.properties.updateTime=new Date(t+1000).toISOString();f.properties.generatedAt=new Date(t+1500).toISOString();
 const delayed=async url=>{if(url!==u)return reader(url);await new Promise(r=>setImmediate(r));wall=t+2000;return structuredClone(f)};
 const result=await fetchMountainForecasts(delayed,db,t,()=>wall),r=result.reports[0];
 assert.equal(r.forecastRead,'direct');assert.equal(r.issuedAt,f.properties.updateTime);assert.equal(r.generatedAt,f.properties.generatedAt);
 assert.equal(r.sourceReadAt,new Date(t+2000).toISOString());assert.equal(r.checkedAt,r.sourceReadAt);assert.equal(result.retrievedAt,r.sourceReadAt);
 const saved=JSON.parse(db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key LIKE 'nws-narrative:kirkwood:%'").get().payload);
 assert.equal(saved.generatedAt,r.generatedAt);assert.equal(saved.sourceReadAt,r.sourceReadAt);assert.equal(saved.savedAt,r.checkedAt);
 // A publisher clock that is still in the future at the instant its own
 // response is received cannot be rescued by another slower point.
 const future=structuredClone(f);future.properties.generatedAt=new Date(t+4000).toISOString();wall=t;
 const different=await fetchMountainForecasts(async url=>{if(url===u){await new Promise(r=>setImmediate(r));wall=t+2000;return future}if(url===gridURL(points[5])){await new Promise(r=>setImmediate(()=>setImmediate(r)));wall=t+5000;return reader(url)}return reader(url)},database(),t,()=>wall);
 assert.equal(different.reports[0].sourceReadAt,new Date(t+2000).toISOString());assert.equal(different.reports[0].forecastRead,'source-details-unverified');assert.equal(different.reports[0].sourceDetail,'generation-clock');assert.equal(different.reports[0].periods,undefined);
 assert.equal(different.retrievedAt,new Date(t+5000).toISOString());
});

test('a bounded revalidation may return a newly generated valid source but cannot retroactively certify the first response',async()=>{
 const p=points[0],u=gridURL(p),alt=u+'?units=us',t=now+hour;const db=database();
 const saved=grid(p);saved.properties.generatedAt=at(.95);saved.properties.periods[0].startTime=at(.8);
 await fetchMountainForecasts(async url=>url===u?structuredClone(saved):reader(url),db,t);
 let wall=t+1000;
 const first=structuredClone(saved);first.properties.generatedAt=new Date(t+4000).toISOString();first.properties.periods[0].startTime=at(.7);
 const fresh=structuredClone(saved);fresh.properties.generatedAt=new Date(t+6000).toISOString();fresh.properties.periods[0].startTime=at(1);
 const calls=[];const read=async url=>{if(url===u){await new Promise(r=>setImmediate(r));wall=t+2000;calls.push(url);return structuredClone(first)}if(url===alt){wall=t+7000;calls.push(url);return structuredClone(fresh)}return reader(url)};
 const r=(await fetchMountainForecasts(read,db,t+1000,()=>wall)).reports[0];
 assert.deepEqual(calls,[u,alt]);assert.equal(r.forecastRead,'direct');assert.equal(r.forecastReadSource,alt);assert.equal(r.generatedAt,fresh.properties.generatedAt);assert.equal(r.sourceReadAt,new Date(t+7000).toISOString());
 // Do not accept the canonical future generation just because an unsuccessful
 // retry's receipt clock would now make its earlier timestamp look possible.
 wall=t+1000;const laterDB=database();await fetchMountainForecasts(async url=>url===u?structuredClone(saved):reader(url),laterDB,t);
 const rejected=(await fetchMountainForecasts(async url=>{if(url===u){await new Promise(r=>setImmediate(r));wall=t+2000;return structuredClone(first)}if(url===alt){wall=t+7000;throw Error('Source returned 503')}return reader(url)},laterDB,t+1000,()=>wall)).reports[0];
 assert.equal(rejected.unavailable,true);assert.equal(rejected.periods,undefined);assert.equal(rejected.sourceReadAt,new Date(t+2000).toISOString());assert.equal(rejected.checkedAt,new Date(t+7000).toISOString());assert.equal(rejected.priorForecast.generatedAt,saved.properties.generatedAt);
});

test('saved alternate reference and rejected canonical receipt retain separate sources and exact clocks',async()=>{
 const p=points[0],db=database(),t=now+hour,canonical=gridURL(p),alt=canonical+'?units=us';
 const make=(gen,start)=>{const f=grid(p);f.properties.generatedAt=gen;const first=f.properties.periods[0];first.startTime=start;first.endTime=at(6);f.properties.periods.push({...first,name:'Friday',startTime:at(6),endTime:at(18)});return f};
 const older=make(at(.1),at(-.5)),saved=make(at(.9),at(.5)),second=make(at(.2),at(-.5));
 const run=(a,b,time)=>fetchMountainForecasts(async u=>u===canonical?a:u===alt?b:reader(u),db,time);
 assert.equal((await run(older,saved,t)).reports[0].forecastReadSource,alt);
 const app=await run(older,second,t+1000),r=app.reports[0];
 assert.equal(r.forecastRead,'older-generation-returned');assert.equal(r.forecastReadSource,canonical);
 assert.equal(r.priorForecast.readSource,alt);assert.equal(r.partialForecast.readSource,canonical);assert.equal(r.partialForecast.savedSource,alt);
 assert.equal(r.sourceReadAt,new Date(t+1000).toISOString());assert.equal(r.partialForecast.savedSourceReadAt,new Date(t).toISOString());
 assert.equal(r.revalidation.initialReadAt,r.sourceReadAt);assert.equal(r.revalidation.readAt,r.sourceReadAt);
 const {compareNarrative,checkLiveNarrativeAgreement}=await import('../scripts/live-narrative-agreement.mjs');
 assert.equal(compareNarrative('kirkwood',r,older,app.retrievedAt,canonical,app.retrievedAt).state,'matched-future-subset');
 const h=page({now:app.retrievedAt});await h.settle();
 const links=h.run('pointForecastSources('+JSON.stringify(r)+')');
 assert.ok(links.includes('href="'+canonical+'"'));assert.match(links,/NWS response checked \(live link\)/);assert.doesNotMatch(links,/units=us|Exact issued/);
 const details=h.run('pointForecastPartialMarkup('+JSON.stringify(r)+')');
 assert.ok(details.includes('href="'+alt+'" target="_blank" rel="noopener">Saved reference source (live link)'));
 assert.ok(details.includes('href="'+canonical+'" target="_blank" rel="noopener">Selected response (live link)'));
 for(const mutate of [x=>x.partialForecast.readSource=alt,x=>x.partialForecast.savedSource=canonical,x=>x.partialForecast.savedSourceReadAt=x.checkedAt,x=>x.partialForecast.reads[0].readAt=new Date(t).toISOString()]){
  const invalid=structuredClone(r);mutate(invalid);
  assert.notEqual(compareNarrative('kirkwood',invalid,older,app.retrievedAt,canonical,app.retrievedAt).state,'matched-future-subset');
  assert.equal(h.run('pointForecastPartialMarkup('+JSON.stringify(invalid)+')'),'');
 }
 const checked=await checkLiveNarrativeAgreement(async url=>url.endsWith('/api/version')?Response.json({build:'0123456789ab'}):url.endsWith('/api/mountain-forecast')?Response.json(app):url===canonical?Response.json(older):url===alt?Response.json(second):new Response(null,{status:503}),()=>t+1000);
 const audit=checked.rows[0];
 assert.equal(audit.selectedSource,canonical);assert.equal(audit.appReadSource,canonical);assert.equal(audit.appBasisSource,alt);assert.equal(audit.appBasisReadAt,r.priorForecast.sourceReadAt);assert.equal(audit.appBasis,'saved-issue');
 assert.equal(audit.futureSubsetAgreement,true);assert.equal(audit.fullAgreement,false);
});
