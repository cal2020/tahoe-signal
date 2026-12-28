import {nwsRangeTime,publishedSnowRanges,sumPublishedSnowRanges} from './forecast-ranges.js';
// Read-only public NWS data. No subscriptions, local observations or database access.
import {SNOW_FORECAST_GRIDS,snowfallInterval,quantitativeSnowfallWindows} from './observations.js';

const STORM_HOUR=3600000, STORM_DAY=24*STORM_HOUR;
const stormISO=ms=>new Date(ms).toISOString();
const stormRound=n=>Math.round(n*10)/10;
const stormDate=s=>{const t=nwsRangeTime(s);return Number.isFinite(t)?stormISO(t):null};
const stormText=(s,max)=>typeof s==='string'?s.replace(/\s+/g,' ').trim().slice(0,max):'';

function stormBuckets(properties,stale){
 const snow=properties?.snowfallAmount;
 const divisor=new Map([['wmoUnit:mm',25.4],['wmoUnit:cm',2.54],['wmoUnit:m',0.0254],['wmoUnit:in',1]]).get(snow?.uom);
 if(stale||!divisor||!Array.isArray(snow.values))return [];
 const rows=snow.values.map(snowfallInterval).filter(r=>r&&Number.isFinite(+new Date(r.end))).sort((a,b)=>a.start-b.start);
 // Suppress both sides of an overlap, even if one of them is outside a requested window.
 let latestEnd=-Infinity;
 return rows.map(({start,end,value},i)=>{
  const overlap=start<latestEnd||rows[i+1]?.start<end;
  latestEnd=Math.max(latestEnd,end);
  return {start,end,inches:overlap||value===null?null:value/divisor};
 });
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
  return {start:stormISO(start),end:stormISO(end),inches:cursor===end?stormRound(total):null};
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
 const verified=event?.startVerified!==false;
 return {...base,intervals,event,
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
async function stormAlerts(s,fetchJSON,now){
 const point=s.lat+','+s.lon;
 const alertsSource='https://api.weather.gov/alerts/active?point='+point;
 const result={alertsSource,alerts:[],alertsUnavailable:false,event:null};
 try{
  const data=await fetchJSON(alertsSource);
  if(!Array.isArray(data?.features))throw Error('Bad alerts response');
  for(const feature of data.features){
   const p=feature?.properties;
   if(!p||p.status&&p.status!=='Actual'||/^(?:Cancel|Error|Ack)$/.test(p.messageType))continue;
   if(!/winter|snow|blizzard|ice storm|high wind|avalanche|freezing rain/i.test(p.event))continue;
   const sent=stormDate(p.sent),explicitOnset=stormDate(p.onset),onset=explicitOnset||stormDate(p.effective),expires=stormDate(p.expires),end=stormDate(p.ends);
   if(!expires||!sent||Date.parse(sent)>now+300000){result.alertsUnavailable=true;continue}
   if(Date.parse(expires)<=now||end&&Date.parse(end)<=now)continue;
   const source=stormAlertSource(p,alertsSource);
   const alert={event:stormText(p.event,100),headline:stormText(p.headline,500),source,
    sent,onset,ends:end,expires,description:stormText(p.description,4000),area:stormText(p.areaDesc,500)};
   result.alerts.push(alert);
   // Expiration of a bulletin is not necessarily the end of the weather event.
   if(!stormSnowEvent.test(alert.event)||!onset||!end||Date.parse(onset)>=Date.parse(end))continue;
   const vtec=stormIdentity(p);
   // Prefer the current snow event over a future watch, and a warning over an advisory.
   const rank=(Date.parse(onset)<=now?4:0)+(/Warning$/i.test(alert.event)?3:/Advisory$/i.test(alert.event)?2:1);
   // CAP effective is the bulletin time. It cannot verify the storm onset.
   const startVerified=!!explicitOnset&&(vtec?vtec.knownStart||vtec.action==='NEW':p.messageType!=='Update'||Date.parse(onset)>Date.parse(sent));
   alert.startVerified=startVerified;
   if(result.event&&rank<=result.event.rank)continue;
   result.event={event:alert.event,start:onset,end,source,sent,rank,startVerified,
    id:vtec?.code||[s.id,alert.event,onset].join(':'),originalEnd:startVerified&&(vtec?vtec.action==='NEW':p.messageType==='Alert')?end:null};
  }
 }catch{return {...result,alertsUnavailable:true}}
 const current=result.event;
 if(!current)return result;
 delete current.rank;
 if(current.originalEnd){
  current.originalStart=current.start;
  current.originalSent=current.sent;
  current.originalSource=current.source;
 }
 // CAP continuations often use the latest bulletin time as onset. Only restore
 // the original period from the same operational event code at this exact point.
 if(!current.originalEnd&&/^[A-Z]{4}\.[A-Z]{2}\.[A-Z]\.\d{4}$/.test(current.id)){
  const historySource='https://api.weather.gov/alerts?point='+point+'&event='+encodeURIComponent(current.event)+'&limit=20';
  try{
   const prior=await fetchJSON(historySource);
   const origin=prior.features.map(x=>x.properties).find(p=>{
    const m=stormIdentity(p);
    return m?.code===current.id&&m.action==='NEW'&&(!p.status||p.status==='Actual')&&
     p.event===current.event&&nwsRangeTime(p.sent)<=Date.parse(current.sent)&&nwsRangeTime(p.onset)<nwsRangeTime(p.ends);
   });
   if(origin){
    current.originalStart=stormDate(origin.onset);
    current.originalEnd=stormDate(origin.ends);
    current.originalSent=stormDate(origin.sent);
    current.originalSource=stormAlertSource(origin,historySource);
    if(!current.startVerified&&Date.parse(origin.onset)<=Date.parse(current.start)){
     current.start=current.originalStart;
     current.startVerified=true;
    }
   }
  }catch{} // Preserve the active report even if the separate history request failed.
 }
 return result;
}

async function stormDiscussion(office,fetchJSON,now){
 const source='https://forecast.weather.gov/product.php?site='+office+'&issuedby='+office+'&product=AFD&format=CI&version=1&glossary=0';
 const empty={office,source,summary:'',outlook:'',issuedAt:null,unavailable:true,stale:true};
 try{
  const p=await fetchJSON('https://api.weather.gov/products/types/AFD/locations/'+office+'/latest');
  const issuedAt=stormDate(p?.issuanceTime);
  if(!issuedAt||Date.parse(issuedAt)>now+300000||p.productCode!=='AFD'||p.issuingOffice!=='K'+office||typeof p.productText!=='string')return empty;
  // Forecast offices sometimes append yesterday's key messages beneath today's
  // update. Never extract an old section under the new issuance timestamp.
  const text=p.productText.replace(/\r/g,'').split(/^\.(?:PREV(?:IOUS)?|PRIOR) DISCUSSION\b/im)[0];
  const parts=text.split(/^\.(KEY MESSAGES|SYNOPSIS|UPDATE|DISCUSSION|SHORT TERM)\.{2,}/im);
  const section=['KEY MESSAGES','SYNOPSIS','UPDATE','DISCUSSION','SHORT TERM'].map(name=>{
   const i=parts.findIndex((value,index)=>index%2===1&&value.toUpperCase()===name);
   return i<0?'':parts[i+1].split(/^&&|^\.[A-Z]|^\$\$/m)[0].trim();
  }).find(Boolean);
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
  return {...empty,issuedAt,summary,outlook:stormText(outlook,500),stale:now-Date.parse(issuedAt)>18*STORM_HOUR,unavailable:!summary};
 }catch{return empty}
}

// A current advisory can outrank tomorrow's warning at just some of the points.
// Match the warning separately, never changing the event used for storm history.
function sharedWarning(reports,grids){
 const candidates=reports.flatMap(r=>r.alerts.filter(a=>a.startVerified===true&&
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

export async function fetchStormBrief(fetchJSON,now=Date.now()){
 const grids=new Map();
 const [reports,discussions]=await Promise.all([
  Promise.all(SNOW_FORECAST_GRIDS.map(async s=>{
   const source='https://api.weather.gov/gridpoints/'+s.office+'/'+s.x+','+s.y;
   const pointSource='https://forecast.weather.gov/MapClick.php?lat='+s.lat+'&lon='+s.lon;
   const [p,alerts,point]=await Promise.all([
    Promise.resolve().then(()=>fetchJSON(source)).then(data=>data?.properties).catch(()=>null),
    stormAlerts(s,fetchJSON,now),
    Promise.resolve().then(()=>fetchJSON(source+'/forecast')).then(data=>data?.properties).catch(()=>null)
   ]);
   grids.set(s.id,p);
   const snowRanges={...publishedSnowRanges(point,now),source:source+'/forecast'};
   // Publish individual point periods even if a continuation lacks its original
   // onset. Only a verified event can receive a sum of those periods.
   snowRanges.eventRange=alerts.event?.startVerified===true?sumPublishedSnowRanges(snowRanges,alerts.event.start,alerts.event.end):null;
   return {...s,source,pointSource,snowRanges,unavailable:!p?.snowfallAmount,...alerts,...stormWindows(p,alerts.event,now)};
  })),
  Promise.all(['REV','STO','MTR'].map(office=>stormDiscussion(office,fetchJSON,now)))
 ]);
 return {reports,discussions,retrievedAt:stormISO(now),sharedWarning:sharedWarning(reports,grids)};
}
