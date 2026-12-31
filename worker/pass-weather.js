import {nwsRangeTime} from './forecast-ranges.js';
import {snowfallInterval} from './observations.js';

// Caltrans District 3 CCTV reference points on each highway. Elevation comes
// from the NWS grid returned for that point, never from the camera label.
const highwayPasses=[
 {road:'80',name:'Donner Summit',lat:39.3390,lon:-120.3477,roadElevationFt:7239,elevationSource:'https://townoftruckee.com/DocumentCenter/View/969/Town-Council-Handbook-PDF#page=6'},
 {road:'50',name:'Echo Summit',lat:38.8132,lon:-120.0293,roadElevationFt:7382,elevationSource:'https://roadsign.pictures/feature/4022/'}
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
 if(!Number.isFinite(e?.value)||!(ft>0)||!passCurrent(p?.updateTime,now)||!Array.isArray(p.periods))return {unavailable:true,hours:[]};
 const extra=passCurrent(grid?.updateTime,now)?grid:null;
 const hours=p.periods.flatMap(h=>{
  const start=nwsRangeTime(h?.startTime),end=nwsRangeTime(h?.endTime);
  if(end-start!==passHour||end<=now||start>=now+72*passHour)return [];
  const temperature=Number.isFinite(h.temperature)&&['C','F'].includes(h.temperatureUnit)?h.temperature+'°'+h.temperatureUnit:null;
  const wind=typeof h.windSpeed==='string'&&h.windSpeed?[h.windDirection,h.windSpeed].filter(Boolean).join(' ').slice(0,40):null;
  const gustMph=passMetric(extra?.windGust,start,end,new Map([['wmoUnit:km_h-1',1/1.609344],['wmoUnit:m_s-1',2.236936],['wmoUnit:mi_h-1',1]]));
  const snowLevelFt=passMetric(extra?.snowLevel,start,end,new Map([['wmoUnit:m',1/.3048],['wmoUnit:ft',1]]));
  return [{start,end,temperature,wind,gustMph,snowLevelFt,forecast:typeof h.shortForecast==='string'?h.shortForecast.slice(0,150):null}];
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
export async function fetchPassWeather(fetchJSON,now=Date.now()){
 const safe=async url=>{try{return await fetchJSON(url)}catch{return null}};
 const passes=await Promise.all(highwayPasses.map(async pass=>{
  const {lat,lon}=pass,key=lat.toFixed(4)+','+lon.toFixed(4);
  const source='https://forecast.weather.gov/MapClick.php?lat='+lat+'&lon='+lon;
  const [point,alerts]=await Promise.all([safe('https://api.weather.gov/points/'+key),safe('https://api.weather.gov/alerts/active?point='+key)]);
  const p=point?.properties,out={...pass,source,...passWarnings(alerts,now)};
  if(!['REV','STO'].includes(p?.gridId)||![p.gridX,p.gridY].every(v=>Number.isInteger(v)&&v>=0&&v<1000))return {...out,unavailable:true,hours:[]};
  const base='https://api.weather.gov/gridpoints/'+p.gridId+'/'+p.gridX+','+p.gridY;
  const [hourly,grid]=await Promise.all([safe(base+'/forecast/hourly'),safe(base)]);
  const forecast=passHours(hourly?.properties,grid?.properties,+now);return {...out,...forecast,gridElevationDifferenceFt:Number.isFinite(forecast.elevationFt)?forecast.elevationFt-pass.roadElevationFt:null};
 }));
 return {retrievedAt:new Date(now).toISOString(),passes};
}
