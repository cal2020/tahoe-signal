// Independently verify original regional warnings against immutable NWS CAP IDs
// NOAA product UUIDs or the exact recorded rolling WSW page. No Worker parser is shared.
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
 return compareSections(p.description,o,p.event,false);
}
function sections(description){
 const result={};let current=null;
 for(const line of String(description??'').split(/\r?\n/)){
  const m=line.trim().match(/^\*\s*([A-Z][A-Z ]*?)(?:\.{3}|:)\s*(.*)$/);
  if(m){current=m[1].trim();(result[current]??=[]).push([m[2]]);}
  else if(current)result[current].at(-1).push(line);
 }
 return result;
}
function compareSections(description,o,event,mixed,requireWhere=false){
 const fields=sections(description),what=fields.WHAT;
 if(what?.length!==1||requireWhere&&(fields.WHERE?.length!==1||normalize(fields.WHERE[0].join(' '))!==o.area))return 'text-unverified';
 const full=normalize(what[0].join(' '));
 const chunks=full.split(/\bFor the ([^,]{1,70}),\s*/i);
 const labels=chunks.flatMap((value,i)=>i%2===1&&/ (?:Warning|Advisory|Watch)$/i.test(value)?[{value,at:i}]:[]);
 let expected=full,scope='full-what-section';
 if(labels.length){
  const matches=labels.filter(l=>l.value.toLowerCase()===event.toLowerCase());
  if(matches.length!==1)return 'text-unverified';
  const at=matches[0].at,next=labels.find(l=>l.at>at)?.at??chunks.length;
  expected=chunks.slice(at+1,next).map((v,i)=>i%2===1?'For the '+v+', ':v).join('').trim();scope='named-event-clause';
 }else if(mixed)return 'text-unverified';
 return expected&&expected===o.what&&scope===o.scope?'matched-original-regional-warning':'text-mismatch';
}
const archiveURL=(o)=>'https://forecast.weather.gov/product.php?site='+o.office+'&issuedby='+o.office+'&product=WSW&format=CI&version='+o.version+'&glossary=0';
const validProduct=o=>!!(o&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(o.productId||'')&&o.source==='https://api.weather.gov/products/'+o.productId);
const validArchive=o=>!!(o&&['REV','STO'].includes(o.office)&&(o.sourceKind==='WSW-product'&&validProduct(o)||o.sourceKind==='WSW-archive'&&Number.isInteger(o.version)&&o.version>=1&&o.version<=12&&o.source===archiveURL(o)));
const events={'BZ.W':'Blizzard Warning','WS.W':'Winter Storm Warning','WS.A':'Winter Storm Watch','WW.Y':'Winter Weather Advisory','SQ.W':'Snow Squall Warning','LE.W':'Lake Effect Snow Warning','HS.W':'Heavy Snow Warning'};
function vtecClock(s){
 const x=s?.match(/^(\d{2})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/);
 return x? '20'+x[1]+'-'+x[2]+'-'+x[3]+'T'+x[4]+':'+x[5]+':00.000Z':null;
}
function hasZone(ugc,zone){
 let prefix='',found=false;
 for(const token of ugc.split('-')){
  const m=token.match(/^([A-Z]{2}Z)?(\d{3})(?:>(\d{3}))?$/);
  if(!m)return false;
  if(m[1])prefix=m[1];
  const low=+m[2],high=+(m[3]??m[2]);if(!prefix||high<low||high-low>100)return false;
  if(prefix===zone.slice(0,3)&&+zone.slice(3)>=low&&+zone.slice(3)<=high)found=true;
 }
 return found;
}
export function compareArchivedWarning(report,raw,now=Date.now()){
 const o=report?.originalRegionalOutlook,e=report?.event,prior=report?.priorSnowWarnings??[];
 if(e?.originalConflict||!validArchive(o)||!(/^[A-Z]{2}Z\d{3}$/).test(o.zone)||report.originalRegionalZone!=='https://api.weather.gov/zones/forecast/'+o.zone||!o.area||!o.what||o.preOnset!==true||!(time(o.sent)<=time(o.start)&&time(o.start)<time(o.end)&&time(o.sent)<=time(o.capturedAt)&&time(o.capturedAt)<=now+300000))return 'original-unavailable';
 const refs=e?.currentVerified&&!e.currentConflict?[e]:!e&&prior.length&&prior.every(p=>p.zone===report.originalRegionalZone)?prior:[];
 if(!refs.length||!refs.every(r=>r.id===o.id&&r.event===o.event&&time(r.sent)>=time(o.sent)&&time(r.end||r.ends)>time(o.start))||e&&(e.originalStart&&e.originalStart!==o.start||e.originalEnd&&e.originalEnd!==o.end||e.originalSent&&e.originalSent!==o.sent||e.startVerified&&e.start!==o.start))return 'identity-or-window-mismatch';
 const parsed=parseSource(raw,o);
 if(parsed.state)return parsed.state;
 const matches=[];
 for(const {entries,description} of scopedSegments(parsed.body,o.zone)){
  const count=entries.filter(v=>['NEW','CON','EXT','EXA','EXB','COR'].includes(v.action)).length;
  if(entries.some(v=>v.action==='NEW'&&v.id===o.id&&v.event===o.event&&v.start===o.start&&v.end===o.end))matches.push(compareSections(description,o,o.event,count>1,true));
 }
 return matches.length===1?matches[0]:'identity-or-window-mismatch';
}
function parseSource(raw,o){
 const stable=o.sourceKind==='WSW-product'||!!o.productId;
 if(raw==null)return {state:'source-unavailable'};
 if(stable){
  if(!validProduct(o)||raw['@id']!==o.source||raw.id!==o.productId||raw.issuingOffice!=='K'+o.office||raw.productCode!=='WSW'||!same(raw.issuanceTime,o.sent)||!/^WWUS\d{2}$/.test(raw.wmoCollectiveId||''))return {state:'source-product-identity-mismatch'};
  o={...o,wmo:raw.wmoCollectiveId};raw=raw.productText;
 }
 if(typeof raw!=='string'||!raw||raw.length>300000)return {state:'source-unavailable'};
 const pre=[...raw.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi)];
 const body=(pre.length===1?pre[0][1].replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&gt;/g,'>').replace(/&lt;/g,'<').replace(/&#(?:10|13);/g,'\n'):pre.length||/<html\b/i.test(raw)?'':raw).replace(/\r/g,'');
 const header=body.match(/(?:^|\n)(WWUS\d{2}) (K(?:REV|STO)) (\d{6})(?: [A-Z]{3})?\s*\nWSW(REV|STO)\s*\n/);
 const d=body.match(/National Weather Service[^\n]*\n\s*(\d{1,4}) (AM|PM) (PST|PDT) \w{3} (\w{3}) (\d{1,2}) (\d{4})\b/);
 if(!header||!d||header[2]!=='K'+o.office||header[4]!==o.office||stable&&header[1]!==o.wmo)return {state:'source-text-unverified'};
 const h=d[1].padStart(4,'0'),issue=Date.parse(d[4]+' '+d[5]+' '+d[6]+' '+h.slice(0,2)+':'+h.slice(2)+' '+d[2]+' '+d[3]);
 if(!Number.isFinite(time(o.sent)))return {state:'source-text-unverified'};
 const utc=new Date(time(o.sent)).toISOString();const wmo=utc.slice(8,10)+utc.slice(11,13)+utc.slice(14,16);
 if(issue!==time(o.sent)||header[3]!==wmo)return {state:stable?'source-product-identity-mismatch':'archive-index-no-longer-exact'};
 return {body};
}
function scopedSegments(body,zone){
 const segments=[];
 for(const segment of body.split(/^\$\$\s*$/m)){
  const g=segment.match(/(?:^|\n)\s*([A-Z]{2}Z\d{3}[A-Z0-9>\-\n]*?)-(\d{6})-\s*\n(?=\/O\.)/);
  if(!g||!hasZone(g[1].replace(/\n/g,''),zone))continue;
  const lines=segment.slice(g.index+g[0].length).split('\n'),entries=[];
  while(lines[0]?.startsWith('/O.')){
   const v=lines.shift().match(/^\/O\.([A-Z]{3})\.(K[A-Z]{3})\.([A-Z]{2}\.[A-Z])\.(\d{4})\.(\d{6}T\d{4}Z)-(\d{6}T\d{4}Z)\/$/);
   if(!v)continue;
   entries.push({action:v[1],id:[v[2],v[3],v[4]].join('.'),event:events[v[3]],start:vtecClock(v[5]),end:vtecClock(v[6])});
  }
  segments.push({entries,description:lines.join('\n')});
 }
 return segments;
}
export function comparePrecedingWarning(report,originalRaw,transitionRaw,now=Date.now()){
 const e=report?.event,o=report?.precedingRegionalOutlook,t=o?.transition;
 if(!o||!t)return 'preceding-unavailable';
 if(!e?.currentVerified||e.currentConflict||e.originalConflict||!validArchive(o)||o.sourceKind!=='WSW-product'||!validProduct(t)||report.precedingRegionalZone!=='https://api.weather.gov/zones/forecast/'+o.zone||t.zone!==o.zone||o.event!=='Blizzard Warning'||t.fromEvent!==o.event||t.fromId!==o.id||t.toEvent!=='Winter Storm Warning'||t.toEvent!==e.event||t.toId!==e.id||!new RegExp('^K'+o.office+'\\.WS\\.W\\.\\d{4}$').test(t.toId)||!['EXA','EXB'].includes(t.action)||t.end!==o.end||t.end!==e.end||!(time(o.start)<time(t.sent)&&time(t.sent)<time(t.end)&&time(t.sent)<=time(e.sent)&&time(t.sent)<=time(t.capturedAt)&&time(t.capturedAt)<=now+300000))return 'transition-identity-mismatch';
 // Validate text against the cancelled warning, not the current warning.
 const previous=compareArchivedWarning({event:{id:t.fromId,event:t.fromEvent,sent:t.sent,end:t.end,currentVerified:true},originalRegionalOutlook:o,originalRegionalZone:report.precedingRegionalZone},originalRaw,now);
 if(previous!=='matched-original-regional-warning')return previous;
 const parsed=parseSource(transitionRaw,{...t,office:o.office,sourceKind:'WSW-product'});
 if(parsed.state)return parsed.state;
 const matches=scopedSegments(parsed.body,t.zone).filter(({entries})=>entries.filter(v=>v.action==='CAN'&&v.id===t.fromId&&v.event===t.fromEvent&&v.end===t.end).length===1&&entries.filter(v=>v.action===t.action&&v.id===t.toId&&v.event===t.toEvent&&v.end===t.end).length===1);
 return matches.length===1?'matched-preceding-regional-warning':'transition-scope-mismatch';
}
// The immutable area-expansion CAP and its referencing current update are
// independently checked against the exact official point-to-zone mapping.
export function compareZoneExpansion(report,point,originalRaw,currentRaw,pointRaw,now=Date.now(),referenceRecords=null){
 const e=report?.event,o=report?.zoneExpansionOutlook,c=report?.zoneExpansionCheck,p=originalRaw?.properties,q=currentRaw?.properties,m=pointRaw?.properties;
 if(!o)return 'expansion-unavailable';
 if(!p||!q||!m)return 'source-unavailable';
 const uri=x=>x.id?.startsWith('urn:oid:')?'https://api.weather.gov/alerts/'+x.id:x.id;
 const pointURL='https://api.weather.gov/points/'+point.lat+','+point.lon;
 if(!e?.currentVerified||!e.startVerified||e.currentConflict||e.originalConflict||c?.state!=='matched-zone-expansion'||c.pointSource!==pointURL||c.zone!==o.zone||c.checkedAt!==o.capturedAt||!sourcePattern.test(o.source)||!sourcePattern.test(o.currentSource)||!/^https:\/\/api\.weather\.gov\/zones\/forecast\/[A-Z]{2}Z\d{3}$/.test(o.zone)||m.forecastZone!==o.zone||pointRaw.geometry?.type!=='Point'||JSON.stringify(pointRaw.geometry.coordinates)!==JSON.stringify([point.lon,point.lat])||['gridId','gridX','gridY'].some((k,i)=>m[k]!=null&&m[k]!==[point.office,point.x,point.y][i])||originalRaw.geometry!==null||currentRaw.geometry!==null||!p.affectedZones?.includes(o.zone)||!q.affectedZones?.includes(o.zone)||p.status!=='Actual'||q.status!=='Actual'||p.messageType!=='Alert'||q.messageType!=='Update'||p.sender!=='w-nws.webmaster@noaa.gov'||q.sender!==p.sender||uri(p)!==o.source||uri(q)!==o.currentSource||e.source!==o.currentSource||p.event!==o.event||q.event!==o.event||e.event!==o.event||e.id!==o.id||!same(p.sent,o.sent)||!same(q.sent,o.currentSent)||!same(e.sent,o.currentSent)||!same(p.onset,o.start)||!same(q.onset,o.start)||!same(e.start,o.start)||!same(p.ends,o.end)||!same(q.ends,o.end)||!same(e.end,o.end)||o.preOnset!==true||!(time(o.sent)<time(o.currentSent)&&time(o.sent)<=time(o.start)&&time(o.start)<time(o.end)&&time(o.sent)<=time(o.capturedAt)&&time(o.capturedAt)<=now+300000)||normalize(p.areaDesc)!==o.area)return 'expansion-identity-or-scope-mismatch';
 const matching=q.references?.filter(r=>r['@id']===o.source&&r.identifier===p.id&&r.sender===p.sender&&same(r.sent,o.sent));
 if(matching?.length!==1||!['EXA','EXB'].includes(o.action))return 'expansion-reference-mismatch';
 const check=(raw,action)=>raw.parameters?.VTEC?.filter(line=>{
  const v=String(line).match(/^\/O\.([A-Z]{3})\.(K[A-Z]{3}\.[A-Z]{2}\.[A-Z]\.\d{4})\.(\d{6}T\d{4}Z)-(\d{6}T\d{4}Z)\/$/);
  return v&&(!action||v[1]===action)&&v[2]===o.id&&vtecClock(v[3])===o.start&&vtecClock(v[4])===o.end;
 })?.length===1;
 if(!check(p,o.action)||!check(q,null))return 'expansion-vtec-mismatch';
 if(referenceRecords){
  const refs=qualifiedExpansionReferences(q,o);
  if(!refs?.length)return 'expansion-reference-mismatch';
  let matches=0;
  for(const ref of refs){
   const body=referenceRecords.get(ref['@id'])?.data,x=body?.properties;
   if(!x)return 'expansion-reference-unavailable';
   if(uri(x)!==ref['@id']||x.sender!==ref.sender||!same(x.sent,ref.sent)||x.status!=='Actual'||body.geometry!==null||!Array.isArray(x.affectedZones))return 'expansion-reference-unverified';
   if(x.affectedZones.includes(o.zone)&&x.event===o.event&&x.messageType==='Alert'&&same(x.onset,o.start)&&same(x.ends,o.end)&&(check(x,'EXA')||check(x,'EXB')))matches++;
  }
  if(matches!==1)return 'expansion-reference-conflict';
 }

 const state=compareSections(p.description,o,o.event,false);
 return state==='matched-original-regional-warning'?'matched-zone-expansion-outlook':state;
}
function qualifiedExpansionReferences(p,o){
 const refs=p?.references;
 if(!Array.isArray(refs)||!refs.length||refs.length>8||refs.some(r=>!sourcePattern.test(r?.['@id']??'')||r['@id']!=='https://api.weather.gov/alerts/'+r.identifier||r.sender!==p.sender||!(time(r.sent)<time(o.currentSent)))||new Set(refs.map(r=>r['@id'])).size!==refs.length)return null;
 return refs.filter(r=>time(r.sent)<=time(o.start));
}
export async function checkOriginalWarnings({fetcher=fetch,origin='https://ridgepop.com',clock=Date.now}={}){
 async function read(url,archive=false){
  try{const r=await fetcher(url,{signal:AbortSignal.timeout(25000),cache:'no-store',headers:{accept:archive?'text/html,text/plain':'application/geo+json','user-agent':'RidgepopAudit/1.0 (https://ridgepop.com)'}});return {url,status:r.status,data:r.ok?(archive?await r.text():await r.json()):null,date:r.headers.get('date')};}
  catch{return {url,status:null,data:null};}
 }
 const bands=Object.keys(endpoints),reads=await Promise.all(bands.map(b=>read(origin+endpoints[b]))),points=bands.flatMap(forecastPoints);
 const records=points.map(p=>{const response=reads[bands.indexOf(p.band)],hits=response.data?.reports?.filter(x=>x.id===p.id)||[],t=time(response.data?.retrievedAt);return {point:p,report:response.data?.band===p.band&&hits.length===1&&Number.isFinite(t)&&t<=clock()+60000&&clock()-t<900000?hits[0]:null};});
 const capURLs=[...new Set(records.map(r=>r.report?.event?.originalOutlook?.source).filter(s=>sourcePattern.test(s??'')))];
 const regional=records.flatMap(r=>[r.report?.originalRegionalOutlook,r.report?.precedingRegionalOutlook]).filter(validArchive);
 const archiveURLs=[...new Set(regional.filter(o=>o.sourceKind==='WSW-archive').map(r=>r.source))];
 const productURLs=[...new Set([...regional.filter(o=>o.sourceKind==='WSW-product'),...regional.map(o=>o.transition).filter(validProduct)].map(o=>o.source))];
 const expansionRecords=records.filter(r=>r.report?.zoneExpansionOutlook);
 const expansionURLs=[...new Set(expansionRecords.flatMap(r=>[r.report.zoneExpansionOutlook.source,r.report.zoneExpansionOutlook.currentSource]).filter(v=>sourcePattern.test(v??'')))];
 const expansionPointURLs=[...new Set(expansionRecords.map(r=>'https://api.weather.gov/points/'+r.point.lat+','+r.point.lon))];
 const urls=[...new Set([...capURLs,...archiveURLs,...productURLs,...expansionURLs,...expansionPointURLs])],sources=new Map(await Promise.all(urls.map(async url=>[url,await read(url,archiveURLs.includes(url))])));
 // Resolve other explicit referenced bulletins, not a broad search or
 // a new weather forecast. Stop rather than retry if the publisher refuses.
 const moreRefs=[...new Set(expansionRecords.flatMap(({report})=>{
  const o=report.zoneExpansionOutlook,p=sources.get(o.currentSource)?.data?.properties;
  return (qualifiedExpansionReferences(p,o)||[]).map(r=>r['@id']);
 }))].filter(url=>!sources.has(url)).slice(0,12);
 let additionalExpansionRequests=0;
 if(![...sources.values()].some(r=>[401,403,429,451].includes(r.status)))for(const url of moreRefs){
  const r=await read(url);sources.set(url,r);additionalExpansionRequests++;
  if([401,403,429,451].includes(r.status))break;
 }
 const targets=records.map(({point,report})=>{
  const event=report?.event,cap=event?.originalOutlook,archive=report?.originalRegionalOutlook,capState=compareOriginalWarning(event,sources.get(cap?.source)?.data);
  const archiveState=compareArchivedWarning(report,sources.get(archive?.source)?.data,clock()),preceding=report?.precedingRegionalOutlook,precedingState=comparePrecedingWarning(report,sources.get(preceding?.source)?.data,sources.get(preceding?.transition?.source)?.data,clock());
  const useArchive=capState==='original-unavailable'&&validArchive(archive)&&!event?.originalConflict;
  const original=useArchive?archive:cap,source=original?.source||null,expansion=report?.zoneExpansionOutlook,expansionState=compareZoneExpansion(report,point,sources.get(expansion?.source)?.data,sources.get(expansion?.currentSource)?.data,sources.get('https://api.weather.gov/points/'+point.lat+','+point.lon)?.data,clock(),sources);
  return {id:point.id,band:point.band,source,state:!report?'app-receipt-unavailable':useArchive?archiveState:capState,original:original||null,httpStatus:sources.get(source)?.status??null,capState,archiveState,precedingState,preceding:preceding||null,expansionState,expansion:expansion||null};
 });
 const matched=targets.filter(t=>t.state==='matched-original-regional-warning').length,precedingMatched=targets.filter(t=>t.precedingState==='matched-preceding-regional-warning').length,precedingReported=targets.filter(t=>t.preceding).length,expansionMatched=targets.filter(t=>t.expansionState==='matched-zone-expansion-outlook').length,expansionReported=targets.filter(t=>t.expansion).length;
 return {status:matched===points.length?'original-regional-warning-agreement-verified':'original-regional-warning-agreement-incomplete',scope:'Exact regional warning text, area and issue/window only; rolling archive index may expire; does not establish point-grid amounts, point inclusion independently, snowfall observations or forecast skill.',checkedAt:new Date(clock()).toISOString(),matched,total:points.length,independentAlertRequests:capURLs.length,independentArchiveRequests:archiveURLs.length,independentProductRequests:productURLs.length,precedingMatched,precedingReported,precedingScope:'Separate superseded warning text and same-zone official cancellation/expansion. Never counted as current warning original or point forecast.',expansionMatched,expansionReported,independentExpansionAlertRequests:expansionURLs.length+additionalExpansionRequests,independentExpansionPointRequests:expansionPointURLs.length,expansionScope:'Earlier confirmed same-zone EXA/EXB regional outlook; not a NEW or individual point forecast.',targets,sources:[...sources.values()].map(({data,...receipt})=>({...receipt,id:data?.properties?.id??null}))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await checkOriginalWarnings({origin:process.argv[2]||undefined});console.log(JSON.stringify(result));if(result.matched!==result.total)process.exitCode=1;
}
