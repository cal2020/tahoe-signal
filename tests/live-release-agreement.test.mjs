import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PUBLIC_ORIGIN,HOSTING_ORIGIN,LEGACY_ENTRY} from '../scripts/live-site-origin.mjs';
import {checkLiveReleaseAgreement} from '../scripts/live-release-agreement.mjs';
const A='abcdef123456',B='fedcba654321';
const stamp=Date.parse('2026-12-31T17:00:00Z');
const response=(url,build=A,header=build)=>({status:200,url,headers:new Headers({'X-Ridgepop-Build':header}),json:async()=>({build})});
const legacy=()=>({status:200,url:PUBLIC_ORIGIN+'/'});
const fixture=(host=()=>A,publicReply=url=>response(url),legacyReply=legacy)=>{const calls=[];const fetcher=async(url,opts)=>{calls.push([url,opts]);if(url===LEGACY_ENTRY)return legacyReply();if(url===PUBLIC_ORIGIN+'/api/version')return publicReply(url);if(url===HOSTING_ORIGIN+'/api/version')return response(url,host());throw Error('unexpected URL')};return {calls,fetcher}};
test('independent source and receipt audits default to Ridgepop custom domain, not native platform',()=>{
 for(const name of ['live-grid-agreement','live-operations-agreement','live-nevada-weather-agreement','live-checkpoint-agreement','live-snow-agreement','live-nevada-agreement','live-pavement-alternates','storm-watch-coverage']){
  const s=fs.readFileSync(new URL('../scripts/'+name+'.mjs',import.meta.url),'utf8');assert.match(s,/const (?:ORIGIN|ROOT)=PUBLIC_ORIGIN/);assert.doesNotMatch(s,/tahoe-signal\.escape4242\.chatgpt\.site/);
 }
});
test('both build responses must match and legacy entry must resolve to canonical origin and root',async()=>{const f=fixture(),r=await checkLiveReleaseAgreement({fetcher:f.fetcher,clock:()=>stamp});assert.equal(r.status,'release-agreement-verified');assert.equal(r.public.build,A);assert.equal(r.hosting.build,A);assert.equal(r.legacy.state,'redirect-verified');assert.equal(f.calls.length,3);assert.ok(f.calls.every(([,opt])=>opt.credentials==='omit'&&opt.cache==='no-store'));});
test('one retry after mismatched valid build pair; persistent mismatch cannot pass',async()=>{let reads=0;const f=fixture(()=>++reads===1?B:A),r=await checkLiveReleaseAgreement({fetcher:f.fetcher,clock:()=>stamp});assert.equal(r.status,'release-agreement-verified');assert.deepEqual(r.attempts.map(a=>a.same),[false,true]);assert.equal(f.calls.length,5);const stale=fixture(()=>B),s=await checkLiveReleaseAgreement({fetcher:stale.fetcher,clock:()=>stamp});assert.equal(s.status,'release-agreement-incomplete');assert.equal(s.sameBuild,false);assert.equal(stale.calls.length,5);});
test('unavailable public, bad header, invalid ID, redirect to a different origin cannot certify release',async()=>{
 for(const f of [fixture(()=>A,()=>({status:503})),fixture(()=>A,url=>response(url,A,B)),fixture(()=>A,url=>response(url,'unknown')),fixture(()=>A,url=>response(HOSTING_ORIGIN+'/api/version')),fixture(()=>A,undefined,()=>({status:200,url:'https://huckfinn.ai/tahoe'})),fixture(()=>A,undefined,()=>({status:200,url:PUBLIC_ORIGIN+'/other'}))]){const r=await checkLiveReleaseAgreement({fetcher:f.fetcher,clock:()=>stamp});assert.equal(r.status,'release-agreement-incomplete');assert.equal(f.calls.length,3);}
});

test('post-deployment release gate rejects identical old hosts and certifies only the required built ID',async()=>{
 const old=fixture(),stale=await checkLiveReleaseAgreement({fetcher:old.fetcher,clock:()=>stamp,expectedBuild:B});
 assert.equal(stale.sameBuild,true);assert.equal(stale.expectedBuild,B);assert.equal(stale.expectedBuildVerified,false);assert.equal(stale.status,'release-agreement-incomplete');assert.equal(old.calls.length,3);
 const exact=fixture(),current=await checkLiveReleaseAgreement({fetcher:exact.fetcher,clock:()=>stamp,expectedBuild:A});
 assert.equal(current.expectedBuildVerified,true);assert.equal(current.status,'release-agreement-verified');
 const parity=await checkLiveReleaseAgreement({fetcher:fixture().fetcher,clock:()=>stamp});assert.equal(parity.expectedBuildVerified,null);
});
test('post-deployment release gate never certifies a required build when only one hostname matches, even with redirect',async()=>{
 const f=fixture(()=>B),r=await checkLiveReleaseAgreement({fetcher:f.fetcher,clock:()=>stamp,expectedBuild:A});
 assert.equal(r.expectedBuildVerified,false);assert.equal(r.status,'release-agreement-incomplete');assert.equal(r.attempts.length,2);
 await assert.rejects(()=>checkLiveReleaseAgreement({fetcher:async()=>{throw Error('should not fetch')},expectedBuild:'unknown'}),/12-character build ID/);
});
