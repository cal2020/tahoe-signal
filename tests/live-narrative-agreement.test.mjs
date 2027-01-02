import test from 'node:test';import assert from 'node:assert/strict';import {compareNarrative} from '../scripts/live-narrative-agreement.mjs';
const clock='2027-01-01T10:35:00Z',issue='2027-01-01T09:00:41Z',source='https://api.weather.gov/gridpoints/STO/94,63/forecast';
const period={startTime:'2027-01-01T14:00:00Z',endTime:'2027-01-02T02:00:00Z',name:'Friday',temperature:23,temperatureUnit:'F',shortForecast:'Snow',detailedForecast:'Snow'};
const first={...period,name:'Overnight',startTime:'2027-01-01T10:00:00Z',endTime:'2027-01-01T14:00:00Z'};
const raw={properties:{gridId:'STO',gridX:94,gridY:63,elevation:{unitCode:'wmoUnit:ft',value:8802},updateTime:issue,periods:[first,period]}};
const report={id:'kirkwood',office:'STO',x:94,y:63,forecastSource:source,checkedAt:clock,forecastRead:'older-generation-returned',unavailable:true,partialForecast:{state:'matched-future-periods-only',issuedAt:issue,checkedAt:clock,gridElevationFt:8802,periods:[period]}};
test('independent live report comparison separates verified future subset from complete current forecast',()=>{
 const compare=(r=report,f=raw)=>compareNarrative('kirkwood',r,f,clock);
 assert.equal(compare().state,'matched-future-subset');assert.equal(compare().matched,1);
 const live={...report,partialForecast:undefined,unavailable:false,forecastRead:'direct',issuedAt:issue,gridElevationFt:8802,periods:[first,period]};assert.equal(compare(live).state,'live-source-matched');
 for(const props of [{...raw.properties,gridY:99},{...raw.properties,elevation:{unitCode:'wmoUnit:ft',value:8800}}])assert.equal(compare(report,{properties:props}).state,'target-unverified');
 assert.equal(compare(report,{properties:{...raw.properties,updateTime:'2027-01-01T09:10:00Z'}}).state,'different-issue');
 assert.equal(compare(report,{properties:{...raw.properties,periods:[first,{...period,detailedForecast:'Rain'}]}}).state,'window-or-content-differs');
 assert.equal(compare(report,{properties:{...raw.properties,periods:[first,period,period]}}).state,'window-or-content-differs');
});

test('audit reads the exact selected official representation, reports canonical differences and never calls untrusted URLs',async()=>{
 const {checkLiveNarrativeAgreement}=await import('../scripts/live-narrative-agreement.mjs');
 const newer={...first,startTime:'2027-01-01T10:15:00Z',detailedForecast:'Snow, revised current interval'};
 const live={...report,partialForecast:undefined,unavailable:false,forecastRead:'direct',issuedAt:issue,generatedAt:'2027-01-01T10:20:00Z',gridElevationFt:8802,periods:[newer,period],forecastReadSource:source+'?units=us'};
 const before={build:'0123456789ab'},calls=[];
 const fetcher=async url=>{
  calls.push(url);
  if(url.endsWith('/api/version'))return Response.json(before);
  if(url.endsWith('/api/mountain-forecast'))return Response.json({retrievedAt:clock,reports:[live,{...live,id:'heavenly',forecastReadSource:'https://bad.example/'}]});
  if(url===source)return Response.json({...raw,properties:{...raw.properties,generatedAt:'2027-01-01T10:05:00Z'}});
  if(url===source+'?units=us')return Response.json({properties:{...raw.properties,generatedAt:live.generatedAt,periods:[newer,period]}});
  return new Response(null,{status:503});
 };
 const x=await checkLiveNarrativeAgreement(fetcher,()=>Date.parse(clock)),r=x.rows[0];
 assert.equal(x.build,before.build);assert.equal(x.buildStable,true);
 assert.equal(x.status,'narrative-agreement-incomplete');assert.equal(x.liveMatched,0);assert.equal(x.selectedRepresentationMatched,1);
 assert.equal(r.state,'window-or-content-differs');assert.equal(r.selectedComparison.state,'live-source-matched');assert.equal(r.selectedSource,source+'?units=us');assert.equal(r.fullAgreement,false);
 assert.equal(r.futureWindowAgreement,true);assert.equal(x.futureWindowsMatched,1);assert.equal(x.partialMatched,0);
 assert.deepEqual(r.differences[0].differentFields,['startTime','detailedForecast']);assert.equal(r.differences[0].officialStart,first.startTime);
 assert.equal(x.independentRequests,8);assert.equal(r.revalidation.state,"no-qualified-advance");assert.ok(!calls.includes('https://bad.example/'));assert.equal(x.rows[1].selectedSource,null);
 // A refused canonical request stops the alternate; never treat access
 // denial as an alternate representation or a source agreement.
 const deniedCalls=[];
 const denied=await checkLiveNarrativeAgreement(async url=>{
  deniedCalls.push(url);
  if(url.endsWith('/api/version'))return Response.json(before);
  if(url.endsWith('/api/mountain-forecast'))return Response.json({retrievedAt:clock,reports:[live]});
  return new Response(null,{status:403});
 },()=>Date.parse(clock));
 assert.equal(denied.accessDenied,403);assert.ok(!deniedCalls.some(u=>u.endsWith('?units=us')));assert.equal(denied.rows[0].alternateComparison.failure,'source-denied');
 let versions=0;
 const changed=await checkLiveNarrativeAgreement(async url=>url.endsWith('/api/version')?Response.json({build:++versions===1?before.build:'aaaaaaaaaaaa'}):fetcher(url),()=>Date.parse(clock));
 assert.equal(changed.buildStable,false);assert.equal(changed.build,null);assert.equal(changed.status,'narrative-agreement-incomplete');assert.equal(changed.futureWindowsMatched,0);
 const cached=await checkLiveNarrativeAgreement(fetcher,()=>Date.parse(clock)+16*60000);
 assert.equal(cached.receiptFresh,false);assert.equal(cached.productionEvidenceEligible,false);assert.equal(cached.liveMatched,0);assert.equal(cached.selectedRepresentationMatched,0);assert.equal(cached.futureWindowsMatched,0);
 assert.equal(cached.rows[0].selectedComparison.state,'live-source-matched');assert.equal(cached.status,'narrative-agreement-incomplete');
});

test('dual prior-hour receipt independently matches future windows, not total coverage or an invented saved generation',async()=>{
 const {checkLiveNarrativeAgreement}=await import('../scripts/live-narrative-agreement.mjs');
 const gen='2027-01-01T09:45:00Z',canonicalGen='2027-01-01T09:20:00Z',alternate=source+'?units=us';
 const revalidated={...report,forecastRead:'rolling-generation-unverified',forecastReadSource:alternate,returnedIssue:issue,returnedGeneratedAt:gen,
  partialForecast:{...report.partialForecast,basis:'two-presentations',readSource:alternate,referenceGenerationAt:gen,reads:[{source,generatedAt:canonicalGen},{source:alternate,generatedAt:gen}]}};
 const result=compareNarrative('kirkwood',revalidated,raw,clock);
 assert.equal(result.state,'matched-future-subset');assert.equal(result.appGeneration,gen);assert.equal(result.matched,1);
 const bad=structuredClone(revalidated);bad.partialForecast.reads[0].source=alternate;
 assert.equal(compareNarrative('kirkwood',bad,raw,clock).state,'window-or-content-differs');
 const calls=[],fetcher=async url=>{calls.push(url);if(url.endsWith('/api/version'))return Response.json({build:'0123456789ab'});if(url.endsWith('/api/mountain-forecast'))return Response.json({retrievedAt:clock,reports:[revalidated]});if(url===source||url===alternate)return Response.json(raw);return new Response(null,{status:503})};
 const live=await checkLiveNarrativeAgreement(fetcher,()=>Date.parse(clock));
 assert.equal(live.rows[0].selectedSource,alternate);assert.equal(live.rows[0].futureSubsetAgreement,true);
 assert.equal(live.partialMatched,1);assert.equal(live.futureWindowsMatched,1);assert.equal(live.liveMatched,0);assert.equal(live.status,'narrative-agreement-incomplete');assert.ok(calls.includes(alternate));
});

test('identical stale, future-dated, or unverified-clock text is not a live narrative match',()=>{
 const live={...report,unavailable:false,partialForecast:undefined,forecastRead:'direct',issuedAt:issue,gridElevationFt:8802,periods:[first,period]};
 for(const candidate of [
  {...live,stale:true},
  {...live,forecastRead:'older-generation-returned'},
  {...live,checkedAt:'2027-01-01T10:34:00Z'},
  {...live,issuedAt:'2026-12-31T21:00:00Z'},
  {...live,issuedAt:'2027-01-01T10:36:00Z'}
 ]){
  const result=compareNarrative('kirkwood',candidate,{properties:{...raw.properties,updateTime:candidate.issuedAt}},clock);
  assert.equal(result.matched,2);assert.equal(result.state,'matching-source-not-current');assert.equal(result.futureWindow.complete,false);
 }
});
test('future-window evidence must be one-to-one, complete, fresh and independent of a differing ongoing period',()=>{
 const newer={...first,startTime:'2027-01-01T10:15:00Z',detailedForecast:'Snow, rolling current period'};
 const live={...report,unavailable:false,partialForecast:undefined,forecastRead:'direct',issuedAt:issue,gridElevationFt:8802,periods:[newer,period]};
 const exact=compareNarrative('kirkwood',live,raw,clock);
 assert.equal(exact.state,'window-or-content-differs');
 assert.deepEqual(exact.futureWindow,{appPeriods:1,officialPeriods:1,matched:1,complete:true});
 const extra={...period,startTime:period.endTime,endTime:'2027-01-02T14:00:00Z'};
 const excess=compareNarrative('kirkwood',live,{properties:{...raw.properties,periods:[first,period,extra]}},clock);
 assert.equal(excess.futureWindow.complete,false);assert.equal(excess.futureWindow.officialPeriods,2);
 const duplicate=compareNarrative('kirkwood',{...live,periods:[period,period]},raw,clock);
 assert.equal(duplicate.matched,2);assert.equal(duplicate.scheduleValid,false);
 assert.equal(duplicate.state,'window-or-content-differs');assert.equal(duplicate.futureWindow.complete,false);
 const malformed=compareNarrative('kirkwood',live,{properties:{...raw.properties,periods:[null,first,period]}},clock);
 assert.equal(malformed.scheduleValid,false);assert.equal(malformed.futureWindow.complete,false);
 assert.equal(malformed.state,'window-or-content-differs');
});

test('independent audit rechecks a declared first-capture same-generation dispute using only the two exact URLs',async()=>{
 const {checkLiveNarrativeAgreement}=await import('../scripts/live-narrative-agreement.mjs');
 const gen='2027-01-01T10:05:00Z',alternate=source+'?units=us';
 const original={properties:{...raw.properties,generatedAt:gen,periods:[{...first,shortForecast:'Snow'},{...period,shortForecast:'Snow'}]}};
 const different=structuredClone(original);different.properties.periods[0].temperature=20;
 const conflict={...report,partialForecast:undefined,forecastRead:'same-generation-disputed',forecastReadSource:source,returnedIssue:issue,returnedGeneratedAt:gen,generationConflict:{issue,generatedAt:gen,checkedAt:clock,sources:[source,alternate]}};
 const run=async(app,second)=>{const seen=[];const result=await checkLiveNarrativeAgreement(async url=>{
  seen.push(url);
  if(url.endsWith('/api/version'))return Response.json({build:'0123456789ab'});
  if(url.endsWith('/api/mountain-forecast'))return Response.json({retrievedAt:clock,reports:[app]});
  if(url===source)return Response.json(original);
  if(url===alternate)return Response.json(second);
  return new Response(null,{status:503});
 },()=>Date.parse(clock));return {result,seen}};
 const x=await run(conflict,different);
 assert.equal(x.result.liveMatched,0);assert.equal(x.result.rows[0].state,'same-generation-disputed');assert.equal(x.result.rows[0].conflictEvidence.state,'reobserved-same-clock-disagreement');assert.equal(x.result.rows[0].fullAgreement,false);
 assert.deepEqual(x.seen.filter(u=>u===source||u===alternate),[source,alternate]);
 const newClock=structuredClone(different);newClock.properties.generatedAt='2027-01-01T10:20:00Z';
 assert.equal((await run(conflict,newClock)).result.rows[0].conflictEvidence.state,'different-source-clock');
 assert.equal((await run(conflict,original)).result.rows[0].conflictEvidence.state,'no-disagreement-in-recheck');
 const wrong=structuredClone(different);wrong.properties.gridX=8;
 assert.equal((await run(conflict,wrong)).result.rows[0].conflictEvidence.state,'target-unverified');
 const malformed=structuredClone(different);malformed.properties.periods[0].temperature=1000;
 assert.equal((await run(conflict,malformed)).result.rows[0].conflictEvidence.state,'incomplete-source-sequence');
 malformed.properties.periods[0].temperature=20;malformed.properties.elevation.value='8802';
 assert.equal((await run(conflict,malformed)).result.rows[0].conflictEvidence.state,'incomplete-source-sequence');
 const invalid={...conflict,generationConflict:{...conflict.generationConflict,sources:[source,'https://example.com/unsafe']}};
 const bad=await run(invalid,different);assert.equal(bad.result.rows[0].conflictEvidence.state,'invalid-conflict-receipt');assert.ok(!bad.seen.includes(alternate));assert.ok(!bad.seen.includes('https://example.com/unsafe'));
});

test('canonical URL alone is not cell identity and invalid matching content or generation clocks never count current',()=>{
 const gen='2027-01-01T10:20:00Z',live={...report,unavailable:false,partialForecast:undefined,forecastRead:'direct',issuedAt:issue,generatedAt:gen,gridElevationFt:8802,periods:[first,period]};
 const exact={properties:{...raw.properties,generatedAt:gen}};
 const compare=(r,f)=>compareNarrative('kirkwood',r,f,clock);
 assert.equal(compare(live,exact).state,'live-source-matched');
 assert.equal(compare(live,exact).generationAgreement,'same-generation');
 const newer={properties:{...exact.properties,generatedAt:'2027-01-01T10:40:00Z'}};
 // The independent response can be generated after the app's earlier receipt.
 const rolling=compareNarrative('kirkwood',live,newer,clock,source,'2027-01-01T10:41:00Z');
 assert.equal(rolling.state,'live-source-matched');assert.equal(rolling.generationAgreement,'different-generation');
 assert.equal(compare(live,newer).state,'matching-source-not-current');
 const appBad={...live,generatedAt:'2027-01-01T11:00:00Z'};
 assert.equal(compare(appBad,exact).appGenerationState,'invalid');assert.equal(compare(appBad,exact).state,'matching-source-not-current');
 const unclocked={...live};delete unclocked.generatedAt;
 assert.equal(compare(unclocked,exact).generationAgreement,'generation-unverified');
 const missing={properties:{...exact.properties}};delete missing.properties.gridX;
 assert.equal(compare(live,missing).state,'target-unverified');
 const wrong={...exact,geometry:{type:'Polygon',coordinates:[[[0,0],[0,1],[1,1],[1,0],[0,0]]]}};
 assert.equal(compare(live,wrong).state,'target-unverified');
 const height={properties:{...exact.properties,elevation:{unitCode:'wmoUnit:ft',value:'8802'}}};
 assert.equal(compare(live,height).state,'target-unverified');
 const invalid=[first,{...period,temperature:1000}],bad=compare({...live,periods:invalid},{properties:{...exact.properties,periods:invalid}});
 assert.equal(bad.state,'window-or-content-differs');assert.equal(bad.scheduleValid,false);
 const gap=[first,{...period,startTime:'2027-01-01T15:00:00Z'}],gapResult=compare({...live,periods:gap},{properties:{...exact.properties,periods:gap}});
 assert.equal(gapResult.state,'window-or-content-differs');assert.equal(gapResult.scheduleValid,false);
});

test('bounded exact-URL revalidation retains stale initial evidence and only uses a qualified advanced publisher clock',async()=>{
 const {checkLiveNarrativeAgreement}=await import('../scripts/live-narrative-agreement.mjs');
 const newPeriod={...first,startTime:'2027-01-01T10:15:00Z',detailedForecast:'New rolling window'};
 const appGen='2027-01-01T10:20:00Z',live={...report,partialForecast:undefined,unavailable:false,forecastRead:'direct',issuedAt:issue,generatedAt:appGen,gridElevationFt:8802,periods:[newPeriod,period],forecastReadSource:source};
 const oldIssue='2027-01-01T08:00:00Z',oldGen='2027-01-01T10:05:00Z';
 const mk=(i,g,periods=[first,period])=>({properties:{...raw.properties,updateTime:i,generatedAt:g,periods}});
 const fresh=mk(issue,appGen,[newPeriod,period]);
 async function run(initial,second,{app=live,delay=0,denied=false}={}){
  const calls=[];let reads=0;
  const result=await checkLiveNarrativeAgreement(async url=>{
   calls.push(url);if(url.endsWith('/api/version'))return Response.json({build:'0123456789ab'});
   if(url.endsWith('/api/mountain-forecast'))return Response.json({retrievedAt:clock,reports:[app]});
   if(url===source)return ++reads===1?Response.json(initial):denied?new Response(null,{status:403}):Response.json(second);
   return new Response(null,{status:503});
  },()=>Date.parse(clock)+delay);
  return {r:result.rows[0],result,reads,calls};
 }
 for(const [initial,reason] of [[mk(oldIssue,oldGen),'older-issue'],[mk(issue,oldGen),'older-generation']]){
  const x=await run(initial,fresh);assert.equal(x.reads,2);assert.equal(x.r.state,'live-source-matched');assert.equal(x.r.generationAgreement,'same-generation');assert.equal(x.r.revalidation.state,'advanced-qualified-clock');assert.equal(x.r.revalidation.reason,reason);assert.equal(x.r.revalidation.first.officialGeneration,oldGen);assert.equal(x.r.revalidation.second.officialGeneration,appGen);assert.equal(x.result.liveMatched,1);assert.equal(x.result.canonicalExactGenerationMatched,1);assert.equal(x.result.status,'narrative-agreement-incomplete');assert.ok(!x.calls.some(s=>s.endsWith('?units=us')));
 }
 const same=await run(mk(issue,oldGen),mk(issue,oldGen,[newPeriod,period]));assert.equal(same.reads,2);assert.equal(same.r.revalidation.state,'no-qualified-advance');assert.equal(same.r.state,'window-or-content-differs');assert.equal(same.result.liveMatched,0);
 const newer=await run(mk('2027-01-01T09:10:00Z',oldGen),fresh);assert.equal(newer.reads,1);assert.equal(newer.r.state,'different-issue');
 const conflict=await run(mk(issue,appGen),fresh);assert.equal(conflict.reads,1);assert.equal(conflict.r.state,'window-or-content-differs');
 const malformed=await run(mk(issue,oldGen,[first,first]),fresh);assert.equal(malformed.reads,1);assert.equal(malformed.result.liveMatched,0);
 const expired=await run(mk(oldIssue,oldGen),fresh,{delay:16*60000});assert.equal(expired.reads,1);assert.equal(expired.result.liveMatched,0);
 const reject=await run(mk(oldIssue,oldGen),fresh,{denied:true});assert.equal(reject.reads,2);assert.equal(reject.result.accessDenied,403);assert.equal(reject.r.revalidation.second.httpStatus,403);assert.equal(reject.result.liveMatched,0);
 const wrong=structuredClone(fresh);wrong.properties.gridX=11;
 const wrongResult=await run(mk(oldIssue,oldGen),wrong);assert.equal(wrongResult.r.revalidation.state,'no-qualified-advance');assert.equal(wrongResult.result.liveMatched,0);
});

test('independent live comparison distinguishes individual source read, check completion and sweep completion',()=>{
 const gen='2027-01-01T10:34:51Z',sourceReadAt='2027-01-01T10:34:52Z',checkedAt='2027-01-01T10:34:55Z';
 const live={...report,unavailable:false,partialForecast:undefined,forecastRead:'direct',issuedAt:issue,generatedAt:gen,sourceReadAt,checkedAt,gridElevationFt:8802,periods:[first,period]};
 const exact={properties:{...raw.properties,generatedAt:gen}};
 assert.equal(compareNarrative('kirkwood',live,exact,clock).state,'live-source-matched');
 for(const patch of [{sourceReadAt:'2027-01-01T10:34:50Z'},{checkedAt:'2027-01-01T10:34:49Z'},{checkedAt:'2027-01-01T10:35:01Z'},{sourceReadAt:'2027-01-01T10:31:00Z'}])assert.equal(compareNarrative('kirkwood',{...live,...patch},exact,clock).state,'matching-source-not-current');
});
