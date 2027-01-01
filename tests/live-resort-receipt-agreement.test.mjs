import test from 'node:test';import assert from 'node:assert/strict';
import {compareResortReceipts} from '../scripts/live-resort-receipt-agreement.mjs';
const issuedAt='2026-12-31T10:00:00.000Z',observedAt='2026-12-31T10:01:00.000Z',row=(id,status='Open')=>({id,name:'Lift '+id,status});
const legacy={resorts:[{id:'palisades',liftScope:'combined-olympic-alpine',liftObservedAt:observedAt,lifts:{issuedAt,lifts:[row('1'),row('2','On-Hold')]},liftStale:false}]};
const modern={reports:[{id:'palisades',issuedAt,observedAt,lifts:[row('1')]},{id:'alpine',issuedAt,observedAt,lifts:[row('2','Hold')]}]};
const compare=(l=legacy,m=modern)=>compareResortReceipts(l,m).results.find(r=>r.id==='palisades');
test('combined legacy scope matches the union of both separately reported areas, never Olympic Valley alone',()=>{
 const x=compare();assert.equal(x.state,'matched-source-issue-and-facts');assert.equal(x.legacyCount,2);assert.equal(x.modernCount,2);assert.deepEqual(x.scope,['palisades','alpine']);assert.equal(x.sameReceipt,true);
 assert.equal(compare(legacy,{reports:[modern.reports[0]]}).state,'unavailable');
});
test('separate issue, receipt, inventory and status comparisons; duplicate conflicts fail closed',()=>{
 let m=structuredClone(modern);m.reports[0].issuedAt='2026-12-31T10:02:00.000Z';assert.equal(compare(legacy,m).state,'different-source-issue');
 m=structuredClone(modern);m.reports[0].observedAt='2026-12-31T10:01:05.000Z';assert.equal(compare(legacy,m).sameReceipt,false);assert.equal(compare(legacy,m).sameIssue,true);
 m=structuredClone(modern);m.reports[1].lifts.push(row('1','Closed'));assert.equal(compare(legacy,m).state,'inventory-disagreement');
 m=structuredClone(modern);m.reports[1].lifts[0].status='Closed';assert.equal(compare(legacy,m).state,'status-disagreement');
});

test('matching raw weather-risk labels are not a conflict yet remain distinct from exact displayed status',()=>{
 const l=structuredClone(legacy),m=structuredClone(modern);l.resorts[0].lifts.lifts[1]={...row('2','Unknown'),rawStatus:'Anticipated Weather Impact'};
 m.reports[1].lifts[0]={...row('2','Weather risk'),rawStatus:'Anticipated Weather Impact'};
 const r=compare(l,m);assert.equal(r.state,'matched-source-issue-and-facts');assert.equal(r.sameStatus,false);assert.equal(r.sameFacts,true);assert.equal(r.classificationDifferences.length,1);
 m.reports[1].lifts[0].rawStatus='Other';assert.equal(compare(l,m).state,'status-disagreement');
 m.reports[1].lifts[0]={...row('2','Open'),rawStatus:'Anticipated Weather Impact'};assert.equal(compare(l,m).state,'status-disagreement');
});

import {checkLiveResortReceipts} from '../scripts/live-resort-receipt-agreement.mjs';
test('legacy/modern receipt audit checks both build boundaries and cannot certify mixed source releases',async()=>{
 const l=structuredClone(legacy),m=structuredClone(modern);
 for(const id of ['heavenly','kirkwood','northstar']){
  l.resorts.push({id,lifts:{issuedAt,lifts:[row(id)]},liftObservedAt:observedAt,liftStale:false});m.reports.push({id,issuedAt,observedAt,lifts:[row(id)]});
 }
 for(const last of ['012345abcdef','abcdef012345',null]){
  let reads=0;
  const f=async u=>{
   const p=new URL(u).pathname;
   if(p==='/api/version'){const build=reads++===0?'012345abcdef':last;return build?Response.json({build}):new Response('',{status:503});}
   if(p==='/api/monitor/resorts')return Response.json(l);
   if(p==='/api/lift-terrain')return Response.json(m);
   if(p==='/api/monitor/latest')return Response.json({lastRun:{}});
   throw Error('unexpected request');
  };
  const result=await checkLiveResortReceipts('https://ridgepop.invalid',f);
  assert.equal(result.matched,4);assert.equal(result.total,4);assert.equal(result.buildAfter,last);assert.equal(result.buildStable,last==='012345abcdef');assert.equal(result.status,last==='012345abcdef'?'resort-receipt-agreement-verified':'resort-receipt-build-unverified');
 }
});
