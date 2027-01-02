// Alternate distribution of routine airport precipitation observations, not a
// second physical instrument. Require IEM explicit numeric p01i and the exact
// independently returned NOAA AWC routine METAR before using this fallback.
// IEM: https://mesonet.agron.iastate.edu/request/download.phtml
// AWC: https://aviationweather.gov/data/schema/openapi.yaml
// NWS ASOS documentation: https://www.weather.gov/media/asos/aum-toc.pdf
// Trace P0000 is not exact zero; a missing remark alone cannot establish zero.
const agMinute=60000,agHour=60*agMinute,agDay=24*agHour;
const agPublicStations=new Set(['KSUU','KVCB','KSAC','KEDU','KTRK','KRNO','KTVL']);
const agFinitePoint=(lat,lon,elev)=>[lat,lon,elev].every(Number.isFinite)&&Math.abs(lat)<=90&&Math.abs(lon)<=180;
const agDistance=(a,b,c,d)=>{const rad=x=>x*Math.PI/180,h=Math.sin(rad(c-a)/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(rad(d-b)/2)**2;return 6371*2*Math.asin(Math.min(1,Math.sqrt(h)))};
const agNumber=s=>typeof s==='string'&&/^-?\d+(?:\.\d+)?$/.test(s)?Number(s):null;
const agRaw=s=>typeof s==='string'&&s.length<=512?s.trim().replace(/^METAR\s+/,'').replace(/=$/,'').trim().replace(/\s+/g,' '):'';
function agTimestamp(s){
 if(typeof s!=='string'||!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(s))return null;
 const n=Date.parse(s.replace(' ','T')+':00Z');
 return Number.isFinite(n)&&new Date(n).toISOString().slice(0,16).replace('T',' ')===s?n:null;
}
const agCsvCells=line=>{
 // Single-line ordinary CSV; a METAR cannot contain a newline.
 const fields=[];let s='',quoted=false,closed=false;
 for(let i=0;i<line.length;i++){const c=line[i];if(quoted){if(c==='"'){if(line[i+1]==='"'){s+='"';i++}else{quoted=false;closed=true}}else s+=c}
 else if(c===','){fields.push(s);s='';closed=false}else if(c==='"'&&!s&&!closed)quoted=true;else if(closed)return null;else s+=c}
 if(quoted)return null;fields.push(s);return fields;
};
export function alternateGaugeURLs(station,start,end){
 if(!agPublicStations.has(station)||![start,end].every(Number.isFinite)||start>end||end-start>49*agHour)return null;
 const a=new Date(start),b=new Date(end+agDay);
 const archive=new URLSearchParams({year1:String(a.getUTCFullYear()),month1:String(a.getUTCMonth()+1),day1:String(a.getUTCDate()),year2:String(b.getUTCFullYear()),month2:String(b.getUTCMonth()+1),day2:String(b.getUTCDate()),tz:'Etc/UTC',format:'onlycomma',latlon:'yes',elev:'yes',missing:'M',trace:'T',direct:'no',station:station.slice(1)});
 archive.append('data','p01i');archive.append('data','metar');archive.append('report_type','3');
 // Anchor date/time rather than a rolling URL: evidence is reproducible later.
 const aviation=new URLSearchParams({ids:station,format:'json',hours:String(Math.max(1,Math.ceil((end-start)/agHour))),date:new Date(end).toISOString().replace(/\.\d{3}Z$/,'Z')});
 return {archive:'https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?'+archive,aviation:'https://aviationweather.gov/api/data/metar?'+aviation};
}
export function parseArchiveGauge(csv,station){
 if(!agPublicStations.has(station)||typeof csv!=='string'||csv.length>200000)return null;
 const lines=csv.trim().split(/\r?\n/),header=agCsvCells(lines.shift()||'');
 if(!header||header.join(',')!=='station,valid,lon,lat,elevation,p01i,metar'||lines.length>500)return null;
 const rows=[];
 for(const line of lines){if(!line.trim())continue;const c=agCsvCells(line);if(c?.length!==7)return null;
  const [id,valid,lon,lat,elevation,amount,raw]=c;
  if(id!==station.slice(1))return null;
  const at=agTimestamp(valid);if(at===null)return null;
  rows.push({station,at,lat:agNumber(lat),lon:agNumber(lon),elevationM:agNumber(elevation),amountText:amount,raw:agRaw(raw)});
 }
 return rows;
}
function agRoutineAmount(r){
 if(!r.raw||!/^\d+\.\d{2}$/.test(r.amountText))return null;
 const amount=Number(r.amountText);if(!Number.isFinite(amount)||amount<0||amount>20)return null;
 const ts=new Date(r.at).toISOString(),code=ts.slice(8,10)+ts.slice(11,13)+ts.slice(14,16)+'Z';
 const tokens=r.raw.split(' ');if(tokens[0]!==r.station||tokens[1]!==code)return null;
 const remarks=tokens.indexOf('RMK');if(remarks<0||!tokens.slice(remarks+1).some(x=>x==='AO2'||x==='AO2A'))return null;
 if(tokens.some(x=>['PNO','PWINO','FZRANO','COR','NIL','SPECI','$'].includes(x)||x.includes('$')||/^P\/+/.test(x)))return null;
 const groups=tokens.slice(remarks+1).filter(x=>/^P\d{4}$/.test(x));
 if(amount===0){
  // Archive supplies an explicit 0.00. Reject any raw trace, conflicting
  // precipitation amount or active precipitation; absence alone never scores.
  if(groups.length||tokens.slice(2,remarks).some(x=>/^[+-]?(?:VC)?(?:MI|PR|BC|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP)(?:[A-Z]{2})*$/.test(x)))return null;
 }else if(groups.length!==1||Number(groups[0].slice(1))!==Math.round(amount*100))return null;
 return amount;
}
export function matchAlternateStormGauge(archive,aviation,prediction){
 if(!prediction||!agPublicStations.has(prediction.station)||!agFinitePoint(prediction.lat,prediction.lon,prediction.elevation)||!Number.isFinite(prediction.valid_end)||!Array.isArray(archive)||!Array.isArray(aviation)||aviation.length>1000)return null;
 const {station,valid_end:end}=prediction,candidates=[];
 const nearby=archive.filter(r=>r.station===station&&Math.abs(r.at-end)<=10*agMinute);
 for(const r of nearby){
  if(!agFinitePoint(r.lat,r.lon,r.elevationM)||nearby.some(x=>x.at===r.at&&(x.raw!==r.raw||x.amountText!==r.amountText||x.lat!==r.lat||x.lon!==r.lon||x.elevationM!==r.elevationM)))continue;
  const amount=agRoutineAmount(r);if(amount===null)continue;
  const peers=aviation.filter(x=>x?.icaoId===station&&typeof x.obsTime==='number'&&x.obsTime*1000===r.at);
  if(!peers.length||peers.some(x=>x.metarType!=='METAR'||agRaw(x.rawOb)!==r.raw||Date.parse(x.reportTime)!==end||!agFinitePoint(x.lat,x.lon,x.elev)))continue;
  const a=peers[0],km=agDistance(prediction.lat,prediction.lon,r.lat,r.lon),ft=Math.abs(r.elevationM/.3048-prediction.elevation),awcKm=agDistance(prediction.lat,prediction.lon,a.lat,a.lon),awcFt=Math.abs(a.elev/.3048-prediction.elevation);
  if(km>10||ft>300||awcKm>10||awcFt>300||peers.some(x=>agDistance(r.lat,r.lon,x.lat,x.lon)>5||Math.abs(r.elevationM-x.elev)>.3048*150))continue;
  candidates.push({amount,at:r.at,km,ft,delta:Math.abs(r.at-end),archive:r,aviation:{station,at:r.at,reportAt:Date.parse(a.reportTime),lat:a.lat,lon:a.lon,elevationM:a.elev,raw:agRaw(a.rawOb)}});
 }
 // Same scheduled hour with discrepant eligible amounts is a disagreement.
 candidates.sort((a,b)=>a.delta-b.delta);
 const a=candidates[0];if(!a||candidates.some(b=>b.amount!==a.amount||b.delta===a.delta&&b.at!==a.at))return null;
 return a;
}
function agSourceFailure(reason){
 const message=String(reason?.message||reason||'');
 const status=Number(reason?.status??message.match(/(?:HTTP |Source returned |status[ =:]+)([45]\d\d)\b/i)?.[1]);
 return Number.isInteger(status)&&status>=400&&status<=599?{state:'http-error',status,...(typeof reason?.retryAfter==='string'&&reason.retryAfter.length<=128?{retryAfter:reason.retryAfter}:{}),...(Number.isFinite(reason?.deferredUntil)?{deferredUntil:reason.deferredUntil}:{})}:{state:'transport-error'};
}
export async function loadAlternateStormGauge(station,start,end,readJSON,readText){
 const sources=alternateGaugeURLs(station,start,end);if(!sources)return {state:'unavailable',sourceStatus:{archive:{state:'invalid-request'},aviation:{state:'invalid-request'}}};
 const [i,a]=await Promise.allSettled([Promise.resolve().then(()=>readText(sources.archive)),Promise.resolve().then(()=>readJSON(sources.aviation))]);
 const archive=i.status==='fulfilled'?parseArchiveGauge(i.value,station):null,aviation=a.status==='fulfilled'&&Array.isArray(a.value)&&a.value.length<=1000?a.value:null;
 const sourceStatus={archive:i.status==='rejected'?agSourceFailure(i.reason):archive?{state:'read',rows:archive.length}:{state:'invalid-response'},aviation:a.status==='rejected'?agSourceFailure(a.reason):aviation?{state:'read',rows:aviation.length}:{state:'invalid-response'}};
 if(!archive||!aviation)return {state:'unavailable',sources,sourceStatus,archive,aviation};
 return {state:'available',sources,sourceStatus,archive,aviation};
}

// Check each independently retrieved component against the frozen match. A
// readable component is evidence about that distribution only, not a second
// instrument or an independent reproduction of its unavailable peer.
// Missing/invalid lists are not evidence of a changed observation.
export function inspectAlternateGaugeReceipt(alt,p,receipt){
 const archive=receipt?.archive,aviation=receipt?.aviation;
 const storedAviation=aviation?{icaoId:aviation.station,obsTime:aviation.at/1000,reportTime:Number.isFinite(aviation.reportAt)&&Math.abs(aviation.reportAt)<=8640000000000000?new Date(aviation.reportAt).toISOString():null,metarType:'METAR',lat:aviation.lat,lon:aviation.lon,elev:aviation.elevationM,rawOb:aviation.raw}:null;
 const agrees=m=>!!m&&m.at===p.actual_at&&Math.abs(m.amount-p.actual)<1e-8&&m.archive.raw===archive?.raw&&m.aviation.raw===aviation?.raw;
 const result={archive:{state:'source-unavailable'},aviation:{state:'source-unavailable'}};
 if(!archive||!storedAviation)return result;
 if(Array.isArray(alt.archive)){
  const peers=alt.archive.filter(x=>x.station===p.station&&x.at===p.actual_at);
  const m=matchAlternateStormGauge(alt.archive,[storedAviation],p);
  result.archive={state:agrees(m)?'component-agrees':peers.length?'component-differs':'observation-not-returned',records:peers.length};
 }
 if(Array.isArray(alt.aviation)){
  const peers=alt.aviation.filter(x=>x.icaoId===p.station&&x.obsTime*1000===p.actual_at);
  const m=matchAlternateStormGauge([archive],alt.aviation,p);
  result.aviation={state:agrees(m)?'component-agrees':peers.length?'component-differs':'observation-not-returned',records:peers.length};
 }
 return result;
}
