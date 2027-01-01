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
 if(!finite(x.value)||a>from||b<to||amount&&(a!==from||b!==to))return null;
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
export function compareRoseReference(point,app,metadata,hourly,grid,alerts,now){
 const [name,lat,lon]=point,p=metadata?.properties,h=hourly?.properties,g=grid?.properties;
 const id=p&&[p.gridId,p.gridX+','+p.gridY].join('/');
 const issueRelation=(appAt,sourceAt)=>!finite(Date.parse(appAt))||!finite(Date.parse(sourceAt))?'clock-unverified':same(appAt,sourceAt)?'same':Date.parse(appAt)<Date.parse(sourceAt)?'app-older':'independent-source-older';
 const result={name,grid:id??null,state:'unverified',hourlyMatched:0,knownFields:0,unknownFields:0,alertsMatched:false,
  issues:{hourly:{appAt:app?.issuedAt??null,sourceAt:h?.updateTime??null,relation:issueRelation(app?.issuedAt,h?.updateTime)},grid:{appAt:app?.gridIssuedAt??null,sourceAt:g?.updateTime??null,relation:issueRelation(app?.gridIssuedAt,g?.updateTime)}}};
 if(!app||!p||!h||!g)return {...result,state:'source-unavailable'};
 if(app.name!==name||app.lat!==lat||app.lon!==lon||app.gridId!==id||p.gridId!=='REV'||g.gridId!==p.gridId||g.gridX!==p.gridX||g.gridY!==p.gridY)return {...result,state:'grid-mismatch'};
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
// Ask for an explicitly fresh app receipt and the exact official public
// representations, keeping the app and direct clocks separate. No retries,
// no cache-busting query strings or alternate publisher/location.
export async function checkRoseRoute({fetcher=fetch,origin=PUBLIC_ORIGIN,clock=Date.now,readApp}={}){
 const read=async url=>{
  try{const r=await fetcher(url,{headers:{Accept:'application/geo+json, application/json','Cache-Control':'no-cache','User-Agent':'Ridgepop public forecast audit (ridgepop.com)'},cache:'no-store',signal:AbortSignal.timeout(20000)});return r.ok?await r.json():null}catch{return null}
 };
 const checkedAt=clock(),app=await (readApp??read)(origin+'/api/return-weather-rose'),results=[];
 const base={checkedAt:new Date(checkedAt).toISOString(),appRetrievedAt:app?.retrievedAt??null,matched:0,total:points.length};
 if(app?.group!=='rose'||!Array.isArray(app?.points)||app.points.length!==points.length||new Set(app.points.map(p=>p?.name)).size!==points.length)return {...base,status:'app-schema-unverified'};
 const observed=Date.parse(app.retrievedAt),afterApp=clock();
 if(!finite(observed)||observed>afterApp+60000||afterApp-observed>5*60000)return {...base,status:'app-retrieval-clock-unverified'};
 for(const point of points){
  const [name,lat,lon]=point,key=lat.toFixed(4)+','+lon.toFixed(4);
  const [metadata,alerts]=await Promise.all([read('https://api.weather.gov/points/'+key),read('https://api.weather.gov/alerts/active?point='+key)]);
  const p=metadata?.properties;
  const base=p?.gridId==='REV'&&Number.isSafeInteger(p.gridX)&&Number.isSafeInteger(p.gridY)&&p.gridX>=0&&p.gridY>=0&&p.gridX<1000&&p.gridY<1000?'https://api.weather.gov/gridpoints/REV/'+p.gridX+','+p.gridY:null;
  const [hourly,grid]=base?await Promise.all([read(base+'/forecast/hourly'),read(base)]):[null,null];
  results.push(compareRoseReference(point,app.points.find(r=>r?.name===name),metadata,hourly,grid,alerts,observed));
 }
 const matched=results.filter(r=>r.state==='matched-source-issue-and-known-fields').length;
 return {...base,completedAt:new Date(clock()).toISOString(),scope:'Exact NWS grid, issue, current hourly forecast fields and alert list; no measured road condition, closure clearance or real trip timing',matched,status:matched===points.length?'rose-route-agreement-verified':'rose-route-agreement-incomplete',results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const r=await checkRoseRoute();console.log(JSON.stringify(r));if(r.status!=='rose-route-agreement-verified')process.exitCode=1}
