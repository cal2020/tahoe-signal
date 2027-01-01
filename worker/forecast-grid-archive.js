import {stormProviderIntervals} from './storms.js';
import {nwsRangeTime} from './forecast-ranges.js';

// Store only independently retrieved numerical snowfall intervals. This is
// forecast evidence, not a snow report, and does not require a warning feed.
const openingGridHour=3600000, openingGridLimit=65;
const openingGridISO=t=>new Date(t).toISOString();
const openingGridTime=nwsRangeTime;
const openingGridKey=r=>[r.office,r.x,r.y,r.gridElevationFt].join('/');
const openingGridSource=r=>'https://api.weather.gov/gridpoints/'+r.office+'/'+r.x+','+r.y;
const openingGridAlert=s=>/^https:\/\/api\.weather\.gov\/alerts\/urn:oid:[\w.-]+$/.test(s||'');
const openingGridAmount=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const openingGridClock=t=>Number.isFinite(openingGridTime(t));
const openingGridInterval=w=>openingGridClock(w?.start)&&openingGridClock(w?.end)&&openingGridTime(w.start)<openingGridTime(w.end)&&(w.inches===null||openingGridAmount(w.inches));
const openingGridBucket=checked=>String(Math.floor(openingGridTime(checked)/60000));

// ISO timestamps from the provider may carry +00:00 while the retained
// receipt uses Z/milliseconds. Compare exact instants, never string spelling.
export function gridArchiveReceiptMatches(receipt,issuedAt,checkedAt,source){
 const issue=openingGridTime(issuedAt),checked=openingGridTime(checkedAt);
 return receipt?.state==='retained'&&typeof source==='string'&&receipt.source===source&&
  /^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+$/.test(source)&&
  Number.isFinite(issue)&&Number.isFinite(checked)&&issue<=checked&&
  openingGridTime(receipt.issue)===issue&&openingGridTime(receipt.checkedAt)===checked&&
  Number.isInteger(receipt.intervals)&&receipt.intervals>0&&receipt.intervals<=128&&
  Number.isInteger(receipt.numericIntervals)&&receipt.numericIntervals>0&&receipt.numericIntervals<=receipt.intervals;
}

export async function gridArchiveWrite(db,scope,r,properties,checkedAt,{scheduled=false}={}){
 const issue=openingGridTime(r.issuedAt),checked=openingGridTime(checkedAt);
 if(r.gridRead?.state!=='direct'||r.stale||r.unavailable||!(r.gridElevationFt>0)||r.source!==openingGridSource(r)||
    !(issue<=checked&&checked-issue<=12*openingGridHour)||openingGridTime(properties?.updateTime)!==issue)return null;
 const intervals=stormProviderIntervals(properties);
 if(!intervals.length||intervals.length>128||intervals.some(w=>!openingGridInterval(w))||!intervals.some(w=>openingGridAmount(w.inches)))return null;
 // The normalized intervals have unrounded values and exact bounds. A
 // second same-issued transmission with different intervals has a different
 // digest; it can never overwrite or silently replace the first receipt.
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(intervals))))).map(x=>x.toString(16).padStart(2,'0')).join('');
 // A foreground read and unattended capture in the same minute can
 // share one exact interval digest but must not share one receipt clock.
 // Keep the first actual read in each channel per minute; no extra source
 // calls, duplicate payloads or unbounded per-request clock list.
 const receiptBucket=(scheduled?'sweep:':'')+openingGridBucket(checkedAt);
 const data={id:r.id,band:r.band,key:openingGridKey(r),source:r.source,issue:openingGridISO(issue),intervals,receipts:{[receiptBucket]:checkedAt}};
 const cacheKey=scope+'raw:'+data.issue+'|'+digest;
 const statement=db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
  ON CONFLICT(cache_key) DO UPDATE SET payload=json_set(evidence_cache.payload,'$.receipts',json_patch(json_extract(evidence_cache.payload,'$.receipts'),json_extract(excluded.payload,'$.receipts')))
  WHERE NOT EXISTS (SELECT 1 FROM json_each(excluded.payload,'$.receipts') n JOIN json_each(evidence_cache.payload,'$.receipts') o ON n.key=o.key)`)
  .bind(cacheKey,JSON.stringify(data),checkedAt);
 // Read back the one persisted bucket clock from the exact digest row;
 // a duplicate later check in the same minute must not claim that its
 // distinct clock was durably retained when the write was a no-op.
 const readback=db.prepare(`SELECT json_extract(payload,'$.id') AS id,json_extract(payload,'$.band') AS band,
  json_extract(payload,'$.key') AS gridKey,json_extract(payload,'$.source') AS source,
  json_extract(payload,'$.issue') AS issue,json_extract(payload,'$.intervals') AS intervals,
  json_extract(payload,?) AS checkedAt FROM evidence_cache WHERE cache_key=?`)
  .bind('$.receipts."'+receiptBucket+'"',cacheKey);
 return {statement,readback,expected:data,receipt:{state:'retained',issue:data.issue,checkedAt,source:data.source,intervals:intervals.length,numericIntervals:intervals.filter(w=>openingGridAmount(w.inches)).length}};
}

export function gridArchiveReadback(snapshot,row){
 try{
  const e=snapshot.expected,r=snapshot.receipt,checked=openingGridTime(row?.checkedAt),limit=openingGridTime(r.checkedAt),issue=openingGridTime(r.issue);
  if(row.id!==e.id||row.band!==e.band||row.gridKey!==e.key||row.source!==e.source||openingGridTime(row.issue)!==issue||
     !Number.isFinite(checked)||checked<issue||checked>limit||openingGridBucket(row.checkedAt)!==openingGridBucket(r.checkedAt)||
     JSON.stringify(JSON.parse(row.intervals))!==JSON.stringify(e.intervals))return null;
  return {...r,checkedAt:openingGridISO(checked)};
 }catch{return null}
}

function openingGridOriginal(event){
 const sent=openingGridTime(event?.originalSent),start=openingGridTime(event?.originalStart),end=openingGridTime(event?.originalEnd);
 return event?.startVerified===true&&event.currentVerified===true&&!event.currentConflict&&!event.originalConflict&&
  /^K[A-Z]{3}\.[A-Z]{2}\.[A-Z]\.\d{4}$/.test(event.id||'')&&openingGridAlert(event.originalSource)&&
  sent<=start&&start<end?{sent,start,end}:null;
}

export function gridArchiveRead(db,scope,event){
 const v=openingGridOriginal(event);if(!v)return null;
 // If an original was already captured, inspect only earlier or same-issued
 // raw evidence. A confirmed earlier direct retrieval can correct the baseline,
 // while the later directly matched issue remains in the separate issue archive.
 // The maximum age at retrieval is 12h; an issue older than that before
 // the original warning was published cannot have a qualifying receipt.
 const original=scope+'original:'+[event.originalStart,event.originalEnd,event.id].join('|');
 return db.prepare(`SELECT payload,observed FROM evidence_cache WHERE cache_key>=? AND cache_key<?
  AND cache_key<coalesce(? || (SELECT json_extract(payload,'$.issue') FROM evidence_cache WHERE cache_key=?) || '~',?)
  ORDER BY cache_key LIMIT ${openingGridLimit}`)
  .bind(scope+'raw:'+openingGridISO(v.sent-12*openingGridHour),scope+'raw:'+openingGridISO(v.start)+'~',scope+'raw:',original,scope+'raw:'+openingGridISO(v.start)+'~');
}

function openingGridSnapshot(row,r,bounds,now){
 try{
  const x=JSON.parse(row.payload),issued=openingGridTime(x.issue),clock=openingGridTime(row.observed);
  if(x.id!==r.id||x.band!==r.band||x.key!==openingGridKey(r)||x.source!==openingGridSource(r)||
     !(issued<=clock&&clock<=now&&clock-issued<=12*openingGridHour)||!Array.isArray(x.intervals)||!x.intervals.length||x.intervals.length>128||x.intervals.some(w=>!openingGridInterval(w)))return null;
  // Each stored clock was a real direct source read. A receipt while the
  // original alert was in force before onset is required, not an assumption
  // that the issue stayed available uninterrupted between observations.
  const receipts=Object.entries(x.receipts||{}).filter(([bucket,t])=>openingGridClock(t)&&(openingGridBucket(t)===bucket||'sweep:'+openingGridBucket(t)===bucket)&&issued<=openingGridTime(t)&&openingGridTime(t)<=now&&openingGridTime(t)-issued<=12*openingGridHour&&bounds.sent<=openingGridTime(t)&&openingGridTime(t)<=bounds.start).map(([,t])=>t).sort();
  if(!receipts.length)return null;
  const intervals=x.intervals.filter(w=>openingGridTime(w.end)>bounds.start&&openingGridTime(w.start)<bounds.end).sort((a,b)=>openingGridTime(a.start)-openingGridTime(b.start)||openingGridTime(a.end)-openingGridTime(b.end));
  return {...x,issued,checkedAt:receipts[0],intervals};
 }catch{return null}
}

function openingGridProjection(snapshot,bounds){
 let cursor=bounds.start,total=0;const prefixes=[];
 for(const w of snapshot.intervals){
  if(openingGridTime(w.start)!==cursor||openingGridTime(w.end)>bounds.end||!openingGridAmount(w.inches))return null;
  cursor=openingGridTime(w.end);total+=w.inches;
  prefixes.push({start:openingGridISO(bounds.start),end:openingGridISO(cursor),inches:Math.round(total*10)/10,capturedAt:snapshot.checkedAt});
 }
 if(cursor!==bounds.end||!prefixes.length)return null;
 return {full:{start:openingGridISO(bounds.start),end:openingGridISO(bounds.end),inches:prefixes.at(-1).inches},prefixes,intervals:snapshot.intervals};
}

export function recoverGridOriginal(raw,r,event,now){
 const bounds=openingGridOriginal(event);if(!bounds)return {state:'unverified-warning'};
 const snapshots=raw.map(row=>openingGridSnapshot(row,r,bounds,openingGridTime(now))).filter(Boolean).sort((a,b)=>a.issued-b.issued||a.checkedAt.localeCompare(b.checkedAt));
 const candidate=snapshots.find(s=>openingGridProjection(s,bounds));
 // The ordered bounded query can prove earlier issues were examined, but
 // not that all variants of the final returned issue were examined.
 const lastIssue=raw.length===openingGridLimit?(()=>{try{return openingGridTime(JSON.parse(raw.at(-1).payload).issue)}catch{return NaN}})():null;
 if(raw.length===openingGridLimit&&(!candidate||!(candidate.issued<lastIssue)))return {state:'archive-limit'};
 if(!candidate)return {state:'no-complete-archived-grid'};
 const projection=openingGridProjection(candidate,bounds);
 // Same issue, same location: missing rows don't provide a competing amount.
 // A competing unrounded interval or incompatible provider interval boundary
 // does. Never stitch a complete event forecast from two source responses.
 for(const s of snapshots.filter(x=>x.issued===candidate.issued))for(const w of s.intervals.filter(w=>openingGridAmount(w.inches))){
  if(!projection.intervals.some(v=>v.start===w.start&&v.end===w.end&&v.inches===w.inches))return {state:'same-issue-conflict',issue:candidate.issue};
 }
 const entry={id:r.id,band:r.band,key:openingGridKey(r),issue:candidate.issue,eventId:event.id,eventName:event.event,
  start:projection.full.start,end:projection.full.end,windows:projection.prefixes,source:openingGridSource(r),alertSource:event.originalSource,
  original:projection.full,range:null,originalIntervals:projection.intervals,originalGridRecovery:{checkedAt:candidate.checkedAt,matchedAt:now,warningIssuedAt:event.originalSent}};
 return {state:'recovered',entry,capturedAt:candidate.checkedAt};
}
