// Public CoCoRaHS daily reports are volunteer observations, not resort stakes.
// The daily NewSnowDepth is the reported 24-hour snowfall (including sleet);
// TotalSnowDepth is total snowpack, never a replacement for snowfall.
const cocoHour=3600000,cocoDay=24*cocoHour;
const cocoBase='https://data.cocorahs.org/cocorahs/export/exportreports.aspx';
const cocoDateFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
const cocoClockFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'numeric',minute:'2-digit',hourCycle:'h23'});
const cocoDateAt=ms=>cocoDateFormatter.format(new Date(ms));
export function cocorahsURL(state,now){
 return cocoBase+'?ReportType=Daily&Format=CSV&StartDate='+cocoDateAt(now-cocoDay)+'&EndDate='+cocoDateAt(now)+'&State='+state;
}
function cocoLocalTime(date,clock){
 const m=/^(\d{1,2}):(\d{2})\s+(AM|PM)$/i.exec(clock),d=/^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
 if(!m||!d||+m[1]<1||+m[1]>12||+m[2]>59)return null;
 const hours=+m[1]%12+(m[3].toUpperCase()==='PM'?12:0),minute=+m[2];
 const utc=Date.UTC(+d[1],+d[2]-1,+d[3],hours,minute);
 // Require an unambiguous Pacific wall clock (missing/repeated DST hours
 // cannot establish an exact endpoint).
 const valid=[7,8].map(offset=>utc+offset*cocoHour).filter(t=>{
  const p=Object.fromEntries(cocoClockFormatter.formatToParts(new Date(t)).map(k=>[k.type,k.value]));
  return p.year===d[1]&&p.month===d[2]&&p.day===d[3]&&+p.hour===hours&&+p.minute===minute;
 });
 return valid.length===1?valid[0]:null;
}
function cocoCsvLine(line){
 const fields=[];let val='',quoted=false;
 for(let i=0;i<line.length;i++){
  const c=line[i];
  if(c==='"'){if(quoted&&line[i+1]==='"'){val+='"';i++}else quoted=!quoted}
  else if(c===','&&!quoted){fields.push(val.trim());val=''}
  else val+=c;
 }
 if(quoted)throw Error('Incomplete CSV row');
 fields.push(val.trim());return fields;
}
const cocoAmount=v=>v==='T'?'trace':/^\d+(?:\.\d+)?$/.test(v)&&Number.isFinite(+v)?+v:null;
export function parseCocorahs(text,state,now){
 if(typeof text!=='string'||text.length>2_000_000)throw Error('Unexpected CoCoRaHS payload');
 const lines=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/),header=cocoCsvLine(lines.shift()||'');
 if(new Set(header).size!==header.length||!['ObservationDate','ObservationTime','StationNumber','StationName','Latitude','Longitude','NewSnowDepth','TotalSnowDepth'].every(k=>header.includes(k)))throw Error('Unverified daily report columns');
 const observed=new Map();let scopedRows=0,partial=false;
 for(const line of lines){
  if(!line.trim())continue;
  let fields;try{fields=cocoCsvLine(line)}catch{partial=true;continue}
  if(fields.length!==header.length){partial=true;continue}
  const r=Object.fromEntries(header.map((k,i)=>[k,fields[i]]));
  if(!r.StationNumber.startsWith(state+'-')||!/^\w{2}-\w{2}-\d{1,6}$/.test(r.StationNumber))continue;
  const lat=cocoAmount(r.Latitude),lon=Number(r.Longitude);
  // Same regional scope as NWS local storm observations, not the entire state.
  if(typeof lat!=='number'||lat<38.5||lat>39.75||!Number.isFinite(lon)||lon< -120.55||lon> -119.65)continue;
  scopedRows++;
  const at=cocoLocalTime(r.ObservationDate,r.ObservationTime);
  if(at===null||at>now||now-at>48*cocoHour){partial=true;continue}
  const snowfall=cocoAmount(r.NewSnowDepth),depth=cocoAmount(r.TotalSnowDepth);
  const key=r.StationNumber+':'+at;
  if(!observed.has(key))observed.set(key,{stationId:r.StationNumber,place:r.StationName.slice(0,100),observedAt:new Date(at).toISOString(),windowStart:new Date(at-cocoDay).toISOString(),stale:now-at>cocoDay,snowfallValues:new Set(),depthValues:new Set()});
  const v=observed.get(key);
  if(snowfall!==null)v.snowfallValues.add(snowfall);
  if(depth!==null)v.depthValues.add(depth);
 }
 const observations=[...observed.values()].filter(v=>v.snowfallValues.size||v.depthValues.size).map(({snowfallValues,depthValues,...v})=>{
  const s=[...snowfallValues],d=[...depthValues];
  return {...v,snowfall:s.length===1?s[0]:null,depth:d.length===1?d[0]:null,
   ...(s.length>1?{snowfallConflict:s}:{}),...(d.length>1?{depthConflict:d}:{})};
 }).sort((a,b)=>b.observedAt.localeCompare(a.observedAt)||a.stationId.localeCompare(b.stationId));
 return {state,scopedRows,partial:partial||observations.length>80,observations:observations.slice(0,80)};
}
export async function fetchCocorahs(fetchText,now=Date.now()){
 return Promise.all(['CA','NV'].map(async state=>{
  const source=cocorahsURL(state,now),checkedAt=new Date(now).toISOString();
  try{return {...parseCocorahs(await fetchText(source),state,now),source,checkedAt}}
  catch{return {state,source,checkedAt,unavailable:true,observations:[]}}
 }));
}
