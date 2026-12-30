import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {documentPolicy} from '../worker/index.js';

const now='2026-12-30T23:20:00Z';
test('radar direct fallback only authorizes public IEM metadata path',()=>{
 const policy=documentPolicy('nonce');assert.match(policy,/connect-src 'self' [^;]*https:\/\/mesonet\.agron\.iastate\.edu\/data\/gis\/images\/4326\//);
 assert.doesNotMatch(policy,/connect-src [^;]*https:;/);
});
test('metadata validation rejects future or internally inconsistent source timestamps',async()=>{
 const a=page({now});await a.settle();
 const x=plain(a.run("usableRadarMeta({observedAt:'2026-12-31T00:00:00Z',models:[{init:'2026-12-30T21:00:00Z',validThrough:'2026-12-31T15:00:00Z',minutes:1080},{init:'2026-12-30T18:00:00Z',validThrough:'2026-12-31T18:00:00Z',minutes:2880}]})"));
 assert.equal(x.observedAt,null);assert.equal(x.models.length,1);
});
test('missing worker metadata recovers independently from direct public observations and model runs',async()=>{
 const a=page({now});await a.settle();
 const result=await a.run("(()=>{window.calls=[];fetch=async (url,opts)=>{window.calls.push([url,opts.credentials,opts.referrerPolicy]);return {ok:true,json:async()=>url==='/api/radar-meta'?{observedAt:null,models:[]}:url.includes('mrms')?{meta:{end_valid:'2026-12-30T23:12:00Z'}}:url.includes('1080')?{model_init_utc:'2026-12-30T21:00:00Z',model_forecast_utc:'2026-12-31T15:00:00Z',forecast_minute:1080}:{model_init_utc:'2026-12-30T18:00:00Z',model_forecast_utc:'2027-01-01T18:00:00Z',forecast_minute:2880}}};return radarMetadata()})()");
 assert.equal(result.observedAt,'2026-12-30T23:12:00.000Z');assert.equal(result.models.length,2);assert.equal(result.source,'Direct IEM metadata fallback');
 const calls=plain(a.run('window.calls'));assert.equal(calls.length,4);assert.ok(calls.slice(1).every(c=>c[0].startsWith('https://mesonet.agron.iastate.edu/data/gis/images/4326/')&&c[1]==='omit'&&c[2]==='no-referrer'));
});
