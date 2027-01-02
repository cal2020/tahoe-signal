import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPavementAuditSession,normalizePavementPause} from '../scripts/pavement-audit-session.mjs';
import {checkCoordinatedPavement,readPavementAuditPause,writePavementAuditPause} from '../scripts/live-pavement-suite.mjs';
const now=Date.parse('2026-12-31T22:10:00Z'),stamp=new Date(now).toISOString(),clock=()=>now;
const direct='https://cwwp2.dot.ca.gov/data/d3/rwis/rwisStatusD03.json',archive='https://mesonet.agron.iastate.edu/cgi-bin/request/rwis.py',mirror='https://mesonet.agron.iastate.edu/api/1/currents.json',madis='https://madis-data.ncep.noaa.gov/madisPublic/cgi-bin/madisXmlPublicDir';
test('publisher queue retains real 451 refusal and Retry-After across concurrent queries without blocking other providers',async()=>{
 const calls=[],session=createPavementAuditSession(clock);
 const read=session.wrap(async u=>{calls.push(u);return u===archive?new Response('',{status:451,headers:{'Retry-After':'28800'}}):Response.json({})});
 const [first,second,third]=await Promise.allSettled([read(archive),read(mirror),read(madis)]);
 assert.equal(first.value.status,451);assert.equal(second.status,'rejected');
 assert.deepEqual(second.reason.auditPause,{state:'provider-suppressed',requested:false,blockedHttpStatus:451,denialCheckedAt:stamp,retryAt:new Date(now+28800000).toISOString()});
 assert.equal(third.value.status,200);assert.deepEqual(calls.sort(),[archive,madis].sort());
 assert.equal(session.receipts().length,1);assert.equal(session.changed(),true);
 assert.equal(normalizePavementPause({...session.receipts()[0],source:'https://example.invalid/'},now),null);
});
test('trusted app pause qualifies shared IEM endpoints and malformed app receipt defers without inventing a denial',()=>{
 const active=createPavementAuditSession(clock);
 active.observeApp({backup:{checks:[{httpStatus:429,url:archive,checkedAt:stamp,retryAt:new Date(now+3600000).toISOString()}]}});
 assert.equal(active.restriction('iem').blockedHttpStatus,429);assert.equal(active.restriction('madis'),null);
 const malformed=createPavementAuditSession(clock);
 malformed.observeApp({currentMirror:{checks:[{httpStatus:403,url:mirror,checkedAt:stamp,retryAt:new Date(now+1000).toISOString()}]}});
 assert.deepEqual(malformed.restriction('iem'),{state:'provider-pause-unverified',requested:false});assert.equal(malformed.receipts().length,0);
});
test('persisted pavement refusal cache validates origin and rejects expected missing or malformed records',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pavement-audit-')),file=join(dir,'pause.json');
 try{
  assert.equal((await readPavementAuditPause(file,{clock})).state,'no-cached-receipt');
  assert.equal((await readPavementAuditPause(file,{clock,cacheExpected:true})).pauseStateUnverified,true);
  const initial=createPavementAuditSession(clock);
  await initial.wrap(async()=>new Response('',{status:429}))(archive);
  assert.equal(await writePavementAuditPause(file,initial),true);
  const restored=await readPavementAuditPause(file,{clock,cacheExpected:true});
  assert.equal(restored.state,'restored');const active=createPavementAuditSession(clock,restored);
  let network=0;await assert.rejects(()=>active.wrap(async()=>{network++;return Response.json({})})(mirror),e=>e.auditPause?.blockedHttpStatus===429);
  assert.equal(network,0);assert.equal(active.changed(),false);
  await writeFile(file,JSON.stringify([{...initial.receipts()[0],source:'https://example.invalid/'}]));
  const invalid=await readPavementAuditPause(file,{clock});assert.equal(invalid.pauseStateUnverified,true);
  const unknown=createPavementAuditSession(clock,invalid);
  assert.ok(['direct','iem','madis'].every(p=>unknown.restriction(p).state==='provider-pause-unverified'));
 }finally{await rm(dir,{recursive:true,force:true})}
});
test('coordinated audit keeps denial across direct, alternate and guarded candidate transport, with no new app refresh while paused',async()=>{
 const calls=[],priorFetch=globalThis.fetch,session=createPavementAuditSession(clock);
 const app={retrievedAt:stamp,points:[],coverage:{current:0},backup:{unavailable:true,rows:[]},currentMirror:{unavailable:true,rows:[]},madis:{unavailable:true,rows:[]}};
 const fetcher=async input=>{
  const url=String(input);calls.push(url);
  if(url==='https://example.invalid/api/pavement')return Response.json(app);
  if(url.startsWith('https://cwwp2.dot.ca.gov'))return new Response('',{status:403});
  if(url.startsWith('https://mesonet.agron.iastate.edu'))return new Response('',{status:451});
  if(url.startsWith('https://madis-data.ncep.noaa.gov'))return new Response('',{status:503});
  throw Error('unexpected request');
 };
 const build='123456789abc';
 const worker={fetch:async req=>{
  if(new URL(req.url).pathname==='/api/version')return Response.json({build});
  // An unbound compiled worker may try every known format. Here the actual
  // globally wrapped outbound requests are exercised, not just a result.
  await Promise.allSettled([globalThis.fetch(direct),globalThis.fetch(archive),globalThis.fetch(mirror),globalThis.fetch(madis)]);
  return Response.json(app);
 }};
 const reports=await checkCoordinatedPavement({origin:'https://example.invalid',clock,fetcher,pavementSession:session,loadWorker:async()=>worker,expectedBuild:build});
 assert.deepEqual(reports.map(r=>r.auditCheck),['direct','alternates','candidate']);
 assert.ok(reports.every(r=>r.status!==r.requiredStatus));assert.equal(globalThis.fetch,priorFetch);
 assert.equal(calls.filter(u=>u.startsWith('https://cwwp2.dot.ca.gov')).length,1);
 assert.equal(calls.filter(u=>u.startsWith('https://mesonet.agron.iastate.edu')).length,1);
 assert.equal(calls.filter(u=>u==='https://example.invalid/api/pavement').length,1);
 assert.ok(calls.some(u=>u.startsWith('https://madis-data.ncep.noaa.gov')));
 assert.deepEqual(reports.at(-1).publisherPauses.map(r=>r.provider),['direct','iem']);
});
