import {createPavementAuditSession} from './pavement-audit-session.mjs';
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
// Independent delimited reader: sticky tokenization of the entire body,
// including quoted commas/newlines, instead of the product state machine.
function csvMatrix(body){
 const input=String(body).replace(/^\uFEFF/,''),rows=[];let row=[],pos=0;
 const token=/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\n|$)/y;
 while(pos<input.length){
  token.lastIndex=pos;const m=token.exec(input);if(!m||token.lastIndex===pos)throw Error('Invalid CSV token');
  row.push(m[1]===undefined?m[2]:m[1].replaceAll('""','"'));pos=token.lastIndex;
  if(m[3]!==','){rows.push(row);row=[]}
  else if(pos===input.length){row.push('');rows.push(row);row=[]}
  if(rows.length>1001||row.length>1000)throw Error('Oversized inventory');
 }
 return rows;
}
export function directRows(body,format){
 const normalized=(x,probes)=>({name:x.locationName,route:x.route,lat:Number(x.latitude),lon:Number(x.longitude),inService:String(x.inService)==='true'?true:String(x.inService)==='false'?false:null,at:time(x.recordDate,x.recordTime,x.recordEpoch),probes});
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
 const matrix=format==='txt'?String(body).replace(/^\uFEFF/,'').replace(/(?:\r?\n)+$/,'').split(/\r?\n/).map(row=>row.split(/[\u00ff\ufffd]/)):csvMatrix(body);
 const [header,...rows]=matrix,keys=header?.map(k=>k.trim());
 if(!keys||keys.length>1000||new Set(keys).size!==keys.length||!['locationName','route','latitude','longitude','recordDate','recordTime','inService','essSurfaceStatus.1','essPavementSensorError.1'].every(k=>keys.includes(k))||!rows.length||rows.length>1000||rows.some(r=>r.length!==keys.length))throw Error('Invalid or incomplete delimited listing');
 return rows.map(row=>{
  const x=Object.fromEntries(keys.map((k,i)=>[k,row[i].trim()]));
  return normalized(x,Array.from({length:8},(_,i)=>Object.fromEntries(['essSurfaceStatus','essSurfaceTemperature','essPavementSensorError'].map(k=>[k,x[k+'.'+(i+1)]]))));
 });
}
function reading(row){
 const usable=list(row.probes).filter(p=>p&&String(p.essPavementSensorError)==='2'&&/^(?:[3-9]|1[0-4])$/.test(String(p.essSurfaceStatus)));
 return {conditions:uniq(usable.map(p=>statuses[Number(p.essSurfaceStatus)-3])),surfaceF:uniq(usable.map(p=>p.essSurfaceTemperature).filter(v=>/^-?\d+$/.test(String(v))&&Number(v)>=-600&&Number(v)<=800).map(v=>Math.round((Number(v)*.18+32)*10)/10))};
}
// Diagnose independently observed latest direct evidence even when the
// app has no timestamp or still retains an older unavailable observation.
function sourceDiagnosis(listed,availableFeeds,now){
 const latestAt=Math.max(-Infinity,...listed.filter(r=>Number.isFinite(r.at)).map(r=>r.at));
 const latest=listed.filter(r=>r.at===latestAt),formats=uniq(latest.map(r=>r.format));
 const base={latestSourceAt:Number.isFinite(latestAt)?new Date(latestAt).toISOString():null,latestSourceFormats:formats};
 const state=sourceState=>({...base,sourceState});
 if(!listed.length)return state(availableFeeds.length?'station-not-listed':'source-unavailable');
 if(!Number.isFinite(latestAt))return state('source-clock-unverified');
 if(latestAt>now+60000)return state('future-source-clock');
 if(!recent(latestAt,now))return state('expired-source-clock');
 const uncertainService=listed.some(r=>r.inService!==true&&!Number.isFinite(r.at));
 if(uncertainService||latest.some(r=>r.inService!==true)){
  if(!uncertainService&&latest.every(r=>r.inService===false))return state('out-of-service');
  if(!uncertainService&&latest.every(r=>r.inService===null))return state('service-unverified');
  return state('service-disagreement-or-undated');
 }
 const facts=latest.map(r=>({...reading(r),codes:list(r.probes).map(p=>String(p?.essPavementSensorError??'')).filter(v=>/^\d{1,2}$/.test(v))}));
 const errorCodes=uniq(facts.flatMap(r=>r.codes));
 const reportStates=facts.map(r=>!r.codes.length?'sensor-health-unverified':!r.codes.includes('2')?'sensor-error':!r.conditions.length?'no-surface-status':'usable');
 const health={...base,sourceSensorErrorCodes:errorCodes};
 if(reportStates.every(x=>x==='usable')){
  const first=facts[0];
  return {...health,sourceState:facts.every(r=>same(first.conditions,r.conditions)&&same(first.surfaceF,r.surfaceF))?'current-direct-candidate':'probe-disagreement'};
 }
 return {...health,sourceState:new Set(reportStates).size===1?reportStates[0]:'probe-disagreement'};
}
export function comparePavement(app,feeds,now=Date.now()){
 const appFresh=Number.isFinite(Date.parse(app?.retrievedAt))&&Date.parse(app.retrievedAt)<=now+60000&&now-Date.parse(app.retrievedAt)<=5*60000;
 const availableFeeds=feeds.filter(f=>!f.failed&&Array.isArray(f.rows));
 const rows=roster.map(station=>{
  const candidates=list(app?.points).filter(p=>p?.stationId===station[0]||matching(p,station));
  const listed=availableFeeds.flatMap(f=>list(f.rows).filter(r=>matching(r,station)).map(r=>({...r,format:f.format})));
  const direct=listed.filter(r=>r.inService).map(r=>({...r,...reading(r)}));
  const base={station:station[0],name:station[1],...sourceDiagnosis(listed,availableFeeds,now),listedFormats:uniq(listed.map(r=>r.format)),outOfServiceFormats:uniq(listed.filter(r=>r.inService===false).map(r=>r.format)),unknownServiceFormats:uniq(listed.filter(r=>r.inService===null).map(r=>r.format)),directFormats:uniq(direct.map(r=>r.format)),latestDirectAt:direct.some(r=>Number.isFinite(r.at))?new Date(Math.max(...direct.map(r=>r.at??-Infinity))).toISOString():null};
  if(candidates.length!==1)return {...base,state:candidates.length?'duplicate-app-station':'missing-app-station'};
  const p=candidates[0],at=Date.parse(p.observedAt),current=p.stale===false&&p.unavailable===false;
  const exact=direct.filter(r=>r.at===at),newest=direct.filter(r=>Number.isFinite(r.at)).sort((a,b)=>b.at-a.at)[0];
  const evidence={...base,appAt:p.observedAt??null,appCurrent:current,appReason:p.reason??null,appPriorAt:p.previous?.observedAt??null,appHardwareAt:p.hardwareState?.observedAt??null,appSourceRollback:p.sourceRollback??null};
  if(!appFresh||!matching(p,station))return {...evidence,state:'invalid-app-observation'};
  const retained=Math.max(0,...[p.previous?.observedAt,p.hardwareState?.observedAt].map(Date.parse).filter(Number.isFinite));
  if(p.reason==='superseded observation'&&(!Number.isFinite(at)||retained<=at||Date.parse(p.sourceRollback?.returnedAt)!==at||Date.parse(p.sourceRollback?.retainedAt)!==retained))return {...evidence,state:'rollback-evidence-inconsistent'};
  if(current&&retained>at)return {...evidence,state:'superseded-current-claim'};
  if(current){
   if(!recent(at,now)||!list(p.conditions).length||p.hardwareState?.status==='fault')return {...evidence,state:'unsafe-current-claim'};
   if(newest&&newest.at>at&&recent(newest.at,now))return {...evidence,state:'newer-source-observation'};
   if(!exact.length)return {...evidence,state:'current-source-time-unmatched'};
   if(listed.some(r=>r.inService!==true&&(!Number.isFinite(r.at)||r.at>=at)))return {...evidence,state:'current-source-service-disagreement'};
   if(exact.some(r=>!same(r.conditions,list(p.conditions))||!same(r.surfaceF,list(p.surfaceF))))return {...evidence,state:'current-source-disagreement'};
   return {...evidence,state:'current-verified'};
  }
  if(list(p.conditions).length||list(p.surfaceF).length)return {...evidence,state:'unsafe-unavailable-values'};
  if(p.unavailable!==true&&p.stale!==true)return {...evidence,state:'unavailability-not-disclosed'};
  // A current, coherent direct candidate newer than (or missing from) the
  // app is a reconciliation gap, not merely an honest unavailable display.
  const latest=Date.parse(base.latestSourceAt),known=Date.parse(p.hardwareState?.observedAt);
  if(base.sourceState==='current-direct-candidate'&&(!Number.isFinite(at)||latest>=at)&&(!Number.isFinite(known)||latest>=known))return {...evidence,state:'unavailable-needs-reconciliation'};
  // A missing station in a successful official listing is not equivalent
  // to a failed whole source or an explicitly out-of-service instrument.
  // All three are honest unavailable displays, never current coverage.
  return {...evidence,state:direct.length?'unavailable-disclosed':listed.length?listed.every(r=>r.inService===false)?'source-out-of-service-disclosed':'source-service-unverified-disclosed':availableFeeds.length?'source-missing-disclosed':'source-unavailable-disclosed'};
 });
 const verified=rows.filter(r=>r.state==='current-verified').length;
 const sourceMissingDisclosed=rows.filter(r=>r.state==='source-missing-disclosed').length,sourceOutOfServiceDisclosed=rows.filter(r=>r.state==='source-out-of-service-disclosed').length,sourceUnavailableDisclosed=rows.filter(r=>r.state==='source-unavailable-disclosed').length,sourceServiceUnverifiedDisclosed=rows.filter(r=>r.state==='source-service-unverified-disclosed').length;
 const disclosed=rows.filter(r=>r.state.endsWith('-disclosed')&&r.state!=='unavailability-not-disclosed').length;
 const extras=list(app?.points).filter(p=>!roster.some(s=>matching(p,s))).map(p=>({name:p.name,route:p.route,current:p.stale===false&&p.unavailable===false}));
 return {status:verified===roster.length&&appFresh&&extras.length===0?'pavement-coverage-verified':'pavement-coverage-incomplete',
  scope:'Twelve known California Caltrans D3 surface stations; exact-clock direct probe agreement, latest source diagnosis and freshness, not continuous route safety or alternate-temperature verification.',
  checkedAt:new Date(now).toISOString(),appRetrievedAt:app?.retrievedAt??null,appFresh,currentVerified:verified,unavailableDisclosed:disclosed,sourceMissingDisclosed,sourceOutOfServiceDisclosed,sourceUnavailableDisclosed,sourceServiceUnverifiedDisclosed,total:roster.length,extras,
  appDirectSources:list(app?.districts).flatMap(d=>list(d.sources).map(s=>({district:d.district,url:s.url,state:s.state,available:s.available,checkedAt:s.checkedAt,requestedAt:s.requestedAt,recentObservations:s.recentObservations,httpStatus:s.httpStatus,transportFailure:s.transportFailure}))),
  alternateSources:Object.fromEntries(['backup','currentMirror','madis'].map(k=>[k,{available:app?.[k]?.unavailable===false,rows:list(app?.[k]?.rows).length}])),rows};
}
export async function checkLivePavementAgreement({fetcher=fetch,origin=HOST,now,clock=now===undefined?Date.now:()=>now,pavementSession=createPavementAuditSession(clock)}={}){
 const guarded=pavementSession.wrap(fetcher);
 const read=async(url,format)=>{const r=await guarded(url,{signal:AbortSignal.timeout(20000),cache:'no-store',headers:{'Cache-Control':'no-cache',Accept:format==='json'?'application/json':format==='xml'?'application/xml, text/xml, */*':'text/plain, text/csv, */*'}});if(!r.ok)throw Error('HTTP '+r.status);return format==='json'?r.json():r.text()};
 const source=async(url,format)=>{
  let body;
  try{body=await read(url,format)}catch(e){
   if(e?.auditPause)return {url,format,rows:[],failed:true,checkedAt:new Date(clock()).toISOString(),...e.auditPause};
   const status=String(e?.message||'').match(/^HTTP ([45]\d{2})$/);
   return {url,format,rows:[],failed:true,checkedAt:new Date(clock()).toISOString(),state:e?.name==='SyntaxError'?'report-invalid':'source-unavailable',...(e?.name==='SyntaxError'?{}:{transportFailure:status?'http-status':e?.name==='TimeoutError'?'timeout':e?.name==='AbortError'?'aborted':'network-error',...(status?{httpStatus:Number(status[1])}:{})})};
  }
  try{return {url,format,rows:directRows(body,format),checkedAt:new Date(clock()).toISOString(),state:'listing-read'}}catch{return {url,format,rows:[],failed:true,checkedAt:new Date(clock()).toISOString(),state:'report-invalid'}}
 };
 const app=await read(origin+'/api/pavement','json');
 pavementSession.observeApp(app);
 const feeds=[];
 for(const format of ['json','csv','xml','txt'])feeds.push(await source(ROOT+format,format));
 // Independently retrieve the exact official minute-bucket URL if the
 // application selected that source; never fetch arbitrary app-provided URLs.
 const auditAt=now??clock(),buckets=new Set(Array.from({length:7},(_,i)=>new Date(auditAt+(1-i)*60000).toISOString().slice(0,16).replace(/[-T:]/g,'')));
 const urls=[...new Set(list(app?.points).map(p=>p.source).filter(u=>typeof u==='string'&&u.startsWith(ROOT+'json?t=')&&buckets.has(u.slice((ROOT+'json?t=').length))))];
 const denied=feeds.find(f=>[401,403,429,451].includes(f.httpStatus));
 // A known denial covers the official publisher, not merely the first URL.
 // Never chase an app-selected minute representation after access is denied.
 if(!pavementSession.restriction('direct'))for(const url of urls.slice(0,2)){if(pavementSession.restriction('direct'))break;feeds.push(await source(url,'json'))}
 return {...(denied?{directAccessBlocked:{host:'cwwp2.dot.ca.gov',httpStatus:denied.httpStatus,checkedAt:denied.checkedAt}}:{}),directAuditPause:pavementSession.restriction('direct'),...comparePavement(app,feeds,now??clock()),sources:feeds.map(f=>({format:f.format,url:f.url,available:!f.failed,sourceRows:f.rows.length,checkedAt:f.checkedAt,state:f.state,...(f.transportFailure?{transportFailure:f.transportFailure}:{}),...(f.httpStatus?{httpStatus:f.httpStatus}:{}),...(f.requested===false?{requested:false}:{}),...(f.blockedHttpStatus?{blockedHttpStatus:f.blockedHttpStatus,denialCheckedAt:f.denialCheckedAt,retryAt:f.retryAt}:{})}))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const result=await checkLivePavementAgreement();console.log(JSON.stringify(result));if(result.status!=='pavement-coverage-verified')process.exitCode=1}
 catch(e){console.error('Independent pavement audit unavailable: '+e.message);process.exitCode=1}
}
