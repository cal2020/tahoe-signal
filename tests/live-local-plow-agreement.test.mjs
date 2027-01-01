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
