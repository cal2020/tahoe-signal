import test from 'node:test';
import assert from 'node:assert/strict';
import {checkStormWatchReceipt,stormWatchReceiptCoverage} from '../scripts/storm-watch-coverage.mjs';

const now=Date.parse('2026-12-31T13:30:00Z');
const stamp='2026-12-31T13:08:00Z',recent='2026-12-31T13:29:00Z',issue='2026-12-31T12:58:00Z';
const ids=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
function receipt(){
 const rows=ids.map(id=>({id,state:'reported',issuedAt:issue,observedAt:stamp}));
 return {retrievedAt:recent,lastRun:{finished:recent,status:'ok',gaps:[],resortGaps:[],comparisonComplete:true},
  hourly:{slot:'2026-12-31T13:00:00Z',checkedAt:stamp,snow:rows.map(r=>({...r,measurementArchive:'matched',stations:[{name:'Fixture station',last24:'0'}],writtenCheck:{status:'empty',checkedAt:stamp}})),lifts:rows.map(r=>({...r,lifts:{open:0,total:10},trails:{open:0,total:100}})),
   cameras:ids.map(id=>({id,listed:true,checkedAt:stamp,...(['kirkwood','northstar'].includes(id)?{imageReceived:true}:{})})),
   narratives:['palisades-weather','palisades-operations','lsr-rev','lsr-sto'].map(id=>({id,state:'reported',issuedAt:issue,checkedAt:stamp})),
   roadSigns:['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'].map(route=>({route,source:'https://www.nvroads.com/messagesigns',checkedAt:stamp,unavailable:false,rows:[],...(route==='SR-88'?{queries:['SR-88','NV-88','88'].map(query=>({query,listed:0}))}:{})})),
   roadSignComparison:['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'].map(route=>({route,state:'compared',previousCheckedAt:'2026-12-31T12:08:00Z',changes:[]})),
   snowForegroundArchive:'available',snowMeasurementArchive:'available',operationForegroundArchive:'available',
   roadHistory:{state:'compared',previousCheckedAt:'2026-12-31T12:08:00Z',checkedAt:stamp,from:'2026-12-31T12:07:00Z',through:'2026-12-31T13:07:00Z',checkCount:13,changes:0,truncated:false,events:[],outboundChp:['return:80','return:50'].map(road=>({road,state:'compared',checkedAt:'2026-12-31T13:07:00Z',listingComplete:true,truncated:false,compared:12})),rows:['80','50','88','89','267','28','nv:I-80','nv:US-50','nv:SR-431','nv:SR-207','nv:SR-28','nv:I-580','nv:SR-88','return:80','return:50'].map(road=>({road,state:'compared',changes:0}))},
   comparison:{previousSlot:'2026-12-31T12:00:00Z',previousCheckedAt:'2026-12-31T12:08:00Z',state:'compared',sharedSnow:{state:'compared'},rows:ids.map(id=>({id,snowComplete:true,liftComplete:true,terrainComplete:true}))}},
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

test('receipt cannot certify all requested checks without cameras, written reports and both persistent ledgers',()=>{
 const good=receipt(),d=stormWatchReceiptCoverage(good,now);
 assert.deepEqual(d.cameraCoverage,{listings:6,stakeImages:2,validatedFrames:0});
 assert.deepEqual(d.writtenCoverage,{resortChecks:3,narrativeChecks:4});
 assert.deepEqual(d.archives,{snow:'available',measurements:'available',operations:'available',sharedSnow:'compared'});
 const old=receipt();delete old.hourly.cameras;delete old.hourly.snowForegroundArchive;
 const missing=stormWatchReceiptCoverage(old,now);
 assert.equal(missing.status,'receipt-coverage-incomplete');assert.equal(missing.cameraCoverage.listings,0);
 assert.equal(missing.archives.snow,'unverified');
 const missingMeasurements=receipt();delete missingMeasurements.hourly.snow[0].stations;assert.equal(stormWatchReceiptCoverage(missingMeasurements,now).status,'receipt-coverage-incomplete');
 const changed=receipt();changed.hourly.cameras[0].imageReceived=false;changed.hourly.cameras[1].listed=false;
 changed.hourly.snow[1].writtenCheck.status='section-unverified';changed.hourly.narratives[0].state='unavailable';
 changed.hourly.narratives[3].state='no-scoped-observations';changed.hourly.comparison.sharedSnow.state='disputed';
 const result=stormWatchReceiptCoverage(changed,now);
 assert.equal(result.status,'receipt-coverage-incomplete');assert.deepEqual(result.cameraCoverage,{listings:5,stakeImages:1,validatedFrames:0});
 assert.deepEqual(result.writtenCoverage,{resortChecks:2,narrativeChecks:3});assert.equal(result.archives.sharedSnow,'disputed');
 assert.equal(result.narrativeChecks[3].state,'no-scoped-observations');
 assert.equal(result.counts.snow,6); // camera failures do not invent snowfall.
 changed.hourly.cameras.push({...changed.hourly.cameras[2]});
 assert.equal(stormWatchReceiptCoverage(changed,now).cameraChecks[2].listing,'duplicate');
 changed.hourly.cameras[3].checkedAt='2026-12-31T13:20:00Z';
 assert.equal(stormWatchReceiptCoverage(changed,now).cameraChecks[3].listing,'time-unverified');
});

test('independent snowpack and observer coverage never changes resort snowfall coverage',()=>{
 const r=receipt();
 r.hourly.cocorahs=[{state:'CA',checkedAt:stamp,recent:2,latestObservation:issue},{state:'NV',checkedAt:stamp,recent:0}];
 r.hourly.cssl={checkedAt:stamp,measuredAt:issue,measurements:{last24:12}};
 r.hourly.snotel={retrievedAt:stamp,stations:[{id:'kirkwood',name:'Fixture',elevation:8000,measuredAt:issue,depth:70,sweMeasuredAt:issue,swe:12},
 {id:'heavenly',name:'Fixture',elevation:8000,depth:70,measuredAt:issue,depthConflict:[70,71],sweMeasuredAt:'2026-12-30T20:00:00Z',swe:12}]};
 const d=stormWatchReceiptCoverage(r,now);
 assert.deepEqual(d.corroboration.volunteer.map(x=>x.state),['reported','no-recent-observations']);
 assert.equal(d.corroboration.snowLab.state,'reported');
 assert.deepEqual(d.corroboration.stations.map(x=>[x.depth,x.swe]),[['reported','reported'],['disputed','stale'],...Array(4).fill(['missing','missing'])]);
 assert.equal(d.counts.snow,6);
 assert.doesNotMatch(JSON.stringify(d.corroboration),/Fixture/);
});

test('hourly signs must have independently dated lists and adjacent comparisons for all seven groups',()=>{
 const r=receipt();assert.deepEqual(stormWatchReceiptCoverage(r,now).signCoverage,{lists:7,compared:7});
 r.hourly.roadSigns[1].unavailable=true;r.hourly.roadSignComparison[3].previousCheckedAt=stamp;
 const d=stormWatchReceiptCoverage(r,now);assert.deepEqual(d.signCoverage,{lists:6,compared:5});assert.equal(d.status,'receipt-coverage-incomplete');
 delete r.hourly.roadSigns;assert.equal(stormWatchReceiptCoverage(r,now).signCoverage.lists,0);
});

test('a latest zero-change poll cannot certify the previous-hour roads; verify exact boundaries, coverage and events',()=>{
 const r=receipt();delete r.hourly.roadHistory;assert.equal(stormWatchReceiptCoverage(r,now).status,'receipt-coverage-incomplete');
 const gap=receipt();gap.hourly.roadHistory.rows.find(v=>v.road==='nv:SR-431').state='unverified';assert.equal(stormWatchReceiptCoverage(gap,now).hourlyRoads.compared,14);assert.equal(stormWatchReceiptCoverage(gap,now).status,'receipt-coverage-incomplete');
 const oldReceipt=receipt();oldReceipt.hourly.roadHistory.rows=oldReceipt.hourly.roadHistory.rows.filter(v=>v.road!=='nv:SR-88');assert.equal(stormWatchReceiptCoverage(oldReceipt,now).hourlyRoads.compared,14);assert.equal(stormWatchReceiptCoverage(oldReceipt,now).status,'receipt-coverage-incomplete');
 const wrong=receipt();wrong.hourly.roadHistory.from='2026-12-31T12:48:00Z';assert.equal(stormWatchReceiptCoverage(wrong,now).hourlyRoads.compared,0);
 const event=receipt();event.hourly.roadHistory.events.push({id:'one',road:'267',observedAt:'2026-12-31T12:50:00Z'});event.hourly.roadHistory.changes=1;event.hourly.roadHistory.rows.find(x=>x.road==='267').changes=1;assert.equal(stormWatchReceiptCoverage(event,now).hourlyRoads.changes,1);assert.equal(stormWatchReceiptCoverage(event,now).status,'receipt-coverage-verified');
 event.hourly.roadHistory.events.push({...event.hourly.roadHistory.events[0]});event.hourly.roadHistory.changes=2;assert.equal(stormWatchReceiptCoverage(event,now).status,'receipt-coverage-incomplete');
});

test('independent receipt counts only current canonical snow alerts, without certifying all-hazard coverage',()=>{
 const r=receipt(),a={verified:true,event:'Blizzard Warning',sent:issue,expires:'2026-12-31T14:00:00Z',end:'2027-01-02T12:00:00Z',onset:null,source:'https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.fixture.001.1'};
 r.forecastSweep.targets=r.forecastSweep.targets.map(x=>({...x,state:'partial',gridState:'ok',warningState:'disputed',pointState:'ok',pointIssuedAt:issue}));
 r.forecastSweep.targets[0].snowAlerts=[a];
 r.forecastSweep.targets[1].snowAlerts=[{...a,expires:issue}];
 r.forecastSweep.targets[2].snowAlerts=[{...a,source:'https://example.test'}];
 r.forecastSweep.targets[3].snowAlerts=[{...a,source:'https://forecast.weather.gov/product.php?site=REV&issuedby=REV&product=WSW&format=CI&version=1&glossary=0',zone:'NVZ002',office:'REV'}];
 const d=stormWatchReceiptCoverage(r,now);assert.equal(d.snowAlertTargets,2);assert.equal(d.forecastCoverage.warnings,0);assert.equal(d.status,'receipt-coverage-incomplete');
 assert.doesNotMatch(JSON.stringify(d),/fixture.001.1|example.test/);
});

test('legacy westbound road comparison cannot certify the two outbound valley CHP comparisons',()=>{
 const r=receipt();delete r.hourly.roadHistory.outboundChp;const d=stormWatchReceiptCoverage(r,now);assert.equal(d.status,'receipt-coverage-incomplete');assert.equal(d.hourlyRoads.outboundChp.every(x=>x.state==='unverified'),true);
});

test('independent checkpoint receipts do not turn incomplete combined road coverage into a verified comparison',()=>{
 const r=receipt();r.hourly.roadHistory.rows[0].state='unverified';r.hourly.roadHistory.checkpointComparison=['80','50','88','89','267','28'].map(road=>({road,state:'compared',checkedAt:'2026-12-31T13:06:59Z',matched:4,changes:0,conflicts:0,events:[],truncated:false}));
 const d=stormWatchReceiptCoverage(r,now);assert.equal(d.hourlyRoads.checkpointComparison.filter(v=>v.state==='compared').length,6);assert.equal(d.hourlyRoads.compared,14);assert.equal(d.status,'receipt-coverage-incomplete');
 r.hourly.roadHistory.checkpointComparison[0].conflicts=1;assert.equal(stormWatchReceiptCoverage(r,now).hourlyRoads.checkpointComparison[0].state,'unverified');
});

test('road gap diagnostics preserve known bounded reasons and never expose unrelated ticket metadata',()=>{
 const r=receipt();
 r.lastRun={...r.lastRun,status:'partial',comparisonComplete:false,gaps:['80','nv:I-80'],gapSources:{'80':['CHP incidents','CHP prior incidents awaiting reconciliation','private ticket text'],'nv:I-80':['Nevada 511 restrictions']},gapDiagnostics:{'80':{priorIncidentCount:2,reconciliation:{'awaiting-second-dispatch-check':1,'quickmap-unverified':1,'private ticket text':2},missingCenters:['TKCC','private center'],bulletinClockConflict:false}}};
 const d=stormWatchReceiptCoverage(r,now);
 assert.equal(d.status,'receipt-coverage-incomplete');
 assert.deepEqual(d.roads.gapSources,{'80':['CHP incidents','CHP prior incidents awaiting reconciliation'],'nv:I-80':['Nevada 511 restrictions']});
 assert.deepEqual(d.roads.gapDiagnostics['80'],{priorIncidentCount:2,reconciliation:{'awaiting-second-dispatch-check':1,'quickmap-unverified':1},missingCenters:['TKCC'],bulletinClockConflict:false});
 assert.doesNotMatch(JSON.stringify(d),/private ticket text|private center/);
});

test('independent receipt audit preserves bounded warning failure and retry evidence without leaking arbitrary strings',()=>{
 const r=receipt(),t=r.forecastSweep.targets[0];Object.assign(t,{state:'partial',gridState:'ok',pointState:'ok',pointIssuedAt:issue,warningState:'unavailable',warningCheck:{reasons:['point-listing-unverified','active-warning-access-refused','private text'],point:{state:'unavailable',attempts:[{state:'unavailable',transportFailure:'http-status',httpStatus:403,error:'private text'}]},zone:{state:'private text',attempts:[]}}});
 const d=stormWatchReceiptCoverage(r,now),f=d.forecasts.find(x=>x.id===t.id&&x.band===t.band);
 assert.equal(d.status,'receipt-coverage-incomplete');assert.equal(f.warningState,'unavailable');
 assert.deepEqual(f.warningCheck,{reasons:['point-listing-unverified','active-warning-access-refused'],point:{state:'unavailable',attempts:[{state:'unavailable',transportFailure:'http-status',httpStatus:403}]},zone:null});
 assert.doesNotMatch(JSON.stringify(d),/private text/);
});

test('hourly source gap diagnostics remain bounded archived evidence and cannot certify a partial corridor',()=>{
 const r=receipt(),h=r.hourly.roadHistory;
 h.pollContinuity='verified';const row=h.rows.find(v=>v.road==='80');
 row.state='unverified';row.gapChecks=1;row.gaps=[{reason:'chp-incidents',checks:1,lastAt:h.through}];
 let d=stormWatchReceiptCoverage(r,now);
 assert.equal(d.status,'receipt-coverage-incomplete');assert.equal(d.hourlyRoads.pollContinuity,'verified');
 assert.deepEqual(d.hourlyRoads.rows.find(v=>v.road==='80').gaps,[{reason:'chp-incidents',checks:1,lastAt:new Date(h.through).toISOString()}]);
 row.state='compared';d=stormWatchReceiptCoverage(r,now);assert.equal(d.hourlyRoads.rows.find(v=>v.road==='80').state,'unverified');
 row.gaps[0].reason='private-field';d=stormWatchReceiptCoverage(r,now);assert.equal(d.hourlyRoads.rows.find(v=>v.road==='80').state,'unverified');assert.equal(d.hourlyRoads.rows.find(v=>v.road==='80').gaps,undefined);
});


test('scheduled CHP diagnostics preserve source clocks, actual center status and bounded failures without inferring road clearance',()=>{
 const r=receipt(),at='2026-12-31T13:28:00Z',old='2026-12-31T13:00:00Z';
 r.lastRun={...r.lastRun,status:'partial',comparisonComplete:false,gaps:['80'],chpCheck:{retrievedAt:at,
  dispatchCheck:{state:'stale',timeState:'stale',reason:'Stale Last-Modified header',lastModified:old,checkedAt:at},
  quickMapCheck:{state:'partial',timeState:'checked',responseDate:at,checkedAt:at,ageSeconds:0,listed:242,count:241,rejected:1},
  coverage:[
   {center:'TKCC',status:'unknown',reason:'CHP HTTP 500',mobileCheck:{checkedAt:at,transportFailure:'http-status',httpStatus:500,attempts:1,private:'private-ticket'}},
   {center:'SACC',status:'partial',sourceMode:'dispatch XML',reason:'Some dispatch rows could not be verified',mobileStatus:'unknown',mobileReason:'CHP request failed',mobileCheck:{checkedAt:at,transportFailure:'timeout',attempts:2}},
   {center:'GGCC',status:'ok',mobileCheck:{checkedAt:at,timeState:'checked',responseDate:at,ageSeconds:0,attempts:1}},
   {center:'STCC',status:'unknown',reason:'private-ticket'},{center:'unrelated',status:'ok',reason:'private-ticket'}
  ]}};
 const d=stormWatchReceiptCoverage(r,now),c=d.roads.chpCheck;
 assert.equal(d.roads.comparison,'unverified');assert.equal(c.state,'current-receipt');
 assert.equal(c.dispatch.receiptClock,'stale');assert.equal(c.dispatch.lastModified,new Date(old).toISOString());assert.equal(c.dispatch.reason,'response-clock');
 assert.equal(c.quickMap.receiptClock,'checked');assert.deepEqual(c.quickMap.inventory,{listed:242,parsed:241,rejected:1});
 assert.deepEqual(c.centers.map(x=>[x.center,x.status,x.sourceMode]),[['TKCC','unknown','mobile'],['SACC','partial','dispatch XML'],['GGCC','ok','mobile'],['STCC','unknown','unknown']]);
 assert.equal(c.centers[0].mobile.httpStatus,500);assert.equal(c.centers[1].mobile.transportFailure,'timeout');assert.equal(c.centers[1].mobileStatus,'unknown');
 assert.equal(c.centers[2].mobile.receiptClock,'checked');assert.equal(c.centers[3].mobile,null);
 assert.doesNotMatch(JSON.stringify(c),/private-ticket|unrelated/);
 r.lastRun.chpCheck.quickMapCheck.rejected=0;assert.equal(stormWatchReceiptCoverage(r,now).roads.chpCheck.quickMap.inventory,undefined);
 r.lastRun.chpCheck.retrievedAt=old;assert.equal(stormWatchReceiptCoverage(r,now).roads.chpCheck.state,'time-unverified');
});

test('scheduled CHP diagnostics distinguish missing or duplicate scoped centers and reject false or mismatched provider clocks',()=>{
 const r=receipt(),at='2026-12-31T13:28:00Z';
 assert.equal(stormWatchReceiptCoverage(r,now).roads.chpCheck.state,'not-recorded');
 r.lastRun.chpCheck={retrievedAt:at,dispatchCheck:{state:'complete',timeState:'checked',checkedAt:at,lastModified:'2026-12-31T13:01:00Z'},quickMapCheck:{state:'complete',timeState:'checked',checkedAt:'2026-12-31T13:10:00Z',responseDate:at},coverage:[{center:'TKCC',status:'ok',sourceMode:'dispatch XML'},{center:'TKCC',status:'ok'},{center:'SACC',status:'ok',sourceMode:'dispatch XML'}]};
 const c=stormWatchReceiptCoverage(r,now).roads.chpCheck;
 assert.deepEqual(c.centers.map(x=>x.status),['duplicate','ok','missing','missing']);
 assert.equal(c.centers[1].mobileStatus,'not-recorded');
 assert.equal(c.dispatch.receiptClock,'unverified');assert.equal(c.quickMap.receiptClock,'time-unverified');
});

test('scheduled CHP audit retains a bounded first-attempt failure and refuses mismatched retry clocks',()=>{
 const r=receipt(),at='2026-12-31T13:28:00Z',second='2026-12-31T13:28:07Z';
 r.lastRun.chpCheck={retrievedAt:at,coverage:[],dispatchCheck:{state:'complete',timeState:'checked',checkedAt:second,responseDate:second,attempts:2,firstAttempt:{checkedAt:at,state:'unavailable',transportFailure:'timeout',raw:'private'}}};
 let c=stormWatchReceiptCoverage(r,now).roads.chpCheck.dispatch;
 assert.equal(c.firstAttempt.transportFailure,'timeout');assert.equal(c.firstAttempt.checkedAt,new Date(at).toISOString());assert.equal(c.receiptClock,'checked');assert.doesNotMatch(JSON.stringify(c),/private/);
 r.lastRun.chpCheck.dispatchCheck.firstAttempt.checkedAt='2026-12-31T13:28:08Z';c=stormWatchReceiptCoverage(r,now).roads.chpCheck.dispatch;assert.equal(c.firstAttempt,undefined);
});
