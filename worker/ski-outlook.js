// Weather-only ski-day outlook. All dates are Pacific, not the device timezone.
// State intervals may be clipped to a requested window; accumulated snow may not.
const skiOutlookHour=3600000;
const skiOutlookISO=t=>new Date(t).toISOString();
const skiOutlookPTFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const skiOutlookParts=t=>Object.fromEntries(skiOutlookPTFormatter.formatToParts(new Date(t)).filter(x=>x.type!=='literal').map(x=>[x.type,+x.value]));
function skiOutlookLocal(day,h){
 const utc=Date.UTC(day.getUTCFullYear(),day.getUTCMonth(),day.getUTCDate(),h);
 let guess=utc;
 for(let i=0;i<3;i++){
  const p=skiOutlookParts(guess),wall=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);
  if(wall===utc)return guess;
  guess+=utc-wall;
 }
 return NaN;
}
export function skiOutlookWindows(now){
 const p=skiOutlookParts(now),today=Date.UTC(p.year,p.month-1,p.day);
 return Array.from({length:7},(_,i)=>{
  const d=new Date(today+(i+1)*24*skiOutlookHour),prev=new Date(+d-24*skiOutlookHour);
  const dayStart=skiOutlookLocal(d,8),dayEnd=skiOutlookLocal(d,16),morningEnd=skiOutlookLocal(d,11),middayEnd=skiOutlookLocal(d,14),nightStart=skiOutlookLocal(prev,18);
  // Quantitative accumulation is published in whole provider buckets. Use
  // one exact UTC six-hour-boundary 24h period ending before ski hours.
  const snowEnd=Math.floor(dayStart/(6*skiOutlookHour))*6*skiOutlookHour;
  return {date:d.toISOString().slice(0,10),nightStart,dayStart,morningEnd,middayEnd,dayEnd,snowStart:snowEnd-24*skiOutlookHour,snowEnd};
 });
}
function skiOutlookBounds(validTime){
 const [stamp,duration,extra]=String(validTime||'').split('/');
 const m=duration?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
 const start=Date.parse(stamp),ms=m?((+m[1]||0)*86400+(+m[2]||0)*3600+(+m[3]||0)*60+(+m[4]||0))*1000:0;
 return !extra&&Number.isFinite(start)&&ms>0&&ms<=8*24*skiOutlookHour?{start,end:start+ms}:null;
}
function skiOutlookRows(metric,convert){
 if(!Array.isArray(metric?.values)||metric.values.length>1024)return [];
 const rows=new Map();
 for(const item of metric.values){
  const bound=skiOutlookBounds(item?.validTime);
  if(!bound)return [];
  const value=convert(item?.value,metric.uom);
  rows.set(JSON.stringify([bound.start,bound.end,value]),{...bound,value});
 }
 return [...rows.values()].sort((a,b)=>a.start-b.start||a.end-b.end);
}
function skiOutlookWindow(rows,start,end,accumulation=false){
 const used=rows.filter(r=>r.start<end&&r.end>start);
 let cursor=start;
 const output=[];
 for(const r of used){
  const a=Math.max(r.start,start),b=Math.min(r.end,end);
  if(a!==cursor||r.value===null||accumulation&&(a!==r.start||b!==r.end))return null;
  output.push({...r,start:a,end:b});cursor=b;
 }
 return cursor===end&&output.length?output:null;
}
const skiOutlookNumber=(v,unit,scales,min,max)=>{
 const convert=scales[unit];if(typeof convert!=='function'||!Number.isFinite(v))return null;
 const number=convert(v);return Number.isFinite(number)&&number>=min&&number<=max?number:null;
};
const skiOutlookTemperature=(v,u)=>skiOutlookNumber(v,u,{'wmoUnit:degC':x=>x*1.8+32,'wmoUnit:degF':x=>x},-100,150);
const skiOutlookWind=(v,u)=>skiOutlookNumber(v,u,{'wmoUnit:km_h-1':x=>x/1.609344,'wmoUnit:m_s-1':x=>x*2.236936,'wmoUnit:mi_h-1':x=>x},0,300);
const skiOutlookLevel=(v,u)=>skiOutlookNumber(v,u,{'wmoUnit:m':x=>x/.3048,'wmoUnit:ft':x=>x},0,30000);
const skiOutlookSky=(v,u)=>skiOutlookNumber(v,u,{'wmoUnit:percent':x=>x},0,100);
const skiOutlookSnow=(v,u)=>skiOutlookNumber(v,u,{'wmoUnit:mm':x=>x/25.4,'wmoUnit:cm':x=>x/2.54,'wmoUnit:m':x=>x/.0254,'wmoUnit:in':x=>x},0,1000);
function skiOutlookWeather(v){
 if(!Array.isArray(v)||!v.length||v.length>20)return null;
 const types=[];
 for(const x of v){
  if(!x||!Object.hasOwn(x,'weather'))return null;
  if(x.weather===null){if(x.coverage!==null||x.intensity!==null)return null;continue}
  if(typeof x.weather!=='string'||!/^[a-z_]{1,45}$/.test(x.weather))return null;
  types.push(x.weather);
 }
 return [...new Set(types)].sort();
}
const skiOutlookRound=v=>Math.round(v*10)/10;
function skiOutlookRange(rows){
 if(!rows)return null;
 return {min:skiOutlookRound(Math.min(...rows.map(x=>x.value))),max:skiOutlookRound(Math.max(...rows.map(x=>x.value)))};
}
function skiOutlookTypes(rows){return rows?[...new Set(rows.flatMap(r=>r.value))].sort():null}
function skiOutlookFreeze(rows){
 if(!rows)return null;
 let warm=false;
 for(const r of rows){if(r.value>32)warm=true;else if(warm)return true}
 return false;
}
function skiOutlookSnowTiming(rows,start,end){
 // Positive accumulation buckets are forecast windows, not observed onset or
 // deposition times. Keep entire provider intervals, even at day boundaries.
 const overlapping=rows.filter(r=>r.start<end&&r.end>start);
 if(!skiOutlookWindow(rows,start,end))return null;
 const intervals=[];
 for(const r of overlapping.filter(r=>r.value>0)){
  const old=intervals.at(-1);
  if(old&&old.end===r.start)old.end=r.end;
  else intervals.push({start:r.start,end:r.end});
 }
 return intervals.map(r=>({start:skiOutlookISO(r.start),end:skiOutlookISO(r.end)}));
}
export function skiOutlookGrid(p,now,stale){
 const windows=skiOutlookWindows(now);
 if(stale||!p)return {days:[]};
 const temperature=skiOutlookRows(p.temperature,skiOutlookTemperature),wind=skiOutlookRows(p.windGust,skiOutlookWind),
  level=skiOutlookRows(p.snowLevel,skiOutlookLevel),sky=skiOutlookRows(p.skyCover,skiOutlookSky),weather=skiOutlookRows(p.weather,skiOutlookWeather),snow=skiOutlookRows(p.snowfallAmount,skiOutlookSnow);
 const range=(rows,a,b)=>skiOutlookRange(skiOutlookWindow(rows,a,b));
 return {days:windows.map(w=>{
  const {nightStart,dayStart,morningEnd,middayEnd,dayEnd,snowStart,snowEnd}=w;
  const overnight=skiOutlookWindow(temperature,nightStart,dayStart),whole=skiOutlookWindow(snow,snowStart,snowEnd,true);
  const dayTemperature=range(temperature,dayStart,dayEnd),dayGust=range(wind,dayStart,dayEnd);
  return {date:w.date,nightStart:skiOutlookISO(nightStart),dayStart:skiOutlookISO(dayStart),morningEnd:skiOutlookISO(morningEnd),middayEnd:skiOutlookISO(middayEnd),dayEnd:skiOutlookISO(dayEnd),
   nightTemperature:skiOutlookRange(overnight),refreezePossible:skiOutlookFreeze(overnight),dayTemperature,dayGust,
   nightGust:range(wind,nightStart,dayStart),morningCloud:range(sky,dayStart,morningEnd),
   // These are exact NWS air/weather state windows. No slope surface
   // temperature, radiation, grooming or aspect is inferred by the worker.
   morningTemperature:range(temperature,dayStart,morningEnd),middayTemperature:range(temperature,morningEnd,middayEnd),afternoonTemperature:range(temperature,middayEnd,dayEnd),
   middayCloud:range(sky,morningEnd,middayEnd),afternoonCloud:range(sky,middayEnd,dayEnd),
   morningWeather:skiOutlookTypes(skiOutlookWindow(weather,dayStart,morningEnd)),middayWeather:skiOutlookTypes(skiOutlookWindow(weather,morningEnd,middayEnd)),afternoonWeather:skiOutlookTypes(skiOutlookWindow(weather,middayEnd,dayEnd)),
   snowLevel:range(level,dayStart,dayEnd),nightSnowLevel:range(level,nightStart,dayStart),
   nightWeather:skiOutlookTypes(skiOutlookWindow(weather,nightStart,dayStart)),dayWeather:skiOutlookTypes(skiOutlookWindow(weather,dayStart,dayEnd)),
   snow24:{start:skiOutlookISO(snowStart),end:skiOutlookISO(snowEnd),inches:whole?skiOutlookRound(whole.reduce((sum,r)=>sum+r.value,0)):null},
   snowBuckets:skiOutlookSnowTiming(snow,nightStart,dayEnd)
  };
 })};
}
