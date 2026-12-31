import {CORRIDOR_NAMES} from './road-snapshot.js';

const roadHourIds=Object.keys(CORRIDOR_NAMES),roadHourMaxGap=600000,roadHourRunLimit=180,roadHourEventLimit=80,roadHourLineLimit=4;
const roadHourTime=v=>typeof v==='string'?Date.parse(v):NaN;
const roadHourIso=ms=>new Date(ms).toISOString();
const roadHourArray=v=>Array.isArray(v)?v:[];
const roadHourParseArray=v=>{try{const x=JSON.parse(v);return Array.isArray(x)?x:null}catch{return null}};
const roadHourValidStatus=v=>['closure','hold','chains','advisory','report','clear','unavailable'].includes(v);
// A Caltrans bulletin direction can be supplied by a heading or by the
// same-line heading emitted by the return-corridor filter. Compare the
// resulting directional statements, not the heading and text separately.
function roadHourLines(v){
 let direction='';const lines=[];
 for(let line of String(v||'').split('\n').map(s=>s.trim()).filter(Boolean)){
  if(line.startsWith('[')){direction='';continue}
  const heading=line.match(/^\*\*For (North|South|East|West)bound Traffic:\s*/i);
  if(heading){direction=heading[1][0].toUpperCase()+heading[1].slice(1).toLowerCase()+'bound';line=line.slice(heading[0].length);if(!line)continue}
  else if(line.startsWith('**')){direction='';continue}
  // Other source lines have independent direction/coverage and must
  // never inherit the highway bulletin heading.
  const independent=/^(?:CHP |Prior incident unverified · |Caltrans QuickMap · |NV 511 |(?:R-[0-3]|HT|RC|TTA|MAX) · |(?:Incomplete CHP|CHP coverage|CHP incident list|Lane impact))/i.test(line);
  if(direction&&!independent&&!line.toLowerCase().startsWith(direction.toLowerCase()))line=direction+' · '+line;
  lines.push(line);
 }
 return [...new Set(lines)];
}
function roadHourEventReceipt(e){
 const old=roadHourLines(e.old_report),next=roadHourLines(e.report),added=next.filter(s=>!old.includes(s)),removed=old.filter(s=>!next.includes(s));
 // Put closure/hold and incident text ahead of derived checkpoint summaries.
 const priority=s=>/is closed|closure|closed at|traffic hold|^CHP |^NV 511 /i.test(s)?0:/^R-[123] · |^HT · |^RC · /i.test(s)?1:2;
 const compact=rows=>rows.sort((a,b)=>priority(a)-priority(b)).slice(0,roadHourLineLimit).map(s=>s.length>400?s.slice(0,397)+'…':s);
 return {id:e.id,road:e.road,observedAt:e.time,previousObservedAt:e.previous_time||null,from:e.old_status,to:e.new_status,source:e.source,
  added:compact(added),removed:compact(removed),addedCount:added.length,removedCount:removed.length};
}
function roadHourEmpty(previousCheckedAt,checkedAt,state){return {state,previousCheckedAt:previousCheckedAt||null,checkedAt,from:null,through:null,checkCount:0,changes:null,truncated:false,rows:roadHourIds.map(road=>({road,state:'unverified',changes:null})),events:[]}}
// A zero count is meaningful only if the adjacent hourly boundaries and
// all intervening road polls are covered. Individual valid archived changes
// remain useful during a gap. A listing disappearance is not clearance.
export function compareHourlyRoadHistory(runs,events,previousCheckedAt,checkedAt,{runsTruncated=false,eventsTruncated=false}={}){
 const p=roadHourTime(previousCheckedAt),c=roadHourTime(checkedAt);
 if(!Number.isFinite(p)||!Number.isFinite(c)||c<=p||c-p>2*3600000)return roadHourEmpty(previousCheckedAt,checkedAt,'baseline-missing');
 const ordered=roadHourArray(runs).map(r=>({...r,start:roadHourTime(r.started),end:roadHourTime(r.finished)})).sort((a,b)=>a.start-b.start);
 const complete=ordered.filter(r=>Number.isFinite(r.start)&&Number.isFinite(r.end)&&r.end>=r.start&&r.end<=c);
 const latestAt=t=>complete.filter(r=>r.end<=t).sort((a,b)=>b.end-a.end)[0];
 const prior=latestAt(p),current=latestAt(c);
 const bounded=prior&&current&&current.end>prior.end&&p-prior.end<=roadHourMaxGap&&c-current.end<=roadHourMaxGap;
 if(!bounded)return roadHourEmpty(previousCheckedAt,checkedAt,'boundary-unverified');
 const sampled=ordered.filter(r=>r.start>=prior.start&&r.start<=current.start);
 const clean=!runsTruncated&&sampled[0]?.id===prior.id&&sampled.at(-1)?.id===current.id&&sampled.every((r,i)=>Number.isFinite(r.end)&&r.end>=r.start&&r.end-r.start<=roadHourMaxGap&&(!i||r.start>=sampled[i-1].end&&r.end-sampled[i-1].end<=roadHourMaxGap));
 const covered=(r,road)=>['ok','partial'].includes(r.status)&&Array.isArray(r.missing)&&Array.isArray(r.incomplete)&&Array.isArray(r.verifiedRoads)&&!r.missing.includes(road)&&!r.incomplete.includes(road)&&r.verifiedRoads.includes(road);
 const candidates=roadHourArray(events).filter(e=>e.kind==='change'&&roadHourIds.includes(e.road)&&roadHourTime(e.time)>prior.end&&roadHourTime(e.time)<=current.end);
 const distinct=new Set(),valid=candidates.filter(e=>{
  if(typeof e.id!=='string'||!e.id||distinct.has(e.id)||!roadHourValidStatus(e.old_status)||!roadHourValidStatus(e.new_status)||typeof e.report!=='string'||typeof e.old_report!=='string')return false;
  distinct.add(e.id);return true;
 });
 const truncated=runsTruncated||eventsTruncated||valid.length!==candidates.length||valid.length>roadHourEventLimit;
 const orderedEvents=valid.sort((a,b)=>roadHourTime(a.time)-roadHourTime(b.time)||a.id.localeCompare(b.id)).slice(0,roadHourEventLimit).map(roadHourEventReceipt);
 const rows=roadHourIds.map(road=>{
  const comparable=clean&&!truncated&&sampled.every(r=>covered(r,road));
  return {road,state:comparable?'compared':'unverified',changes:orderedEvents.filter(e=>e.road===road).length};
 });
 return {state:rows.every(r=>r.state==='compared')?'compared':'partial',previousCheckedAt,checkedAt,from:prior.finished,through:current.finished,checkCount:sampled.length,changes:orderedEvents.length,truncated,rows,events:orderedEvents};
}

// Project only per-route coverage flags from the existing run records. Do
// not copy large checkpoint receipts, subscriber data or delivery details.
// Two bounded indexed reads, once per natural hourly archive; no source poll
// or notification is triggered. Older runs without per-route facts cannot
// certify unchanged conditions.
export async function readHourlyRoadHistory(db,previousCheckedAt,checkedAt){
 const p=roadHourTime(previousCheckedAt),c=roadHourTime(checkedAt);
 if(!Number.isFinite(p)||!Number.isFinite(c)||c<=p||c-p>2*3600000)return roadHourEmpty(previousCheckedAt,checkedAt,'baseline-missing');
 const valid="CASE WHEN json_valid(detail) THEN detail ELSE '{}' END";
 try{
  const [r,e]=await db.batch([
   db.prepare(`SELECT id,started,finished,status,json_extract(${valid},'$.unavailableRoads') AS missing,json_extract(${valid},'$.incomplete') AS incomplete,
    (SELECT json_group_array(key) FROM json_each(${valid},'$.coverage.byRoad')
     WHERE CASE WHEN key LIKE 'nv:%' THEN json_extract(value,'$.incidentCovered')=1 AND json_extract(value,'$.restrictionsIncomplete')=0 AND COALESCE(json_extract(value,'$.incomplete'),0)=0
      WHEN key LIKE 'return:%' THEN json_extract(value,'$.chpCovered')=1 AND json_extract(value,'$.bulletinAt') IS NOT NULL AND COALESCE(json_extract(value,'$.incomplete'),0)=0
      ELSE json_extract(value,'$.pointsVerified')=1 AND json_extract(value,'$.chpCovered')=1 AND json_extract(value,'$.bulletinAt') IS NOT NULL AND COALESCE(json_extract(value,'$.conflict'),0)=0 END) AS verifiedRoads
     FROM monitor_runs WHERE started>=? AND started<=? ORDER BY started LIMIT ${roadHourRunLimit+1}`).bind(roadHourIso(p-2*roadHourMaxGap),checkedAt),
   db.prepare(`SELECT id,road,time,previous_time,old_status,new_status,old_report,report,source,kind FROM road_events WHERE time>? AND time<=? AND kind='change' AND road IN (${roadHourIds.map(()=>'?').join(',')}) ORDER BY time,id LIMIT ${roadHourEventLimit+1}`).bind(roadHourIso(p-roadHourMaxGap),checkedAt,...roadHourIds)
  ]);
  const runs=roadHourArray(r.results),events=roadHourArray(e.results);
  return compareHourlyRoadHistory(runs.slice(0,roadHourRunLimit).map(v=>({...v,missing:roadHourParseArray(v.missing),incomplete:v.incomplete==null?[]:roadHourParseArray(v.incomplete),verifiedRoads:roadHourParseArray(v.verifiedRoads)})),events.slice(0,roadHourEventLimit),previousCheckedAt,checkedAt,{runsTruncated:runs.length>roadHourRunLimit,eventsTruncated:events.length>roadHourEventLimit});
 }catch{return roadHourEmpty(previousCheckedAt,checkedAt,'unavailable')}
}
