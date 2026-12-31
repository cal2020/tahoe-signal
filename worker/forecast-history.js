import {SNOW_FORECAST_GRIDS} from './observations.js';
import {fetchStormBrief,stormSources,stormDiscussion} from './storms.js';
import {nwsRangeTime,comparableSnowRanges} from './forecast-ranges.js';

// NWS /points response grid IDs at the representative coordinates. A grid's
// elevation comes from the current response. It is not a physical summit height.
// Two target locations can fall in one cell; retain separate point alerts.
const forecastLocations={
 kirkwood:[[38.685,-120.065,'STO',91,63],[38.677,-120.069,'STO',91,63]],
 heavenly:[[38.929,-119.960,'REV',35,81],[38.931,-119.916,'REV',36,80]],
 northstar:[[39.274,-120.121,'REV',32,97],[39.257,-120.130,'REV',32,96]],
 alpine:[[39.164,-120.238,'REV',27,93],[39.154,-120.239,'REV',27,92]],
 palisades:[[39.196,-120.235,'REV',28,94],[39.190,-120.251,'STO',89,87]],
 rose:[[39.328,-119.885,'REV',41,98],[39.320,-119.886,'REV',41,97]]
};
const forecastBands=['base','mid','upper'];
export function forecastPoints(band){
 const index=forecastBands.indexOf(band);
 if(index<0)throw Error('Unknown forecast elevation');
 return SNOW_FORECAST_GRIDS.map(s=>{
  const [lat,lon,office,x,y]=forecastLocations[s.id][index]||[s.lat,s.lon,s.office,s.x,s.y];
  return {...s,lat,lon,office,x,y,band};
 });
}

const forecastGridKey=r=>[r.office,r.x,r.y,r.gridElevationFt].join('/');
const forecastScope=r=>'forecast:'+r.id+':'+r.band+':'+forecastGridKey(r)+':';
const forecastExact=w=>Number.isFinite(w?.inches)&&w.inches>=0&&nwsRangeTime(w.start)<nwsRangeTime(w.end);
const forecastEqual=(a,b)=>a.start===b.start&&a.end===b.end;

function forecastCaptures(r){
 if(r.stale||r.unavailable||!(r.gridElevationFt>0)||!Number.isFinite(nwsRangeTime(r.issuedAt)))return [];
 const issue=new Date(r.issuedAt).toISOString(),key=forecastGridKey(r);
 const captures=[];
 for(const {event,full,remaining,eventRange} of r.events.length?r.events:[{}]){
  // Each alert keeps its own verified bounds, even while the UI leads with a
  // different alert. Do not convert a late first observation into an original.
  const windows=[full,remaining,...(event===r.event?[r.fullComplete,r.remainingComplete,r.afterAlert]:[]),
   r.next24,r.complete24,r.days2to7,r.nextStorm,...r.dailyWindows].filter(forecastExact)
   .filter((w,i,all)=>all.findIndex(other=>forecastEqual(w,other))===i)
   .map(({start,end,inches})=>({start,end,inches}));
  if(!windows.length)continue;
  const isOriginal=event?.startVerified&&forecastExact(full)&&forecastEqual(event,full)&&
   event.originalStart===event.start&&event.originalEnd===event.end&&Date.parse(issue)<=Date.parse(event.start);
  const entry={id:r.id,band:r.band,key,issue,eventId:event?.id||null,eventName:event?.event||null,
   start:event?.startVerified?event.start:null,end:event?.end||null,windows,
   source:r.source,alertSource:event?.source||null,
   original:isOriginal?full:null,range:eventRange||null};
  captures.push(entry);
 }
 return captures;
}

// Only server-fetched public forecasts enter the ledger. An issue row is
// immutable, so concurrent readers and a slower scheduled fetch cannot replace
// a newer forecast. The first complete forecast has its own durable key.
async function forecastArchive(db,brief){
 const writes=[],queries=[],owners=[];
 for(const r of brief.reports){
  r.history=[];
  if(!db||!Number.isFinite(r.gridElevationFt)||r.gridElevationFt<=0)continue;
  const scope=forecastScope(r);
  for(const e of forecastCaptures(r)){
   const suffix=[e.start,e.end,e.eventId].join('|'),record=JSON.stringify(e);
   writes.push(db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)')
    .bind(scope+'issue:'+e.issue+'|'+suffix,record,brief.retrievedAt));
   if(e.original)writes.push(db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
    ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed
    WHERE json_extract(excluded.payload,'$.issue')<json_extract(evidence_cache.payload,'$.issue')`)
    .bind(scope+'original:'+suffix,record,brief.retrievedAt));
  }
  // Match the 45-day device horizon, pruning by ISO issue date or alert
  // onset during rotation. Never evict a long-running event until it ends.
  if(brief.reports.length===1){
   const horizon=new Date(Date.parse(brief.retrievedAt)-45*86400000).toISOString();
   for(const kind of ['issue:','original:']){
    const prefix=scope+kind;
    writes.push(db.prepare(`DELETE FROM evidence_cache WHERE cache_key IN (
     SELECT cache_key FROM evidence_cache WHERE cache_key>=? AND cache_key<?
      AND coalesce(json_extract(payload,'$.end'),'')<? LIMIT 50)`)
     .bind(prefix,prefix+horizon,brief.retrievedAt));
   }
  }
  // Bounded primary-key reads. Never scan the entire shared cache.
  // Keep ended storms visible on a fresh device after newer issues rotate
  // out their first forecast. Two bounded index ranges share one DB call.
  const horizon=new Date(Date.parse(brief.retrievedAt)-45*86400000).toISOString();
  queries.push(db.prepare(`SELECT * FROM (
    SELECT payload,observed FROM evidence_cache WHERE cache_key>=? AND cache_key<? ORDER BY cache_key DESC LIMIT 12
   ) UNION ALL SELECT * FROM (
    SELECT payload,observed FROM evidence_cache WHERE cache_key>=? AND cache_key<? ORDER BY cache_key DESC LIMIT 12
   )`).bind(scope+'issue:',scope+'issue;',scope+'original:'+horizon,scope+'original;'));
  owners.push(r);
  for(const {event} of r.events){
   if(!event.startVerified)continue;
   const suffix=[event.originalStart||event.start,event.originalEnd||event.end,event.id].join('|');
   queries.push(db.prepare('SELECT payload,observed FROM evidence_cache WHERE cache_key=?').bind(scope+'original:'+suffix));
   owners.push(r);
  }
 }
 if(!queries.length)return false;
 if(writes.length)await db.batch(writes);
 const results=await db.batch(queries);
 for(const [i,batch] of results.entries()){
  const r=owners[i];
  for(const row of batch.results){
   const e=JSON.parse(row.payload);
   e.capturedAt=Number.isFinite(Date.parse(row.observed))?row.observed:null;
   if(e.id!==r.id||e.key!==forecastGridKey(r)||e.band!==r.band||!Array.isArray(e.windows)||!Number.isFinite(nwsRangeTime(e.issue)))continue;
   const found=r.history.find(v=>v.issue===e.issue&&v.eventId===e.eventId&&v.start===e.start&&v.end===e.end);
   if(!found)r.history.push(e);
   else if(e.original&&!found.original)found.original=e.original;
  }
 }
 return true;
}

async function forecastReadPoints(db,fetchJSON,now,points,discussions){
 // Keep a bounded copy of the newest usable quantitative grid per point.
 // Recompute windows with today's clock and current alerts, never old totals.
 const responses=new Map();
 const read=url=>{
  if(!responses.has(url))responses.set(url,Promise.resolve().then(()=>fetchJSON(url)));
  return responses.get(url);
 };
 const brief=await fetchStormBrief(read,now,points,discussions);
 try{
  brief.historyAvailable=await forecastArchive(db,brief);
  if(!brief.historyAvailable)return brief;
  const writes=[],reads=[],targets=[];
  for(const r of brief.reports){
   if(!forecastCaptures(r).length)continue;
   const {updateTime,elevation,snowfallAmount,windGust,snowLevel}= (await read(r.source)).properties;
   const key='grid-latest:'+r.id+':'+r.band,issue=new Date(updateTime).toISOString();
   const record=JSON.stringify({key:forecastGridKey(r),properties:{updateTime,elevation,snowfallAmount,windGust,snowLevel}});
   writes.push(db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
    ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed
    WHERE excluded.observed>evidence_cache.observed`).bind(key,record,issue));
   reads.push(db.prepare('SELECT payload,observed FROM evidence_cache WHERE cache_key=?').bind(key));
   targets.push(r);
  }
  if(!targets.length)return brief;
  const results=await db.batch([...writes,...reads]);
  const replaced=new Map();
  for(const [i,r] of targets.entries()){
   const row=results[i+writes.length].results[0];
   if(!(Date.parse(row?.observed)>Date.parse(r.issuedAt))||Date.parse(row.observed)>now)continue;
   const saved=JSON.parse(row.payload);
   if(saved.key!==forecastGridKey(r)||Date.parse(saved.properties.updateTime)!==Date.parse(row.observed))continue;
   replaced.set(r.id,r.issuedAt);
   responses.set(r.source,{...await read(r.source),properties:saved.properties});
  }
  if(replaced.size){
   const current=await fetchStormBrief(read,now,points,discussions);
   for(const [i,r] of current.reports.entries()){
    r.history=brief.reports[i].history;
    if(replaced.has(r.id))r.olderResponseAt=replaced.get(r.id);
   }
   return {...current,historyAvailable:true};
  }
 }catch{brief.historyAvailable=false;for(const r of brief.reports)r.history=[]}
 return brief;
}

export async function fetchForecastBand(db,fetchJSON,band='upper',now=Date.now(),fetchText=null){
 const [result,sources]=await Promise.all([
  forecastReadPoints(db,fetchJSON,now,forecastPoints(band),band==='upper'),
  band==='upper'?stormSources(fetchJSON,fetchText,now):{}
 ]);
 return {...result,...sources,band,comparison:comparableSnowRanges(result.reports,now)};
}

// One point per one-minute monitor tick. Three distinct rotation slots
// independently sample the three regional discussions (one additional AFD
// request in each slot, once per 18 minutes). No alert or email fanout.
const discussionRotation={palisades:'STO',rose:'REV',kirkwood:'MTR'};
const discussionOffices=['REV','STO','MTR'];
const excerptFields=d=>({summary:d.summary,outlook:d.outlook,travel:d.travel||[],travelCaution:d.travelCaution||null,later:d.later||[]});
function discussionComparison(current,prior){
 const base={...current,comparison:'unverified',previousIssuedAt:null,previousProductSource:null};
 if(current.unavailable||current.stale||!prior||prior.unavailable||prior.stale||!prior.issuedAt||!current.issuedAt)return base;
 const elapsed=Date.parse(current.checkedAt)-Date.parse(prior.checkedAt),issue=Date.parse(current.issuedAt),oldIssue=Date.parse(prior.issuedAt);
 if(!Number.isFinite(elapsed)||elapsed<=0||elapsed>30*60000||!Number.isFinite(issue)||!Number.isFinite(oldIssue)||issue<oldIssue)return base;
 const same=JSON.stringify(excerptFields(current))===JSON.stringify(excerptFields(prior));
 if(prior.comparison==='same-clock-conflict'){
  if(issue===oldIssue)return {...base,comparison:'same-clock-conflict',previousIssuedAt:prior.previousIssuedAt,previousProductSource:prior.previousProductSource,previousExcerpts:prior.previousExcerpts};
  return base;
 }
 if(issue===oldIssue&&!same)return {...base,comparison:'same-clock-conflict',previousIssuedAt:prior.issuedAt,previousProductSource:prior.productSource,previousExcerpts:excerptFields(prior)};
 return {...base,comparison:issue===oldIssue?'same-issue':same?'new-issue-same-excerpts':'new-issue-revised-excerpts',previousIssuedAt:prior.issuedAt,previousProductSource:prior.productSource,...(!same?{previousExcerpts:excerptFields(prior)}:{})};
}
export async function captureForecastSweep(db,fetchJSON,now=Date.now(),slot=now){
 const tick=Math.floor(slot/60000),band=forecastBands[tick%3];
 const point=forecastPoints(band)[Math.floor(tick/3)%SNOW_FORECAST_GRIDS.length];
 const checkedAt=new Date(now).toISOString(),key='forecast-sweep:'+point.id+':'+band;
 const office=band==='upper'?discussionRotation[point.id]:null;
 // Independent failure domains: a grid failure cannot skip the discussion.
 const regional=office?stormDiscussion(office,fetchJSON,now):null;
 let result={id:point.id,band,issuedAt:null,events:0,state:'unavailable',checkedAt};
 try{
  const brief=await forecastReadPoints(db,fetchJSON,now,[point],false);
  const r=brief.reports[0];
  result={...result,issuedAt:r.issuedAt||null,events:r.events.length,
   state:!brief.historyAvailable||!forecastCaptures(r).length?'unavailable':r.alertsUnavailable||r.snowRanges.unavailable?'partial':'ok'};
 }catch{}
 if(regional){
  const d=await regional;
  let old=null;try{const row=await db?.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').bind(key).first();old=row?JSON.parse(row.payload).discussion:null}catch{}
  result.discussion=discussionComparison(d,old?.office===office?old:null);
 }
 if(db)await db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
  ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed
  WHERE excluded.observed>=evidence_cache.observed`).bind(key,JSON.stringify(result),checkedAt).run();
 return result;
}
// This only certifies that unattended source captures succeeded recently.
// Individual forecasts retain their own source issue time and valid windows.
export async function latestForecastSweep(db,now=Date.now()){
 try{
  const data=await db.prepare("SELECT payload FROM evidence_cache WHERE cache_key >= 'forecast-sweep:' AND cache_key < 'forecast-sweep;' LIMIT 18").bind().all();
  const rows=data.results.map(r=>JSON.parse(r.payload));
  const targets=forecastBands.flatMap(band=>forecastPoints(band).map(p=>{
   const r=rows.find(r=>r.id===p.id&&r.band===band),at=Date.parse(r?.checkedAt);
   if(!r)return {id:p.id,band,state:'missing'};
   const {discussion,...target}=r;
   return {...target,state:!Number.isFinite(at)||at>now+60000||now-at>30*60000?'stale':r.state};
  }));
  const discussions=discussionOffices.map(office=>{
   const d=rows.find(r=>r.discussion?.office===office)?.discussion;
   if(!d)return {office,state:'missing'};
   const checked=Date.parse(d.checkedAt),issue=Date.parse(d.issuedAt);
   return {...d,state:d.unavailable?'unavailable':d.stale||!Number.isFinite(checked)||checked>now+60000||now-checked>30*60000||!Number.isFinite(issue)||now-issue>18*3600000?'stale':d.comparison==='same-clock-conflict'?'disputed':'reported'};
  });
  return {targets,count:targets.filter(r=>r.state==='ok').length,total:18,discussions,discussionCount:discussions.filter(d=>d.state==='reported').length};
 }catch{return null}
}
