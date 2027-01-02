import {createPavementAuditSession} from '../scripts/pavement-audit-session.mjs';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {checkCandidate,readOnlyCandidateFetcher} from '../scripts/check-candidate.mjs';
import {forecastPoints} from '../worker/forecast-history.js';
import {fetchStormBrief} from '../worker/storms.js';
const hour=3600000,now=Date.parse('2027-01-01T02:50:00Z'),iso=t=>new Date(t).toISOString(),start=Date.parse('2026-12-31T00:00:00Z');
const build='123456789abc',bands=['base','mid','upper'],points=bands.flatMap(forecastPoints);
const url=p=>'https://api.weather.gov/gridpoints/'+p.office+'/'+p.x+','+p.y;
const rows=(value,step=1)=>Array.from({length:240/step},(_,i)=>({validTime:iso(start+i*step*hour)+'/PT'+step+'H',value}));
const raw=p=>({properties:{gridId:p.office,gridX:p.x,gridY:p.y,updateTime:iso(now-hour),elevation:{unitCode:'wmoUnit:m',value:2500},temperature:{uom:'wmoUnit:degC',values:rows(-5)},windGust:{uom:'wmoUnit:km_h-1',values:rows(32.18688)},skyCover:{uom:'wmoUnit:percent',values:rows(30)},snowLevel:{uom:'wmoUnit:m',values:rows(1200)},snowfallAmount:{uom:'wmoUnit:mm',values:rows(25.4,6)},weather:{values:rows([{weather:'snow',coverage:'likely',intensity:'light'}])}}});
test('candidate forecast profile separately requires exact grid amounts and seven-day weather fields without repeating the independent source requests',async()=>{
 const calls=[],reads=[],feeds=Object.fromEntries(await Promise.all(bands.map(async band=>[band,await fetchStormBrief(async u=>u.includes('/alerts')?{features:[]}:u.endsWith('/forecast')?null:raw(points.find(p=>url(p)===u)),now,forecastPoints(band),false)])));
 for(const [b,f] of Object.entries(feeds))f.band=b;
 const worker={fetch:async(req,env)=>{assert.deepEqual(env,{});assert.equal(req.method,'GET');const p=new URL(req.url).pathname;calls.push(p);if(p==='/')return new Response(readFileSync('app.html','utf8').replace('__RIDGEPOP_APP_BUILD__',build).replace('<script type="module">','<script nonce="fixture" type="module">'));return Response.json(p==='/api/version'?{build}:feeds[p.endsWith('storm-brief')?'upper':p.split('-').at(-1)])}};
 const sourceFetch=async u=>{reads.push(u);const p=points.find(p=>url(p)===u);assert.ok(p);return Response.json(raw(p))};
 const check=()=>checkCandidate({worker,sourceFetch,clock:()=>now,profile:'forecast',expectedBuild:build});
 const r=await check();assert.equal(r.status,'candidate-listing-agreement-verified');assert.equal(r.matched,3);assert.equal(r.total,3);assert.equal(r.buildVerified,true);assert.equal(r.results.grid.matched,18);assert.equal(r.results.skiOutlook.matchedDates,126);assert.equal(r.results.skiChoice.matchedRows,42);assert.equal(r.results.skiChoice.matchedDateViews,7);assert.equal(r.results.skiChoice.realChoiceEvidence,'no-two-qualified-dates-in-captured-inputs');
 assert.deepEqual(calls.sort(),['/','/api/storm-base','/api/storm-brief','/api/storm-mid','/api/version','/api/version']);assert.equal(reads.length,new Set(points.map(url)).size);
 // Exact old-production defect: snowfall unchanged but overnight gust and snow line absent.
 for(const f of Object.values(feeds))for(const p of f.reports)for(const d of p.skiOutlook.days){delete d.nightGust;delete d.nightSnowLevel}
 const bad=await check();assert.equal(bad.results.grid.matched,18);assert.equal(bad.results.skiOutlook.matchedDates,0);assert.equal(bad.status,'candidate-listing-agreement-incomplete');assert.equal(bad.matched,1);assert.equal(bad.total,3);assert.equal(bad.results.skiChoice.status,'ski-choice-replay-incomplete');
 calls.length=0;reads.length=0;
 const wrong=await checkCandidate({worker,sourceFetch,clock:()=>now,profile:'forecast',expectedBuild:'ffffffffffff'});assert.equal(wrong.status,'candidate-build-unverified');assert.deepEqual(calls,['/api/version']);assert.deepEqual(reads,[]);
});
test('candidate transport refuses writes, non-public routes and unencrypted source access',async()=>{
 let calls=0;const read=readOnlyCandidateFetcher({fetch(){calls++;return Response.json({})}},()=>{calls++;return Response.json({})});
 for(const [url,options] of [['https://candidate.invalid/api/subscription',{}],['https://candidate.invalid/api/version?other=1',{}],['https://candidate.invalid/api/version',{method:'POST'}],['https://candidate.invalid/api/version',{body:'test'}],['http://example.test/',{}],['https://candidate.invalid/api/nevada-roads',{}],['https://www.nvroads.com/List/GetData/traffic',{}],['https://prod-nv.ibi511.com/List/GetData/RoadConditions',{}]])await assert.rejects(()=>read(url,options));
 assert.equal(calls,0);
 await assert.rejects(()=>checkCandidate({profile:'other'}),/Unknown candidate/);
});

test('candidate resort profile keeps numeric snow and named operations as separate exact-build gates, with no unrelated source calls',async()=>{
 const calls=[],reads=[];
 const worker={fetch:async(req,env)=>{assert.deepEqual(env,{});assert.equal(req.method,'GET');const p=new URL(req.url).pathname;calls.push(p);return Response.json(p==='/api/version'?{build}:{retrievedAt:iso(now),reports:[]})}};
 const sourceFetch=async u=>{const host=new URL(u).hostname;reads.push(host);return new Response('',{status:404})};
 const check=expectedBuild=>checkCandidate({worker,sourceFetch,clock:()=>now,profile:'resorts',expectedBuild});
 const r=await check(build);assert.equal(r.buildVerified,true);assert.equal(r.total,2);assert.equal(r.matched,0);assert.equal(r.status,'candidate-listing-agreement-incomplete');assert.deepEqual(Object.keys(r.results),['snow','operations']);
 assert.ok(calls.includes('/api/snow')&&calls.includes('/api/lift-terrain'));assert.ok(calls.every(p=>['/api/version','/api/snow','/api/lift-terrain'].includes(p)));assert.ok(reads.length>0);assert.ok(reads.every(h=>/kirkwood|skiheavenly|northstarcalifornia|palisadestahoe|mtnfeed|skirose/.test(h)));
 calls.length=0;reads.length=0;const wrong=await check('ffffffffffff');assert.equal(wrong.status,'candidate-build-unverified');assert.equal(wrong.total,2);assert.deepEqual(calls,['/api/version']);assert.deepEqual(reads,[]);
});

test('candidate corridor profile proves four exact independent reference points with separate hourly and raw issue clocks',async()=>{
 const {fetchReturnWeather}=await import('../worker/pass-weather.js');
 const urls=[],appCalls=[],points=[
  ['39.4498,-119.7766',46,102],['39.3379,-119.8616',42,98],['39.3280,-119.8850',41,98],['39.3116,-119.8998',40,97]
 ],issue=iso(now-hour),rawIssue=iso(now-2*hour),from=iso(now),to=iso(now+hour);
 const source=u=>{
  const p=new URL(u);
  if(p.pathname.startsWith('/points/')){
   const row=points.find(x=>p.pathname.endsWith(x[0]));assert.ok(row);return {properties:{gridId:'REV',gridX:row[1],gridY:row[2]}};
  }
  if(p.pathname.startsWith('/alerts/'))return {features:[]};
  const row=points.find(x=>p.pathname.includes('/REV/'+x[1]+','+x[2]));assert.ok(row);
  if(p.pathname.endsWith('/forecast/hourly'))return {properties:{updateTime:issue,elevation:{unitCode:'wmoUnit:ft',value:8500},periods:[{startTime:from,endTime:to,temperature:28,temperatureUnit:'F',isDaytime:false,shortForecast:'Snow',windDirection:'SW',windSpeed:'10 mph',probabilityOfPrecipitation:{unitCode:'wmoUnit:percent',value:90}}]}};
  return {properties:{gridId:'REV',gridX:row[1],gridY:row[2],updateTime:rawIssue,windGust:{uom:'wmoUnit:mi_h-1',values:[{validTime:from+'/PT1H',value:24}]},snowLevel:{uom:'wmoUnit:ft',values:[{validTime:from+'/PT1H',value:4500}]}}};
 };
 const payload=await fetchReturnWeather(async u=>source(u),'rose',now);
 const worker={fetch:async(req,env)=>{
  assert.deepEqual(env,{});assert.equal(req.method,'GET');const p=new URL(req.url).pathname;appCalls.push(p);
  if(p==='/api/version')return Response.json({build});
  assert.equal(p,'/api/return-weather-rose');assert.equal(req.headers.get('cache-control'),'no-cache');return Response.json(payload);
 }};
 const check=()=>checkCandidate({worker,sourceFetch:async(u,opts)=>{urls.push(u);assert.equal(opts.cache,'no-store');assert.equal(opts.headers['Cache-Control'],'no-cache');return Response.json(source(u))},clock:()=>now,profile:'corridor',expectedBuild:build});
 let r=await check();assert.equal(r.status,'candidate-listing-agreement-verified');assert.equal(r.results.roseCorridor.matched,4);assert.equal(r.matched,1);assert.equal(r.total,1);
 assert.deepEqual(appCalls,['/api/version','/api/return-weather-rose']);assert.equal(new Set(urls).size,16);
 payload.points[3].gridIssuedAt=iso(now-3*hour);
 r=await check();assert.equal(r.status,'candidate-listing-agreement-incomplete');assert.equal(r.results.roseCorridor.matched,3);assert.equal(r.results.roseCorridor.results[3].issues.grid.relation,'app-older');
});

test('candidate pavement profile checks direct and alternate evidence separately without unrelated requests',async()=>{
 const appCalls=[],sourceCalls=[];
 const worker={fetch:async(req,env)=>{
  assert.deepEqual(env,{});const path=new URL(req.url).pathname;appCalls.push(path);
  assert.ok(['/api/version','/api/pavement'].includes(path));
  return Response.json(path==='/api/version'?{build}:{retrievedAt:iso(now),stations:[]});
 }};
 const sourceFetch=async u=>{sourceCalls.push(new URL(u).hostname);return new Response('',{status:403})};
 const result=await checkCandidate({worker,sourceFetch,clock:()=>now,profile:'pavement',expectedBuild:build,pavementSession:createPavementAuditSession(()=>now)});
 assert.equal(result.buildVerified,true);assert.equal(result.total,2);assert.equal(result.matched,0);
 assert.equal(result.status,'candidate-listing-agreement-incomplete');assert.deepEqual(Object.keys(result.results),['pavement','pavementAlternates']);
 assert.ok(appCalls.includes('/api/pavement'));assert.ok(sourceCalls.length>0);
 appCalls.length=0;sourceCalls.length=0;
 const wrong=await checkCandidate({worker,sourceFetch,clock:()=>now,profile:'pavement',expectedBuild:'ffffffffffff'});
 assert.equal(wrong.status,'candidate-build-unverified');assert.deepEqual(appCalls,['/api/version']);assert.deepEqual(sourceCalls,[]);
});

test('all candidate profile retains five deferred Nevada gates and never reads unguarded public lists',async()=>{
 const requests=[],sources=[];
 const worker={fetch:async req=>{const p=new URL(req.url).pathname;requests.push(p);if(p==='/api/version')return Response.json({build});return new Response('',{status:503})}};
 const sourceFetch=async u=>{sources.push(new URL(u).hostname);return new Response('',{status:403})};
 const r=await checkCandidate({worker,sourceFetch,clock:()=>now,profile:'all',expectedBuild:build,wait:async()=>{}});
 assert.equal(r.total,14);assert.equal(r.status,'candidate-listing-agreement-incomplete');
 assert.equal(r.buildVerified,true);assert.ok(r.matched<r.total);
 for(const key of ['nevada','nevadaSigns','nevadaWeather','nevadaDirectRWIS','nevadaPatrol'])assert.equal(r.results[key].status,'comparison-deferred-provider-pause-unverified');
 assert.ok(!requests.includes('/api/nevada-roads'));assert.ok(sources.every(h=>!['www.nvroads.com','prod-nv.ibi511.com'].includes(h)));
});

test('standalone unbound pavement profile explicitly defers both gates without invoking worker pavement reads',async()=>{
 const reads=[];
 const result=await checkCandidate({worker:{fetch:async req=>{reads.push(new URL(req.url).pathname);return Response.json({build})}},sourceFetch:async()=>{throw Error('no upstream reads')},profile:'pavement',expectedBuild:build,clock:()=>now});
 assert.deepEqual(reads,['/api/version']);assert.equal(result.total,2);assert.equal(result.matched,0);
 assert.ok(Object.values(result.results).every(r=>r.status==='comparison-deferred-provider-pause-unverified'));
});
