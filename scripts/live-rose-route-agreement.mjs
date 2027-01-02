// Independently compare new public corridor forecast references against NWS.
// Does not use the Worker route or forecast parser, verify pavement/road access,
// activate watches, or create synthetic source records.
import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
import {pathToFileURL} from 'node:url';
const points=[
 ['South Reno',39.44975,-119.77658],
 ['SR-431 Bulls Eye',39.33788,-119.86161],
 ['Mt. Rose ski area',39.328,-119.885],
 ['Mt. Rose Highway summit',39.31163,-119.89983],
];
const H=3600000, finite=Number.isFinite;
const same=(a,b)=>finite(Date.parse(a))&&Date.parse(a)===Date.parse(b);
const recent=(t,now)=>finite(Date.parse(t))&&Date.parse(t)<=now+300000&&Date.parse(t)>=now-12*H;
function interval(s){
 const [start,duration,...extra]=String(s).split('/'),a=Date.parse(start),m=duration?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
 const ms=m?((((+m[1]||0)*24+(+m[2]||0))*60+(+m[3]||0))*60+(+m[4]||0))*1000:0;
 return !extra.length&&finite(a)&&ms>0?[a,a+ms]:null;
}
function metric(field,from,to,units,amount=false){
 const factor=units[field?.uom];
 if(!factor||!Array.isArray(field?.values))return null;
 const entries=field.values.map(x=>({x,i:interval(x.validTime)}));
 if(entries.some(x=>!x.i))return null;
 const rows=entries.filter(({i:[a,b]})=>a<to&&b>from);
 if(rows.length!==1)return null;
 const {x,i:[a,b]}=rows[0];
 if(!finite(x.value)||x.value<0||a>from||b<to||amount&&(a!==from||b!==to))return null;
 return amount?Math.round(x.value*factor*1000)/1000:Math.round(x.value*factor);
}
function expectedHour(h,g){
 const start=Date.parse(h.startTime),end=Date.parse(h.endTime);
 const f=finite(h.temperature)&&['C','F'].includes(h.temperatureUnit)?h.temperatureUnit==='F'?h.temperature:h.temperature*1.8+32:null;
 const chance=h.probabilityOfPrecipitation;
 return {start,end,temperatureF:f,daylight:typeof h.isDaytime==='boolean'?h.isDaytime:null,
  forecast:typeof h.shortForecast==='string'?h.shortForecast.slice(0,150):null,
  wind:typeof h.windSpeed==='string'&&h.windSpeed?[h.windDirection,h.windSpeed].filter(Boolean).join(' ').slice(0,40):null,
  precipChance:chance?.unitCode==='wmoUnit:percent'&&finite(chance.value)&&chance.value>=0&&chance.value<=100?chance.value:null,
  gustMph:metric(g.windGust,start,end,{'wmoUnit:km_h-1':1/1.609344,'wmoUnit:m_s-1':2.236936,'wmoUnit:mi_h-1':1}),
  snowLevelFt:metric(g.snowLevel,start,end,{'wmoUnit:m':1/.3048,'wmoUnit:ft':1}),
  precipAmountIn:metric(g.quantitativePrecipitation,start,end,{'wmoUnit:mm':1/25.4,'wmoUnit:m':1000/25.4,'wmoUnit:in':1},true)};
}
const warningKey=(event,start,end,expires)=>JSON.stringify([event,start,end,expires]);
function alertsMatch(app,source,now){
 if(app?.incomplete||!Array.isArray(app?.warnings)||!Array.isArray(source?.features))return false;
 const expected=[];
 for(const item of source.features){
  const a=item?.properties;if(a?.status!=='Actual'||a.messageType==='Cancel')continue;
  const start=Date.parse(a.onset||a.effective),expires=Date.parse(a.expires),end=a.ends==null?null:Date.parse(a.ends);
  if(!a.event||!finite(start)||!(expires>now)||end!==null&&!(start<end))return false;
  if(end===null||end>now)expected.push(warningKey(String(a.event).slice(0,90),start,end,expires));
 }
 return JSON.stringify(expected.sort())===JSON.stringify(app.warnings.map(a=>warningKey(a.event,a.start,a.end,a.expires)).sort());
}
// Preserve bounded diagnostics even when source issues differ. Otherwise a
// real withholding/revalidation failure is indistinguishable from a stale
// value that was presented as current, precisely when troubleshooting matters.
function corridorDiagnostic(v,kind){
 if(!v||typeof v!=='object')return null;
 const state=x=>typeof x==='string'&&/^[a-z0-9-]{1,70}$/.test(x)?x:null;
 const stamp=x=>typeof x==='string'&&x.length<=40&&Number.isFinite(Date.parse(x))?x:null;
 const result={state:state(v.state),reason:state(v.reason)};
 for(const k of ['initialHourlyIssue','initialGridIssue','peerHourlyIssue','peerGridIssue','recheckHourlyIssue','recheckGridIssue','retainedHourlyIssue','retainedGridIssue','hourlyIssue'])if(Object.hasOwn(v,k))result[k]=stamp(v[k]);
 if(kind==='peer')result.peerGrid=typeof v.peerGrid==='string'&&/^[A-Z]{3}\/\d{1,3},\d{1,3}$/.test(v.peerGrid)?v.peerGrid:null;
 if(kind==='grid')result.selected=['geojson','jsonld'].includes(v.selected)?v.selected:null;
 if(Array.isArray(v.attempts))result.attempts=v.attempts.slice(0,2).map(a=>({...(kind==='grid'?{format:['geojson','jsonld'].includes(a?.format)?a.format:null}:{product:['hourly','grid'].includes(a?.product)?a.product:null,requested:a?.requested===true}),state:state(a?.state),issue:stamp(a?.issue)}));
 return result;
}
export function compareRoseReference(point,app,metadata,hourly,grid,alerts,now){
 const [name,lat,lon]=point,p=metadata?.properties,h=hourly?.properties,g=grid?.properties;
 const id=p&&[p.gridId,p.gridX+','+p.gridY].join('/');
 const issueRelation=(appAt,sourceAt)=>!finite(Date.parse(appAt))||!finite(Date.parse(sourceAt))?'clock-unverified':same(appAt,sourceAt)?'same':Date.parse(appAt)<Date.parse(sourceAt)?'app-older':'independent-source-older';
 const result={name,grid:id??null,state:'unverified',hourlyMatched:0,knownFields:0,unknownFields:0,alertsMatched:false,
  issues:{hourly:{appAt:app?.issuedAt??null,sourceAt:h?.updateTime??null,relation:issueRelation(app?.issuedAt,h?.updateTime)},grid:{appAt:app?.gridIssuedAt??null,sourceAt:g?.updateTime??null,relation:issueRelation(app?.gridIssuedAt,g?.updateTime)}}};
 if(app){result.appUnavailable=app.unavailable===true;
  if(app.officePeerLag)result.appOfficePeerLag=corridorDiagnostic(app.officePeerLag,'peer');
  if(app.gridRepresentationCheck)result.appGridRepresentationCheck=corridorDiagnostic(app.gridRepresentationCheck,'grid');
  if(app.archiveRevalidation)result.appArchiveRevalidation=corridorDiagnostic(app.archiveRevalidation,'archive');
  if(app.archiveConstraint)result.appArchiveConstraint=Object.fromEntries(['hourly','grid'].filter(k=>['older-issue','disputed'].includes(app.archiveConstraint[k])).map(k=>[k,app.archiveConstraint[k]]));
  if(app.archiveIssue)result.appArchiveIssue=Object.fromEntries(['issuedAt','gridIssuedAt','checkedAt'].filter(k=>typeof app.archiveIssue[k]==='string'&&app.archiveIssue[k].length<=40&&Number.isFinite(Date.parse(app.archiveIssue[k]))).map(k=>[k,app.archiveIssue[k]]));
 }
 if(!app||!p||!h||!g)return {...result,state:'source-unavailable'};
 if(app.name!==name||app.lat!==lat||app.lon!==lon||app.gridId!==id||p.gridId!=='REV'||g.gridId!==p.gridId||g.gridX!==p.gridX||g.gridY!==p.gridY||['gridId','gridX','gridY'].some(k=>h[k]!=null&&h[k]!==p[k]))return {...result,state:'grid-mismatch'};
 if(!same(app.issuedAt,h.updateTime)||!same(app.gridIssuedAt,g.updateTime))return {...result,state:'different-issue'};
 if(!recent(h.updateTime,now)||!recent(g.updateTime,now)||app.unavailable||app.archiveConstraint)return {...result,state:'stale-or-disputed'};
 const e=h.elevation,ft=e?.unitCode==='wmoUnit:m'?e.value/.3048:e?.unitCode==='wmoUnit:ft'?e.value:null;
 if(!finite(ft)||Math.round(ft)!==app.elevationFt||!Array.isArray(h.periods)||!Array.isArray(app.hours))return {...result,state:'elevation-or-hourly-schema'};
 if(name==='Mt. Rose Highway summit'){
  result.roadElevationFt=8911;result.gridElevationFt=Math.round(ft);result.gridElevationDifferenceFt=Math.round(ft)-8911;
  if(app.roadElevationFt!==8911||app.elevationSource!=='https://fhwaapps.fhwa.dot.gov/bywaysp/byway/2034'||app.gridElevationDifferenceFt!==result.gridElevationDifferenceFt)return {...result,state:'road-elevation-mismatch'};
  result.passGridComparable=Math.abs(result.gridElevationDifferenceFt)<=300;
 }
 const raw=h.periods.map(x=>expectedHour(x,g)).filter(x=>x.end-x.start===H);
 const valid=raw.filter(a=>!raw.some(b=>a!==b&&a.start<b.end&&a.end>b.start));
 let mismatch=0;
 const liveHours=app.hours.filter(r=>r.end>now&&r.start<now+72*H);
 const keys=liveHours.map(r=>r.start+':'+r.end);
 if(new Set(keys).size!==keys.length)return {...result,state:'duplicate-app-hours'};
 for(const hour of liveHours){
  const rows=valid.filter(r=>r.start===hour.start&&r.end===hour.end);
  if(rows.length!==1){mismatch++;continue}
  let agree=true;
  for(const k of ['temperatureF','daylight','forecast','wind','precipChance','gustMph','snowLevelFt','precipAmountIn']){
   const v=rows[0][k];if(v===null)result.unknownFields++;else result.knownFields++;
   if(hour[k]!==v){agree=false;mismatch++}
  }
  if(agree)result.hourlyMatched++;
 }
 // Compare complete future source windows that were valid at the app read;
 // a gap in the app cannot pass merely because the remaining rows agree.
 const expected=valid.filter(r=>r.end>now&&r.start<now+72*H);
 const appKeys=new Set(app.hours.map(r=>r.start+':'+r.end));
 result.sourceHours=expected.length; result.missingHours=expected.filter(r=>!appKeys.has(r.start+':'+r.end)).length;
 result.alertsMatched=alertsMatch(app,alerts,now);
 result.state=mismatch||result.missingHours?'hourly-mismatch':!result.hourlyMatched||!result.knownFields?'no-verified-hours':!result.alertsMatched?'alert-coverage-unverified':'matched-source-issue-and-known-fields';
 return result;
}
// Re-read only an explicitly older, valid representation, once per product.
// Keep the first and second receipts; never seek an older issue to match the app.
// No cache-busting, another publisher or another grid. An NWS refusal stops
// subsequent requests in this independent session, including revalidation.
export async function checkRoseRoute({fetcher=fetch,origin=PUBLIC_ORIGIN,clock=Date.now,readApp}={}){
 let accessBlocked=null,independentRequests=0,revalidationRequests=0;
 const canonical='application/geo+json, application/json';
 const read=async(url,accept=canonical,reason='initial')=>{
  const nws=url.startsWith('https://api.weather.gov/');
  if(nws&&accessBlocked)return {data:null,receipt:{url,accept,reason,state:'suppressed-after-denial',requested:false,deniedAt:accessBlocked.checkedAt}};
  const receipt={url,accept,reason,requested:true,startedAt:new Date(clock()).toISOString()};
  if(nws){independentRequests++;if(reason==='older-issue')revalidationRequests++}
  try{
   const r=await fetcher(url,{headers:{Accept:accept,'Cache-Control':'no-cache','User-Agent':'Ridgepop public forecast audit (ridgepop.com)'},cache:'no-store',signal:AbortSignal.timeout(20000)});
   receipt.status=r.status;receipt.checkedAt=new Date(clock()).toISOString();
   if(!r.ok){
    receipt.state='http-error';
    if(nws&&[401,403,429,451].includes(r.status)&&!accessBlocked)accessBlocked={url,httpStatus:r.status,checkedAt:receipt.checkedAt};
    return {data:null,receipt};
   }
   const data=await r.json();receipt.state='read';receipt.checkedAt=new Date(clock()).toISOString();receipt.issue=data?.properties?.updateTime??null;
   return {data,receipt};
  }catch{return {data:null,receipt:{...receipt,state:'transport-or-parse-error',checkedAt:new Date(clock()).toISOString()}}}
 };
 const checkedAt=clock(),app=readApp?await readApp(origin+'/api/return-weather-rose'):(await read(origin+'/api/return-weather-rose')).data,results=[];
 const base={checkedAt:new Date(checkedAt).toISOString(),appRetrievedAt:app?.retrievedAt??null,matched:0,total:points.length};
 if(app?.group!=='rose'||!Array.isArray(app?.points)||app.points.length!==points.length||new Set(app.points.map(p=>p?.name)).size!==points.length)return {...base,status:'app-schema-unverified'};
 const observed=Date.parse(app.retrievedAt),afterApp=clock();
 if(!finite(observed)||observed>afterApp+60000||afterApp-observed>5*60000)return {...base,status:'app-retrieval-clock-unverified'};
 const matchingCell=(data,p,kind)=>{
  const prop=data?.properties;if(!prop||!finite(Date.parse(prop.updateTime)))return false;
  const keys=['gridId','gridX','gridY'];
  return kind==='grid'?keys.every(k=>prop[k]===p[k]):Array.isArray(prop.periods)&&keys.every(k=>prop[k]==null||prop[k]===p[k]);
 };
 const reconcile=async(initial,url,appAt,p,kind)=>{
  const first=Date.parse(initial.data?.properties?.updateTime),wanted=Date.parse(appAt);
  const receipts=[initial.receipt];
  if(accessBlocked||!matchingCell(initial.data,p,kind)||!finite(wanted)||first>=wanted)return {selected:initial,receipts};
  const next=await read(url,'application/geo+json','older-issue');receipts.push(next.receipt);
  const later=Date.parse(next.data?.properties?.updateTime);
  // Select only an independently newer and exact-cell representation.
  // If newer than the app, the comparison still fails (app older).
  return {selected:matchingCell(next.data,p,kind)&&later>first?next:initial,receipts};
 };
 for(const point of points){
  const [name,lat,lon]=point,key=lat.toFixed(4)+','+lon.toFixed(4),appPoint=app.points.find(r=>r?.name===name);
  const [meta,alert]=await Promise.all([read('https://api.weather.gov/points/'+key),read('https://api.weather.gov/alerts/active?point='+key)]);
  const p=meta.data?.properties;
  const url=p?.gridId==='REV'&&Number.isSafeInteger(p.gridX)&&Number.isSafeInteger(p.gridY)&&p.gridX>=0&&p.gridY>=0&&p.gridX<1000&&p.gridY<1000?'https://api.weather.gov/gridpoints/REV/'+p.gridX+','+p.gridY:null;
  const [hourly,grid]=url?await Promise.all([read(url+'/forecast/hourly'),read(url)]):[{data:null,receipt:{state:'mapping-unverified',requested:false}},{data:null,receipt:{state:'mapping-unverified',requested:false}}];
  const h=url?await reconcile(hourly,url+'/forecast/hourly',appPoint?.issuedAt,p,'hourly'):{selected:hourly,receipts:[hourly.receipt]};
  const g=url?await reconcile(grid,url,appPoint?.gridIssuedAt,p,'grid'):{selected:grid,receipts:[grid.receipt]};
  results.push({...compareRoseReference(point,appPoint,meta.data,h.selected.data,g.selected.data,alert.data,observed),
   sourceReceipts:{metadata:meta.receipt,alerts:alert.receipt,hourly:h.receipts,grid:g.receipts},selectedSourceReceipt:{hourly:h.selected.receipt,grid:g.selected.receipt}});
 }
 const matched=results.filter(r=>r.state==='matched-source-issue-and-known-fields').length,completed=clock(),receiptFresh=completed-observed<=5*60000&&completed>=observed-60000;
 return {...base,completedAt:new Date(completed).toISOString(),scope:'Exact NWS grid, issues, hourly forecast fields and alert list; one bounded revalidation per older product; no measured road condition, closure clearance or real trip timing',matched,independentRequests,revalidationRequests,accessBlocked,receiptFresh,status:matched===points.length&&receiptFresh&&!accessBlocked?'rose-route-agreement-verified':'rose-route-agreement-incomplete',results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const r=await checkRoseRoute();console.log(JSON.stringify(r));if(r.status!=='rose-route-agreement-verified')process.exitCode=1}
