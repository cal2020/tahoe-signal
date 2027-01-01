// Independently verify the original regional warning against its immutable NWS
// alert ID. No shared Worker extraction code or forecast amounts are used.
import {pathToFileURL} from 'node:url';
import {forecastPoints} from '../worker/forecast-history.js';
const endpoints={base:'/api/storm-base',mid:'/api/storm-mid',upper:'/api/storm-brief'};
const sourcePattern=/^https:\/\/api\.weather\.gov\/alerts\/urn:oid:[\w.-]+$/;
const time=s=>typeof s==='string'?Date.parse(s):NaN;
const normalize=s=>typeof s==='string'?s.trim().split(/\s+/).join(' '):'';
const same=(a,b)=>Number.isFinite(time(a))&&time(a)===time(b);
export function compareOriginalWarning(event,raw){
 const o=event?.originalOutlook,p=raw?.properties;
 if(event?.originalConflict||!o||!sourcePattern.test(o.source)||o.source!==event.originalSource)return 'original-unavailable';
 if(!p)return 'source-unavailable';
 const uri=p.id?.startsWith('urn:oid:')?'https://api.weather.gov/alerts/'+p.id:p.id;
 if(uri!==o.source||p.status!=='Actual'||p.messageType!=='Alert'||p.event!==o.event||event.event!==o.event||!same(p.sent,o.sent)||!same(p.onset,o.start)||!same(p.ends,o.end)||!same(event.originalSent,o.sent)||!same(event.originalStart,o.start)||!same(event.originalEnd,o.end)||!(time(o.start)<time(o.end))||!(time(o.sent)<time(o.end))||o.preOnset!==(time(o.sent)<=time(o.start))||normalize(p.areaDesc)!==o.area||!o.area)return 'identity-or-window-mismatch';
 // Parse sections line-by-line; independent of the production multiline regex.
 const what=[];let inWhat=false;
 for(const line of String(p.description??'').split(/\r?\n/)){
  const m=line.trim().match(/^\*\s*([A-Z][A-Z ]*?)(?:\.{3}|:)\s*(.*)$/);
  if(m){inWhat=m[1].trim()==='WHAT';if(inWhat)what.push([m[2]]);}
  else if(inWhat)what.at(-1).push(line);
 }
 if(what.length!==1)return 'text-unverified';
 const full=normalize(what[0].join(' '));
 const chunks=full.split(/\bFor the ([^,]{1,70}),\s*/i);
 const labels=chunks.flatMap((value,i)=>i%2===1&&/ (?:Warning|Advisory|Watch)$/i.test(value)?[{value,at:i}]:[]);
 let expected=full,scope='full-what-section';
 if(labels.length){
  const matches=labels.filter(l=>l.value.toLowerCase()===p.event.toLowerCase());
  if(matches.length!==1)return 'text-unverified';
  const at=matches[0].at,next=labels.find(l=>l.at>at)?.at??chunks.length;
  expected=chunks.slice(at+1,next).map((v,i)=>i%2===1?'For the '+v+', ':v).join('').trim();scope='named-event-clause';
 }
 return expected&&expected===o.what&&scope===o.scope?'matched-original-regional-warning':'text-mismatch';
}
export async function checkOriginalWarnings({fetcher=fetch,origin='https://ridgepop.com',clock=Date.now}={}){
 async function read(url){
  try{const r=await fetcher(url,{signal:AbortSignal.timeout(25000),cache:'no-store',headers:{accept:'application/geo+json','user-agent':'RidgepopAudit/1.0 (https://ridgepop.com)'}});return {url,status:r.status,data:r.ok?await r.json():null,date:r.headers.get('date')};}
  catch{return {url,status:null,data:null};}
 }
 const bands=Object.keys(endpoints),reads=await Promise.all(bands.map(b=>read(origin+endpoints[b]))),points=bands.flatMap(forecastPoints);
 const records=points.map(p=>{const response=reads[bands.indexOf(p.band)],hits=response.data?.reports?.filter(x=>x.id===p.id)||[],t=time(response.data?.retrievedAt);return {point:p,event:response.data?.band===p.band&&hits.length===1&&Number.isFinite(t)&&t<=clock()+60000&&clock()-t<900000?hits[0].event:null};});
 const urls=[...new Set(records.map(r=>r.event?.originalOutlook?.source).filter(s=>sourcePattern.test(s??'')))];
 const sources=new Map(await Promise.all(urls.map(async url=>[url,await read(url)])));
 const targets=records.map(({point,event})=>{const source=event?.originalOutlook?.source,raw=sources.get(source);return {id:point.id,band:point.band,source:source||null,state:compareOriginalWarning(event,raw?.data),original:event?.originalOutlook||null,httpStatus:raw?.status??null};});
 const matched=targets.filter(t=>t.state==='matched-original-regional-warning').length;
 return {status:matched===points.length?'original-regional-warning-agreement-verified':'original-regional-warning-agreement-incomplete',scope:'Exact regional warning text, area and issue/window only; does not establish point-grid amounts, point inclusion independently, snowfall observations or forecast skill.',checkedAt:new Date(clock()).toISOString(),matched,total:points.length,independentAlertRequests:urls.length,targets,sources:[...sources.values()].map(({data,...receipt})=>({...receipt,id:data?.properties?.id??null}))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await checkOriginalWarnings({origin:process.argv[2]||undefined});console.log(JSON.stringify(result));if(result.matched!==result.total)process.exitCode=1;
}
