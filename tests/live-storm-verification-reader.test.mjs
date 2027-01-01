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
