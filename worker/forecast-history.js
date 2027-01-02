import {fetchRegionalAvalanche,regionalAvalancheReceipt} from './avalanche-center.js';
import {mountainWeatherSnapshot,compareMountainWeather} from './mountain-weather-revisions.js';
import {SNOW_FORECAST_GRIDS,validSnowIntervalInventory} from './observations.js';
import {fetchStormBrief,stormSources,stormDiscussion,stormWindows,stormProviderIntervals} from './storms.js';
import {winterOriginReader} from './nws-winter-bulletin.js';
import {pointZoneReader} from './nws-point-receipts.js';
import {nwsRangeTime,comparableSnowRanges} from './forecast-ranges.js';
import {gridArchiveWrite,gridArchiveRead,gridArchiveReadback,recoverGridOriginal,gridArchiveReceiptMatches} from './forecast-grid-archive.js';
import {exactGridConflictCapture,checkGridIssueConflicts,applyGridIssueConflict,markHistoricalGridIssueConflicts} from './forecast-grid-conflicts.js';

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
 for(const {event,full,remaining,eventRange,originalFull,originalPrefixes,originalIntervals} of r.events.length?r.events:[{}]){
  // Each alert keeps its own verified bounds, even while the UI leads with a
  // different alert. Do not convert a late first observation into an original.
  const originalKnown=event?.startVerified&&!event.originalConflict&&!event.currentConflict&&forecastExact(originalFull)&&event.originalStart===originalFull.start&&event.originalEnd===originalFull.end&&Date.parse(issue)<=Date.parse(originalFull.start);
  const isOriginal=originalKnown&&forecastEqual(event,originalFull);
  const windows=[full,remaining,...(event===r.event?[r.fullComplete,r.remainingComplete,r.afterAlert]:[]),
   r.next24,r.complete24,r.days2to7,r.nextStorm,...r.dailyWindows,...(r.skiOutlook?.days||[]).map(d=>d.snow24),...(isOriginal?originalPrefixes||[]:[])].filter(forecastExact)
   .filter((w,i,all)=>all.findIndex(other=>forecastEqual(w,other)&&other.inches===w.inches)===i)
   .map(({start,end,inches})=>({start,end,inches}));
  const entry={id:r.id,band:r.band,key,issue,eventId:event?.id||null,eventName:event?.event||null,
   start:event?.startVerified?event.start:null,end:event?.end||null,windows,
   source:r.source,alertSource:(isOriginal?event.originalSource:event?.source)||null,
   original:isOriginal?originalFull:null,range:eventRange||null,...(isOriginal&&originalIntervals?.length?{originalIntervals}:{})};
  if(windows.length)captures.push(entry);
  if(originalKnown&&!isOriginal){
   // No current-revision or daily bucket enters this original window record.
   // The raw amounts and prefixes are all from the same pre-onset grid issue.
   captures.push({...entry,start:originalFull.start,end:originalFull.end,
    windows:[originalFull,...originalPrefixes].map(({start,end,inches})=>({start,end,inches})),
    original:originalFull,alertSource:event.originalSource,range:null,originalIntervals});
  }
 }
 return captures;
}

// Preserve every distinct exact window seen for an issue. An issued grid can
// outlive several checks whose exact remaining/24h windows differ. Keep the
// first observation clock for each amount, including same-clock variants.
const issueEarlier="json_extract(excluded.payload,'$.issue')<json_extract(evidence_cache.payload,'$.issue')";
const issueSame="json_extract(excluded.payload,'$.issue')=json_extract(evidence_cache.payload,'$.issue')";
const novelWindow=`EXISTS (SELECT 1 FROM json_each(excluded.payload,'$.windows') n
 WHERE NOT EXISTS (SELECT 1 FROM json_each(evidence_cache.payload,'$.windows') o
 WHERE json_extract(o.value,'$.start')=json_extract(n.value,'$.start')
 AND json_extract(o.value,'$.end')=json_extract(n.value,'$.end')
 AND json_extract(o.value,'$.inches')=json_extract(n.value,'$.inches')))`;
const mergeWindows=`json_set(evidence_cache.payload,'$.windows',json((
 SELECT json_group_array(json_object('start',a,'end',b,'inches',v,'capturedAt',seen))
 FROM (SELECT a,b,v,min(seen) AS seen FROM (
   SELECT json_extract(value,'$.start') a,json_extract(value,'$.end') b,json_extract(value,'$.inches') v,
    coalesce(json_extract(value,'$.capturedAt'),evidence_cache.observed) seen
   FROM json_each(evidence_cache.payload,'$.windows')
   UNION ALL
   SELECT json_extract(value,'$.start'),json_extract(value,'$.end'),json_extract(value,'$.inches'),
    coalesce(json_extract(value,'$.capturedAt'),excluded.observed)
   FROM json_each(excluded.payload,'$.windows')
 ) GROUP BY a,b,v ORDER BY a,b,v)
)))`;
const distinctWindows=rows=>{
 const unique=new Map();
 for(const w of rows.filter(forecastExact)){
  const k=JSON.stringify([w.start,w.end,w.inches]),old=unique.get(k);
  if(!old||Date.parse(w.capturedAt)<Date.parse(old.capturedAt))unique.set(k,w);
 }
 return [...unique.values()];
};
// Match the same location, elevation, issue and interval only. Changes in
// the forecast's rolling boundaries are not conflicts.
function issueDisputes(entries,issue){
 const groups=new Map();
 for(const e of entries.filter(e=>Date.parse(e.issue)===Date.parse(issue)))for(const w of e.windows.filter(forecastExact)){
  const key=JSON.stringify([w.start,w.end]),g=groups.get(key)||{start:w.start,end:w.end,variants:[]};
  if(!g.variants.some(v=>v.inches===w.inches))g.variants.push({inches:w.inches,capturedAt:w.capturedAt||e.capturedAt||null});
  groups.set(key,g);
 }
 return [...groups.values()].filter(g=>g.variants.length>1);
}
function markGridDisputes(brief){
 for(const r of brief.reports){
  const disputes=issueDisputes(r.history||[],r.issuedAt);
  if(!disputes.length)continue;
  r.gridDisputes=[...(r.gridDisputes||[]),...disputes.filter(d=>!(r.gridDisputes||[]).some(w=>w.start===d.start&&w.end===d.end))];
  // All calculated totals from this issue are unverified until a newer issue
  // resolves the contradiction. Preserve the original numbers as evidence,
  // but do not treat them as a current usable forecast.
  r.stale=true;
  if(brief.sharedWarning?.rows)for(const row of brief.sharedWarning.rows)if(row.id===r.id)row.inches=null;
 }
 return brief;
}

// Repair an incomplete prefix index from the same capture only. The
// independently retained unrounded buckets must tile the exact full window.
export function restoreOriginalWindows(entry){
 const rows=entry.originalIntervals,full=entry.original;
 if(!Array.isArray(rows)||!rows.length||!forecastExact(full)||!forecastEqual(entry,full)||
    !(nwsRangeTime(entry.issue)<=nwsRangeTime(full.start)))return [];
 let cursor=full.start,total=0;
 const windows=[];
 for(const row of rows){
  if(!forecastExact(row)||row.start!==cursor)return [];
  cursor=row.end;total+=row.inches;
  windows.push({start:full.start,end:cursor,inches:Math.round(total*10)/10,capturedAt:entry.capturedAt});
 }
 if(cursor!==full.end||windows.at(-1).inches!==full.inches)return [];
 return windows;
}

function eventForecastWrites(db,scope,e,capturedAt){
 const suffix=[e.start,e.end,e.eventId].join('|'),record=JSON.stringify({...e,windows:e.windows.map(w=>({...w,capturedAt:w.capturedAt||capturedAt}))});
 const writes=[db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
  ON CONFLICT(cache_key) DO UPDATE SET payload=${mergeWindows} WHERE ${novelWindow}`)
  .bind(scope+'issue:'+e.issue+'|'+suffix,record,capturedAt)];
 if(e.original)writes.push(db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
  ON CONFLICT(cache_key) DO UPDATE SET
   payload=CASE WHEN ${issueEarlier} THEN excluded.payload ELSE ${mergeWindows} END,
   observed=CASE WHEN ${issueEarlier} THEN excluded.observed ELSE evidence_cache.observed END
   WHERE ${issueEarlier} OR (${issueSame} AND ${novelWindow})`)
  .bind(scope+'original:'+suffix,record,capturedAt));
 return writes;
}

function appendForecastHistory(r,e,observed){
 e.capturedAt=Number.isFinite(Date.parse(observed))?observed:null;
 if(e.id!==r.id||e.key!==forecastGridKey(r)||e.band!==r.band||!Array.isArray(e.windows)||!Number.isFinite(nwsRangeTime(e.issue)))return;
 if(e.originalIntervals){e.windows=distinctWindows([...e.windows,...restoreOriginalWindows(e)]);delete e.originalIntervals}
 const found=r.history.find(v=>v.issue===e.issue&&v.eventId===e.eventId&&v.start===e.start&&v.end===e.end);
 if(!found)r.history.push(e);
 else {
  found.windows=distinctWindows([...found.windows,...e.windows]);
  if(e.original&&!found.original){found.original=e.original;if(e.originalGridRecovery)found.originalGridRecovery=e.originalGridRecovery;}
  if(e.originalGridDispute&&(!found.originalGridDispute||nwsRangeTime(e.originalGridDispute.issue)<nwsRangeTime(found.originalGridDispute.issue)))found.originalGridDispute=e.originalGridDispute;
 }
}

// Only server-fetched public forecasts enter the ledger. Each distinct amount
// and the earliest original are retained; merge is atomic for concurrent reads.
async function forecastArchive(db,brief,read,scheduled=false){
 const writes=[],queries=[],owners=[],snapshotReceipts=[];
 for(const r of brief.reports){
  r.history=[];
  if(!db||!Number.isFinite(r.gridElevationFt)||r.gridElevationFt<=0)continue;
  const scope=forecastScope(r);
  for(const e of forecastCaptures(r))writes.push(...eventForecastWrites(db,scope,e,brief.retrievedAt));
  // Preserve the direct grid even if no alert could be resolved on this check.
  // read() is the existing request memo; no additional upstream fetch occurs.
  if(r.gridRead?.state==='direct'&&!r.stale&&!r.unavailable){
   const snapshot=await gridArchiveWrite(db,scope,r,(await read(r.source))?.properties,brief.retrievedAt,{scheduled});
   if(snapshot){writes.push(snapshot.statement);snapshotReceipts.push({r,snapshot});}
  }
  // Match the 45-day device horizon, pruning by ISO issue date or alert
  // onset during rotation. Never evict a long-running event until it ends.
  if(brief.reports.length===1){
   const horizon=new Date(Date.parse(brief.retrievedAt)-45*86400000).toISOString();
   for(const kind of ['issue:','original:','raw:']){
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
  owners.push({r});
  for(const {event} of r.events){
   if(!event.startVerified)continue;
   const suffix=[event.originalStart||event.start,event.originalEnd||event.end,event.id].join('|');
   // The rolling list can evict the issue that first described a storm.
   // Read its sibling captures too (including simultaneous advisories), and
   // retain a bounded set of other pre-onset issues for separate comparison.
   const onset=event.originalStart||event.start;
   queries.push(db.prepare(`WITH original AS (
     SELECT payload,observed FROM evidence_cache WHERE cache_key=?
    ), sibling AS (
     SELECT payload,observed FROM evidence_cache
     WHERE cache_key >= ? || (SELECT json_extract(payload,'$.issue') FROM original) || '|'
       AND cache_key < ? || (SELECT json_extract(payload,'$.issue') FROM original) || '~'
     ORDER BY cache_key LIMIT 12
    ), prior AS (
     SELECT payload,observed FROM evidence_cache WHERE cache_key>=? AND cache_key<?
     ORDER BY cache_key DESC LIMIT 24
    ) SELECT * FROM original UNION ALL SELECT * FROM sibling
      UNION ALL SELECT * FROM prior WHERE json_extract(payload,'$.eventId')=?
        AND json_extract(payload,'$.start')=? AND json_extract(payload,'$.end')=?`)
     .bind(scope+'original:'+suffix,scope+'issue:',scope+'issue:',scope+'issue:',scope+'issue:'+onset+'~',event.id,onset,event.originalEnd||event.end));
   owners.push({r});
   const raw=gridArchiveRead(db,scope,event);
   if(raw){queries.push(raw);owners.push({r,event});}
  }
 }
 if(!queries.length)return false;
 if(writes.length)await db.batch(writes);
 // Preserve the existing network request budget: exact keyed receipt
 // projections join the already-required bounded history read batch.
 for(const {r,snapshot} of snapshotReceipts){queries.push(snapshot.readback);owners.push({r,snapshot});}
 const results=await db.batch(queries),recoveredWrites=[];
 for(const [i,batch] of results.entries()){
  const {r,event,snapshot}=owners[i];
  if(snapshot){const receipt=gridArchiveReadback(snapshot,batch.results?.[0]);if(receipt)r.rawGridArchive=receipt;continue;}
  if(!event){for(const row of batch.results)appendForecastHistory(r,JSON.parse(row.payload),row.observed);continue;}
  const existing=r.history.filter(e=>e.eventId===event.id&&e.original&&e.start===event.originalStart&&e.end===event.originalEnd).sort((a,b)=>nwsRangeTime(a.issue)-nwsRangeTime(b.issue))[0];
  let result=recoverGridOriginal(batch.results,r,event,brief.retrievedAt);
  if(result.state==='recovered'&&existing&&nwsRangeTime(result.entry.issue)===nwsRangeTime(existing.issue)){
   // A raw receipt for the same-issued forecast must agree with every
   // already published exact prefix of that original. Never silently prefer
   // a newly recovered amount over a competing direct archive value.
   const conflict=result.entry.windows.some(w=>r.history.some(h=>h.eventId===event.id&&h.issue===existing.issue&&h.windows.some(v=>forecastEqual(w,v)&&w.inches!==v.inches)));
   result=conflict?{state:'same-issue-conflict',issue:existing.issue}:{state:'already-matched',issue:existing.issue};
  }
  r.originalGridRecovery=[...(r.originalGridRecovery||[]),{eventId:event.id,state:result.state,...(result.issue?{issue:result.issue}:{})}];
  // A contradictory original receipt is enduring evidence, not just a
  // transient diagnostic for the active warning. Retain the earliest
  // disputed issue on its exact original index. The archived amounts stay
  // intact; a truly earlier, independently verified original can replace
  // this index but a later retrieval cannot erase the dispute.
  if(result.state==='same-issue-conflict'&&existing&&nwsRangeTime(result.issue)<=nwsRangeTime(existing.issue)){
   const dispute={issue:result.issue,checkedAt:brief.retrievedAt};
   if(!existing.originalGridDispute||nwsRangeTime(dispute.issue)<nwsRangeTime(existing.originalGridDispute.issue)){
    existing.originalGridDispute=dispute;
    const scope=forecastScope(r),suffix=[existing.start,existing.end,existing.eventId].join('|');
    const keys=[scope+'original:'+suffix];
    // For a contradiction in the selected issue itself, preserve its issue
    // record even if a genuinely earlier original later replaces the index.
    if(nwsRangeTime(dispute.issue)===nwsRangeTime(existing.issue))keys.push(scope+'issue:'+existing.issue+'|'+suffix);
    for(const key of keys)recoveredWrites.push(db.prepare(`UPDATE evidence_cache SET payload=json_set(payload,'$.originalGridDispute',json(?))
     WHERE cache_key=? AND json_extract(payload,'$.issue')>=?
      AND (json_extract(payload,'$.originalGridDispute.issue') IS NULL OR json_extract(payload,'$.originalGridDispute.issue')>?)`)
     .bind(JSON.stringify(dispute),key,dispute.issue,dispute.issue));
   }
  }
  if(result.state!=='recovered'||(existing&&nwsRangeTime(result.entry.issue)>=nwsRangeTime(existing.issue)))continue;
  const {entry,capturedAt}=result;
  recoveredWrites.push(...eventForecastWrites(db,forecastScope(r),entry,capturedAt));
  appendForecastHistory(r,entry,capturedAt);
 }
 if(recoveredWrites.length)await db.batch(recoveredWrites);
 return true;
}

// One bounded revalidation for a transient transport failure or malformed
// quantitative grid. Never retry denial/rate-limit responses, and never
// request a different location as though it were the original grid.
function gridReadProblem(feature,point,now){
 const p=feature?.properties;
 if(!p||!p.snowfallAmount||!['wmoUnit:mm','wmoUnit:cm','wmoUnit:m','wmoUnit:in'].includes(p.snowfallAmount.uom)||!Array.isArray(p.snowfallAmount.values)||!p.snowfallAmount.values.length)return 'grid-incomplete';
 if(!validSnowIntervalInventory(p.snowfallAmount.values))return 'grid-intervals-unverified';
 if((p.gridId!=null&&p.gridId!==point.office)||(p.gridX!=null&&p.gridX!==point.x)||(p.gridY!=null&&p.gridY!==point.y))return 'grid-identity-mismatch';
 const issued=Date.parse(p.updateTime);
 if(!Number.isFinite(issued)||issued>now+300000||now-issued>12*3600000)return 'grid-issue-unusable';
 return null;
}
function gridTransportProblem(error){
 if(error?.message==='Unverified grid representation')return 'representation-unverified';
 const status=/Source returned (\d{3})/.exec(error?.message||'')?.[1];
 return status?'http-'+status:'transport-unavailable';
}
function gridRetryable(problem){
 return problem!=='grid-intervals-unverified'&&(!/^http-4\d\d$/.test(problem)||problem==='http-408');
}
function savedGrid(row,r,now){
 try{
  const saved=JSON.parse(row?.payload),p=saved.properties,issue=Date.parse(row.observed);
  if(!validSnowIntervalInventory(p?.snowfallAmount?.values)||!(issue<=now)||Date.parse(p?.updateTime)!==issue||!saved.key?.startsWith([r.office,r.x,r.y].join('/')+'/')||
     saved.source!=null&&saved.source!==r.source||
     (p.gridId!=null&&p.gridId!==r.office)||(p.gridX!=null&&p.gridX!==r.x)||(p.gridY!=null&&p.gridY!==r.y))return null;
  const forecast=stormWindows(p,null,now);
  if(!(forecast.gridElevationFt>0)||saved.key!==[r.office,r.x,r.y,forecast.gridElevationFt].join('/'))return null;
  const checked=Date.parse(saved.capturedAt);
  return {saved,prior:{issuedAt:forecast.issuedAt,capturedAt:Number.isFinite(checked)&&checked>=issue-300000&&checked<=now?saved.capturedAt:null,
   source:r.source,gridElevationFt:forecast.gridElevationFt,stale:forecast.stale,complete24:forecast.complete24,
   state:'prior-only; current grid source not verified'}};
 }catch{return null}
}
// A previous exact cell issue is a reason to revalidate an older current
// response, never proof of a current source. One bounded indexed preflight
// keeps the foreground and the single-target scheduled sweep on the same path.
async function gridHighwater(db,points){
 if(!db||!points.length)return new Map();
 try{
  const keys=points.map(p=>'grid-latest:'+p.id+':'+p.band);
  const {results}=await db.prepare('SELECT cache_key,payload,observed FROM evidence_cache WHERE cache_key IN ('+keys.map(()=>'?').join(',')+')').bind(...keys).all();
  return new Map(results.map(row=>[row.cache_key,row]));
 }catch{return new Map()}
}
function exactRepresentationProblem(raw,point,prior,now){
 const p=raw?.properties,problem=gridReadProblem(raw,point,now);
 if(problem)return problem;
 if(p.gridId!==point.office||p.gridX!==point.x||p.gridY!==point.y)return 'grid-identity-unverified';
 if(p.elevation?.unitCode!=='wmoUnit:m'||!Number.isFinite(p.elevation.value)||Math.round(p.elevation.value/0.3048)!==prior.prior.gridElevationFt)return 'grid-elevation-mismatch';
 const values=p.snowfallAmount.values;
 if(values.length>128||!validSnowIntervalInventory(values))return 'grid-intervals-unverified';
 const intervals=stormProviderIntervals(p);
 if(!intervals.some(w=>Number.isFinite(w.inches)&&w.inches>=0))return 'grid-intervals-unverified';
 if(Date.parse(p.updateTime)===Date.parse(prior.prior.issuedAt)&&JSON.stringify(intervals)!==JSON.stringify(stormProviderIntervals(prior.saved.properties)))return 'same-issue-grid-conflict';
 return null;
}
async function forecastReadPoints(db,fetchJSON,now,points,discussions,fetchText=null,scheduled=false){
 const responses=new Map(),gridReceipts=new Map(),gridConflictCaptures=[],gridPoints=new Map(points.map(p=>['https://api.weather.gov/gridpoints/'+p.office+'/'+p.x+','+p.y,p]));
 // A named resort's base and mid targets can be the exact same NWS
 // grid. A newer direct issue already observed for that cell must also
 // trigger revalidation of its sibling; it is not a different forecast.
 const exactCell=(a,b)=>a.office===b.office&&a.x===b.x&&a.y===b.y;
 const highwaterPoints=forecastBands.flatMap(forecastPoints).filter(candidate=>points.some(point=>exactCell(candidate,point)));
 const highwater=gridHighwater(db,highwaterPoints);

 // Collect the first direct response for each requested cell once. A newer
 // issue at a different cell in the same office is only a recheck trigger,
 // never evidence of the target cell's issue or snowfall amounts.
 let initialBatch,officeRetryDenied=false;
 const accessDenied=p=>['http-401','http-403','http-429','http-451'].includes(p);
 const directRead=async(url,point,refresh,representation=null,prior=null)=>{
  try{
   const raw=await fetchJSON(url,refresh,representation);
   const problem=prior?exactRepresentationProblem(raw,point,prior,now):gridReadProblem(raw,point,now);
   return {raw,problem,representation};
  }catch(e){const problem=gridTransportProblem(e);if(accessDenied(problem))officeRetryDenied=true;return {raw:null,problem,representation};}
 };
 const initialCells=()=>initialBatch??=Promise.all([...gridPoints].map(async ([url,point])=>[url,await directRead(url,point,false)])).then(rows=>new Map(rows));
 const exactIdentity=(read,p)=>!read.problem&&read.raw?.properties?.gridId===p.office&&read.raw.properties.gridX===p.x&&read.raw.properties.gridY===p.y&&read.raw.properties.elevation?.unitCode==='wmoUnit:m'&&Number.isFinite(read.raw.properties.elevation.value);
 async function readGrid(url,point){
  const attempts=[],representationAttempts=[],exactCaptures=[];
  const remember=read=>{
   const capture=exactGridConflictCapture(read.raw?.properties,point,new Date(now).toISOString(),now);
   if(capture)exactCaptures.push(capture);
   attempts.push(read.problem||'verified-grid');return read;
  };
  const run=async (refresh,representation=null,prior=null)=>remember(await directRead(url,point,refresh,representation,prior));
  const issue=read=>Date.parse(read?.raw?.properties?.updateTime);
  const record=(read,format)=>representationAttempts.push({format,state:read.problem||'verified-grid',issue:Number.isFinite(issue(read))?new Date(issue(read)).toISOString():null});
  const sameIssueConflict=(a,b)=>issue(a)===issue(b)&&JSON.stringify(stormProviderIntervals(a.raw.properties))!==JSON.stringify(stormProviderIntervals(b.raw.properties));
  const initial=await initialCells();
  let first=remember(initial.get(url)),chosen=first,sharedCellHighwater=null,sharedCellUnverified=false,officePeerLag=null;
  if(first.problem&&gridRetryable(first.problem)){
   const retry=await run(true,'geojson');
   if(!retry.problem||!first.raw&&retry.raw)chosen=retry;
  }else if(!first.problem){
   const rows=await highwater,own=savedGrid(rows.get('grid-latest:'+point.id+':'+point.band),{...point,source:url},now);
   const firstHeight=first.raw.properties.elevation?.unitCode==='wmoUnit:m'?Math.round(first.raw.properties.elevation.value/0.3048):null;
   let prior=own?.prior.gridElevationFt===firstHeight?own:null;
   for(const sibling of highwaterPoints){
    if(!exactCell(sibling,point)||sibling.id===point.id&&sibling.band===point.band)continue;
    const saved=savedGrid(rows.get('grid-latest:'+sibling.id+':'+sibling.band),{...sibling,source:url},now);
    const p=saved?.saved.properties;
    if(!saved||saved.prior.stale||saved.prior.gridElevationFt!==firstHeight||p.gridId!==point.office||p.gridX!==point.x||p.gridY!==point.y||
       !saved.prior.capturedAt||Date.parse(saved.prior.issuedAt)<=issue(first)||prior&&!prior.prior.stale&&Date.parse(saved.prior.issuedAt)<=Date.parse(prior.prior.issuedAt))continue;
    prior=saved;
    sharedCellHighwater={id:sibling.id,band:sibling.band,issuedAt:saved.prior.issuedAt,capturedAt:saved.prior.capturedAt,source:url};
   }
   const priorIssue=Date.parse(prior?.prior?.issuedAt);
   // Only revalidate a genuine rollback of a previously usable same-cell
   // forecast, never an unavailable read, guessed issue or changed elevation.
   if(prior&&!prior.prior.stale&&issue(first)<priorIssue&&first.raw.properties.elevation?.unitCode==='wmoUnit:m'&&Math.round(first.raw.properties.elevation.value/0.3048)===prior.prior.gridElevationFt){
    record(first,'default');
    const second=await run(true,'geojson',prior);record(second,'geojson');
    if(!second.problem&&sameIssueConflict(first,second)){representationAttempts.at(-1).state='same-issue-grid-conflict';}
    else if(!second.problem){
     if(issue(second)>=issue(first))chosen=second;
     // At most one extra JSON-LD request, only if both direct readings
     // remained valid older issues. Never retry access denials or malformed data.
     if(issue(second)<priorIssue){
      const third=await run(true,'jsonld',prior);record(third,'jsonld');
      if(!third.problem&&(sameIssueConflict(first,third)||sameIssueConflict(second,third)))representationAttempts.at(-1).state='same-issue-grid-conflict';
      else if(!third.problem&&issue(third)>=issue(chosen))chosen=third;
     }
    }
   }
   // Do not silently show an older direct issue as current for a named
   // target just because the newer observation was saved for its sibling.
   // Do not copy its historical archive as this target's live receipt.
   sharedCellUnverified=!!sharedCellHighwater&&issue(chosen)<priorIssue;
   // A remote cache may serve a previous office-wide generation for only
   // one cell. Revalidate an exact, structurally valid cell once per official
   // representation when its first issue trails a verified peer by >=3h.
   // Independent update schedules are possible: a peer never supplies values.
   const peerLagMs=3*3600000;
   if(exactIdentity(first,point)){
    let peer=null;
    for(const [u,p] of gridPoints){
     const other=initial.get(u);
     if(u!==url&&p.office===point.office&&exactIdentity(other,p)&&issue(other)-issue(first)>=peerLagMs&&(!peer||issue(other)>peer.issue))peer={source:u,issue:issue(other)};
    }
    if(peer){
     officePeerLag={source:peer.source,peerIssue:new Date(peer.issue).toISOString(),initialIssue:new Date(issue(first)).toISOString(),state:'unresolved'};
     // Do not exceed the existing same-cell recovery budget or start a new
     // optional request after an access denial anywhere in this batch.
     if(!representationAttempts.length&&!officeRetryDenied){
      const basis={saved:{properties:first.raw.properties},prior:{issuedAt:first.raw.properties.updateTime,gridElevationFt:firstHeight}};
      record(first,'default');
      const second=await run(true,'geojson',basis);record(second,'geojson');
      if(!second.problem&&sameIssueConflict(first,second))representationAttempts.at(-1).state='same-issue-grid-conflict';
      else if(!second.problem){
       if(issue(second)>=issue(first))chosen=second;
       if(peer.issue-issue(second)>=peerLagMs&&!officeRetryDenied){
        const third=await run(true,'jsonld',basis);record(third,'jsonld');
        if(!third.problem&&(sameIssueConflict(first,third)||sameIssueConflict(second,third)))representationAttempts.at(-1).state='same-issue-grid-conflict';
        else if(!third.problem&&issue(third)>=issue(chosen))chosen=third;
       }
      }
     }
     officePeerLag.selectedIssue=new Date(issue(chosen)).toISOString();
     if(peer.issue-issue(chosen)<peerLagMs)officePeerLag.state='recovered';
    }
   }
  }
  // Compare independently returned exact intervals even when a particular
  // representation was rejected as a live recovery. A same-clock difference
  // smaller than the UI's rounding must not become an accepted forecast.
  if(exactCaptures.length){
   const saved=[];
   const rows=await highwater;
   for(const sibling of highwaterPoints){
    if(!exactCell(sibling,point))continue;
    const previous=savedGrid(rows.get('grid-latest:'+sibling.id+':'+sibling.band),{...sibling,source:url},now);
    if(!previous?.prior.capturedAt)continue;
    const v=exactGridConflictCapture(previous.saved.properties,point,previous.prior.capturedAt,now);
    if(v)saved.push(v);
   }
   gridConflictCaptures.push({direct:exactCaptures,saved});
  }
  const problem=sharedCellUnverified?'shared-cell-newer-issue-unverified':officePeerLag?.state==='unresolved'?'office-peer-lag-unresolved':chosen.problem;
  gridReceipts.set(url,{state:problem?'unverified':'direct',attempts,problem,
   ...(sharedCellHighwater?{sharedCellHighwater}:{}),
   ...(officePeerLag?{officePeerLag}:{}),
   ...(representationAttempts.length?{representationAttempts,selectedRepresentation:chosen.representation||'default'}:{})});
  if(sharedCellUnverified||officePeerLag?.state==='unresolved')return null;
  // A rejected grid has no authority to populate a current forecast. A
  // structurally valid exact-cell but expired issue may retain its dated
  // identity only: stormWindows marks it stale, and the archive uses the
  // elevation to locate the original historical record, never current totals.
  if(!chosen.problem)return chosen.raw;
  if(chosen.problem==='grid-issue-unusable'&&Number.isFinite(issue(chosen))&&issue(chosen)<now-12*3600000)return chosen.raw;
  return null;
 }
 const read=(url,refresh=false)=>{
  // Only the exact active warning query may use a second shared fresh read.
  // Grid representation retries remain isolated in readGrid.
  const activeRefresh=refresh===true&&/^https:\/\/api\.weather\.gov\/alerts\/active\?(?:point=-?\d{1,3}\.\d{1,5},-?\d{1,3}\.\d{1,5}|zone=[A-Z]{2}Z\d{3})$/.test(url);
  const key=activeRefresh?url+'#explicit-fresh-read':url;
  if(!responses.has(key))responses.set(key,Promise.resolve().then(()=>gridPoints.has(url)?readGrid(url,gridPoints.get(url)):activeRefresh?fetchJSON(url,true):fetchJSON(url)));
  return responses.get(key);
 };
 const texts=new Map(),readText=fetchText?url=>{if(!texts.has(url))texts.set(url,Promise.resolve().then(()=>fetchText(url)));return texts.get(url)}:null;
 const lookupOriginal=winterOriginReader(db,readText,now,read);
 const lookupZone=pointZoneReader(db,read,now,points);
 const brief=await fetchStormBrief(read,now,points,discussions,readText,lookupOriginal,lookupZone);
 await lookupZone.flush();
 const gridConflicts=await checkGridIssueConflicts(db,gridConflictCaptures,now,{scheduled});
 for(const r of brief.reports){
  r.gridRead=gridReceipts.get(r.source);
  const evidence=gridConflicts.get(r.source);
  if(evidence)r.gridRead={...r.gridRead,issueConflictStorage:evidence.storage};
  applyGridIssueConflict(r,evidence,{exactOnly:true});
 }
 const finish=current=>{
  for(const r of current.reports)applyGridIssueConflict(r,gridConflicts.get(r.source));
  if(current.sharedWarning?.rows)for(const row of current.sharedWarning.rows)if(current.reports.some(r=>r.id===row.id&&r.gridIssueConflict))row.inches=null;
  return markGridDisputes(current);
 };
 try{
  brief.historyAvailable=await forecastArchive(db,brief,read,scheduled);
  if(!await markHistoricalGridIssueConflicts(db,brief.reports,now,gridConflicts))brief.historyAvailable=false;
  if(!db)return finish(brief);
  const writes=[],reads=[],targets=brief.reports;
  for(const r of targets){
   const key='grid-latest:'+r.id+':'+r.band;
   if(forecastCaptures(r).length&&r.gridRead?.state==='direct'){
    const {updateTime,elevation,snowfallAmount,windGust,snowLevel,temperature,weather,skyCover,gridId,gridX,gridY}= (await read(r.source)).properties;
    const issue=new Date(updateTime).toISOString();
    const record=JSON.stringify({key:forecastGridKey(r),source:r.source,capturedAt:brief.retrievedAt,...(r.rawGridArchive?{rawGridArchive:r.rawGridArchive}:{}),properties:{updateTime,elevation,snowfallAmount,windGust,snowLevel,temperature,weather,skyCover,gridId,gridX,gridY}});
    writes.push(db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
     ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed
     WHERE excluded.observed>evidence_cache.observed`).bind(key,record,issue));
   }
   reads.push(db.prepare('SELECT payload,observed FROM evidence_cache WHERE cache_key=?').bind(key));
  }
  const results=await db.batch([...writes,...reads]),replaced=new Map();
  for(const [i,r] of targets.entries()){
   const prior=savedGrid(results[i+writes.length]?.results?.[0],r,now);
   if(!prior)continue;
   if(r.gridRead?.state!=='direct'||r.unavailable||r.stale){
    // Dated context only: never let a failed live read contribute to current
    // totals, recommendations or re-capture the saved forecast as fresh.
    r.priorGrid=prior.prior;
    continue;
   }
   if(!(Date.parse(prior.prior.issuedAt)>Date.parse(r.issuedAt))||prior.saved.key!==forecastGridKey(r))continue;
   replaced.set(r.id,{olderIssue:r.issuedAt,prior});
   responses.set(r.source,{...await read(r.source),properties:prior.saved.properties});
  }
  if(replaced.size){
   const current=await fetchStormBrief(read,now,points,discussions,readText,lookupOriginal,lookupZone);
   for(const [i,r] of current.reports.entries()){
    const old=brief.reports[i];
    r.history=old.history;
    if(old.originalGridRecovery)r.originalGridRecovery=old.originalGridRecovery;
    if(old.originalGridConflictCheck)r.originalGridConflictCheck=old.originalGridConflictCheck;
    r.gridRead=old.gridRead;
    if(old.priorGrid)r.priorGrid=old.priorGrid;
    const rollback=replaced.get(r.id);
    if(rollback){
     r.olderResponseAt=rollback.olderIssue;r.olderResponseCheckedAt=brief.retrievedAt;r.gridRead={...r.gridRead,state:'older-response-retained'};
     r.retainedGrid={...rollback.prior.prior,state:'retained newer issue; current direct grid response older'};
     // The recent direct receipt describes the older issue, not the
     // displayed forecast. Preserve it separately, never as current proof.
     if(old.rawGridArchive)r.olderGridArchive=old.rawGridArchive;
     const archived=rollback.prior.saved.rawGridArchive;
     if(archived&&gridArchiveReceiptMatches(archived,r.issuedAt,archived.checkedAt,r.source)&&Date.parse(archived.checkedAt)<=Date.parse(r.retainedGrid.capturedAt))r.retainedGridArchive=archived;
    }else if(old.rawGridArchive)r.rawGridArchive=old.rawGridArchive;
   }
   return finish({...current,historyAvailable:brief.historyAvailable});
  }
 }catch{brief.historyAvailable=false;for(const r of brief.reports){r.history=[];delete r.rawGridArchive;delete r.originalGridRecovery}}
 return finish(brief);
}

export async function fetchForecastBand(db,fetchJSON,band='upper',now=Date.now(),fetchText=null){
 const [result,sources,avalancheCenter]=await Promise.all([
  forecastReadPoints(db,fetchJSON,now,forecastPoints(band),band==='upper',fetchText),
  band==='upper'?stormSources(fetchJSON,fetchText,now):{},
  band==='upper'?fetchRegionalAvalanche(fetchJSON,forecastBands.flatMap(forecastPoints),now):null
 ]);
 return {...result,...sources,...(avalancheCenter?{avalancheCenter}:{}),band,comparison:comparableSnowRanges(result.reports,now)};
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
// Individual, geographically matched snow alerts are distinct from coverage
// of every warning type. Only explicit source receipts, not an old aggregate
// "ok" or a count of events, establish a published alert.
const sweepSnowAlertType=/^(?:winter storm|winter weather|blizzard|snow squall|heavy snow|lake effect snow) (?:warning|advisory|watch)$/i;
function sweepSnowAlertSource(a){
 if(/^https:\/\/api\.weather\.gov\/alerts\/urn:oid:[\w.-]+$/.test(a?.source||''))return !a.zone&&!a.office?'CAP':null;
 if(!['REV','STO'].includes(a?.office)||!(/^[A-Z]{2}Z\d{3}$/).test(a?.zone||''))return null;
 return a.source==='https://forecast.weather.gov/product.php?site='+a.office+'&issuedby='+a.office+'&product=WSW&format=CI&version=1&glossary=0'?'WSW':null;
}
export function currentSweepSnowAlerts(receipt,now=Date.now()){
 const checked=Date.parse(receipt?.checkedAt);
 if(!Number.isFinite(checked)||checked>now+60000||now-checked>30*60000||!Array.isArray(receipt.snowAlerts))return [];
 return receipt.snowAlerts.filter(a=>a?.verified===true&&sweepSnowAlertType.test(a.event)&&sweepSnowAlertSource(a)&&
  Number.isFinite(Date.parse(a.sent))&&Date.parse(a.sent)<=checked+300000&&
  Date.parse(a.expires)>Math.max(checked,now)&&Date.parse(a.end)>Math.max(checked,now)&&
  (a.onset===null||Number.isFinite(Date.parse(a.onset))&&Date.parse(a.onset)<Date.parse(a.end)));
}
function captureSweepSnowAlerts(r,checkedAt){
 const alerts=(r.events||[]).map(e=>e.event).filter(e=>e?.currentVerified===true&&!e.currentConflict).map(e=>({
  verified:true,event:e.event,id:e.id,source:e.source,sent:e.sent,expires:e.expires,end:e.end,
  // Unknown original onset must not inherit the remaining forecast boundary.
  onset:e.bulletinOffice?e.reportedOnset??null:e.startVerified===true?e.start:null,
  ...(e.notice?{notice:e.notice}:{}),
  ...(e.bulletinOffice?{zone:e.bulletinZone,office:e.bulletinOffice}:{})
 }));
 return currentSweepSnowAlerts({checkedAt,snowAlerts:alerts},Date.parse(checkedAt));
}
// Adjacent sweeps revisit a target every 18 minutes. Compare only that
// target and retain bounded observed changes across later unchanged reads so
// a transition is still visible at the hourly resort check. Missing or
// disputed coverage cannot certify that an alert ended or that nothing changed.
const sweepAlertFacts=a=>({event:a.event,onset:a.onset??null,end:a.end,what:a.notice?.what??null,impacts:a.notice?.impacts??null,changes:a.notice?.changes??null});
const sweepAlertSnapshot=a=>({id:a.id,event:a.event,source:a.source,sent:a.sent,onset:a.onset,end:a.end,notice:a.notice??null});
const sweepAlertID=a=>/^K[A-Z]{3}\.[A-Z]{2}\.[WAY]\.\d{4}$/.test(a?.id||'');
export function compareSweepSnowAlerts(current,prior){
 const checked=Date.parse(current?.checkedAt),previous=Date.parse(prior?.checkedAt),elapsed=checked-previous;
 const sameTarget=prior?.id===current?.id&&prior?.band===current?.band;
 const conflicts= sameTarget&&Array.isArray(prior?.snowAlertConflicts)?prior.snowAlertConflicts.filter(c=>c?.kind==='same-issue-dispute').slice(-6):[];
 const base={state:'unverified',previousCheckedAt:sameTarget?prior?.checkedAt??null:null,changes:[],conflicts};
 const retained=(prior?.id===current?.id&&prior?.band===current?.band&&Array.isArray(prior?.recentSnowAlertChanges)?prior.recentSnowAlertChanges:[]).filter(c=>Number.isFinite(Date.parse(c.checkedAt))&&Date.parse(c.checkedAt)<=checked&&checked-Date.parse(c.checkedAt)<=75*60000).slice(-6);
 if(!prior||prior.id!==current.id||prior.band!==current.band||!Array.isArray(prior.snowAlerts)||!(elapsed>0&&elapsed<=30*60000))return {...base,recent:retained};
 const before=currentSweepSnowAlerts(prior,previous),after=currentSweepSnowAlerts(current,checked);
 const unique=rows=>rows.every(sweepAlertID)&&new Set(rows.map(a=>a.id)).size===rows.length;
 if(!unique(before)||!unique(after))return {...base,recent:retained};
 const changes=[];let disputed=false,unverified=false;
 const add=(kind,a,b,fields)=>changes.push({kind,from:a?sweepAlertSnapshot(a):null,to:b?sweepAlertSnapshot(b):null,fields,previousCheckedAt:prior.checkedAt,checkedAt:current.checkedAt});
 for(const next of after){
  const old=before.find(a=>a.id===next.id);
  if(old){
   if(!old.notice?.what||!next.notice?.what)unverified=true;
   if(Date.parse(next.sent)<Date.parse(old.sent)){unverified=true;continue}
   const x=sweepAlertFacts(old),y=sweepAlertFacts(next),fields=Object.keys(y).filter(k=>x[k]!==y[k]);
   // A newly implemented text field can be absent in an older stored
   // receipt; absence is lack of comparison evidence, not a revision.
   const known=fields.filter(k=>!['what','impacts','changes'].includes(k)||old.notice&&next.notice&&x[k]!=null&&y[k]!=null);
   if(fields.length!==known.length)unverified=true;
   if(known.length&&Date.parse(next.sent)===Date.parse(old.sent)){disputed=true;add('same-issue-dispute',old,next,known);continue}
   if(known.length)add('revised-warning',old,next,known);
   continue;
  }
  // Only attribute a replacement when the new official CHANGES text
  // actually names the prior and new warning. No absence-as-clearance.
  const explicit=before.filter(a=>a.id.slice(0,4)===next.id.slice(0,4)&&!after.some(n=>n.id===a.id)&&Date.parse(next.sent)>Date.parse(a.sent)&&typeof next.notice?.changes==='string'&&next.notice.changes.toLowerCase().includes(a.event.toLowerCase()+' has been replaced by a '+next.event.toLowerCase()));
  if(explicit.length===1){add('official-replacement',explicit[0],next,['event']);continue}
  if(prior.warningState==='ok'&&Date.parse(next.sent)>previous)add('newly-issued-warning',null,next,['event']);else unverified=true;
 }
 for(const old of before)if(!after.some(a=>a.id===old.id)&&!changes.some(c=>c.kind==='official-replacement'&&c.from.id===old.id)){
  if(current.warningState==='ok')add('prior-not-listed',old,null,['event']);else unverified=true;
 }
 const stillDisputed=[...conflicts,...changes.filter(c=>c.kind==='same-issue-dispute')].filter(c=>!after.some(a=>a.id===c.to?.id&&Date.parse(a.sent)>Date.parse(c.to?.sent))&&!changes.some(x=>x.kind==='official-replacement'&&x.from?.id===c.to?.id));
 const conflictKeys=new Set(),activeConflicts=stillDisputed.filter(c=>{const k=JSON.stringify([c.to?.id,c.to?.sent,c.from?.notice,c.to?.notice,c.fields]);if(conflictKeys.has(k))return false;conflictKeys.add(k);return true}).slice(-6);
 if(activeConflicts.some(c=>after.some(a=>a.id===c.to?.id&&Date.parse(a.sent)===Date.parse(c.to?.sent))))disputed=true;
 const complete=current.warningState==='ok'&&prior.warningState==='ok'&&!unverified&&!disputed;
 const state=disputed?'disputed':complete?(changes.length?'changed':'same-listed-facts'):'partial';
 const key=c=>JSON.stringify([c.kind,c.from?.source,c.from?.sent,c.to?.source,c.to?.sent,c.fields]);
 const seen=new Set();const recent=[...retained,...changes].filter(c=>{const k=key(c);if(seen.has(k))return false;seen.add(k);return true}).slice(-6);
 return {state,previousCheckedAt:prior.checkedAt,changes,recent,conflicts:activeConflicts};
}
// The hourly/rotating receipt records only the bounded provenance of an
// earlier area expansion. It is not an original quantitative forecast.
export function sweepZoneExpansion(receipt,point,now){
 const r=receipt?.zoneExpansionCheck,o=receipt?.zoneExpansionOutlook,t=Date.parse(receipt?.checkedAt);
 if(!r||!point||!Number.isFinite(t)||t>now+60000||now-t>30*60000)return null;
 const allowed=['matched-zone-expansion','no-qualified-reference','reference-unavailable','reference-unverified','conflicting-expansion-references','no-matching-expansion','point-zone-unverified'];
 if(!allowed.includes(r.state))return null;
 if(r.state!=='matched-zone-expansion')return {state:r.state,...(Number.isInteger(r.httpStatus)&&r.httpStatus>=400&&r.httpStatus<=599?{httpStatus:r.httpStatus}:{})};
 const cap=/^https:\/\/api\.weather\.gov\/alerts\/urn:oid:[\w.-]+$/;
 if(r.pointSource!=='https://api.weather.gov/points/'+point.lat+','+point.lon||r.checkedAt!==receipt.checkedAt||!o||o.capturedAt!==receipt.checkedAt||r.zone!==o.zone||!/^https:\/\/api\.weather\.gov\/zones\/forecast\/[A-Z]{2}Z\d{3}$/.test(o.zone)||!cap.test(o.source)||!cap.test(o.currentSource)||!['EXA','EXB'].includes(o.action)||!(/^[A-Z]{4}\.[A-Z]{2}\.[A-Z]\.\d{4}$/).test(o.id)||!(Date.parse(o.sent)<Date.parse(o.currentSent)&&Date.parse(o.sent)<=Date.parse(o.start)&&Date.parse(o.start)<Date.parse(o.end)&&Date.parse(o.currentSent)<=t+60000))return null;
 return {state:r.state,zone:o.zone,source:o.source,currentSource:o.currentSource,id:o.id,action:o.action,sent:o.sent,start:o.start,end:o.end,currentSent:o.currentSent,capturedAt:o.capturedAt};
}
export async function captureForecastSweep(db,fetchJSON,now=Date.now(),slot=now,fetchText=null){
 const tick=Math.floor(slot/60000),band=forecastBands[tick%3];
 const point=forecastPoints(band)[Math.floor(tick/3)%SNOW_FORECAST_GRIDS.length];
 const checkedAt=new Date(now).toISOString(),key='forecast-sweep:'+point.id+':'+band;
 const office=band==='upper'?discussionRotation[point.id]:null;
 let prior=null;try{const row=await db?.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').bind(key).first();prior=row?JSON.parse(row.payload):null}catch{}
 // Independent failure domains: a grid failure cannot skip the discussion.
 const regional=office?stormDiscussion(office,fetchJSON,now):null;
 // One independent regional listing per full 18-target rotation, never one
 // request per target or a change to the NWS warning result.
 const avalanche=band==='upper'&&point.id==='kirkwood'?fetchRegionalAvalanche(fetchJSON,forecastBands.flatMap(forecastPoints),now):null;
 let weatherSnapshot=null;
 let result={id:point.id,band,issuedAt:null,events:0,state:'unavailable',gridState:'unavailable',warningState:'unavailable',pointState:'unavailable',pointIssuedAt:null,checkedAt,snowAlerts:[]};
 try{
  const brief=await forecastReadPoints(db,fetchJSON,now,[point],false,fetchText,true);
  const r=brief.reports[0];
  weatherSnapshot=mountainWeatherSnapshot(r,checkedAt);
  // A warning's geographic conflict is not a missing quantitative grid;
  // a current text forecast is not proof of an exact numeric snowfall range.
  const gridState=r.gridIssueConflict||r.gridDisputes?.length?'disputed':!brief.historyAvailable||!forecastCaptures(r).length?'unavailable':r.olderResponseAt?'partial':'ok';
  const warningState=r.alerts?.some(a=>a.scopeConflict)?'disputed':r.alertsUnavailable?'unavailable':'ok';
  const pointState=r.snowRanges.unavailable?'unavailable':'ok';
  result={...result,issuedAt:r.issuedAt||null,events:r.events.length,gridState,warningState,pointState,pointIssuedAt:r.snowRanges.issuedAt||null,snowAlerts:captureSweepSnowAlerts(r,checkedAt),
   ...(r.rawGridArchive?{rawGridArchive:r.rawGridArchive}:{}),
   ...(r.gridIssueConflict?{gridIssueConflict:r.gridIssueConflict}:{}),
   ...(r.gridRead?.representationAttempts?{gridRepresentationCheck:{attempts:r.gridRead.representationAttempts,selected:r.gridRead.selectedRepresentation,state:r.gridRead.state}}:{}),
   ...(r.textBulletinCheck?{textBulletinCheck:r.textBulletinCheck}:{}),
   ...(r.warningCheck?{warningCheck:r.warningCheck}:{}),
   ...(r.zoneExpansionCheck?{zoneExpansionCheck:r.zoneExpansionCheck,...(r.zoneExpansionOutlook?{zoneExpansionOutlook:{id:r.zoneExpansionOutlook.id,action:r.zoneExpansionOutlook.action,zone:r.zoneExpansionOutlook.zone,source:r.zoneExpansionOutlook.source,currentSource:r.zoneExpansionOutlook.currentSource,sent:r.zoneExpansionOutlook.sent,start:r.zoneExpansionOutlook.start,end:r.zoneExpansionOutlook.end,currentSent:r.zoneExpansionOutlook.currentSent,capturedAt:r.zoneExpansionOutlook.capturedAt}}:{})}:{}),
   ...(r.pointZoneMapping?{pointZoneMapping:r.pointZoneMapping}:{}),
   ...(r.olderResponseAt?{olderResponseAt:r.olderResponseAt,olderResponseCheckedAt:r.olderResponseCheckedAt,retainedGrid:r.retainedGrid,...(r.olderGridArchive?{olderGridArchive:r.olderGridArchive}:{}),...(r.retainedGridArchive?{retainedGridArchive:r.retainedGridArchive}:{})}:{}),
   state:gridState==='disputed'?'disputed':gridState==='unavailable'?'unavailable':[gridState,warningState,pointState].every(s=>s==='ok')?'ok':'partial'};
 }catch{}
 if(regional){
  const d=await regional;
  const old=prior?.discussion;result.discussion=discussionComparison(d,old?.office===office?old:null);
 }
 if(avalanche)result.regionalAvalanche=await avalanche;
 result.mountainWeatherSnapshot=weatherSnapshot;
 result.mountainWeatherComparison=compareMountainWeather(weatherSnapshot,prior?.mountainWeatherSnapshot,prior?.mountainWeatherComparison,checkedAt);
 const comparison=compareSweepSnowAlerts(result,prior);result.snowAlertComparison={state:comparison.state,previousCheckedAt:comparison.previousCheckedAt,changes:comparison.changes};result.recentSnowAlertChanges=comparison.recent;result.snowAlertConflicts=comparison.conflicts;
 if(db)await db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
  ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed
  WHERE excluded.observed>=evidence_cache.observed`).bind(key,JSON.stringify(result),checkedAt).run();
 return result;
}
// This only certifies that unattended source captures succeeded recently.
// Individual forecasts retain their own source issue time and valid windows.
export async function latestForecastSweep(db,now=Date.now()){
 try{
  // Query only the canonical keys and verify the payload belongs to that
  // key. A malformed or misfiled receipt must not displace the other 17.
  const keys=forecastBands.flatMap(band=>forecastPoints(band).map(p=>'forecast-sweep:'+p.id+':'+band));
  const data=await db.prepare('SELECT cache_key,payload FROM evidence_cache WHERE cache_key IN ('+keys.map(()=>'?').join(',')+')').bind(...keys).all();
  const rows=new Map(data.results.map(row=>{let value=null;try{value=JSON.parse(row.payload)}catch{}return [row.cache_key,value]}));
  const own=(id,band)=>{const r=rows.get('forecast-sweep:'+id+':'+band);return r?.id===id&&r.band===band?r:null};
  const targets=forecastBands.flatMap(band=>forecastPoints(band).map(p=>{
   const key='forecast-sweep:'+p.id+':'+band,r=own(p.id,band),at=Date.parse(r?.checkedAt);
   if(!r){const state=rows.has(key)?'disputed':'missing';return {id:p.id,band,state,gridState:state,warningState:state,pointState:state,...(state==='disputed'?{receiptIdentityUnverified:true}:{})}};
   const {discussion,mountainWeatherSnapshot,regionalAvalanche,...target}=r,stale=!Number.isFinite(at)||at>now+60000||now-at>30*60000;
   // Legacy partial receipts did not record the failing dimension. Only a
   // legacy complete check proves all three; never guess which source failed.
   const dimension=key=>stale?'stale':target[key]??(r.state==='ok'?'ok':key==='gridState'&&r.state==='disputed'?'disputed':'not-recorded');
   const point=forecastPoints(target.band).find(p=>p.id===target.id);
   const source=point?'https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y:null;
   const archive=dimension('gridState')==='ok'&&gridArchiveReceiptMatches(target.rawGridArchive,target.issuedAt,target.checkedAt,source);
   // Keep the actual capture evidence, but do not advertise an invalid or
   // stale receipt as retained for this particular sweep target.
   return {...target,state:stale?'stale':r.state,gridState:dimension('gridState'),warningState:dimension('warningState'),pointState:dimension('pointState'),rawGridArchive:archive?target.rawGridArchive:undefined};
  }));
  const discussions=discussionOffices.map(office=>{
   const id=Object.keys(discussionRotation).find(key=>discussionRotation[key]===office),key='forecast-sweep:'+id+':upper';
   const r=own(id,'upper'),d=r?.discussion;
   if(!d)return {office,state:rows.has(key)&&!r?'disputed':'missing'};
   if(d.office!==office)return {office,state:'disputed'};
   const checked=Date.parse(d.checkedAt),issue=Date.parse(d.issuedAt);
   const validClock=Number.isFinite(checked)&&Number.isFinite(issue)&&checked<=now+60000&&issue<=checked+60000&&issue<=now+60000;
   return {...d,state:d.unavailable?'unavailable':!validClock?'time-unverified':d.stale||now-checked>30*60000||now-issue>18*3600000?'stale':d.comparison==='same-clock-conflict'?'disputed':'reported'};
  });
  return {targets,count:targets.filter(r=>r.state==='ok').length,total:18,
   rawGridArchiveCount:targets.filter(r=>r.rawGridArchive?.state==='retained').length,
   gridCount:targets.filter(r=>r.gridState==='ok').length,warningCount:targets.filter(r=>r.warningState==='ok').length,pointCount:targets.filter(r=>r.pointState==='ok').length,
   snowAlertTargetCount:targets.filter(r=>currentSweepSnowAlerts(r,now).length).length,
   zoneExpansionTargetCount:targets.filter(r=>sweepZoneExpansion(r,forecastPoints(r.band).find(p=>p.id===r.id),now)?.state==='matched-zone-expansion').length,
   discussions,discussionCount:discussions.filter(d=>d.state==='reported').length,
   regionalAvalanche:regionalAvalancheReceipt(own('kirkwood','upper')?.regionalAvalanche,now)};
 }catch{return null}
}
