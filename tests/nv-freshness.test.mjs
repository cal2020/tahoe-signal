import test from 'node:test';
import assert from 'node:assert/strict';
import {parseNevadaRoads} from '../worker/observations.js';
import {roadSnapshot} from '../worker/road-snapshot.js';

const now='2026-12-28T19:42:00Z',at=Date.parse(now);
const raw=(lastUpdated,primaryCondition='Dry',extra={})=>({area:'Reno',roadway:'SR-431',description:'Mt. Rose',lastUpdated,primaryCondition,...extra});
const parse=(rows,clock=at)=>parseNevadaRoads('SR-431',{recordsFiltered:rows.length,data:rows},clock);
function snapshot(segments,retrievedAt=now){
 const result=roadSnapshot([],{retrievedAt:now},{retrievedAt:now,incidents:[],coverage:[]},{retrievedAt,groups:[{route:'SR-431',segments}]});
 return result.roads.find(r=>r.id==='nv:SR-431');
}

test('Nevada 511 dates are Pacific even on a UTC server, including daylight time and midnight',()=>{
 const [winter,iso]=parse([raw('12/28/26, 11:41 AM'),raw('2026-12-28T11:41:00-08:00')]);
 assert.equal(winter.observedAt,'2026-12-28T19:41:00.000Z');
 assert.equal(iso.observedAt,winter.observedAt);
 assert.equal(winter.stale,false);
 const [summer]=parse([raw('7/2/2026, 12:01 AM')],Date.parse('2026-07-02T07:02:00Z'));
 assert.equal(summer.observedAt,'2026-07-02T07:01:00.000Z');
 assert.equal(summer.stale,false);
});

test('missing dates, unzoned ISO, impossible times and ambiguous Pacific dates are never current',()=>{
 const dates=[null,undefined,0,'','unknown','2026-12-28T11:41:00','2026-02-30T11:41:00-08:00','2/30/26, 11:41 AM','12/28/26, 11:41 AM PDT','3/8/26, 2:10 AM','11/1/26, 1:30 AM'];
 for(const row of parse(dates.map(date=>raw(date)))){
  assert.equal(row.observedAt,null,row.lastUpdated);
  assert.equal(row.stale,true);
 }
});

test('fresh transport cannot supersede source staleness, age or a future observation',t=>{
 t.mock.method(Date,'now',()=>at);
 const reports=parse([raw('12/28/26, 11:41 AM','Dry',{stale:true}),raw('12/28/26, 11:11 AM'),raw('12/28/26, 11:48 AM'),raw(null)]);
 assert.ok(reports.every(r=>r.stale));
 const road=snapshot(reports);
 assert.equal(road.status,'unavailable');
 assert.equal(road.evidence.incomplete,true);
 assert.doesNotMatch(road.report,/Dry/);
 const limits=parse([raw('12/28/26, 11:12 AM'),raw('12/28/26, 11:47 AM')]);
 assert.ok(limits.every(r=>!r.stale));
 assert.equal(snapshot(limits,'2026-12-28T19:11:59Z').status,'unavailable');
});

test('partial Nevada coverage retains the fresh restriction and conceals stale primary and secondary claims',t=>{
 t.mock.method(Date,'now',()=>at);
 const reports=parse([raw('12/28/26, 11:41 AM','Chains Required',{id:1}),raw('12/27/26, 11:42 AM','Dry',{secondaryConditions:['Road Closed']}),raw('12/28/26, 11:42 AM','No Report')]);
 const road=snapshot(reports);
 assert.equal(road.status,'chains');
 assert.match(road.report,/Chain notice · 2 unknown/);
 assert.doesNotMatch(road.report,/Dry|Road Closed/);
 assert.deepEqual(road.evidence.segments[0],['1','2026-12-28T19:41:00.000Z']);
 assert.ok(road.evidence.incomplete);
});

test('worker checks cached rows again at snapshot time even if the source stale flag is false',t=>{
 t.mock.method(Date,'now',()=>at);
 const cached=parse([raw('12/28/26, 11:10 AM','Road Closed')],at-10*60000);
 assert.equal(cached[0].stale,false);
 assert.equal(snapshot(cached).status,'unavailable');
 assert.equal(cached[0].stale,false);
});

test('worker restriction and passage receipts exclude conflicting, retained, superseded, stale and future rows',t=>{
 t.mock.method(Date,'now',()=>at);
 const current={id:'1',segment:'First stretch',direction:'Eastbound',status:'No traffic restrictions are reported',lastUpdated:'2026-12-28T11:41:00-08:00',sourceStale:false};
 const rows=[current,{...current,id:'2',segment:'Omitted',missingFromLatest:true},{...current,id:'3',segment:'Superseded',supersededBy:now},
  {...current,id:'4',segment:'Stale',sourceStale:true},{...current,id:'5',segment:'Future',lastUpdated:'2026-12-28T11:43:00-08:00'},
  {...current,id:'6',segment:'Disputed',sourceConflict:['Dry','Road Closed'],constraintReports:['Road Closed']}];
 const road=snapshot(rows);
 assert.equal(road.status,'closure');
 assert.match(road.report,/Observe closure.*4 unknown.*1 earlier reports unverified/);
 for(const name of ['Omitted','Superseded','Stale','Future','Disputed'])assert.match(road.report,new RegExp(name+' · Unknown'));
 assert.equal(road.evidence.restrictionsIncomplete,true);
 assert.deepEqual(road.evidence.nvTripCheck.directions,[]);
});
