import test from 'node:test';
import assert from 'node:assert/strict';
import {nevadaMonitorReceipt,qualifyNevadaMonitorReceipt} from '../worker/nevada-monitor-receipt.js';
import {monitorAPI} from '../worker/monitor.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
import {stormWatchReceiptCoverage} from '../scripts/storm-watch-coverage.mjs';
const started='2027-01-02T08:00:00.000Z',finished='2027-01-02T08:00:30.000Z',denied='2027-01-02T07:45:00.000Z',retry='2027-01-02T08:15:00.000Z';
const raw=()=>({nevadaAt:started,nevadaEvidence:{publicLists:{accessBlocked:{name:'RoadConditions',httpStatus:403,checkedAt:denied,retryAt:retry,query:'private upstream string',host:'www.nvroads.com'},pauseStorage:'available',requests:1,checks:[
 {name:'RoadConditions',state:'listed',checkedAt:finished,requests:1,query:'private upstream string'},
 ...['RoadConditions','traffic','WeatherStations','MessageSigns'].map(name=>({name,state:'provider-suppressed',checkedAt:finished,requests:0,query:'private upstream string'}))]},
 roads:{'I-80':{unavailable:false,latest:'2027-01-01T18:00:00Z',inventory:{listed:5,listedCurrent:0,retained:2,retainedReported:1},missingStretches:['private stretch']},'US-50':{unavailable:true,latest:null,inventory:{listed:0,listedCurrent:0,retained:1,retainedReported:1},missingStretches:['a','b']},'SR-88':{unavailable:false,latest:'2027-01-01T18:38:00Z',inventory:{listed:1,listedCurrent:0,retained:0,retainedReported:0},missingStretches:[]},'unrelated':{unavailable:false,private:'private road'}}}});
test('captured provider refusal remains dated and per-product counts distinguish actual reads from deferrals',()=>{
 const r=nevadaMonitorReceipt(raw(),finished);
 assert.equal(r.checkedAt,started);assert.equal(r.requests,1);assert.deepEqual(r.accessBlocked,{httpStatus:403,checkedAt:denied,retryAt:retry,source:'restrictions'});
 assert.deepEqual(r.products.restrictions,{checkedAt:finished,checks:2,listed:1,failed:0,invalid:0,suppressed:1,pauseUnverified:0});
 assert.equal(r.products.incidents.suppressed,1);assert.equal(r.groups['I-80'].listed,5);assert.equal(r.groups['I-80'].current,0);assert.equal(r.groups['I-80'].retained,2);assert.equal(r.groups['US-50'].unavailable,true);assert.equal(r.groups['SR-207'],null);assert.deepEqual(r.groups['SR-88'],{unavailable:false,listed:1,current:0,retained:0,retainedReported:0,missingStretches:0,latest:'2027-01-01T18:38:00.000Z'});
 assert.doesNotMatch(JSON.stringify(r),/private|unrelated/);
});
test('unreadable pause is distinct from denied access; absent counts, future and contradictory receipts fail closed',()=>{
 const v=raw();v.nevadaEvidence.publicLists.accessBlocked=null;v.nevadaEvidence.publicLists.pauseStorage='unverified';v.nevadaEvidence.publicLists.checks=v.nevadaEvidence.publicLists.checks.map(c=>({...c,state:'provider-pause-unverified',requests:0}));v.nevadaEvidence.publicLists.requests=0;
 const r=nevadaMonitorReceipt(v,finished);assert.equal(r.accessBlocked,null);assert.equal(r.pauseStorage,'unverified');assert.equal(r.products.restrictions.pauseUnverified,2);assert.equal(r.requests,0);
 v.nevadaEvidence.publicLists.checks[0].checkedAt='2027-01-02T09:00:00.000Z';v.nevadaEvidence.publicLists.requests=3;v.nevadaEvidence.roads['I-80'].inventory.listedCurrent=6;
 const bad=nevadaMonitorReceipt(v,finished);assert.equal(bad.products.restrictions,null);assert.equal(bad.requests,null);assert.equal(bad.groups['I-80'].current,null);
 assert.equal(nevadaMonitorReceipt({...v,nevadaAt:'2027-01-02T09:00:00.000Z'},finished),null);
 assert.equal(nevadaMonitorReceipt(null,finished),null);
 const amended={...r,accessBlocked:{httpStatus:403,checkedAt:denied,retryAt:'2027-01-02T07:46:00.000Z',source:'secret'}};const safe=qualifyNevadaMonitorReceipt(amended,finished);assert.equal(safe.accessBlocked.retryAt,null);assert.equal(safe.accessBlocked.source,null);
});
test('monitor endpoint, coverage audit and expandable Storm Watch show the same bounded poll, never clearance',async()=>{
 const DB=database();DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)').run('nv-gap',started,finished,'partial',JSON.stringify({changes:0,comparisonComplete:false,incomplete:['nv:I-80','nv:US-50','nv:SR-88'],coverage:{...raw(),byRoad:{'nv:I-80':{restrictionsIncomplete:true,incidentCovered:false},'nv:US-50':{restrictionsIncomplete:true,incidentCovered:false},'nv:SR-88':{restrictionsIncomplete:true,incidentCovered:true}}}}));
 const d=await (await monitorAPI(new Request('https://example.org/api/monitor/latest'),{DB})).json();const r=d.lastRun;
 assert.equal(r.comparisonComplete,false);assert.equal(r.nevada511Check.accessBlocked.checkedAt,denied);assert.equal(r.nevada511Check.groups['US-50'].retained,1);
 const report=stormWatchReceiptCoverage({...d,retrievedAt:finished},Date.parse(finished));assert.equal(report.status,'receipt-coverage-incomplete');assert.deepEqual(report.roads.nevada511Check,r.nevada511Check);assert.doesNotMatch(JSON.stringify(report),/private upstream string|private stretch/);
 const p=page({now:finished});await p.settle();
 p.run('Object.assign(state,'+JSON.stringify({latestError:false,latestObserved:finished,latestGaps:r.gaps,latestGapSources:r.gapSources,latestNevada511Check:r.nevada511Check})+')');
 const html=p.run('wxRoadGaps()');assert.match(html,/Nevada 511 background source checks.*HTTP 403.*Retry not before.*PT/s);assert.match(html,/Road conditions.*1 list read · 1 deferred after refusal/);assert.match(html,/I-80.*0 of 5 listed segments had current observations.*1 known stretch missing.*2 retained prior records/);assert.match(html,/US-50.*Current list unavailable.*1 retained prior record/);assert.match(html,/SR-88.*0 of 1 listed segments had current observations/);assert.equal(r.nevada511Check.groups['SR-88'].current,0);assert.doesNotMatch(html,/private|unrelated/);assert.match(html,/do not establish current road conditions or clearance/);
 p.run('state.latestError=true');assert.equal(p.run('wxRoadGaps()'),'');
 p.run('Object.assign(state,{latestError:false,latestGaps:[],latestGapSources:{},latestApproach88Missing:true})');assert.match(p.run('wxRoadGaps()'),/Nevada 511 background source checks/);
});
