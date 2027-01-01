import {pathToFileURL} from 'node:url';
import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
// Independent comparison of the six nearby narrative grids. US units is a
// second representation of the same publisher, not independent weather.
const roster={kirkwood:['STO',94,63],heavenly:['REV',36,80],northstar:['REV',30,98],alpine:['REV',28,92],palisades:['STO',88,87],rose:['REV',41,97]};
const fields=['name','temperature','temperatureUnit','windSpeed','windDirection','shortForecast','detailedForecast'];
const stamp=t=>Date.parse(t);
const sameTime=(a,b)=>Number.isFinite(stamp(a))&&stamp(a)===stamp(b);
const samePeriod=(a,b)=>sameTime(a.startTime,b.startTime)&&sameTime(a.endTime,b.endTime)&&fields.every(k=>a[k]===b[k]);
const overlap=(a,b)=>stamp(a.startTime)<stamp(b.endTime)&&stamp(b.startTime)<stamp(a.endTime);
const urlFor=id=>{const [office,x,y]=roster[id];return `https://api.weather.gov/gridpoints/${office}/${x},${y}/forecast`};
function selectedSource(id,report){
 const canonical=urlFor(id),selected=report?.unavailable?(report?.partialForecast?.readSource||report?.priorForecast?.readSource):report?.forecastReadSource;
 return selected==null?canonical:[canonical,canonical+'?units=us'].includes(selected)?selected:null;
}
export function compareNarrative(id,report,raw,checkedAt,readSource=urlFor(id)){
 const cell=roster[id],canonical=urlFor(id),p=raw?.properties,basis=report?.unavailable?(report?.partialForecast||report?.priorForecast):report;
 const row={id,source:readSource,appStatus:report?.forecastRead,appIssue:basis?.issuedAt,appGeneration:basis?.generatedAt||basis?.savedGenerationAt||basis?.referenceGenerationAt,appCheckedAt:report?.checkedAt,officialIssue:p?.updateTime,officialGeneration:p?.generatedAt};
 if(![canonical,canonical+'?units=us'].includes(readSource))return {...row,state:'target-unverified'};
 if(!p||!basis||!Array.isArray(p.periods)||!Array.isArray(basis.periods))return {...row,state:'source-unavailable'};
 const elevation=p.elevation?.unitCode==='wmoUnit:m'?Math.round(p.elevation.value/.3048):p.elevation?.unitCode==='wmoUnit:ft'?Math.round(p.elevation.value):null;
 const exact=report.forecastSource===canonical&&[report.office,report.x,report.y].every((v,i)=>v===cell[i])&&elevation>0&&elevation===basis.gridElevationFt&&
  !['gridId','gridX','gridY'].some((k,i)=>p[k]!=null&&p[k]!==cell[i]);
 if(!exact)return {...row,state:'target-unverified'};
 if(!sameTime(p.updateTime,basis.issuedAt))return {...row,state:'different-issue'};
 const clock=stamp(checkedAt),a=basis.periods.filter(r=>stamp(r.endTime)>clock),b=p.periods.filter(r=>stamp(r.endTime)>clock);
 const differences=[];let matched=0;
 for(const r of a){
  const candidates=b.filter(q=>overlap(r,q));
  if(candidates.length===1&&samePeriod(r,candidates[0])){matched++;continue}
  const q=candidates.length===1?candidates[0]:null;
  differences.push({appStart:r.startTime,appEnd:r.endTime,officialOverlaps:candidates.length,
    ...(q?{officialStart:q.startTime,officialEnd:q.endTime,differentFields:[...['startTime','endTime'].filter(k=>!sameTime(r[k],q[k])),...fields.filter(k=>r[k]!==q[k])]}:{})});
 }
 const allMatch=matched===a.length&&a.length>0,partial=!!report.partialForecast;
 const dual=report.forecastRead==='rolling-generation-unverified';
 const validDual=!dual||basis.basis==='two-presentations'&&basis.readSource===report.forecastReadSource&&[canonical,canonical+'?units=us'].includes(basis.readSource)&&sameTime(basis.issuedAt,report.returnedIssue)&&sameTime(basis.referenceGenerationAt,report.returnedGeneratedAt)&&Array.isArray(basis.reads)&&basis.reads.length===2&&new Set(basis.reads.map(r=>r.source)).size===2&&basis.reads.every(r=>[canonical,canonical+'?units=us'].includes(r.source)&&Number.isFinite(stamp(r.generatedAt))&&stamp(r.generatedAt)>=stamp(basis.issuedAt)&&stamp(r.generatedAt)<=clock+300000)&&basis.reads.some(r=>r.source===basis.readSource&&sameTime(r.generatedAt,basis.referenceGenerationAt));
 const validPartial=partial&&report.unavailable&&basis.state==='matched-future-periods-only'&&validDual&&sameTime(basis.checkedAt,report.checkedAt)&&clock-stamp(basis.issuedAt)<=12*3600000&&stamp(basis.issuedAt)<=clock&&a.every(r=>stamp(r.startTime)>=clock);
 const state=validPartial&&allMatch?'matched-future-subset':!partial&&allMatch&&a.length===b.length?(report.unavailable?'saved-reference-matched':'live-source-matched'):'window-or-content-differs';
 return {...row,elevationFt:elevation,matched,appPeriods:a.length,officialPeriods:b.length,state,differences:differences.slice(0,14)};
}
export async function checkLiveNarrativeAgreement(fetcher=fetch){
 let stopped=null,independentRequests=0;
 const read=async(url,official=false)=>{
  if(official&&stopped!==null)return {failure:'source-denied',httpStatus:stopped};
  if(official)independentRequests++;
  try{
   const r=await fetcher(url,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(25000),headers:{'User-Agent':'Ridgepop evidence review','Accept':'application/geo+json, application/json','Cache-Control':'no-cache'}});
   if(!r.ok){if(official&&[401,403,429,451].includes(r.status))stopped=r.status;return {failure:'http-status',httpStatus:r.status}}
   return {body:await r.json()};
  }catch{return {failure:'source-unavailable'}}
 };
 const before=await read(PUBLIC_ORIGIN+'/api/version'),appRead=await read(PUBLIC_ORIGIN+'/api/mountain-forecast'),app=appRead.body;
 if(!app||!Array.isArray(app.reports)||!Number.isFinite(stamp(app.retrievedAt)))return {status:'narrative-agreement-incomplete',build:before.body?.build??null,reason:'app-forecast-unavailable',rows:[]};
 // Read canonical once per cell. Only after this batch finishes, revisit the
 // fixed alternate representation explicitly used by the app or in a prior
 // or partial receipt. Never use a caller-provided arbitrary URL, probe
 // unreviewed variants, or retry a denied host via another representation.
 const ids=Object.keys(roster),canonicals=await Promise.all(ids.map(id=>read(urlFor(id),true)));
 const rows=await Promise.all(ids.map(async(id,i)=>{
  const report=app.reports.find(r=>r.id===id),canonical=urlFor(id),selected=selectedSource(id,report),initial=canonicals[i];
  const compare=(result,source)=>({...compareNarrative(id,report,result.body,app.retrievedAt,source),...(result.failure?{failure:result.failure,httpStatus:result.httpStatus}: {})});
  const canonicalComparison=compare(initial,canonical);
  const alternateNeeded=selected===canonical+'?units=us'||report?.partialForecast?.reads?.some(x=>x.source===canonical+'?units=us');
  const alternateComparison=alternateNeeded?compare(await read(canonical+'?units=us',true),canonical+'?units=us'):null;
  const selectedComparison=selected===canonical?canonicalComparison:selected===canonical+'?units=us'?alternateComparison:null;
  const required=[canonicalComparison,...(alternateComparison?[alternateComparison]:[])];
  return {...canonicalComparison,selectedSource:selected,selectedComparison,alternateComparison,
   fullAgreement:!!selectedComparison&&required.every(x=>x.state==='live-source-matched'),
   futureSubsetAgreement:!!selectedComparison&&required.every(x=>x.state==='matched-future-subset')};
 }));
 const after=await read(PUBLIC_ORIGIN+'/api/version');
 const build=before.body?.build,buildStable=typeof build==='string'&&/^[0-9a-f]{12}$/i.test(build)&&build===after.body?.build;
 const liveMatched=rows.filter(r=>r.fullAgreement).length,selectedRepresentationMatched=rows.filter(r=>r.selectedComparison?.state==='live-source-matched').length;
 return {status:buildStable&&liveMatched===ids.length?'narrative-agreement-verified':'narrative-agreement-incomplete',
  checkedAt:new Date().toISOString(),build:buildStable?build:null,buildStable,buildBefore:build??null,buildAfter:after.body?.build??null,
  scope:'Exact same-cell canonical and selected NWS representations; one publisher. Separate issue, generation, period boundaries and fields; not actual snowfall.',
  liveMatched,selectedRepresentationMatched,canonicalMatched:rows.filter(r=>r.state==='live-source-matched').length,partialMatched:rows.filter(r=>r.futureSubsetAgreement).length,
  savedReferenceMatched:rows.filter(r=>r.selectedComparison?.state==='saved-reference-matched').length,total:ids.length,independentRequests,accessDenied:stopped,rows};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const result=await checkLiveNarrativeAgreement();console.log(JSON.stringify(result));if(process.argv.includes('--require-complete')&&result.status!=='narrative-agreement-verified')process.exitCode=1}
