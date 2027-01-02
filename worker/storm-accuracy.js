import {loadAlternateStormGauge,matchAlternateStormGauge} from './alternate-storm-gauge.js';
// Prospective forecast-vs-gauge validation at fixed public airport stations.
// This is deliberately independent of device watches and private locations.
const skillHour=3600000,skillDay=24*skillHour,skillLeads=[1,3,6,12,24,48];
export const stormSkillStations={Fairfield:'KSUU',Vacaville:'KVCB',Sacramento:'KSAC',Davis:'KEDU',Truckee:'KTRK',Reno:'KRNO','South Lake Tahoe':'KTVL'};
const skillSQL="CREATE TABLE IF NOT EXISTS storm_forecast_skill (station TEXT NOT NULL, point TEXT NOT NULL, valid_start INTEGER NOT NULL, valid_end INTEGER NOT NULL, lead INTEGER NOT NULL, issued INTEGER NOT NULL, grid_issued INTEGER, captured INTEGER NOT NULL, pop REAL, qpf REAL, lat REAL NOT NULL, lon REAL NOT NULL, elevation REAL NOT NULL, actual REAL, actual_at INTEGER, match_km REAL, match_ft REAL, state TEXT NOT NULL DEFAULT 'pending', PRIMARY KEY(station,valid_start,lead))";
const skillIndex='CREATE INDEX IF NOT EXISTS storm_forecast_skill_due ON storm_forecast_skill(station,state,valid_end)';
const skillCheckSQL="CREATE TABLE IF NOT EXISTS storm_gauge_check (station TEXT PRIMARY KEY, checked INTEGER NOT NULL, state TEXT NOT NULL, matched INTEGER NOT NULL DEFAULT 0)";
const skillReceiptSQL="CREATE TABLE IF NOT EXISTS storm_gauge_receipt (station TEXT NOT NULL, valid_start INTEGER NOT NULL, lead INTEGER NOT NULL, source TEXT NOT NULL, payload TEXT NOT NULL, primary_state TEXT, primary_at INTEGER, primary_amount REAL, PRIMARY KEY(station,valid_start,lead))";
const skillAlternateCheckSQL="CREATE TABLE IF NOT EXISTS storm_gauge_alternate_check (station TEXT PRIMARY KEY, checked INTEGER NOT NULL, state TEXT NOT NULL, details TEXT NOT NULL)";
const skillSchemas=new WeakMap();
async function skillSchema(db){let p=skillSchemas.get(db);if(!p){p=db.batch([db.prepare(skillSQL).bind(),db.prepare(skillIndex).bind(),db.prepare(skillCheckSQL).bind(),db.prepare(skillReceiptSQL).bind(),db.prepare(skillAlternateCheckSQL).bind()]).catch(e=>{skillSchemas.delete(db);throw e});skillSchemas.set(db,p)}await p}
function skillDistance(a,b,c,d){const rad=x=>x*Math.PI/180,h=Math.sin(rad(c-a)/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(rad(d-b)/2)**2;return 6371*2*Math.asin(Math.min(1,Math.sqrt(h)))}
function skillQuantity(q,units){
 const scale=units[q?.unitCode||q?.uom];
 if(!scale||typeof q?.value!=='number'||!Number.isFinite(q.value)||q.value<0||q.qualityControl&&!['V','C'].includes(q.qualityControl))return null;
 return q.value*scale;
}
function validPoint(lat,lon,elevation){return [lat,lon,elevation].every(Number.isFinite)&&Math.abs(lat)<=90&&Math.abs(lon)<=180}
// An explicit trace P0000 is less than a measurable hundredth, not exact
// zero. A maintenance or rejected precipitation remark cannot certify an
// exact amount even when NWS converts the numeric field to zero.
export function primaryRawUnsuitable(features,p){
 return (features||[]).some(row=>{
  const f=row?.properties,t=Date.parse(f?.timestamp),raw=f?.rawMessage;
  if(f?.station?.split('/').at(-1)!==p.station||!Number.isFinite(t)||Math.abs(t-p.valid_end)>600000||typeof raw!=='string'||!raw.trim())return false;
  return raw.trim().replace(/=$/,'').split(/\s+/).some(x=>x==='P0000'||x.includes('$')||['PNO','PWINO','FZRANO','COR','NIL'].includes(x)||/^P\/+/.test(x));
 });
}
export function matchStormGauge(features,prediction){
 if(!prediction||!Object.values(stormSkillStations).includes(prediction.station)||!validPoint(prediction.lat,prediction.lon,prediction.elevation)||!Number.isFinite(prediction.valid_end))return null;
 if(primaryRawUnsuitable(features,prediction))return null;
 const end=prediction.valid_end,candidates=[];
 for(const row of features||[]){
  const p=row?.properties,coords=row?.geometry?.coordinates,t=Date.parse(p?.timestamp);
  if(typeof p?.station!=='string'||p.station.split('/').at(-1)!==prediction.station)continue;
  if(!Array.isArray(coords)||coords.length<2||!coords.slice(0,2).every(Number.isFinite)||Math.abs(coords[0])>180||Math.abs(coords[1])>90||!Number.isFinite(t)||Math.abs(t-end)>10*60000)continue;
  const elevation=skillQuantity(p.elevation,{'wmoUnit:m':1/.3048,'wmoUnit:ft':1}),km=skillDistance(prediction.lat,prediction.lon,coords[1],coords[0]),ft=elevation===null?Infinity:Math.abs(elevation-prediction.elevation);
  if(!Number.isFinite(km)||!Number.isFinite(ft)||km>10||ft>300)continue;
  const amount=skillQuantity(p.precipitationLastHour,{'wmoUnit:mm':1/25.4,'wmoUnit:in':1,'wmoUnit:m':1000/25.4});
  if(amount===null)continue;
  // The NWS observation's timestamp identifies the report, not the
  // start/end of its precipitation accumulation. Keep the original field
  // and metadata, without fabricating an aligned interval.
  candidates.push({amount,at:t,km,ft,delta:Math.abs(t-end),observation:{id:row.id??p['@id']??null,station:p.station,timestamp:p.timestamp,quantity:p.precipitationLastHour,elevation:p.elevation,coordinates:coords.slice(0,2),rawMessage:p.rawMessage??null}});
 }
 candidates.sort((a,b)=>a.delta-b.delta);
 const a=candidates[0];if(!a||candidates.some(b=>b.delta===a.delta&&(b.amount!==a.amount||b.at!==a.at)))return null;
 return a;
}
export function stormSkillForecastRows(point,now){
 const station=stormSkillStations[point?.name],issued=Date.parse(point?.issuedAt),grid=Date.parse(point?.gridIssuedAt);
 if(!station||point.unavailable||point.comparison?.hourlyConflict||point.comparison?.hourlyRollback||point.archiveConstraint?.hourly||!Number.isFinite(issued)||issued>now||now-issued>12*skillHour||!validPoint(point.lat,point.lon,point.elevationFt))return [];
 const gridOK=Number.isFinite(grid)&&grid<=now&&now-grid<=12*skillHour&&!point.comparison?.gridConflict&&!point.comparison?.gridRollback&&!point.archiveConstraint?.grid;
 return skillLeads.flatMap(lead=>{
  const h=(point.hours||[]).find(h=>h.end-h.start===skillHour&&h.start>=now+lead*skillHour&&h.start<now+(lead+1)*skillHour);
  if(!h)return [];
  const pop=Number.isFinite(h.precipChance)&&h.precipChance>=0&&h.precipChance<=100?h.precipChance/100:null,qpf=gridOK&&Number.isFinite(h.precipAmountIn)&&h.precipAmountIn>=0?h.precipAmountIn:null;
  if(pop===null&&qpf===null)return [];
  return [{station,point:point.name,start:h.start,end:h.end,lead,issued,gridIssued:gridOK?grid:null,captured:now,pop,qpf,lat:point.lat,lon:point.lon,elevation:point.elevationFt}];
 });
}
// The existing hourly corridor sweep calls this once per eligible public point.
// A frozen pre-valid forecast cannot be overwritten by later revisions.
export async function captureStormForecastSkill(db,point,read,now=Date.now()){
 const station=stormSkillStations[point?.name];if(!db||!station)return {state:'not-due'};
 await skillSchema(db);
 const issue=Date.parse(point.issuedAt),gridIssue=Date.parse(point.gridIssuedAt);
 // Same-issue conflicts learned by later sweeps invalidate that product's
 // historical record; do not quietly retain the earlier contradictory value.
 if(Number.isFinite(issue)&&point.comparison?.hourlyConflict)await db.prepare("UPDATE storm_forecast_skill SET state='disputed' WHERE station=? AND issued=?").bind(station,issue).run();
 if(Number.isFinite(gridIssue)&&point.comparison?.gridConflict)await db.prepare("UPDATE storm_forecast_skill SET qpf=NULL,state=CASE WHEN pop IS NULL THEN 'disputed' ELSE state END WHERE station=? AND grid_issued=?").bind(station,gridIssue).run();
 const forecasts=stormSkillForecastRows(point,now);
 if(forecasts.length)await db.batch(forecasts.map(p=>db.prepare("INSERT OR IGNORE INTO storm_forecast_skill(station,point,valid_start,valid_end,lead,issued,grid_issued,captured,pop,qpf,lat,lon,elevation) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(p.station,p.point,p.start,p.end,p.lead,p.issued,p.gridIssued,p.captured,p.pop,p.qpf,p.lat,p.lon,p.elevation)));
 const verification=await scoreStormStation(db,station,read,now);
 const matched=verification.matched;
 // An absent measurement is missing, not no rain. Bound retention to 45 days.
 await db.batch([db.prepare("UPDATE storm_forecast_skill SET state='missing' WHERE station=? AND state='pending' AND valid_end<?").bind(station,now-48*skillHour),db.prepare("DELETE FROM storm_forecast_skill WHERE station=? AND valid_end<?").bind(station,now-45*skillDay),db.prepare("DELETE FROM storm_gauge_receipt WHERE station=? AND valid_start<?").bind(station,now-45*skillDay-skillHour)]);
 return {state:'ok',station,forecasts:forecasts.length,matched,verificationState:verification.state,primaryDisputed:verification.primaryDisputed,...(verification.focusedRecheck?{focusedRecheck:verification.focusedRecheck}:{})};
}
// NWS pagination links can contain only a cursor, dropping the initial
// start/end filter. Reattach the original documented query bounds on every
// page. Never declare partial/off-host/circular data complete.
export async function loadNWSStormGaugeWindow(station,from,to,read){
 if(!Object.values(stormSkillStations).includes(station)||![from,to].every(Number.isFinite)||from>to||to-from>49*skillHour)return {state:'source-unavailable',complete:false,features:[],pages:[]};
 const endpoint='https://api.weather.gov/stations/'+station+'/observations',params={start:new Date(from).toISOString(),end:new Date(to).toISOString(),limit:'500'};
 let url=endpoint+'?'+new URLSearchParams(params),complete=false,state='source-unavailable';
 const source=url,features=[],seen=new Set(),pages=[];let failure=null;
 try{for(let i=0;i<3;i++){
  if(seen.has(url)){state='source-incomplete';break}seen.add(url);
  const page=await read(url);
  if(!Array.isArray(page?.features)||page.features.length>500){state=state==='source-incomplete'||features.length?'source-incomplete':'source-unavailable';break}
  pages.push({url,rows:page.features.length});
  features.push(...page.features);
  // An unbounded/malformed reply is not evidence of complete coverage.
  if(page.features.some(f=>{const t=Date.parse(f?.properties?.timestamp);return !Number.isFinite(t)||t<from||t>to||f?.properties?.station?.split('/').at(-1)!==station})){state='source-incomplete';break}
  if(!page.pagination?.next){complete=true;state='complete';break}
  state='source-incomplete';
  const next=new URL(page.pagination.next,endpoint),cursor=next.searchParams.get('cursor');
  if(next.origin!=='https://api.weather.gov'||next.pathname!==new URL(endpoint).pathname||next.username||next.password||next.hash||!cursor||cursor.length>4096||next.searchParams.getAll('cursor').length!==1)break;
  url=endpoint+'?'+new URLSearchParams({...params,cursor});
 }}catch(error){
  state=state==='source-incomplete'||features.length?'source-incomplete':'source-unavailable';
  // A single focused recheck is allowed only for a known transient failure,
  // never a denial/rate limit or a malformed/incomplete source listing.
  const status=Number(error?.status??(/^Source returned (\d{3})$/.exec(error?.message||'')?.[1]));
  failure=[401,403,429,451].includes(status)?'access-denied':[500,502,503,504].includes(status)||['TimeoutError','AbortError','TypeError'].includes(error?.name)?'temporary-transport':'unclassified-transport';
 }
 return {state,complete,source,features,pages,...(failure?{failure}:{})};
}
// A null amount with quality Z means no quality check was applied, not a
// rejected measurement. NOAA MADIS surface QC notes:
// https://madis.ncep.noaa.gov/madis_sfc_qc_notes.shtml
// Never accept a non-null unqualified value or a null explicitly rejected or
// questioned value. Require the two alternate distributors as before.
export function primaryBlocksFallback(features,p){
 if(primaryRawUnsuitable(features,p))return true;
 return features.some(row=>{
  const f=row?.properties;if(typeof f?.station!=='string'||f.station.split('/').at(-1)!==p.station)return false;
  const t=Date.parse(f.timestamp);if(!Number.isFinite(t))return true;
  if(Math.abs(t-p.valid_end)>10*60000)return false;
  const q=f.precipitationLastHour;
  return q?.value!=null||q?.qualityControl&&!['V','C','Z'].includes(q.qualityControl);
 });
}
export function primaryRawDisagrees(features,p,m){
 const clean=s=>typeof s==='string'?s.trim().replace(/^METAR\s+/,'').replace(/=$/,'').trim().replace(/\s+/g,' '):'';
 return features.some(row=>{
  const f=row?.properties;
  if(f?.station?.split('/').at(-1)!==p.station||Date.parse(f.timestamp)!==m.at)return false;
  const raw=clean(f.rawMessage);return raw&&raw!==m.archive.raw;
 });
}
// Agreement with a fallback receipt requires the same physical observation,
// not just an equal number in a different ten-minute-offset hourly window.
// Retain the original alternate evidence on contradictory later publication.
export function compareAlternateStormGaugePrimary(features,p,receipt){
 const m=matchStormGauge(features,p);
 const rawDisagrees=primaryRawDisagrees(features,p,{at:p.actual_at,archive:receipt.archive});
 if(m){
  const reason=m.at!==p.actual_at?'Later NWS selected a different observation time':Math.abs(m.amount-p.actual)>1e-8?'Later NWS amount differs from the original match':rawDisagrees?'Later NWS raw report differs from the original alternate report':null;
  return {state:reason?'disputed':'agrees',at:m.at,amount:m.amount,...(reason?{reason}:{})};
 }
 const individual=features.flatMap(row=>{const v=matchStormGauge([row],p);return v?[v]:[]}).sort((a,b)=>a.delta-b.delta);
 if(individual.length>1&&individual.some(x=>x.delta===individual[0].delta&&(x.at!==individual[0].at||Math.abs(x.amount-individual[0].amount)>1e-8)))return {state:'disputed',at:null,amount:null,reason:'Equally close NWS observations disagree on amount or observation time'};
 if(primaryBlocksFallback(features,p)||rawDisagrees)return {state:'disputed',at:null,amount:null,reason:rawDisagrees?'Later NWS raw report differs from the original alternate report':'Later NWS reports rejected, trace or unusable measurement evidence'};
 return {state:'no-usable-observation',at:null,amount:null};
}
// Prior releases stored amount-only agreement. The two original timestamps
// and amounts are already durable evidence. Correct only explicit mismatches,
// atomically, even for a match beyond the normal 48-hour recheck window.
async function repairStoredAlternateComparisons(db){
 const mismatch="r.primary_at IS NOT NULL AND r.primary_at<>f.actual_at OR r.primary_amount IS NOT NULL AND abs(r.primary_amount-f.actual)>1e-8";
 await db.batch([
  db.prepare("UPDATE storm_forecast_skill SET state='disputed' WHERE (station,valid_start,lead) IN (SELECT r.station,r.valid_start,r.lead FROM storm_gauge_receipt r JOIN storm_forecast_skill f ON f.station=r.station AND f.valid_start=r.valid_start AND f.lead=r.lead WHERE f.state='matched' AND r.source='iem-awc' AND r.primary_state='agrees' AND ("+mismatch+"))").bind(),
  db.prepare("UPDATE storm_gauge_receipt AS r SET primary_state='disputed',payload=json_set(payload,'$.primaryDispute',CASE WHEN primary_at IS NOT NULL AND primary_at<>(SELECT actual_at FROM storm_forecast_skill f WHERE f.station=r.station AND f.valid_start=r.valid_start AND f.lead=r.lead) THEN 'Later NWS selected a different observation time' ELSE 'Later NWS amount differs from the original match' END) WHERE r.source='iem-awc' AND r.primary_state='agrees' AND EXISTS (SELECT 1 FROM storm_forecast_skill f WHERE f.station=r.station AND f.valid_start=r.valid_start AND f.lead=r.lead AND f.state='disputed' AND ("+mismatch+"))").bind()
 ]);
}
// A matched primary receipt is frozen evidence, not a license to retain a
// score after the publisher revises the amount, selected clock, or quality.
// Missing/temporarily unavailable records alone do not prove a contradiction.
export function directStormGaugeDispute(features,p){
 const window=(features||[]).filter(row=>row?.properties?.station?.split('/').at(-1)===p.station&&Math.abs(Date.parse(row.properties.timestamp)-p.valid_end)<=600000);
 const raw=window.filter(row=>primaryRawUnsuitable([row],p)).map(row=>({at:row.properties.timestamp,raw:row.properties.rawMessage}));
 if(raw.length)return {reason:'Trace or maintenance/quality remark contradicts exact amount',raw};
 const m=matchStormGauge(window,p);
 if(m&&(Math.abs(m.amount-p.actual)>1e-8||m.at!==p.actual_at))return {reason:Math.abs(m.amount-p.actual)>1e-8?'Later NWS amount differs from the original match':'Later NWS selected a different observation time',amount:m.amount,at:m.at};
 const individual=window.flatMap(row=>{const v=matchStormGauge([row],p);return v?[v]:[]}).sort((a,b)=>a.delta-b.delta);
 if(individual.length>1&&individual.some(x=>x.delta===individual[0].delta&&(x.at!==individual[0].at||Math.abs(x.amount-individual[0].amount)>1e-8)))return {reason:'Equally close NWS observations disagree on amount or observation time',candidates:individual.filter(x=>x.delta===individual[0].delta).map(x=>({amount:x.amount,at:x.at}))};
 const rejected=window.filter(row=>Date.parse(row.properties.timestamp)===p.actual_at&&primaryBlocksFallback([row],p)&&!matchStormGauge([row],p));
 if(rejected.length)return {reason:'Previously matched NWS observation now has rejected or unusable measurement evidence',observations:rejected.map(row=>({at:row.properties.timestamp,quantity:row.properties.precipitationLastHour,raw:row.properties.rawMessage}))};
 return null;
}
// The two fallback distributions share a global request budget. Persist the
// next eligible check across stations and worker isolates; repeated provider
// rate limits lengthen the pause rather than retrying every five minutes.
function alternateRetryAfter(value,now){
 if(typeof value!=='string'||!value.trim())return 0;
 if(/^\d+$/.test(value.trim())){const seconds=Number(value);return Number.isSafeInteger(seconds)&&seconds<=Math.floor((8640000000000000-now)/1000)?now+seconds*1000:0}
 const at=Date.parse(value);return Number.isFinite(at)&&at>now?at:0;
}
function alternateBackoff(last,status,now){
 let previous={};try{previous=JSON.parse(last?.details||'{}')}catch{}
 const streak=last?.state==='rate-limited'?Math.min(5,Math.max(1,Number.isInteger(previous.rateLimitStreak)?previous.rateLimitStreak:1)+1):1;
 const provider=Math.max(0,...Object.values(status||{}).filter(x=>x.status===429).map(x=>alternateRetryAfter(x.retryAfter,now)));
 return {rateLimitStreak:streak,retryNotBefore:Math.max(now+Math.min(60,5*2**(streak-1))*60000,provider)};
}
async function scoreStormStation(db,station,read,now,readAlternateText){
 const pending=(await db.prepare("SELECT * FROM storm_forecast_skill WHERE station=? AND state='pending' AND valid_end<=? AND valid_end>=? ORDER BY valid_end,lead LIMIT 294").bind(station,now-10*60000,now-48*skillHour).all()).results||[];
 // Existing hourly point sweeps also recheck alternate matches when the primary
 // distribution later becomes available. A disagreement withdraws that score.
 const rechecking=(await db.prepare("SELECT f.*,r.primary_state AS receipt_primary_state,r.payload AS receipt_payload,r.source AS receipt_source FROM storm_forecast_skill f LEFT JOIN storm_gauge_receipt r ON r.station=f.station AND r.valid_start=f.valid_start AND r.lead=f.lead WHERE f.station=? AND f.state='matched' AND (r.primary_state IS NULL OR r.primary_state='agrees') AND f.valid_end>=? ORDER BY f.valid_end,f.lead LIMIT 294").bind(station,now-48*skillHour).all()).results||[];
 const all=[...pending,...rechecking];
 let matched=0,state='not-due',alternateState=null,alternateMatched=0,primaryCorroborated=0,primaryDisputed=0,alternateCheck=null,focusedRecheck=null;
 if(all.length){
  const from=Math.min(...all.map(p=>p.valid_end))-10*60000,to=Math.min(now,Math.max(...all.map(p=>p.valid_end))+10*60000);
  const primary=await loadNWSStormGaugeWindow(station,from,to,read),{features,complete}=primary;
  state=primary.state;
  let recheckPrimary=primary,recheckRows=rechecking;
  // A broad time-range request can fail temporarily while a much smaller
  // exact observation window remains readable. Protect the newest already
  // scored window first. Do not combine partial broad data with the focused
  // response, score new pending forecasts from it, or retry an access denial.
  if(!complete&&state==='source-unavailable'&&primary.failure==='temporary-transport'&&primary.pages.length===0&&rechecking.length&&to-from>20*60000){
   const end=Math.max(...rechecking.map(p=>p.valid_end)),start=end-10*60000,finish=Math.min(now,end+10*60000);
   recheckRows=rechecking.filter(p=>p.valid_end===end);
   recheckPrimary=await loadNWSStormGaugeWindow(station,start,finish,read);
   focusedRecheck={validEnd:end,from:start,to:finish,state:recheckPrimary.state,complete:recheckPrimary.complete,pages:recheckPrimary.pages.length,priorMatched:recheckRows.length,...(recheckPrimary.failure?{failure:recheckPrimary.failure}:{})};
  }
  const matches=complete?pending.flatMap(p=>{const m=matchStormGauge(features,p);return m?[{p,m,source:'nws'}]:[]}):[];
  const primaryKeys=new Set(matches.map(({p})=>p.valid_start+':'+p.lead));
  // A genuinely missing primary reading may be recovered only via the
  // explicit numeric archive amount and matching NOAA routine METAR. Do not
  // replace a conflicting, invalid or truncated primary observation.
  const candidates=pending.filter(p=>!primaryKeys.has(p.valid_start+':'+p.lead)&&!primaryBlocksFallback(features,p));
  if(readAlternateText&&candidates.length&&(complete||state==='source-unavailable')&&matches.length<24){
   const start=Math.min(...candidates.map(p=>p.valid_end))-10*60000,end=Math.min(now,Math.max(...candidates.map(p=>p.valid_end))+10*60000);
   // One bounded alternate request pair per minute across all stations.
   // The atomic claim enforces the persisted pause even when a second
   // invocation read the last receipt just before the first one finished.
   const last=await db.prepare("SELECT checked,state,details FROM storm_gauge_alternate_check ORDER BY checked DESC LIMIT 1").bind().first();
   {
    const claim=await db.prepare("INSERT INTO storm_gauge_alternate_check(station,checked,state,details) SELECT ?,?,'checking','{}' WHERE NOT EXISTS (SELECT 1 FROM storm_gauge_alternate_check WHERE checked>? OR (state='rate-limited' AND MAX(checked+300000,COALESCE(json_extract(details,'$.retryNotBefore'),0))>?)) ON CONFLICT(station) DO UPDATE SET checked=excluded.checked,state=excluded.state,details=excluded.details").bind(station,now,now-60000,now).run();
    if(!claim.meta?.changes)alternateState='rate-limited-wait';
    else{
     const alt=await loadAlternateStormGauge(station,start,end,read,readAlternateText);
     alternateCheck={sources:alt.sources,sourceStatus:alt.sourceStatus};
     alternateState=Object.values(alt.sourceStatus||{}).some(x=>x.status===429)?'rate-limited':alt.state;
     if(alternateState==='rate-limited')Object.assign(alternateCheck,alternateBackoff(last,alt.sourceStatus,now));
     if(alt.state==='available'){
      for(const p of candidates){const m=matchAlternateStormGauge(alt.archive,alt.aviation,p);if(m&&!primaryRawDisagrees(features,p,m))matches.push({p,m,source:'iem-awc',receipt:{source:'iem-awc',sources:alt.sources,sourceStatus:alt.sourceStatus,checkedAt:new Date(now).toISOString(),primaryState:complete?'no-usable-observation':state,primaryPages:primary.pages,archive:m.archive,aviation:m.aviation,sharedInstrument:true}})}
      alternateState=matches.some(x=>x.source==='iem-awc')?'candidate':'no-usable-observation';
     }
    }
   }
  }
  const selected=matches.slice(0,24);
  if(selected.length){
   const writes=selected.flatMap(({p,m,source,receipt})=>{
    const updates=[];
    // Receipt insert and forecast state change are in one atomic batch; the
    // pending predicate prevents a concurrent invocation misattributing a match.
    const saved={...(receipt||{source:'nws',checkedAt:new Date(now).toISOString(),sourcePages:primary.pages,observation:m.observation}),intervalEvidence:'unverified',accumulationStart:null,accumulationEnd:null,reportOffsetMs:m.at-p.valid_end};
    updates.push(db.prepare("INSERT OR IGNORE INTO storm_gauge_receipt(station,valid_start,lead,source,payload) SELECT station,valid_start,lead,?,? FROM storm_forecast_skill WHERE station=? AND valid_start=? AND lead=? AND state='pending'").bind(source,JSON.stringify(saved),p.station,p.valid_start,p.lead));
    updates.push(db.prepare("UPDATE storm_forecast_skill SET state='matched',actual=?,actual_at=?,match_km=?,match_ft=? WHERE station=? AND valid_start=? AND lead=? AND state='pending'").bind(m.amount,m.at,m.km,m.ft,p.station,p.valid_start,p.lead));
    return updates;
   });
   const results=await db.batch(writes);let i=0;
   for(const x of selected){i++;const changed=Number(results[i++]?.meta?.changes||0);matched+=changed;if(x.source==='iem-awc')alternateMatched+=changed}
  }
  if(alternateMatched)alternateState='matched';
  if(alternateCheck)await db.prepare("UPDATE storm_gauge_alternate_check SET state=?,details=? WHERE station=? AND checked=?").bind(alternateState,JSON.stringify(alternateCheck),station,now).run();
  if(matched)state='matched';else if(selected.length)state='concurrent-update';else if(complete)state='no-usable-observation';
  // An eventual valid primary report agrees or disagrees with the alternate
  // receipt's amount. Do not replace frozen forecast or original evidence.
  if(recheckPrimary.complete&&recheckRows.length){
   const recheckFeatures=recheckPrimary.features;
   const directDisputes=recheckRows.filter(p=>p.receipt_source!=='iem-awc').flatMap(p=>{const dispute=directStormGaugeDispute(recheckFeatures,p);return dispute?[{p,dispute}]:[]}).slice(0,24);
   if(directDisputes.length){
    const changes=await db.batch(directDisputes.flatMap(({p,dispute})=>[
     db.prepare("INSERT INTO storm_gauge_receipt(station,valid_start,lead,source,payload,primary_state,primary_at,primary_amount) SELECT station,valid_start,lead,?,?, 'disputed',?,? FROM storm_forecast_skill WHERE station=? AND valid_start=? AND lead=? AND state='matched' ON CONFLICT(station,valid_start,lead) DO UPDATE SET payload=json_patch(storm_gauge_receipt.payload,excluded.payload),primary_state='disputed',primary_at=excluded.primary_at,primary_amount=excluded.primary_amount WHERE storm_gauge_receipt.source='nws'").bind('nws',JSON.stringify({source:'nws',disputeCheckedAt:new Date(now).toISOString(),primaryPages:recheckPrimary.pages,original:{amount:p.actual,at:p.actual_at,km:p.match_km,ft:p.match_ft},...dispute}),dispute.at??null,dispute.amount??null,p.station,p.valid_start,p.lead),
     db.prepare("UPDATE storm_forecast_skill SET state='disputed' WHERE station=? AND valid_start=? AND lead=? AND state='matched'").bind(p.station,p.valid_start,p.lead)
    ]));
    primaryDisputed+=changes.filter((_,i)=>i%2===1).reduce((n,x)=>n+Number(x.meta?.changes||0),0);
   }
   const comparisons=recheckRows.filter(p=>p.receipt_source==='iem-awc').flatMap(p=>{
    const comparison=compareAlternateStormGaugePrimary(recheckFeatures,p,JSON.parse(p.receipt_payload));
    if(comparison.state==='no-usable-observation'||comparison.state==='agrees'&&p.receipt_primary_state==='agrees')return [];
    return [{p,comparison,agrees:comparison.state==='agrees'}];
   }).slice(0,24);
   if(comparisons.length){
    const changes=await db.batch(comparisons.flatMap(({p,comparison,agrees})=>[
     db.prepare("UPDATE storm_gauge_receipt SET primary_state=?,primary_at=?,primary_amount=?,payload=CASE WHEN ? IS NULL THEN payload ELSE json_set(payload,'$.primaryDispute',?) END WHERE station=? AND valid_start=? AND lead=? AND (primary_state IS NULL OR primary_state='agrees')").bind(comparison.state,comparison.at,comparison.amount,comparison.reason??null,comparison.reason??null,p.station,p.valid_start,p.lead),
     ...(agrees?[]:[db.prepare("UPDATE storm_forecast_skill SET state='disputed' WHERE station=? AND valid_start=? AND lead=? AND state='matched'").bind(p.station,p.valid_start,p.lead)])
    ]));
    let i=0;for(const x of comparisons){const changed=Number(changes[i++]?.meta?.changes||0);if(x.agrees)primaryCorroborated+=changed;else{primaryDisputed+=changed;i++}}
   }
  }
 }
 // A matched-only reconciliation consumes the same scheduled budget and
 // must advance the station check clock even when no new score is added.
 // A complete listing can establish a correction; it cannot make a missing
 // prior observation a new positive match.
 if(!pending.length&&rechecking.length&&state==='no-usable-observation')state=primaryDisputed?'prior-observation-disputed':'prior-observation-check-complete';
 if(all.length)await db.prepare("INSERT INTO storm_gauge_check(station,checked,state,matched) VALUES(?,?,?,?) ON CONFLICT(station) DO UPDATE SET checked=excluded.checked,state=excluded.state,matched=excluded.matched WHERE excluded.checked>=storm_gauge_check.checked").bind(station,now,state,matched).run();
 return {state,station,matched,due:pending.length,alternateState,alternateMatched,primaryCorroborated,primaryDisputed,...(focusedRecheck?{focusedRecheck}:{})};
}
export async function verifyDueStormForecastSkill(db,read,now=Date.now(),readAlternateText){
 if(!db)return {state:'unavailable'};await skillSchema(db);
 await repairStoredAlternateComparisons(db);
 // At most one extra station per scheduled cycle, with fair retries. Recent
 // scored observations need the same correction check even when the station
 // has no due pending forecast; otherwise a trace/revised amount can stay
 // in the score until the next forecast capture. Preserve the 12-minute
 // station check floor, 48-hour window, and one-station budget.
 // Alternate distribution is still only queried for due pending candidates.
 const due=await db.prepare("SELECT s.station FROM storm_forecast_skill s LEFT JOIN storm_gauge_check c ON c.station=s.station LEFT JOIN storm_gauge_receipt r ON r.station=s.station AND r.valid_start=s.valid_start AND r.lead=s.lead WHERE (s.state='pending' OR (s.state='matched' AND (r.primary_state IS NULL OR r.primary_state='agrees'))) AND s.valid_end<=? AND s.valid_end>=? AND (c.checked IS NULL OR c.checked<=?) GROUP BY s.station ORDER BY COALESCE(MAX(c.checked),0),MIN(s.valid_end),s.station LIMIT 1").bind(now-10*60000,now-48*skillHour,now-12*60000).first();
 await db.prepare("UPDATE storm_forecast_skill SET state='missing' WHERE state='pending' AND valid_end<?").bind(now-48*skillHour).run();
 return due?scoreStormStation(db,due.station,read,now,readAlternateText):{state:'not-due'};
}
// The supported NWS/METAR distributors do not prove the accumulation
// interval. Even an exact report timestamp is not sufficient. Retain legacy
// nearest-report associations and the frozen forecasts, but publish no
// exact-hour scores until an independently documented accumulation source
// is implemented. The existing SQL state remains only an association.
export async function readStormForecastSkill(db,now=Date.now()){
 const empty={state:'collecting',asOf:new Date(now).toISOString(),stationCount:0,stations:Object.keys(stormSkillStations),leads:[],calibration:[],windowDays:30,verification:null,matchedRecords:[],pendingExamples:[],scoreBasis:'exact-interval-required',exactMatched:0,approximateMatched:0};
 if(!db)return {...empty,state:'unavailable'};
 try{
  // Public forecast points only; no user/device locations or private watches.
  const publicPairs=Object.entries(stormSkillStations).map(([point,station])=>"(station='"+station+"' AND point='"+point+"')").join(" OR ");
  const where="valid_end>=? AND captured<valid_start AND issued<=captured AND valid_end-valid_start=3600000 AND ("+publicPairs+")",since=now-30*skillDay;
  const rows=(await db.prepare("SELECT lead,COUNT(*) AS captured,SUM(CASE WHEN state='pending' THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN state='matched' THEN 1 ELSE 0 END) AS matched,SUM(CASE WHEN state='missing' THEN 1 ELSE 0 END) AS missing,SUM(CASE WHEN state='disputed' THEN 1 ELSE 0 END) AS disputed FROM storm_forecast_skill WHERE "+where+" GROUP BY lead ORDER BY lead").bind(since).all()).results||[];
  // "matched" is the legacy association count, not an exact-hour score.
  // No implemented source has interval proof: do not run score arithmetic
  // on a timestamp proxy or retrospectively certify historical records.
  const leads=rows.map(r=>({...r,approximateMatched:r.matched,exactMatched:0,pop_n:0,qpf_n:0,brier:null,mae:null,bias:null,forecast_mean:null,actual_mean:null}));
  const calibration=[];
  const stationRows=(await db.prepare("SELECT station,point,COUNT(*) AS captured,SUM(CASE WHEN state='pending' THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN state='matched' THEN 1 ELSE 0 END) AS matched,MAX(captured) AS last_capture,MAX(CASE WHEN state='matched' THEN actual_at END) AS last_observation FROM storm_forecast_skill WHERE "+where+" GROUP BY station,point ORDER BY point").bind(since).all()).results||[];
  const verification=await db.prepare("SELECT COUNT(*) AS captured,SUM(CASE WHEN state='pending' AND valid_end<=? AND valid_end>=? THEN 1 ELSE 0 END) AS due,SUM(CASE WHEN state='pending' AND valid_end>? THEN 1 ELSE 0 END) AS notYetDue,SUM(CASE WHEN state='pending' AND valid_end<? THEN 1 ELSE 0 END) AS expiredPending,MIN(CASE WHEN state='pending' AND valid_end>? THEN valid_end+600000 END) AS nextEligibleAt,MAX(captured) AS lastCaptureAt FROM storm_forecast_skill WHERE "+where).bind(now-600000,now-48*skillHour,now-600000,now-48*skillHour,now-600000,since).first();
  let matchedRecords=(await db.prepare("SELECT station,point,valid_start,valid_end,lead,issued,grid_issued,captured,pop,qpf,actual,actual_at,match_km,match_ft,lat,lon,elevation FROM storm_forecast_skill WHERE "+where+" AND state='matched' AND actual IS NOT NULL AND actual>=0 AND abs(actual_at-valid_end)<=600000 AND match_km BETWEEN 0 AND 10 AND match_ft BETWEEN 0 AND 300 AND (pop IS NOT NULL OR qpf IS NOT NULL) ORDER BY actual_at DESC,station,lead LIMIT 20").bind(since).all()).results||[];
  // Legacy matches used the NWS observation endpoint. Alternate receipts
  // are atomically stored alongside each new match, with explicit provenance.
  let alternateReceipts=[],disputedObservations=[];
  try{
   const rec=(await db.prepare("SELECT r.* FROM storm_gauge_receipt r JOIN storm_forecast_skill f ON f.station=r.station AND f.valid_start=r.valid_start AND f.lead=r.lead WHERE f.state='matched' AND f.valid_end>=? AND f.captured<f.valid_start AND f.issued<=f.captured AND f.valid_end-f.valid_start=3600000 AND f.actual IS NOT NULL AND f.actual>=0 AND abs(f.actual_at-f.valid_end)<=600000 AND f.match_km BETWEEN 0 AND 10 AND f.match_ft BETWEEN 0 AND 300 AND (f.pop IS NOT NULL OR f.qpf IS NOT NULL) AND ("+publicPairs.replace(/\bstation=/g,'f.station=').replace(/\bpoint=/g,'f.point=')+") ORDER BY f.actual_at DESC,f.station,f.lead LIMIT 20").bind(since).all()).results||[];
   alternateReceipts=rec;
   disputedObservations=(await db.prepare("SELECT r.station,r.valid_start,r.lead,r.source,r.primary_state,r.primary_at,r.primary_amount,r.payload,f.actual AS original_amount,f.actual AS alternate_amount FROM storm_gauge_receipt r JOIN storm_forecast_skill f ON f.station=r.station AND f.valid_start=r.valid_start AND f.lead=r.lead WHERE f.state='disputed' AND r.primary_state='disputed' AND f.valid_end>=? AND ("+publicPairs.replace(/\bstation=/g,'f.station=').replace(/\bpoint=/g,'f.point=')+") ORDER BY f.valid_end DESC LIMIT 20").bind(since).all()).results||[];
  }catch(e){if(!/no such table/i.test(String(e)))throw e}
  matchedRecords=matchedRecords.map(p=>{const r=alternateReceipts.find(x=>x.station===p.station&&x.valid_start===p.valid_start&&x.lead===p.lead);return {...p,intervalEvidence:'unverified',accumulationStart:null,accumulationEnd:null,reportOffsetMs:p.actual_at-p.valid_end,scoreEligible:false,observationSource:r?.source||'nws',observationReceipt:r?{...JSON.parse(r.payload),primaryComparison:r.primary_state?{state:r.primary_state,at:r.primary_at,amount:r.primary_amount}:null}:null}});
  disputedObservations=disputedObservations.map(({payload,...r})=>({...r,observationReceipt:JSON.parse(payload)}));
  // Show one oldest frozen pending receipt per public station, so a backlog
  // from one station does not hide all other station receipts.
  const receiptFields="station,point,valid_start,valid_end,lead,issued,grid_issued,captured,pop,qpf,lat,lon,elevation";
  const pendingExamples=(await db.prepare("SELECT "+receiptFields+",valid_end+600000 AS eligible_at FROM (SELECT "+receiptFields+",ROW_NUMBER() OVER (PARTITION BY station ORDER BY valid_end,lead) AS station_rank FROM storm_forecast_skill WHERE "+where+" AND state='pending') WHERE station_rank=1 ORDER BY valid_end,station,lead LIMIT 7").bind(since).all()).results||[];
  let alternateChecks=[];try{alternateChecks=(await db.prepare('SELECT station,checked,state,details FROM storm_gauge_alternate_check ORDER BY station').bind().all()).results||[];alternateChecks=alternateChecks.filter(x=>Object.values(stormSkillStations).includes(x.station)).map(({details,...x})=>({...x,...JSON.parse(details)}))}catch(e){if(!/no such table/i.test(String(e)))throw e}
  let stationChecks=[];try{stationChecks=(await db.prepare('SELECT station,checked,state,matched FROM storm_gauge_check ORDER BY station').bind().all()).results||[]}catch{}
  return {...empty,stationChecks,alternateChecks,state:rows.some(r=>r.matched>0)?'observations-unqualified':rows.length?'collecting':'no-evidence',stationCount:stationRows.filter(r=>r.matched>0).length,approximateMatched:leads.reduce((n,r)=>n+r.approximateMatched,0),leads,calibration,stationRows:stationRows.map(r=>({...r,approximateMatched:r.matched,exactMatched:0})),verification,matchedRecords,pendingExamples,disputedObservations};
 }catch(e){return /no such table/i.test(String(e))?empty:{...empty,state:'unavailable'}}
}
