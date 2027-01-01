import test from 'node:test';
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
 const worker={fetch:async(req,env)=>{assert.deepEqual(env,{});assert.equal(req.method,'GET');const p=new URL(req.url).pathname;calls.push(p);return Response.json(p==='/api/version'?{build}:feeds[p.endsWith('storm-brief')?'upper':p.split('-').at(-1)])}};
 const sourceFetch=async u=>{reads.push(u);const p=points.find(p=>url(p)===u);assert.ok(p);return Response.json(raw(p))};
 const check=()=>checkCandidate({worker,sourceFetch,clock:()=>now,profile:'forecast',expectedBuild:build});
 const r=await check();assert.equal(r.status,'candidate-listing-agreement-verified');assert.equal(r.matched,2);assert.equal(r.total,2);assert.equal(r.buildVerified,true);assert.equal(r.results.grid.matched,18);assert.equal(r.results.skiOutlook.matchedDates,126);
 assert.deepEqual(calls.sort(),['/api/storm-base','/api/storm-brief','/api/storm-mid','/api/version']);assert.equal(reads.length,new Set(points.map(url)).size);
 // Exact old-production defect: snowfall unchanged but overnight gust and snow line absent.
 for(const f of Object.values(feeds))for(const p of f.reports)for(const d of p.skiOutlook.days){delete d.nightGust;delete d.nightSnowLevel}
 const bad=await check();assert.equal(bad.results.grid.matched,18);assert.equal(bad.results.skiOutlook.matchedDates,0);assert.equal(bad.status,'candidate-listing-agreement-incomplete');assert.equal(bad.matched,1);
 calls.length=0;reads.length=0;
 const wrong=await checkCandidate({worker,sourceFetch,clock:()=>now,profile:'forecast',expectedBuild:'ffffffffffff'});assert.equal(wrong.status,'candidate-build-unverified');assert.deepEqual(calls,['/api/version']);assert.deepEqual(reads,[]);
});
test('candidate transport refuses writes, non-public routes and unencrypted source access',async()=>{
 let calls=0;const read=readOnlyCandidateFetcher({fetch(){calls++;return Response.json({})}},()=>{calls++;return Response.json({})});
 for(const [url,options] of [['https://candidate.invalid/api/subscription',{}],['https://candidate.invalid/api/version?other=1',{}],['https://candidate.invalid/api/version',{method:'POST'}],['https://candidate.invalid/api/version',{body:'test'}],['http://example.test/',{}]])await assert.rejects(()=>read(url,options));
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
