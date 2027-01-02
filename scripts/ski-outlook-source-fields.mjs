// Independent values and date-window comparison on an already verified exact NWS grid issue.
const H=3600000,parse=t=>Date.parse(t),stamp=t=>new Date(t).toISOString(),round=x=>Math.round(x*10)/10;
const dateFmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
const hourFmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const dateKey=t=>{const p=Object.fromEntries(dateFmt.formatToParts(new Date(t)).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day};
const types=v=>{
 if(!Array.isArray(v)||!v.length||v.length>20||v.some(x=>!x||!Object.hasOwn(x,'weather')||x.weather===null&&(x.coverage!==null||x.intensity!==null)||x.weather!==null&&(typeof x.weather!=='string'||!/^[a-z_]{1,45}$/.test(x.weather))))return null;
 return [...new Set(v.map(x=>x.weather).filter(x=>x!==null))].sort();
};
const definitions={
 temperature:[{'wmoUnit:degC':[1.8,32],'wmoUnit:degF':[1,0]},-100,150],
 windGust:[{'wmoUnit:km_h-1':[1/1.609344,0],'wmoUnit:m_s-1':[2.236936,0],'wmoUnit:mi_h-1':[1,0]},0,300],
 skyCover:[{'wmoUnit:percent':[1,0]},0,100],
 snowLevel:[{'wmoUnit:m':[1/.3048,0],'wmoUnit:ft':[1,0]},0,30000],
 snowfallAmount:[{'wmoUnit:mm':[1/25.4,0],'wmoUnit:cm':[1/2.54,0],'wmoUnit:m':[1/.0254,0],'wmoUnit:in':[1,0]},0,1000]
};
function sourceRows(p,k){
 const field=p?.[k],rows=field?.values;
 if(!Array.isArray(rows)||rows.length>1024)return [];
 const unique=new Map();
 for(const r of rows){
  const parts=String(r?.validTime||'').split('/'),m=parts[1]?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/),a=parse(parts[0]);
  const len=m?(Number(m[1]||0)*86400+Number(m[2]||0)*3600+Number(m[3]||0)*60+Number(m[4]||0))*1000:0;
  if(parts.length!==2||!Number.isFinite(a)||len<=0||len>8*24*H)return [];
  let v=null;
  if(k==='weather')v=types(r.value);
  else{const [scales,lo,hi]=definitions[k],units=scales[field.uom];if(units&&Number.isFinite(r.value)){const val=r.value*units[0]+units[1];if(val>=lo&&val<=hi)v=val}}
  unique.set(JSON.stringify([a,a+len,v]),{a,b:a+len,v});
 }
 return [...unique.values()].sort((x,y)=>x.a-y.a||x.b-y.b);
}
// Partition at every provider edge and require one exact source row per
// subwindow. This checks complete coverage independently of Worker tiling.
function cover(rows,start,end,whole=false){
 const candidates=rows.filter(x=>x.a<end&&x.b>start);
 if(whole&&candidates.some(x=>x.a<start||x.b>end))return null;
 const edges=[...new Set([start,end,...candidates.flatMap(x=>[Math.max(start,x.a),Math.min(end,x.b)])])].sort((a,b)=>a-b);
 for(let i=0;i<edges.length-1;i++){
  const r=candidates.filter(x=>x.a<=edges[i]&&x.b>=edges[i+1]);
  if(r.length!==1||r[0].v===null)return null;
 }
 return candidates.length?candidates:null;
}
function range(rows){return rows?{min:round(Math.min(...rows.map(x=>x.v))),max:round(Math.max(...rows.map(x=>x.v)))}:null}
function weatherTypes(rows){return rows?[...new Set(rows.flatMap(x=>x.v))].sort():null}
function compareDate(d,key){
 const a=parse(d.dayStart),b=parse(d.dayEnd),n=parse(d.nightStart),m=parse(d.morningEnd),p=parse(d.middayEnd),s=parse(d.snow24?.start),e=parse(d.snow24?.end);
 if(![a,b,n,m,p,s,e].every(Number.isFinite))return false;
 return d.date===key&&dateKey(a)===key&&dateKey(b)===key&&hourFmt.format(new Date(a))==='08:00'&&hourFmt.format(new Date(b))==='16:00'&&hourFmt.format(new Date(n))==='18:00'&&dateKey(n)===new Date(parse(key+'T00:00Z')-24*H).toISOString().slice(0,10)&&b-a===8*H&&m-a===3*H&&p-m===3*H&&b-p===2*H&&dateKey(m)===key&&dateKey(p)===key&&hourFmt.format(new Date(m))==='11:00'&&hourFmt.format(new Date(p))==='14:00'&&e-s===24*H&&e===Math.floor(a/(6*H))*6*H;
}
function directFields(p,d){
 const a=parse(d.dayStart),b=parse(d.dayEnd),n=parse(d.nightStart),m=parse(d.morningEnd),q=parse(d.middayEnd),s=parse(d.snow24.start),e=parse(d.snow24.end);
 const temp=sourceRows(p,'temperature'),gust=sourceRows(p,'windGust'),cloud=sourceRows(p,'skyCover'),level=sourceRows(p,'snowLevel'),weather=sourceRows(p,'weather'),snow=sourceRows(p,'snowfallAmount');
 const overnight=cover(temp,n,a),acc=cover(snow,s,e,true),timing=cover(snow,n,b);
 let refreezePossible=null;
 if(overnight)refreezePossible=overnight.some((x,i)=>x.v<=32&&overnight.slice(0,i).some(y=>y.v>32));
 let snowBuckets=null;
 if(timing){snowBuckets=[];for(const x of timing.filter(r=>r.v>0)){const last=snowBuckets.at(-1);if(last&&last.end===stamp(x.a))last.end=stamp(x.b);else snowBuckets.push({start:stamp(x.a),end:stamp(x.b)})}}
 return {nightTemperature:range(overnight),refreezePossible,dayTemperature:range(cover(temp,a,b)),dayGust:range(cover(gust,a,b)),nightGust:range(cover(gust,n,a)),morningCloud:range(cover(cloud,a,m)),morningTemperature:range(cover(temp,a,m)),middayTemperature:range(cover(temp,m,q)),afternoonTemperature:range(cover(temp,q,b)),middayCloud:range(cover(cloud,m,q)),afternoonCloud:range(cover(cloud,q,b)),morningWeather:weatherTypes(cover(weather,a,m)),middayWeather:weatherTypes(cover(weather,m,q)),afternoonWeather:weatherTypes(cover(weather,q,b)),snowLevel:range(cover(level,a,b)),nightSnowLevel:range(cover(level,n,a)),nightWeather:weatherTypes(cover(weather,n,a)),dayWeather:weatherTypes(cover(weather,a,b)),snow24:{start:d.snow24.start,end:d.snow24.end,inches:acc?round(acc.reduce((total,r)=>total+r.v,0)):null},snowBuckets};
}
function same(a,b){if(typeof a==='number'&&typeof b==='number')return Math.abs(a-b)<1e-8;if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every((v,i)=>same(v,b[i]));if(a&&b&&typeof a==='object'&&typeof b==='object')return Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>same(a[k],b[k]));return a===b}
export function compareSkiFields(point,app,raw,feedAt,grid){
 const base={id:point.id,band:point.band,grid:grid.grid,issue:grid.appIssue,sourceIssue:grid.sourceIssue};
 if(grid.state!=='matched-source')return {...base,state:grid.state,dates:[]};
 if(!Array.isArray(app.skiOutlook?.days)||app.skiOutlook.days.length!==7||!Number.isFinite(parse(feedAt)))return {...base,state:'date-coverage-incomplete',dates:[]};
 const day=parse(dateKey(parse(feedAt))+'T00:00Z');
 const dates=Array.from({length:7},(_,i)=>{
  const key=stamp(day+(i+1)*24*H).slice(0,10),matching=app.skiOutlook.days.filter(x=>x?.date===key);
  if(matching.length!==1||!compareDate(matching[0],key))return {date:key,state:'clock-mismatch'};
  const w=matching[0],expected=directFields(raw.properties,w);
  const differences=Object.keys(expected).filter(k=>!same(w[k],expected[k]));
  const populated=Object.keys(expected).filter(k=>k==='snow24'?expected[k].inches!==null:expected[k]!==null);
  return {date:key,state:differences.length?'field-mismatch':'matched-source',differences,populated,unknown:Object.keys(expected).filter(k=>!populated.includes(k)),expected,app:Object.fromEntries(Object.keys(expected).map(k=>[k,w[k]]))};
 });
 return {...base,state:dates.every(d=>d.state==='matched-source')?'matched-source':'field-mismatch',dates};
}
