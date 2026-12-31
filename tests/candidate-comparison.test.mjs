import test from 'node:test';
import assert from 'node:assert/strict';
import {readOnlyCandidateFetcher} from '../scripts/check-candidate.mjs';

test('read-only local candidate wrapper allows only public comparison paths and no bindings',async()=>{
 const reads=[];const f=readOnlyCandidateFetcher({fetch:async (req,env)=>{reads.push([req.url,req.method,env]);return new Response('{}')}},async (url,opts)=>{reads.push([url,opts]);return new Response('{}')});
 await f('https://candidate.invalid/api/snow');await f('https://api.weather.gov/gridpoints/STO/91,62');
 for(const path of ['/api/monitor/run','/api/subscription','/api/snow?refresh=1']) await assert.rejects(()=>f('https://candidate.invalid'+path),/Only public comparison/);
 await assert.rejects(()=>f('https://candidate.invalid/api/snow',{method:'POST'}),/read-only/);
 await assert.rejects(()=>f('https://api.weather.gov/gridpoints/STO/91,62',{method:'DELETE'}),/read-only/);
 await assert.rejects(()=>f('http://example.com/'),/HTTPS/);
 assert.deepEqual(reads[0],['https://candidate.invalid/api/snow','GET',{}]);assert.equal(reads.length,2);
});
