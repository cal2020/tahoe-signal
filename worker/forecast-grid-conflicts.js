// Quantitative NWS snowfall issue evidence. A matching issue clock is not
// enough when the exact same cell, elevation and provider interval disagree.
import {stormProviderIntervals} from './storms.js';
import {validSnowIntervalInventory} from './observations.js';

const gicTime=t=>Date.parse(t),gicISO=t=>new Date(t).toISOString();
const gicKey=(p,ft)=>[p.office,p.x,p.y,ft].join('/');
const gicSource=p=>'https://api.weather.gov/gridpoints/'+p.office+'/'+p.x+','+p.y;
const gicPrefix=(kind,key)=>'grid-'+kind+':'+key+':';
const gicStorageKey=(kind,v)=>gicPrefix(kind,v.key)+v.issue;
const gicNumeric=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const gicInterval=w=>Number.isFinite(gicTime(w?.start))&&gicTime(w.start)<gicTime(w.end)&&(w.inches===null||gicNumeric(w.inches));
const gicDifferent=(a,b)=>Math.abs(a-b)>1e-8;
const gicWindow=w=>[w.start,w.end].join('|');
// Retain first known amount per exact interval, including intervals that
// were missing on the first read. An equal issue never overwrites a
// previously known numeric amount. No null bucket becomes zero.
const gicAnchorNovel=`EXISTS (SELECT 1 FROM json_each(excluded.payload,'$.intervals') n WHERE NOT EXISTS
 (SELECT 1 FROM json_each(evidence_cache.payload,'$.intervals') o
 WHERE json_extract(o.value,'$.start')=json_extract(n.value,'$.start') AND json_extract(o.value,'$.end')=json_extract(n.value,'$.end')))`;
const gicAnchorMerge=`json_set(evidence_cache.payload,'$.intervals',json((
 SELECT json_group_array(json(value)) FROM (
  SELECT value FROM json_each(evidence_cache.payload,'$.intervals')
  UNION ALL SELECT value FROM json_each(excluded.payload,'$.intervals') n WHERE NOT EXISTS
   (SELECT 1 FROM json_each(evidence_cache.payload,'$.intervals') o
    WHERE json_extract(o.value,'$.start')=json_extract(n.value,'$.start') AND json_extract(o.value,'$.end')=json_extract(n.value,'$.end'))
  ORDER BY 1 LIMIT 129
 )
)))`;
const gicValidReceipt=(v,key,source,now)=>v&&v.key===key&&v.source===source&&
 Number.isFinite(gicTime(v.issue))&&gicTime(v.issue)<=gicTime(v.capturedAt)&&gicTime(v.capturedAt)<=now&&gicTime(v.capturedAt)-gicTime(v.issue)<=12*3600000&&
 Array.isArray(v.intervals)&&v.intervals.length>0&&v.intervals.length<=128&&v.intervals.every(w=>gicInterval(w)&&(w.capturedAt==null||gicTime(v.issue)<=gicTime(w.capturedAt)&&gicTime(w.capturedAt)<=now))&&v.intervals.some(w=>gicNumeric(w.inches));
const gicValidMarker=(v,key,source,now)=>v&&v.key===key&&v.source===source&&Number.isFinite(gicTime(v.issue))&&gicTime(v.issue)<=gicTime(v.checkedAt)&&gicTime(v.checkedAt)<=now&&
 Array.isArray(v.windows)&&v.windows.length>0&&v.windows.length<=128&&v.windows.every(w=>gicInterval({...w,inches:null})&&Array.isArray(w.variants)&&w.variants.length===2&&w.variants.every(x=>gicNumeric(x.inches)&&gicTime(v.issue)<=gicTime(x.capturedAt)&&gicTime(x.capturedAt)<=gicTime(v.checkedAt))&&gicDifferent(w.variants[0].inches,w.variants[1].inches));

export function exactGridConflictCapture(properties,point,checkedAt,now){
 const p=properties,issue=gicTime(p?.updateTime),height=p?.elevation?.unitCode==='wmoUnit:m'&&Number.isFinite(p.elevation.value)?Math.round(p.elevation.value/0.3048):null;
 if(p?.gridId!==point.office||p.gridX!==point.x||p.gridY!==point.y||!(height>0)||!Number.isFinite(height)||
    !Number.isFinite(issue)||!['wmoUnit:mm','wmoUnit:cm','wmoUnit:m','wmoUnit:in'].includes(p?.snowfallAmount?.uom)||!validSnowIntervalInventory(p?.snowfallAmount?.values))return null;
 const v={key:gicKey(point,height),source:gicSource(point),issue:gicISO(issue),capturedAt:checkedAt,intervals:stormProviderIntervals(p)};
 return gicValidReceipt(v,v.key,v.source,now)?v:null;
}

function gicCompare(a,b){
 if(!a||!b||a.key!==b.key||a.source!==b.source||a.issue!==b.issue)return [];
 const old=new Map(a.intervals.filter(w=>gicNumeric(w.inches)).map(w=>[gicWindow(w),w])),windows=[];
 for(const w of b.intervals){
  const p=old.get(gicWindow(w));
  // Missing, shortened, or differently bounded buckets do not establish
  // a contradictory amount. Do not prorate or compare different windows.
  if(p&&gicNumeric(w.inches)&&gicDifferent(p.inches,w.inches))windows.push({start:w.start,end:w.end,variants:[{inches:p.inches,capturedAt:p.capturedAt||a.capturedAt},{inches:w.inches,capturedAt:w.capturedAt||b.capturedAt}]});
 }
 return windows;
}

function gicParse(row){try{return JSON.parse(row?.payload)}catch{return null}}

// At most one small anchor per exact cell/issue, insert-if-absent and read
// in an atomic batch to catch simultaneous first reads by two named bands.
// Legacy direct high-water receipts can also prove a contradiction. No
// additional publisher requests; the anchor is evidence, not a live value.
export async function checkGridIssueConflicts(db,groups,now,{scheduled=false}={}){
 const clock=gicISO(now),states=[];
 for(const {direct,saved} of groups){
  if(!direct.length)continue;
  const key=direct[0].key,source=direct[0].source,live=direct.filter(v=>v.key===key&&v.source===source),observed=[...saved.filter(v=>v.key===key&&v.source===source),...live];
  states.push({key,source,direct:live,observed,issues:[...new Set(live.map(v=>v.issue))],anchors:[],markers:[],storage:db?'available':'unavailable'});
 }
 if(!states.length)return new Map();
 // Batch every cell in the band together. Avoid parallel storage
 // transactions, and keep the foreground and minute sweep bounded.
 if(db)try{
  const statements=[],owners=[];
  for(const state of states)for(const issue of state.issues){
   const ordered=state.observed.filter(v=>v.issue===issue).sort((a,b)=>gicTime(a.capturedAt)-gicTime(b.capturedAt)),key=gicStorageKey('issue-anchor',ordered[0]);
   // Keep a single canonical first-value anchor per issue; a later read
   // can fill a newly published exact interval but never change its value.
   for(const v of ordered){
    const anchor={...v,intervals:v.intervals.filter(w=>gicNumeric(w.inches)).map(w=>({...w,capturedAt:v.capturedAt}))};
    statements.push(db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
     ON CONFLICT(cache_key) DO UPDATE SET payload=${gicAnchorMerge} WHERE ${gicAnchorNovel}`).bind(key,JSON.stringify(anchor),v.capturedAt));
   }
   statements.push(db.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').bind(key));
   owners.push({state,issue,index:statements.length-1});
  }
  const results=await db.batch(statements);
  for(const {state,issue,index} of owners){
   const anchor=gicParse(results[index]?.results?.[0]);
   if(gicValidReceipt(anchor,state.key,state.source,now)&&anchor.issue===issue)state.anchors.push(anchor);
   else state.storage='unverified';
  }
 }catch{for(const state of states)state.storage='unavailable'}
 for(const state of states)for(const issue of state.issues){
  const {key,source,anchors,observed,direct,markers}=state,variants=[...anchors,...observed].filter(v=>v.issue===issue),windows=new Map();
  for(const curr of direct.filter(v=>v.issue===issue))for(const prior of variants)for(const w of gicCompare(prior,curr))if(!windows.has(gicWindow(w)))windows.set(gicWindow(w),w);
  if(windows.size)markers.push({key,source,issue,checkedAt:clock,windows:[...windows.values()].slice(0,128)});
 }
 if(db)try{
  const statements=[],owners=[];
  for(const state of states){
   const {key,markers}=state,prefix=gicPrefix('issue-conflict',key);
   for(const v of markers)statements.push(db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind(gicStorageKey('issue-conflict',v),JSON.stringify(v),v.checkedAt));
   statements.push(db.prepare('SELECT payload FROM evidence_cache WHERE cache_key>=? AND cache_key<? ORDER BY cache_key DESC LIMIT 1').bind(prefix,prefix.slice(0,-1)+';'));
   owners.push({state,index:statements.length-1});
   if(scheduled){
    const horizon=gicISO(now-45*86400000);
    for(const kind of ['issue-anchor','issue-conflict']){
     const p=gicPrefix(kind,key);
     statements.push(db.prepare('DELETE FROM evidence_cache WHERE cache_key IN (SELECT cache_key FROM evidence_cache WHERE cache_key>=? AND cache_key<? LIMIT 50)').bind(p,p+horizon));
    }
   }
  }
  const results=await db.batch(statements);
  for(const {state,index} of owners){
   const {key,source,markers}=state,latest=gicParse(results[index]?.results?.[0]);
   if(gicValidMarker(latest,key,source,now)){
    const same=markers.findIndex(v=>v.issue===latest.issue);
    if(same<0)markers.push(latest);else markers[same]=latest;
   }else if(latest)state.storage='unverified';
  }
 }catch{for(const state of states)state.storage='unavailable'}
 return new Map(states.map(({source,markers,storage})=>[source,{markers:markers.sort((a,b)=>gicTime(b.issue)-gicTime(a.issue)),storage}]));
}

// The current marker can be newer than the payload when a source rolls
// back again. It is not a claim that the older issue contains those values.
export function applyGridIssueConflict(r,evidence,{exactOnly=false}={}){
 const marker=evidence?.markers?.find(v=>v.key===gicKey(r,r.gridElevationFt)&&v.source===r.source&&
   (exactOnly?gicTime(v.issue)===gicTime(r.issuedAt):gicTime(v.issue)>=gicTime(r.issuedAt)));
 if(!marker)return;
 r.gridIssueConflict=marker;r.stale=true;
 if(gicTime(marker.issue)===gicTime(r.issuedAt))r.gridDisputes=marker.windows;
 r.gridRead={...r.gridRead,state:'disputed',problem:gicTime(marker.issue)===gicTime(r.issuedAt)?'same-issue-grid-conflict':'newer-grid-issue-disputed'};
 // The previously retained raw receipt does not resolve a contradiction.
 delete r.rawGridArchive;
 if(r.retainedGrid&&gicTime(r.retainedGrid.issuedAt)===gicTime(marker.issue))delete r.retainedGridArchive;
 if(r.priorGrid&&gicTime(r.priorGrid.issuedAt)<=gicTime(marker.issue)){r.priorGrid={...r.priorGrid,complete24:null,state:'prior-only; same-cell forecast issue disputed'};}
}

// Exact issue keys for the bounded original-event history returned by the
// existing ledger. A conflict observed after onset still invalidates the
// same original issue if its two exact contradictory intervals overlap
// that event. It cannot replace the original with a later issue.
export async function markHistoricalGridIssueConflicts(db,reports,now,evidences){
 const queries=[],owners=[];
 for(const r of reports){
  const key=gicKey(r,r.gridElevationFt),source=r.source;
  for(const entry of (r.history||[]).filter(h=>h.original&&Number.isFinite(gicTime(h.issue)))){
   const known=evidences.get(source)?.markers?.find(v=>v.key===key&&v.issue===entry.issue);
   const apply=v=>{
    if(!gicValidMarker(v,key,source,now)||gicTime(v.issue)!==gicTime(entry.issue))return;
    if(!v.windows.some(w=>gicTime(w.start)<gicTime(entry.original.end)&&gicTime(w.end)>gicTime(entry.original.start)))return;
    if(!entry.originalGridDispute||gicTime(v.issue)<=gicTime(entry.originalGridDispute.issue))entry.originalGridDispute={issue:v.issue,checkedAt:v.checkedAt};
   };
   if(known){apply(known);continue}
   if(!db)continue;
   queries.push(db.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').bind(gicStorageKey('issue-conflict',{key,issue:entry.issue})));owners.push({apply,r});
  }
 }
 if(db&&queries.length)try{
  // D1 supports at most 100 statements in a batch; bounded archive
  // history usually needs much less. Keep the same budgeted DB surface.
  for(let at=0;at<queries.length;at+=50){
   const results=await db.batch(queries.slice(at,at+50));
   for(const [i,result] of results.entries())owners[at+i].apply(gicParse(result.results?.[0]));
  }
 }catch{for(const {r} of owners)r.originalGridConflictCheck='unavailable';return false}
 return true;
}
