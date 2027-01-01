// South Lake Tahoe city point, independently mapped by NWS /points on
// 2026-12-31 to REV/34,81. The previous lake-center coordinate was not the city.
export const SOUTH_LAKE_POINT='https://forecast.weather.gov/MapClick.php?lat=38.9399&lon=-119.9772';
export const SOUTH_LAKE_GRID='https://api.weather.gov/gridpoints/REV/34,81/forecast';
export const SOUTH_LAKE_POINT_JSON=SOUTH_LAKE_POINT+'&FcstType=json';
const HOUR=3600000;
const validIssue=(value,now)=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&Date.parse(value)<=now+5*60000&&now-Date.parse(value)<=12*HOUR;
const shortString=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max;
const validTemp=n=>Number.isFinite(n)&&n>=-100&&n<=140;
const checkTime=(value)=>typeof value==='string'&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(value)&&Number.isFinite(Date.parse(value));
function primaryPeriods(raw,now){
 const p=raw?.properties;
 if(!validIssue(p?.updateTime,now)||!Array.isArray(p.periods)||
  (p.gridId!=null&&p.gridId!=='REV')||(p.gridX!=null&&p.gridX!==34)||(p.gridY!=null&&p.gridY!==81))return null;
 const periods=p.periods.filter(x=>checkTime(x?.startTime)&&checkTime(x?.endTime)&&Date.parse(x.startTime)<Date.parse(x.endTime)&&Date.parse(x.endTime)>now&&
  shortString(x.name,100)&&validTemp(x.temperature)&&['F','C'].includes(x.temperatureUnit)&&shortString(x.shortForecast,200)&&typeof x.isDaytime==='boolean');
 if(!periods.length)return null;
 return {updated:p.updateTime,periods,source:SOUTH_LAKE_GRID,pointSource:SOUTH_LAKE_POINT,product:'NWS grid daily forecast',sourceMode:'grid',gridId:'REV/34,81'};
}
function alternatePeriods(raw,now){
 const l=raw?.location,t=raw?.time,d=raw?.data;
 if(!validIssue(raw?.creationDate,now)||l?.areaDescription!=='South Lake Tahoe CA'||l.wfo!=='REV'||l.zone!=='CAZ072'||
  typeof l.latitude!=='string'||typeof l.longitude!=='string'||!Number.isFinite(+l.latitude)||!Number.isFinite(+l.longitude)||Math.abs(+l.latitude-38.9399)>0.025||Math.abs(+l.longitude+119.9772)>0.025)return null;
 const names=t?.startPeriodName,starts=t?.startValidTime,labels=t?.tempLabel,temps=d?.temperature,weather=d?.weather,text=d?.text;
 if(!Array.isArray(starts)||starts.length<2||starts.length>16||![names,labels,temps,weather,text].every(x=>Array.isArray(x)&&x.length===starts.length))return null;
 if(!starts.every((x,i)=>checkTime(x)&&(!i||Date.parse(x)>Date.parse(starts[i-1]))))return null;
 const periods=[];
 // The next published start supplies a boundary; never invent the last period's end.
 for(let i=0;i<starts.length-1;i++){
  const startTime=starts[i],endTime=starts[i+1];
  if(Date.parse(endTime)<=now)continue;
  if(!/^-?\d{1,3}$/.test(String(temps[i]))||!validTemp(+temps[i])||!['High','Low'].includes(labels[i])||!shortString(names[i],100)||!shortString(weather[i],200)||!shortString(text[i],2000))continue;
  periods.push({name:names[i],startTime,endTime,isDaytime:labels[i]==='High',temperature:+temps[i],temperatureUnit:'F',shortForecast:weather[i],detailedForecast:text[i]});
 }
 if(!periods.length)return null;
 return {updated:raw.creationDate,periods,source:SOUTH_LAKE_POINT_JSON,pointSource:SOUTH_LAKE_POINT,product:'NWS MapClick point forecast',sourceMode:'mapclick',gridId:null};
}
export async function readSouthLakeForecast(fetchJSON,now=Date.now()){
 // Different official public products, checked separately. Do not splice
 // amounts/probabilities or treat the MapClick issue as the grid's issue.
 let gridFailure='grid-invalid';
 try{const grid=primaryPeriods(await fetchJSON(SOUTH_LAKE_GRID),now);if(grid)return {...grid,retrievedAt:new Date(now).toISOString()};}
 catch(e){gridFailure=/Source returned (\d{3})/.test(e?.message)?'grid-http-'+e.message.match(/Source returned (\d{3})/)[1]:'grid-unavailable'}
 try{const alternate=alternatePeriods(await fetchJSON(SOUTH_LAKE_POINT_JSON),now);if(alternate)return {...alternate,gridFailure,retrievedAt:new Date(now).toISOString()};}catch{}
 throw Error('South Lake Tahoe forecast unavailable ('+gridFailure+'; point product unavailable or invalid)');
}
