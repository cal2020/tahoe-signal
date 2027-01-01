import test from 'node:test';
import assert from 'node:assert/strict';
import {comparePlowBracket} from '../scripts/live-local-plow-agreement.mjs';
const now=Date.parse('2027-01-01T03:25:00Z'),clock=offset=>new Date(now+offset).toISOString(),side=offset=>({at:clock(offset),sourceAgreement:true,listed:1,invalid:0,observations:[clock(offset)]}),app=offset=>({...side(offset),status:'listed',checkedAt:clock(-1000),agreement:{state:'matched',rowCount:1,aggregateCount:1}});
test('moving GPS clocks are inconclusive, not verified; only exact equality passes',()=>{
 const before={...side(-40000),at:clock(-2000)},after={...side(-20000),at:clock(0)};
 const moving=comparePlowBracket(before,app(-30000),after,'no-store',now);
 assert.equal(moving.status,'moving-source-unverified');assert.equal(moving.matched,false);
 assert.equal(comparePlowBracket(side(-30000),app(-30000),side(-20000),'no-store',now).status,'matched-source');
 assert.equal(comparePlowBracket(before,app(-10000),after,'no-store',now).status,'discrepancy');
 assert.equal(comparePlowBracket(before,app(-30000),{...after,listed:2},'no-store',now).status,'discrepancy');
 assert.equal(comparePlowBracket(before,app(-30000),after,'max-age=30',now).status,'discrepancy');
 assert.equal(comparePlowBracket({...before,at:clock(-500)},app(-30000),after,'no-store',now).status,'discrepancy');
});

test('identical older cached source reads cannot certify a newer app listing; classify bounded clock skew without assuming cache cause',()=>{
 const before={...side(-14000),at:clock(-8000),cache:'max-age=30'},after={...side(-14000),at:clock(0),cache:'max-age=30'};
 const result=comparePlowBracket(before,app(-3000),after,'no-store',now);
 assert.equal(result.status,'source-clock-skew-unverified');assert.equal(result.matched,false);assert.match(result.reason,/cache cause and exact source equality are not verified/);
 assert.equal(comparePlowBracket({...before,cache:'no-store'},app(-3000),after,'no-store',now).status,'discrepancy');
 assert.equal(comparePlowBracket({...before,at:clock(-40000)},app(-3000),after,'no-store',now).status,'discrepancy');
 assert.equal(comparePlowBracket(before,app(1000),after,'no-store',now).status,'discrepancy');
 assert.equal(comparePlowBracket(before,app(-15000),after,'no-store',now).status,'discrepancy');
 assert.equal(comparePlowBracket(before,app(-3000),{...after,listed:2},'no-store',now).status,'discrepancy');
});

test('same older cached generation with different coherent newer inventory is unverified not an exact discrepancy',()=>{
 const before={...side(-14000),at:clock(-8000),cache:'max-age=30',listed:2,aggregateCount:2,latest:now-14000,observations:[clock(-14000),clock(-17000)]},after={...before,at:clock(0)};
 const r=comparePlowBracket(before,app(-3000),after,'no-store',now);
 assert.equal(r.status,'source-generation-unverified');assert.equal(r.matched,false);
 assert.equal(comparePlowBracket(before,app(-15000),after,'no-store',now).status,'discrepancy');
 assert.equal(comparePlowBracket({...before,cache:'no-store'},app(-3000),after,'no-store',now).status,'discrepancy');
 assert.equal(comparePlowBracket(before,{...app(-3000),listed:2,agreement:{state:'matched',rowCount:2,aggregateCount:2}},after,'no-store',now).status,'discrepancy');
});
