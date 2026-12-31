import {pathToFileURL} from 'node:url';

const ORIGIN='https://tahoe-signal.escape4242.chatgpt.site';
const AREAS=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
const BANDS=['base','mid','upper'];
const OFFICES=['REV','STO','MTR'];
const ROADS=['80','50','88','89','267','28','nv:I-80','nv:US-50','nv:SR-431','nv:SR-207','nv:SR-28','nv:I-580','return:80','return:50'];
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
   else if(sr.sameStampConflict||sr.writtenDifference||sr.writtenConflict||comparison?.snowRollback||asArray(comparison?.snowChanges).some(x=>x?.kind==='disputed'))snow.state='disputed';
   else if(sr.alternateSnowIncomplete)snow.state='partial';
  }
  if(lift.state==='reported'&&(lr.sameStampConflict||comparison?.liftDisputed||comparison?.liftRollback))lift.state='disputed';
  if(lift.state==='reported'&&!counts(lr.lifts))lift.state='not-reported';
  if(!hourFresh){if(snow.state==='reported')snow.state='stale';if(lift.state==='reported')lift.state='stale'}
  return {id,snow,lift,terrain:lift.state==='reported'&&counts(lr?.trails)&&!lr.terrainDisputed&&!comparison?.terrainDisputed?'reported':'unverified',
   comparison:previousHour&&comparison?.snowComplete===true&&comparison?.liftComplete===true&&comparison?.terrainComplete===true&&snow.state==='reported'&&lift.state==='reported'?'compared':'unverified'};
 });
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
  return {id,band,state,gridState,warningState,pointState,checkedAt:at,issuedAt:issue,pointIssuedAt:pointIssue};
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
 const gaps=asArray(r?.gaps),resortGaps=asArray(r?.resortGaps);
 const roadComparison=receiptFresh&&fresh(r?.finished,now,600000)&&r?.status==='ok'&&r?.comparisonComplete===true&&Array.isArray(r.gaps)&&gaps.length===0&&Array.isArray(r.resortGaps)&&resortGaps.length===0;
 const allSnow=areas.every(a=>a.snow.state==='reported'),allLifts=areas.every(a=>a.lift.state==='reported'&&a.terrain==='reported'),allCompared=previousHour&&h?.comparison?.state==='compared'&&areas.every(a=>a.comparison==='compared');
 const full=hourFresh&&allSnow&&allLifts&&allCompared&&forecasts.every(x=>x.state==='ok')&&discussions.every(d=>d.state==='reported')&&roadComparison;
 return {status:full?'receipt-coverage-verified':'receipt-coverage-incomplete',
  scope:'Stored source coverage only; independent observations, forecast accuracy, road passage and site UI still require separate verification.',
  retrievedAt:date(body?.retrievedAt),hourlyAt:date(h?.checkedAt),previousHour:previousHour?date(h.comparison.previousSlot):null,
  roads:{comparison:roadComparison?'compared':'unverified',finishedAt:date(r?.finished),gaps:ROADS.filter(id=>gaps.includes(id)),legacyResortFailures:resortGaps.length,unknownRoadGapCount:new Set(gaps.filter(id=>!ROADS.includes(id))).size},
  counts:{snow:areas.filter(a=>a.snow.state==='reported').length,lifts:areas.filter(a=>a.lift.state==='reported').length,terrain:areas.filter(a=>a.terrain==='reported').length,compared:areas.filter(a=>a.comparison==='compared').length,forecasts:forecasts.filter(a=>a.state==='ok').length,discussions:discussions.filter(d=>d.state==='reported').length},
  forecastCoverage:{grids:forecasts.filter(a=>a.gridState==='ok').length,warnings:forecasts.filter(a=>a.warningState==='ok').length,pointForecasts:forecasts.filter(a=>a.pointState==='ok').length},
  areas,forecasts,discussions,mountainWeather};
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
