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
 const hits=field.values.map(snowfallInterval).filter(p=>p&&p.start<end&&p.end>start);
 const p=hits[0];
 if(hits.length!==1||p.start>start||p.end<end||!Number.isFinite(p.value))return null;
 return Math.round(p.value*factor);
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
  return [{start,end,temperature,temperatureF,daylight:typeof h.isDaytime==='boolean'?h.isDaytime:null,precipChance,wind,gustMph,snowLevelFt,forecast:typeof h.shortForecast==='string'?h.shortForecast.slice(0,150):null}];
 });
 // Gaps remain unknown. Suppress both sides of overlapping intervals.
 const unique=hours.filter(a=>!hours.some(b=>a!==b&&a.start<b.end&&a.end>b.start));
 return {issuedAt:p.updateTime,gridIssuedAt:extra?.updateTime||null,elevationFt:Math.round(ft),hours:unique,unavailable:!unique.length};
}
function passWarnings(response,now){
 const warnings=[];
 let incomplete=!Array.isArray(response?.features);
 for(const item of Array.isArray(response?.features)?response.features:[]){
  const a=item?.properties;
  if(a?.status!=='Actual'||a.messageType==='Cancel')continue;
  const start=nwsRangeTime(a.onset||a.effective),expiry=nwsRangeTime(a.expires),end=nwsRangeTime(a.ends||a.expires);
  if(!a.event||!(start<end)||!(expiry>now)){incomplete=true;continue}
  if(end>now)warnings.push({event:String(a.event).slice(0,90),start,end,expires:expiry});
 }
 return {warnings,incomplete};
}
// Conservative planning screen, not road clearance or an agency threshold.
// Only complete forecast hours at the actual pass-matched grid qualify.
export function screenPassForecast(pass,now=Date.now()){
 const base={windows:[],screened:0,warningBlocked:0,weatherBlocked:0,unknown:0,reason:null};
 if(pass?.unavailable||!passCurrent(pass?.issuedAt,now)||!Array.isArray(pass?.hours))return {...base,reason:'forecast-unavailable'};
 if(!Number.isFinite(pass.gridElevationDifferenceFt)||Math.abs(pass.gridElevationDifferenceFt)>300)return {...base,reason:'elevation-mismatch'};
 if(pass.incomplete||!Array.isArray(pass.warnings)||pass.warnings.some(a=>!(a.expires>now)))return {...base,reason:'alerts-unverified'};
 const rows=pass.hours.filter(h=>h.start>=now&&h.end<=now+72*passHour&&h.end-h.start===passHour).sort((a,b)=>a.start-b.start);
 let run=null;
 const finish=()=>{if(run&&run.end-run.start>=3*passHour)base.windows.push(run);run=null};
 for(const h of rows){
  if(h.daylight===false){finish();continue}
  if(h.daylight!==true){base.unknown++;finish();continue}
  if(pass.warnings.some(a=>a.start<h.end&&a.end>h.start)){base.warningBlocked++;finish();continue}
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
export async function fetchPassWeather(fetchJSON,now=Date.now()){
 const safe=async url=>{try{return await fetchJSON(url)}catch{return null}};
 const gridAt=async(lat,lon)=>{
  const key=lat.toFixed(4)+','+lon.toFixed(4),point=await safe('https://api.weather.gov/points/'+key),p=point?.properties;
  if(!['REV','STO'].includes(p?.gridId)||![p.gridX,p.gridY].every(v=>Number.isInteger(v)&&v>=0&&v<1000))return {unavailable:true,hours:[]};
  const gridId=p.gridId+'/'+p.gridX+','+p.gridY,base='https://api.weather.gov/gridpoints/'+gridId;
  const [hourly,grid]=await Promise.all([safe(base+'/forecast/hourly'),safe(base)]);
  return {...passHours(hourly?.properties,grid?.properties,+now),gridId};
 };
 const passes=await Promise.all(highwayPasses.map(async pass=>{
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
 return {retrievedAt:new Date(now).toISOString(),passes};
}

// Separate corridor reference points let a Sierra pass comparison reflect
// lower-elevation rain, freezing, wind and flood alerts on the same trip.
// These are city/corridor forecasts, not observed road or lane conditions.
const returnWeatherPoints={
 '80':[['Reno',39.5296,-119.8138],['Truckee',39.3279,-120.1833],['Colfax',39.1007,-120.9533],['Auburn',38.8966,-121.0769],['Roseville',38.7521,-121.2880]],
 '50':[['Carson City',39.1638,-119.7674],['Meyers',38.8535,-120.0124],['Kyburz',38.7749,-120.2977],['Placerville',38.7296,-120.7985]],
 'valley':[['Sacramento',38.5816,-121.4944],['West Sacramento',38.5805,-121.5302],['Davis',38.5449,-121.7405],['Vacaville',38.3566,-121.9877],['Fairfield',38.2494,-122.0400],['Vallejo',38.1041,-122.2566]]
};
export async function fetchReturnWeather(fetchJSON,group,now=Date.now()){
 const safe=async url=>{try{return await fetchJSON(url)}catch{return null}};
 // Reuse requests if two reference locations map to the same official grid.
 // Warnings remain point-specific. Raw grid values retain their own issue time.
 const gridRequests=new Map();
 const readGrid=gridId=>{
  if(!gridRequests.has(gridId)){
   const base='https://api.weather.gov/gridpoints/'+gridId;
   gridRequests.set(gridId,Promise.all([safe(base+'/forecast/hourly'),safe(base)]));
  }
  return gridRequests.get(gridId);
 };
 const points=await Promise.all((returnWeatherPoints[group]||[]).map(async([name,lat,lon])=>{
  const key=lat.toFixed(4)+','+lon.toFixed(4),source='https://forecast.weather.gov/MapClick.php?lat='+lat+'&lon='+lon;
  const [point,alerts]=await Promise.all([safe('https://api.weather.gov/points/'+key),safe('https://api.weather.gov/alerts/active?point='+key)]);
  const p=point?.properties;
  let forecast={unavailable:true,hours:[]};
  if(['REV','STO','MTR'].includes(p?.gridId)&&[p.gridX,p.gridY].every(v=>Number.isInteger(v)&&v>=0&&v<1000)){
   const gridId=p.gridId+'/'+p.gridX+','+p.gridY;
   const [hourly,grid]=await readGrid(gridId);
   forecast={...passHours(hourly?.properties,grid?.properties,+now),gridId};
  }
  return {name,lat,lon,source,...passWarnings(alerts,now),...forecast};
 }));
 return {group,points,retrievedAt:new Date(now).toISOString()};
}
