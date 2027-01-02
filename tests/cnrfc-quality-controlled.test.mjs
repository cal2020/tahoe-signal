import test from 'node:test';import assert from 'node:assert/strict';
import {CNRFC_QC_URL,parseCnrfcQC,captureCnrfcQC,qualifiedNativeQPF,captureQCForecast,reconcileQCReports,pairQCForecasts,readCnrfcQC} from '../worker/cnrfc-quality-controlled.js';
import {captureCnrfcHourlyGauge,captureCnrfcGaugeArchive,cnrfcGaugeStations} from '../worker/cnrfc-hourly-gauge.js';
import {independentSixHourPublication,compareSixHourReceipts} from '../scripts/audit-cnrfc-six-hour-source.mjs';
import {database} from './database.mjs';import {page} from './page-harness.mjs';
const h=3600000,now=Date.parse('2027-01-02T17:14Z'),issue=Date.parse('2027-01-02T16:05Z'),end=Date.parse('2027-01-02T12:00Z');
const sample=`<html><pre>SXUS56 KRSA 021605
HYDRSA
QUALITY CONTROLLED PRECIPITATION SUMMARY
NATIONAL WEATHER SERVICE / CALIFORNIA-NEVADA RFC / SACRAMENTO CA
805 AM PST SAT JAN 02 2027
QC PRECIPITATION ACCUMULATION ENDING 01/02/2027 AT 1200 UTC
TIMES ARE IN UTC
PRECIP IN INCHES
0.00 = NO MEASURABLE AMOUNT
E = AMOUNT ESTIMATED
+ = MISSING (NO DATA AVAILABLE)
.BR RSA 0101 Z DH18/PPQ/DRH+6/PPQ/DRH+12/PPQ/DRH+18/PPQ/PPD
RNO   : RENO AIRPORT              Z( 4400): 0.29 / 0.07 / 0.00 / 0.00 / 0.36
SAC   : SACRAMENTO EXECUTIVE AIRP Z(   21): 0.07 / 0.02 / 0.00 / 0.00 / 0.09
SUU   : TRAVIS AFB                Z(   59): 0.03E/ 0.00 / 0.00E/ 0.00 / 0.03
VCB   : VACAVILLE(ASOS)           Z(  108): 0.00 / 0.00 / 0.00 / 0.00 / 0.00
</pre></html>`;
const p=()=>parseCnrfcQC(sample,now),qpf=(station,t,vals,over={})=>{const a=cnrfcGaugeStations[station];return [{geometry:{type:'Point',coordinates:[a[3],a[2]]},properties:{gridId:'REV',gridX:42,gridY:106,forecastGridData:'https://api.weather.gov/gridpoints/REV/42,106'}},{properties:{gridId:'REV',gridX:42,gridY:106,updateTime:new Date(t-h).toISOString(),elevation:{value:a[4],unitCode:'wmoUnit:ft'},quantitativePrecipitation:{uom:'wmoUnit:mm',values:vals},...over}}]};
const v=(s,amount,d='PT6H')=>({validTime:new Date(s).toISOString()+'/'+d,value:amount});
const prediction=(station='KRNO',valid_end=end,over={})=>{const a=cnrfcGaugeStations[station];return {station,point:a[1],lat:a[2],lon:a[3],elevationFt:a[4],gridId:'REV/42,106',source:'https://api.weather.gov/gridpoints/REV/42,106',issued:valid_end-10*h,captured:valid_end-8*h,start:valid_end-6*h,end:valid_end,lead:0,state:'frozen',amountIn:.12,...over}};
test('distinct production and independent HYDRSA parsers agree on all 16 listing cells without asserting full coverage',()=>{
 const source=independentSixHourPublication(sample,now),result=p(),agreement=compareSixHourReceipts(result,source);
 assert.equal(result.state,'quality-controlled-listing');assert.equal(result.issued,issue);assert.equal(result.rows.length,4);assert.equal(agreement.status,'quality-source-representation-agreement');assert.equal(agreement.matched.length,16);assert.equal(agreement.sourceCoverageComplete,false);assert.equal(agreement.sourceNonEstimated,14);assert.equal(result.omissions.length,3);assert.equal(result.rows[0].daily.end-result.rows[0].daily.start,24*h);
 for(const changed of [sample.replace('021605','021606'),sample.replace('0101 Z','0102 Z'),sample.replace('PPQ','PPH'),sample.replace('TIMES ARE IN UTC','TIMES IN PST'),sample.replace('SAT JAN','SUN JAN'),sample+sample])assert.equal(parseCnrfcQC(changed,now).state,'source-unqualified');
});
test('native QPF requires exact airport point, grid identity, current issue, elevation and nonoverlapping six-hour windows',()=>{
 const t=end-9*h,vals=[v(end-6*h,2.54),v(end,0),v(end+6*h,10,'PT12H'),v(end+18*h,0,'PT1H')],a=qpf('KRNO',t,vals);
 const r=qualifiedNativeQPF('KRNO',...a,t);assert.deepEqual(r.windows.map(x=>[x.start,x.amountIn]),[[end-6*h,.1],[end,0]]);
 const b=qpf('KRNO',t,[v(end-6*h,2.54),v(end-6*h,5.08),v(end,0)]);assert.equal(qualifiedNativeQPF('KRNO',...b,t).windows.length,1);assert.equal(qualifiedNativeQPF('KRNO',...b,t).disputed.length,2);
 const c=qpf('KRNO',t,[v(end-6*h,2.54),v(end-6*h,4,'PT12H')]);assert.equal(qualifiedNativeQPF('KRNO',...c,t).windows.length,0);
 for(const modify of [x=>x[0].geometry.coordinates=[-120],x=>x[0].geometry.coordinates[0]=0,x=>x[1].properties.gridY=100,x=>x[1].properties.updateTime=new Date(t+h).toISOString(),x=>x[1].properties.elevation.value+=301,x=>x[1].properties.quantitativePrecipitation.uom='wmoUnit:percent',x=>x[1].properties.quantitativePrecipitation.values.push({validTime:'invalid',value:1})]){const z=structuredClone(a);modify(z);assert.equal(qualifiedNativeQPF('KRNO',...z,t),null)}
 assert.equal(qualifiedNativeQPF('KTRK',...qpf('KTRK',t,vals),t),null);
});
test('exact matching pre-valid six-hour pairs exclude estimated zero, dispute, wrong window, future capture and wrong point without scoring',()=>{
 const result=pairQCForecasts([p()],[prediction(),prediction('KSAC'),prediction('KSUU',end-6*h),prediction('KRNO',end,{state:'disputed'}),prediction('KRNO',end,{captured:end}),prediction('KRNO',end,{lat:39}),prediction('KRNO',end,{start:end-3*h}),prediction('KRNO',end,{point:'wrong'}),prediction('KRNO',end,{source:'https://example.com'})]);
 assert.equal(result.matchedForecasts,2);assert.equal(result.distinctMatchedWindows,2);assert.equal(result.nonEstimatedWindows,14);assert.ok(result.records.every(x=>x.scoreEligible===false));
 const changed=structuredClone(p());changed.checked+=60000;changed.rows.find(x=>x.station==='KRNO').intervals[3].amountIn=.01;changed.rows.find(x=>x.station==='KRNO').intervals[3].state='reported';assert.equal(reconcileQCReports([p(),changed]).get('KRNO|'+end).state,'disputed');assert.equal(pairQCForecasts([p(),changed],[prediction()]).matchedForecasts,0);
});
test('scheduled capture freezes before the exact accumulation window, later QC report matches and shared publisher pause prevents all related reads',async()=>{
 const DB=database(),t=Date.parse('2027-01-01T08:11Z'),start=Date.parse('2027-01-01T12:00Z'),readings=qpf('KRNO',t,[v(start,7.366)]);let calls=0;
 const reader=async url=>{calls++;if(url.includes('/points/'))return readings[0];assert.equal(url,readings[0].properties.forecastGridData);return readings[1]};
 const f=await captureQCForecast(DB,reader,t,t);assert.equal(f.station,'KRNO');assert.equal(f.state,'frozen');assert.equal(calls,2);assert.equal((await captureQCForecast(DB,reader,t+1000,t)).state,'not-due');assert.equal(calls,2);
 const capture=await captureCnrfcQC(DB,now,now,async url=>{assert.equal(url,CNRFC_QC_URL);return new Response(sample,{headers:{'Content-Type':'text/html'}})});assert.equal(capture.listedStations,4);const out=await readCnrfcQC(DB,now);assert.equal(out.matchedForecasts,1);assert.equal(out.records[0].actual,.29);assert.equal(out.records[0].qpf,.29);assert.equal(out.records[0].scoreEligible,false);assert.equal(out.disputedForecasts,0);
 const db=database();const paused=await captureCnrfcQC(db,now,now,async()=>new Response(null,{status:429,headers:{'Retry-After':'86400'}}));assert.equal(paused.retryAt,now+24*h);
 const fail=()=>{throw Error('publisher request during pause')};assert.equal((await captureCnrfcHourlyGauge(db,now+3*60000,now+3*60000,fail)).state,'publisher-pause-active');assert.equal((await captureCnrfcGaugeArchive(db,now+5*60000,now+5*60000,fail)).state,'not-due');assert.equal((await captureCnrfcQC(db,now+12*h,now+12*h,fail)).state,'publisher-pause-active');
});
test('a contradictory same-issue repeat quarantines already frozen values; a later issue must not replace the original bucket',async()=>{
 const DB=database(),t=Date.parse('2027-01-01T08:11Z'),s=Date.parse('2027-01-01T18:00Z'),a=qpf('KRNO',t,[v(s,2.54)]),reader=()=>async url=>url.includes('/points/')?a[0]:a[1];
 await captureQCForecast(DB,reader(),t,t);a[1].properties.quantitativePrecipitation.values=[v(s,5.08)];await captureQCForecast(DB,reader(),t+4*h,t+4*h);
 const out=await readCnrfcQC(DB,t+4*h);assert.equal(out.disputedForecasts,1);assert.equal(out.frozenForecasts,0);
});
test('six-hour UI discloses omissions, estimated values, prospective evidence and lack of aggregate scoring',()=>{
 const pg=page(),html=pg.run('stormQualityControlledGaugeHTML('+JSON.stringify({latestReport:p(),expectedStations:7})+')');assert.match(html,/4 \/ 7 airport listings/);assert.match(html,/14 nonestimated \/ 2 estimated/);assert.match(html,/KEDU, KTRK, KTVL/);assert.match(html,/Independent live verification/);
});
test('independent live QC comparison is version guarded, refuses paused sources and never equates partial listing with full physical coverage',async()=>{
 const {checkCnrfcSixHour}=await import('../scripts/audit-cnrfc-six-hour-source.mjs');let external=0,versions=0;
 const response=x=>Response.json(x);const app={latestReport:p(),records:[],state:'quality-controlled-receipts',frozenForecasts:2,distinctMatchedWindows:0};
 const read=async url=>{if(url.endsWith('/api/version')){versions++;return response({build:'same'})}if(url.endsWith('/api/storm-accuracy'))return response({qualityControlledSixHour:app});external++;assert.equal(url,CNRFC_QC_URL);return new Response(sample,{headers:{'Content-Type':'text/html'}})};
 const r=await checkCnrfcSixHour({fetcher:read,clock:()=>now});assert.equal(r.status,'quality-source-representation-agreement');assert.equal(r.sourceCoverageComplete,false);assert.equal(external,1);assert.equal(versions,2);assert.equal(r.noScores,true);
 let version=0;const changed=await checkCnrfcSixHour({fetcher:url=>url.endsWith('/api/version')?response({build:String(++version)}):read(url),clock:()=>now});assert.equal(changed.status,'quality-source-agreement-incomplete');
 const paused=await checkCnrfcSixHour({fetcher:async url=>url.endsWith('/api/storm-accuracy')?response({qualityControlledSixHour:app,provisionalHourlyGauge:{latest:{retryAt:now+h}}}):read(url),clock:()=>now});assert.equal(paused.reason,'publisher-pause-active');assert.equal(external,2);
});

test('same issue raw changes below display precision and withdrawn future windows quarantine frozen receipts',async()=>{
 const t=Date.parse('2027-01-01T08:11Z'),s=Date.parse('2027-01-01T18:00Z');
 for(const changed of [[v(s,2.541)],[v(s,null)],[v(s,2.54,'PT12H')],[v(s+6*h,2.54)]]){
  const db=database(),a=qpf('KRNO',t,[v(s,2.54)]),reader=async u=>u.includes('/points/')?a[0]:a[1];
  await captureQCForecast(db,reader,t,t);
  let before=await readCnrfcQC(db,t);assert.equal(before.forecastEvidenceTotal,1);assert.equal(before.forecastEvidence[0].rawAmount,2.54);assert.equal(before.forecastEvidence[0].rawUnit,'wmoUnit:mm');assert.equal(before.forecastEvidence[0].rawEvidenceAvailable,true);assert.equal(before.forecastEvidence[0].scoreEligible,false);
  a[1].properties.quantitativePrecipitation.values=changed;
  await captureQCForecast(db,reader,t+4*h,t+4*h);
  const after=await readCnrfcQC(db,t+4*h);assert.equal(after.disputedForecasts,1);assert.equal(after.forecastEvidence.find(x=>x.start===s).state,'disputed');assert.equal(after.forecastEvidence.find(x=>x.start===s).rawAmount,2.54);
 }
});
test('ordinary roll-off of an elapsed window does not create a false same-issue dispute',async()=>{
 const t=Date.parse('2027-01-01T08:11Z'),s=Date.parse('2027-01-01T12:00Z'),db=database(),a=qpf('KRNO',t,[v(s,2.54)]),reader=async u=>u.includes('/points/')?a[0]:a[1];
 await captureQCForecast(db,reader,t,t);a[1].properties.quantitativePrecipitation.values=[v(s+6*h,0)];
 await captureQCForecast(db,reader,t+4*h,t+4*h);
 const after=await readCnrfcQC(db,t+4*h);assert.equal(after.disputedForecasts,0);assert.equal(after.forecastEvidence.find(x=>x.start===s).state,'frozen');
});
test('independent native-QPF audit verifies exact retained raw amount and rejects same-rounded source revision, new issue or wrong geometry',async()=>{
 const {compareNativeForecasts,checkNativeForecast}=await import('../scripts/audit-cnrfc-native-forecast.mjs');
 const t=Date.parse('2027-01-01T08:11Z'),s=Date.parse('2027-01-01T18:00Z'),db=database(),a=qpf('KRNO',t,[v(s,2.54)]),reader=async u=>u.includes('/points/')?a[0]:a[1];
 await captureQCForecast(db,reader,t,t);const app=await readCnrfcQC(db,t),records=app.forecastEvidence;
 assert.equal(compareNativeForecasts('KRNO',records,...a,t).status,'native-forecast-representation-agreement');
 const altered=structuredClone(a);altered[1].properties.quantitativePrecipitation.values=[v(s,2.541)];assert.equal(compareNativeForecasts('KRNO',records,...altered,t).checks[0].state,'raw-amount-mismatch');
 altered[1].properties.updateTime=new Date(t).toISOString();assert.equal(compareNativeForecasts('KRNO',records,...altered,t).checks[0].state,'different-source-issue');
 altered[0].geometry.coordinates[0]=0;assert.equal(compareNativeForecasts('KRNO',records,...altered,t).reason,'point-grid-metadata');
 let requests=0;const fetcher=async u=>{if(u.endsWith('/api/version'))return Response.json({build:'exact'});if(u.endsWith('/api/storm-accuracy'))return Response.json({qualityControlledSixHour:app});requests++;return Response.json(await reader(u))};
 const result=await checkNativeForecast({fetcher,clock:()=>t});assert.equal(result.status,'native-forecast-representation-agreement');assert.equal(result.matched,1);assert.equal(requests,2);
 const paused=await checkNativeForecast({fetcher:async u=>u.endsWith('/api/storm-accuracy')?Response.json({qualityControlledSixHour:{...app,forecastChecks:[{retryAt:t+h}]}}):fetcher(u),clock:()=>t});assert.equal(paused.reason,'publisher-pause-active');assert.equal(requests,2);
});
test('scheduled independent native audit retains replayable exact public receipts and pauses after refusal',async()=>{
 const {checkNativeForecast,compareNativeForecasts,validNativePause}=await import('../scripts/audit-cnrfc-native-forecast.mjs');
 const t=Date.parse('2027-01-01T08:11Z'),s=Date.parse('2027-01-01T18:00Z'),db=database(),a=qpf('KRNO',t,[v(s,2.54)]),reader=async u=>u.includes('/points/')?a[0]:a[1];
 await captureQCForecast(db,reader,t,t);const app=await readCnrfcQC(db,t);let calls=0,evidence;
 const fetcher=async u=>{if(u.endsWith('/api/version'))return Response.json({build:'exact'});if(u.endsWith('/api/storm-accuracy'))return Response.json({qualityControlledSixHour:app});calls++;return Response.json(await reader(u))};
 const r=await checkNativeForecast({fetcher,clock:()=>t,evidenceSink:x=>{evidence=x}});assert.equal(r.status,'native-forecast-representation-agreement');assert.equal(r.sourceReads,2);assert.equal(evidence.evidenceKind,'live-public-source-read');
 const saved=JSON.parse(JSON.stringify(evidence)).receipt;assert.equal(compareNativeForecasts(saved.station,saved.appReceipts,saved.point,saved.grid,saved.comparedAt).matched,1);assert.deepEqual(Object.keys(saved.grid.properties).sort(),['elevation','gridId','gridX','gridY','quantitativePrecipitation','updateTime']);
 const future=structuredClone(saved.appReceipts);future[0].captured=t+60000;assert.equal(compareNativeForecasts(saved.station,future,saved.point,saved.grid,t).checks[0].state,'receipt-unqualified');
 const denied=await checkNativeForecast({fetcher:async u=>u.startsWith('https://api.weather.gov/')?new Response(null,{status:429,headers:{'Retry-After':'7200'}}):fetcher(u),clock:()=>t});assert.equal(denied.sourceReads,1);assert.equal(denied.accessBlocked.retryAt,t+2*h);assert.ok(validNativePause(denied.accessBlocked));
 for(const args of [{independentPause:denied.accessBlocked},{pauseUnverified:true}]){
  const skipped=await checkNativeForecast({fetcher,clock:()=>t,evidenceSink:x=>{evidence=x},...args});assert.equal(skipped.sourceReads,0);assert.equal(evidence.evidenceKind,'app-only-no-source-request');assert.equal(evidence.receipt,null);
 }
 assert.equal(calls,2);
});
test('scheduled independent audit cannot substitute a previous station when the latest capture fails or is expired',async()=>{
 const {checkNativeForecast}=await import('../scripts/audit-cnrfc-native-forecast.mjs');
 const t=Date.parse('2027-01-01T08:11Z'),s=Date.parse('2027-01-01T18:00Z'),db=database(),a=qpf('KRNO',t,[v(s,2.54)]),reader=async u=>u.includes('/points/')?a[0]:a[1];
 await captureQCForecast(db,reader,t,t);const app=await readCnrfcQC(db,t);let source=0;
 const read=(d)=>async u=>{if(u.endsWith('/api/version'))return Response.json({build:'exact'});if(u.endsWith('/api/storm-accuracy'))return Response.json({qualityControlledSixHour:d});source++;throw Error('must not substitute previous station')};
 const failed={...app,forecastChecks:[...app.forecastChecks,{station:'KSAC',state:'source-unavailable',checked:t+h,issued:null}]};
 const r=await checkNativeForecast({fetcher:read(failed),clock:()=>t+h});assert.equal(r.reason,'latest-station-capture-unqualified');assert.equal(r.latestStationCheck.station,'KSAC');assert.equal(r.sourceReads,0);
 const stale=await checkNativeForecast({fetcher:read(app),clock:()=>t+2*h});assert.equal(stale.reason,'latest-station-check-expired');assert.equal(stale.latestStationCheck.station,'KRNO');assert.equal(source,0);
});

test('old native QPF receives one exact alternate representation; newer issue selected without changing original bucket',async()=>{
 const t=Date.parse('2027-01-01T08:11Z'),db=database(),s=Date.parse('2027-01-02T12:00Z'),sameBucket=s+6*h;
 const first=qpf('KRNO',t,[v(s,2.54),v(sameBucket,2.54)]),initialCalls=[];
 await captureQCForecast(db,async(u,f)=>{initialCalls.push(f||'point');return u.includes('/points/')?first[0]:first[1]},t,t);
 assert.deepEqual(initialCalls,['point','geojson']);
 const later=t+4*h,old=structuredClone(first[1]),newer=qpf('KRNO',later,[v(s,5.08),v(sameBucket,5.08)])[1],calls=[];
 const r=await captureQCForecast(db,async(u,f)=>{calls.push([u,f||null]);return u.includes('/points/')?first[0]:f==='jsonld'?newer:old},later,later);
 assert.equal(calls.length,3);assert.equal(calls[1][0],calls[2][0]);assert.equal(calls[2][1],'jsonld');assert.equal(r.representationCheck.state,'newer-exact-issue');assert.equal(r.representationCheck.selected,'jsonld');assert.equal(r.issued,later-h);
 const out=await readCnrfcQC(db,later);assert.equal(out.frozenForecasts,3);assert.equal(out.forecastEvidence.length,1);assert.equal(out.forecastEvidence[0].start,s);assert.equal(out.forecastEvidence[0].amountIn,.2);assert.equal(out.forecastEvidence[0].lead,12);assert.equal(out.forecastEvidence[0].sourceRepresentation,'jsonld');assert.equal(out.forecastEvidence[0].scoreEligible,false);
 assert.equal((await captureQCForecast(db,()=>{throw Error('duplicate read')},later+1000,later)).state,'not-due');
});
test('native exact alternate cannot substitute wrong cell, elevation, old issue, null, or unavailable transport',async()=>{
 const t=Date.parse('2027-01-01T08:11Z'),s=Date.parse('2027-01-01T18:00Z');
 for(const mode of ['wrong-cell','wrong-elevation','older','same','unqualified','transport']){
  const db=database(),a=qpf('KRNO',t,[v(s,2.54)],{updateTime:new Date(t-5*h).toISOString()}),b=qpf('KRNO',t,[v(s,5.08)])[1];
  if(mode==='wrong-cell')b.properties.gridX++;
  if(mode==='wrong-elevation')b.properties.elevation.value++;
  if(mode==='older')b.properties.updateTime=new Date(t-6*h).toISOString();
  if(mode==='same')Object.assign(b.properties,a[1].properties);
  if(mode==='unqualified')b.properties.quantitativePrecipitation=null;
  let calls=0;
  const r=await captureQCForecast(db,async(u,f)=>{calls++;if(u.includes('/points/'))return a[0];if(f==='jsonld'){if(mode==='transport')throw Error('Timeout');return b}return a[1]},t,t);
  assert.equal(calls,3,mode);assert.equal(r.representationCheck.state,'unresolved',mode);assert.equal(r.issued,t-5*h,mode);assert.equal(r.representationCheck.selected,'geojson',mode);
  const e=(await readCnrfcQC(db,t)).forecastEvidence[0];assert.equal(e.amountIn,.1,mode);assert.equal(e.sourceRepresentation,'geojson',mode);
 }
});
test('native alternate same-issue disagreement withholds exact future windows, including raw precision',async()=>{
 const t=Date.parse('2027-01-01T08:11Z'),s=Date.parse('2027-01-01T18:00Z'),db=database(),a=qpf('KRNO',t,[v(s,2.54),v(s+6*h,5.08)],{updateTime:new Date(t-5*h).toISOString()}),b=structuredClone(a[1]);
 b.properties.quantitativePrecipitation.values=[v(s,2.541),v(s+6*h,5.08)];
 const r=await captureQCForecast(db,async(u,f)=>u.includes('/points/')?a[0]:f==='jsonld'?b:a[1],t,t);
 assert.equal(r.state,'grid-disputed');assert.equal(r.representationCheck.state,'same-issue-disputed');assert.equal(r.disputedWindows,1);const e=(await readCnrfcQC(db,t)).forecastEvidence;assert.equal(e.length,1);assert.equal(e[0].start,s+6*h);
});
test('native alternate access refusal pauses future reads; no new prediction is frozen',async()=>{
 const t=Date.parse('2027-01-01T08:11Z'),s=Date.parse('2027-01-01T18:00Z');
 for(const status of [401,403,429,451]){
  const db=database(),a=qpf('KRNO',t,[v(s,2.54)],{updateTime:new Date(t-5*h).toISOString()});let calls=0;
  const r=await captureQCForecast(db,async(u,f)=>{calls++;if(u.includes('/points/'))return a[0];if(f==='jsonld')throw Error('Source returned '+status);return a[1]},t,t);
  assert.equal(calls,3,status);assert.equal(r.state,'source-unavailable',status);assert.equal(r.representationCheck.state,'access-refused',status);assert.equal((await readCnrfcQC(db,t)).frozenForecasts,0,status);
  assert.ok(r.retryAt>t,status);assert.equal((await captureQCForecast(db,()=>{throw Error('read after refusal')},t+60000,t)).state,'publisher-pause-active',status);
 }
});
test('native check UI discloses checked time, selected issue and unresolved alternate without implying score',()=>{
 const pg=page(),html=pg.run('stormQualityControlledGaugeHTML('+JSON.stringify({forecastChecks:[{station:'KVCB',state:'frozen',checked:now,issued:issue,representationCheck:{state:'newer-exact-issue',initialIssue:issue-h,secondIssue:issue}},{station:'KSUU',state:'frozen',checked:now-h,issued:issue-h,representationCheck:{state:'unresolved',initialIssue:issue-h,secondIssue:null}}]})+')');
 assert.match(html,/Native forecast source checks/);assert.match(html,/KVCB/);assert.match(html,/newer exact-cell issue selected/);assert.match(html,/KSUU/);assert.match(html,/newer issue not established/);assert.match(html,/Independent live verification is still required/);
});

test('independent native audit can revalidate only an older exact direct issue via one verified alternate',async()=>{
 const {checkNativeForecast}=await import('../scripts/audit-cnrfc-native-forecast.mjs');
 const t=Date.parse('2027-01-01T08:11Z'),s=Date.parse('2027-01-01T18:00Z'),db=database(),a=qpf('KRNO',t,[v(s,2.54)]);
 await captureQCForecast(db,async u=>u.includes('/points/')?a[0]:a[1],t,t);const app=await readCnrfcQC(db,t),old=structuredClone(a[1]);old.properties.updateTime=new Date(t-5*h).toISOString();
 for(const mode of ['recover','newer','wrong-cell','denied']){
  const calls=[];const newer=structuredClone(a[1]);if(mode==='newer')newer.properties.updateTime=new Date(t).toISOString();if(mode==='wrong-cell')newer.properties.gridX++;
  const r=await checkNativeForecast({clock:()=>t,fetcher:async(u,o)=>{
   if(u.endsWith('/api/version'))return Response.json({build:'exact'});if(u.endsWith('/api/storm-accuracy'))return Response.json({qualityControlledSixHour:app});calls.push([u,o.headers.Accept]);
   if(u.includes('/points/'))return Response.json(a[0]);if(o.headers.Accept==='application/ld+json')return mode==='denied'?new Response(null,{status:429,headers:{'Retry-After':'7200'}}):Response.json({'@context':{},...newer.properties},{headers:{'Content-Type':'application/ld+json'}});return Response.json(mode==='newer'?newer:old);
  }});
  assert.equal(calls.length,mode==='newer'?2:3,mode);
  assert.equal(r.status,mode==='recover'?'native-forecast-representation-agreement':'native-forecast-agreement-incomplete',mode);
  if(mode==='recover')assert.equal(r.representationReads[1].state,'newer-exact-issue-selected');
  if(mode==='denied')assert.equal(r.accessBlocked.retryAt,t+2*h);
 }
});
test('native alternate refusal honors the provider Retry-After beyond its default cooldown',async()=>{
 const t=Date.parse('2027-01-01T08:11Z'),s=Date.parse('2027-01-01T18:00Z'),db=database(),a=qpf('KRNO',t,[v(s,2.54)],{updateTime:new Date(t-5*h).toISOString()});
 const r=await captureQCForecast(db,async(u,f)=>{if(u.includes('/points/'))return a[0];if(f==='jsonld')throw Object.assign(Error('Source returned 429'),{retryAfter:'7200'});return a[1]},t,t);
 assert.equal(r.retryAt,t+2*h);assert.equal((await captureQCForecast(db,()=>{throw Error('read after refusal')},t+h,t+h)).state,'publisher-pause-active');
});
