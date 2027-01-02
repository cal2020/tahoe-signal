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
  // The composite downstream bulletin can begin with its first heading.
  line=line.replace(/^Caltrans downstream bulletin · (?=\*\*For )/,'');
  const heading=line.match(/^\*\*For (North|South|East|West)bound Traffic:\s*/i);
  if(heading){direction=heading[1][0].toUpperCase()+heading[1].slice(1).toLowerCase()+'bound';line=line.slice(heading[0].length);if(!line)continue}
  else if(line.startsWith('**')){direction='';continue}
  // Other source lines have independent direction/coverage and must
  // never inherit the highway bulletin heading.
  const independent=/^(?:CHP |Prior incident unverified · |Prior restriction unverified · |Caltrans QuickMap · |Caltrans downstream bulletin · |NV 511 |(?:R-[0-3]|R-1M|HT|RC|ROAD CLOSED|TS|TH|TTA|TTS|TTSD|MIN|MAX|ESC|VM|W) · |(?:Incomplete CHP|CHP coverage|CHP incident list|Lane impact))/i.test(line);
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
// Independently compare the existing eastbound CHP listings for the shared
// valley legs. Never treat a failed, repeated or absent poll as clearance.
// An archived earlier ticket is useful context but not a current incident.
const outboundIds=['return:80','return:50'];
const outboundLine=/^CHP (\d{6}[A-Z]{2}\d{4,6}) · [^\n]+ · EB · [^\n]+$/;
function outboundRead(run,road){
 const v=run?.outboundChp?.[road],at=roadHourTime(v?.checkedAt);
 if(!v||!Number.isFinite(at)||at>run.end+60000||at<run.start-120000||!Array.isArray(v.rows)||!Array.isArray(v.prior))return null;
 const good=lines=>lines.length<=30&&lines.every(s=>typeof s==='string'&&s.length<=600&&outboundLine.test(s))&&new Set(lines.map(s=>s.match(outboundLine)[1])).size===lines.length;
 if(!good(v.rows)||!good(v.prior))return null;
 return {...v,at,complete:v.complete===true&&v.truncated===false&&!v.prior.length};
}
// A complete eastbound listing can coexist with incomplete westbound coverage.
// Expose bounded public ticket summaries only, never raw dispatch or unrelated roads.
export function latestOutboundChpReceipt(run,coverage,now=Date.now()){
 const start=roadHourTime(run?.started),end=roadHourTime(run?.finished);
 const empty=road=>({road,checkedAt:null,listingComplete:false,current:[],prior:[],truncated:false});
 return outboundIds.map(road=>{
  if(!Number.isFinite(start)||!Number.isFinite(end)||start>end||end>now||!['ok','partial','failed'].includes(run?.status))return empty(road);
  const v=outboundRead({start,end,outboundChp:{[road]:coverage?.byRoad?.[road]?.eastboundChp}},road);
  if(!v||v.at>end)return empty(road);
  const official=line=>line.endsWith(' · https://m.chp.ca.gov/incident.aspx?id='+line.match(outboundLine)[1]);
  const current=v.rows.filter(official),prior=v.prior.filter(official);
  const valid=current.length===v.rows.length&&prior.length===v.prior.length;
  return {road,checkedAt:v.checkedAt,listingComplete:run.status!=='failed'&&v.complete&&valid,current,prior,truncated:!!v.truncated};
 });
}
function outboundComparison(sampled,clean,truncated){
 return outboundIds.map(road=>{
  const captures=sampled.map(r=>outboundRead(r,road));
  const latest=captures.at(-1),events=[];
  let compared=0,missing=false;
  for(let i=1;i<captures.length;i++){
   const a=captures[i-1],b=captures[i];
   if(!a?.complete||!b?.complete||b.at<a.at||b.at-a.at>roadHourMaxGap){missing=true;continue}
   if(b.at===a.at){if(JSON.stringify(a.rows)!==JSON.stringify(b.rows))missing=true;continue}
   compared++;
   const byId=rows=>new Map(rows.map(s=>[s.match(outboundLine)[1],s]));
   const before=byId(a.rows),after=byId(b.rows);
   const added=[...after].filter(([id,line])=>before.get(id)!==line).map(([,line])=>line);
   const removed=[...before].filter(([id])=>!after.has(id)).map(([,line])=>line);
   if(added.length||removed.length)events.push({from:a.checkedAt,through:b.checkedAt,added,removed});
  }
  const limited=events.length>12;
  return {road,state:clean&&!truncated&&!missing&&!limited&&compared>0&&latest?.complete?'compared':'unverified',checkedAt:latest?.checkedAt||null,compared,
   current:latest?.rows??[],prior:latest?.prior??[],listingComplete:latest?.complete===true,events:events.slice(-12),truncated:limited||!!latest?.truncated};
 });
}
// A chain-control checkpoint is independent of the combined road bulletin and
// CHP incident inventory. Retain exact ID, direction, place and source clocks;
// never infer a release from an omitted or replaced marker.
const checkpointRoads=['80','50','88','89','267','28'];
const checkpointLine=/^(R-[0-3]|R-1M|HT|RC|MIN|MAX|TTSD|TS|TH|TTA|TTS|ESC|VM|W) · (.+)$/;
const checkpointLimit=256,checkpointChangeLimit=80;
function checkpointRead(run,road){
 const c=run?.checkpoints?.[road],checkedAt=roadHourTime(run?.checkpointAt);
 if(!c||!Number.isFinite(checkedAt)||checkedAt>run.end+60000||checkedAt<run.start-120000||!Array.isArray(c.rows)||!c.rows.length||c.rows.length>checkpointLimit)return null;
 const rows=new Map(),duplicates=new Set();let incomplete=c.verified!==true&&c.verified!==1;
 for(const r of c.rows){
  const line=typeof r?.line==='string'&&r.line.length<=400?r.line.match(checkpointLine):null,at=roadHourTime(r?.at),issueAt=r?.issueAt==null?null:roadHourTime(r.issueAt);
  if(typeof r?.id!=='string'&&typeof r?.id!=='number'||!String(r.id).trim()||String(r.id).length>120||!line||!Number.isFinite(at)||at>checkedAt||checkedAt-at>1800000||issueAt!==null&&(!Number.isFinite(issueAt)||issueAt>at)){incomplete=true;continue}
  const id=String(r.id);
  if(rows.has(id)||duplicates.has(id)){rows.delete(id);duplicates.add(id);incomplete=true;continue}
  rows.set(id,{id,code:line[1],place:line[2],at,issueAt,line:r.line});
 }
 return {rows,complete:!incomplete&&rows.size===c.rows.length,checkedAt};
}
function checkpointComparison(sampled,clean,runsTruncated){
 return checkpointRoads.map(road=>{
  const captures=sampled.map(r=>checkpointRead(r,road)),latest=captures.at(-1),events=[],matched=new Set();
  let missing=false,conflicts=0;
  for(let i=1;i<captures.length;i++){
   const a=captures[i-1],b=captures[i];
   if(!a||!b||b.checkedAt<=a.checkedAt||b.checkedAt-a.checkedAt>roadHourMaxGap){missing=true;continue}
   if(!a.complete||!b.complete||a.rows.size!==b.rows.size)missing=true;
   for(const [id,before] of a.rows){
    const after=b.rows.get(id);
    if(!after||before.place!==after.place){missing=true;continue}
    if(after.at<before.at||before.issueAt!==null&&(after.issueAt===null||after.issueAt<before.issueAt)||before.code!==after.code&&(after.at<=before.at||after.issueAt===null||after.issueAt<=before.at)){missing=true;conflicts++;continue}
    matched.add(id);
    if(before.code!==after.code)events.push({id,place:before.place,from:before.code,to:after.code,previousObservedAt:roadHourIso(before.at),observedAt:roadHourIso(after.at),issueAt:roadHourIso(after.issueAt)});
   }
   if([...b.rows.keys()].some(id=>!a.rows.has(id)))missing=true;
  }
  const truncated=events.length>checkpointChangeLimit;
  return {road,state:clean&&!runsTruncated&&!missing&&!truncated&&matched.size>0&&latest?.complete?'compared':'unverified',checkedAt:latest?roadHourIso(latest.checkedAt):null,matched:matched.size,conflicts,changes:events.length,events:events.slice(-checkpointChangeLimit),truncated};
 });
}
// Diagnose why combined road comparisons are incomplete, using only the
// already archived public source flags. These receipts are not road status
// or proof of unchanged conditions between observations.
function roadGapReasons(run,road){
 if(!['ok','partial'].includes(run.status))return ['poll-unverified'];
 const fact=run.routeChecks?.[road];
 const gaps=[];
 if(!fact||fact.sourceMissing===true||fact.sourceMissing===1)gaps.push('route-evidence-missing');
 else if(road.startsWith('nv:')){
  if(fact.restrictionsIncomplete!==false&&fact.restrictionsIncomplete!==0)gaps.push('nv-restrictions');
  if(fact.incidentCovered!==true&&fact.incidentCovered!==1)gaps.push('nv-incidents');
 }else{
  if(!fact.bulletinAt||!Number.isFinite(roadHourTime(fact.bulletinAt)))gaps.push('ca-bulletin');
  if(!road.startsWith('return:')&&fact.pointsVerified!==true&&fact.pointsVerified!==1)gaps.push('ca-checkpoints');
  if(fact.chpCovered!==true&&fact.chpCovered!==1)gaps.push('chp-incidents');
  if(fact.conflict===true||fact.conflict===1)gaps.push('restriction-conflict');
 }
 if(run.missing?.includes(road))gaps.push('route-unavailable');
 if(!gaps.length&&(run.incomplete?.includes(road)||fact?.incomplete===true||fact?.incomplete===1))gaps.push('unresolved-restriction');
 return gaps.length?gaps:['coverage-not-verified'];
}
function roadGapReceipt(sampled,road,covered){
 const reasons=new Map();let gapChecks=0;
 for(const run of sampled){
  if(covered(run,road))continue;
  gapChecks++;
  for(const reason of roadGapReasons(run,road)){
   const p=reasons.get(reason)||{reason,checks:0,lastAt:null};
   p.checks++;
   if(Number.isFinite(run.end))p.lastAt=roadHourIso(run.end);
   reasons.set(reason,p);
  }
 }
 return {gapChecks,gaps:[...reasons.values()]};
}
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
  return {road,state:comparable?'compared':'unverified',changes:orderedEvents.filter(e=>e.road===road).length,...roadGapReceipt(sampled,road,covered)};
 });
 return {state:rows.every(r=>r.state==='compared')?'compared':'partial',previousCheckedAt,checkedAt,from:prior.finished,through:current.finished,checkCount:sampled.length,changes:orderedEvents.length,truncated,pollContinuity:clean?'verified':'unverified',rows,events:orderedEvents,outboundChp:outboundComparison(sampled,clean,truncated),checkpointComparison:checkpointComparison(sampled,clean,runsTruncated)};
}

// Project route coverage and bounded checkpoint receipts from existing run
// records. Do not copy subscriber data or delivery details.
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
    json_extract(${valid},'$.coverage.checkpointsAt') AS checkpointAt,
    (SELECT json_group_object(key,json_object('sourceMissing',json_extract(value,'$.sourceMissing'),'bulletinAt',json_extract(value,'$.bulletinAt'),'pointsVerified',json_extract(value,'$.pointsVerified'),'chpCovered',json_extract(value,'$.chpCovered'),'conflict',json_extract(value,'$.conflict'),'incomplete',json_extract(value,'$.incomplete'),'restrictionsIncomplete',json_extract(value,'$.restrictionsIncomplete'),'incidentCovered',json_extract(value,'$.incidentCovered'))) FROM json_each(${valid},'$.coverage.byRoad')) AS routeChecks,
    (SELECT json_group_object(key,json_object('verified',json_extract(value,'$.pointsVerified'),'rows',json_extract(value,'$.checkpointReceipts'))) FROM json_each(${valid},'$.coverage.byRoad') WHERE key IN ('80','50','88','89','267','28')) AS checkpoints,
    json_extract(${valid},'$.coverage.byRoad."return:80".eastboundChp') AS eastbound80,
    json_extract(${valid},'$.coverage.byRoad."return:50".eastboundChp') AS eastbound50,
    (SELECT json_group_array(key) FROM json_each(${valid},'$.coverage.byRoad')
     WHERE CASE WHEN key LIKE 'nv:%' THEN json_extract(value,'$.incidentCovered')=1 AND json_extract(value,'$.restrictionsIncomplete')=0 AND COALESCE(json_extract(value,'$.incomplete'),0)=0
      WHEN key LIKE 'return:%' THEN json_extract(value,'$.chpCovered')=1 AND json_extract(value,'$.bulletinAt') IS NOT NULL AND COALESCE(json_extract(value,'$.incomplete'),0)=0
      ELSE json_extract(value,'$.pointsVerified')=1 AND json_extract(value,'$.chpCovered')=1 AND json_extract(value,'$.bulletinAt') IS NOT NULL AND COALESCE(json_extract(value,'$.conflict'),0)=0 END) AS verifiedRoads
     FROM monitor_runs WHERE started>=? AND started<=? ORDER BY started LIMIT ${roadHourRunLimit+1}`).bind(roadHourIso(p-2*roadHourMaxGap),checkedAt),
   db.prepare(`SELECT id,road,time,previous_time,old_status,new_status,old_report,report,source,kind FROM road_events WHERE time>? AND time<=? AND kind='change' AND road IN (${roadHourIds.map(()=>'?').join(',')}) ORDER BY time,id LIMIT ${roadHourEventLimit+1}`).bind(roadHourIso(p-roadHourMaxGap),checkedAt,...roadHourIds)
  ]);
  const runs=roadHourArray(r.results),events=roadHourArray(e.results);
  const read=v=>{try{return JSON.parse(v)}catch{return null}};
  return compareHourlyRoadHistory(runs.slice(0,roadHourRunLimit).map(v=>({...v,missing:roadHourParseArray(v.missing),incomplete:v.incomplete==null?[]:roadHourParseArray(v.incomplete),verifiedRoads:roadHourParseArray(v.verifiedRoads),checkpoints:read(v.checkpoints),routeChecks:read(v.routeChecks),outboundChp:{'return:80':read(v.eastbound80),'return:50':read(v.eastbound50)}})),events.slice(0,roadHourEventLimit),previousCheckedAt,checkedAt,{runsTruncated:runs.length>roadHourRunLimit,eventsTruncated:events.length>roadHourEventLimit});
 }catch{return roadHourEmpty(previousCheckedAt,checkedAt,'unavailable')}
}
