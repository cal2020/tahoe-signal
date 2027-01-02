import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
import {pathToFileURL} from 'node:url';
import {hourlyRoadSigns} from '../worker/road-evidence.js';
import {qualifyNevadaMonitorReceipt} from '../worker/nevada-monitor-receipt.js';
import {currentSweepSnowAlerts,forecastPoints,sweepZoneExpansion} from '../worker/forecast-history.js';

const ORIGIN=PUBLIC_ORIGIN;
const AREAS=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
const BANDS=['base','mid','upper'];
const OFFICES=['REV','STO','MTR'];
const ROADS=['80','50','88','89','267','28','nv:I-80','nv:US-50','nv:SR-431','nv:SR-207','nv:SR-28','nv:I-580','nv:SR-88','return:80','return:50'];
const asArray=v=>Array.isArray(v)?v:[];
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
const fresh=(at,now,max)=>!!date(at)&&Date.parse(at)<=now+60000&&now-Date.parse(at)<=max;
const stateName=(v,allowed)=>allowed.includes(v)?v:'unknown';
const states=['reported','stale','not-reported','time-unverified','missing','unavailable','partial','disputed','ok'];
const unique=(rows,match)=>{const hits=asArray(rows).filter(match);return {row:hits.length===1?hits[0]:null,reason:hits.length>1?'duplicate':hits.length===0?'missing':null}};
const counts=v=>Number.isInteger(v?.open)&&Number.isInteger(v?.total)&&v.total>0&&v.open>=0&&v.open<=v.total;
function reportState(rows,id,checkedAt,maxAge){
 const {row,reason}=unique(rows,r=>r?.id===id);
 if(reason)return {state:reason,issuedAt:null};
 const issue=date(row.issuedAt),observed=date(row.observedAt),at=Date.parse(checkedAt);
 const result={state:stateName(row.state,states),issuedAt:issue,observedAt:observed};
 if(row.state!=='reported')return result;
 if(!issue||!observed||!fresh(observed,at,600000)||Date.parse(issue)>Date.parse(observed)+60000||Date.parse(observed)-Date.parse(issue)>maxAge)return {...result,state:'time-unverified'};
 return result;
}
// This is the complete six-area / 18-target archive receipt check, not a
// numerical agreement check with every official agency/station. Never print
// the private archive, report bodies or URLs supplied by an upstream payload.
// Keep the already-recorded schedule's source receipts separate from the
// public endpoint's later foreground read. These clocks and listing states
// diagnose missing coverage; they are not evidence of an open road.
function scheduledChpReceipt(c,run,receiptFresh,now){
 const roster=['TKCC','SACC','GGCC','STCC'];
 const at=date(c?.retrievedAt),finished=date(run?.finished);
 const current=receiptFresh&&fresh(finished,now,600000)&&fresh(at,Date.parse(finished),600000);
 const reason=v=>{
  if(typeof v!=='string')return null;
  if(/^CHP HTTP [45]\d\d$/.test(v))return 'http-status';
  if(/^Stale (Age|Date|Last-Modified) header$/.test(v)||v==='Stale or invalid CHP response time')return 'response-clock';
  if(/^Invalid (Age|Date|Last-Modified) header$/.test(v)||v==='Missing response time headers')return 'response-clock';
  const reasons={
   'Unrecognized CHP list':'unrecognized-listing','No verifiable CHP rows':'unverified-listing',
   'Some CHP rows could not be verified':'partial-listing','Some dispatch rows could not be verified':'partial-listing',
   'No verified scoped XML dispatch centers':'unverified-roster','Unrecognized dispatch XML':'unrecognized-listing',
   'Oversize dispatch XML':'oversize-listing','Oversize QuickMap response':'oversize-listing',
   'Official dispatch access refused; mobile not requested':'dispatch-access-refused',
   'CHP request failed':'request-failed','Fresh mobile and dispatch listings differ; unmatched incidents retained':'listing-conflict',
   'Conflicting duplicate CHP ticket records; affected status withheld':'duplicate-ticket-conflict',
   'Additional scoped QuickMap listing not verified by dispatch':'map-only-listing',
   'Same CHP ticket has differing source details; impacts unverified':'ticket-conflict',
   'Same CHP ticket listed without verified road scope in another presentation':'ticket-scope-unverified'
  };
  return Object.hasOwn(reasons,v)?reasons[v]:null;
 };
 const read=x=>{
  if(!x||typeof x!=='object')return null;
  const checkedAt=date(x.checkedAt),responseDate=date(x.responseDate),lastModified=date(x.lastModified);
  const ageSeconds=Number.isSafeInteger(x.ageSeconds)&&x.ageSeconds>=0?x.ageSeconds:null;
  const localClock=current&&fresh(checkedAt,Date.parse(at),60000);
  const providerClocks=[responseDate,lastModified].filter(Boolean);
  const providerClockValid=providerClocks.length>0&&(x.responseDate==null||!!responseDate)&&(x.lastModified==null||!!lastModified)&&providerClocks.every(v=>Date.parse(v)<=Date.parse(checkedAt)+300000&&Date.parse(checkedAt)-Date.parse(v)<=900000)&&!(ageSeconds>900)&&(x.ageSeconds==null||ageSeconds!==null);
  // Complete statewide listing accounting is an independent diagnostic;
  // never use a parsed count to establish scoped incident clearance.
  const bounded=n=>Number.isSafeInteger(n)&&n>=0&&n<=5000;
  const inventory=bounded(x.listed)&&bounded(x.count)&&bounded(x.rejected)&&x.count+x.rejected===x.listed?{listed:x.listed,parsed:x.count,rejected:x.rejected}:null;
  return {...(inventory?{inventory}:{}),state:stateName(x.state,['read','complete','partial','unverified','unavailable','stale','unknown']),timeState:stateName(x.timeState,['checked','stale','unverified']),receiptClock:!localClock?'time-unverified':x.timeState==='stale'?'stale':x.timeState==='checked'&&providerClockValid?'checked':'unverified',checkedAt,responseDate,lastModified,ageSeconds,
   reason:reason(x.reason)||reason(x.timeReason),transportFailure:['http-status','timeout','aborted','network-error'].includes(x.transportFailure)?x.transportFailure:null,httpStatus:Number.isInteger(x.httpStatus)&&x.httpStatus>=400&&x.httpStatus<=599?x.httpStatus:null,attempts:Number.isInteger(x.attempts)&&x.attempts>=1&&x.attempts<=2?x.attempts:null};
 };
 const centers=roster.map(center=>{
  const {row,reason:missing}=unique(c?.coverage,x=>x?.center===center);
  if(missing)return {center,status:missing,sourceMode:'unknown',reason:null,mobileStatus:'not-recorded',mobile:null};
  return {center,status:stateName(row.status,['ok','partial','unknown']),sourceMode:row.sourceMode==='dispatch XML'?'dispatch XML':row.mobileCheck?'mobile':'unknown',reason:reason(row.reason),
   mobileStatus:row.mobileCheck?stateName(row.mobileStatus??(row.sourceMode==='dispatch XML'?null:row.status),['ok','partial','unknown']):'not-recorded',mobileReason:reason(row.mobileReason),mobile:read(row.mobileCheck)};
 });
 const dispatch=read(c?.dispatchCheck),first=read(c?.dispatchCheck?.firstAttempt);
 if(dispatch?.attempts===2&&first&&['timeout','aborted','network-error'].includes(first.transportFailure)&&first.checkedAt&&dispatch.checkedAt&&Date.parse(first.checkedAt)<=Date.parse(dispatch.checkedAt)&&Date.parse(dispatch.checkedAt)-Date.parse(first.checkedAt)<=30000)dispatch.firstAttempt=first;
 return {state:!c?'not-recorded':current?'current-receipt':'time-unverified',retrievedAt:at,finishedAt:finished,centers,dispatch,quickMap:read(c?.quickMapCheck)};
}
export function stormWatchReceiptCoverage(body,now=Date.now()){
 const h=body?.hourly,f=body?.forecastSweep,r=body?.lastRun;
 const receiptFresh=fresh(body?.retrievedAt,now,600000);
 const hourFresh=receiptFresh&&fresh(h?.checkedAt,now,75*60000)&&!!date(h?.slot)&&Date.parse(h.slot)%3600000===0&&Date.parse(h.checkedAt)>=Date.parse(h.slot)&&Date.parse(h.checkedAt)-Date.parse(h.slot)<2*3600000;
 const previousHour=hourFresh&&!!date(h?.comparison?.previousSlot)&&Date.parse(h.slot)-Date.parse(h.comparison.previousSlot)===3600000;
 const areas=AREAS.map(id=>{
  const snow=reportState(h?.snow,id,h?.checkedAt,12*3600000);
  const lift=reportState(h?.lifts,id,h?.checkedAt,2*3600000);
  const sr=unique(h?.snow,x=>x?.id===id).row,lr=unique(h?.lifts,x=>x?.id===id).row;
  const comparison=unique(h?.comparison?.rows,x=>x?.id===id).row;
  if(snow.state==='reported'){
   if(sr.previousDay)snow.state='previous-day';
   else if(sr.sameStampConflict||sr.writtenDifference||sr.writtenConflict||comparison?.snowDisputed||comparison?.snowRollback||asArray(comparison?.snowChanges).some(x=>x?.kind==='disputed'))snow.state='disputed';
   else if(sr.alternateSnowIncomplete)snow.state='partial';
  }
  if(lift.state==='reported'&&(lr.sameStampConflict||lr.relayLiftConflicts?.length||comparison?.liftDisputed||comparison?.liftRollback))lift.state='disputed';
  if(lift.state==='reported'&&!counts(lr.lifts))lift.state='not-reported';
  if(!hourFresh){if(snow.state==='reported')snow.state='stale';if(lift.state==='reported')lift.state='stale'}
  return {id,snow,lift,terrain:lift.state==='reported'&&counts(lr?.trails)&&!lr.terrainDisputed&&!comparison?.terrainDisputed?'reported':'unverified',
   comparison:previousHour&&comparison?.snowComplete===true&&comparison?.liftComplete===true&&comparison?.terrainComplete===true&&snow.state==='reported'&&lift.state==='reported'?'compared':'unverified'};
 });
 const warningReasons=['cached-point-zone','point-listing-unverified','active-warning-access-refused','zone-scope-unverified','zone-history-unresolved','zone-history-incomplete','zone-history-unavailable','zone-listing-unverified','point-zone-unverified','warning-clock-unverified','warning-scope-conflict','same-issue-warning-conflict','warning-parse-unverified','text-warning-not-in-active-list','expired-text-warning-context'];
 const warningCheck=c=>{
  if(!c||!Array.isArray(c.reasons))return null;
  const attempt=k=>{
   const x=c[k];
   if(!x||!['read','unavailable','invalid-listing'].includes(x.state)||!Array.isArray(x.attempts)||x.attempts.length<1||x.attempts.length>2)return null;
   return {state:x.state,attempts:x.attempts.map(a=>({state:['read','unavailable','invalid-listing'].includes(a?.state)?a.state:'unverified',...(['http-status','timeout','aborted','network-error'].includes(a?.transportFailure)?{transportFailure:a.transportFailure}:{}),...(Number.isInteger(a?.httpStatus)&&a.httpStatus>=400&&a.httpStatus<=599?{httpStatus:a.httpStatus}:{})}))};
  };return {reasons:warningReasons.filter(k=>c.reasons.includes(k)),point:attempt('point'),zone:attempt('zone')};
 };
 const forecasts=AREAS.flatMap(id=>BANDS.map(band=>{
  const {row,reason}=unique(f?.targets,x=>x?.id===id&&x?.band===band);
  const at=date(row?.checkedAt),issue=date(row?.issuedAt);
  let state=reason||stateName(row.state,states);
  const clockValid=receiptFresh&&fresh(at,now,30*60000);
  const issueValid=!!issue&&Date.parse(issue)<=Date.parse(at)+60000;
  if(state==='ok'&&(!clockValid||!issueValid))state='time-unverified';
  const dimension=(key,requiresIssue=false)=>{
   const s=reason||stateName(row[key]??(row.state==='ok'?'ok':key==='gridState'&&row.state==='disputed'?'disputed':'not-recorded'),[...states,'not-recorded']);
   return s==='ok'&&(!clockValid||(requiresIssue&&!issueValid))?'time-unverified':s;
  };
  const gridState=dimension('gridState',true),warningState=dimension('warningState'),pointIssue=date(row?.pointIssuedAt);
  let pointState=dimension('pointState');
  // Legacy full receipts certified the point response but did not record its
  // issue. New dimensional receipts must also contain that independent clock.
  if(pointState==='ok'&&row?.pointState!==undefined&&(!pointIssue||Date.parse(pointIssue)>Date.parse(at)+5*60000||Date.parse(at)-Date.parse(pointIssue)>12*3600000))pointState='time-unverified';
  if(state==='ok'&&[gridState,warningState,pointState].some(s=>s!=='ok'))state='partial';
  const a=row?.rawGridArchive,p=forecastPoints(band).find(p=>p.id===id),rawGridArchive=gridState==='ok'&&clockValid&&a?.state==='retained'&&a.source==='https://api.weather.gov/gridpoints/'+p.office+'/'+p.x+','+p.y&&date(a.issue)===issue&&date(a.checkedAt)===at&&Number.isInteger(a.intervals)&&a.intervals>0&&Number.isInteger(a.numericIntervals)&&a.numericIntervals>0&&a.numericIntervals<=a.intervals?'retained':'unverified';
  return {id,band,state,gridState,warningState,pointState,rawGridArchive,checkedAt:at,issuedAt:issue,pointIssuedAt:pointIssue,zoneExpansion:clockValid?sweepZoneExpansion(row,p,now):null,warningCheck:warningCheck(row?.warningCheck),
   snowAlertState:!row||!clockValid?'unverified':currentSweepSnowAlerts(row,now).length?'published-alert':Array.isArray(row.snowAlerts)?'no-verified-alert':'not-recorded'};
 }));
 const discussions=OFFICES.map(office=>{
  const {row,reason}=unique(f?.discussions,x=>x?.office===office);
  const at=date(row?.checkedAt),issue=date(row?.issuedAt);
  let state=reason||stateName(row.state,states);
  if(state==='reported'&&(!receiptFresh||!fresh(at,now,30*60000)||!fresh(issue,now,18*3600000)||Date.parse(issue)>Date.parse(at)+60000))state='time-unverified';
  return {office,state,checkedAt:at,issuedAt:issue};
 });
 // Supplemental station evidence is diagnosed separately: a missing
 // meteorological field does not manufacture a snowfall or access check.
 const mountainWeather=['KWSIX','SCTAM','SIBSV','SLIDE'].map(station=>{
  const {row,reason}=unique(h?.mountainWeather?.stations,x=>x?.station===station);
  const cmp=unique(h?.mountainWeatherComparison,x=>x?.station===station).row;
  const checkedAt=date(row?.checkedAt),observedAt=date(row?.observedAt);
  let state=reason||stateName(row.state,[...states,'no-validated-values']);
  if(['reported','partial'].includes(state)){
   if(!hourFresh||!fresh(checkedAt,now,75*60000)||!fresh(observedAt,now,90*60000)||Date.parse(observedAt)>Date.parse(checkedAt))state='stale';
   else if(cmp?.state==='disputed'||cmp?.state==='older-observation')state='disputed';
   else if(!['temperatureF','windMph','gustMph','directionDeg'].some(k=>Number.isFinite(row[k])))state='no-validated-values';
  }
  return {station,state,checkedAt,observedAt};
 });
 // A listing read is not a validated visual observation. The worker only
 // downloads JPEGs for these two known stakes; never infer a calibrated frame.
 const cameraChecks=AREAS.map(id=>{
  const {row,reason}=unique(h?.cameras,x=>x?.id===id);
  const checkedAt=date(row?.checkedAt);
  const current=hourFresh&&fresh(checkedAt,now,75*60000)&&Date.parse(checkedAt)<=Date.parse(h.checkedAt)+60000;
  const listing=reason||(!current?'time-unverified':row.pageState==='unavailable'?'unavailable':row.listed===true?'listed':'listing-unverified');
  const supported=['kirkwood','northstar'].includes(id);
  const stake=!supported?'not-supported':listing!=='listed'?'unverified':row.imageReceived===true?'received':row.imageReceived===false?'unavailable':'not-recorded';
  const evidence=row?.imageEvidence;
  const imageIntegrity=stake==='received'&&evidence?.state==='jpeg-structure-checked'&&Number.isInteger(evidence.width)&&evidence.width>=120&&Number.isInteger(evidence.height)&&evidence.height>=90&&evidence.width*evidence.height<=24000000&&Number.isInteger(evidence.bytes)&&evidence.bytes>=100&&evidence.bytes<=3000000&&/^[a-f0-9]{64}$/.test(evidence.sha256)&&row.snapshot==='https://player.brownrice.com/snapshot/'+id+'snowstake'?'structure-checked':'unverified';
  const c=row?.imageComparison,prior=date(c?.previousCheckedAt),previousSlot=Date.parse(h?.slot)-3600000;
  const imageComparison=imageIntegrity==='structure-checked'&&prior&&Date.parse(prior)>=previousSlot&&Date.parse(prior)<previousSlot+3600000&&Date.parse(prior)<Date.parse(checkedAt)&&['identical-bytes','different-bytes'].includes(c.state)?c.state:'unverified';
  return {id,checkedAt,listing,stake,imageIntegrity,imageComparison,frame:'unverified'};
 });
 const writtenChecks=['kirkwood','heavenly','northstar'].map(id=>{
  const {row,reason}=unique(h?.snow,x=>x?.id===id),w=row?.writtenCheck,at=date(w?.checkedAt);
  const state=reason||(!w?'not-recorded':!hourFresh||!fresh(at,now,75*60000)||Date.parse(at)>Date.parse(h.checkedAt)+60000?'time-unverified':
   stateName(w.status,['calendar-snowfall','dated-snowfall','target-date','empty','no-dated-snowfall','section-unverified','source-unavailable']));
  return {id,checkedAt:at,state};
 });
 const narrativeChecks=['palisades-weather','palisades-operations','lsr-rev','lsr-sto'].map(id=>{
  const {row,reason}=unique(h?.narratives,x=>x?.id===id),checkedAt=date(row?.checkedAt),issuedAt=date(row?.issuedAt);
  let state=reason||stateName(row.state,[...states,'no-dated-report','no-snow-values','no-scoped-observations']);
  if(!reason&&(!hourFresh||!fresh(checkedAt,now,75*60000)||Date.parse(checkedAt)>Date.parse(h.checkedAt)+60000))state='time-unverified';
  if(['reported','no-scoped-observations'].includes(state)&&(!issuedAt||Date.parse(issuedAt)>Date.parse(checkedAt)+60000))state='time-unverified';
  return {id,state,checkedAt,issuedAt};
 });
 // Corroborating observations stay outside the resort snowfall totals.
 // These are diagnostics, not prerequisites for a resort publishing a report.
 const hourlyClock=at=>hourFresh&&fresh(at,now,75*60000)&&Date.parse(at)<=Date.parse(h.checkedAt)+60000;
 const volunteer=['CA','NV'].map(id=>{
  const {row,reason}=unique(h?.cocorahs,x=>x?.state===id),at=date(row?.checkedAt),observedAt=date(row?.latestObservation);
  const state=reason||(!hourlyClock(at)?'time-unverified':row.unavailable?'unavailable':row.partial||row.conflicts?'partial':row.recent===0?'no-recent-observations':!Number.isInteger(row.recent)||row.recent<0||!fresh(observedAt,Date.parse(at),24*3600000)?'unverified':'reported');
  return {id,state,checkedAt:at,observedAt};
 });
 const lab=h?.cssl,labCheck=date(lab?.checkedAt),labObservation=date(lab?.measuredAt);
 const snowLab={state:!lab?'not-recorded':!hourlyClock(labCheck)?'time-unverified':lab.unavailable?'unavailable':fresh(labObservation,Date.parse(labCheck),36*3600000)&&Number.isFinite(lab.measurements?.last24)&&lab.measurements.last24>=0?'reported':'unverified',checkedAt:labCheck,observedAt:labObservation};
 const stations=AREAS.map(id=>{
  const {row,reason}=unique(h?.snotel?.stations,x=>x?.id===id),checkedAt=date(h?.snotel?.retrievedAt);
  const field=(key,at,stale,conflicts)=>{
   if(reason)return reason;
   if(!hourlyClock(checkedAt))return 'time-unverified';
   if(h.snotel.unavailable||row.unavailable)return 'unavailable';
   if(asArray(row[conflicts]).length)return 'disputed';
   if(!Number.isFinite(row[key])||row[key]<0||!row.name||!Number.isFinite(row.elevation))return 'unverified';
   return row[stale]||!fresh(row[at],Date.parse(checkedAt),3*3600000)?'stale':'reported';
  };
  return {id,checkedAt,depthAt:date(row?.measuredAt),sweAt:date(row?.sweMeasuredAt),depth:field('depth','measuredAt','depthStale','depthConflict'),swe:field('swe','sweMeasuredAt','sweStale','sweConflict')};
 });
 const archives={
  snow:hourFresh&&h?.snowForegroundArchive==='available'?'available':'unverified',
  measurements:hourFresh&&h?.snowMeasurementArchive==='available'&&AREAS.every(id=>{const {row}=unique(h.snow,r=>r?.id===id);return row?.measurementArchive==='matched'&&Array.isArray(row.stations)})?'available':'unverified',
  operations:hourFresh&&h?.operationForegroundArchive==='available'?'available':'unverified',
  sharedSnow:previousHour&&h?.comparison?.sharedSnow?.state==='compared'?'compared':h?.comparison?.sharedSnow?.state==='disputed'?'disputed':'unverified'
 };
 const roadSigns=hourlyRoadSigns(h?.roadSigns,h?.checkedAt).map(g=>{
  const {row,reason}=unique(h?.roadSigns,x=>x?.route===g.route),comp=unique(h?.roadSignComparison,x=>x?.route===g.route);
  const state=reason||(!hourlyClock(g.checkedAt)?'time-unverified':g.unavailable?'unavailable':g.sameClockConflictIds?.length?'disputed':'checked');
  const prior=comp.row?.previousCheckedAt,priorSlot=Date.parse(h?.slot)-3600000;
  const comparison=state==='checked'&&!comp.reason&&previousHour&&Number.isFinite(Date.parse(prior))&&Date.parse(prior)>=priorSlot&&Date.parse(prior)<priorSlot+3600000&&comp.row.state==='compared'?'compared':comp.row?.state==='disputed'||state==='disputed'?'disputed':'unverified';
  return {route:g.route,state,comparison,checkedAt:date(row?.checkedAt),messages:state==='checked'?g.rows.length:null};
 });
 const allCameras=cameraChecks.every(x=>x.listing==='listed'&&['received','not-supported'].includes(x.stake));
 const allWritten=writtenChecks.every(x=>['calendar-snowfall','dated-snowfall','target-date','empty','no-dated-snowfall'].includes(x.state))&&narrativeChecks.every(x=>x.state==='reported'||x.id.startsWith('lsr-')&&x.state==='no-scoped-observations');
 const gaps=asArray(r?.gaps),resortGaps=asArray(r?.resortGaps);
 const allowedGapSources=['Road group not returned','Caltrans bulletin','QuickMap checkpoints','CHP incidents','CHP prior incidents awaiting reconciliation','Caltrans bulletin clock conflict','Nevada 511 restrictions','Nevada 511 incidents'];
 const gapSources=Object.fromEntries(ROADS.filter(id=>gaps.includes(id)).map(id=>[id,allowedGapSources.filter(label=>asArray(r?.gapSources?.[id]).includes(label))]));
 const reconciliationStates=['quickmap-still-listed','quickmap-disputed','quickmap-unverified','dispatch-ticket-scope-unverified','dispatch-center-unverified','awaiting-new-dispatch-receipt','awaiting-second-dispatch-check','unclassified'];
 const gapDiagnostics=Object.fromEntries(ROADS.filter(id=>gaps.includes(id)&&r?.gapDiagnostics?.[id]).map(id=>{
  const d=r.gapDiagnostics[id];return [id,{priorIncidentCount:Number.isSafeInteger(d.priorIncidentCount)&&d.priorIncidentCount>=0&&d.priorIncidentCount<=150?d.priorIncidentCount:null,reconciliation:Object.fromEntries(reconciliationStates.filter(k=>Number.isSafeInteger(d.reconciliation?.[k])&&d.reconciliation[k]>0&&d.reconciliation[k]<=150).map(k=>[k,d.reconciliation[k]])),missingCenters:['TKCC','SACC','GGCC','STCC'].filter(k=>asArray(d.missingCenters).includes(k)),bulletinClockConflict:d.bulletinClockConflict===true}];
 }));
 const roadComparison=receiptFresh&&fresh(r?.finished,now,600000)&&r?.status==='ok'&&r?.comparisonComplete===true&&Array.isArray(r.gaps)&&gaps.length===0&&Array.isArray(r.resortGaps)&&resortGaps.length===0;
 const rh=h?.roadHistory, roadEvents=asArray(rh?.events);
 const roadWindow=previousHour&&rh?.checkedAt===h.checkedAt&&rh?.previousCheckedAt===h.comparison?.previousCheckedAt&&
  !!date(rh.from)&&!!date(rh.through)&&Date.parse(rh.from)<=Date.parse(rh.previousCheckedAt)&&Date.parse(rh.previousCheckedAt)-Date.parse(rh.from)<=600000&&
  Date.parse(rh.through)>Date.parse(rh.from)&&Date.parse(rh.through)<=Date.parse(rh.checkedAt)&&Date.parse(rh.checkedAt)-Date.parse(rh.through)<=600000&&
  Number.isSafeInteger(rh.checkCount)&&rh.checkCount>=2&&rh.truncated===false&&Number.isSafeInteger(rh.changes)&&rh.changes===roadEvents.length&&
  new Set(roadEvents.map(e=>e?.id)).size===roadEvents.length&&roadEvents.every(e=>typeof e?.id==='string'&&e.id&&ROADS.includes(e.road)&&Date.parse(e.observedAt)>Date.parse(rh.from)&&Date.parse(e.observedAt)<=Date.parse(rh.through));
 const checkpointScope=['80','50','88','89','267','28'];
 const checkpointWindow=previousHour&&rh?.checkedAt===h.checkedAt&&rh?.previousCheckedAt===h.comparison?.previousCheckedAt&&fresh(rh?.from,Date.parse(rh.previousCheckedAt),600000)&&fresh(rh?.through,Date.parse(rh.checkedAt),600000)&&Date.parse(rh.through)>Date.parse(rh.from)&&Number.isSafeInteger(rh.checkCount)&&rh.checkCount>=2;
 const checkpointComparison=checkpointScope.map(road=>{const {row,reason}=unique(rh?.checkpointComparison,v=>v?.road===road);return {road,state:checkpointWindow&&!reason&&row.state==='compared'&&row.truncated===false&&Number.isSafeInteger(row.matched)&&row.matched>0&&row.conflicts===0&&Number.isSafeInteger(row.changes)&&row.changes===asArray(row.events).length&&fresh(row.checkedAt,Date.parse(rh.through),600000)?'compared':'unverified',matched:!reason&&Number.isSafeInteger(row.matched)&&row.matched>=0?row.matched:null};});
 const hourlyGapKinds=['poll-unverified','route-evidence-missing','nv-restrictions','nv-incidents','ca-bulletin','ca-checkpoints','chp-incidents','restriction-conflict','route-unavailable','unresolved-restriction','coverage-not-verified'];
 const hourlyRoads=ROADS.map(road=>{
  const {row,reason}=unique(rh?.rows,v=>v?.road===road);
  const diagnostic=!!row&&Number.isSafeInteger(rh.checkCount)&&Number.isSafeInteger(row.gapChecks)&&row.gapChecks>=0&&row.gapChecks<=rh.checkCount&&Array.isArray(row.gaps)&&row.gaps.length<=hourlyGapKinds.length&&new Set(row.gaps.map(g=>g?.reason)).size===row.gaps.length&&(row.gapChecks===0?row.gaps.length===0:row.gaps.length>0)&&row.gaps.every(g=>hourlyGapKinds.includes(g?.reason)&&Number.isSafeInteger(g.checks)&&g.checks>0&&g.checks<=row.gapChecks&&!!date(g.lastAt)&&Date.parse(g.lastAt)>=Date.parse(rh.from)&&Date.parse(g.lastAt)<=Date.parse(rh.through));
  return {road,state:roadWindow&&!reason&&row.state==='compared'&&row.changes===roadEvents.filter(e=>e.road===road).length&&(!Object.hasOwn(row,'gapChecks')&&!Object.hasOwn(row,'gaps')||diagnostic&&row.gapChecks===0)?'compared':'unverified',...(diagnostic?{gapChecks:row.gapChecks,gaps:row.gaps.map(g=>({reason:g.reason,checks:g.checks,lastAt:date(g.lastAt)}))}:{})};
 });
 const hourlyRoadComparison=roadWindow&&rh.state==='compared'&&hourlyRoads.every(v=>v.state==='compared');
 const outboundChp=['return:80','return:50'].map(road=>{const {row,reason}=unique(rh?.outboundChp,v=>v?.road===road);return {road,state:roadWindow&&!reason&&row.state==='compared'&&row.listingComplete===true&&row.truncated===false&&Number.isSafeInteger(row.compared)&&row.compared>0&&fresh(row.checkedAt,Date.parse(rh.through),600000)?'compared':'unverified'}});
 const outboundComplete=outboundChp.every(v=>v.state==='compared');
 const allSnow=areas.every(a=>a.snow.state==='reported'),allLifts=areas.every(a=>a.lift.state==='reported'&&a.terrain==='reported'),allCompared=previousHour&&h?.comparison?.state==='compared'&&areas.every(a=>a.comparison==='compared');
 const full=hourFresh&&allSnow&&allLifts&&allCompared&&forecasts.every(x=>x.state==='ok')&&discussions.every(d=>d.state==='reported')&&roadComparison&&hourlyRoadComparison&&outboundComplete&&allCameras&&allWritten&&archives.snow==='available'&&archives.measurements==='available'&&archives.operations==='available'&&archives.sharedSnow==='compared'&&roadSigns.every(r=>r.state==='checked'&&r.comparison==='compared');
 return {status:full?'receipt-coverage-verified':'receipt-coverage-incomplete',
  scope:'Stored source coverage only; independent observations, forecast accuracy, road passage and site UI still require separate verification.',
  retrievedAt:date(body?.retrievedAt),hourlyAt:date(h?.checkedAt),previousHour:previousHour?date(h.comparison.previousSlot):null,
  roads:{comparison:roadComparison?'compared':'unverified',finishedAt:date(r?.finished),gaps:ROADS.filter(id=>gaps.includes(id)),gapSources,gapDiagnostics,chpCheck:scheduledChpReceipt(r?.chpCheck,r,receiptFresh,now),nevada511Check:qualifyNevadaMonitorReceipt(r?.nevada511Check,r?.finished),legacyResortFailures:resortGaps.length,unknownRoadGapCount:new Set(gaps.filter(id=>!ROADS.includes(id))).size},
  hourlyRoads:{comparison:hourlyRoadComparison?'compared':'unverified',from:date(rh?.from),through:date(rh?.through),changes:roadWindow?rh.changes:null,pollContinuity:rh?.pollContinuity==='verified'?'verified':'unverified',compared:hourlyRoads.filter(v=>v.state==='compared').length,rows:hourlyRoads,outboundChp,checkpointComparison},
  counts:{snow:areas.filter(a=>a.snow.state==='reported').length,lifts:areas.filter(a=>a.lift.state==='reported').length,terrain:areas.filter(a=>a.terrain==='reported').length,compared:areas.filter(a=>a.comparison==='compared').length,forecasts:forecasts.filter(a=>a.state==='ok').length,discussions:discussions.filter(d=>d.state==='reported').length},
  snowAlertTargets:forecasts.filter(a=>a.snowAlertState==='published-alert').length,
  originalGridArchiveReceipts:forecasts.filter(a=>a.rawGridArchive==='retained').length,
  zoneExpansionTargets:forecasts.filter(a=>a.zoneExpansion?.state==='matched-zone-expansion').length,
  forecastCoverage:{grids:forecasts.filter(a=>a.gridState==='ok').length,warnings:forecasts.filter(a=>a.warningState==='ok').length,pointForecasts:forecasts.filter(a=>a.pointState==='ok').length},
  cameraCoverage:{listings:cameraChecks.filter(x=>x.listing==='listed').length,stakeImages:cameraChecks.filter(x=>x.stake==='received').length,validatedFrames:0},
  stakeImageEvidence:{structureChecked:cameraChecks.filter(x=>x.imageIntegrity==='structure-checked').length,identicalBytes:cameraChecks.filter(x=>x.imageComparison==='identical-bytes').length,differentBytes:cameraChecks.filter(x=>x.imageComparison==='different-bytes').length},
  writtenCoverage:{resortChecks:writtenChecks.filter(x=>['calendar-snowfall','dated-snowfall','target-date','empty','no-dated-snowfall'].includes(x.state)).length,narrativeChecks:narrativeChecks.filter(x=>x.state==='reported'||x.id.startsWith('lsr-')&&x.state==='no-scoped-observations').length},
  signCoverage:{lists:roadSigns.filter(r=>r.state==='checked').length,compared:roadSigns.filter(r=>r.comparison==='compared').length},roadSigns,archives,cameraChecks,writtenChecks,narrativeChecks,corroboration:{volunteer,snowLab,stations},areas,forecasts,discussions,mountainWeather};
}
export async function checkStormWatchReceipt({fetcher=fetch,origin=ORIGIN,now=Date.now()}={}){
 const response=await fetcher(origin+'/api/monitor/latest',{signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('Storm Watch receipt unavailable (HTTP '+response.status+')');
 return stormWatchReceiptCoverage(await response.json(),now);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const result=await checkStormWatchReceipt();
  console.log(JSON.stringify(result));
  if(result.status!=='receipt-coverage-verified')process.exitCode=1;
 }catch(error){console.error('Storm Watch receipt read failed: '+error.message);process.exitCode=1}
}
