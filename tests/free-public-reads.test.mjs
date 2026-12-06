import test from 'node:test';
import assert from 'node:assert/strict';
import background from '../dist/background/index.js';
import {database} from './database.mjs';

const auth={Authorization:'Bearer fixture-service'};
const envFor=DB=>({DB,MONITOR_SERVICE_TOKEN:'fixture-service'});
const get=(path,env)=>background.fetch(new Request('https://backend.test'+path,{headers:auth}),env);
function measured(){const DB=database();let reads=0;const prepare=DB.prepare.bind(DB);DB.prepare=sql=>{reads++;return prepare(sql)};return {DB,get reads(){return reads}}}

test('only D1 daily row-read quota failures are diagnosed as STORAGE_LIMIT',async()=>{
 for(const [message,code] of [["Your account has exceeded D1's free tier daily row read limit",'STORAGE_LIMIT'],['D1_ERROR: maximum daily rows read quota exceeded','STORAGE_LIMIT'],['Worker subrequest limit exceeded','BACKGROUND_UNAVAILABLE'],['Free tier request limit exceeded','BACKGROUND_UNAVAILABLE'],['D1_ERROR: SQL syntax error','BACKGROUND_UNAVAILABLE']]){
  const env=envFor({prepare(){throw Error(message)}}),response=await get('/api/monitor/roads',env),body=await response.json();assert.equal(response.status,503);assert.equal(body.code,code,message);assert.doesNotMatch(body.error,/SQL syntax|subrequest|SELECT/);
 }
});

test('ignored status query noise cannot bypass the public read cache',async()=>{
 const sample=measured(),env=envFor(sample.DB);assert.equal((await get('/api/monitor/status?cacheBust=one',env)).status,200);const first=sample.reads;assert.ok(first>0);assert.equal((await get('/api/monitor/status?cacheBust=two&unknown=x',env)).status,200);assert.equal(sample.reads,first);assert.equal((await get('/api/monitor/status',env)).status,200);assert.equal(sample.reads,first);
});

test('history cache canonicalizes equivalent dates and parameter order without changing the requested time window',async()=>{
 const sample=measured(),env=envFor(sample.DB);const first=await get('/api/monitor/history?since=2026-12-05T00%3A00%3A00Z&until=2026-12-06T00%3A00%3A00Z&road=80&noise=one',env);assert.equal(first.status,200);const data=await first.json(),reads=sample.reads;assert.equal(data.since,'2026-12-05T00:00:00.000Z');assert.equal(data.until,'2026-12-06T00:00:00.000Z');
 const second=await get('/api/monitor/history?noise=two&road=80&until=2026-12-06T00%3A00%3A00.000Z&since=2026-12-04T16%3A00%3A00-08%3A00',env);assert.equal(second.status,200);assert.deepEqual(await second.json(),data);assert.equal(sample.reads,reads);
 await get('/api/monitor/history?since=2026-12-05T00%3A00%3A00Z&until=2026-12-06T00%3A00%3A00Z&road=50',env);assert.ok(sample.reads>reads,'Different route filters must not share a cached result');
});

test('invalid public history ranges or routes are rejected before touching D1',async()=>{
 const sample=measured(),env=envFor(sample.DB);
 for(const query of ['since=not-a-date&until=2026-12-06','since=2026-12-06&until=2026-12-05','since=2026-12-05&until=2026-12-06&road=constructor']){const response=await get('/api/monitor/history?'+query,env);assert.equal(response.status,400);assert.equal((await response.json()).code,'INVALID_QUERY')}
 assert.equal(sample.reads,0);
});

test('history requests without explicit ranges share a bounded minute-aligned default',async()=>{
 const sample=measured(),env=envFor(sample.DB),first=await get('/api/monitor/history?noise=first',env),data=await first.json(),reads=sample.reads;assert.equal(first.status,200);assert.equal(Date.parse(data.until)%60000,0);assert.equal(Date.parse(data.until)-Date.parse(data.since),7*86400000);const second=await get('/api/monitor/history?noise=second',env);assert.equal(second.status,200);assert.deepEqual(await second.json(),data);assert.equal(sample.reads,reads);
});
