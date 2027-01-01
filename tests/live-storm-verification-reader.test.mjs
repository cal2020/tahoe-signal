import test from 'node:test';
import assert from 'node:assert/strict';
import {makeAuditSourceReader} from '../scripts/live-storm-verification.mjs';
const url='https://example.invalid/archive?station=A&day=1';
test('audit historical source reader obtains a fresh response once per exact URL and read type per run',async()=>{
 let calls=0;const fetcher=async(u,opts)=>{calls++;assert.equal(opts.cache,'no-store');return opts.headers.Accept==='application/json'?Response.json({calls}):new Response('archive '+calls)};
 const a=makeAuditSourceReader(fetcher);
 assert.deepEqual(await Promise.all([a.json(url),a.json(url)]),[{calls:1},{calls:1}]);
 assert.deepEqual(await a.json(url),{calls:1});
 assert.equal(await a.text(url),'archive 2');
 assert.equal(await a.text(url),'archive 2');
 assert.deepEqual(await a.json(url+'&hour=2'),{calls:3});
 assert.equal(a.stats.requests,3);assert.equal(a.stats.reused,3);
 assert.deepEqual(await makeAuditSourceReader(fetcher).json(url),{calls:4});
});
test('source failures remain failures; status is preserved and explicit host refusals suppress later requests',async()=>{
 let calls=0;const a=makeAuditSourceReader(async u=>{calls++;return new Response('',{status:u.includes('day=1')?502:429})});
 await assert.rejects(a.text(url),/HTTP 502/);await assert.rejects(a.text(url),/HTTP 502/);
 await assert.rejects(a.json(url.replace('day=1','day=2')),/HTTP 429/);
 await assert.rejects(a.json(url.replace('day=1','day=3')),/HTTP 429/);
 assert.equal(calls,2);assert.equal(a.stats.failures,2);assert.equal(a.stats.reused,1);assert.equal(a.stats.refused,1);
});


test('HTTP 451 is retained as a source refusal; another exact URL is not requested',async()=>{
 let calls=0;const a=makeAuditSourceReader(async()=>{calls++;return new Response('',{status:451})});
 await assert.rejects(a.json(url),e=>e.status===451&&e.message==='HTTP 451');await assert.rejects(a.json(url+'&hour=2'),/HTTP 451/);assert.equal(calls,1);assert.equal(a.stats.refused,1);
});

import {checkLiveStormVerification,stormAuditPassed} from '../scripts/live-storm-verification.mjs';
const origin='https://ridgepop.invalid', build='012345abcdef', other='abcdef012345';
const end=Date.parse('2027-01-01T18:00:00Z'),hour=3600000,now=end+600000;
const pair={station:'KVCB',point:'Vacaville',valid_start:end-hour,valid_end:end,lead:1,issued:end-3*hour,grid_issued:end-3*hour,captured:end-2*hour,pop:.2,qpf:0,actual:0,actual_at:end,match_km:0,match_ft:0,lat:38.3775,lon:-121.9585,elevation:100,observationSource:'nws'};
function stormAuditFixture({versions=[build,build],matched=true,sourceAmount=0}={}){
 const requests=[];let versionReads=0;
 const count=matched?1:0,accuracy={state:matched?'scored':'collecting',asOf:new Date(now).toISOString(),leads:[{captured:count,matched:count,pending:0,disputed:0,missing:0}],verification:{captured:count,due:0,notYetDue:0,expiredPending:0},matchedRecords:matched?[pair]:[],pendingExamples:[],radar:[]};
 const fetcher=async url=>{
  requests.push(url);
  if(url===origin+'/api/version'){const v=versions[Math.min(versionReads++,versions.length-1)];return v?Response.json({build:v}):new Response('',{status:503})}
  if(url===origin+'/api/push/config')return Response.json({configured:true,publicKey:'fixture',lastCycle:{state:'ok',attempted:1,accepted:1},lastPoll:new Date(now).toISOString()});
  if(url===origin+'/api/push/status')return new Response('',{status:401});
  if(url===origin+'/tahoe-watch-sw.js')return new Response("addEventListener('push',()=>showNotification())");
  if(url===origin+'/api/storm-accuracy')return Response.json(accuracy);
  if(url.startsWith('https://api.weather.gov/stations/KVCB/observations?'))return Response.json({features:[{geometry:{coordinates:[pair.lon,pair.lat]},properties:{station:'https://api.weather.gov/stations/KVCB',timestamp:new Date(end).toISOString(),elevation:{unitCode:'wmoUnit:ft',value:100},precipitationLastHour:{unitCode:'wmoUnit:mm',value:sourceAmount,qualityControl:'V'}}}]});
  throw Error('Unexpected fixture request');
 };
 return {fetcher,requests};
}
test('strict storm audit gates only reproducible receipt sample, never physical device delivery',async()=>{
 const f=stormAuditFixture(),result=await checkLiveStormVerification({origin,fetcher:f.fetcher,now,expectedBuild:build});
 assert.equal(result.status,'forecast-sample-reproduced');assert.equal(result.buildStable,true);assert.equal(result.expectedBuildVerified,true);assert.equal(result.forecast.probes[0].state,'independently-matched');assert.equal(stormAuditPassed(result,{requireReproducedSample:true}),true);
 assert.equal(result.push.accepted,1);assert.equal(result.push.deviceDelivery,'not-verified');assert.match(result.forecast.sampleScope,/not all scored records/);
 assert.equal(f.requests.filter(u=>u===origin+'/api/version').length,2);
});
test('strict storm sample gate rejects missing and revised observations instead of passing an empty sample',async()=>{
 for(const params of [{matched:false},{sourceAmount:2.54}]){
  const f=stormAuditFixture(params),result=await checkLiveStormVerification({origin,fetcher:f.fetcher,now,expectedBuild:build});
  assert.equal(result.status,params.matched===false?'forecast-sample-not-available':'forecast-sample-incomplete');
  assert.equal(stormAuditPassed(result,{requireReproducedSample:true}),false);assert.equal(stormAuditPassed(result),true);
 }
});
test('stale deployment skips independent gauge requests; changed or unreadable post-audit build invalidates a matching sample',async()=>{
 const wrong=stormAuditFixture({versions:[other]}),bad=await checkLiveStormVerification({origin,fetcher:wrong.fetcher,now,expectedBuild:build});
 assert.equal(bad.status,'forecast-sample-unverified-release');assert.equal(bad.expectedBuildVerified,false);assert.equal(stormAuditPassed(bad),false);assert.ok(wrong.requests.every(u=>u.startsWith(origin)));
 for(const last of [other,null]){
  const f=stormAuditFixture({versions:[build,last]}),result=await checkLiveStormVerification({origin,fetcher:f.fetcher,now,expectedBuild:build});
  assert.equal(result.status,'forecast-sample-unverified-release');assert.equal(result.buildAfter,last);assert.equal(result.buildStable,false);assert.equal(result.expectedBuildVerified,false);assert.equal(result.forecast.stateOfIndependentEvidence,'unverified-release');assert.equal(stormAuditPassed(result,{requireReproducedSample:true}),false);
 }
});
