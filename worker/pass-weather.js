import {captureStormForecastSkill} from './storm-accuracy.js';
import {avalancheScopeConflict} from './nws-alert-scope.js';
import {nwsRangeTime} from './forecast-ranges.js';
import {snowfallInterval} from './observations.js';

// Road reference points and independent NWS grid elevations. Nearby terrain
// is a comparison, never a corrected or measured road forecast.
const highwayPasses=[
 {road:'80',name:'Donner Summit',lat:39.3390,lon:-120.3477,roadElevationFt:7239,elevationSource:'https://townoftruckee.com/DocumentCenter/View/969/Town-Council-Handbook-PDF#page=6'},
 {road:'50',name:'Echo Summit',lat:38.8132,lon:-120.0299,roadElevationFt:7382,elevationSource:'https://mesonet.agron.iastate.edu/sites/site.php?network=CA_RWIS&station=CD029'}
];
const passHour=3600000;
function passCurrent(issued,now){
 const t=nwsRangeTime(issued);
 return t>=now-12*passHour&&t<=now+300000;
}
function passMetric(field,start,end,units){
 const factor=units.get(field?.uom);
 if(!factor||!Array.isArray(field?.values))return null;
 const entries=field.values.map(snowfallInterval);
 if(entries.some(p=>!p))return null;
 const hits=entries.filter(p=>p.start<end&&p.end>start);
 const p=hits[0];
 if(hits.length!==1||p.start>start||p.end<end||!Number.isFinite(p.value)||p.value<0)return null;
 return Math.round(p.value*factor);
}
// Do not prorate a six-hour accumulation into a made-up hourly rain rate.
// Only an exactly matching one-hour NWS QPF interval is displayed.
function passHourlyAmount(field,start,end){
 const factor=new Map([['wmoUnit:mm',1/25.4],['wmoUnit:in',1],['wmoUnit:m',1000/25.4]]).get(field?.uom);
 if(!factor||!Array.isArray(field?.values))return null;
 const entries=field.values.map(snowfallInterval);
 if(entries.some(p=>!p))return null;
 const hits=entries.filter(p=>p.start<end&&p.end>start);
 const v=hits[0];
 return hits.length===1&&v.start===start&&v.end===end&&Number.isFinite(v.value)&&v.value>=0?Math.round(v.value*factor*1000)/1000:null;
}
// Missing optional identity metadata is not a contradiction; a returned cell
// that explicitly disagrees with the requested point must never supply fields.
function matchingPassCell(response,id){
 const p=response?.properties,[office,xy]=id.split('/'),[x,y]=xy.split(',').map(Number);
 return p&&!['gridId','gridX','gridY'].some((k,i)=>p[k]!=null&&p[k]!==[office,x,y][i])?p:null;
}
function passHours(p,grid,now){
 const e=p?.elevation;
 const ft=e?.unitCode==='wmoUnit:m'?e.value/.3048:e?.unitCode==='wmoUnit:ft'?e.value:null;
 if(!Number.isFinite(e?.value)||!Number.isFinite(ft)||!passCurrent(p?.updateTime,now)||!Array.isArray(p.periods))return {unavailable:true,hours:[]};
 const extra=passCurrent(grid?.updateTime,now)?grid:null;
 const hours=p.periods.flatMap(h=>{
  const start=nwsRangeTime(h?.startTime),end=nwsRangeTime(h?.endTime);
  if(end-start!==passHour||end<=now||start>=now+72*passHour)return [];
  const temperature=Number.isFinite(h.temperature)&&['C','F'].includes(h.temperatureUnit)?h.temperature+'°'+h.temperatureUnit:null;
  const wind=typeof h.windSpeed==='string'&&h.windSpeed?[h.windDirection,h.windSpeed].filter(Boolean).join(' ').slice(0,40):null;
  const gustMph=passMetric(extra?.windGust,start,end,new Map([['wmoUnit:km_h-1',1/1.609344],['wmoUnit:m_s-1',2.236936],['wmoUnit:mi_h-1',1]]));
  const snowLevelFt=passMetric(extra?.snowLevel,start,end,new Map([['wmoUnit:m',1/.3048],['wmoUnit:ft',1]]));
  const temperatureF=temperature?(h.temperatureUnit==='F'?h.temperature:h.temperature*1.8+32):null;
  const pop=h.probabilityOfPrecipitation,precipChance=pop?.unitCode==='wmoUnit:percent'&&Number.isFinite(pop.value)&&pop.value>=0&&pop.value<=100?pop.value:null;
  const precipAmountIn=passHourlyAmount(extra?.quantitativePrecipitation,start,end);
  return [{start,end,temperature,temperatureF,precipAmountIn,daylight:typeof h.isDaytime==='boolean'?h.isDaytime:null,precipChance,wind,gustMph,snowLevelFt,forecast:typeof h.shortForecast==='string'?h.shortForecast.slice(0,150):null}];
 });
 // Gaps remain unknown. Suppress both sides of overlapping intervals.
 const unique=hours.filter(a=>!hours.some(b=>a!==b&&a.start<b.end&&a.end>b.start));
 return {issuedAt:p.updateTime,gridIssuedAt:extra?.updateTime||null,elevationFt:Math.round(ft),hours:unique,unavailable:!unique.length};
}
// The hourly text and quantitative grid are independently issued. A gap of
// three hours is a bounded recovery signal, not evidence of the correct issue.
// The initial raw request is already explicit no-cache GeoJSON. One JSON-LD
// representation of the same exact cell may resolve a delayed publisher edge.
const corridorGridLag=3*passHour;
const corridorRawFields=['gustMph','snowLevelFt','precipAmountIn'];
function exactCorridorIdentity(p,id){
 const [office,xy]=id.split('/'),[x,y]=xy.split(',').map(Number);
 return p?.gridId===office&&p.gridX===x&&p.gridY===y;
}
function corridorGridHeight(p){
 const e=p?.elevation;
 return Number.isFinite(e?.value)?e.unitCode==='wmoUnit:m'?Math.round(e.value/.3048):e.unitCode==='wmoUnit:ft'?Math.round(e.value):null:null;
}
function corridorGridReader(fetchJSON,now){
 const shared=new Map(),initialCells=new Map(),peerChecks=new Map(),archiveReads=new Map();let alternateDenied=false;
 const markFailure=e=>{
  const status=/Source returned (\d{3})/.exec(e?.message||'')?.[1];
  if(['401','403','429','451'].includes(status))alternateDenied=true;
  return status;
 };
 const safe=async (url,format)=>{if(alternateDenied)return {data:null,failure:'suppressed-after-denial'};try{return {data:await (format?fetchJSON(url,format):fetchJSON(url)),failure:null}}catch(e){
  const status=markFailure(e);
  return {data:null,failure:status?'http-'+status:e?.message==='Unverified grid representation'?'representation-unverified':'transport-unavailable'};
 }};
 const known=rows=>rows.some(h=>corridorRawFields.some(f=>Number.isFinite(h[f])));
 const read=gridId=>{
  if(!shared.has(gridId))shared.set(gridId,(async()=>{
   const base='https://api.weather.gov/gridpoints/'+gridId;
   const [h,g]=await Promise.all([safe(base+'/forecast/hourly'),safe(base)]);
   const hourly=matchingPassCell(h.data,gridId),raw=matchingPassCell(g.data,gridId),first=passHours(hourly,raw,now);
   initialCells.set(gridId,{hourly,raw});
   if(first.unavailable||!passCurrent(raw?.updateTime,now)||nwsRangeTime(hourly.updateTime)-nwsRangeTime(raw.updateTime)<corridorGridLag)return {...first,gridId};
   const receipt={state:'older-grid-unresolved',hourlyIssue:hourly.updateTime,attempts:[{format:'geojson',issue:raw.updateTime,state:'older-grid'}],selected:'geojson'};
   const height=corridorGridHeight(raw);
   if(!alternateDenied&&exactCorridorIdentity(raw,gridId)&&Number.isFinite(height)&&known(first.hours)){
    const next=await safe(base,'jsonld'),candidate=matchingPassCell(next.data,gridId),second=passHours(hourly,candidate,now);
    if(/^http-(?:401|403|429|451)$/.test(next.failure||''))alternateDenied=true;
    let state=next.failure||'grid-identity-unverified';
    if(!next.failure&&exactCorridorIdentity(candidate,gridId)&&corridorGridHeight(candidate)===height&&passCurrent(candidate.updateTime,now)&&known(second.hours)){
     const oldTime=nwsRangeTime(raw.updateTime),newTime=nwsRangeTime(candidate.updateTime);
     if(newTime===oldTime&&first.hours.some((a,i)=>corridorRawFields.some(f=>Number.isFinite(a[f])&&Number.isFinite(second.hours[i]?.[f])&&a[f]!==second.hours[i][f]))){
      state='same-issue-grid-conflict';receipt.state=state;
     }else if(newTime>oldTime&&nwsRangeTime(hourly.updateTime)-newTime<corridorGridLag){
      receipt.attempts.push({format:'jsonld',issue:candidate.updateTime,state:'newer-grid-verified'});
      return {...second,gridId,gridRepresentationCheck:{...receipt,state:'recovered',selected:'jsonld'}};
     }else state=newTime>oldTime?'newer-but-still-lagging':'older-or-unchanged';
    }
    receipt.attempts.push({format:'jsonld',issue:passCurrent(candidate?.updateTime,now)?candidate.updateTime:null,state});
   }else receipt.attempts.push({format:'jsonld',issue:null,state:alternateDenied?'suppressed-after-denial':'not-requested-initial-grid-unverified'});
   // Do not silently merge a materially lagging or contradictory raw grid
   // into a lower-risk route forecast. Preserve the actual old issue and
   // the receipt, but withhold quantitative fields until a verified new read.
   return {...passHours(hourly,null,now),gridId,gridIssuedAt:raw.updateTime,gridRepresentationCheck:receipt};
  })());
  return shared.get(gridId);
 };
 // All group points have returned their first exact readings before this
 // optional check. A peer clock suggests a delayed cache only; its forecast
 // values are never used for another roadway location.
 read.peerRecheck=(row,peer)=>{
  const gridId=row.gridId;
  if(!peerChecks.has(gridId))peerChecks.set(gridId,(async()=>{
   const original=initialCells.get(gridId),raw=original?.raw,hourly=original?.hourly;
   const receipt={state:'unresolved',peerGrid:peer.gridId,peerHourlyIssue:peer.issuedAt,peerGridIssue:peer.gridIssuedAt,initialHourlyIssue:row.issuedAt,initialGridIssue:row.gridIssuedAt};
   if(alternateDenied)receipt.reason='suppressed-after-denial';
   else if(row.gridRepresentationCheck||!exactCorridorIdentity(raw,gridId)||!Number.isFinite(corridorGridHeight(raw))||!known(row.hours))receipt.reason='initial-exact-grid-or-budget-unverified';
   else{
    const base='https://api.weather.gov/gridpoints/'+gridId;
    const [h,g]=await Promise.all([safe(base+'/forecast/hourly'),safe(base)]);
    const nextH=matchingPassCell(h.data,gridId),nextG=matchingPassCell(g.data,gridId),next=passHours(nextH,nextG,now);
    receipt.recheckHourlyIssue=passCurrent(nextH?.updateTime,now)?nextH.updateTime:null;
    receipt.recheckGridIssue=passCurrent(nextG?.updateTime,now)?nextG.updateTime:null;
    if(h.failure||g.failure)receipt.reason=h.failure||g.failure;
    else if(!next.unavailable&&exactCorridorIdentity(nextG,gridId)&&corridorGridHeight(nextG)===corridorGridHeight(raw)&&next.elevationFt===row.elevationFt&&known(next.hours)&&
     nwsRangeTime(next.issuedAt)>nwsRangeTime(hourly.updateTime)&&nwsRangeTime(next.gridIssuedAt)>nwsRangeTime(raw.updateTime)&&
     nwsRangeTime(peer.issuedAt)-nwsRangeTime(next.issuedAt)<corridorGridLag&&nwsRangeTime(peer.gridIssuedAt)-nwsRangeTime(next.gridIssuedAt)<corridorGridLag&&
     Math.abs(nwsRangeTime(next.issuedAt)-nwsRangeTime(next.gridIssuedAt))<corridorGridLag){
     return {...next,gridId,officePeerLag:{...receipt,state:'recovered'}};
    }else receipt.reason='exact-current-generation-not-verified';
   }
   return {gridId,issuedAt:row.issuedAt,gridIssuedAt:row.gridIssuedAt,elevationFt:row.elevationFt,hours:[],unavailable:true,officePeerLag:receipt};
  })());
  return peerChecks.get(gridId);
 };
 // Use a previously observed, newer exact-product issue as a recovery
 // signal even when every neighboring cell returns the same older generation.
 // Re-read only the affected products, once per exact cell in this request.
 read.archiveRecheck=async(row,receipt,blocked)=>{
  const evidence=receipt?.issueEvidence,gridId=row.gridId,initial=initialCells.get(gridId);
  const products=[['hourly','issuedAt','hourlyConflict'],['grid','gridIssuedAt','gridConflict']].filter(([kind])=>blocked?.[kind]==='older-issue');
  if(!products.length)return row;
  const report={state:'unresolved',initialHourlyIssue:row.issuedAt,initialGridIssue:row.gridIssuedAt,retainedHourlyIssue:evidence?.issuedAt??null,retainedGridIssue:evidence?.gridIssuedAt??null,attempts:[]};
  const fail=reason=>({...row,archiveRevalidation:{...report,reason}});
  if(alternateDenied)return fail('suppressed-after-denial');
  if(row.officePeerLag||row.gridRepresentationCheck)return fail('cell-recheck-budget-already-used');
  if(!initial||!evidence||evidence.gridId!==gridId||evidence.elevationFt!==row.elevationFt||!exactCorridorIdentity(initial.raw,gridId)||!Number.isFinite(corridorGridHeight(initial.raw)))return fail('exact-initial-cell-unverified');
  const accepted={...initial};
  for(const [kind,field,conflict] of products){
   if(alternateDenied){report.attempts.push({product:kind,state:'suppressed-after-denial',issue:null,requested:false});return fail('suppressed-after-denial')}
   const key=gridId+':'+kind,base='https://api.weather.gov/gridpoints/'+gridId,url=kind==='hourly'?base+'/forecast/hourly':base;
   const requested=!archiveReads.has(key);
   if(requested)archiveReads.set(key,safe(url,kind==='grid'?'jsonld':undefined));
   const response=await archiveReads.get(key),candidate=matchingPassCell(response.data,gridId);
   const clock=passCurrent(candidate?.updateTime,now)?candidate.updateTime:null;
   const attempt={product:kind,state:response.failure||'unqualified',issue:clock,requested};report.attempts.push(attempt);
   const prev=nwsRangeTime(row[field]),retained=nwsRangeTime(evidence[field]),next=nwsRangeTime(clock);
   const exact=kind==='grid'?exactCorridorIdentity(candidate,gridId)&&corridorGridHeight(candidate)===corridorGridHeight(initial.raw):candidate&&Number.isFinite(corridorGridHeight(candidate))&&corridorGridHeight(candidate)===row.elevationFt&&Array.isArray(candidate.periods);
   if(response.failure||!exact||!Number.isFinite(next)||!(next>prev&&next>=retained)||evidence[conflict]&&next===retained)return fail(response.failure||'newer-exact-issue-not-verified');
   attempt.state='qualifying-newer-issue';accepted[kind==='grid'?'raw':'hourly']=candidate;
  }
  const next=passHours(accepted.hourly,accepted.raw,now);
  if(next.unavailable||next.elevationFt!==row.elevationFt||!passCurrent(next.gridIssuedAt,now)||!known(next.hours)||Math.abs(nwsRangeTime(next.issuedAt)-nwsRangeTime(next.gridIssuedAt))>=corridorGridLag)return fail('coherent-product-pair-not-verified');
  return {...row,...next,archiveRevalidation:{...report,state:'candidate-recovered'}};
 };
 read.markFailure=markFailure;read.blocked=()=>alternateDenied;
 return read;
}
// A second archive comparison is needed only after a candidate actually
// advanced an issue. It must not silently pass on unavailable archive storage.
async function finalizeCorridorEvidence(current,readGrid,readBackground,now){
 if(!readBackground)return current;
 const background=await readBackground(current),attached=attachReturnWeatherEvidence(current,background,now);
 const isPass=Array.isArray(current.passes),key=isPass?'passes':'points',rows=current[key],next=[];
 let recovered=false;
 for(let i=0;i<rows.length;i++){
  const row=rows[i],prior=attached[key][i],receipt=background?.find(r=>r.id===(row.road||row.name));
  let checked=await readGrid.archiveRecheck(row,receipt,prior.archiveConstraint);
  if(checked.archiveRevalidation?.state==='candidate-recovered'){
   recovered=true;
   if(isPass)checked={...checked,gridElevationDifferenceFt:checked.elevationFt-checked.roadElevationFt,weatherScreen:screenPassForecast(checked,now)};
  }
  next.push(checked);
 }
 const candidate={...current,[key]:next};
 if(!recovered)return attachReturnWeatherEvidence(candidate,background,now);
 const second=await readBackground(candidate);
 // Preserve the first constraints for every other row, and require a
 // non-regressing second receipt for each recovered candidate.
 const selected=new Map((background||[]).map(r=>[r.id,r]));
 const qualifying=new Set();
 for(let i=0;i<next.length;i++){
  const row=next[i],id=row.road||row.name;
  if(row.archiveRevalidation?.state!=='candidate-recovered')continue;
  const old=selected.get(id)?.issueEvidence,latest=second?.find(r=>r.id===id),e=latest?.issueEvidence;
  const stable=old&&e&&old.gridId===row.gridId&&e.gridId===row.gridId&&old.elevationFt===row.elevationFt&&e.elevationFt===row.elevationFt&&
   [['issuedAt','hourlyConflict'],['gridIssuedAt','gridConflict']].every(([f,flag])=>!Number.isFinite(Date.parse(old[f]))||Date.parse(e[f])>=Date.parse(old[f])&&(!equalReturnIssue(e[f],old[f])||!old[flag]||e[flag]));
  if(stable){selected.set(id,latest);qualifying.add(id)}
  else next[i]={...rows[i],archiveRevalidation:{...row.archiveRevalidation,state:'unresolved',reason:'archive-recomparison-unavailable'}};
 }
 const final=attachReturnWeatherEvidence({...candidate,[key]:next},[...selected.values()],now);
 final[key]=final[key].map(row=>{
  if(!qualifying.has(row.road||row.name))return row;
  return {...row,archiveRevalidation:{...row.archiveRevalidation,...(row.archiveConstraint?{state:'unresolved',reason:'archived-issue-remains-constrained'}:{state:'recovered'})}};
 });
 return final;
}
function passWarnings(response,now){
 const warnings=[];
 let incomplete=!Array.isArray(response?.features);
 for(const item of Array.isArray(response?.features)?response.features:[]){
  const a=item?.properties;
  if(a?.status!=='Actual'||a.messageType==='Cancel')continue;
  const start=nwsRangeTime(a.onset||a.effective),expiry=nwsRangeTime(a.expires),end=a.ends==null?null:nwsRangeTime(a.ends);
  if(!a.event||!Number.isFinite(start)||end!==null&&!(start<end)||!(expiry>now)){incomplete=true;continue}
  const scopeConflict=avalancheScopeConflict(a);
  if(scopeConflict)incomplete=true;
  if(end===null||end>now)warnings.push({event:String(a.event).slice(0,90),start,end,expires:expiry,...(scopeConflict?{scopeConflict}:{})});
 }
 return {warnings,incomplete};
}
// Conservative planning screen, not road clearance or an agency threshold.
// Only complete forecast hours at the actual pass-matched grid qualify.
export function screenPassForecast(pass,now=Date.now()){
 const base={windows:[],screened:0,warningBlocked:0,weatherBlocked:0,unknown:0,reason:null};
 if(pass?.unavailable||!passCurrent(pass?.issuedAt,now)||!Array.isArray(pass?.hours))return {...base,reason:'forecast-unavailable'};
 if(!Number.isFinite(pass.gridElevationDifferenceFt)||Math.abs(pass.gridElevationDifferenceFt)>300)return {...base,reason:'elevation-mismatch'};
 if(pass.gridRepresentationCheck&&pass.gridRepresentationCheck.state!=='recovered')return {...base,reason:'forecast-history-unverified'};
 if(pass.incomplete||!Array.isArray(pass.warnings)||pass.warnings.some(a=>!(a.expires>now)))return {...base,reason:'alerts-unverified'};
 const rows=pass.hours.filter(h=>h.start>=now&&h.end<=now+72*passHour&&h.end-h.start===passHour).sort((a,b)=>a.start-b.start);
 let run=null;
 const finish=()=>{if(run&&run.end-run.start>=3*passHour)base.windows.push(run);run=null};
 for(const h of rows){
  if(h.daylight===false){finish();continue}
  if(h.daylight!==true){base.unknown++;finish();continue}
  if(pass.warnings.some(a=>a.start<h.end&&(a.end==null||a.end>h.start))){base.warningBlocked++;finish();continue}
  if(!Number.isFinite(h.temperatureF)||!Number.isFinite(h.gustMph)||!Number.isFinite(h.precipChance)||!h.forecast||!passCurrent(pass.gridIssuedAt,now)){base.unknown++;finish();continue}
  base.screened++;
  const conditions=/^(?:Sunny|Mostly Sunny|Partly Sunny|Clear|Mostly Clear|Partly Cloudy|Mostly Cloudy|Cloudy)$/i.test(h.forecast.trim());
  if(!conditions||h.temperatureF<=32||h.gustMph>30||h.precipChance>20){base.weatherBlocked++;finish();continue}
  if(run&&run.end!==h.start)finish();
  if(!run)run={start:h.start,end:h.end};else run.end=h.end;
 }
 finish();
 return base;
}
export async function fetchPassWeather(fetchJSON,now=Date.now(),onlyRoad=null,readBackground=null){
 const readGrid=corridorGridReader(fetchJSON,+now);
 const safe=async url=>{if(readGrid.blocked())return null;try{return await fetchJSON(url)}catch(e){readGrid.markFailure(e);return null}};
 const gridAt=async(lat,lon)=>{
  const key=lat.toFixed(4)+','+lon.toFixed(4),point=await safe('https://api.weather.gov/points/'+key),p=point?.properties;
  if(!['REV','STO'].includes(p?.gridId)||![p.gridX,p.gridY].every(v=>Number.isInteger(v)&&v>=0&&v<1000))return {unavailable:true,hours:[]};
  const gridId=p.gridId+'/'+p.gridX+','+p.gridY;
  return readGrid(gridId);
 };
 const passes=await Promise.all(highwayPasses.filter(p=>onlyRoad===null||p.road===onlyRoad).map(async pass=>{
  const {lat,lon}=pass,key=lat.toFixed(4)+','+lon.toFixed(4);
  const source='https://forecast.weather.gov/MapClick.php?lat='+lat+'&lon='+lon;
  const nearby=pass.road==='50'?{lat:38.8032,lon:-120.0299,location:'About 0.7 mi south of the road sensor'}:null;
  const [forecast,alerts,alternative]=await Promise.all([gridAt(lat,lon),safe('https://api.weather.gov/alerts/active?point='+key),nearby?gridAt(nearby.lat,nearby.lon):null]);
  const delta=Number.isFinite(forecast.elevationFt)?forecast.elevationFt-pass.roadElevationFt:null;
  const compareDelta=Number.isFinite(alternative?.elevationFt)?alternative.elevationFt-pass.roadElevationFt:null;
  const comparison=nearby&&!alternative.unavailable&&alternative.gridId!==forecast.gridId&&compareDelta!==null&&(delta===null||Math.abs(compareDelta)<Math.abs(delta))?
   {...nearby,...alternative,gridElevationDifferenceFt:compareDelta,source:'https://forecast.weather.gov/MapClick.php?lat='+nearby.lat+'&lon='+nearby.lon}:null;
  const row={...pass,source,...passWarnings(alerts,now),...forecast,gridElevationDifferenceFt:delta,...(nearby?{comparison}: {})};
  return {...row,weatherScreen:screenPassForecast(row,now)};
 }));
 return finalizeCorridorEvidence({retrievedAt:new Date(now).toISOString(),passes},readGrid,readBackground,now);
}

// Separate corridor reference points let a Sierra pass comparison reflect
// lower-elevation rain, freezing, wind and flood alerts on the same trip.
// These are city/corridor forecasts, not observed road or lane conditions.
const returnWeatherPoints={
 '80':[['Reno',39.5296,-119.8138],['Truckee',39.3279,-120.1833],['Tahoe City',39.1677,-120.1452],['Kings Beach',39.2377,-120.0266],['Colfax',39.1007,-120.9533],['Auburn',38.8966,-121.0769],['Roseville',38.7521,-121.2880]],
 '50':[['Carson City',39.1638,-119.7674],['South Lake Tahoe',38.9399,-119.9772],['Meyers',38.8535,-120.0124],['Kyburz',38.7749,-120.2977],['Placerville',38.7296,-120.7985]],
 'valley':[['Sacramento',38.5816,-121.4944],['West Sacramento',38.5805,-121.5302],['Davis',38.5449,-121.7405],['Vacaville',38.3566,-121.9877],['Fairfield',38.2494,-122.0400],['Vallejo',38.1041,-122.2566]],
 'lake':[['Emerald Bay',38.9541,-120.1104],['Crystal Bay',39.2269,-120.0022],['Incline Village',39.2510,-119.9729],['Spooner Junction',39.1050,-119.9030],['Washoe Valley',39.2500,-119.7980],['Olympic Valley',39.20212,-120.20086]],
 // Public NDOT roadside references and existing Mt. Rose base forecast point.
 // They establish NWS grid locations, not actual pavement or lodge access.
 'rose':[['South Reno',39.44975,-119.77658],['SR-431 Bulls Eye',39.33788,-119.86161],['Mt. Rose ski area',39.328,-119.885],['Mt. Rose Highway summit',39.31163,-119.89983]],
 // Source geometry identifies the reference location, not a surveyed highway elevation.
 'kingsbury':[['Kingsbury Grade (US-50)',38.967689,-119.936352],['Daggett Pass',38.976522,-119.888738],['SR-207 Kingsbury',38.9608,-119.846901],['Kingsbury Grade (SR-206)',38.928562,-119.839054]],
 'approach88':[['Luther Pass',38.7871,-119.9428],['Picketts Junction',38.7794,-119.9191],['Woodfords',38.773676,-119.827173],['SR-88 state line',38.847162,-119.779019],['Minden (US-395)',38.961072,-119.778603]]
};
export async function fetchReturnWeather(fetchJSON,group,now=Date.now(),onlyName=null,readBackground=null){
 // Reuse requests if two reference locations map to the same official grid.
 // Warnings remain point-specific. Raw grid values retain their own issue time.
 const readGrid=corridorGridReader(fetchJSON,+now);
 const safe=async url=>{if(readGrid.blocked())return null;try{return await fetchJSON(url)}catch(e){readGrid.markFailure(e);return null}};
 const points=await Promise.all((returnWeatherPoints[group]||[]).filter(([name])=>onlyName===null||name===onlyName).map(async([name,lat,lon])=>{
  const key=lat.toFixed(4)+','+lon.toFixed(4),source='https://forecast.weather.gov/MapClick.php?lat='+lat+'&lon='+lon;
  const [point,alerts]=await Promise.all([safe('https://api.weather.gov/points/'+key),safe('https://api.weather.gov/alerts/active?point='+key)]);
  const p=point?.properties;
  let forecast={unavailable:true,hours:[]};
  if(['REV','STO','MTR'].includes(p?.gridId)&&[p.gridX,p.gridY].every(v=>Number.isInteger(v)&&v>=0&&v<1000)){
   const gridId=p.gridId+'/'+p.gridX+','+p.gridY;
   forecast=await readGrid(gridId);
  }
  // FHWA's surveyed highway high point, not the elevation of the peak, lodge
  // or exact RWIS instrument. Use the same 300-ft grid mismatch guard as CA.
  // Posted highway elevations, not surveyed pavement at the weather points.
 // USGS staged n39w120 terrain pixels checked 2027-01-02 show the two
 // references within 100 ft of the posted values. The extra 100 ft is a
 // deliberately conservative decision margin, not an accuracy estimate.
 const terrainSource='https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/n39w120/USGS_13_n39w120.tif';
 const posted={
  'Daggett Pass':{roadElevationFt:7334,elevationSource:'https://www.waymarking.com/waymarks/wmF9CA_Daggett_Summitt_Kingsbury_Grade_Nevada',terrainCenterFt:7335.61,terrainMinFt:7332.77,terrainMaxFt:7339.66},
  'Luther Pass':{roadElevationFt:7740,elevationSource:'https://www.altaalpina.org/attachments/June14Report.pdf#page=56',terrainCenterFt:7685.21,terrainMinFt:7675.24,terrainMaxFt:7687.8}
 }[name];
 const reference=name==='Mt. Rose Highway summit'?{roadElevationFt:8911,elevationSource:'https://fhwaapps.fhwa.dot.gov/bywaysp/byway/2034'}:posted?{...posted,roadElevationSourceKind:'posted-pass-reference',roadElevationMarginFt:100,terrainSource,terrainProductETag:'6bdaa8729bcb6e4a8c6c541b62c52a0a-80',terrainCheckedAt:'2027-01-02T14:18:29.693Z'}:null;
 const roadElevation=reference?{...reference,gridElevationDifferenceFt:Number.isFinite(forecast.elevationFt)?forecast.elevationFt-reference.roadElevationFt:null}:{};
  return {name,lat,lon,source,...passWarnings(alerts,now),...forecast,...roadElevation};
 }));
 // Compare both exact product clocks only between distinct cells in the
 // same office. A single sampled scheduler point performs no peer requests.
 const current=await Promise.all(points.map(async row=>{
  if(row.unavailable||!row.gridId||!passCurrent(row.issuedAt,now)||!passCurrent(row.gridIssuedAt,now))return row;
  const office=row.gridId.split('/')[0];
  const candidates=points.filter(p=>!p.unavailable&&p.gridId&&p.gridId!==row.gridId&&p.gridId.split('/')[0]===office&&passCurrent(p.issuedAt,now)&&passCurrent(p.gridIssuedAt,now)&&
   nwsRangeTime(p.issuedAt)-nwsRangeTime(row.issuedAt)>=corridorGridLag&&nwsRangeTime(p.gridIssuedAt)-nwsRangeTime(row.gridIssuedAt)>=corridorGridLag);
  if(!candidates.length)return row;
  const peer=candidates.sort((a,b)=>Math.min(nwsRangeTime(b.issuedAt),nwsRangeTime(b.gridIssuedAt))-Math.min(nwsRangeTime(a.issuedAt),nwsRangeTime(a.gridIssuedAt)))[0];
  return {...row,...await readGrid.peerRecheck(row,peer)};
 }));
 return finalizeCorridorEvidence({group,points:current,retrievedAt:new Date(now).toISOString()},readGrid,readBackground,now);
}

// One independent corridor/pass check every third scheduled minute; both passes and all 18
// city reference locations are attempted once in 60 minutes, plus six local Tahoe/Nevada and four Mt. Rose reference points in independent slots. This is evidence
// capture only: never a subscriber alert, road clearance or travel ETA.
const returnSweepPrefix='return-weather-sweep:';
const returnSweepTargets=[
 ...highwayPasses.map(p=>({group:'passes',id:p.road,name:p.name})),
 ...Object.entries(returnWeatherPoints).flatMap(([group,rows])=>rows.map(([name])=>({group,id:name,name})))
];
const primaryReturnSweepTargets=returnSweepTargets.filter(t=>!['lake','rose','kingsbury','approach88'].includes(t.group));
const localReturnSweepTargets=returnSweepTargets.filter(t=>t.group==='lake'&&t.id!=='Olympic Valley');
const roseSweepTargets=returnSweepTargets.filter(t=>t.group==='rose');
const approachSweepTargets=returnSweepTargets.filter(t=>['kingsbury','approach88'].includes(t.group));
// Nine previously idle minutes, one source point each; no existing slot is displaced.
const approachSweepMinutes=[3,6,9,18,21,24,33,36,39];
const olympicSweepTarget=returnSweepTargets.find(t=>t.group==='lake'&&t.id==='Olympic Valley');
const returnSweepKey=t=>returnSweepPrefix+t.group+':'+t.id;
const returnCompareFields=['temperatureF','forecast','wind','precipChance','gustMph','snowLevelFt','daylight','precipAmountIn'];
// Quantitative precipitation is published on the raw grid, not the hourly text product.
const rawFields=new Set(['gustMph','snowLevelFt','precipAmountIn']);
const knownReturnValue=v=>typeof v==='number'?Number.isFinite(v):typeof v==='boolean'||typeof v==='string'&&v.length>0;
function returnWarningSignature(rows,now){
 return JSON.stringify(rows.filter(a=>a.expires>now&&(a.end==null||a.end>now)).map(a=>[a.event,a.start,a.end,a.scopeConflict||null]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
}
const equalReturnIssue=(a,b)=>Number.isFinite(Date.parse(a))&&Date.parse(a)===Date.parse(b);
function returnIssueEvidence(current,prior){
 const last=prior?.issueEvidence||(prior?.gridId&&Number.isFinite(prior.elevationFt)?{
  gridId:prior.gridId,elevationFt:prior.elevationFt,issuedAt:prior.issuedAt,gridIssuedAt:prior.gridIssuedAt,
  hourlyConflict:!!prior.comparison?.hourlyConflict,gridConflict:!!prior.comparison?.gridConflict
 }:null);
 if(current.unavailable||!current.gridId||!Number.isFinite(current.elevationFt))return last?{...last}:null;
 const same=last?.gridId===current.gridId&&last?.elevationFt===current.elevationFt;
 const evidence=same?{...last}:{gridId:current.gridId,elevationFt:current.elevationFt,issuedAt:null,gridIssuedAt:null,hourlyConflict:false,gridConflict:false};
 for(const [field,flag] of [['issuedAt','hourlyConflict'],['gridIssuedAt','gridConflict']]){
  const time=Date.parse(current[field]),old=Date.parse(evidence[field]);
  if(Number.isFinite(time)&&(!Number.isFinite(old)||time>old)){evidence[field]=current[field];evidence[flag]=false}
 }
 if(current.gridRepresentationCheck?.state==='same-issue-grid-conflict'&&equalReturnIssue(current.gridIssuedAt,evidence.gridIssuedAt))evidence.gridConflict=true;
 return evidence;
}
function compareReturnWeather(current,prior,now,evidence){
 const matching=evidence?.gridId===current.gridId&&evidence?.elevationFt===current.elevationFt;
 const comparison={previousCheckedAt:prior?.checkedAt||null,matchedHours:0,revisedHours:0,sameIssueConflicts:0,
  hourlyConflict:!!(matching&&evidence.hourlyConflict),gridConflict:!!(matching&&evidence.gridConflict),
  hourlyRollback:!!(matching&&Date.parse(current.issuedAt)<Date.parse(evidence.issuedAt)),
  gridRollback:!!(matching&&Date.parse(current.gridIssuedAt)<Date.parse(evidence.gridIssuedAt)),
  warningComparison:'unverified'};
 const elapsed=now-Date.parse(prior?.checkedAt);
 if(!prior||!(elapsed>0&&elapsed<=65*60000))return comparison;
 if(!current.incomplete&&!prior.incomplete&&Array.isArray(current.warnings)&&Array.isArray(prior.warnings)&&prior.warnings.every(a=>a.expires>now||a.end!=null&&a.end<=now)){
  comparison.warningComparison=returnWarningSignature(current.warnings,now)===returnWarningSignature(prior.warnings,now)?'same published alerts':'published alerts revised';
 }
 if(current.unavailable||prior.unavailable||comparison.hourlyRollback||prior.comparison?.hourlyRollback||!current.gridId||current.gridId!==prior.gridId||current.elevationFt!==prior.elevationFt||
    !(Date.parse(current.issuedAt)>=Date.parse(prior.issuedAt)))return comparison;
 const previous=new Map((prior.hours||[]).map(h=>[h.start+'|'+h.end,h]));
 for(const h of current.hours||[]){
  if(h.start<now)continue;
  const old=previous.get(h.start+'|'+h.end);if(!old)continue;
  const available=returnCompareFields.filter(f=>knownReturnValue(h[f])&&knownReturnValue(old[f])&&
   (!rawFields.has(f)||!comparison.gridRollback&&!prior.comparison?.gridRollback&&Date.parse(current.gridIssuedAt)>=Date.parse(prior.gridIssuedAt)));
  if(!available.length)continue;
  comparison.matchedHours++;
  const revised=available.filter(f=>h[f]!==old[f]);
  if(revised.length)comparison.revisedHours++;
  const sameHourly=revised.some(f=>!rawFields.has(f)&&equalReturnIssue(current.issuedAt,prior.issuedAt));
  const sameGrid=revised.some(f=>rawFields.has(f)&&equalReturnIssue(current.gridIssuedAt,prior.gridIssuedAt));
  if(sameHourly||sameGrid)comparison.sameIssueConflicts++;
  if(sameHourly)comparison.hourlyConflict=true;
  if(sameGrid)comparison.gridConflict=true;
 }
 return comparison;
}
export async function captureReturnWeatherSweep(db,fetchJSON,now=Date.now(),slot=now){
 const minute=Math.floor(slot/60000);
 if(!Number.isFinite(minute)||!db)return {state:'not-due'};
 const target=minute%3===1?primaryReturnSweepTargets[Math.floor(minute/3)%primaryReturnSweepTargets.length]:minute%12===2?localReturnSweepTargets[Math.floor(minute/12)%localReturnSweepTargets.length]:minute%60===5?olympicSweepTarget:minute%15===0?roseSweepTargets[Math.floor(minute/15)%roseSweepTargets.length]:approachSweepTargets[approachSweepMinutes.indexOf(((minute%60)+60)%60)]||null;
 if(!target)return {state:'not-due'};
 const checkedAt=new Date(now).toISOString(),key=returnSweepKey(target);
 let row;
 try{
  row=target.group==='passes'?(await fetchPassWeather(fetchJSON,now,target.id)).passes[0]:(await fetchReturnWeather(fetchJSON,target.group,now,target.name)).points[0];
 }catch{}
 const current={...target,checkedAt,lat:row?.lat??null,lon:row?.lon??null,roadElevationFt:row?.roadElevationFt??null,gridElevationDifferenceFt:row?.gridElevationDifferenceFt??null,
  ...(row?.roadElevationSourceKind?{roadElevationSourceKind:row.roadElevationSourceKind,roadElevationMarginFt:row.roadElevationMarginFt,elevationSource:row.elevationSource,terrainSource:row.terrainSource,terrainProductETag:row.terrainProductETag,terrainCheckedAt:row.terrainCheckedAt,terrainCenterFt:row.terrainCenterFt,terrainMinFt:row.terrainMinFt,terrainMaxFt:row.terrainMaxFt}:{}),gridId:row?.gridId||null,elevationFt:row?.elevationFt??null,issuedAt:row?.issuedAt||null,gridIssuedAt:row?.gridIssuedAt||null,
  unavailable:!row||!!row.unavailable,incomplete:!row||!!row.incomplete,warnings:row?.warnings||[],hours:row?.hours||[],...(row?.gridRepresentationCheck?{gridRepresentationCheck:row.gridRepresentationCheck}:{})};
 let prior=null;try{const p=await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').bind(key).first();prior=p?JSON.parse(p.payload):null}catch{}
 current.issueEvidence=returnIssueEvidence(current,prior);
 current.comparison=compareReturnWeather(current,prior,now,current.issueEvidence);
 if(current.issueEvidence&&!current.unavailable){
  current.issueEvidence.hourlyConflict=current.comparison.hourlyConflict;
  current.issueEvidence.gridConflict=current.comparison.gridConflict;
 }
 await db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
 ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed
 WHERE excluded.observed>evidence_cache.observed`).bind(key,JSON.stringify(current),checkedAt).run();
 let skill;try{skill=await captureStormForecastSkill(db,current,fetchJSON,now)}catch{skill={state:'unavailable'}}
 return {id:target.id,group:target.group,checkedAt,skill,state:current.unavailable?'unavailable':current.comparison.hourlyRollback||current.comparison.gridRollback?'older-issue':current.comparison.hourlyConflict||current.comparison.gridConflict?'disputed':current.incomplete||!current.gridIssuedAt||current.hours.some(h=>!Number.isFinite(h.gustMph)||!Number.isFinite(h.snowLevelFt))?'partial':'reported'};
}
// Compare only known overlapping values on the exact same grid, elevation,
// interval and issuance; a revision on another product is not a conflict.
// This read-only comparison also catches discrepancies between a fresh
// foreground response and the latest scheduled capture without waiting an hour.
export function compareForegroundReturnWeather(current,prior,now=Date.now()){
 const age=now-Date.parse(prior?.checkedAt);
 if(!current||current.unavailable||!prior||prior.unavailable||!(age>=-60000&&age<=65*60000)||
    !current.gridId||current.gridId!==prior.gridId||!Number.isFinite(current.elevationFt)||current.elevationFt!==prior.elevationFt)return null;
 const sameHourly=passCurrent(current.issuedAt,now)&&equalReturnIssue(current.issuedAt,prior.issuedAt),
       sameGrid=passCurrent(current.gridIssuedAt,now)&&equalReturnIssue(current.gridIssuedAt,prior.gridIssuedAt);
 if(!sameHourly&&!sameGrid)return null;
 const previous=new Map((prior.hours||[]).map(h=>[h.start+'|'+h.end,h]));
 const fields=new Set();let hourlyMatched=0,gridMatched=0,hourlyConflict=false,gridConflict=false;
 for(const h of current.hours||[]){
  if(!(Number.isFinite(h.start)&&Number.isFinite(h.end)&&h.end>now&&h.end-h.start===passHour))continue;
  const old=previous.get(h.start+'|'+h.end);if(!old)continue;
  const known=returnCompareFields.filter(f=>(rawFields.has(f)?sameGrid:sameHourly)&&knownReturnValue(h[f])&&knownReturnValue(old[f]));
  if(known.some(f=>!rawFields.has(f)))hourlyMatched++;
  if(known.some(f=>rawFields.has(f)))gridMatched++;
  for(const f of known.filter(f=>h[f]!==old[f])){
   fields.add(f);if(rawFields.has(f))gridConflict=true;else hourlyConflict=true;
  }
 }
 return {archivedCheckedAt:prior.checkedAt,hourlyMatched,gridMatched,hourlyConflict,gridConflict,fields:[...fields].sort()};
}
// Public receipt exposes only dates, coverage and comparisons, not raw
// archived forecasts presented as current. Foreground reports remain separate.
export async function latestReturnWeatherSweep(db,group,now=Date.now(),current=null){
 const targets=returnSweepTargets.filter(t=>t.group===group);
 if(!db||!targets.length)return null;
 try{
  const keys=targets.map(returnSweepKey),result=await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key IN ('+keys.map(()=>'?').join(',')+')').bind(...keys).all();
  const rows=result.results.map(r=>JSON.parse(r.payload));
  return targets.map(t=>{
   const row=rows.find(r=>r.id===t.id&&r.group===t.group);
   if(!row)return {...t,state:'missing'};
   const age=now-Date.parse(row.checkedAt);
   const expired=!Number.isFinite(age)||age< -60000||age>65*60000||!row.unavailable&&!passCurrent(row.issuedAt,now);
   const gridCurrent=passCurrent(row.gridIssuedAt,now)&&!row.comparison?.gridRollback&&!row.comparison?.gridConflict&&(!row.gridRepresentationCheck||row.gridRepresentationCheck.state==='recovered');
   const warningGap=row.incomplete||row.warnings.some(a=>a.expires<=now&&(a.end==null||a.end>now));
   const hours=row.hours.filter(h=>h.end>now),gustHours=gridCurrent?hours.filter(h=>Number.isFinite(h.gustMph)).length:0,snowLevelHours=gridCurrent?hours.filter(h=>Number.isFinite(h.snowLevelFt)).length:0;
   const disputed=row.comparison?.hourlyConflict||row.comparison?.gridConflict;
   const foreground=(current?.passes||current?.points||[]).find(p=>(p.road||p.name)===t.id);
   const foregroundComparison=compareForegroundReturnWeather(foreground,row,now);
   const sample={...t,...(foregroundComparison?{foregroundComparison}:{}),checkedAt:row.checkedAt,issuedAt:row.issuedAt,gridIssuedAt:row.gridIssuedAt,state:expired?'stale':row.unavailable||!hours.length?'unavailable':row.comparison?.hourlyRollback||row.comparison?.gridRollback?'older-issue':disputed?'disputed':warningGap||!gridCurrent||gustHours<hours.length||snowLevelHours<hours.length?'partial':'reported',
    hours:hours.length,gustHours,snowLevelHours,warningGap,gridCurrent,comparison:row.comparison,issueEvidence:row.issueEvidence||null,...(row.gridRepresentationCheck?{gridRepresentationCheck:row.gridRepresentationCheck}:{})};
   return sample;
  });
 }catch{return null}
}

// A known newer or disputed issue cannot silently become a current forecast or
// a pass-crossing recommendation when the independent foreground feed returns
// a regressed response. Match the exact grid/elevation and product clock.
export function attachReturnWeatherEvidence(current,background,now=Date.now()){
 const attach=row=>{
  const receipt=background?.find(r=>r.id===(row.road||row.name)),e=receipt?.issueEvidence;
  if(!e||e.gridId!==row.gridId||e.elevationFt!==row.elevationFt)return row;
  const constraint=(field,flag)=>{
   if(!passCurrent(e[field],now)||!Number.isFinite(Date.parse(row[field])))return null;
   return Date.parse(row[field])<Date.parse(e[field])?'older-issue':equalReturnIssue(row[field],e[field])&&e[flag]?'disputed':null;
  };
  const hourly=constraint('issuedAt','hourlyConflict')||(receipt.foregroundComparison?.hourlyConflict?'disputed':null),
        grid=constraint('gridIssuedAt','gridConflict')||(receipt.foregroundComparison?.gridConflict?'disputed':null);
  if(!hourly&&!grid)return row;
  return {...row,archiveConstraint:{hourly,grid},archiveIssue:{issuedAt:e.issuedAt,gridIssuedAt:e.gridIssuedAt,checkedAt:receipt.checkedAt,...(receipt.foregroundComparison?{comparison:receipt.foregroundComparison}:{})},...(hourly?{unavailable:true}:{}),...(row.road?{weatherScreen:{windows:[],reason:'forecast-history-unverified'}}:{})};
 };
 return {...current,...(Array.isArray(current.passes)?{passes:current.passes.map(attach)}:{points:(current.points||[]).map(attach)}),background};
}
