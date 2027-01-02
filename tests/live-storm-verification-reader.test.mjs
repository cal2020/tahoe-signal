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

test('provider deferral is not a network request; status and deadline are retained while another host stays readable',async()=>{
 let calls=0;const a=makeAuditSourceReader(async()=>{calls++;return Response.json({ok:true})});
 a.defer('https://example.invalid',now+hour);
 await assert.rejects(a.text(url),e=>e.status===429&&e.deferredUntil===now+hour);
 assert.equal(calls,0);assert.equal(a.stats.deferred,1);
 assert.deepEqual(await a.json('https://other.invalid/data'),{ok:true});assert.equal(calls,1);
});

test('strict live gate reports independent aviation component, honors active archive cooldown, and never promotes a partial receipt',async()=>{
 const raw='KVCB 011753Z AUTO 15004KT 10SM FEW029 BKN050 12/08 A2980 RMK AO2 SLP089',at=end-7*60000;
 const archive={station:'KVCB',at,lat:pair.lat,lon:pair.lon,elevationM:30,amountText:'0.00',raw};
 const aviation={station:'KVCB',at,reportAt:end,lat:pair.lat,lon:pair.lon,elevationM:30,raw};
 const p={...pair,actual_at:at,observationSource:'iem-awc',observationReceipt:{archive,aviation,sources:{archive:'fixture',aviation:'fixture'},sharedInstrument:true}};
 for(const changed of [false,true]){
  const fixture=stormAuditFixture(),fetcher=async u=>{
   if(u===origin+'/api/storm-accuracy'){
    const a=await (await fixture.fetcher(u)).json();
    return Response.json({...a,matchedRecords:[p],alternateChecks:[{state:'rate-limited',checked:now-60000,retryNotBefore:now+hour,sourceStatus:{archive:{status:429}}}]});
   }
   if(u.startsWith('https://mesonet.agron.iastate.edu/')){assert.fail('active provider cooldown must not be bypassed')}
   if(u.startsWith('https://aviationweather.gov/'))return Response.json([{icaoId:'KVCB',obsTime:at/1000,reportTime:new Date(end).toISOString(),metarType:'METAR',lat:pair.lat,lon:pair.lon,elev:30,rawOb:raw+(changed?' P0001':'')}]);
   if(u.startsWith('https://api.weather.gov/'))return Response.json({features:[]});
   return fixture.fetcher(u);
  };
  const result=await checkLiveStormVerification({origin,fetcher,now,expectedBuild:build});
  assert.equal(result.status,'forecast-sample-incomplete');
  assert.equal(result.forecast.providerDeferrals['https://mesonet.agron.iastate.edu'],now+hour);
  assert.equal(result.forecast.sourceReads.deferred,1);
  assert.equal(result.forecast.probes[0].alternate.components.aviation.state,changed?'component-differs':'component-agrees');
  assert.equal(result.forecast.probes[0].state,changed?'source-difference':'source-unavailable');
  assert.equal(result.forecast.observationWindows.reproduced,0);assert.equal(stormAuditPassed(result,{requireReproducedSample:true}),false);
 }
});
