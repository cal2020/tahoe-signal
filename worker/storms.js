import {sourceTransportFailure} from './source-check.js';
import {skiOutlookGrid} from './ski-outlook.js';
import {verifiedPointZone} from './nws-point-receipts.js';
import {avalancheScopeConflict} from './nws-alert-scope.js';
import {parseWinterBulletin,selectWinterBulletins,winterBulletinURL} from './nws-winter-bulletin.js';
import {fetchCssl} from './cssl.js';
import {fetchCocorahs} from './cocorahs.js';
import {nwsRangeTime,publishedSnowRanges,sumPublishedSnowRanges} from './forecast-ranges.js';
// Read-only public NWS data. No subscriptions, local observations or database access.
import {SNOW_FORECAST_GRIDS,gridForecastPage,uniqueSnowIntervals,snowfallInterval,quantitativeSnowfallWindows,wholeSnowCoverage} from './observations.js';

const STORM_HOUR=3600000, STORM_DAY=24*STORM_HOUR;
const stormISO=ms=>new Date(ms).toISOString();
const stormRound=n=>Math.round(n*10)/10;
const stormDate=s=>{const t=nwsRangeTime(s);return Number.isFinite(t)?stormISO(t):null};
const stormText=(s,max)=>typeof s==='string'?s.replace(/\s+/g,' ').trim().slice(0,max):'';

function stormBuckets(properties,stale){
 const snow=properties?.snowfallAmount;
 const divisor=new Map([['wmoUnit:mm',25.4],['wmoUnit:cm',2.54],['wmoUnit:m',0.0254],['wmoUnit:in',1]]).get(snow?.uom);
 if(stale||!divisor||!Array.isArray(snow.values))return [];
 const rows=uniqueSnowIntervals(snow.values).filter(r=>Number.isFinite(+new Date(r.end)));
 // Suppress both sides of an overlap, even if one of them is outside a requested window.
 let latestEnd=-Infinity;
 return rows.map(({start,end,value},i)=>{
  const overlap=start<latestEnd||rows[i+1]?.start<end;
  latestEnd=Math.max(latestEnd,end);
  return {start,end,inches:overlap||value===null?null:value/divisor};
 });
}

// Unrounded provider intervals for durable forecast evidence. The caller must
// independently validate the direct source, issue clock and grid identity.
export function stormProviderIntervals(properties){
 return stormBuckets(properties,false).map(r=>({start:stormISO(r.start),end:stormISO(r.end),inches:r.inches}));
}

// A partial bucket cannot be apportioned by duration. Gaps, conflicting observations,
// unsupported units and stale data all produce an unknown amount, never an inferred 0.
function exactStormAmount(rows,start,end){
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return null;
  let cursor=start,total=0;
  for(const row of rows){
   if(row.end<=start||row.start>=end)continue;
   if(row.start!==cursor||row.end>end||!Number.isFinite(row.inches))break;
   total+=row.inches;
   cursor=row.end;
  }
  const result={start:stormISO(start),end:stormISO(end),inches:cursor===end?stormRound(total):null};
  if(cursor!==end&&rows.length)result.coverage=wholeSnowCoverage(rows,start,end);
  // Only whole, aligned windows can describe missing provider coverage.
  if(cursor!==end&&rows.some(r=>r.start===start)&&rows.some(r=>r.end===end)){
   const known=rows.filter(r=>r.start>=start&&r.end<=end&&Number.isFinite(r.inches));
   if(known.length){
    result.knownHours=known.reduce((n,r)=>n+(r.end-r.start),0)/STORM_HOUR;
    result.knownInches=stormRound(known.reduce((n,r)=>n+r.inches,0));
   }
  }
  return result;
}

export function stormWindows(properties,event,now=Date.now()){
 const base=quantitativeSnowfallWindows(properties,now);
 const rows=stormBuckets(properties,base.stale);
 const exact=(start,end)=>exactStormAmount(rows,start,end);
 // Clip only to real provider bucket edges. Do not silently shift a window past
 // absent data, e.g. when the beginning of a warning has rolled out of the grid.
 function completeWithin(start,end){
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return null;
  const left=rows.find(r=>r.start<start&&r.end>start);
  const right=rows.find(r=>r.start<end&&r.end>end);
  return exact(left?.end??start,right?.start??end);
 }
 const a=Date.parse(event?.start),b=Date.parse(event?.end),remainingStart=Math.max(now,a);
 const aligned=Date.parse(base.windows[0].start);
 const intervals=rows.map(r=>({start:stormISO(r.start),end:stormISO(r.end),inches:r.inches===null?null:Number(r.inches.toFixed(6))}));
 // The next published interval after the selected alert isn't necessarily
 // day three or another storm. Never prorate a straddling provider interval.
 const horizon=rows.at(-1)?.end;
 const afterAlert=b>now&&horizon>b?completeWithin(b,horizon):null;
 const verified=event?.startVerified!==false;
 return {...base,intervals,event,afterAlert,
  full:verified?exact(a,b):null,
  fullComplete:verified?completeWithin(a,b):null,
  remaining:exact(remainingStart,b),
  remainingComplete:completeWithin(remainingStart,b),
  next24:exact(now,now+STORM_DAY),
  complete24:exact(aligned,aligned+STORM_DAY),
  days2to7:exact(aligned+STORM_DAY,aligned+7*STORM_DAY),
  nextStorm:exact(aligned+2*STORM_DAY,aligned+7*STORM_DAY)
 };
}

const stormSnowEvent=/^(?:winter storm|winter weather|blizzard|snow squall|heavy snow|lake effect snow) (?:warning|advisory|watch)$/i;
function stormIdentity(alert){
 const values=alert?.parameters?.VTEC;
 if(!Array.isArray(values))return null;
 for(const value of values){
  const match=String(value).match(/^\/O\.([A-Z]{3})\.([A-Z]{4}\.[A-Z]{2}\.[A-Z]\.\d{4})\.(\d{6}T\d{4}Z)-/);
  if(match)return {code:match[2],action:match[1],knownStart:match[3]!=='000000T0000Z'};
 }
 return null;
}
function stormAlertSource(p,fallback){
 const id=String(p?.id||'');
 if(/^urn:oid:[\w.-]+$/.test(id))return 'https://api.weather.gov/alerts/'+id;
 return /^https:\/\/api\.weather\.gov\/alerts\/[\w:.-]+$/.test(id)?id:fallback;
}
// Keep the exact original published warning outlook separate from numerical
// point-grid totals. A warning covers an area and may include more than one
// hazard; it cannot establish a particular resort's accumulation to date.
export function originalWarningOutlook(p,event){
 const source=stormAlertSource(p,null),sent=stormDate(p?.sent),start=stormDate(p?.onset),end=stormDate(p?.ends);
 if(p?.status!=='Actual'||p.messageType!=='Alert'||p.event!==event||!stormSnowEvent.test(event)||!source||!/^https:\/\/api\.weather\.gov\/alerts\/urn:oid:[\w.-]+$/.test(source)||!sent||!start||!end||Date.parse(end)<=Date.parse(start)||Date.parse(sent)>=Date.parse(end))return null;
 const area=typeof p.areaDesc==='string'?p.areaDesc.replace(/\s+/g,' ').trim():'';
 if(!area||area.length>1600||typeof p.description!=='string'||p.description.length>12000)return null;
 const whatSections=[...p.description.matchAll(/(?:^|\n)\s*\*\s*WHAT\s*(?:\.{3}|:)\s*([\s\S]*?)(?=\n\s*\*\s*[A-Z][A-Z ]+\s*(?:\.{3}|:)|$)/gi)];
 if(whatSections.length!==1)return null;
 const full=whatSections[0][1].replace(/\s+/g,' ').trim();
 if(!full||full.length>1800)return null;
 // Some NWS alert text has separate advisory and warning clauses. Only
 // isolate a uniquely named clause. Keep entire WHAT when no hazard-specific
 // labels exist; never attach an advisory amount to a blizzard by guessing.
 const labels=[...full.matchAll(/\bFor the ((?:Winter Storm|Winter Weather|Blizzard|Snow Squall|Heavy Snow|Lake Effect Snow|Ice Storm|Freezing Rain|High Wind) (?:Warning|Advisory|Watch)),\s*/gi)];
 let what=full,scope='full-what-section';
 if(labels.length){const exact=labels.map((x,i)=>({x,i})).filter(({x})=>x[1].toLowerCase()===event.toLowerCase());if(exact.length!==1)return null;
  const {x,i}=exact[0];what=full.slice(x.index+x[0].length,labels[i+1]?.index??full.length).trim();scope='named-event-clause';}
 if(!what||what.length>1500)return null;
 return {source,event,sent,start,end,area,what,scope,preOnset:Date.parse(sent)<=Date.parse(start)};
}
// Current regional warning wording, not a resort forecast or measured snow.
// Keep explicit CHANGES independently of WHAT; combined hazard clauses must
// be separated by the exact event name before attributing snowfall amounts.
export function currentSnowNotice(p,event){
 if(p?.status!=='Actual'||p.event!==event||!stormSnowEvent.test(event)||typeof p.description!=='string'||p.description.length>12000)return null;
 const section=(name,max)=>{const matches=[...p.description.matchAll(new RegExp('(?:^|\\n)\\s*\\*\\s*'+name+'\\s*(?:\\.{3}|:)\\s*([\\s\\S]*?)(?=\\n\\s*\\*\\s*[A-Z][A-Z ]+\\s*(?:\\.{3}|:)|$)','gi'))];if(matches.length!==1)return null;const text=matches[0][1].replace(/\s+/g,' ').trim();return text&&text.length<=max?text:null};
 let what=section('WHAT',1500),changes=section('CHANGES',1000),impacts=section('IMPACTS',1000);
 if(what){const labels=[...what.matchAll(/\bFor the ((?:Winter Storm|Winter Weather|Blizzard|Snow Squall|Heavy Snow|Lake Effect Snow|Ice Storm|Freezing Rain|High Wind) (?:Warning|Advisory|Watch)),\s*/gi)];if(labels.length){const exact=labels.map((x,i)=>({x,i})).filter(({x})=>x[1].toLowerCase()===event.toLowerCase());if(exact.length!==1)what=null;else{const {x,i}=exact[0];what=what.slice(x.index+x[0].length,labels[i+1]?.index??what.length).trim()||null}}}
 return what||changes||impacts?{what,changes,impacts}:null;
}
// Follow only explicit CAP references for earlier coverage of the very same
// forecast zone. EXA/EXB expands an event into an area; it is not its NEW
// bulletin or a quantitative point-grid forecast.
const expansionZone=/^https:\/\/api\.weather\.gov\/zones\/forecast\/[A-Z]{2}Z\d{3}$/;
const expansionId=/^urn:oid:[\w.-]+$/;
function expansionVtec(p,event){
 const stamp=s=>{const d=new Date(s).toISOString();return d.slice(2,10).replaceAll('-','')+'T'+d.slice(11,16).replace(':','')+'Z';};
 if(!event.startVerified||!Number.isFinite(Date.parse(event.start))||!Number.isFinite(Date.parse(event.end)))return null;
 const prefix='/O.',suffix='.'+event.id+'.'+stamp(event.start)+'-'+stamp(event.end)+'/';
 const values=p?.parameters?.VTEC;
 const matches=Array.isArray(values)?values.filter(v=>typeof v==='string'&&v.startsWith(prefix)&&v.endsWith(suffix)&&/^[A-Z]{3}$/.test(v.slice(3,6))):[];
 return matches.length===1?matches[0].slice(3,6):null;
}
function expansionReferences(feature,event){
 const p=feature?.properties,refs=p?.references;
 if(feature?.geometry!==null||p?.status!=='Actual'||p.messageType!=='Update'||p.event!==event.event||p.sender!=='w-nws.webmaster@noaa.gov'||!expansionVtec(p,event)||stormAlertSource(p,null)!==event.source||stormDate(p.sent)!==event.sent||stormDate(p.onset)!==event.start||stormDate(p.ends)!==event.end||!Array.isArray(refs)||!refs.length||refs.length>8)return null;
 if(refs.some(r=>!expansionId.test(r?.identifier||'')||r['@id']!=='https://api.weather.gov/alerts/'+r.identifier||r.sender!==p.sender||!stormDate(r.sent)||Date.parse(r.sent)>=Date.parse(event.sent)))return null;
 const unique=new Map(refs.map(r=>[r['@id'],r]));
 if(unique.size!==refs.length)return null;
 return [...unique.values()].filter(r=>Date.parse(r.sent)<=Date.parse(event.start));
}
export async function zoneExpansionEvidence(feature,event,zone,read,now){
 const refs=expansionReferences(feature,event);
 if(!refs?.length||!expansionZone.test(zone)||!Array.isArray(feature.properties.affectedZones)||!feature.properties.affectedZones.includes(zone))return {state:'no-qualified-reference'};
 const candidates=[];
 for(const ref of refs){
  const source=ref['@id'];let raw;
  try{raw=await read(source)}catch(error){return {state:'reference-unavailable',source,...sourceTransportFailure(error)}}
  const p=raw?.properties;
  if(!p||stormAlertSource(p,null)!==source||p.sender!==ref.sender||stormDate(p.sent)!==stormDate(ref.sent)||p.status!=='Actual'||raw.geometry!==null||!Array.isArray(p.affectedZones)||!p.affectedZones.every(z=>expansionZone.test(z)))return {state:'reference-unverified',source};
  if(!p.affectedZones.includes(zone))continue;
  if(p.event!==event.event)continue;
  const action=expansionVtec(p,event),o=originalWarningOutlook(p,event.event);
  if(!['EXA','EXB'].includes(action)||!o?.preOnset||o.sent!==stormDate(ref.sent)||o.start!==event.start||o.end!==event.end)continue;
  candidates.push({...o,id:event.id,action,zone,currentSource:event.source,currentSent:event.sent,capturedAt:stormISO(now)});
 }
 if(candidates.length!==1)return {state:candidates.length?'conflicting-expansion-references':'no-matching-expansion'};
 return {state:'matched-zone-expansion',outlook:candidates[0],references:refs.length};
}
function expansionReader(fetchJSON){
 const reads=new Map();let pending=Promise.resolve(),blocked=false;
 return url=>{
  if(!reads.has(url)){
   if(reads.size>=12)return Promise.reject(Error('Historical CAP request budget exhausted'));
   const task=pending.then(async()=>{
    if(blocked)throw Error('Historical CAP access paused');
    try{return await fetchJSON(url)}catch(error){if([401,403,429,451].includes(sourceTransportFailure(error).httpStatus))blocked=true;throw error}
   });
   reads.set(url,task);pending=task.catch(()=>{});
  }
  return reads.get(url);
 };
}
function originalWarningIdentity(p,historySource){
 return JSON.stringify([stormAlertSource(p,historySource),stormDate(p.sent),stormDate(p.onset),stormDate(p.ends),p.status||null,p.messageType||null,p.areaDesc||null,p.description||null]);
}
// Active-list absence is not clearance for a verified forecast zone when its
// newest operational snow bulletin has elapsed before the stated hazard end.
// Historical records are only caution evidence, never current alerts or totals.
function unresolvedZoneSnow(history,zone,now){
 if(!Array.isArray(history?.features))throw Error('Invalid zone alert history');
 const latest=new Map();
 for(const f of history.features){
  const p=f?.properties,v=stormIdentity(p),sent=stormDate(p?.sent);
  if(p?.status!=='Actual'||!stormSnowEvent.test(p.event)||f.geometry!==null||!Array.isArray(p.affectedZones)||!p.affectedZones.includes(zone)||!v||!sent||Date.parse(sent)>now+300000)continue;
  const rows=latest.get(v.code)||[];
  if(!rows.length||sent>rows[0].sent)latest.set(v.code,[{p,v,sent}]);
  else if(sent===rows[0].sent)rows.push({p,v,sent});
 }
 const unresolved=[];
 for(const rows of latest.values())for(const {p,v,sent} of rows){
  if(/^(?:CAN|EXP|UPG)$/.test(v.action)||/^(?:Cancel|Error|Ack)$/.test(p.messageType))continue;
  const expires=stormDate(p.expires),ends=stormDate(p.ends),source=stormAlertSource(p,null);
  if(!ends||Date.parse(ends)<=now||!expires||!source)continue;
  // If a newer bulletin was issued but the active feed omits it, the same
  // discrepancy is unverified. Do not resurrect any older superseded issue.
  const item={event:stormText(p.event,100),source,sent,expires,ends,zone,id:v.code};
  if(!unresolved.some(x=>x.source===source))unresolved.push(item);
 }
 return unresolved;
}
async function stormAlerts(s,fetchJSON,now,fetchText=null,lookupOriginal=null,lookupZone=null,readExpansion=null){
 const point=s.lat+','+s.lon;
 const alertsSource='https://api.weather.gov/alerts/active?point='+point;
 const warningCheck={reasons:[]};let activeAccessRefused=false;
 const result={alertsSource,alerts:[],events:[],alertsUnavailable:false,event:null,warningCheck};
 const gap=reason=>{result.alertsUnavailable=true;if(!warningCheck.reasons.includes(reason))warningCheck.reasons.push(reason);};
 // Retry only a transient server response or actual timeout, once, on the
 // same public active-alert URL. No retry on invalid body, denial or rate limit.
 const readActive=async(url,kind)=>{
  const attempts=[];
  for(let n=0;n<2;n++){
   try{
    const raw=await fetchJSON(url,n===1);
    if(!Array.isArray(raw?.features)){attempts.push({state:'invalid-listing'});warningCheck[kind]={state:'invalid-listing',attempts};throw Error('Invalid active warning list')}
    attempts.push({state:'read'});warningCheck[kind]={state:'read',attempts};return raw;
   }catch(error){
    if(warningCheck[kind]?.state==='invalid-listing')throw error;
    const failure=sourceTransportFailure(error);attempts.push({state:'unavailable',...failure});
    warningCheck[kind]={state:'unavailable',attempts};
    if([401,403,429,451].includes(failure.httpStatus)){activeAccessRefused=true;gap('active-warning-access-refused');}
    if(n===1||!([502,503,504,520].includes(failure.httpStatus)||failure.transportFailure==='timeout'))throw error;
   }
  }
 };
 // An empty point response is not proof of no weather warning. Resolve the
 // exact official point zone and read its active list once. Only zone-based
 // snow alerts (no polygon) explicitly naming that zone may supplement the
 // point response; a polygon elsewhere in the zone cannot establish scope.
 let features=[],pointOK=false,zone=null,zoneSource=null,mappedZone=null,zoneHistory=[];
 const resolveZone=async()=>{
  if(!lookupZone)return verifiedPointZone(await fetchJSON('https://api.weather.gov/points/'+point),s).zone;
  const mapping=await lookupZone(s);
  result.pointZoneMapping=mapping;
  if(mapping.cached)gap('cached-point-zone');
  return mapping.zone;
 };
 const activeSnow=p=>p&&p.status==='Actual'&&!/^(?:Cancel|Error|Ack)$/.test(p.messageType)&&stormSnowEvent.test(p.event)&&nwsRangeTime(p.sent)<=now+300000&&nwsRangeTime(p.expires)>now&&(!Number.isFinite(nwsRangeTime(p.ends))||nwsRangeTime(p.ends)>now);
 try{const data=await readActive(alertsSource,'point');features=data.features;pointOK=true}catch{gap('point-listing-unverified')}
 if(!activeAccessRefused&&!features.some(f=>activeSnow(f?.properties))){
  const checkedAt=stormISO(now),pointSource='https://api.weather.gov/points/'+point;
  try{
   const z=await resolveZone();
   mappedZone=z;
   const code=z.split('/').at(-1),source='https://api.weather.gov/alerts/active?zone='+code,raw=await readActive(source,'zone');
   const sameZone=f=>f?.geometry===null&&Array.isArray(f.properties?.affectedZones)&&f.properties.affectedZones.includes(z);
   const supplements=raw.features.filter(f=>activeSnow(f.properties)&&sameZone(f));
   const withheld=raw.features.some(f=>activeSnow(f.properties)&&!sameZone(f));
   if(withheld)gap('zone-scope-unverified');
   result.zoneAlertCheck={source,pointSource,zone:z,checkedAt,state:supplements.length?'zone-snow-alert-found':withheld?'zone-scope-unverified':'no-zone-snow-alert-listed',pointState:pointOK?'no-active-point-snow-alert':'point-unavailable'};
   if(supplements.length){
    zone=z;zoneSource=source;
    const ids=new Set(features.map(f=>f?.properties?.id));
    features=[...features,...supplements.filter(f=>!ids.has(f.properties.id))];
   }else if(!withheld){
    const historySource='https://api.weather.gov/alerts?zone='+code+'&limit=40';
    try{
     const history=await fetchJSON(historySource),unresolved=unresolvedZoneSnow(history,z,now);
     zoneHistory=history.features.filter(sameZone).map(f=>f.properties);
     result.zoneAlertCheck.historySource=historySource;
     if(unresolved.length){
      gap('zone-history-unresolved');
      result.zoneAlertCheck.state='zone-history-unresolved';
      result.priorSnowWarnings=unresolved;
     }else if(history.pagination?.next){
      gap('zone-history-incomplete');result.zoneAlertCheck.state='zone-history-incomplete';
     }
    }catch{
     gap('zone-history-unavailable');result.zoneAlertCheck.state='zone-history-unavailable';
    }
   }
  }catch{gap(mappedZone?'zone-listing-unverified':'point-zone-unverified');result.zoneAlertCheck={pointSource,checkedAt,...(mappedZone?{zone:mappedZone,source:'https://api.weather.gov/alerts/active?zone='+mappedZone.split('/').at(-1)}:{}),state:'zone-source-unverified',pointState:pointOK?'no-active-point-snow-alert':'point-unavailable'}}
 }
 try{
  for(const feature of features){
   const p=feature?.properties;
   if(!p||p.status&&p.status!=='Actual'||/^(?:Cancel|Error|Ack)$/.test(p.messageType))continue;
   if(!/winter|snow|blizzard|ice storm|high wind|avalanche|freezing rain/i.test(p.event))continue;
   const sent=stormDate(p.sent),explicitOnset=stormDate(p.onset),onset=explicitOnset||stormDate(p.effective),expires=stormDate(p.expires),end=stormDate(p.ends);
   if(!expires||!sent||Date.parse(sent)>now+300000){gap('warning-clock-unverified');continue}
   if(Date.parse(expires)<=now||end&&Date.parse(end)<=now)continue;
   const source=stormAlertSource(p,alertsSource);
   const alert={event:stormText(p.event,100),headline:stormText(p.headline,500),source,
    sent,onset,ends:end,expires,description:stormText(p.description,4000),area:stormText(p.areaDesc,500)};
   const conflict=avalancheScopeConflict(p);
   if(conflict){alert.scopeConflict=conflict;gap('warning-scope-conflict')}
   result.alerts.push(alert);
   // Expiration of a bulletin is not necessarily the end of the weather event.
   if(!stormSnowEvent.test(alert.event)||!onset||!end||Date.parse(onset)>=Date.parse(end))continue;
   const vtec=stormIdentity(p);
   // Prefer the current snow event over a future watch, and a warning over an advisory.
   const rank=(Date.parse(onset)<=now?4:0)+(/Warning$/i.test(alert.event)?3:/Advisory$/i.test(alert.event)?2:1);
   // CAP effective is the bulletin time. It cannot verify the storm onset.
   const startVerified=!!explicitOnset&&(vtec?vtec.knownStart||vtec.action==='NEW':p.messageType!=='Update'||Date.parse(onset)>Date.parse(sent));
   alert.startVerified=startVerified;
   // This particular snow alert can be verified even while an unrelated
   // hazard is disputed. The overall alert coverage flag remains fail-closed.
   const currentVerified=activeSnow(p)&&/^https:\/\/api\.weather\.gov\/alerts\/urn:oid:[\w.-]+$/.test(source);
   const entry={event:alert.event,start:onset,end,source,sent,rank,startVerified,expires,currentVerified,
    id:vtec?.code||[s.id,alert.event,onset].join(':'),originalEnd:startVerified&&(vtec?vtec.action==='NEW':p.messageType==='Alert')?end:null};
   alert.operationalId=entry.id;alert.currentVerified=currentVerified;
   if(currentVerified){const notice=currentSnowNotice(p,entry.event);if(notice)entry.notice=notice;}
   if(entry.originalEnd)Object.assign(entry,{originalStart:onset,originalSent:sent,originalSource:source,originalOutlook:originalWarningOutlook(p,entry.event)});
   // Overlapping advisory, watch and warning forecasts are separate histories.
   // Prefer the newest CAP revision of the same operational event.
   const ix=result.events.findIndex(e=>e.id===entry.id);
   if(ix===-1)result.events.push(entry);
   else if(entry.sent>result.events[ix].sent)result.events[ix]=entry;
   else if(entry.sent===result.events[ix].sent){
    const disputed=result.events[ix];
    // Equal-time revisions with different hazard boundaries cannot support
    // a verified remaining window, even when a canonical source is present.
    if(JSON.stringify([entry.event,entry.start,entry.end,entry.expires,entry.source,entry.notice||null])!==JSON.stringify([disputed.event,disputed.start,disputed.end,disputed.expires,disputed.source,disputed.notice||null])){
     Object.assign(disputed,{currentConflict:true,currentVerified:false});gap('same-issue-warning-conflict');
    }
    if((entry.originalEnd||disputed.originalEnd)&&JSON.stringify([entry.originalSource,entry.originalStart,entry.originalEnd,entry.originalOutlook])!==JSON.stringify([disputed.originalSource,disputed.originalStart,disputed.originalEnd,disputed.originalOutlook]))
     Object.assign(disputed,{originalConflict:true,originalEnd:null,originalStart:null,originalSource:null,originalSent:null,originalOutlook:null});
   }
  }
 }catch{gap('warning-parse-unverified');return result}
 result.events.sort((a,b)=>b.rank-a.rank||b.sent.localeCompare(a.sent));
 result.event=result.events[0]||null;
 for(const e of result.events)delete e.rank;
 // Recover the original window for all continuations with one point-scoped
 // lookup. Never infer the start from an effective time or from another zone.
 const pending=result.events.filter(e=>!e.originalEnd&&!e.originalConflict&&/^[A-Z]{4}\.[A-Z]{2}\.[A-Z]\.\d{4}$/.test(e.id));
 if(pending.length){
  const historySource=zoneSource?'https://api.weather.gov/alerts?zone='+zone.split('/').at(-1)+'&limit=40':'https://api.weather.gov/alerts?point='+point+'&limit=40';
  try{
   const prior=await fetchJSON(historySource);
   for(const current of pending){
    const candidates=prior.features.filter(x=>!zoneSource||x?.geometry===null&&Array.isArray(x.properties?.affectedZones)&&x.properties.affectedZones.includes(zone)).map(x=>x.properties).filter(p=>{
     const m=stormIdentity(p);
     return m?.code===current.id&&m.action==='NEW'&&p.status==='Actual'&&p.messageType==='Alert'&&
      p.event===current.event&&nwsRangeTime(p.sent)<=Date.parse(current.sent)&&nwsRangeTime(p.onset)<nwsRangeTime(p.ends);
    });
    // Identical retransmissions count once, conflicting NEW bulletins do not
    // authorize selecting a convenient original issue or snowfall outlook.
    const distinct=new Map(candidates.map(p=>[originalWarningIdentity(p,historySource),p]));
    if(distinct.size!==1){if(distinct.size>1)current.originalConflict=true;continue;}
    const origin=[...distinct.values()][0];
    current.originalStart=stormDate(origin.onset);
    current.originalEnd=stormDate(origin.ends);
    current.originalSent=stormDate(origin.sent);
    current.originalSource=stormAlertSource(origin,historySource);
    current.originalOutlook=originalWarningOutlook(origin,current.event);
    if(!current.startVerified&&Date.parse(origin.onset)<=Date.parse(current.start)){
     current.start=current.originalStart;
     current.startVerified=true;
    }
   }
  }catch{} // An unverified start still cannot receive a full-event total.
 }
 // Independently retrieve the latest official winter-weather text product.
 // Its exact UGC zone must match the point metadata. A current text warning
 // may constrain travel even when CAP is empty; it never clears other hazards.
 if(!result.event&&mappedZone&&fetchText){
  const code=mappedZone.split('/').at(-1);
  const products=await Promise.all(['REV','STO'].map(async office=>{
   try{const parsed=parseWinterBulletin(await fetchText(winterBulletinURL(office)),office,code,now);if(parsed)return {...parsed,retrievalSource:winterBulletinURL(office)}}catch{}
   // The structured product endpoint can still work when the public HTML
   // host fails. Validate the product's own issue clock against the text.
   if(activeAccessRefused)return null;
   const retrievalSource='https://api.weather.gov/products/types/WSW/locations/'+office+'/latest';
   try{
    const raw=await fetchJSON(retrievalSource),parsed=parseWinterBulletin(raw?.productText,office,code,now);
    return parsed&&raw.issuingOffice==='K'+office&&raw.productCode==='WSW'&&stormDate(raw.issuanceTime)===parsed.issuedAt?{...parsed,retrievalSource}:null;
   }catch{return null}
  }));
  const {current,prior}=selectWinterBulletins(products,[...features.map(f=>f.properties),...zoneHistory],now);
  result.textBulletinCheck={zone:code,checkedAt:stormISO(now),offices:products.filter(Boolean).map(p=>({office:p.office,issuedAt:p.issuedAt,source:winterBulletinURL(p.office),retrievalSource:p.retrievalSource})),state:current.length?'current-zone-bulletin':prior.length?'expired-zone-bulletin':'unverified'};
  if(current.length||prior.length){
   gap(current.length?'text-warning-not-in-active-list':'expired-text-warning-context');
   // Continuation text may lack an original onset. The check time is only a
   // computation boundary for a remaining forecast, never a storm start.
   for(const p of current){
    const start=p.onset||stormISO(now);
    if(Date.parse(start)>=Date.parse(p.ends))continue;
    const entry={event:p.event,start,end:p.ends,source:p.source,sent:p.sent,expires:p.expires,id:p.id,startVerified:false,currentVerified:true,originalEnd:null,bulletinZone:code,bulletinOffice:p.office,reportedOnset:p.onset};
    result.events.push(entry);
    result.alerts.push({event:p.event,onset:p.onset,ends:p.ends,sent:p.sent,expires:p.expires,source:p.source,description:p.description,area:code,operationalId:p.id,startVerified:false,currentVerified:true,bulletinZone:code,bulletinOffice:p.office,mixedBulletin:p.mixed});
   }
   result.event=result.events[0]||null;
   if(!result.event&&prior.length){
    const seen=new Set((result.priorSnowWarnings||[]).map(p=>p.source+'|'+p.sent+'|'+p.ends));
    result.priorSnowWarnings=[...(result.priorSnowWarnings||[]),...prior.filter(p=>!seen.has(p.source+'|'+p.sent+'|'+p.ends)).map(p=>({event:p.event,id:p.id,source:p.source,sent:p.sent,expires:p.expires,ends:p.ends,zone:mappedZone,bulletinOffice:p.office}))];
   }
  }
 }
 // The historical text is deliberately separate from live alert status and
 // the numerical grid archive. Recover it even when the current bulletin expired.
 if(lookupOriginal&&!activeAccessRefused&&!result.event?.originalConflict&&!result.event?.originalOutlook){
  const prior=result.priorSnowWarnings||[],ids=new Set(prior.map(p=>p.id));
  const ref=result.event?.currentVerified&&!result.event.currentConflict?result.event:!result.event&&ids.size===1&&prior.every(p=>p.id&&p.event===prior[0].event&&p.ends===prior[0].ends)?{...prior.slice().sort((a,b)=>b.sent.localeCompare(a.sent))[0],end:prior[0].ends}:null;
  if(ref)try{
   if(!mappedZone){
    mappedZone=await resolveZone();
   }
   if(mappedZone){
    const history=await lookupOriginal(ref,mappedZone,{includePredecessor:true}),o=history?.original??(history?.sourceKind?history:null);
    if(o){result.originalRegionalOutlook=o;result.originalRegionalZone=mappedZone;}
    if(history?.preceding&&result.event?.currentVerified){result.precedingRegionalOutlook=history.preceding;result.precedingRegionalZone=mappedZone;}
   }
  }catch{} // unavailable history is not zero snowfall or warning clearance
 }
 // An area expansion is a distinct earlier regional outlook, never a
 // replacement for the original NEW forecast or a missing grid archive.
 const e=result.event;
 if(readExpansion&&e?.currentVerified&&!e.currentConflict&&!e.originalConflict&&!e.originalEnd&&!e.originalOutlook&&!result.originalRegionalOutlook&&!activeAccessRefused){
  const current=features.filter(f=>stormAlertSource(f?.properties,null)===e.source&&stormDate(f.properties.sent)===e.sent);
  if(current.length===1&&expansionReferences(current[0],e)?.length){
   try{
    let mapping=result.pointZoneMapping;
    if(!mapping&&lookupZone)mapping=await lookupZone(s);
    if(!mapping){const source='https://api.weather.gov/points/'+point,v=verifiedPointZone(await fetchJSON(source),s);mapping={zone:v.zone,source,checkedAt:stormISO(now),cached:false};}
    if(mapping.cached||mapping.source!=='https://api.weather.gov/points/'+point||mapping.checkedAt!==stormISO(now)||!expansionZone.test(mapping.zone))result.zoneExpansionCheck={state:'point-zone-unverified'};
    else{
     const {outlook,...receipt}=await zoneExpansionEvidence(current[0],e,mapping.zone,readExpansion,now);
     result.zoneExpansionCheck={...receipt,pointSource:mapping.source,zone:mapping.zone,checkedAt:mapping.checkedAt};
     if(outlook)result.zoneExpansionOutlook=outlook;
    }
   }catch{result.zoneExpansionCheck={state:'point-zone-unverified'};}
  }
 }
 return result;
}

export async function stormDiscussion(office,fetchJSON,now){
 const source='https://forecast.weather.gov/product.php?site='+office+'&issuedby='+office+'&product=AFD&format=CI&version=1&glossary=0';
 const empty={office,source,summary:'',outlook:'',travel:[],travelCaution:null,later:[],productSource:null,issuedAt:null,checkedAt:stormISO(now),unavailable:true,stale:true};
 try{
  const p=await fetchJSON('https://api.weather.gov/products/types/AFD/locations/'+office+'/latest');
  const issuedAt=stormDate(p?.issuanceTime);
  if(!issuedAt||Date.parse(issuedAt)>now+300000||p.productCode!=='AFD'||p.issuingOffice!=='K'+office||typeof p.productText!=='string')return empty;
  // Forecast offices sometimes append yesterday's key messages beneath today's
  // update. Never extract an old section under the new issuance timestamp.
  const text=p.productText.replace(/\r/g,'').split(/^\.(?:PREV(?:IOUS)?|PRIOR) DISCUSSION\b/im)[0];
  const parts=text.split(/^\.(KEY MESSAGES|SYNOPSIS|UPDATE|DISCUSSION|SHORT TERM|LONG TERM)\.{2,}/im);
  const sectionFor=name=>{
   const i=parts.findIndex((value,index)=>index%2===1&&value.toUpperCase()===name);
   return i<0?'':parts[i+1].split(/^&&|^\.[A-Z]|^\$\$/m)[0].trim();
  };
  const section=['KEY MESSAGES','SYNOPSIS','UPDATE','DISCUSSION','SHORT TERM'].map(sectionFor).find(Boolean);
  const raw=stormText(section,12000).replace(/^[*-]\s*/,'');
  // With long-form updates preserve complete NWS sentences about the Sierra or
  // mountain snow, rather than clipping the first paragraph about valley weather.
  const sentences=raw.split(/(?<=[.!?])\s+(?=[A-Z])/);
  const local=office==='MTR'?sentences.filter(line=>/North Bay|Solano|Vallejo|fog|flood|wind|visibility/i.test(line)):sentences.filter(line=>/\b(?:Sierra|Tahoe|Truckee|Donner|mountain(?:s|ous)?|snowfall|snow levels|snow showers|snow rates|snow accumulations)\b/i.test(line));
  const summary=raw.length<=1000?raw:stormText((local.length?local:sentences).slice(0,6).join(' '),1250);
  // Use a regional probability passage only when the office published one;
  // never attach these probabilities to individual resort grids.
  const probability=text.match(/^\s*Snow Probabilities:\s*\n((?:[ \t]*[*-][^\n]*\n?)+)/im)?.[1];
  const outlook=probability?.split('\n').filter(line=>/Tahoe|Sierra|passes|crest/i.test(line)&&/%/.test(line)).map(line=>line.replace(/^\s*[*-]\s*/,'' )).join(' · ')||'';
  // Preserve meaningful travel qualifications and the published later
  // outlook from the SAME issuance, not just its headline key messages.
  // Output complete paragraphs/sentences, never computed route guidance.
  const paragraphs=value=>value.split(/\n\s*\n/).map(v=>stormText(v,4000).replace(/^\s*[*-]\s*/,'' )).filter(Boolean);
  const complete=(value,max=800)=>{
   if(value.length<=max)return value;
   const end=[...value.matchAll(/[.!?](?=\s|$)/g)].filter(m=>m.index<max).at(-1);
   return end?value.slice(0,end.index+1):'';
  };
  const short=[sectionFor('UPDATE'),sectionFor('DISCUSSION'),sectionFor('SHORT TERM')].filter(Boolean).flatMap(paragraphs);
  const travelMatch=office==='MTR'?/North Bay|San Pablo Bay|Vallejo|Solano|Sacramento|Bay Area/i: /Sierra|Tahoe|Donner|Echo Summit|mountain travel|I-80|(?:Highway|Hwy|US-) ?50|Reno|Carson|travel window/i;
  const hazard=/travel|snow rates?|snowfall|blizzard|near.zero|visibility|gust|wind|flood|ice|freez|hail/i;
  const travel=short.filter(v=>travelMatch.test(v)&&hazard.test(v)).sort((a,b)=>{
   const rank=v=>/not offer much of a travel window|mountain travel|travel.*(?:hazard|discourag|avoid|impossible)|I-80|Hwy 50|North Bay.*(?:flood|hail)/i.test(v)?1:0;
   return rank(b)-rank(a);
  }).slice(0,2).map(v=>complete(v)).filter(Boolean);
  const travelCaution=travel.join(' ').split(/(?<=[.!?])\s+(?=[A-Z])/).find(v=>/not offer much of a travel window|travel.*(?:highly discouraged|should be avoided|remain severely hazardous|extremely difficult|impossible)/i.test(v)&&v.length<=350)||null;
  const discussion=sectionFor('DISCUSSION');
  const laterHeading=discussion.match(/(?:^|\n)(?:\.{3}[^\n]*(?:Weekend and Beyond|Long Term|Next Week)[^\n]*\.{3}|But Wait[^\n]*There's More:)[^\S\n]*\n/i);
  const laterText=sectionFor('LONG TERM')||(laterHeading?discussion.slice(laterHeading.index+laterHeading[0].length):'');
  const laterCandidates=laterText?paragraphs(laterText.split(/(?:^|\n)From the previous forecaster:/i)[0]):short.filter(v=>/next storm|another storm|next week|long.range outlook|weekend.*(?:system|storm|snow|rain)/i.test(v));
  const later=laterCandidates.filter(v=>/storm|snow|rain|precipitation|wet pattern|wind|flood/i.test(v)).slice(0,2).map(v=>complete(v)).filter(Boolean);
  const productSource=/^[a-f0-9-]{36}$/i.test(p.id||'')?'https://api.weather.gov/products/'+p.id:null;
  return {...empty,issuedAt,summary,outlook:stormText(outlook,500),travel,travelCaution,later,productSource,stale:now-Date.parse(issuedAt)>18*STORM_HOUR,unavailable:!summary};
 }catch{return empty}
}

// A current advisory can outrank tomorrow's warning at just some of the points.
// Match the warning separately, never changing the event used for storm history.
function sharedWarning(reports,grids){
 const candidates=reports.flatMap(r=>r.alerts.filter(a=>a.startVerified===true&&(!r.alertsUnavailable||a.currentVerified===true)&&!r.events.some(x=>x.event.id===a.operationalId&&x.event.currentConflict)&&
  /^(?:Blizzard|Winter Storm) Warning$/i.test(a.event)).map(a=>({id:r.id,...a})));
 // Check each distinct onset for the widest resort coverage. Never span two
 // non-overlapping warnings or count a point twice for a duplicate bulletin.
 candidates.sort((a,b)=>Date.parse(a.sent)-Date.parse(b.sent));
 let group=[];
 for(const a of [...candidates].sort((a,b)=>Date.parse(a.onset)-Date.parse(b.onset))){
  const matches=new Map();
  for(const b of candidates){
   if(b.event===a.event&&b.onset<=a.onset&&a.onset<b.ends)matches.set(b.id,b);
  }
  if(matches.size>group.length)group=[...matches.values()];
 }
 if(group.length<2)return null;
 const start=Math.max(...group.map(a=>Date.parse(a.onset))),end=Math.min(...group.map(a=>Date.parse(a.ends)));
 const partial=group.some(a=>Date.parse(a.onset)!==start||Date.parse(a.ends)!==end);
 if(!partial&&group.every(a=>{
  const e=reports.find(r=>r.id===a.id).event;
  return e?.event===a.event&&e.start===a.onset&&e.end===a.ends;
 }))return null;
 const rows=group.map(a=>{
  const r=reports.find(r=>r.id===a.id);
  const {inches}=exactStormAmount(stormBuckets(grids.get(a.id),r.stale),start,end);
  return {id:a.id,start:a.onset,end:a.ends,source:a.source,inches};
 });
 return {event:group[0].event,start:stormISO(start),end:stormISO(end),partial,rows,
  expires:stormISO(Math.min(...group.map(a=>Date.parse(a.expires))))};
}

// Wind and snow level are states, not accumulations. Only display a complete
// provider interval containing the check time, with its own boundaries.
function stormCondition(metric,scale,now){
 const multiplier=scale[metric?.uom];
 if(!Number.isFinite(multiplier)||!Array.isArray(metric?.values))return null;
 const intervals=metric.values.map(snowfallInterval);
 if(intervals.some(r=>!r||!Number.isFinite(new Date(r.end).getTime())))return null;
 const rows=intervals.filter(r=>r.start<=now&&now<r.end);
 if(rows.length!==1||!Number.isFinite(rows[0].value))return null;
 const {start,end,value}=rows[0];
 return {start:stormISO(start),end:stormISO(end),value:Math.round(value*multiplier)};
}

export async function fetchStormBrief(fetchJSON,now=Date.now(),locations=SNOW_FORECAST_GRIDS,includeDiscussions=true,fetchText=null,lookupOriginal=null,lookupZone=null){
 const grids=new Map(),bulletins=new Map(),readExpansion=expansionReader(fetchJSON);
 const readBulletin=fetchText?url=>{if(!bulletins.has(url))bulletins.set(url,Promise.resolve().then(()=>fetchText(url)));return bulletins.get(url)}:null;
 const [reports,discussions]=await Promise.all([
  Promise.all(locations.map(async s=>{
   const source='https://api.weather.gov/gridpoints/'+s.office+'/'+s.x+','+s.y;
   const pointSource='https://forecast.weather.gov/MapClick.php?lat='+s.lat+'&lon='+s.lon;
   const [rawFeature,alerts,pointFeature]=await Promise.all([
    Promise.resolve().then(()=>fetchJSON(source)).catch(()=>null),
    stormAlerts(s,fetchJSON,now,readBulletin,lookupOriginal,lookupZone,readExpansion),
    Promise.resolve().then(()=>fetchJSON(source+'/forecast')).catch(()=>null)
   ]);
   const raw=rawFeature?.properties,point=pointFeature?.properties;
   const mismatched=raw&&((raw.gridId!=null&&raw.gridId!==s.office)||(raw.gridX!=null&&raw.gridX!==s.x)||(raw.gridY!=null&&raw.gridY!==s.y));
   const p=mismatched?null:raw;
   grids.set(s.id,p);
   const gridPointSource=gridForecastPage(rawFeature,s);
   const snowRanges={...publishedSnowRanges(point,now),source:source+'/forecast',gridPointSource:gridForecastPage(pointFeature,s)};
   // Publish individual point periods even if a continuation lacks its original
   // onset. Only a verified event can receive a sum of those periods.
   snowRanges.eventRange=alerts.event?.startVerified===true&&!alerts.event.currentConflict?sumPublishedSnowRanges(snowRanges,alerts.event.start,alerts.event.end):null;
   const forecast=stormWindows(p,alerts.event?.currentConflict?null:alerts.event,now);
   // A last stated end is a historical forecast cutoff, NOT an active
   // warning. A fresh grid may still describe snow through that cutoff.
   const prior=alerts.priorSnowWarnings||[],ends=new Set(prior.map(x=>x.ends));
   const historicalEnd=prior.length&&ends.size===1&&prior.every(x=>/^https:\/\/api\.weather\.gov\/alerts\/urn:oid:[\w.-]+$/.test(x.source)||['REV','STO'].includes(x.bulletinOffice)&&x.source===winterBulletinURL(x.bulletinOffice)&&x.zone?.endsWith('/'+alerts.textBulletinCheck?.zone))?prior[0].ends:null;
   const historical=!alerts.event&&historicalEnd?stormWindows(p,{start:stormISO(now),end:historicalEnd,startVerified:false},now):null;
   const priorProjection=historical?{end:historicalEnd,sources:prior.map(x=>x.source),remaining:historical.remaining,remainingComplete:historical.remainingComplete,currentStatus:'unverified'}:null;
   const events=alerts.events.map(event=>{
    const start=Date.parse(event.start),end=Date.parse(event.end);
    const rows=stormBuckets(p,forecast.stale);
    const full=event.startVerified?exactStormAmount(rows,start,end):null;
    const remaining=event.startVerified?exactStormAmount(rows,Math.max(start,now),end):null;
    const eventRange=event.startVerified?sumPublishedSnowRanges(snowRanges,event.start,event.end):null;
    // Preserve the pre-onset forecast's exact cumulative amounts, using
    // whole provider intervals only. These are not observed snowfall.
    const originalPrefixes=[],originalIntervals=[];
    // An EXT/EXA/EXB can change the warning window before the first capture.
    // Use the independently verified NEW boundaries, never the revised end
    // or a later grid issue. Keep this original separate from the revision.
    const originStart=nwsRangeTime(event.originalStart),originEnd=nwsRangeTime(event.originalEnd);
    const originalFull=event.startVerified&&!event.currentConflict&&!event.originalConflict&&event.originalSource&&
      nwsRangeTime(p?.updateTime)<=originStart?exactStormAmount(rows,originStart,originEnd):null;
    if(Number.isFinite(originalFull?.inches)){
     let cursor=originStart,total=0;
     for(const row of rows){
      if(row.end<=originStart)continue;
      if(row.start!==cursor||row.end>originEnd||!Number.isFinite(row.inches)||row.inches<0)break;
      originalIntervals.push({start:stormISO(row.start),end:stormISO(row.end),inches:row.inches});
      cursor=row.end;total+=row.inches;
      if(cursor<originEnd)originalPrefixes.push({start:originalFull.start,end:stormISO(cursor),inches:stormRound(total)});
      if(cursor===originEnd)break;
     }
    }
    return {event,full:event.currentConflict?null:full,remaining:event.currentConflict?null:remaining,eventRange:event.currentConflict?null:eventRange,originalFull:Number.isFinite(originalFull?.inches)?originalFull:null,originalPrefixes,originalIntervals};
   });
   const gust=forecast.stale?null:stormCondition(p?.windGust,{'wmoUnit:km_h-1':1/1.609344,'wmoUnit:m_s-1':2.236936,'wmoUnit:mi_h-1':1},now);
   const snowLevel=forecast.stale?null:stormCondition(p?.snowLevel,{'wmoUnit:m':1/0.3048,'wmoUnit:ft':1},now);
   return {...s,source,pointSource,gridPointSource,snowRanges,unavailable:!p?.snowfallAmount,...alerts,...forecast,event:alerts.event,priorProjection,events,gust,snowLevel,skiOutlook:skiOutlookGrid(p,now,forecast.stale)};
  })),
  includeDiscussions?Promise.all(['REV','STO','MTR'].map(office=>stormDiscussion(office,fetchJSON,now))):[]
 ]);
 return {reports,discussions,retrievedAt:stormISO(now),sharedWarning:sharedWarning(reports,grids)};
}

// RSS source provenance is independent of the measurement time. Only accepted
// official dated articles enter these records; never infer per-mountain totals.
function palBlogEntries(xml,category,now){
 const field=(item,tag)=>String(item.split('<'+tag+'>')[1]?.split('</'+tag+'>')[0]||'')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]+>/g,' ')
  .replace(/&#8211;|&ndash;/g,'–').replace(/&#8217;|&rsquo;/g,'’').replace(/&amp;/g,'&').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
 return [...String(xml||'').matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(([,item])=>{
  const title=field(item,'title').slice(0,140),source=field(item,'link'),date=Date.parse(field(item,'pubDate'));
  if(!source.startsWith('https://blog.palisadestahoe.com/'+category+'/')||!/^https:\/\/blog\.palisadestahoe\.com\/(weather|operations)\/[a-z0-9-]+\/$/.test(source)||!title||!Number.isFinite(date)||date>now+300000)return null;
  return {title,source,issuedAt:stormISO(date),text:field(item,'content:encoded')};
 }).filter(Boolean).sort((a,b)=>b.issuedAt.localeCompare(a.issuedAt));
}
function sameMorningPT(issuedAt,hour,weekday){
 const format=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',weekday:'long',hour:'numeric',hourCycle:'h23',timeZoneName:'shortOffset'});
 const parts=t=>Object.fromEntries(format.formatToParts(new Date(t)).map(x=>[x.type,x.value]));
 const p=parts(issuedAt),h=Number(hour)%12;
 if(p.weekday.toLowerCase()!==weekday.toLowerCase()||Number(hour)<1||Number(hour)>12)return null;
 const offset=Number(p.timeZoneName.replace('GMT',''));
 const observed=Date.UTC(+p.year,+p.month-1,+p.day,h)-offset*STORM_HOUR;
 const check=parts(observed);
 return observed<=Date.parse(issuedAt)&&check.day===p.day&&+check.hour===h?stormISO(observed):null;
}
function palNarrativeObservation(text,issuedAt,source){
 const rows=[...text.matchAll(/The storm dropped another (\d{1,3}) inches on the upper mountain and (\d{1,3}) inches near the base in the past 24 hours as of (\d{1,2}) AM (Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday) morning\. That brings the storm total to (\d{1,3}) inches/gi)];
 const m=rows.length===1?rows[0]:null,observedAt=m?sameMorningPT(issuedAt,m[3],m[4]):null;
 if(!observedAt||+m[5]<+m[1])return null;
 return {observedAt,windowStart:stormISO(Date.parse(observedAt)-STORM_DAY),upper24:+m[1],base24:+m[2],storm:+m[5],source,scope:'Resort weather blog; individual area and stake unspecified'};
}
export function palisadesOperationsForecastRSS(xml,now=Date.now()){
 for(const e of palBlogEntries(xml,'operations',now)){
  if(now-Date.parse(e.issuedAt)>7*STORM_DAY)continue;
  const rows=[...e.text.matchAll(/Potential Snowfall Totals \(([^)]{3,40})\): Base: (\d{1,2}(?:\.\d+)?)[-–](\d{1,2}(?:\.\d+)?) feet Mid-Mountain: (\d{1,2}(?:\.\d+)?)[-–](\d{1,2}(?:\.\d+)?) feet Upper Mountain: (\d{1,2}(?:\.\d+)?)[-–](\d{1,2}(?:\.\d+)?) feet/gi)];
  if(rows.length!==1)continue;
  const r=rows[0],tiers=[2,4,6].map(i=>[+r[i]*12,+r[i+1]*12]);
  if(tiers.every(([lo,hi])=>lo<=hi))return {title:e.title,source:e.source,issuedAt:e.issuedAt,window:r[1],tiers};
 }
 return null;
}

// First-party commentary is a dated forecast for both Palisades mountains.
// Never use the forecast to populate either resort's snow measurements.
export function palisadesWeatherRSS(xml,now=Date.now()){
 const e=palBlogEntries(xml,'weather',now)[0];
 if(!e)return null;
 const {title,source,text,issuedAt}=e,date=Date.parse(issuedAt);
 // Accept the published three-tier sentence as a unit. Reject varying
 // periods, precipitation inches, model examples and isolated tier amounts.
 const matches=[...text.matchAll(/Storm totals by ((?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)(?: morning| afternoon| evening| night)?) could be (?:around )?(\d{1,3})[-–](\d{1,3}) inches at the base(?: \([^)]{1,30}\))?, (\d{1,3})[-–](\d{1,3}) inches near mid-mountain(?: \([^)]{1,30}\))?, and (\d{1,3})[-–](\d{1,3}) inches up top(?: \([^)]{1,30}\))?\./gi)];
 const m=matches.length===1?matches[0]:null;
 const tiers=m?[2,4,6].map(i=>[Number(m[i]),Number(m[i+1])]):[];
 // Additional snowfall conditional on a later storm is a different window
 // from cumulative storm totals. Keep the author's conditional wording.
 const conditional=[...text.matchAll(/(If the [^.]{1,120}?), we could see additional snowfall of around (\d{1,3})[-–](\d{1,3}) inches near the base ([^,.]{1,100}), (\d{1,3})[-–](\d{1,3}) inches near mid-mountain, and (\d{1,3})[-–](\d{1,3}) inches up top by ((?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)(?: morning| afternoon| evening| night)?)/gi)];
 const c=conditional.length===1?conditional[0]:null,extra=c?[2,5,7].map(i=>[Number(c[i]),Number(c[i+1])]):[];
 const projection=m&&tiers.every(([lo,hi])=>lo<=hi)?{through:m[1],tiers,kind:'storm-total'}:c&&extra.every(([lo,hi])=>lo<=hi)?{through:c[9],tiers:extra,kind:'additional',condition:c[1],baseWindow:c[4]}:null;
 const observation=text.match(/storm total to (\d{1,3}(?:\.\d+)?) inches and counting/i);
 const stormObserved=observation?{inches:Number(observation[1]),window:'storm-to-date; start time and station unspecified',issuedAt:stormISO(date),source}:null;
 const measured=palNarrativeObservation(text,issuedAt,source);
 // Dec 31: the author reports one elevation-spanning range and a three-day
 // upper-mountain total, not independently named resort stakes. Keep the
 // two published elevation groups intact; neither a mid nor summit value
 // can be inferred from “on the mountain”.
 const rangeRows=[...text.matchAll(/An additional (\d{1,3})[-–](\d{1,3}) inches fell from the base up to the upper mountain in the past 24 hours as of (\d{1,2}) AM (Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday) morning\.[^.]*\. That brings the upper mountain (\d{1,2})-day storm total to [^.]*?\((\d{1,3}) inches\) so far/gi)];
 const rm=rangeRows.length===1?rangeRows[0]:null,rangeAt=rm?sameMorningPT(issuedAt,rm[3],rm[4]):null;
 const measuredRange=rangeAt&&+rm[1]<=+rm[2]&&+rm[5]>0&&+rm[6]>=+rm[2]?{observedAt:rangeAt,windowStart:stormISO(Date.parse(rangeAt)-STORM_DAY),range24:[+rm[1],+rm[2]],stormDays:+rm[5],upperStorm:+rm[6],source,scope:'Shared weather blog; individual area and stake unspecified'}:null;
 const additionalRows=[...text.matchAll(/By ((?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) morning), we could see an additional (\d{1,2})[-–](\d{1,2}) feet of snow near the base, and (\d{1,2})[-–](\d{1,2}) feet on the mountain\./gi)];
 const am=additionalRows.length===1?additionalRows[0]:null;
 const publishedForecasts=[];
 if(am&&+am[2]<=+am[3]&&+am[4]<=+am[5])publishedForecasts.push({kind:'additional',through:am[1],groups:[{label:'Near base',inches:[+am[2]*12,+am[3]*12]},{label:'Mountain (elevation unspecified)',inches:[+am[4]*12,+am[5]*12]}]});
 const nextRows=[...text.matchAll(/New totals by ((?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) morning) could be around (\d{1,3})[-–](\d{1,3}) inches at the base, (\d{1,3})[-–](\d{1,3}) inches near mid-mountain, and (\d{1,3})[-–](\d{1,3}) inches up top\./gi)];
 const nm=nextRows.length===1?nextRows[0]:null;
 if(nm&&/The next storm will drag a front/i.test(text)&&[2,4,6].every(i=>+nm[i]<=+nm[i+1]))publishedForecasts.push({kind:'next-storm',through:nm[1],groups:[2,4,6].map((i,j)=>({label:['Base','Mid','Upper'][j],inches:[+nm[i],+nm[i+1]]}))});

 // The blog explicitly publishes a conditional cumulative total. Keep it as a
 // forecast, not a sum we inferred from potentially mismatched stations.
 const totals=[...text.matchAll(/With (\d{1,3}) inches so far, that would put the storm totals around (\d{1,3})[-–](\d{1,3}) inches/gi)];
 const t=totals.length===1?totals[0]:null;
 const conditionalTotal=t&&measured&&projection?.kind==='additional'&&+t[1]===measured.storm&&+t[2]===measured.storm+projection.tiers[2][0]&&+t[3]===measured.storm+projection.tiers[2][1]?{low:+t[2],high:+t[3],through:projection.through,condition:projection.condition}:null;
 return {title,source,issuedAt,stale:now-date>36*STORM_HOUR,projection,...(stormObserved?{stormObserved}:{}),...(measured?{measured}:{}),...(measuredRange?{measuredRange}:{}),...(publishedForecasts.length?{publishedForecasts}:{}),...(conditionalTotal?{conditionalTotal}:{})};
}

// A strictly named resort and nearby LSR coordinate are required. The
// bulletin can relay a public estimate; it is not the resort stake report.
// Never assign a shared Palisades total to Alpine or Olympic Valley.
const lsrResortNames=[
 ['kirkwood',/^Kirkwood(?: (?:Ski|Mountain) Resort)?$/i,38.685,-120.065],
 ['heavenly',/^Heavenly(?: Ski Resort| Mountain Resort)?$/i,38.929,-119.960],
 ['northstar',/^Northstar(?: California(?: Resort)?| Ski Resort)?$/i,39.274,-120.121],
 ['alpine',/^Alpine Meadows(?: Ski Resort)?$/i,39.164,-120.238],
 ['palisades',/^Palisades(?: Tahoe)? (?:at )?Olympic Valley(?: Ski Resort)?$/i,39.196,-120.235],
 ['rose',/^Mt\.? Rose(?: Ski Tahoe| Ski Resort)?$/i,39.328,-119.885]
];
function namedLSRStorm(remarks,lat,lon,inches){
 const m=remarks.match(/^([A-Za-z. ]{3,55}) measured (\d+(?:\.\d+)?) inches? of (?:snow|snowfall) in (?:the (?:past|last) )?(?:a )?24[- ]hours?(?: period)?, with a storm total of (\d+(?:\.\d+)?) inches?\.(?: |$)/i);
 if(!m||+m[2]!==inches||+m[3]<inches||+m[3]>500)return null;
 const resort=lsrResortNames.find(([,name,y,x])=>name.test(m[1])&&Math.abs(lat-y)<=0.06&&Math.abs(lon-x)<=0.09);
 return resort?{resortId:resort[0],inches:+m[3],sourceLabel:m[1],window:'storm-to-date; exact onset and station unspecified'}:null;
}

// The latest NWS LSR can be for an unrelated event or a prior day. Extract
// timestamped, named nearby snow reports only. No assumption of a 24h window.
export function localSnowReports(product,office,now=Date.now()){
 const source='https://api.weather.gov/products/types/LSR/locations/'+office+'/latest';
 const empty={office,source,unavailable:true,observations:[]};
 const issuedAt=stormDate(product?.issuanceTime);
 if(product?.productCode!=='LSR'||product.issuingOffice!=='K'+office||!issuedAt||Date.parse(issuedAt)>now+300000||typeof product.productText!=='string')return empty;
 const text=product.productText.replace(/\r/g,'');
 const zone=text.match(/\b(?:AM|PM) (P[SD]T)\b/i)?.[1]?.toUpperCase();
 if(!zone)return empty;
 const observations=[],windDamage=[];
 const blocks=text.split(/(?=^\d{4}\s+(?:AM|PM)\s+)/m);
 for(const block of blocks){
  const lines=block.split('\n');
  const damage=/^\d{4}\s+(?:AM|PM)\s+(?:Non-Tstm|Tstm)\s+Wnd\s+Dmg\s+/i.test(lines[0]);
  const first=lines[0].match(/^(\d{2})(\d{2})\s+(AM|PM)\s+(?:Snow|(?:Non-Tstm|Tstm)\s+Wnd\s+Dmg)\s+(.+?)\s+(\d{2}\.\d+)N\s+(\d{3}\.\d+)W\s*$/i);
  const second=damage?lines[1]?.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+.+?\s+(?:CA|NV)\s+(.+?)\s*$/i):lines[1]?.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+([ME])(\d+(?:\.\d+)?)\s+inch(?:es)?\s+.+?\s+(?:CA|NV)\s+(.+?)\s*$/i);
  if(!first||!second||Number(first[1])<1||Number(first[1])>12||Number(first[2])>59)continue;
  const lat=+first[5],lon=-first[6];
  if(lat<38.5||lat>39.75||lon< -120.55||lon> -119.65)continue;
  const hour=Number(first[1])%12+(first[3].toUpperCase()==='PM'?12:0);
  const observedAt=stormDate(second[3]+'-'+second[1]+'-'+second[2]+'T'+String(hour).padStart(2,'0')+':'+first[2]+(zone==='PST'?'-08:00':'-07:00'));
  if(!observedAt||observedAt>issuedAt||Date.parse(observedAt)>now||now-Date.parse(observedAt)>3*STORM_DAY)continue;
  if(damage){
   if(now-Date.parse(observedAt)<=STORM_DAY)windDamage.push({place:stormText(first[4],80),observedAt,provider:stormText(second[4],80),remarks:stormText(lines.slice(2).join(' ').split(/&&|\$\$/)[0],240)});
   continue;
  }
  const elevation=block.match(/Elevation:\s*([\d,]+) feet/i)?.[1];
  const remarks=stormText(lines.slice(2).join(' ').split(/&&|\$\$/)[0].replace(/Elevation:\s*[\d,]+ feet\.?/ig,'').replace(/Observation Site ID:\s*[\w-]+\.?/ig,''),320);
  const inches=Number(second[5]);
  // An LSR's single header magnitude may be only the low end of a range, or
  // a representative value for several named elevations. Keep the narrative.
  const measuredRange=remarks.match(/\bmeasured (\d+(?:\.\d+)?) (?:to|[-–]) (\d+(?:\.\d+)?) inches(?: of (?:snow|snowfall))? in the (?:past|last) 24 hours\b/i);
  const range=measuredRange&&+measuredRange[1]<=inches&&inches<=+measuredRange[2]?{low:+measuredRange[1],high:+measuredRange[2]}:null;
  const namedStorm=namedLSRStorm(remarks,lat,lon,inches);
  const multiStation=/\b\d+(?:\.\d+)? inches at the base\b/i.test(remarks)&&/\b\d+(?:\.\d+)? inches (?:at the )?(?:mid-mountain|summit)\b/i.test(remarks);
  observations.push({place:stormText(first[4],80),stationId:block.match(/Observation Site ID:\s*([\w-]+)/i)?.[1]||null,
   periodHours:namedStorm||/\b24[- ](?:hr|hour) snowfall(?: total)?\b|\b(?:snow|snowfall) in the (?:past|last) 24 hours\b|\b(?:snow was measured|measured \d+(?:\.\d+)?(?: (?:to|[-–]) \d+(?:\.\d+)?) inches(?: of (?:snow|snowfall))?) in the (?:past|last) 24 hours\b/i.test(remarks)?24:null,provider:stormText(second[6],80),observedAt,
   elevationFt:elevation?Number(elevation.replaceAll(',','')):null,inches,...(namedStorm?{namedStorm}:{}),...(range?{range}:{}),...(multiStation?{multiStation:true}:{}),
   estimated:second[4].toUpperCase()==='E',stale:now-Date.parse(observedAt)>STORM_DAY,...(remarks?{remarks}:{})});
 }
 return {office,source:/^[a-f0-9-]{36}$/i.test(product.id)?'https://api.weather.gov/products/'+product.id:source,issuedAt,
  stale:now-Date.parse(issuedAt)>STORM_DAY,unavailable:false,partial:observations.length>80,windDamage,observations:observations.sort((a,b)=>b.observedAt.localeCompare(a.observedAt)).slice(0,80)};
}

// The scheduled receipt checks the most recent official written posts and
// latest LSRs without the foreground's multi-bulletin history fan-out.
// Retrieval and publication clocks remain independent, even on an error.
export async function fetchHourlyStormNarratives(fetchJSON,fetchText,now=Date.now(),clock=Date.now){
 const candidates=[
  ['palisades-weather','https://blog.palisadestahoe.com/category/weather/feed/',fetchText,raw=>palisadesWeatherRSS(raw,now)],
  ['palisades-operations','https://blog.palisadestahoe.com/category/operations/feed/',fetchText,raw=>{
   const latest=palBlogEntries(raw,'operations',now)[0];
   if(!latest)return null;
   const {title,source,issuedAt}=latest;
   return {title,source,issuedAt,stale:now-Date.parse(issuedAt)>STORM_DAY,originalForecast:palisadesOperationsForecastRSS(raw,now)};
  }],
  ...['REV','STO'].map(office=>['lsr-'+office.toLowerCase(),'https://api.weather.gov/products/types/LSR/locations/'+office+'/latest',fetchJSON,raw=>localSnowReports(raw,office,now)])];
 return Promise.all(candidates.map(async ([id,endpoint,fetcher,parse])=>{
  let report=null,state='unavailable';
  try{
   const raw=await fetcher(endpoint);
   if(raw!=null){report=parse(raw);
    state=!report?'no-dated-report':report.unavailable?'unavailable':report.stale?'stale':report.partial?'partial':'reported';}
  }catch{}
  // A dated weather update may not publish a measurement or a numerical
  // forecast. That is successful article retrieval, not measured zero.
  if(id==='palisades-weather'&&state==='reported'&&!report.measured&&!report.measuredRange&&!report.stormObserved&&!report.projection&&!report.publishedForecasts?.length)state='no-snow-values';
  if(id.startsWith('lsr-')&&state==='reported'&&!report.observations?.length&&!report.windDamage?.length)state='no-scoped-observations';
  return {id,endpoint,checkedAt:stormISO(clock()),state,issuedAt:report?.issuedAt||null,source:report?.source||endpoint,report};
 }));
}

export async function stormSources(fetchJSON,fetchText,now){
 const [palisadesWeather,palisadesEarlierForecast,localReports,cocorahs,cssl]=await Promise.all([
  Promise.resolve().then(()=>fetchText('https://blog.palisadestahoe.com/category/weather/feed/')).then(xml=>palisadesWeatherRSS(xml,now)).catch(()=>null),
  Promise.resolve().then(()=>fetchText('https://blog.palisadestahoe.com/category/operations/feed/')).then(xml=>palisadesOperationsForecastRSS(xml,now)).catch(()=>null),
  Promise.all(['REV','STO'].map(office=>recentSnowReports(fetchJSON,office,now))),
  fetchCocorahs(fetchText,now),
  fetchCssl(fetchText,now)
 ]);
 return {palisadesWeather,palisadesEarlierForecast,localReports,cocorahs,cssl};
}

// Local storm bulletins cover many hazards. A later wind report should
// not erase snow observations. Bound fan-out and preserve each issue time.
export async function recentSnowReports(fetchJSON,office,now){
 const url='https://api.weather.gov/products/types/LSR/locations/'+office;
 const get=async path=>{try{return await fetchJSON(path)}catch{return null}};
 const [latest,index]=await Promise.all([get(url+'/latest'),get(url)]);
 const graph=index?.['@graph'];
 const candidates=[...new Set((Array.isArray(graph)?graph:[]).filter(p=>
  p?.productCode==='LSR'&&p.issuingOffice==='K'+office&&p.id!==latest?.id&&
  /^[a-f0-9-]{36}$/i.test(p.id)&&Date.parse(p.issuanceTime)<=now&&Date.parse(p.issuanceTime)>=now-STORM_DAY
 ).sort((a,b)=>Date.parse(b.issuanceTime)-Date.parse(a.issuanceTime)).map(p=>p.id))];
 const ids=candidates.slice(0,4);
 const previous=await Promise.all(ids.map(async id=>{
  const product=await get('https://api.weather.gov/products/'+id);
  return product?.id===id?product:null;
 }));
 const reports=[latest,...previous].map(p=>localSnowReports(p,office,now)).filter(r=>!r.unavailable).sort((a,b)=>b.issuedAt.localeCompare(a.issuedAt));
 const seen=new Map(),observations=[];
 for(const r of reports)for(const v of r.observations){
  const key=JSON.stringify([v.stationId||[v.place,v.provider,v.elevationFt],v.observedAt,v.periodHours]);
  const prior=seen.get(key);
  if(prior){
   if(v.inches!==prior.inches||v.estimated!==prior.estimated||JSON.stringify(v.range)!==JSON.stringify(prior.range)||JSON.stringify(v.namedStorm)!==JSON.stringify(prior.namedStorm)||((v.multiStation||prior.multiStation)&&v.remarks!==prior.remarks)){
    const earlier={inches:v.inches,estimated:v.estimated,issuedAt:r.issuedAt,source:r.source,...(v.range?{range:v.range}:{}),...(v.namedStorm?{namedStorm:v.namedStorm}:{}),...(v.multiStation?{multiStation:true,remarks:v.remarks}:{})};
    if(!prior.revisions?.some(x=>JSON.stringify(x)===JSON.stringify(earlier)))(prior.revisions??=[]).push(earlier);
    if(prior.issuedAt===r.issuedAt)prior.sameIssueConflict=true;
   }
   continue;
  }
  const row={...v,issuedAt:r.issuedAt,source:r.source};
  seen.set(key,row);observations.push(row);
 }
 const damage=new Map();
 for(const r of reports)for(const v of r.windDamage){
  const key=JSON.stringify([v.place,v.observedAt]);
  if(!damage.has(key))damage.set(key,{...v,issuedAt:r.issuedAt,source:r.source});
 }
 return {...(reports[0]||localSnowReports(null,office,now)),partial:!Array.isArray(graph)||reports.length!==1+ids.length||candidates.length>ids.length||reports.some(r=>r.partial)||observations.length>80,
  windDamage:[...damage.values()].sort((a,b)=>b.observedAt.localeCompare(a.observedAt)).slice(0,12),
  observations:observations.sort((a,b)=>b.observedAt.localeCompare(a.observedAt)).slice(0,80)};
}
