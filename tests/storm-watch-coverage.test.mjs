import test from 'node:test';
import assert from 'node:assert/strict';
import {checkStormWatchReceipt,stormWatchReceiptCoverage} from '../scripts/storm-watch-coverage.mjs';

const now=Date.parse('2026-12-31T13:30:00Z');
const stamp='2026-12-31T13:08:00Z',recent='2026-12-31T13:29:00Z',issue='2026-12-31T12:58:00Z';
const ids=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
function receipt(){
 const rows=ids.map(id=>({id,state:'reported',issuedAt:issue,observedAt:stamp}));
 return {retrievedAt:recent,lastRun:{finished:recent,status:'ok',gaps:[],resortGaps:[],comparisonComplete:true},
  hourly:{slot:'2026-12-31T13:00:00Z',checkedAt:stamp,snow:rows.map(r=>({...r})),lifts:rows.map(r=>({...r,lifts:{open:0,total:10},trails:{open:0,total:100}})),
   comparison:{previousSlot:'2026-12-31T12:00:00Z',state:'compared',rows:ids.map(id=>({id,snowComplete:true,liftComplete:true,terrainComplete:true}))}},
  forecastSweep:{targets:ids.flatMap(id=>['base','mid','upper'].map(band=>({id,band,state:'ok',checkedAt:recent,issuedAt:issue}))),discussions:['REV','STO','MTR'].map(office=>({office,state:'reported',checkedAt:recent,issuedAt:issue}))}};
}
test('expanded receipt verifies every distinct area, band, office and adjacent comparison, without claiming a live source recheck',()=>{
 const result=stormWatchReceiptCoverage(receipt(),now);
 assert.equal(result.status,'receipt-coverage-verified');
 assert.deepEqual(result.counts,{snow:6,lifts:6,terrain:6,compared:6,forecasts:18,discussions:3});
 assert.match(result.scope,/independent observations/);
});
test('duplicate rows cannot fill the missing Alpine or forecast band; a wrong issue clock never passes',()=>{
 const r=receipt();
 r.hourly.snow=r.hourly.snow.map(x=>x.id==='alpine'?{...x,id:'palisades'}:x);
 r.forecastSweep.targets=r.forecastSweep.targets.map(x=>x.id==='rose'&&x.band==='upper'?{...x,band:'mid'}:x);
 r.forecastSweep.discussions[0].issuedAt='2026-12-31T14:00:00Z';
 const d=stormWatchReceiptCoverage(r,now);
 assert.equal(d.status,'receipt-coverage-incomplete');assert.equal(d.counts.snow,4);assert.equal(d.counts.forecasts,16);assert.equal(d.counts.discussions,2);
 assert.equal(d.areas.find(x=>x.id==='alpine').snow.state,'missing');assert.equal(d.areas.find(x=>x.id==='palisades').snow.state,'duplicate');
});
test('legacy success cannot certify stale, previous-day, disputed or incomplete six-area measurements',()=>{
 const r=receipt();
 r.hourly.snow[0].previousDay=true;r.hourly.snow[1].writtenConflict=true;
 r.hourly.comparison.rows[2].snowChanges=[{kind:'disputed'}];
 r.hourly.lifts[3].trails=null;
 r.hourly.lifts[4].observedAt='2026-12-30T12:00:00Z';
 r.forecastSweep.targets[0].checkedAt='2026-12-31T12:50:00Z';
 r.hourly.comparison.previousSlot='2026-12-31T10:00:00Z';
 const d=stormWatchReceiptCoverage(r,now);
 assert.equal(d.status,'receipt-coverage-incomplete');assert.equal(d.counts.snow,3);assert.equal(d.counts.lifts,5);assert.equal(d.counts.terrain,4);assert.equal(d.counts.compared,0);assert.equal(d.counts.forecasts,17);
});
test('fresh partial road receipt never certifies unchanged conditions; summary does not echo raw reports or unexpected IDs',()=>{
 const r=receipt();r.lastRun={...r.lastRun,status:'partial',comparisonComplete:false,gaps:['80','nv:I-80','sensitive-unrecognized-id'],resortGaps:['hidden-value'],report:'private contents'};
 const d=stormWatchReceiptCoverage(r,now);
 assert.equal(d.status,'receipt-coverage-incomplete');assert.equal(d.roads.comparison,'unverified');assert.deepEqual(d.roads.gaps,['80','nv:I-80']);assert.equal(d.roads.unknownRoadGapCount,1);assert.equal(d.roads.legacyResortFailures,1);
 assert.doesNotMatch(JSON.stringify(d),/private contents|sensitive-unrecognized-id|hidden-value/);
});
test('read-only receipt query distinguishes HTTP failure, missing receipt and stale receipt',async()=>{
 let calls=0;const origin='https://fixture.test';
 const fetcher=async url=>{calls++;assert.equal(url,origin+'/api/monitor/latest');return Response.json(receipt())};
 assert.equal((await checkStormWatchReceipt({fetcher,origin,now})).status,'receipt-coverage-verified');assert.equal(calls,1);
 await assert.rejects(checkStormWatchReceipt({fetcher:async()=>new Response(null,{status:503}),origin,now}),/HTTP 503/);
 assert.equal(stormWatchReceiptCoverage({},now).status,'receipt-coverage-incomplete');
 const old=receipt();old.retrievedAt='2026-12-31T12:00:00Z';assert.equal(stormWatchReceiptCoverage(old,now).counts.snow,0);
});

test('a compact same-clock dispute is not successful coverage even without a previous-hour comparison',()=>{
 const r=receipt();
 r.hourly.comparison=null;r.hourly.snow[1].sameStampConflict=true;
 const d=stormWatchReceiptCoverage(r,now);
 assert.equal(d.status,'receipt-coverage-incomplete');assert.equal(d.counts.snow,5);
 assert.equal(d.areas[1].snow.state,'disputed');assert.equal(d.counts.compared,0);
});

test('a measured primary snow listing with unavailable alternate report cannot certify complete coverage',()=>{
 const r=receipt();r.hourly.snow[5].alternateSnowIncomplete=true;
 const d=stormWatchReceiptCoverage(r,now);
 assert.equal(d.status,'receipt-coverage-incomplete');assert.equal(d.areas[5].snow.state,'partial');assert.equal(d.counts.snow,5);assert.equal(d.counts.compared,5);
 r.hourly.snow[5].sameStampConflict=true;
 assert.equal(stormWatchReceiptCoverage(r,now).areas[5].snow.state,'disputed');
});

test('mountain instrument receipt diagnoses missing, partial and disputed observations separately',()=>{
 const r=receipt();
 r.hourly.mountainWeather={stations:[
  {station:'KWSIX',state:'unavailable',checkedAt:stamp},
  {station:'SCTAM',state:'partial',checkedAt:stamp,observedAt:issue,windMph:20},
  {station:'SLIDE',state:'reported',checkedAt:stamp,observedAt:issue,windMph:15}
 ]};
 r.hourly.mountainWeatherComparison=[{station:'SLIDE',state:'disputed'}];
 const d=stormWatchReceiptCoverage(r,now);
 assert.deepEqual(d.mountainWeather.map(x=>[x.station,x.state]),[['KWSIX','unavailable'],['SCTAM','partial'],['SIBSV','missing'],['SLIDE','disputed']]);
 assert.equal(d.counts.snow,6); // an instrument is not a stake
});

test('independent receipt reports all grids while warning checks remain incomplete and legacy partial checks are unknown',()=>{
 const r=receipt();
 r.forecastSweep.targets=r.forecastSweep.targets.map((x,i)=>({...x,gridState:'ok',warningState:i<12?'disputed':'ok',pointState:'ok',pointIssuedAt:issue,state:i<12?'partial':'ok'}));
 let d=stormWatchReceiptCoverage(r,now);
 assert.equal(d.status,'receipt-coverage-incomplete');
 assert.deepEqual(d.forecastCoverage,{grids:18,warnings:6,pointForecasts:18});
 delete r.forecastSweep.targets[0].gridState;delete r.forecastSweep.targets[0].warningState;delete r.forecastSweep.targets[0].pointState;
 d=stormWatchReceiptCoverage(r,now);
 assert.deepEqual(d.forecastCoverage,{grids:17,warnings:6,pointForecasts:17});
 assert.equal(d.forecasts[0].gridState,'not-recorded');
 r.forecastSweep.targets[13].warningState='disputed';
 d=stormWatchReceiptCoverage(r,now);assert.equal(d.counts.forecasts,5);assert.equal(d.forecastCoverage.warnings,5);
});
