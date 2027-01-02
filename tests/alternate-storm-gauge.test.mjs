import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {parseArchiveGauge,matchAlternateStormGauge,alternateGaugeURLs,loadAlternateStormGauge} from '../worker/alternate-storm-gauge.js';
import {captureStormForecastSkill,readStormForecastSkill,verifyDueStormForecastSkill} from '../worker/storm-accuracy.js';
import {page} from './page-harness.mjs';
// Controlled cases, not evidence of current airport precipitation.
const hour=3600000,minute=60000,now=Date.parse('2026-12-31T20:00:00Z'),end=now+2*hour,at=end-7*minute,due=end+10*minute;
const point={name:'Vacaville',lat:38.3566,lon:-121.9877,elevationFt:100,issuedAt:new Date(now-1000).toISOString(),gridIssuedAt:new Date(now-1000).toISOString(),hours:Array.from({length:72},(_,n)=>({start:now+n*hour,end:now+(n+1)*hour,precipChance:25,precipAmountIn:.1}))};
const prediction={station:'KVCB',lat:point.lat,lon:point.lon,elevation:point.elevationFt,valid_end:end};
const raw='KVCB 312153Z AUTO 15004KT 10SM FEW029 BKN050 12/08 A2980 RMK AO2 SLP089';
const csv=(amount='0.00',text=raw,location='-121.9575,38.3775,34.00')=>'station,valid,lon,lat,elevation,p01i,metar\nVCB,2026-12-31 21:53,'+location+','+amount+','+text+'\n';
const awc=(text=raw,extra={})=>({icaoId:'KVCB',obsTime:at/1000,reportTime:new Date(end).toISOString(),metarType:'METAR',rawOb:'METAR '+text,lat:38.3775,lon:-121.9585,elev:30,...extra});
const match=(amount='0.00',text=raw,aviation=[awc(text)],location)=>matchAlternateStormGauge(parseArchiveGauge(csv(amount,text,location),'KVCB'),aviation,prediction);
const gauge=(amount,more={})=>({geometry:{coordinates:[point.lon,point.lat]},properties:{station:'https://api.weather.gov/stations/KVCB',timestamp:new Date(end).toISOString(),elevation:{unitCode:'wmoUnit:ft',value:100},precipitationLastHour:{unitCode:'wmoUnit:mm',value:amount,qualityControl:'V'},...more}});
const seeded=async()=>{const db=database();await captureStormForecastSkill(db,point,async()=>({features:[]}),now);return db};
const fetchJSON=primary=>async url=>url.startsWith('https://aviationweather.gov/')?[awc()]:primary;
const readText=async url=>{assert.match(url,/mesonet\.agron\.iastate\.edu\/cgi-bin\/request\/asos\.py/);return csv()};

test('alternate URLs anchor the NOAA query to the exact historical time; restrict public station and archive dates',()=>{
 const q=alternateGaugeURLs('KVCB',end-10*minute,end+10*minute);
 const a=new URL(q.aviation),i=new URL(q.archive);
 assert.equal(a.searchParams.get('date'),'2026-12-31T22:10:00Z');assert.equal(a.searchParams.get('hours'),'1');assert.equal(i.searchParams.get('station'),'VCB');assert.equal(i.searchParams.get('trace'),'T');assert.equal(i.searchParams.get('year2'),'2027');assert.equal(i.searchParams.get('day2'),'1');assert.equal(alternateGaugeURLs('PRIVATE',end,end),null);
});
test('explicit zero plus identical routine AO2 report and fixed station/clock can match; positive amount must agree with raw group',()=>{
 const a=match();assert.equal(a.amount,0);assert.equal(a.at,at);
 assert.equal(match('0.04',raw+' P0004').amount,.04);
 assert.equal(match('0.05',raw+' P0004'),null);
 assert.equal(match('0.04',raw),null);
});
test('trace, missing amounts, unknown equipment, precipitation with absent group, invalid flags and conflicting raw groups never score zero',()=>{
 for(const [amount,text] of [['T',raw+' P0000'],['0.00',raw+' P0000'],['M',raw],['',raw],['0.00',raw.replace('AO2','AO1')],['0.00',raw+' PNO'],['0.00',raw+' $'],['0.00',raw.replace('10SM','3SM -RA')],['0.00',raw+' P////'],['0.00',raw+' P0001'],['0.00',raw+' COR']])assert.equal(match(amount,text),null,amount+' '+text);
 assert.equal(match('0.01',raw+' P0001 P0002'),null);
});
test('both distributions must agree on station identity, report time, exact raw observation, valid geometry and no contradictory duplicate',()=>{
 for(const a of [awc(raw+' P0001'),awc(raw,{icaoId:'KSAC'}),awc(raw,{reportTime:new Date(end-hour).toISOString()}),awc(raw,{obsTime:at/1000+60}),awc(raw,{metarType:'SPECI'}),awc(raw,{lat:39}),awc(raw,{elev:1000}),awc(raw,{lon:null})])assert.equal(match('0.00',raw,[a]),null);
 assert.equal(match('0.00',raw,[awc(),awc(raw+' P0001')]),null);
 const both=parseArchiveGauge(csv()+csv('0.01',raw+' P0001').split('\n')[1]+'\n','KVCB');
 assert.equal(matchAlternateStormGauge(both,[awc()],prediction),null);
 assert.equal(match('0.00',raw,[awc()],'-121.9575,38.3775,999'),null);
 assert.equal(parseArchiveGauge(csv().replace('VCB,2026','SAC,2026'),'KVCB'),null);
 assert.equal(parseArchiveGauge('error page','KVCB'),null);
});
test('scheduled fallback persists genuine-shaped source receipts atomically with a dry probability score; no duplicate score',async()=>{
 const db=await seeded(),result=await verifyDueStormForecastSkill(db,fetchJSON({features:[]}),due,readText);
 assert.equal(result.matched,1);assert.equal(result.alternateMatched,1);assert.equal(result.alternateState,'matched');
 const r=await readStormForecastSkill(db,due),p=r.matchedRecords[0];
 assert.equal(r.state,'observations-unqualified');assert.equal(p.observationSource,'iem-awc');assert.equal(p.actual,0);assert.equal(p.observationReceipt.archive.amountText,'0.00');assert.equal(p.observationReceipt.aviation.raw,raw);assert.equal(p.observationReceipt.sharedInstrument,true);
 assert.equal(r.leads[0].brier,null);assert.equal(r.leads[0].pop_n,0);assert.equal(r.leads[0].mae,null);assert.equal(r.leads[0].approximateMatched,1);assert.equal(p.scoreEligible,false);assert.equal(p.observationReceipt.intervalEvidence,'unverified');
 const again=await verifyDueStormForecastSkill(db,fetchJSON({features:[]}),due+13*minute,async()=>{throw Error('no alternate read without pending forecasts')});assert.equal(again.state,'prior-observation-check-complete');assert.equal(again.matched,0);assert.equal((await readStormForecastSkill(db,due+13*minute)).leads[0].matched,1);
 const ui=page({now:new Date(due).toISOString()});ui.run('fetch=async()=>Response.json('+JSON.stringify(r)+')');await ui.run('stormLoadAccuracy()');
 const rendered=ui.elements.get('stormAccuracyResult').innerHTML;
 assert.match(rendered,/Alternate airport observation · same physical instrument/);assert.match(rendered,/Iowa State archive/);assert.match(rendered,/NOAA routine METAR/);
 assert.doesNotMatch(rendered,/Recent verified forecast–observation pairs[\s\S]*api\.weather\.gov\/stations\/KVCB\/observations[^?]/);
});
test('primary valid match wins; rejected or partial primary evidence cannot be overridden by alternate data',async()=>{
 const db=await seeded(),r=await verifyDueStormForecastSkill(db,fetchJSON({features:[gauge(2.54)]}),due,async()=>{throw Error('unexpected alternate')});
 assert.equal(r.matched,1);assert.equal(r.alternateMatched,0);assert.equal((await readStormForecastSkill(db,due)).matchedRecords[0].observationSource,'nws');
 for(const primary of [{features:[gauge(2.54),gauge(5.08)]},{features:[gauge(0,{precipitationLastHour:{unitCode:'wmoUnit:mm',value:0,qualityControl:'X'}})]},{features:[],pagination:{next:'https://untrusted.example/'} }]){
  const db=await seeded();let reads=0;const r=await verifyDueStormForecastSkill(db,fetchJSON(primary),due,async()=>{reads++;return csv()});assert.equal(r.matched,0);assert.equal(reads,0);
 }
});
test('later direct primary amounts corroborate or withdraw alternate matches; conflicting primary records also withdraw',async()=>{
 for(const records of [[gauge(0,{timestamp:new Date(at).toISOString(),rawMessage:raw})],[gauge(2.54)],[gauge(0),gauge(2.54)]]){
  const db=await seeded();await verifyDueStormForecastSkill(db,fetchJSON({features:[]}),due,readText);
  await captureStormForecastSkill(db,{...point,unavailable:true},async()=>({features:records}),due+13*minute);
  const r=await readStormForecastSkill(db,due+13*minute);
  if(records.length===1&&records[0].properties.precipitationLastHour.value===0){
   assert.equal(r.matchedRecords[0].observationReceipt.primaryComparison.state,'agrees');assert.equal(r.leads[0].matched,1);
   await captureStormForecastSkill(db,{...point,unavailable:true},async()=>({features:[gauge(2.54)]}),due+26*minute);
   assert.equal((await readStormForecastSkill(db,due+26*minute)).leads[0].disputed,1);
  }else{
   assert.equal(r.matchedRecords.length,0);assert.equal(r.leads[0].matched,0);assert.equal(r.leads[0].disputed,1);assert.equal(r.leads[0].brier,null);assert.equal(r.disputedObservations[0].primary_state,'disputed');
  }
 }
});
test('alternate source unavailable or no raw cross-match leaves pending, and primary outage can recover with both alternate receipts',async()=>{
 for(const read of [async()=>{throw Error('archive unavailable')},async()=>csv('T',raw+' P0000')]){
  const db=await seeded();await verifyDueStormForecastSkill(db,fetchJSON({features:[]}),due,read);const r=await readStormForecastSkill(db,due);assert.equal(r.leads[0].matched,0);assert.equal(r.verification.due,1);
 }
 const db=await seeded(),r=await verifyDueStormForecastSkill(db,async url=>{if(url.startsWith('https://aviationweather.gov/'))return [awc()];throw Error('NWS unavailable')},due,readText);
 assert.equal(r.matched,1);assert.equal((await readStormForecastSkill(db,due)).matchedRecords[0].observationReceipt.primaryState,'source-unavailable');
});

test('alternate provider HTTP status remains visible and a provider rate limit pauses other stations',async()=>{
 const db=await seeded(),other={...point,name:'Sacramento',lat:38.5816,lon:-121.4944,elevationFt:16};await captureStormForecastSkill(db,other,async()=>({features:[]}),now);
 let attempts=0;const read=async url=>{if(url.startsWith('https://aviationweather.gov/')){attempts++;throw Error('Source returned 429')}return {features:[]}};
 const one=await verifyDueStormForecastSkill(db,read,due,async()=>csv());
 assert.equal(one.alternateState,'rate-limited');assert.equal(attempts,1);
 const two=await verifyDueStormForecastSkill(db,read,due+minute,async()=>csv());
 assert.equal(two.alternateState,'rate-limited-wait');assert.equal(attempts,1);
 const r=await readStormForecastSkill(db,due+minute);
 assert.equal(r.alternateChecks.length,1);assert.equal(r.alternateChecks[0].sourceStatus.aviation.status,429);assert.equal(r.leads[0].matched,0);
});

test('cursor-only NWS next link retains original bounds and null Z with corroborating raw routine METAR permits alternate scoring',async()=>{
 const db=await seeded(),calls=[];
 const primary=gauge(null,{timestamp:new Date(at).toISOString(),rawMessage:raw,precipitationLastHour:{unitCode:'wmoUnit:mm',value:null,qualityControl:'Z'}});
 const read=async url=>{
  if(url.startsWith('https://aviationweather.gov/'))return [awc()];
  const q=new URL(url);calls.push(q);
  assert.equal(q.searchParams.get('start'),new Date(end-10*minute).toISOString());
  assert.equal(q.searchParams.get('end'),new Date(end+10*minute).toISOString());
  assert.equal(q.searchParams.get('limit'),'500');
  return q.searchParams.get('cursor')?{features:[]}:{features:[primary],pagination:{next:'https://api.weather.gov/stations/KVCB/observations?cursor=opaque'}};
 };
 const result=await verifyDueStormForecastSkill(db,read,due,readText);
 assert.equal(calls.length,2);assert.equal(calls[1].searchParams.get('cursor'),'opaque');assert.equal(result.alternateMatched,1);
 const receipts=(await readStormForecastSkill(db,due)).matchedRecords;
 assert.equal(receipts[0].observationReceipt.primaryPages.length,2);assert.equal(receipts[0].actual,0);
});

test('bounded pagination refuses an out-of-window response, duplicate cursor, or wrong station',async()=>{
 const {loadNWSStormGaugeWindow}=await import('../worker/storm-accuracy.js');
 for(const reply of [{features:[gauge(0,{timestamp:new Date(end-hour).toISOString()})]}, {features:[gauge(0,{station:'https://api.weather.gov/stations/KSAC'})]}, {features:[],pagination:{next:'https://api.weather.gov/stations/KVCB/observations?cursor=x'}}]){
  const loaded=await loadNWSStormGaugeWindow('KVCB',end-10*minute,end+10*minute,async()=>reply);
  assert.equal(loaded.complete,false);assert.equal(loaded.state,'source-incomplete');
 }
});

test('primary null rejected QC or conflicting raw report cannot be bypassed, including after alternate score',async()=>{
 const nullPrimary=(qc,rawMessage)=>gauge(null,{timestamp:new Date(at).toISOString(),rawMessage,precipitationLastHour:{unitCode:'wmoUnit:mm',value:null,qualityControl:qc}});
 for(const feature of [nullPrimary('X',raw),nullPrimary('Q',raw),nullPrimary('Z',raw+' P0001')]){
  let db=await seeded();const result=await verifyDueStormForecastSkill(db,fetchJSON({features:[feature]}),due,readText);
  assert.equal(result.matched,0);
  db=await seeded();await verifyDueStormForecastSkill(db,fetchJSON({features:[]}),due,readText);
  await captureStormForecastSkill(db,{...point,unavailable:true},async()=>({features:[feature]}),due+13*minute);
  const r=await readStormForecastSkill(db,due+13*minute);assert.equal(r.leads[0].disputed,1);
 }
});

test('primary numeric zero with raw METAR trace or maintenance does not score, including when another close observation is present',async()=>{
 const {matchStormGauge}=await import('../worker/storm-accuracy.js');
 for(const suffix of [' P0000',' $',' PNO',' P////']){
  const primary=gauge(0,{timestamp:new Date(at).toISOString(),rawMessage:raw+suffix});
  assert.equal(matchStormGauge([primary,gauge(0)],prediction),null);
  const db=await seeded();let altReads=0;
  const result=await verifyDueStormForecastSkill(db,fetchJSON({features:[primary]}),due,async()=>{altReads++;return csv()});
  assert.equal(result.matched,0);assert.equal(altReads,0);
 }
});
test('a previously matched direct number is withdrawn on later trace/maintenance evidence',async()=>{
 const db=await seeded();await verifyDueStormForecastSkill(db,fetchJSON({features:[gauge(0)]}),due,readText);
 assert.equal((await readStormForecastSkill(db,due)).leads[0].matched,1);
 const primary=gauge(0,{timestamp:new Date(at).toISOString(),rawMessage:raw+' P0000 $'});
 await captureStormForecastSkill(db,{...point,unavailable:true},async()=>({features:[primary]}),due+13*minute);
 const r=await readStormForecastSkill(db,due+13*minute);assert.equal(r.leads[0].disputed,1);assert.equal(r.leads[0].brier,null);assert.equal(r.disputedObservations[0].source,'nws');
});

test('persistent provider rate limits increase the retry interval without interrupting primary verification',async()=>{
 const db=await seeded();let attempts=0,primary=0;
 const read=async url=>{if(url.startsWith('https://aviationweather.gov/')){attempts++;throw Error('Source returned 429')}primary++;return {features:[]}};
 for(const [offset,streak,delay] of [[0,1,5],[13,2,10],[26,3,20]]){
  const t=due+offset*minute,r=await verifyDueStormForecastSkill(db,read,t,readText);
  assert.equal(r.alternateState,'rate-limited');
  const receipt=(await readStormForecastSkill(db,t)).alternateChecks[0];assert.equal(receipt.rateLimitStreak,streak);assert.equal(receipt.retryNotBefore,t+delay*minute);
 }
 assert.equal(attempts,3);
 const wait=await verifyDueStormForecastSkill(db,read,due+39*minute,readText);assert.equal(wait.alternateState,'rate-limited-wait');assert.equal(attempts,3);assert.equal(primary,4);
 const success=await verifyDueStormForecastSkill(db,fetchJSON({features:[]}),due+52*minute,readText);assert.equal(success.alternateMatched,1);
 const receipt=(await readStormForecastSkill(db,due+52*minute)).alternateChecks[0];assert.equal(receipt.state,'matched');assert.equal(receipt.retryNotBefore,undefined);
});

test('provider Retry-After applies across stations; pending evidence is not converted to a zero',async()=>{
 for(const header of ['1800',new Date(due+30*minute).toUTCString()]){
  const db=await seeded();await captureStormForecastSkill(db,{...point,name:'Sacramento',lat:38.5816,lon:-121.4944,elevationFt:16},async()=>({features:[]}),now);
  let attempts=0;
  const read=async url=>{if(url.startsWith('https://aviationweather.gov/')){attempts++;return []}return {features:[]}};
  const archive=async()=>{throw Object.assign(Error('Source returned 429'),{retryAfter:header})};
  const first=await verifyDueStormForecastSkill(db,read,due,archive);assert.equal(first.alternateState,'rate-limited');assert.equal(attempts,1);
  const second=await verifyDueStormForecastSkill(db,read,due+13*minute,archive);assert.equal(second.alternateState,'rate-limited-wait');assert.equal(attempts,1);
  const report=await readStormForecastSkill(db,due+13*minute);assert.equal(report.alternateChecks[0].retryNotBefore,due+30*minute);assert.equal(report.alternateChecks[0].sourceStatus.archive.retryAfter,header);assert.equal(report.leads[0].matched,0);assert.ok(report.verification.due>0);
 }
});

test('later same amount at different clock, or same-clock contradictory raw report, withdraws alternate score',async()=>{
 for(const [feature,reason] of [[gauge(0),'different observation time'],[gauge(0,{timestamp:new Date(at).toISOString(),rawMessage:raw.replace('FEW029','FEW030')}),'raw report differs']]){
  const db=await seeded();await verifyDueStormForecastSkill(db,fetchJSON({features:[]}),due,readText);
  const result=await verifyDueStormForecastSkill(db,fetchJSON({features:[feature]}),due+13*minute,readText);
  assert.equal(result.primaryCorroborated,0);assert.equal(result.primaryDisputed,1);
  const r=await readStormForecastSkill(db,due+13*minute),d=r.disputedObservations[0];
  assert.equal(r.leads[0].matched,0);assert.equal(r.leads[0].disputed,1);assert.equal(r.leads[0].brier,null);assert.equal(d.primary_amount,0);assert.equal(d.observationReceipt.archive.at,at);assert.equal(d.primary_at,Date.parse(feature.properties.timestamp));assert.match(d.observationReceipt.primaryDispute,new RegExp(reason));
  const ui=page({now:new Date(due+13*minute).toISOString()});ui.run('fetch=async()=>Response.json('+JSON.stringify(r)+')');await ui.run('stormLoadAccuracy()');
  assert.match(ui.elements.get('stormAccuracyResult').innerHTML,new RegExp(reason));assert.match(ui.elements.get('stormAccuracyResult').innerHTML,/Disputed; excluded from verification/);
 }
});
test('stored amount-only agreement is repaired using durable clock evidence beyond rolling recheck window; matching clock untouched',async()=>{
 for(const primaryAt of [end,at]){
  const db=await seeded();await verifyDueStormForecastSkill(db,fetchJSON({features:[]}),due,readText);
  db.sql.prepare("UPDATE storm_gauge_receipt SET primary_state='agrees',primary_at=?,primary_amount=0").run(primaryAt);
  db.sql.prepare("DELETE FROM storm_forecast_skill WHERE state='pending'").run(); // isolate the historic match from other fixture leads
  const muchLater=due+49*hour;
  const result=await verifyDueStormForecastSkill(db,async()=>{throw Error('old observation must not trigger network read')},muchLater);
  assert.equal(result.state,'not-due');
  const r=await readStormForecastSkill(db,muchLater);
  assert.equal(r.leads[0].matched,primaryAt===at?1:0);assert.equal(r.leads[0].disputed,primaryAt===at?0:1);
  if(primaryAt===end){assert.equal(r.disputedObservations[0].primary_at,end);assert.equal(r.disputedObservations[0].observationReceipt.archive.at,at);assert.match(r.disputedObservations[0].observationReceipt.primaryDispute,/different observation time/);}
  else{assert.equal(r.matchedRecords[0].observationReceipt.primaryComparison.state,'agrees');assert.equal(r.matchedRecords[0].observationReceipt.primaryComparison.at,at);}
  await verifyDueStormForecastSkill(db,async()=>({features:[]}),muchLater+minute);
  assert.equal((await readStormForecastSkill(db,muchLater+minute)).leads[0].disputed,primaryAt===at?0:1);
 }
});

test('independent live-audit replay identifies same-amount different-time primary observation',async()=>{
 const {checkLiveStormVerification}=await import('../scripts/live-storm-verification.mjs');
 const db=await seeded();await verifyDueStormForecastSkill(db,fetchJSON({features:[]}),due,readText);
 const accuracy=await readStormForecastSkill(db,due),origin='https://ridgepop.invalid';
 const read=async url=>{
  if(url===origin+'/api/version')return Response.json({build:'fixture'});
  if(url===origin+'/api/push/config')return Response.json({configured:true,publicKey:'fixture',lastCycle:{state:'ok',attempted:0,accepted:0},lastPoll:new Date(due).toISOString()});
  if(url===origin+'/api/push/status')return new Response('',{status:401});
  if(url===origin+'/api/storm-accuracy')return Response.json(accuracy);
  if(url===origin+'/tahoe-watch-sw.js')return new Response("addEventListener('push',()=>showNotification())");
  if(url.startsWith('https://mesonet.agron.iastate.edu/'))return new Response(csv());
  if(url.startsWith('https://aviationweather.gov/'))return Response.json([awc()]);
  if(url.startsWith('https://api.weather.gov/'))return Response.json({features:[gauge(0)]});
  throw Error('unexpected URL');
 };
 const report=await checkLiveStormVerification({origin,fetcher:read,now:due});
 assert.equal(report.forecast.probes[0].state,'source-difference');
 assert.equal(report.forecast.probes[0].alternate.primaryComparison.state,'disputed');
 assert.match(report.forecast.probes[0].alternate.primaryComparison.reason,/different observation time/);
 assert.equal(report.forecast.stateOfIndependentEvidence,'partial');
});

test('equidistant distinct routine clocks with the same amount cannot match by source order',()=>{
 const earlier=raw.replace('312153Z','312153Z'),later=raw.replace('312153Z','312207Z');
 const rows=parseArchiveGauge(csv()+csv('0.00',later).split('\n')[1].replace('21:53','22:07')+'\n','KVCB');
 const aviation=[awc(earlier),awc(later,{obsTime:(end+7*minute)/1000})];
 for(const list of [rows,[...rows].reverse()])assert.equal(matchAlternateStormGauge(list,aviation,prediction),null);
 assert.equal(matchAlternateStormGauge([rows[0],rows[0]],[aviation[0]],prediction).at,at);
});

test('a readable distribution is checked independently against its frozen peer, not counted as a complete match',async()=>{
 const {inspectAlternateGaugeReceipt}=await import('../worker/alternate-storm-gauge.js');
 const m=match(),p={...prediction,actual:0,actual_at:at},receipt={archive:m.archive,aviation:m.aviation};
 const unavailable=await loadAlternateStormGauge('KVCB',end-10*minute,end+10*minute,async()=>[awc()],async()=>{throw Object.assign(Error('deferred'),{status:429,deferredUntil:due+hour})});
 assert.equal(unavailable.state,'unavailable');assert.equal(unavailable.archive,null);
 assert.equal(unavailable.sourceStatus.archive.deferredUntil,due+hour);
 assert.deepEqual(inspectAlternateGaugeReceipt(unavailable,p,receipt),{archive:{state:'source-unavailable'},aviation:{state:'component-agrees',records:1}});
 assert.equal(inspectAlternateGaugeReceipt({...unavailable,aviation:[awc(raw+' P0001')]},p,receipt).aviation.state,'component-differs');
 assert.equal(inspectAlternateGaugeReceipt({...unavailable,aviation:[]},p,receipt).aviation.state,'observation-not-returned');
 assert.equal(inspectAlternateGaugeReceipt({archive:parseArchiveGauge(csv(),'KVCB'),aviation:null},p,receipt).archive.state,'component-agrees');
 assert.equal(inspectAlternateGaugeReceipt({archive:parseArchiveGauge(csv('0.01',raw+' P0001'),'KVCB'),aviation:null},p,receipt).archive.state,'component-differs');
});

test('a prior NWS score is withdrawn if an equally close distinct observation clock is later published',async()=>{
 const db=await seeded(),near=gauge(0,{timestamp:new Date(end-minute).toISOString()}),peer=gauge(0,{timestamp:new Date(end+minute).toISOString()});
 await verifyDueStormForecastSkill(db,fetchJSON({features:[near]}),due,readText);
 assert.equal((await readStormForecastSkill(db,due)).leads[0].matched,1);
 const result=await verifyDueStormForecastSkill(db,fetchJSON({features:[peer,near]}),due+13*minute,readText);
 assert.equal(result.primaryDisputed,1);
 const r=await readStormForecastSkill(db,due+13*minute);
 assert.equal(r.leads[0].matched,0);assert.equal(r.leads[0].disputed,1);assert.equal(r.leads[0].brier,null);
 assert.match(r.disputedObservations[0].observationReceipt.reason,/observation time/);
});
