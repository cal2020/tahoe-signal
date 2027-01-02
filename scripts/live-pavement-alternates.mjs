import {createPavementAuditSession} from './pavement-audit-session.mjs';
import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
// Independent public fallback-source verification. A quality-checked
// temperature or matched historical distributor row is NOT a verified
// surface-condition observation, independent instrument, or road clearance.
import {pathToFileURL} from 'node:url';
import {PAVEMENT_AUDIT_ROSTER as roster} from './live-pavement-agreement.mjs';
const ORIGIN=PUBLIC_ORIGIN;
const currentURL='https://mesonet.agron.iastate.edu/api/1/currents.json?network=CA_RWIS';
const ids=new Map(roster.map(r=>[r[0],r]));
const fields=['tmpf','tfs0','tfs0_text','tfs1','tfs1_text','tfs2','tfs2_text','tfs3','tfs3_text'];
const header='station,obtime,'+fields.join(',');
const array=x=>Array.isArray(x)?x:[];
const parseClock=t=>{const ms=Date.parse(t);return Number.isFinite(ms)&&new Date(ms).toISOString()===t?ms:null};
const recent=(ms,now,minutes)=>Number.isFinite(ms)&&ms<=now&&now-ms<=minutes*60000;
const coordinate=(r,lat,lon)=>Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat-r[3])<=.006&&Math.abs(lon-r[4])<=.006;
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const decimal=x=>typeof x==='number'&&Number.isFinite(x)?x:typeof x==='string'&&/^-?\d+(?:\.\d+)?$/.test(x)?Number(x):null;
const rounded=x=>Math.round(x*10)/10;
function iemSurface(f,condition){
 const n=decimal(f);
 return n!==null&&n>=-76&&n<=176&&Math.abs(n-32)>=.001&&typeof condition==='string'&&/^(Dry|Wet|Moist|Snow\/Ice Watch|Ice Watch|Ice Warning|Snow\/Ice Warning|Frost|Chemical Wet)$/i.test(condition)?{surfaceF:rounded(n),condition}:null;
}
function remember(m,row){
 const old=m.get(row.id);
 if(old?.ms>row.ms)return;
 // Keep conflicting same-clock records disputed even if a later duplicate
 // repeats one side of the dispute.
 if(old?.ms===row.ms&&(old.conflict||!equal(old.values,row.values)))row={...row,conflict:true,values:[]};
 m.set(row.id,row);
}
export function independentArchive(text,now){
 const lines=String(text).trim().split(/\r?\n/);
 if(lines.shift()!==header)throw Error('Unexpected archive columns');
 const m=new Map();
 for(const line of lines){
  const v=line.split(','),id=v[0],t=v[1];
  if(v.length!==11||!ids.has(id)||!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(t))continue;
  const ms=parseClock(t.replace(' ','T')+'.000Z');
  if(!recent(ms,now,180))continue;
  remember(m,{id,ms,values:[3,5,7,9].map(i=>iemSurface(v[i],v[i+1])).filter(Boolean)});
 }
 return m;
}
export function independentCurrent(body,now){
 if(!Array.isArray(body?.data))throw Error('Missing current observations');
 const m=new Map();
 for(const x of body.data){
  const station=ids.get(x?.station);
  if(!station||x.network!=='CA_RWIS'||x.state!=='CA'||!coordinate(station,x.lat,x.lon)||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(x.utc_valid||''))continue;
  const ms=parseClock(x.utc_valid.replace(/Z$/,'.000Z'));
  if(!recent(ms,now,180))continue;
  remember(m,{id:x.station,ms,values:[0,1,2,3].map(i=>iemSurface(x['tsf'+i],x['scond'+i])).filter(Boolean)});
 }
 return m;
}
export function independentMadis(text,now){
 const blocks=[...String(text).matchAll(/<PRE>([\s\S]*?)<\/PRE>/gi)];
 if(blocks.length!==1||blocks[0][1].length>400000)throw Error('Unexpected NOAA response');
 const lines=blocks[0][1].trim().split(/\r?\n/);
 if(lines.shift().split(',').map(x=>x.trim()).join(',')!=='STAID,OBDATE,OBTIME,PVDR,SUBPVDR,LAT,D,LON,D,RDT1,D,RDT2,D,RDT3,D,RDT4,D,')throw Error('Unexpected NOAA columns');
 const m=new Map();
 for(const line of lines){
  const v=line.split(',').map(x=>x.trim()),station=ids.get(v[0]);
  if(v.length!==18||!station||v[3]!=='CADOT'||v[17]!==''||!coordinate(station,decimal(v[5]),decimal(v[7])))continue;
  const date=v[1].match(/^(\d\d)\/(\d\d)\/(\d{4})$/),clock=v[2];
  if(!date||!/^\d\d:\d\d$/.test(clock))continue;
  const ms=parseClock(date[3]+'-'+date[1]+'-'+date[2]+'T'+clock+':00.000Z');
  if(!recent(ms,now,60))continue;
  const values=[];
  for(let i=9;i<17;i+=2){
   const k=decimal(v[i]),f=k===null?null:(k-273.15)*1.8+32;
   if(v[i+1]==='V'&&f!==null&&f>=-76&&f<=176)values.push({sensor:(i-9)/2+1,surfaceF:rounded(f)});
  }
  remember(m,{id:v[0],ms,values});
 }
 return m;
}
function knownFault(p,now){
 return !!p&&(p.serviceState||['sensor error','source disagreement'].includes(p.reason)||p.hardwareState?.status==='fault'||p.hardwareContinuityUnknown||p.hardwareFault&&recent(Date.parse(p.observedAt),now,60));
}
export function compareAlternatePavement(app,sources,now=Date.now()){
 const sourceResults={},appAt=Date.parse(app?.retrievedAt);
 const primaryCurrent=array(app?.points).filter(p=>!p.stale&&!p.unavailable&&array(p.conditions).length).length;
 for(const [key,source] of Object.entries(sources)){
  const feed=app?.[key],sourceRows=source?.rows,rows=[],seen=new Set();
  if(!(sourceRows instanceof Map)||!feed||feed.unavailable!==false){
   sourceResults[key]={status:'unavailable',sourceAvailable:sourceRows instanceof Map,appAvailable:feed?.unavailable===false,...(source?.check?{sourceCheck:source.check}:{}),rows};continue;
  }
  for(const r of array(feed.rows)){
   const s=sourceRows.get(r.id),p=array(app.points).find(p=>p.stationId===r.id||p.key==='rwis:'+r.id);
   const ts=Date.parse(r.observedAt),values=array(key==='madis'?r.probes:r.samples);
   const fault=knownFault(p,now),newer=key==='currentMirror'&&p&&[p.observedAt,p.previous?.observedAt,p.hardwareState?.observedAt].some(at=>Date.parse(at)>=ts);
   const expired=key==='madis'&&!recent(ts,now,30);
   let state='matched-source';
   if(seen.has(r.id))state='duplicate-app-row';
   else if(!ids.has(r.id))state='unknown-station';
   else if(values.length&&(fault||newer||expired))state='unsafe-alternate-claim';
   else if(!s)state='source-row-missing';
   else if(s.ms!==ts)state='different-source-clock';
   else if(values.length&&!equal(values,s.values))state='different-surface-values';
   else if(!values.length&&s.values.length&&!fault&&!newer&&!expired)state='unexplained-withholding';
   else if(!values.length)state='withheld-confirmed';
   rows.push({id:r.id,at:r.observedAt,sourceAt:s?new Date(s.ms).toISOString():null,sourceValues: s?.values.length??0,displayedValues:values.length,reason:r.reason, state});
   seen.add(r.id);
  }
  for(const s of sourceRows.values())if(!seen.has(s.id))rows.push({id:s.id,sourceAt:new Date(s.ms).toISOString(),state:'missing-app-row'});
  const matched=rows.filter(r=>['matched-source','withheld-confirmed'].includes(r.state)).length;
  sourceResults[key]={status:rows.length&&matched===rows.length?'listing-agreement-verified':'listing-agreement-incomplete',...(source?.check?{sourceCheck:source.check}:{}),matched,total:rows.length,sourceRows:sourceRows.size,sourceCandidateStations:[...sourceRows.values()].filter(r=>r.values.length&&recent(r.ms,now,30)).length,withheld:rows.filter(r=>r.state==='withheld-confirmed').length,rows};
 }
 const verified=Object.values(sourceResults).filter(r=>r.status==='listing-agreement-verified').length;
 const primaryCoverageConsistent=Number.isFinite(appAt)&&appAt<=now&&now-appAt<=300000&&app?.coverage?.current===primaryCurrent;
 return {status:verified===3&&primaryCoverageConsistent?'alternate-listing-agreement-verified':'alternate-listing-agreement-incomplete',scope:'Distributor row, observation-clock, values, quarantine and coverage accounting only. All are the same Caltrans instruments; never increase verified surface coverage from these rows.',checkedAt:new Date(now).toISOString(),appAt:app?.retrievedAt??null,primaryCoverageConsistent,primaryCurrent,verified,total:3,sources:sourceResults};
}
function archiveURL(now,minutes=180){
 const u=new URL('https://mesonet.agron.iastate.edu/cgi-bin/request/rwis.py');
 const minute=Math.floor(now/60000)*60000,iso=t=>new Date(t).toISOString().slice(0,16)+'Z';
 Object.entries({network:'CA_RWIS',stations:[...ids.keys()].join(','),sts:iso(minute-minutes*60000),ets:iso(minute),tz:'UTC',src:'atmos',delim:'comma',what:'txt'}).forEach(([k,v])=>u.searchParams.set(k,v));
 for(const v of fields)u.searchParams.append('vars',v);
 return u.href;
}
function madisURL(){
 const u=new URL('https://madis-data.ncep.noaa.gov/madisPublic/cgi-bin/madisXmlPublicDir');
 Object.entries({rdr:'',time:'0',minbck:'-59',minfwd:'0',recwin:'3',timefilter:'0',dfltrsel:'1',latll:'38.6',lonll:'-120.8',latur:'39.6',lonur:'-119.7',stasel:'0',pvdrsel:'0',varsel:'1'}).forEach(([k,v])=>u.searchParams.set(k,v));
 for(const v of ['LAT','LON','RDT1','RDT2','RDT3','RDT4'])u.searchParams.append('nvars',v);
 Object.entries({qctype:'1',qcsel:'0',xml:'5',csvmiss:'0'}).forEach(([k,v])=>u.searchParams.set(k,v));
 return u.href;
}
export async function checkLivePavementAlternates({fetcher=fetch,origin=ORIGIN,clock=Date.now,pavementSession=createPavementAuditSession(clock)}={}){
 const guarded=pavementSession.wrap(fetcher);
 const compare=async()=>{
 const read=async(url,json)=>{const r=await guarded(url,{signal:AbortSignal.timeout(25000),cache:'no-store',headers:{'Cache-Control':'no-cache','User-Agent':'RidgepopAudit/1.0 (https://ridgepop.com)',Accept:json?'application/json':url.includes('/rwis.py')?'text/csv, application/octet-stream, */*':'text/html, text/plain, */*'}});if(!r.ok)throw Error('HTTP '+r.status);return json?r.json():r.text()};
 const app=await read(origin+'/api/pavement',true);
 pavementSession.observeApp(app);
 const now=clock(),appAt=Date.parse(app.retrievedAt);
 // Reconstruct only trusted URLs; never execute an arbitrary app-supplied URL.
 const end=Number.isFinite(appAt)&&appAt<=now&&now-appAt<=300000?appAt:now;
 // The worker may retry a narrower hour after a slow archive request.
 // Reconstruct only an exact allowed URL, preserving its source window.
 const archiveOne=archiveURL(end,60),archiveThree=archiveURL(end,180);
 const archive=app.backup?.source===archiveOne?archiveOne:archiveThree;
 const tasks=[['backup',archive,false,independentArchive],['currentMirror',currentURL,true,independentCurrent],['madis',madisURL(),false,independentMadis]];
 const readTask=async([key,url,json,parse])=>{
  let raw;
  try{raw=await read(url,json)}catch(e){
   if(e?.auditPause)return [key,{check:{source:url,checkedAt:new Date(clock()).toISOString(),...e.auditPause}}];
   if(e?.name==='SyntaxError')return [key,{check:{source:url,checkedAt:new Date(clock()).toISOString(),state:'report-invalid'}}];
   const status=String(e?.message||'').match(/^HTTP ([45]\d{2})$/);
   return [key,{check:{source:url,checkedAt:new Date(clock()).toISOString(),state:'source-unavailable',transportFailure:status?'http-status':e?.name==='TimeoutError'?'timeout':e?.name==='AbortError'?'aborted':'network-error',...(status?{httpStatus:Number(status[1])}:{})}}];
  }
  const checkedAt=new Date(clock()).toISOString();
  try{return [key,{rows:parse(raw,end),check:{source:url,checkedAt,state:'listing-read'}}]}catch{return [key,{check:{source:url,checkedAt,state:'report-invalid'}}]}
 };
 // IEM's archive and currents share one publisher. The guarded session
 // serializes HTTP response headers, but parsing the first response body
 // can still be in progress when a queued second request starts. Await the
 // complete body and parse before starting a fresh timeout for the mirror.
 // NOAA is an independent publisher and may proceed concurrently.
 const [iem,madis]=await Promise.all([(async()=>[await readTask(tasks[0]),await readTask(tasks[1])])(),readTask(tasks[2])]);
 const results=[...iem,madis],completed=clock();
 const r=compareAlternatePavement(app,Object.fromEntries(results),end);
 // `end` is the reconstructed archive window; coverage freshness uses the
 // actual comparison clocks, not a possibly future app clock.
 if(!Number.isFinite(appAt)||appAt>now||completed<now||completed-appAt>300000){r.primaryCoverageConsistent=false;r.status='alternate-listing-agreement-incomplete'}
 r.sourceWindows={archive:archive===archiveOne?'60 minutes':'180 minutes'};
 return r;
 };
 // Keep each attempt, never erase a failed one. A valid occasionally empty
 // listing remains incomplete; retry only transport or moving source clocks.
 const first=await compare();
 if(first.status==='alternate-listing-agreement-verified')return first;
 const checks=Object.values(first.sources);
 // Access denial and rate limits are real blockers; do not run a whole
 // second multi-source request sweep through such a response.
 const denied=checks.some(s=>[401,403,429,451].includes(s.sourceCheck?.httpStatus)||['provider-suppressed','provider-pause-unverified'].includes(s.sourceCheck?.state));
 const transient=s=>s.sourceCheck?.state==='source-unavailable'&&(!s.sourceCheck.httpStatus||[500,502,503,504,520].includes(s.sourceCheck.httpStatus));
 const retry=!denied&&checks.some(s=>s.status==='unavailable'&&(s.sourceAvailable||transient(s))||s.rows.some(r=>r.state==='different-source-clock'));
 if(!retry)return first;
 const second=await compare(),attempts=[first,{...second}];
 // A source may match in only one sweep. Expose dated scoped evidence for
 // each, without combining two different app receipts into a 3/3 pass.
 const independentlyVerifiedAcrossAttempts=Object.keys(second.sources).filter(k=>attempts.some(a=>a.primaryCoverageConsistent&&a.sources[k]?.status==='listing-agreement-verified'));
 return {...second,attempts,independentlyVerifiedAcrossAttempts,acrossAttemptsScope:'Sources observed to agree in at least one qualified app receipt; not a simultaneous listing or verified pavement coverage.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const r=await checkLivePavementAlternates();console.log(JSON.stringify(r));if(r.status!=='alternate-listing-agreement-verified')process.exitCode=1}catch(e){console.error('Alternate pavement check unavailable: '+e.message);process.exitCode=1}
}
