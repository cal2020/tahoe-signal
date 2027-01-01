import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSharedResortReader,readResortReport,resortResponseCache} from '../worker/source-check.js';
import {fetchResortData,recordResortData,resortStatus,RESORTS,parseLiftFeed} from '../worker/resorts.js';
import {fetchLiftTerrain} from '../worker/lift-terrain.js';
import {database} from './database.mjs';
const when=Date.parse('2026-12-31T23:50:00Z'),at=offset=>new Date(when+offset).toISOString();
const body=readFileSync('tests/fixtures/heavenly-lifts.html','utf8').replace(/("Date"\s*:\s*)"[^"]+"/,'$1"'+at(0)+'"');
const url=RESORTS.heavenly.liftSource;
test('same official raw source coalesces in-flight and short lease consumers without retiming; expiry reads anew',async()=>{
 let n=when,calls=0,resolve;
 const reader=createSharedResortReader(()=>{calls++;return new Promise(r=>resolve=r)},{now:()=>n});
 const one=reader(url),two=reader(url);assert.equal(one,two);
 await Promise.resolve();assert.equal(calls,1);
 n+=250;resolve(body);const first=await one;assert.equal(first.observedAt,at(250));
 n+=1000;assert.equal(await reader(url),first);assert.equal(calls,1);
 n+=30001;const fresh=reader(url);await Promise.resolve();assert.equal(calls,2);resolve(body);
 assert.equal((await fresh).observedAt,new Date(n).toISOString());
});
test('shared reader fails closed and bounded diagnostics do not leak credential URL or exception text',async()=>{
 let n=when,calls=0;
 const reader=createSharedResortReader(async()=>{calls++;throw Error('Source returned 503')},{now:()=>n});
 const one=await readResortReport(()=>reader(url),()=>({}),()=>n);n+=500;const two=await readResortReport(()=>reader(url),()=>({}),()=>n);
 assert.equal(calls,1);assert.equal(one.check.state,'source-unavailable');assert.equal(one.check.httpStatus,503);assert.deepEqual(one,two);
 n+=2001;await readResortReport(()=>reader(url),()=>({}),()=>n);assert.equal(calls,2);
 const bad=await readResortReport(()=>{throw Error('secret https://example.test/?token=secret')},()=>({}),()=>n);
 assert.equal(bad.check.transportFailure,'network-error');assert.doesNotMatch(JSON.stringify(bad),/secret/);
 const invalid=await readResortReport(()=>({text:'not a report',observedAt:at(0)}),()=>{throw Error('private raw exception')},()=>n);
 assert.deepEqual(invalid,{ok:false,check:{state:'report-invalid',checkedAt:at(0)}});
});
test('legacy monitor and detailed six-area view use identical raw source clock and lift identity; independent relay failure stays explicit',async()=>{
 let n=when,calls=0;
 const reader=createSharedResortReader(async u=>{if(u===url){calls++;return body}throw Error('Source returned 503')},{now:()=>n});
 const text=async()=>{throw Error('Source returned 503')};
 const legacy=await fetchResortData(text,new Date(n),reader);
 n+=1000;const modern=await fetchLiftTerrain(text,reader),h=legacy.resorts.find(r=>r.id==='heavenly'),d=modern.reports.find(r=>r.id==='heavenly');
 assert.equal(calls,1);assert.ok(h.lift.ok);assert.equal(h.relay.ok,false);assert.equal(h.lift.issuedAt,d.issuedAt);assert.equal(h.lift.observedAt,d.observedAt);assert.equal(h.lift.observedAt,at(0));
 assert.deepEqual(h.lift.lifts.map(l=>l.id).sort(),d.lifts.map(l=>l.id).sort());
 const fail=modern.reports.find(r=>r.id==='kirkwood');assert.equal(fail.unavailable,true);assert.equal(fail.operationCheck.httpStatus,503);
 assert.equal(legacy.resorts.find(r=>r.id==='kirkwood').lift.check.httpStatus,503);
});
test('reused or older raw receipt cannot retime durable lift state or establish a second independent comparison',async()=>{
 const DB=database(),cfg={email_enabled:1,resorts:'["heavenly"]',resort_kinds:'["lifts"]'};
 const original=parseLiftFeed(body,'heavenly');
 const sample=(checked,receipt,report=original)=>({resorts:[{id:'heavenly',observedAt:at(checked),lift:{ok:true,...report,observedAt:at(receipt),check:{state:'report-read',checkedAt:at(receipt)}},relay:{ok:true,source:'https://example.test/',posts:[]}}]});
 let r=await recordResortData({DB},sample(500,1000),cfg);assert.equal(r.sourceChecks.heavenly.state,'report-read');
 r=await recordResortData({DB},sample(5000,1000),cfg);assert.equal(r.sourceChecks.heavenly.state,'reused-receipt');assert.equal(r.comparisonComplete,false);
 const changed={...original,lifts:original.lifts.map((l,i)=>i?l:{...l,status:'Open',rawStatus:'Open'})};
 r=await recordResortData({DB},sample(10000,0,changed),cfg);assert.equal(r.sourceChecks.heavenly.state,'older-response');assert.equal(r.changes,0);
 const view=(await resortStatus({DB})).resorts.find(x=>x.id==='heavenly');
 assert.equal(view.liftObservedAt,at(1000));assert.equal(view.lifts.observedAt,at(1000));assert.equal(view.lifts.lifts[0].status,original.lifts[0].status);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});

test('one same-resource transient retry is shared by consumers, with actual observation time and bounded diagnostics',async()=>{
 let n=when,calls=0,retries=0;const reader=createSharedResortReader(async u=>{assert.equal(u,url);calls++;throw Error('Source returned 520')},{now:()=>n,retryLoad:async u=>{assert.equal(u,url);retries++;n+=3000;return body}});
 const [a,b]=await Promise.all([readResortReport(()=>reader(url),()=>({}),()=>n),readResortReport(()=>reader(url),()=>({}),()=>n)]);
 assert.equal(calls,1);assert.equal(retries,1);assert.equal(a.observedAt,at(3000));assert.deepEqual(a,b);
 assert.deepEqual(a.check.retry,{attempts:2,initialHttpStatus:520,recovered:true});
 let denied=0;const deny=createSharedResortReader(async()=>{throw Error('Source returned 429')},{retryLoad:async()=>{denied++;return body}});
 assert.equal((await readResortReport(()=>deny(url),()=>({}))).check.httpStatus,429);assert.equal(denied,0);
 const fail=createSharedResortReader(async()=>{throw Error('Source returned 502')},{retryLoad:async()=>{throw Error('Source returned 503')}});
 const bad=await readResortReport(()=>fail(url),()=>({}));assert.equal(bad.check.httpStatus,503);assert.deepEqual(bad.check.retry,{attempts:2,initialHttpStatus:502,recovered:false});
});

test('snow and operations share Palisades config and feed bytes, observation clocks, and transient retries',async()=>{
 const {fetchSnowReports}=await import('../worker/snow.js'),cfg=RESORTS.palisades.configSource;
 const pal=JSON.stringify({Resorts:[{Name:'Palisades Tahoe',LastUpdate:at(0),MountainAreas:[{Name:'Palisades Peak',Lifts:[{Id:1,Name:'Chair',Status:'Open'}]}],SnowReport:{LastUpdate:at(0),BaseArea:{Name:'Palisades Base',Last24HoursIn:'0'},AlpineArea:{Name:'Alpine Base',Last24HoursIn:'2'}}}]});
 let configs=0,feeds=0,retries=0;
 const reader=createSharedResortReader(async u=>{if(u===cfg){configs++;return JSON.stringify({resortIds:[61],bearerToken:'test-credential'})}if(u.includes('mtnpowder.com')){feeds++;throw Error('Source returned 503')}throw Error('Source returned 404')},{now:()=>when,retryLoad:async u=>{assert.match(u,/mtnpowder/);retries++;return pal}});
 const [snow,ops]=await Promise.all([fetchSnowReports(async()=>{throw Error('HTTP 404')},reader),fetchLiftTerrain(async()=>{throw Error('HTTP 404')},reader)]);
 assert.equal(configs,1);assert.equal(feeds,1);assert.equal(retries,1);
 const p=snow.reports.find(r=>r.id==='palisades');assert.equal(p.observedAt,at(0));assert.equal(p.stations[0].last24,'0');assert.equal(p.snowCheck.retry.recovered,true);
 assert.equal(snow.reports.find(r=>r.id==='alpine').stations[0].last24,'2');
 const o=ops.reports.find(r=>r.id==='palisades');assert.equal(o.operationCheck.checkedAt,at(0));assert.equal(o.operationCheck.retry.recovered,true);assert.doesNotMatch(JSON.stringify({snow,ops}),/test-credential/);
});

test('targeted Palisades reader returns both area reports from one config and one exact feed receipt',async()=>{
 const {fetchPalOperations}=await import('../worker/lift-terrain.js'),cfg=RESORTS.palisades.configSource;
 const pal=JSON.stringify({Resorts:[{Name:'Palisades Tahoe',LastUpdate:at(0),MountainAreas:[{Name:'Palisades Peak',Lifts:[{Id:1,Name:'Pal Chair',Status:'Open'}]},{Name:'Summit Peak',Lifts:[{Id:2,Name:'Alpine Chair',Status:'Closed'}]}]}]});
 const calls=[],out=await fetchPalOperations(async url=>{
  if(url===cfg){calls.push('config');return {text:JSON.stringify({resortIds:[61],bearerToken:'test-credential'}),observedAt:at(200)}}
  calls.push('feed');assert.match(url,/^https:\/\/mtnpowder\.com\/feed\/v3\.json\?/);return {text:pal,observedAt:at(300)}
 });
 assert.deepEqual(calls,['config','feed']);assert.equal(out.length,2);assert.deepEqual(out.map(r=>[r.id,r.issuedAt,r.observedAt,r.lifts[0].name]),[['palisades',at(0),at(300),'Pal Chair'],['alpine',at(0),at(300),'Alpine Chair']]);assert.doesNotMatch(JSON.stringify(out),/test-credential/);
});

test('shared official resort denial is not retried after the ordinary transient failure lease',async()=>{
 for(const [status,pause] of [[401,1800000],[403,1800000],[429,3600000],[451,21600000]]){
  let n=when,calls=0,retries=0;
  const reader=createSharedResortReader(async()=>{calls++;throw Error('Source returned '+status)},{now:()=>n,retryLoad:async()=>{retries++;return body}});
  const read=()=>readResortReport(()=>reader(url),()=>({}),()=>n);
  const first=await read();assert.equal(first.check.httpStatus,status);
  n+=5000;assert.deepEqual(await read(),first);assert.equal(calls,1);
  n=when+pause-1;assert.deepEqual(await read(),first);assert.equal(calls,1);
  n++;const later=await read();assert.equal(calls,2);assert.equal(retries,0);assert.notEqual(later.check.checkedAt,first.check.checkedAt);
 }
});

test('explicit successful refresh uses a five-second floor, coherent known rollback repair is bounded, denied receipt cannot be evicted or bypassed',async()=>{
 let n=when,calls=0;const reader=createSharedResortReader(async()=>{calls++;return body},{now:()=>n});
 const a=await reader(url);
 n+=4999;assert.equal(await reader(url,{refresh:true}),a);assert.equal(calls,1);
 n++;const b=await reader(url,{refresh:true});assert.equal(calls,2);assert.notEqual(b.observedAt,a.observedAt);
 n++;const c=await reader(url,{repair:true});assert.equal(calls,3);assert.notEqual(c.observedAt,b.observedAt);
 n++;assert.equal(await reader(url,{repair:true}),c);assert.equal(await reader(url),c);assert.equal(calls,3);
 n=when;let deniedCalls=0;
 const limited=createSharedResortReader(async()=>{deniedCalls++;throw Error('Source returned 403')},{now:()=>n,maxEntries:1});
 const run=(u,opt)=>readResortReport(()=>limited(u,opt),()=>({}),()=>n);
 const first=await run(url);n+=10000;
 assert.deepEqual(await run(url,{refresh:true,repair:true}),first);
 assert.equal((await run('https://example.test/other')).ok,false);assert.equal(deniedCalls,1);
 assert.deepEqual(await run(url,{refresh:true}),first);assert.equal(deniedCalls,1);
 n=when+1800000;await run(url,{repair:true});assert.equal(deniedCalls,2);
});

test('successful and invalid resort reports retain bounded HTTP cache evidence without retiming or exposing raw headers',async()=>{
 const headers=new Headers({Date:new Date(when-400000).toUTCString(),Age:'450','Cache-Control':'public, max-age=600, s-maxage=900, must-revalidate, private-directive=secret','Vary':'Accept-Encoding, User-Agent, private-header','Last-Modified':new Date(when-3600000).toUTCString(),'X-Secret':'private-value'});
 const responseCache=resortResponseCache(headers);
 assert.deepEqual(responseCache,{responseDate:at(-400000),lastModified:at(-3600000),ageSeconds:450,maxAgeSeconds:600,sharedMaxAgeSeconds:900,mustRevalidate:true,vary:['accept-encoding','user-agent']});
 let n=when,calls=0;const reader=createSharedResortReader(async()=>{calls++;return {text:body,responseCache:{...responseCache,private:'secret',vary:[...responseCache.vary,'private-header']}}},{now:()=>n});
 const one=await readResortReport(()=>reader(url),text=>parseLiftFeed(text,'heavenly'));
 n+=1000;const two=await readResortReport(()=>reader(url),()=>{throw Error('invalid')});
 assert.equal(calls,1);assert.equal(one.observedAt,at(0));assert.equal(two.check.checkedAt,at(0));assert.deepEqual(one.check.responseCache,responseCache);assert.deepEqual(two.check.responseCache,responseCache);
 assert.doesNotMatch(JSON.stringify([one.check,two.check]),/secret|private-header|private-value/);
 assert.equal(resortResponseCache(new Headers({Age:'-1','Cache-Control':'max-age=-5','Vary':'private-header'})),null);
});
