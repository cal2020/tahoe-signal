import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {matchStormGauge,stormSkillStations,loadNWSStormGaugeWindow,primaryBlocksFallback,primaryRawDisagrees,directStormGaugeDispute} from '../worker/storm-accuracy.js';
import {loadAlternateStormGauge,matchAlternateStormGauge} from '../worker/alternate-storm-gauge.js';
export async function checkLiveStormVerification({origin='https://ridgepop.com',fetcher=fetch,now=Date.now()}={}){
 const read=async url=>{const r=await fetcher(url,{signal:AbortSignal.timeout(25000),headers:{'Accept':'application/json'}});assert.equal(r.status,200,url);return await r.json()};
 const readText=async url=>{const r=await fetcher(url,{signal:AbortSignal.timeout(25000),headers:{'Accept':'text/csv, application/octet-stream, */*'}});assert.equal(r.status,200,url);return r.text()};
 const [version,push,accuracy,sw,anonymous]=await Promise.all([read(origin+'/api/version'),read(origin+'/api/push/config'),read(origin+'/api/storm-accuracy'),fetcher(origin+'/tahoe-watch-sw.js',{signal:AbortSignal.timeout(25000)}),fetcher(origin+'/api/push/status',{signal:AbortSignal.timeout(25000)})]);
 assert.ok(push.configured&&push.publicKey,'Push configuration absent');
 assert.ok(push.lastCycle?.state==='ok'&&now-Date.parse(push.lastPoll)<8*60000&&Date.parse(push.lastPoll)<=now+60000,'No fresh completed push cycle');
 assert.equal(sw.status,200);const worker=await sw.text();assert.match(worker,/addEventListener\(['"]push['"]/);assert.match(worker,/showNotification/);assert.equal(anonymous.status,401);
 assert.notEqual(accuracy.state,'unavailable');assert.ok(Array.isArray(accuracy.leads));
 const totals=Object.fromEntries(['captured','pending','matched','missing','disputed'].map(k=>[k,accuracy.leads.reduce((n,row)=>n+Number(row[k]||0),0)]));
 assert.equal(totals.captured,totals.pending+totals.matched+totals.missing+totals.disputed);
 if(totals.captured){
  assert.equal(accuracy.verification?.captured,totals.captured);
  assert.equal(Number(accuracy.verification.due||0)+Number(accuracy.verification.notYetDue||0)+Number(accuracy.verification.expiredPending||0),totals.pending);
 }
 const records=accuracy.matchedRecords||[],pending=accuracy.pendingExamples||[];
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
   else{candidate=matchStormGauge(observed.features,p);state=candidate?'usable-observation-pending-score':'no-usable-observation'}}catch{}
  pendingProbes.push({...receipt,source:url,state,candidate});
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
   alternate={sources:alt.sources,sourceStatus:alt.sourceStatus,receipt,match};
   state=match?(match.at===p.actual_at&&Math.abs(match.amount-p.actual)<1e-8&&match.archive.raw===receipt.archive.raw&&match.aviation.raw===receipt.aviation.raw?'independently-matched':'source-difference'):alt.state==='available'?'no-usable-observation':'source-unavailable';
   // Independent primary query can reveal later disagreement before the next sweep.
   try{const observed=await loadNWSStormGaugeWindow(p.station,p.valid_end-600000,p.valid_end+600000,read),actual=observed.complete?matchStormGauge(observed.features,p):null;alternate.primary=actual||null;alternate.primaryState=observed.state;alternate.primaryPages=observed.pages;if(actual&&Math.abs(actual.amount-p.actual)>1e-8||observed.complete&&!actual&&(primaryBlocksFallback(observed.features,p)||match&&primaryRawDisagrees(observed.features,p,match)))state='source-difference';else if(observed.state==='source-incomplete')state='source-incomplete'}catch{}
  }else if(source==='nws'){
   try{const observed=await loadNWSStormGaugeWindow(p.station,p.valid_end-600000,p.valid_end+600000,read);const actual=observed.complete?matchStormGauge(observed.features,p):null;directDispute=observed.complete?directStormGaugeDispute(observed.features,p):null;state=!observed.complete?observed.state:directDispute?'source-difference':actual?'independently-matched':'no-usable-observation'}catch{}
  }else state='unknown-source';
  probes.push({station:p.station,validEnd:p.valid_end,lead:p.lead,probability:p.pop,forecast:p.qpf,actual:p.actual,source,state,alternate,directDispute});
 }
 return {build:version.build,push:{lastPoll:push.lastPoll,nextPoll:push.nextPoll,cycle:push.lastCycle.state,attempted:push.lastCycle.attempted,accepted:push.lastCycle.accepted,anonymousStatus:anonymous.status,worker:'push-handler-present'},forecast:{state:accuracy.state,stationCount:accuracy.stationRows?.length||0,matchedStationCount:accuracy.stationCount||0,totals,verification:accuracy.verification,stationChecks:accuracy.stationChecks,alternateChecks:accuracy.alternateChecks,pendingProbes,probes,stateOfIndependentEvidence:records.length?(probes.every(p=>p.state==='independently-matched')?'verified':'partial'):totals.pending?'awaiting-actuals':'no-evidence'},radar:{health:accuracy.radarHealth,leads:accuracy.radar}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{console.log(JSON.stringify(await checkLiveStormVerification(),null,2))}catch(e){console.error(e.message);process.exitCode=1}
