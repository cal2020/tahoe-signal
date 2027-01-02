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
// A duplicate or overlapping response cannot satisfy a one-to-one period
// comparison, even if repeating one row happens to preserve the row count.
const exactClock=v=>{
 if(typeof v!=='string'||!/^20\d\d-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(v))return NaN;
 const t=stamp(v),d=new Date(v.slice(0,10)+'T00:00:00Z');
 return Number.isFinite(t)&&Number.isFinite(+d)&&d.toISOString().slice(0,10)===v.slice(0,10)?t:NaN;
};
const validPeriod=r=>r&&exactClock(r.startTime)<exactClock(r.endTime)&&typeof r.name==='string'&&r.name.trim()&&r.name.length<=100&&Number.isFinite(r.temperature)&&r.temperature>=-100&&r.temperature<=140&&['F','C'].includes(r.temperatureUnit)&&typeof r.shortForecast==='string'&&r.shortForecast.trim()&&r.shortForecast.length<=200;
function validSchedule(rows,allowGaps=false){
 return rows.length>0&&rows.every((r,i)=>validPeriod(r)&&(!i||(allowGaps?stamp(rows[i-1].endTime)<=stamp(r.startTime):sameTime(rows[i-1].endTime,r.startTime))));
}
function futureWindow(a,b,clock,eligible){
 const x=a.filter(r=>stamp(r.startTime)>=clock),y=b.filter(r=>stamp(r.startTime)>=clock);
 const matched=x.filter(r=>{const q=y.filter(v=>overlap(r,v));return q.length===1&&samePeriod(r,q[0])}).length;
 return {appPeriods:x.length,officialPeriods:y.length,matched,complete:!!eligible&&x.length>0&&x.length===y.length&&matched===x.length};
}
const sweepReceipt=(r,finished)=>{
 const end=exactClock(finished),checked=exactClock(r?.checkedAt),at=exactClock(r?.sourceReadAt??r?.checkedAt);
 return r?.sourceReadAt==null?sameTime(r?.checkedAt,finished):Number.isFinite(end)&&Number.isFinite(checked)&&Number.isFinite(at)&&at<=checked&&checked<=end&&end-at<=90000;
};
const urlFor=id=>{const [office,x,y]=roster[id];return `https://api.weather.gov/gridpoints/${office}/${x},${y}/forecast`};
function selectedSource(id,report){
 const canonical=urlFor(id),selected=report?.forecastReadSource??(report?.unavailable?(report?.partialForecast?.readSource||report?.priorForecast?.readSource):null);
 return selected==null?canonical:[canonical,canonical+'?units=us'].includes(selected)?selected:null;
}
export function compareNarrative(id,report,raw,checkedAt,readSource=urlFor(id),sourceReadAt=checkedAt){
 const cell=roster[id],canonical=urlFor(id),p=raw?.properties,basis=report?.unavailable?(report?.partialForecast||report?.priorForecast):report;
 const row={id,source:readSource,appStatus:report?.forecastRead,appBasis:report?.unavailable?(report.partialForecast?.basis|| (report.partialForecast?'legacy-future-subset':'saved-reference')):'direct',appReadSource:report?.forecastReadSource??null,appReturnedIssue:report?.returnedIssue??null,appReturnedGeneration:report?.returnedGeneratedAt??null,appBasisSource:basis?.savedSource??basis?.readSource??null,appBasisReadAt:basis?.savedSourceReadAt??basis?.sourceReadAt??null,appIssue:basis?.issuedAt,appGeneration:basis?.generatedAt||basis?.savedGenerationAt||basis?.referenceGenerationAt,appCheckedAt:report?.checkedAt,appSourceReadAt:report?.sourceReadAt,officialIssue:p?.updateTime,officialGeneration:p?.generatedAt};
 if(![canonical,canonical+'?units=us'].includes(readSource))return {...row,state:'target-unverified'};
 if(report?.forecastRead==='same-generation-disputed'||report?.priorForecast?.generationDisputed===true)return {...row,state:'same-generation-disputed'};
 if(!p||!basis||!Array.isArray(p.periods)||!Array.isArray(basis.periods))return {...row,state:'source-unavailable'};
 const elevation=Number.isFinite(p.elevation?.value)&&p.elevation.value>0?(p.elevation.unitCode==='wmoUnit:m'?Math.round(p.elevation.value/.3048):p.elevation.unitCode==='wmoUnit:ft'?Math.round(p.elevation.value):null):null;
 const exact=report.forecastSource===canonical&&[report.office,report.x,report.y].every((v,i)=>v===cell[i])&&elevation>0&&elevation===basis.gridElevationFt&&
  exactPairCell(id,raw);
 if(!exact)return {...row,state:'target-unverified'};
 if(!sameTime(p.updateTime,basis.issuedAt))return {...row,state:'different-issue'};
 if(!Number.isFinite(exactClock(p.updateTime))||!Number.isFinite(exactClock(basis.issuedAt)))return {...row,state:'issue-clock-unverified'};
 const clock=stamp(checkedAt),a=basis.periods.filter(r=>validPeriod(r)&&stamp(r.endTime)>clock),b=p.periods.filter(r=>validPeriod(r)&&stamp(r.endTime)>clock);
 const scheduleValid=validSchedule(basis.periods,!!report.partialForecast)&&validSchedule(p.periods);
 const differences=[];let matched=0;
 for(const r of a){
  const candidates=b.filter(q=>overlap(r,q));
  if(candidates.length===1&&samePeriod(r,candidates[0])){matched++;continue}
  const q=candidates.length===1?candidates[0]:null;
  differences.push({appStart:r.startTime,appEnd:r.endTime,officialOverlaps:candidates.length,
    ...(q?{officialStart:q.startTime,officialEnd:q.endTime,differentFields:[...['startTime','endTime'].filter(k=>!sameTime(r[k],q[k])),...fields.filter(k=>r[k]!==q[k])]}:{})});
 }
 const allMatch=scheduleValid&&matched===a.length&&a.length>0,partial=!!report.partialForecast;
 const dual=report.forecastRead==='rolling-generation-unverified';
 const validDual=!dual||basis.basis==='two-presentations'&&basis.readSource===report.forecastReadSource&&[canonical,canonical+'?units=us'].includes(basis.readSource)&&sameTime(basis.issuedAt,report.returnedIssue)&&sameTime(basis.referenceGenerationAt,report.returnedGeneratedAt)&&Array.isArray(basis.reads)&&basis.reads.length===2&&new Set(basis.reads.map(r=>r.source)).size===2&&basis.reads.every(r=>[canonical,canonical+'?units=us'].includes(r.source)&&Number.isFinite(stamp(r.generatedAt))&&stamp(r.generatedAt)>=stamp(basis.issuedAt)&&stamp(r.generatedAt)<=clock+300000)&&basis.reads.some(r=>r.source===basis.readSource&&sameTime(r.generatedAt,basis.referenceGenerationAt));
 const validReadClocks=!report.sourceReadAt||Array.isArray(basis.reads)&&basis.reads.length>0&&basis.reads.every(r=>Number.isFinite(exactClock(r.readAt))&&exactClock(r.generatedAt)>=exactClock(basis.issuedAt)&&exactClock(r.generatedAt)<=exactClock(r.readAt)&&exactClock(r.readAt)<=exactClock(report.checkedAt)&&exactClock(report.checkedAt)-exactClock(r.readAt)<=90000);
 // New saved-issue receipts retain their own read clock and exact checked
 // source, rather than assigning the archived representation's link/clock
 // to a rejected current response. Legacy snapshots without sourceReadAt
 // remain explicitly legacy evidence.
 const selectedReadMatches=!report.sourceReadAt||!partial||Array.isArray(basis.reads)&&basis.readSource===report.forecastReadSource&&basis.reads.some(r=>r.source===basis.readSource&&sameTime(r.readAt,report.sourceReadAt)&&sameTime(r.generatedAt,report.returnedGeneratedAt));
 const savedReceiptMatches=report.forecastRead!=='older-generation-returned'||!report.sourceReadAt||!partial||
  basis.basis==='saved-issue'&&report.priorForecast?.source===canonical&&[canonical,canonical+'?units=us'].includes(basis.savedSource)&&
  basis.savedSource===(report.priorForecast.readSource||report.priorForecast.source)&&sameTime(basis.issuedAt,report.priorForecast.issuedAt)&&
  sameTime(basis.savedGenerationAt,report.priorForecast.generatedAt)&&sameTime(basis.savedSourceReadAt,report.priorForecast.sourceReadAt||report.priorForecast.savedAt)&&sameTime(basis.savedAt,report.priorForecast.savedAt)&&
  exactClock(basis.issuedAt)<=exactClock(basis.savedGenerationAt)&&exactClock(basis.savedGenerationAt)<=exactClock(basis.savedSourceReadAt)&&exactClock(basis.savedSourceReadAt)<=exactClock(basis.savedAt)&&exactClock(basis.savedAt)<=exactClock(report.sourceReadAt);
 const validPartial=partial&&report.unavailable&&sweepReceipt(report,checkedAt)&&validReadClocks&&selectedReadMatches&&savedReceiptMatches&&basis.state==='matched-future-periods-only'&&validDual&&sameTime(basis.checkedAt,report.checkedAt)&&clock-stamp(basis.issuedAt)<=12*3600000&&stamp(basis.issuedAt)<=clock&&a.every(r=>stamp(r.startTime)>=clock);
 // Equality of an old or future-dated issue is listing agreement, not a
 // current forecast. Require the actual direct-read clock and source state.
 const issue=exactClock(basis.issuedAt),freshIssue=Number.isFinite(clock)&&issue<=clock&&clock-issue<=12*3600000;
 // Field/window equality across independently generated presentations is
 // still listing evidence, but do not imply a verified generation clock.
 const generationState=(value,limit)=>value==null?'missing':Number.isFinite(exactClock(value))&&exactClock(value)>=issue&&exactClock(value)<=limit?'qualified':'invalid';
 const applicationReceipt=stamp(basis.savedSourceReadAt??basis.sourceReadAt??(partial&&report.sourceReadAt?report.sourceReadAt:report.unavailable?(basis.savedAt??report.checkedAt):report.sourceReadAt??report.checkedAt));
 const appGenerationState=generationState(row.appGeneration,applicationReceipt),sourceGenerationState=generationState(p.generatedAt,stamp(sourceReadAt));
 const generationAgreement=appGenerationState==='qualified'&&sourceGenerationState==='qualified'?(sameTime(row.appGeneration,p.generatedAt)?'same-generation':'different-generation'):'generation-unverified';
 const currentDirect=!report.unavailable&&!partial&&report.forecastRead==='direct'&&report.stale!==true&&sweepReceipt(report,checkedAt)&&issue<=applicationReceipt&&freshIssue&&appGenerationState!=='invalid'&&sourceGenerationState!=='invalid';
 const future=futureWindow(a,b,clock,scheduleValid&&(currentDirect||validPartial));
 const state=validPartial&&allMatch?'matched-future-subset':!partial&&allMatch&&a.length===b.length?(report.unavailable?'saved-reference-matched':currentDirect?'live-source-matched':'matching-source-not-current'):'window-or-content-differs';
 return {...row,elevationFt:elevation,matched,appPeriods:a.length,officialPeriods:b.length,state,freshIssue,currentDirect,scheduleValid,generationAgreement,appGenerationState,sourceGenerationState,futureWindow:future,differences:differences.slice(0,14)};
}
// Verify a reported two-presentation conflict separately from historical
// or current forecast agreement, using only the two permitted URLs.
const locations={kirkwood:[38.69,-120],heavenly:[38.92,-119.92],northstar:[39.3,-120.18],alpine:[39.14,-120.22],palisades:[39.19,-120.27],rose:[39.32,-119.89]};
function declaredConflict(id,report,checkedAt){
 const c=report?.generationConflict,canonical=urlFor(id),clock=stamp(checkedAt),issue=stamp(c?.issue),generation=stamp(c?.generatedAt);
 return !!c&&report.unavailable===true&&['same-generation-disputed','older-issue-returned','older-generation-returned'].includes(report.forecastRead)&&
  report.forecastSource===canonical&&[report.office,report.x,report.y].every((v,i)=>v===roster[id][i])&&
  sameTime(c.checkedAt,report.checkedAt)&&sweepReceipt(report,checkedAt)&&sameTime(report.returnedIssue,c.issue)&&sameTime(report.returnedGeneratedAt,c.generatedAt)&&
  Number.isFinite(issue)&&issue<=clock&&clock-issue<=12*3600000&&Number.isFinite(generation)&&issue<=generation&&generation<=clock&&
  Array.isArray(c.sources)&&c.sources.length===2&&new Set(c.sources).size===2&&c.sources.every(url=>[canonical,canonical+'?units=us'].includes(url));
}
function exactPairCell(id,raw){
 const p=raw?.properties,keys=['gridId','gridX','gridY'],cell=roster[id];
 if(!p||keys.some((k,i)=>p[k]!=null&&p[k]!==cell[i]))return false;
 if(!raw.geometry)return keys.every((k,i)=>p[k]===cell[i]);
 const [lat,lon]=locations[id],g=raw.geometry,ring=g?.coordinates?.[0];
 if(!(g?.type==='Polygon'&&g.coordinates.length===1&&Array.isArray(ring)&&ring.length===5&&ring.every(v=>Array.isArray(v)&&Number.isFinite(v[0])&&Number.isFinite(v[1])&&Math.abs(v[0]-lon)<.09&&Math.abs(v[1]-lat)<.09)&&ring[0][0]===ring[4][0]&&ring[0][1]===ring[4][1]))return false;
 const corners=ring.slice(0,4),turns=corners.map(([x,y],i)=>{const [u,v]=corners[(i+1)%4],[a,b]=corners[(i+2)%4];return (u-x)*(b-y)-(v-y)*(a-x)});
 return turns.every(v=>v>0)||turns.every(v=>v<0);
}
function checkReportedPairConflict(id,report,canonical,alternate,checkedAt){
 if(!report?.generationConflict)return null;
 if(!declaredConflict(id,report,checkedAt))return {state:'invalid-conflict-receipt'};
 if(!canonical?.body||!alternate?.body)return {state:'source-unavailable'};
 const c=report.generationConflict,reads=[canonical.body,alternate.body],ps=reads.map(r=>r.properties);
 if(!reads.every(r=>exactPairCell(id,r)))return {state:'target-unverified'};
 if(!ps.every(p=>sameTime(p.updateTime,c.issue)&&sameTime(p.generatedAt,c.generatedAt)))return {state:'different-source-clock'};
 const heights=ps.map(p=>!Number.isFinite(p.elevation?.value)||p.elevation.value<=0?null:p.elevation.unitCode==='wmoUnit:m'?Math.round(p.elevation.value/.3048):p.elevation.unitCode==='wmoUnit:ft'?Math.round(p.elevation.value):null);
 const dated=v=>typeof v==='string'&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(stamp(v));
 const complete=p=>Array.isArray(p.periods)&&p.periods.length>0&&p.periods.every((r,i)=>validPeriod(r)&&dated(r.startTime)&&dated(r.endTime)&&(!i||sameTime(p.periods[i-1].endTime,r.startTime))&&typeof r.name==='string'&&r.name.trim()&&r.name.length<=100&&Number.isFinite(r.temperature)&&r.temperature>=-100&&r.temperature<=140&&['F','C'].includes(r.temperatureUnit)&&typeof r.shortForecast==='string'&&r.shortForecast.trim()&&r.shortForecast.length<=200);
 if(!heights.every(h=>Number.isFinite(h)&&h>0)||!ps.every(complete))return {state:'incomplete-source-sequence'};
 const windows=ps.map(p=>p.periods.filter(r=>stamp(r.endTime)>stamp(checkedAt)));
 if(!windows.every(x=>x.length>0))return {state:'no-active-periods'};
 const differ=heights[0]!==heights[1]||windows[0].length!==windows[1].length||windows[0].some((r,i)=>!samePeriod(r,windows[1][i]));
 return {state:differ?'reobserved-same-clock-disagreement':'no-disagreement-in-recheck',issuedAt:c.issue,generatedAt:c.generatedAt};
}
export async function checkLiveNarrativeAgreement(fetcher=fetch,clock=Date.now){
 let stopped=null,independentRequests=0;
 const read=async(url,official=false)=>{
  if(official&&stopped!==null)return {failure:'source-denied',httpStatus:stopped};
  if(official)independentRequests++;
  try{
   const r=await fetcher(url,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(25000),headers:{'User-Agent':'Ridgepop evidence review','Accept':'application/geo+json, application/json','Cache-Control':'no-cache'}});
   if(!r.ok){if(official&&[401,403,429,451].includes(r.status))stopped=r.status;return {failure:'http-status',httpStatus:r.status}}
   const body=await r.json();return {body,readAt:new Date(clock()).toISOString()};
  }catch{return {failure:'source-unavailable'}}
 };
 const before=await read(PUBLIC_ORIGIN+'/api/version'),appRead=await read(PUBLIC_ORIGIN+'/api/mountain-forecast'),app=appRead.body;
 if(!app||!Array.isArray(app.reports)||!Number.isFinite(stamp(app.retrievedAt)))return {status:'narrative-agreement-incomplete',build:before.body?.build??null,reason:'app-forecast-unavailable',rows:[]};
 const receiptClock=clock(),appClock=stamp(app.retrievedAt);
 // Independently bound the age of the app receipt by when we actually read
 // it, not just by the issue relative to its own potentially cached clock.
 const receiptFresh=Number.isFinite(receiptClock)&&appClock<=receiptClock&&receiptClock-appClock<=15*60000;
 const receipt={appRetrievedAt:app.retrievedAt,auditReadAt:Number.isFinite(receiptClock)?new Date(receiptClock).toISOString():null,receiptFresh};
 // Read canonical once per cell in the initial batch. Only after this batch
 // finishes, read the fixed alternate representation explicitly used by the
 // app or in a prior or partial receipt. Never use a caller-provided URL,
 // probe unreviewed variants, or retry a denied host via another representation.
 const ids=Object.keys(roster),canonicals=await Promise.all(ids.map(id=>read(urlFor(id),true)));
 const initialRows=await Promise.all(ids.map(async(id,i)=>{
  const report=app.reports.find(r=>r.id===id),canonical=urlFor(id),selected=selectedSource(id,report),initial=canonicals[i];
  const compare=(result,source)=>({...compareNarrative(id,report,result.body,app.retrievedAt,source,result.readAt||app.retrievedAt),...(result.failure?{failure:result.failure,httpStatus:result.httpStatus}: {})});
  const alternateNeeded=selected===canonical+'?units=us'||report?.partialForecast?.reads?.some(x=>x.source===canonical+'?units=us')||declaredConflict(id,report,app.retrievedAt);
  const alternateRead=alternateNeeded?await read(canonical+'?units=us',true):null;
  return {id,report,canonical,selected,initial,alternateRead,compare};
 }));
 // A publisher may return an older issue or generated presentation to the
 // independent reader. Re-read that exact URL once, sequentially, only if
 // its identity, sequence and clocks are qualified and the app's direct
 // receipt is fresh. Do not retry same-generation content disagreement,
 // a newer publisher issue, malformed data, a denied source, or old app data.
 // Preserve both attempts; a subsequent match is a separate observation,
 // not retroactive agreement with the first response.
 const rows=[];
 for(const {id,report,canonical,selected,initial,alternateRead,compare} of initialRows){
  const recheck=async(result,source)=>{
   const first=compare(result,source),p=result.body?.properties;
   const appIssue=exactClock(first.appIssue),appGen=exactClock(first.appGeneration),sourceIssue=exactClock(first.officialIssue),sourceGen=exactClock(first.officialGeneration),readClock=exactClock(result.readAt);
   const candidate=stopped===null&&receiptFresh&&selected!=null&&report?.forecastRead==='direct'&&!report.unavailable&&report.stale!==true&&sweepReceipt(report,app.retrievedAt)&&
    Number.isFinite(appIssue)&&appIssue<=appClock&&appClock-appIssue<=12*3600000&&appGen>=appIssue&&appGen<=stamp(report.sourceReadAt??report.checkedAt)&&sourceGen>=sourceIssue&&sourceGen<=readClock&&
    Array.isArray(p?.periods)&&validSchedule(p.periods)&&Array.isArray(report.periods)&&validSchedule(report.periods)&&
    ((first.state==='different-issue'&&sourceIssue<appIssue)||(first.state==='window-or-content-differs'&&sourceIssue===appIssue&&sourceGen<appGen));
   if(!candidate)return first;
   const next=await read(source,true),second=compare(next,source),q=next.body?.properties;
   const nextIssue=exactClock(second.officialIssue),nextGen=exactClock(second.officialGeneration),nextClock=exactClock(next.readAt);
   const advanced=Number.isFinite(nextIssue)&&Number.isFinite(nextGen)&&nextGen>=nextIssue&&nextGen<=nextClock&&
    (nextIssue>sourceIssue||(nextIssue===sourceIssue&&nextGen>sourceGen))&&exactPairCell(id,next.body)&&Array.isArray(q?.periods)&&validSchedule(q.periods)&&second.state!=='target-unverified';
   // Equal-generation changes cannot repair the original disagreement.
   // An older, malformed or unavailable second read also cannot replace it.
   return {...(advanced?second:first),revalidation:{state:advanced?'advanced-qualified-clock':'no-qualified-advance',reason:sourceIssue<appIssue?'older-issue':'older-generation',first:{...first,readAt:result.readAt},second:{...second,readAt:next.readAt??null}}};
  };
  const canonicalComparison=await recheck(initial,canonical);
  const alternateComparison=alternateRead?await recheck(alternateRead,canonical+'?units=us'):null;
  const conflictEvidence=checkReportedPairConflict(id,report,initial,alternateRead,app.retrievedAt);
  const selectedComparison=selected===canonical?canonicalComparison:selected===canonical+'?units=us'?alternateComparison:null;
  const required=[canonicalComparison,...(alternateComparison?[alternateComparison]:[])];
  rows.push({...canonicalComparison,selectedSource:selected,selectedComparison,alternateComparison,conflictEvidence,
   fullAgreement:receiptFresh&&!!selectedComparison&&required.every(x=>x.state==='live-source-matched'),
   futureSubsetAgreement:receiptFresh&&!!selectedComparison&&required.every(x=>x.state==='matched-future-subset'),
   // Exact complete future period agreement is a separate diagnostic.
   // A direct but differing ongoing window must not hide matching later
   // windows, and a later-window match never promotes full agreement.
   futureWindowAgreement:receiptFresh&&!!selectedComparison&&required.every(x=>x.futureWindow?.complete)});
 }
 const after=await read(PUBLIC_ORIGIN+'/api/version');
 const build=before.body?.build,buildStable=typeof build==='string'&&/^[0-9a-f]{12}$/i.test(build)&&build===after.body?.build;
 const productionEvidenceEligible=receiptFresh&&buildStable;
 const liveMatched=productionEvidenceEligible?rows.filter(r=>r.fullAgreement).length:0,selectedRepresentationMatched=productionEvidenceEligible?rows.filter(r=>r.selectedComparison?.state==='live-source-matched').length:0;
 return {status:buildStable&&liveMatched===ids.length?'narrative-agreement-verified':'narrative-agreement-incomplete',
  checkedAt:new Date().toISOString(),build:buildStable?build:null,buildStable,buildBefore:build??null,buildAfter:after.body?.build??null,
  ...receipt,productionEvidenceEligible,
  scope:'Exact same-cell canonical and selected NWS representations; one publisher. Separate issue, generation, period boundaries and fields. One bounded exact-URL revalidation of qualified older clocks retains both attempts. Future-window agreement and stale matching are not complete current forecasts or actual snowfall.',
  liveMatched,selectedRepresentationMatched,canonicalMatched:productionEvidenceEligible?rows.filter(r=>r.state==='live-source-matched').length:0,partialMatched:productionEvidenceEligible?rows.filter(r=>r.futureSubsetAgreement).length:0,futureWindowsMatched:productionEvidenceEligible?rows.filter(r=>r.futureWindowAgreement).length:0,
  canonicalExactGenerationMatched:productionEvidenceEligible?rows.filter(r=>r.state==='live-source-matched'&&r.generationAgreement==='same-generation').length:0,
  selectedExactGenerationMatched:productionEvidenceEligible?rows.filter(r=>r.selectedComparison?.state==='live-source-matched'&&r.selectedComparison.generationAgreement==='same-generation').length:0,
  savedReferenceMatched:rows.filter(r=>r.selectedComparison?.state==='saved-reference-matched').length,total:ids.length,independentRequests,accessDenied:stopped,rows};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const result=await checkLiveNarrativeAgreement();console.log(JSON.stringify(result));if(process.argv.includes('--require-complete')&&result.status!=='narrative-agreement-verified')process.exitCode=1}
