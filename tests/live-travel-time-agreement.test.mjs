import test from 'node:test';
import assert from 'node:assert/strict';
import {compareOfficialTravelTimes} from '../scripts/live-travel-time-agreement.mjs';
const now=Date.parse('2027-01-02T03:30:00Z');
const source='https://cwwp2.dot.ca.gov/data/d3/tt/ttStatusD03.json';
const ep=(p,name,lat,lon,dir='West')=>({[p+'District']:'3',[p+'LocationName']:name,[p+'Latitude']:lat,[p+'Longitude']:lon,[p+'Direction']:dir,[p+'County']:'Sacramento',[p+'Route']:'US-50'});
const fixture=(at=now)=>({data:[{tt:{index:'fixture',recordTimestamp:{recordEpoch:String(at/1000)},location:{trafficFlowDirection:'West',begin:ep('begin','Prairie City','38.65','-121.15'),end:ep('end','Watt','38.55','-121.40')},traveltime:{traveltimeTimestamp:{traveltimeEpoch:String(at/1000)},calculatedTraveltime:'12'}}}]});
function feed(at=now,state='reported',minutes=12){return {source,checkedAt:new Date(now).toISOString(),scopedRows:1,currentRows:state==='reported'?1:0,rows:[{id:'fixture',road:'US-50',direction:'West',from:'Prairie City',to:'Watt',scope:'return',coordinates:[38.65,-121.15,38.55,-121.40],issuedAt:new Date(at).toISOString(),recordedAt:new Date(at).toISOString(),state,minutes}]}}
test('independent travel-duration audit matches actual publisher label and exact clocks, not physical passage',()=>{
 const good=compareOfficialTravelTimes(fixture(),feed(),now);
 assert.equal(good.status,'travel-time-listing-agreement-verified');assert.equal(good.sourceCurrent,1);assert.equal(good.currentMatched,1);assert.equal(good.currentCoverage,'selected-segments-only');
 const stale=now-24*3600000,old=compareOfficialTravelTimes(fixture(stale),feed(stale,'stale',null),now);
 assert.equal(old.status,'travel-time-listing-agreement-verified');assert.equal(old.sourceCurrent,0);assert.equal(old.currentCoverage,'incomplete');
 assert.equal(compareOfficialTravelTimes(fixture(stale),feed(stale,'reported',12),now).status,'travel-time-listing-agreement-incomplete');
});
test('independent travel-time comparison rejects duplicate, changed-clock, unavailable and archive-withheld evidence without inventing coverage',()=>{
 const f=feed();assert.equal(compareOfficialTravelTimes(fixture(),{...f,rows:[...f.rows,...f.rows]},now).duplicates,1);
 const different=compareOfficialTravelTimes(fixture(),feed(now-60000),now);assert.equal(different.rows[0].state,'different-source-clock');
 const undisclosed=compareOfficialTravelTimes(fixture(),feed(now,'disputed',null),now);assert.equal(undisclosed.rows[0].state,'withheld-by-archive-unverified');assert.equal(undisclosed.currentMatched,0);
 const unavailable=compareOfficialTravelTimes(null,feed(),now);assert.equal(unavailable.total,null);assert.equal(unavailable.sourceCurrent,null);assert.equal(unavailable.status,'travel-time-listing-agreement-incomplete');
});
