import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
// Independently compare the production forecast JSON against the official
// NWS numerical grid. Only the audited target roster is shared with the app;
// no Worker interval conversion, summing, archival or comparison code is used.
// App GETs are the normal public forecast reads (which may retain forecast
// evidence); no monitor run, notification, subscription or deployment is called.
import {pathToFileURL} from 'node:url';
import {forecastPoints} from '../worker/forecast-history.js';
import {compareSkiFields} from './ski-outlook-source-fields.mjs';

const ORIGIN=PUBLIC_ORIGIN;
const endpoints={base:'/api/storm-base',mid:'/api/storm-mid',upper:'/api/storm-brief'};
const HOUR=3600000;
const stamp=t=>Number.isFinite(t)?new Date(t).toISOString():null;
const parse=v=>typeof v==='string'?Date.parse(v):NaN;
const sameTime=(a,b)=>Number.isFinite(parse(a))&&parse(a)===parse(b);
const gridURL=p=>'https://api.weather.gov/gridpoints/'+p.office+'/'+p.x+','+p.y;
const gridId=p=>[p.office,p.x,p.y].join('/');
const fresh=(issued,now)=>Number.isFinite(parse(issued))&&parse(issued)<=now+60000&&now-parse(issued)<=12*HOUR;
const finiteInches=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const round6=n=>Number(n.toFixed(6));
const round10=n=>Math.round(n*10)/10;
const list=v=>Array.isArray(v)?v:[];

// Parse official validTime and convert only the documented snowfall distance
// units. A missing quantity stays null. Exact retransmissions count once;
// every conflicting overlap stays unknown on both sides, not an extra inch.
function readIntervals(properties){
 const field=properties?.snowfallAmount;
 const factor={'wmoUnit:mm':1/25.4,'wmoUnit:cm':1/2.54,'wmoUnit:m':1/.0254,'wmoUnit:in':1}[field?.uom];
 if(!factor||!Array.isArray(field?.values)||!field.values.length)return null;
 const unique=new Map();
 for(const r of field.values){
  const parts=typeof r?.validTime==='string'?r.validTime.split('/'):[];
  const [start,duration]=parts;
  const m=duration?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  const from=parse(start),delta=m?((((+m[1]||0)*24+(+m[2]||0))*60+(+m[3]||0))*60+(+m[4]||0))*1000:0;
  if(parts.length!==2||!Number.isFinite(from)||!Number.isFinite(delta)||delta<=0||!Number.isFinite(from+delta)||!Number.isFinite(new Date(from+delta).getTime())||(r.value!==null&&!finiteInches(r.value)))return null;
  const to=from+delta,key=JSON.stringify([from,to,r.value]);
  unique.set(key,{from,to,inches:r.value===null?null:r.value*factor});
 }
 const rows=[...unique.values()].sort((a,b)=>a.from-b.from||a.to-b.to);
 return rows.map(r=>({...r,inches:rows.some(other=>other!==r&&other.from<r.to&&other.to>r.from)?null:r.inches}));
}
const signature=(from,to,inches)=>JSON.stringify([from,to,inches===null?null:round6(inches)]);
function matchIntervals(raw,app){
 if(!Array.isArray(app))return {matched:0,expected:raw.length,extra:0,invalid:1};
 const expected=new Map();
 for(const r of raw){const key=signature(r.from,r.to,r.inches);expected.set(key,(expected.get(key)||0)+1)}
 let matched=0,extra=0,invalid=0;
 for(const r of app){
  const a=parse(r?.start),b=parse(r?.end);
  if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a||(r?.inches!==null&&!finiteInches(r?.inches))){invalid++;continue}
  const key=signature(a,b,r.inches),count=expected.get(key)||0;
  if(count){expected.set(key,count-1);matched++}else extra++;
 }
 return {matched,expected:raw.length,extra,invalid};
}
function sumExact(rows,start,end){
 let cursor=start,total=0;
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return null;
 for(const r of rows){
  if(r.to<=start||r.from>=end)continue;
  if(r.from!==cursor||r.to>end||r.inches===null)return null;
  cursor=r.to;total+=r.inches;
 }
 return cursor===end?round10(total):null;
}
function verifyTotals(raw,app){
 const named=['full','fullComplete','remaining','remainingComplete','next24','complete24','days2to7','nextStorm','afterAlert'];
 const totals=[...named.map(k=>app[k]),...list(app.windows),...list(app.dailyWindows),
  ...list(app.events).flatMap(e=>[e?.full,e?.remaining])].filter(Boolean);
 let matched=0,unknown=0,mismatch=0;
 for(const t of totals){
  if(t.inches===null){unknown++;continue}
  const expected=sumExact(raw,parse(t.start),parse(t.end));
  if(!finiteInches(t.inches)||expected===null||Math.abs(expected-t.inches)>1e-7)mismatch++;
  else matched++;
 }
 return {matched,unknown,mismatch};
}
export function compareGrid(point,app,raw,now=Date.now()){
 const base={id:point.id,band:point.band,grid:gridId(point),
  appIssue:stamp(parse(app?.issuedAt)),sourceIssue:stamp(parse(raw?.properties?.updateTime)),...(app?.gridRead?.state==='older-response-retained'?{appGridReadState:'older-response-retained',appOlderResponseIssue:stamp(parse(app.olderResponseAt)),appOlderResponseCheckedAt:stamp(parse(app.olderResponseCheckedAt)),appRetainedCheckedAt:stamp(parse(app.retainedGrid?.capturedAt))}:{})};
 const p=raw?.properties;
 const result=state=>({...base,state});
 if(!app||!p)return result('source-unavailable');
 const expectedSource=gridURL(point);
 if(app.office!==point.office||app.x!==point.x||app.y!==point.y||app.band!==point.band||app.id!==point.id||app.source!==expectedSource||p.gridId!==point.office||p.gridX!==point.x||p.gridY!==point.y)return result('grid-mismatch');
 if(!fresh(app.issuedAt,now)||!fresh(p.updateTime,now)||app.stale||app.unavailable)return result('stale-or-unavailable');
 if(!sameTime(app.issuedAt,p.updateTime))return result('different-issue');
 if(p.elevation?.unitCode!=='wmoUnit:m'||!Number.isFinite(p.elevation.value)||Math.round(p.elevation.value/.3048)!==app.gridElevationFt||app.gridElevationFt<=0)return result('elevation-unverified');
 if(list(app.gridDisputes).length)return result('same-issue-disputed');
 const rows=readIntervals(p);
 if(!rows)return result('raw-intervals-unverified');
 const intervals=matchIntervals(rows,app.intervals),totals=verifyTotals(rows,app);
 const numeric=rows.filter(row=>row.inches!==null).length;
 const mismatch=intervals.matched!==intervals.expected||intervals.extra||intervals.invalid||totals.mismatch;
 const a=app.rawGridArchive,archiveClock=parse(a?.checkedAt),archiveReceipt=a?.state==='retained'&&a.source===expectedSource&&sameTime(a.issue,p.updateTime)&&
  parse(a.issue)<=archiveClock&&archiveClock<=now+60000&&now-archiveClock<=15*60000&&a.intervals===rows.length&&a.numericIntervals===numeric?'matched-receipt':'unverified';
 return {...base,state:mismatch?'amount-mismatch':!numeric||!totals.matched?'amounts-unverified':'matched-source',elevationFt:app.gridElevationFt,intervals,totals,numericIntervals:numeric,archiveReceipt};
}

// Bound concurrent independent NWS requests and reuse identical geographic
// cells, while preserving all 18 individually named resort/elevation targets.
async function limited(items,limit,fn){
 let index=0;
 const out=new Array(items.length);
 await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
  for(let i;(i=index++)<items.length;)out[i]=await fn(items[i]);
 }));
 return out;
}
export async function checkLiveGridAgreement({fetcher=fetch,origin=ORIGIN,clock=Date.now,onSkiCapture=null}={}){
 const bands=Object.keys(endpoints),points=bands.flatMap(band=>forecastPoints(band));
 const urls=[...new Set(points.map(gridURL))];
 let accessBlocked=null;
 const actualRequests={initial:0,revalidation:0,alternate:0};
 async function read(url,accept='application/geo+json, application/json',phase='initial'){
  const nws=url.startsWith('https://api.weather.gov/');
  if(nws&&accessBlocked)return {data:null,receipt:{url,accept,state:'suppressed-after-denial',requested:false,deniedAt:accessBlocked.checkedAt}};
  const startedAt=stamp(clock());if(nws)actualRequests[phase]++;
  let r;
  try{r=await fetcher(url,{signal:AbortSignal.timeout(25000),cache:'no-store',headers:{accept,'user-agent':`TahoeSignalAudit/1.0 (${PUBLIC_ORIGIN})`,'cache-control':'no-cache'}})}
  catch(e){return {data:null,receipt:{url,accept,requested:true,startedAt,checkedAt:stamp(clock()),state:'transport-error',transportFailure:e?.name==='TimeoutError'?'timeout':e?.name==='AbortError'?'aborted':'network-error'}}}
  const receipt={url,accept,requested:true,startedAt,checkedAt:stamp(clock()),status:r.status,date:r.headers.get('date'),lastModified:r.headers.get('last-modified'),age:r.headers.get('age'),contentType:r.headers.get('content-type'),retryAfter:r.headers.get('retry-after')};
  if(!r.ok){
   if(nws&&[401,403,429,451].includes(r.status)&&!accessBlocked)accessBlocked={url,httpStatus:r.status,checkedAt:receipt.checkedAt};
   return {data:null,receipt:{...receipt,state:'http-error'}};
  }
  let data;try{data=await r.json()}catch{return {data:null,receipt:{...receipt,state:'response-invalid'}}}
  // JSON-LD requires both the documented MIME type and its context, even
  // when the JSON document happens to contain a properties object.
  if(accept==='application/ld+json'){
   if(!/^application\/ld\+json(?:\s*;|$)/i.test(receipt.contentType||'')||!data||typeof data!=='object'||Array.isArray(data)||!Object.hasOwn(data,'@context'))return {data:null,receipt:{...receipt,state:'representation-invalid'}};
   if(!data.properties)data={properties:data};
  }
  return {data,receipt:{...receipt,state:'response-read'}};
 }
 const started=clock();
 const [appReads,rawReads]=await Promise.all([
  limited(bands,1,band=>read(origin+endpoints[band])),
  limited(urls,4,url=>read(url))
 ]);
 const firstCheck=clock();
 const app=new Map(bands.map((b,i)=>[b,appReads[i].data]));
 const appReceipts=new Map(bands.map((b,i)=>[b,appReads[i].receipt]));
 const sources=new Map(urls.map((url,i)=>[url,rawReads[i]]));
 const appDiagnostic=(point,checkedAt)=>{
  const feed=app.get(point.band),receipt=appReceipts.get(point.band),reports=list(feed?.reports).filter(r=>r?.id===point.id),age=parse(feed?.retrievedAt);
  const reason=receipt?.state!=='response-read'?receipt?.state??'read-unverified':!feed||feed.band!==point.band?'band-mismatch':!Array.isArray(feed.reports)?'report-list-invalid':!Number.isFinite(age)?'retrieval-clock-missing':age>checkedAt+60000?'retrieval-clock-future':checkedAt-age>15*60000?'retrieval-clock-expired':!reports.length?'target-missing':reports.length!==1?'target-duplicate':'verified-receipt';
  return {reason,receipt:receipt??null,retrievedAt:stamp(age),matchingRows:reports.length,report:reason==='verified-receipt'?reports[0]:null};
 };
 const appReport=(point,checkedAt)=>appDiagnostic(point,checkedAt).report;
 const initial=points.map(point=>{
  const report=appReport(point,firstCheck);
  return report?compareGrid(point,report,sources.get(gridURL(point)).data,firstCheck):{id:point.id,band:point.band,grid:gridId(point),state:'app-source-unverified'};
 });
 // Revalidate the exact official cell once for an older issue or a transient
 // service failure. Never immediately retry a denial, throttle, malformed
 // response or a publisher-directed wait (Retry-After).
 const retryable=receipt=>{
  if(receipt?.retryAfter!=null&&String(receipt.retryAfter).trim()!=='0')return false;
  return [408,500,502,503,504,520].includes(receipt?.status)||receipt?.state==='transport-error'&&['timeout','network-error'].includes(receipt.transportFailure);
 };
 const older=a=>a?.state==='different-issue'&&parse(a.sourceIssue)<parse(a.appIssue);
 const retryUrls=[...new Set(points.flatMap((point,i)=>{
  const url=gridURL(point),report=appReport(point,firstCheck),a=initial[i];
  return older(a)||a.state==='source-unavailable'&&report&&!report.stale&&!report.unavailable&&fresh(report.issuedAt,firstCheck)&&retryable(sources.get(url)?.receipt)?[url]:[];
 }))];
 const retryReads=await limited(retryUrls,4,url=>read(url,'application/geo+json','revalidation')),retry=new Map(retryUrls.map((url,i)=>[url,retryReads[i]])),retryAt=clock();
 const second=points.map(point=>{const r=retry.get(gridURL(point)),report=appReport(point,retryAt);return !r?null:report?compareGrid(point,report,r.data,retryAt):{state:'app-source-unverified'}});
 // One final alternate official representation only when BOTH earlier
 // responses were valid older issues. Never retry a denial or malformed
 // response, invent a cache-busting URL, or compare different issue values.
 const alternateUrls=[...new Set(points.flatMap((point,i)=>older(initial[i])&&older(second[i])?[gridURL(point)]:[]))];
 const alternateReads=await limited(alternateUrls,4,url=>read(url,'application/ld+json','alternate')),alternate=new Map(alternateUrls.map((url,i)=>[url,alternateReads[i]])),checkedAt=clock();
 const select=(a,b)=>{
  if(a.state==='matched-source'){
   if((b.sourceIssue===a.appIssue&&b.state!=='matched-source')||b.state==='app-source-unverified'||b.state==='stale-or-unavailable'||b.state==='different-issue'&&parse(b.sourceIssue)>parse(a.appIssue))return b;
   return a;
  }
  if(a.state==='source-unavailable')return b.state==='source-unavailable'?a:b;
  return older(a)&&b.state!=='source-unavailable'&&!(b.state==='different-issue'&&parse(b.sourceIssue)<parse(a.sourceIssue))?b:a;
 };
 const skiTargets=[],choiceTargets=[];
 const targets=points.map((point,i)=>{
  const a=initial[i],url=gridURL(point),first=sources.get(url),r=retry.get(url),report=appReport(point,checkedAt),b=second[i],third=alternate.get(url);
  let chosen=r?select(a,b):a;
  // A single shared grid may have been rechecked for a different named
  // target. Any same-issue contradiction or newer issue must invalidate a
  // previous match for this target as well; a third older response never
  // creates a false pass.
  const c=third?(report?compareGrid(point,report,third.data,checkedAt):{...a,state:'app-source-unverified'}):null;
  if(c)chosen=select(chosen,c);
  if(!report)chosen={...chosen,state:'app-source-unverified'};
  // Audit the precise same official bytes used for the quantitative grid.
  // Any independently read same-issued contradictory weather fields prevent
  // a pass, even when a shared-cell snow amount matched on another read.
  const candidate=chosen===c?third:chosen===b?r:first;
  const ski=compareSkiFields(point,report,candidate?.data,app.get(point.band)?.retrievedAt,chosen);
  const independentlyMatched=[{comparison:a,read:first},{comparison:b,read:r},{comparison:c,read:third}].filter(x=>x.comparison?.state==='matched-source'&&x.read&&x.read!==candidate);
  if(ski.state==='matched-source'){
   for(const x of independentlyMatched){
    const other=compareSkiFields(point,report,x.read.data,app.get(point.band)?.retrievedAt,x.comparison);
    if(other.state!=='matched-source'){ski.state='same-issue-weather-disagreement';ski.dates=other.dates;ski.disputedSourceReceipt=x.read.receipt;break}
   }
  }
  const {dates,...basis}=ski;choiceTargets.push({...basis,elevationFt:chosen.elevationFt,dates});skiTargets.push({...basis,sourceReceipt:candidate?.receipt??null,dates:dates.map(({expected,app,...date})=>date)});
  const {report:received,...appCheck}=appDiagnostic(point,checkedAt);
  return {...chosen,appCheck,sourceReceipt:first.receipt,...(r?{initialState:a.state,initialSourceIssue:a.sourceIssue,revalidation:{state:b.state,sourceIssue:b.sourceIssue,receipt:r.receipt}}:{}),
   ...(third?{alternateRepresentation:{state:c.state,sourceIssue:c.sourceIssue,receipt:third.receipt}}:{})};
 });
 if(onSkiCapture)onSkiCapture({checkedAt,accessBlocked,feeds:Object.fromEntries(app),targets:choiceTargets});
 const matched=targets.filter(t=>t.state==='matched-source').length,matchedSki= skiTargets.filter(t=>t.state==='matched-source').length,dates=skiTargets.flatMap(t=>t.dates);
 const skiOutlook={status:matchedSki===points.length&&!accessBlocked?'ski-outlook-source-agreement-verified':'ski-outlook-source-agreement-incomplete',checkedAt:stamp(checkedAt),scope:'Same independent NWS grid responses, exact seven Pacific date windows and weather fields. Matching unavailable fields is not complete usable weather coverage or slope/road safety.',matched:matchedSki,total:points.length,matchedDates:dates.filter(d=>d.state==='matched-source').length,totalDates:points.length*7,knownFields:dates.reduce((n,d)=>n+(d.populated?.length||0),0),matchedKnownFields:dates.filter(d=>d.state==='matched-source').reduce((n,d)=>n+(d.populated?.length||0),0),unknownFields:dates.reduce((n,d)=>n+(d.unknown?.length||0),0),targets:skiTargets};
 return {status:matched===points.length&&!accessBlocked?'grid-source-agreement-verified':'grid-source-agreement-incomplete',
  scope:'Sequential app band reads with per-band HTTP/body/clock/target receipts; independent NWS reads are bounded and stop after first publisher denial. Exact NWS quantitative forecast intervals and numeric sums only; not measured snowfall, forecast skill, road access or UI. At most one explicit GeoJSON revalidation for an older issue or a transient failure and, if both replies remain older, one JSON-LD representation check; all source receipts preserved.',
  startedAt:stamp(started),checkedAt:stamp(checkedAt),matched,total:points.length,archiveReceipts:targets.filter(t=>t.state==='matched-source'&&t.archiveReceipt==='matched-receipt').length,independentGridRequests:actualRequests.initial+actualRequests.revalidation+actualRequests.alternate,initialGridRequests:actualRequests.initial,revalidationRequests:actualRequests.revalidation,alternateRepresentationRequests:actualRequests.alternate,accessBlocked,appBands:bands.map(b=>({band:b,receipt:appReceipts.get(b),retrievedAt:stamp(parse(app.get(b)?.retrievedAt)),reportCount:Array.isArray(app.get(b)?.reports)?app.get(b).reports.length:null})),targets,skiOutlook};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const {readChoiceBuild,checkCapturedSkiChoice}=await import('./ski-choice-replay.mjs');const buildBefore=await readChoiceBuild(fetch,ORIGIN);let capture=null;const r=await checkLiveGridAgreement({onSkiCapture:c=>{capture=c}}),{skiOutlook,...grid}=r;console.log(JSON.stringify(grid));console.log(JSON.stringify(skiOutlook));const choice=await checkCapturedSkiChoice({capture,fetcher:fetch,origin:ORIGIN,buildBefore,trustedPage:async()=>{const {default:worker}=await import('../dist/server/index.js');const res=await worker.fetch(new Request(ORIGIN+'/'),{});return res.ok?res.text():null}});console.log(JSON.stringify(choice));if(grid.status!=='grid-source-agreement-verified'||skiOutlook.status!=='ski-outlook-source-agreement-verified'||choice.status!=='ski-choice-replay-verified')process.exitCode=1}
 catch{console.error('Independent NWS grid audit unavailable');process.exitCode=1}
}
