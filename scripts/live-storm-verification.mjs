import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {matchStormGauge,stormSkillStations,loadNWSStormGaugeWindow,compareAlternateStormGaugePrimary,directStormGaugeDispute} from '../worker/storm-accuracy.js';
import {loadAlternateStormGauge,matchAlternateStormGauge,inspectAlternateGaugeReceipt} from '../worker/alternate-storm-gauge.js';
// One fresh read per exact historical source URL in each audit. Multiple
// forecast leads can refer to the same observation or day archive. Reusing
// this run's response does not make those distinct physical measurements.
// Preserve failures (including HTTP status) and do not keep querying a
// distributor that explicitly refused access or rate-limited the audit.
export function makeAuditSourceReader(fetcher=fetch){
 const requests=new Map(),blocked=new Map(),deferred=new Map(),stats={requests:0,reused:0,failures:0,refused:0,byHost:{}};
 const get=async(url,type)=>{
  const key=type+'|'+url,host=new URL(url).origin;
  const tally=stats.byHost[host]??=( {requests:0,reused:0,failures:0,refused:0} );
  if(requests.has(key)){stats.reused++;tally.reused++;return requests.get(key)}
  if(blocked.has(host)){stats.refused++;tally.refused++;throw blocked.get(host)}
  if(deferred.has(host)){stats.deferred=(stats.deferred||0)+1;tally.deferred=(tally.deferred||0)+1;throw deferred.get(host)}
  const task=(async()=>{
   stats.requests++;tally.requests++;
   try{
    const r=await fetcher(url,{signal:AbortSignal.timeout(25000),headers:{Accept:type==='text'?'text/csv, application/octet-stream, */*':'application/json'},cache:'no-store'});
    if(r.status!==200){const e=Object.assign(Error('HTTP '+r.status),{status:r.status,retryAfter:r.headers.get('retry-after')});if([401,403,429,451].includes(r.status))blocked.set(host,e);throw e}
    return await (type==='text'?r.text():r.json());
   }catch(e){stats.failures++;tally.failures++;throw e}
  })();
  requests.set(key,task);return task;
 };
 return {json:url=>get(url,'json'),text:url=>get(url,'text'),stats,defer:(host,until)=>deferred.set(host,Object.assign(Error('HTTP 429 — provider retry deferred'),{status:429,deferredUntil:until}))};
}
export async function checkLiveStormVerification({origin='https://ridgepop.com',fetcher=fetch,now=Date.now(),expectedBuild=null}={}){
 const live=async url=>{const r=await fetcher(url,{signal:AbortSignal.timeout(25000),headers:{Accept:'application/json'},cache:'no-store'});if(r.status!==200)throw Error('HTTP '+r.status);return r.json()};
 const sourceReader=makeAuditSourceReader(fetcher),read=sourceReader.json,readText=sourceReader.text;
 const [version,push,accuracy,sw,anonymous]=await Promise.all([live(origin+'/api/version'),live(origin+'/api/push/config'),live(origin+'/api/storm-accuracy'),fetcher(origin+'/tahoe-watch-sw.js',{signal:AbortSignal.timeout(25000)}),fetcher(origin+'/api/push/status',{signal:AbortSignal.timeout(25000)})]);
 const buildBefore=version?.build??null,expectedBuildVerified=expectedBuild===null?null:buildBefore===expectedBuild;
 const scope='Frozen forecast and sampled gauge receipt reconciliation; server poll and accepted-send evidence only, not physical device delivery, full archive verification or complete forecast skill.';
 // Keep the independent provider request budget for the requested build. A
 // stale production deployment cannot satisfy this audit's requested release.
 if(!buildBefore||expectedBuildVerified===false)return {status:'forecast-sample-unverified-release',scope,build:buildBefore,buildBefore,buildAfter:null,expectedBuild,expectedBuildVerified,buildStable:false};
 assert.ok(push.configured&&push.publicKey,'Push configuration absent');
 assert.ok(push.lastCycle?.state==='ok'&&now-Date.parse(push.lastPoll)<8*60000&&Date.parse(push.lastPoll)<=now+60000,'No fresh completed push cycle');
 assert.equal(sw.status,200);const worker=await sw.text();assert.match(worker,/addEventListener\(['"]push['"]/);assert.match(worker,/showNotification/);assert.equal(anonymous.status,401);
 assert.notEqual(accuracy.state,'unavailable');assert.ok(Array.isArray(accuracy.leads));
 // The scheduler shares a provider budget across stations. Do not use
 // independent CI egress to probe an alternate distributor while a known
 // provider Retry-After/backoff is still active. Other providers remain
 // independently readable. Do not turn this deferral into a receipt match.
 const alternateHosts={archive:'https://mesonet.agron.iastate.edu',aviation:'https://aviationweather.gov'},providerDeferrals={};
 for(const c of accuracy.alternateChecks||[]){
  if(c.state!=='rate-limited'||!Number.isFinite(c.checked)||c.checked>now+60000||!Number.isFinite(c.retryNotBefore)||c.retryNotBefore<=now||c.retryNotBefore<=c.checked)continue;
  for(const [source,host] of Object.entries(alternateHosts))if(c.sourceStatus?.[source]?.status===429)providerDeferrals[host]=Math.max(providerDeferrals[host]||0,c.retryNotBefore);
 }
 for(const [host,until] of Object.entries(providerDeferrals))sourceReader.defer(host,until);
 const totals=Object.fromEntries(['captured','pending','matched','missing','disputed'].map(k=>[k,accuracy.leads.reduce((n,row)=>n+Number(row[k]||0),0)]));
 assert.equal(totals.captured,totals.pending+totals.matched+totals.missing+totals.disputed);
 if(totals.captured){
  assert.equal(accuracy.verification?.captured,totals.captured);
  assert.equal(Number(accuracy.verification.due||0)+Number(accuracy.verification.notYetDue||0)+Number(accuracy.verification.expiredPending||0),totals.pending);
 }
 for(const r of accuracy.radar||[])if(r.pending!==undefined){
  assert.equal(r.captured,r.matched+r.pending+r.abstained+r.missing,'Radar forecast outcome accounting');
  assert.ok(r.correct<=r.matched&&r.false_dry<=r.predicted_dry&&r.predicted_dry<=r.matched);
 }
 const records=accuracy.matchedRecords||[],pending=accuracy.pendingExamples||[];
 // Independently enforce the interval gate without using the matching helper.
 // The currently supported API and METAR observation products describe reports
 // near the hour; they do not establish the exact accumulation interval.
 if(accuracy.scoreBasis==='exact-interval-required'){
  assert.equal(accuracy.exactMatched,0);assert.equal(accuracy.approximateMatched,totals.matched);
  assert.ok(accuracy.leads.every(r=>r.exactMatched===0&&r.approximateMatched===r.matched&&r.pop_n===0&&r.qpf_n===0&&r.brier===null&&r.mae===null&&r.bias===null),'Unverified intervals must not enter exact scores');
  assert.deepEqual(accuracy.calibration,[]);
  assert.ok(records.every(r=>r.scoreEligible===false&&r.intervalEvidence==='unverified'&&r.accumulationStart===null&&r.accumulationEnd===null&&r.reportOffsetMs===r.actual_at-r.valid_end),'Nearby reports must preserve report and forecast time separately');
 }
 const validateReceipt=p=>{
  assert.equal(stormSkillStations[p.point],p.station);
  assert.ok(p.issued<=p.captured&&p.captured<p.valid_start&&p.valid_end-p.valid_start===3600000);
  assert.ok([p.lat,p.lon,p.elevation].every(Number.isFinite)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180);
  assert.ok((p.pop===null||Number.isFinite(p.pop)&&p.pop>=0&&p.pop<=1)&&(p.qpf===null||Number.isFinite(p.qpf)&&p.qpf>=0)&&(p.pop!==null||p.qpf!==null));
  if(p.qpf!==null)assert.ok(Number.isFinite(p.grid_issued)&&p.grid_issued<=p.captured);
 };
 assert.equal(new Set(pending.map(p=>p.station)).size,pending.length,'Pending receipts must sample each public station separately');
 const pendingProbes=[];
 for(const p of pending){
  validateReceipt(p);assert.equal(p.eligible_at,p.valid_end+600000);
  const receipt={station:p.station,point:p.point,validStart:p.valid_start,validEnd:p.valid_end,lead:p.lead,issued:p.issued,gridIssued:p.grid_issued,captured:p.captured,pop:p.pop,qpf:p.qpf,lat:p.lat,lon:p.lon,elevation:p.elevation,eligibleAt:p.eligible_at};
  if(p.eligible_at>Date.parse(accuracy.asOf)){pendingProbes.push({...receipt,state:'not-yet-due'});continue}
  const url='https://api.weather.gov/stations/'+p.station+'/observations?'+new URLSearchParams({start:new Date(p.valid_end-600000).toISOString(),end:new Date(p.valid_end+600000).toISOString(),limit:'500'});
  let state='source-unavailable',candidate=null;
  try{const observed=await loadNWSStormGaugeWindow(p.station,p.valid_end-600000,p.valid_end+600000,read);
   if(!observed.complete)state=observed.state;
   else{candidate=matchStormGauge(observed.features,p);state=candidate?'nearby-observation-pending-association':'no-usable-observation'}}catch{}
  pendingProbes.push({...receipt,source:url,scope:'NWS primary only; alternate scoring status is reported separately',state,candidate});
 }

 assert.equal(records.length,Math.min(20,totals.matched),'Matched counts must have inspectable receipts');
 const probes=[];
 for(const p of records){
  validateReceipt(p);
  assert.ok(p.actual>=0&&Number.isFinite(p.actual)&&Math.abs(p.actual_at-p.valid_end)<=600000&&p.match_km>=0&&p.match_km<=10&&p.match_ft>=0&&p.match_ft<=300);
  assert.ok(p.pop!==null||p.qpf!==null);
  const url='https://api.weather.gov/stations/'+p.station+'/observations?'+new URLSearchParams({start:new Date(p.valid_end-600000).toISOString(),end:new Date(p.valid_end+600000).toISOString(),limit:'500'});
  let state='source-unavailable',source=p.observationSource||'nws',alternate=null,directDispute=null;
  if(source==='iem-awc'){
   const receipt=p.observationReceipt;
   assert.ok(receipt?.sharedInstrument&&receipt.archive&&receipt.aviation&&receipt.sources,'Alternate receipt lacks exact provenance');
   // Reconstruct a fixed narrow time request rather than trust a URL from app data.
   const alt=await loadAlternateStormGauge(p.station,p.valid_end-600000,p.valid_end+600000,read,readText);
   const match=alt.state==='available'?matchAlternateStormGauge(alt.archive,alt.aviation,p):null;
   const components=inspectAlternateGaugeReceipt(alt,p,receipt);
   alternate={sources:alt.sources,sourceStatus:alt.sourceStatus,receipt,match,components};
   state=match?(match.at===p.actual_at&&Math.abs(match.amount-p.actual)<1e-8&&match.archive.raw===receipt.archive.raw&&match.aviation.raw===receipt.aviation.raw?'independently-matched':'source-difference'):alt.state==='available'?'no-usable-observation':'source-unavailable';
   if(Object.values(components).some(c=>c.state==='component-differs'))state='source-difference';
   // Independent primary query can reveal later disagreement before the next sweep.
   try{const observed=await loadNWSStormGaugeWindow(p.station,p.valid_end-600000,p.valid_end+600000,read);alternate.primaryState=observed.state;alternate.primaryPages=observed.pages;alternate.primary=observed.complete?matchStormGauge(observed.features,p):null;alternate.primaryComparison=observed.complete?compareAlternateStormGaugePrimary(observed.features,p,receipt):null;
    if(alternate.primaryComparison?.state==='disputed')state='source-difference';else if(observed.state==='source-incomplete'&&state!=='source-difference')state='source-incomplete'}catch{}
   // A stored amount-only comparison with a different timestamp is itself
   // contradictory evidence, even if the publisher no longer returns it.
   if(receipt.primaryComparison?.state==='agrees'&&(receipt.primaryComparison.at!==p.actual_at||!Number.isFinite(receipt.primaryComparison.amount)||Math.abs(receipt.primaryComparison.amount-p.actual)>1e-8))state='source-difference';
  }else if(source==='nws'){
   try{const observed=await loadNWSStormGaugeWindow(p.station,p.valid_end-600000,p.valid_end+600000,read);const actual=observed.complete?matchStormGauge(observed.features,p):null;directDispute=observed.complete?directStormGaugeDispute(observed.features,p):null;state=!observed.complete?observed.state:directDispute?'source-difference':actual?'independently-matched':'no-usable-observation'}catch{}
  }else state='unknown-source';
  probes.push({station:p.station,validEnd:p.valid_end,actualAt:p.actual_at,lead:p.lead,probability:p.pop,forecast:p.qpf,actual:p.actual,source,state,alternate,directDispute});
 }
 // The app may deploy while the independent historical requests are in flight.
 // Even matching source data cannot verify the requested build if it changed.
 let buildAfter=null;try{buildAfter=(await live(origin+'/api/version'))?.build??null}catch{}
 const buildStable=!!buildBefore&&buildAfter===buildBefore;
 const sampleReproduced=records.length>0&&probes.every(p=>p.state==='independently-matched');
 const status=!buildStable?'forecast-sample-unverified-release':sampleReproduced?'forecast-sample-reproduced':records.length?'forecast-sample-incomplete':'forecast-sample-not-available';
 return {status,scope,build:buildBefore,buildBefore,buildAfter,buildStable,expectedBuild,expectedBuildVerified:expectedBuild===null?null:buildStable&&buildBefore===expectedBuild,push:{lastPoll:push.lastPoll,nextPoll:push.nextPoll,cycle:push.lastCycle.state,attempted:push.lastCycle.attempted,accepted:push.lastCycle.accepted,anonymousStatus:anonymous.status,worker:'push-handler-present',deviceDelivery:'not-verified'},forecast:{state:accuracy.state,scoreBasis:accuracy.scoreBasis??'legacy-unqualified',exactMatched:accuracy.exactMatched??null,approximateMatched:accuracy.approximateMatched??null,sampleScope:'Displayed nearby-report associations only, not exact-hour scores, all scored records or pending forecasts',stationCount:accuracy.stationRows?.length||0,matchedStationCount:accuracy.stationCount||0,totals,verification:accuracy.verification,stationChecks:accuracy.stationChecks,alternateChecks:accuracy.alternateChecks,pendingProbes,probes,sourceReads:sourceReader.stats,providerDeferrals,observationWindows:{sampled:new Set(probes.map(p=>p.station+'|'+p.actualAt)).size,reproduced:new Set(probes.filter(p=>p.state==='independently-matched').map(p=>p.station+'|'+p.actualAt)).size,scope:'Distinct station and observation timestamps in the displayed sample, not distinct instruments or independent forecast outcomes'},stateOfIndependentEvidence:!buildStable?'unverified-release':records.length?(sampleReproduced?'verified':'partial'):totals.pending?'awaiting-actuals':'no-evidence'},radar:{health:accuracy.radarHealth,leads:accuracy.radar}};
}
export function stormAuditPassed(report,{requireReproducedSample=false}={}){
 return report.buildStable===true&&report.expectedBuildVerified!==false&&(!requireReproducedSample||report.status==='forecast-sample-reproduced');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{
 const args=process.argv.slice(2),allowed=['--require-build','--require-reproduced-sample','--compact'];
 if(args.some(x=>!allowed.includes(x))||new Set(args).size!==args.length)throw Error('Unknown or repeated storm audit option');
 const result=await checkLiveStormVerification({expectedBuild:args.includes('--require-build')?readFileSync('dist/build-id.txt','utf8').trim():null});
 console.log(JSON.stringify(result,null,args.includes('--compact')?0:2));
 if(!stormAuditPassed(result,{requireReproducedSample:args.includes('--require-reproduced-sample')}))process.exitCode=1;
}catch(e){console.error(e.message);process.exitCode=1}
