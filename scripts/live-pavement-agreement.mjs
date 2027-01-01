// Independent known-station surface-observation audit. Never promotes
// mirrored air or road-weather temperatures to a direct pavement reading.
import {pathToFileURL} from 'node:url';
const HOST='https://ridgepop.com';
const ROOT='https://cwwp2.dot.ca.gov/data/d3/rwis/rwisStatusD03.';
export const PAVEMENT_AUDIT_ROSTER=[
 ['CD025','Blue Canyon','I-80',39.2834,-120.7031],['CD026','Cisco Grove','I-80',39.3092,-120.5444],
 ['CD027','Donner Summit','I-80',39.3391,-120.3478],['CD028','Donner Lake','I-80',39.3319,-120.2877],
 ['CD029','Echo Summit','US-50',38.8132,-120.0299],['CD030','Brockway Summit','SR-267',39.2608,-120.0719],
 ['CD031','Truckee Bypass','SR-267',39.3343,-120.1633],['CD033','Truckee Scales','I-80',39.3622,-120.1301],
 ['CD034','Floriston','I-80',39.3956,-120.0239],['CD040','Rampart','SR-89',39.1653,-120.1776],
 ['CD041','Dollar Point','SR-28',39.1936,-120.1039],['CD043','Riverton Barn','US-50',38.7738,-120.4710]
];
const roster=PAVEMENT_AUDIT_ROSTER;
const statuses=['Dry','Trace moisture','Wet','Chemically wet','Ice warning','Ice watch','Snow warning','Snow watch','Absorption','Dew','Frost','Absorption at dewpoint'];
const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const uniq=a=>[...new Set(a)].sort();
const same=(a,b)=>JSON.stringify(uniq(a))===JSON.stringify(uniq(b));
const list=x=>Array.isArray(x)?x:[];
const time=(date,clock,epoch)=>{
 const s=date+' '+clock,parsed=Date.parse(date+'T'+clock+'Z');
 if(!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s)||!Number.isFinite(parsed))return null;
 const candidates=[7,8].map(h=>parsed+h*3600000).filter(t=>fmt.format(t)===s);
 const epochMs=/^\d{10}$/.test(String(epoch))?Number(epoch)*1000:null;
 return candidates.includes(epochMs)?epochMs:candidates.length===1?candidates[0]:null;
};
const recent=(t,now)=>Number.isFinite(t)&&t<=now+60000&&now-t<=30*60000;
const matching=(r,station)=>r.route===station[2]&&String(r.name).toLowerCase().includes(station[1].toLowerCase())&&Number.isFinite(r.lat)&&Number.isFinite(r.lon)&&Math.abs(r.lat-station[3])<.006&&Math.abs(r.lon-station[4])<.006;
function csvRow(line){
 const tokens=line.match(/(?:^|,)(?:"(?:[^"]|"")*"|[^,]*)/g)||[];
 return tokens.map((s,i)=>{s=i?s.slice(1):s;return s.startsWith('"')?s.slice(1,-1).replaceAll('""','"'):s});
}
export function directRows(body,format){
 const normalized=(x,probes)=>({name:x.locationName,route:x.route,lat:Number(x.latitude),lon:Number(x.longitude),inService:String(x.inService)==='true',at:time(x.recordDate,x.recordTime,x.recordEpoch),probes});
 if(format==='json'){
  if(!Array.isArray(body?.data)||!body.data.length)throw Error('Invalid JSON listing');
  return body.data.map(({rwis:r})=>normalized({...r.location,...r.recordTimestamp,inService:r.inService},list(r.rwisData?.pavementSensorData?.essPavementSensorTable).map(p=>p.essPavementSensorEntry)));
 }
 if(format==='xml'){
  if(!/^\s*(?:<\?xml[^>]*>\s*)?<data>/.test(body)||!/<\/data>\s*$/.test(body))throw Error('Invalid XML listing');
  const fields=(s,keys)=>Object.fromEntries(keys.map(k=>[k,s.match(new RegExp('<'+k+'>([^<]*)</'+k+'>'))?.[1]]));
  const rows=[...body.matchAll(/<rwis>([\s\S]*?)<\/rwis>/g)].map(([,r])=>normalized(fields(r,['locationName','route','latitude','longitude','recordDate','recordTime','recordEpoch','inService']),[...r.matchAll(/<essPavementSensorEntry>([\s\S]*?)<\/essPavementSensorEntry>/g)].map(([,p])=>fields(p,['essSurfaceStatus','essSurfaceTemperature','essPavementSensorError']))));
  if(!rows.length)throw Error('Empty XML listing');return rows;
 }
 const lines=String(body).trim().split(/\r?\n/),split=format==='txt'?s=>s.split(/[\u00ff\ufffd]/):csvRow;
 const header=split(lines.shift());
 if(!['locationName','route','latitude','longitude','recordDate','recordTime','inService','essSurfaceStatus.1','essPavementSensorError.1'].every(k=>header.includes(k)))throw Error('Invalid delimited listing');
 return lines.map(split).filter(r=>r.length===header.length).map(row=>{
  const x=Object.fromEntries(header.map((k,i)=>[k,row[i]]));
  return normalized(x,Array.from({length:8},(_,i)=>Object.fromEntries(['essSurfaceStatus','essSurfaceTemperature','essPavementSensorError'].map(k=>[k,x[k+'.'+(i+1)]]))));
 });
}
function reading(row){
 const usable=list(row.probes).filter(p=>p&&String(p.essPavementSensorError)==='2'&&/^(?:[3-9]|1[0-4])$/.test(String(p.essSurfaceStatus)));
 return {conditions:uniq(usable.map(p=>statuses[Number(p.essSurfaceStatus)-3])),surfaceF:uniq(usable.map(p=>p.essSurfaceTemperature).filter(v=>/^-?\d+$/.test(String(v))&&Number(v)>=-600&&Number(v)<=800).map(v=>Math.round((Number(v)*.18+32)*10)/10))};
}
export function comparePavement(app,feeds,now=Date.now()){
 const appFresh=Number.isFinite(Date.parse(app?.retrievedAt))&&Date.parse(app.retrievedAt)<=now+60000&&now-Date.parse(app.retrievedAt)<=5*60000;
 const rows=roster.map(station=>{
  const candidates=list(app?.points).filter(p=>p?.stationId===station[0]||matching(p,station));
  const direct=feeds.flatMap(f=>list(f.rows).filter(r=>r.inService&&matching(r,station)).map(r=>({...r,...reading(r),format:f.format})));
  const base={station:station[0],name:station[1],directFormats:uniq(direct.map(r=>r.format)),latestDirectAt:direct.some(r=>Number.isFinite(r.at))?new Date(Math.max(...direct.map(r=>r.at??-Infinity))).toISOString():null};
  if(candidates.length!==1)return {...base,state:candidates.length?'duplicate-app-station':'missing-app-station'};
  const p=candidates[0],at=Date.parse(p.observedAt),current=p.stale===false&&p.unavailable===false;
  const exact=direct.filter(r=>r.at===at),newest=direct.filter(r=>Number.isFinite(r.at)).sort((a,b)=>b.at-a.at)[0];
  const evidence={...base,appAt:p.observedAt??null,appCurrent:current,appReason:p.reason??null};
  if(!appFresh||!matching(p,station))return {...evidence,state:'invalid-app-observation'};
  if(current){
   if(!recent(at,now)||!list(p.conditions).length||p.hardwareState?.status==='fault')return {...evidence,state:'unsafe-current-claim'};
   if(newest&&newest.at>at&&recent(newest.at,now))return {...evidence,state:'newer-source-observation'};
   if(!exact.length)return {...evidence,state:'current-source-time-unmatched'};
   if(exact.some(r=>!same(r.conditions,list(p.conditions))||!same(r.surfaceF,list(p.surfaceF))))return {...evidence,state:'current-source-disagreement'};
   return {...evidence,state:'current-verified'};
  }
  if(list(p.conditions).length||list(p.surfaceF).length)return {...evidence,state:'unsafe-unavailable-values'};
  if(newest&&recent(newest.at,now)&&newest.conditions.length&&exact.some(r=>r.conditions.length))return {...evidence,state:'unavailable-needs-reconciliation'};
  return {...evidence,state:direct.length?'unavailable-disclosed':'source-missing'};
 });
 const verified=rows.filter(r=>r.state==='current-verified').length;
 const disclosed=rows.filter(r=>r.state==='unavailable-disclosed').length;
 const extras=list(app?.points).filter(p=>!roster.some(s=>matching(p,s))).map(p=>({name:p.name,route:p.route,current:p.stale===false&&p.unavailable===false}));
 return {status:verified===roster.length&&appFresh&&extras.length===0?'pavement-coverage-verified':'pavement-coverage-incomplete',
  scope:'Twelve known California Caltrans D3 surface stations; exact-clock direct probe agreement and freshness, not continuous route safety or alternate-temperature verification.',
  checkedAt:new Date(now).toISOString(),appRetrievedAt:app?.retrievedAt??null,appFresh,currentVerified:verified,unavailableDisclosed:disclosed,total:roster.length,extras,
  alternateSources:Object.fromEntries(['backup','currentMirror','madis'].map(k=>[k,{available:app?.[k]?.unavailable===false,rows:list(app?.[k]?.rows).length}])),rows};
}
export async function checkLivePavementAgreement({fetcher=fetch,origin=HOST,now}={}){
 const read=async(url,format)=>{const r=await fetcher(url,{signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('HTTP '+r.status);return format==='json'?r.json():r.text()};
 const source=async(url,format)=>{try{return {url,format,rows:directRows(await read(url,format),format),checkedAt:new Date().toISOString()}}catch{return {url,format,rows:[],failed:true,checkedAt:new Date().toISOString()}}};
 const [app,...feeds]=await Promise.all([read(origin+'/api/pavement','json'),...['json','csv','xml','txt'].map(format=>source(ROOT+format,format))]);
 // Independently retrieve the exact official minute-bucket URL if the
 // application selected that source; never fetch arbitrary app-provided URLs.
 const clock=now??Date.now(),buckets=new Set(Array.from({length:7},(_,i)=>new Date(clock+(1-i)*60000).toISOString().slice(0,16).replace(/[-T:]/g,'')));
 const urls=[...new Set(list(app?.points).map(p=>p.source).filter(u=>typeof u==='string'&&u.startsWith(ROOT+'json?t=')&&buckets.has(u.slice((ROOT+'json?t=').length))))];
 feeds.push(...await Promise.all(urls.slice(0,2).map(url=>source(url,'json'))));
 return {...comparePavement(app,feeds,now??Date.now()),sources:feeds.map(f=>({format:f.format,url:f.url,available:!f.failed,sourceRows:f.rows.length,checkedAt:f.checkedAt}))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const result=await checkLivePavementAgreement();console.log(JSON.stringify(result));if(result.status!=='pavement-coverage-verified')process.exitCode=1}
 catch(e){console.error('Independent pavement audit unavailable: '+e.message);process.exitCode=1}
}
