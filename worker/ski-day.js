import {operationWatchStatus,operationLimitedService} from './operation-watch-status.js';
import {reviewedLiftDecision,reviewedLiftResolution,verifiedReviewedLiftOpening} from './facebook-operations.js';
import {stakeImageReceipt,compareStakeImages} from './camera-receipt.js';
import {kirkwoodRelayLiftConflicts} from './relay-lifts.js';
import {hourlyRoadSigns,compareHourlyRoadSigns} from './road-evidence.js';
import {compareMountainObservations} from './mountain-observations.js';
import {compareTravelTimes,reconcileTravelTimes} from './travel-times.js';
import {writtenSnowPageDifference} from './written-snow.js';
import {compareWrittenForecast} from './written-forecast-comparison.js';
import {compareResortAdvisory} from './resort-commentary-advisory.js';
import {publishedSnowValue,snowStationsFingerprint,qualifyLegacyVailSnow} from './snow.js';
import {RESORTS} from './resorts.js';
// Ski-day observations are samples of the operator's inventory, never a
// reconstruction of unsampled hours or a promise of access tomorrow.
const skiPT=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
function localSkiTime(ms){
 const {year,month,day,hour,minute}=Object.fromEntries(skiPT.formatToParts(ms).map(k=>[k.type,k.value]));
 return {date:year+'-'+month+'-'+day,minute:Number(hour)*60+Number(minute)};
}
const calendarShift=(date,days)=>{const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)};
function skiCount(open,total){
 if(!Number.isInteger(open)||!Number.isInteger(total)||open<0||total<=0||open>total)return null;
 return {open,total,percent:Math.round(100*open/total)};
}
// Duplicate publisher IDs or missing identity prevent an exact inventory
// count. Distinct IDs may legitimately share a displayed name.
const liftStableKey=l=>String(l.id??'');
function liftIdentityVerified(inventory){const keys=inventory.map(liftStableKey);return !!keys.length&&keys.every(Boolean)&&new Set(keys).size===keys.length}
export function skiSample(r,now){
 const time=Date.parse(r?.issuedAt),check=Date.parse(r?.observedAt);
 if(r?.unavailable||r?.olderResponseAt||r?.stale||(!r?.lifts?.length&&!r?.terrain)||![time,check].every(Number.isFinite)||check>now+60000||time>check+60000||check-time>7200000||now-check>600000)return null;
 const t=localSkiTime(time);
 if(t.date!==localSkiTime(now).date||t.minute<510||t.minute>=960)return null;
 const inventory=r.lifts||[],identity=liftIdentityVerified(inventory),lifts=!identity||inventory.some(l=>!l.status||l.status==='Unknown')?null:skiCount(inventory.filter(l=>l.status==='Open').length,inventory.length);
 const trails=r.terrain&&!r.terrain.unknown&&!r.terrain.sourceConflict?skiCount(r.terrain.open,r.terrain.total):null;
 return {id:r.id,date:t.date,issuedAt:r.issuedAt,observedAt:r.observedAt,lifts,trails,openLiftIds:identity?inventory.filter(l=>l.status==='Open').map(liftStableKey):null,liftInventoryIds:identity?inventory.map(liftStableKey):null,held:inventory.filter(l=>l.status==='Hold').length,source:r.source};
}
export function skiRollup(samples,key){
 const scoped=samples.filter(s=>s?.[key]),list=scoped.map(s=>s[key]);
 let open=list.reduce((a,v)=>a+v.open,0),total=list.reduce((a,v)=>a+v.total,0);
 if(key==='lifts'){
  // The two Palisades areas share the publisher and can list a connector
  // twice. Do not sum it twice; inconsistent sampled states cannot certify
  // an exact combined count. Other resorts' identical numeric IDs are local.
  const a=scoped.find(s=>s.id==='alpine'),b=scoped.find(s=>s.id==='palisades');
  const identities=s=>{
   const ids=s?.liftInventoryIds||s?.rawOperations?.inventory?.map(liftStableKey);
   const running=s?.openLiftIds;
   return s&&Array.isArray(ids)&&Array.isArray(running)&&ids.length===s.lifts.total&&new Set(ids).size===ids.length&&ids.every(Boolean)&&running.length===s.lifts.open&&new Set(running).size===running.length&&running.every(id=>ids.includes(id))?{ids:new Set(ids),open:new Set(running)}:null;
  };
  if(a?.source&&a.source===b?.source){
   const left=identities(a),right=identities(b);
   if(left&&right)for(const id of left.ids)if(right.ids.has(id)){
    if(left.open.has(id)!==right.open.has(id))return null;
    total--;if(left.open.has(id))open--;
   }
  }
 }
 const value=skiCount(open,total);
 return value&&{...value,resorts:list.length};
}
// Coverage describes actual dated check receipts, not a reconstruction of
// operations between observations. An identical stored row is not a reread,
// and a repeated publication cannot create a new independent issue.
function skiDayCoverage(rows,date,elapsedMinute,now){
 const end=Math.min(959,elapsedMinute),expectedBuckets=end<510?0:Math.floor((end-510)/5)+1;
 const issues=new Set(),reads=new Set(),buckets=new Set();let first=null,last=null;
 for(const row of rows){
  const issue=Date.parse(row.issuedAt),check=Date.parse(row.observedAt);
  if(![issue,check].every(Number.isFinite)||check>now||issue>check+60000||check-issue>7200000)continue;
  const published=localSkiTime(issue),observed=localSkiTime(check);
  const validCount=c=>c&&!!skiCount(c.open,c.total);
  if(published.date!==date||published.minute<510||published.minute>=960||observed.date!==date||observed.minute<510||observed.minute>end||!validCount(row.lifts)&&!validCount(row.trails))continue;
  const key=JSON.stringify([row.source||null,issue]);
  issues.add(key);reads.add(JSON.stringify([key,check]));buckets.add(Math.floor((observed.minute-510)/5));
  first=first===null?check:Math.min(first,check);last=last===null?check:Math.max(last,check);
 }
 return {date,expectedBuckets,observedBuckets:buckets.size,missingBuckets:expectedBuckets-buckets.size,distinctIssues:issues.size,repeatedReads:reads.size-issues.size,
  firstObservedAt:first===null?null:new Date(first).toISOString(),lastObservedAt:last===null?null:new Date(last).toISOString(),
  scope:'Five-minute daytime check buckets with a valid published lift or trail count; not continuous access or proof of publisher coverage.'};
}
export function summarizeSkiDay(reports,history,now){
 const {date,minute}=localSkiTime(now),inDay=minute>=510&&minute<960;
 const yesterday=calendarShift(date,-1);
 const current=reports.map(r=>skiSample(r,now)).filter(Boolean);
 const earliest=calendarShift(date,-7);
 const rows=[...history,...current].filter(s=>s&&s.date>=earliest&&s.date<=date&&Date.parse(s.issuedAt)<=now+60000&&localSkiTime(Date.parse(s.issuedAt)).date===s.date);
 const day=minute<510?yesterday:date;
 const display=[],days={};
 for(const report of reports){
  const own=rows.filter(s=>s.id===report.id&&s.date===day&&(s.lifts||s.trails)).sort((a,b)=>a.issuedAt.localeCompare(b.issuedAt));
  const latest=own.filter(s=>s.lifts).at(-1)||own.at(-1)||null;
  const high=own.filter(s=>s.lifts).reduce((a,s)=>!a||s.lifts.open>=a.lifts.open?s:a,null)||own.at(-1)||null;
  const terrainHigh=own.filter(s=>s.trails).reduce((a,s)=>!a||s.trails.open>=a.trails.open?s:a,null);
  const live=current.find(s=>s.id===report.id);
  const prior=rows.filter(s=>s.id===report.id&&s.date<date&&s.lifts?.open>0).sort((a,b)=>b.date.localeCompare(a.date)||b.lifts.open-a.lifts.open||b.issuedAt.localeCompare(a.issuedAt))[0]||null;
  const shown=inDay?live:high;
  if(shown)display.push(shown);else if(!inDay&&terrainHigh)display.push(terrainHigh);
  days[report.id]={date:day,inDay,high,terrainHigh,latest,previousOperating:prior,shown:shown||null,samples:new Set(own.map(s=>s.issuedAt)).size,coverage:skiDayCoverage(own,day,day===date?minute:959,now)};
 }
 // A common five-minute observation bucket measures simultaneous coverage,
 // independently of the sum of individual mountain peaks.
 const buckets=new Map();for(const s of rows.filter(s=>s.date===day)){
  const b=Math.floor(Date.parse(s.observedAt)/300000)*300000;if(!Number.isFinite(b))continue;
  const group=buckets.get(b)||new Map(),prior=group.get(s.id);
  if(!prior||Date.parse(s.issuedAt)>Date.parse(prior.issuedAt)||(s.issuedAt===prior.issuedAt&&Date.parse(s.observedAt)>Date.parse(prior.observedAt)))group.set(s.id,s);
  buckets.set(b,group);
 }
 const combined=[...buckets].map(([at,group])=>{
  const sample=[...group.values()];
  return {at:new Date(at).toISOString(),lifts:skiRollup(sample,'lifts'),trails:skiRollup(sample,'trails'),trailsAtLiftSample:skiRollup(sample.filter(s=>s.lifts),'trails')};
 });
 // First prefer equal reporting coverage, then the highest reported count,
 // then the latest actual observation bucket for an exact tie.
 const peak=key=>combined.filter(s=>s[key]).sort((a,b)=>b[key].resorts-a[key].resorts||b[key].open-a[key].open||Date.parse(b.at)-Date.parse(a.at))[0]||null;
 const liftRows=rows.filter(s=>s.date===day&&Array.isArray(s.openLiftIds));const distinct=new Set(liftRows.flatMap(s=>s.openLiftIds.map(id=>(['palisades','alpine'].includes(s.id)?'palisades':s.id)+':'+id)));
 const coverage=Object.values(days).map(d=>d.coverage).reduce((sum,c)=>({expectedBuckets:sum.expectedBuckets+c.expectedBuckets,observedBuckets:sum.observedBuckets+c.observedBuckets,missingBuckets:sum.missingBuckets+c.missingBuckets,distinctIssues:sum.distinctIssues+c.distinctIssues,repeatedReads:sum.repeatedReads+c.repeatedReads}),{expectedBuckets:0,observedBuckets:0,missingBuckets:0,distinctIssues:0,repeatedReads:0});
 return {days,overall:{date:day,inDay,coverage,expectedResorts:new Set(reports.map(r=>r.id)).size,lifts:skiRollup(display,'lifts'),trails:skiRollup(display,'trails'),represented:display.length,simultaneous:{lifts:peak('lifts'),trails:peak('trails')},distinctLifts:liftRows.length?{open:distinct.size,resorts:new Set(liftRows.map(s=>s.id)).size}:null}};
}
// Keep the observational archive intact. Operational access comes from dated
// resort notices, never from assuming a zero lift sample means a day closure.
export function withOperatingAccess(feed,ops,now=Date.now()){
 const date=localSkiTime(now).date,closures=(ops?.closures||[]).filter(c=>c.date===date),closed=new Set(closures.flatMap(c=>c.areas));
 const ids=['heavenly','kirkwood','northstar','palisades','alpine','rose'],areas=ids.map(id=>({id,state:closed.has(id)?'closed':'not-confirmed',notice:closures.find(c=>c.areas.includes(id))||null}));
 // Keep raw inventory. A reviewed named damage decision survives news retention.
 for(const area of areas){
  const r=feed.reports.find(x=>x.id===area.id),seen=new Set(),notices=[];
  const decisions=ops?.facebook?.liftDecisions||[],news=ops?.facebook?.updates||[];
  for(const p of [...decisions,...news.filter(n=>!decisions.some(d=>n.source===d.source))]){
   if(p.kind!=='lift'||p.previous||!p.areas.includes(area.id)||p.date&&p.date!==date||seen.has(p.lift))continue;
   seen.add(p.lift);
   if(p.status!=='closed'||!/^[0-9]{1,2}$/.test(p.lift))continue;
   const lift=r?.lifts?.find(l=>p.liftId?String(l.id)===p.liftId:new RegExp('^#'+p.lift+'(?:\\s|$)').test(l.name));
   if(p.reviewedDecision){
    if(p.resolution||verifiedReviewedLiftOpening(feed,now))continue;
    // Do not expose scheduled hours, or an unverified Open, as usable
    // access. An earlier closure is not today's confirmed closure.
    notices.push({id:p.liftId,name:lift?.name||'Chair 4 (Sunrise)',status:p.reopeningUnverified||!lift||lift.status==='Open'||r.unavailable||r.stale||r.olderResponseAt||r.operationDispute?.lifts?'Unknown':'Closed',
     listed:lift?.status||null,issuedAt:p.issuedAt,source:p.source,reopeningUnverified:!!p.reopeningUnverified||!lift||lift.status==='Open'});
    continue;
   }
   if(!lift||lift.status!=='Scheduled'||!p.reviewed&&!p.damage&&Date.parse(r.issuedAt)>Date.parse(p.issuedAt))continue;
   const opened=r.opportunityHistory?.lifts?.find(h=>String(h.id)===String(lift.id))?.lastOpen?.issuedAt;
   if(Date.parse(opened)>Date.parse(p.issuedAt)&&Date.parse(opened)<=now)continue;
   notices.push({id:String(lift.id),name:lift.name,status:'Closed',listed:lift.status,issuedAt:p.issuedAt,source:p.source});
  }
  if(notices.length)area.liftNotices=notices;
 }
 const access={date,closed:areas.filter(a=>a.state==='closed').length,total:ids.length,allClosed:areas.every(a=>a.state==='closed'),areas,rawInventory:true};
 return {...feed,...(ops?.facebook?{facebook:ops.facebook}:{}),closures:ops?.closures||[],plans:ops?.plans||[],overall:{...feed.overall,access},reports:feed.reports.map(r=>({...r,operatingAccess:areas.find(a=>a.id===r.id)||null}))};
}

export async function withReviewedOperatingAccess(db,feed,ops,now=Date.now()){
 const resolution=await reviewedLiftResolution(db,now,verifiedReviewedLiftOpening(feed,now)||ops?.facebook?.liftDecisions?.[0]?.resolution);
 const decision=reviewedLiftDecision(now,resolution);
 const facebook=ops?.facebook?{...ops.facebook,liftDecisions:decision?[decision]:[]}:{liftDecisions:decision?[decision]:[],pages:[],updates:[],closures:[],asOf:new Date(now).toISOString()};
 return withOperatingAccess(feed,{...ops,facebook},now);
}

// Preserve exactly what the sampled operator inventory establishes. An Open
// record is not a skier's passage, a closed lift is not a closed terrain zone,
// and repeated reads of one publication aren't separate operating samples.
const fullNamedLift=l=>l&&l.id!=null&&l.status==='Open'&&!l.sourceConflict&&!l.relayLiftConflict&&!l.facebookClosure&&!operationLimitedService(l);
// Read a bounded archive range, projecting lift publications only. The
// receipt is a sample, not an assertion about what happened between reads.
const opportunityHoursCache=new WeakMap();
export async function readOpportunityHours(db,now){
 const today=localSkiTime(now).date,start=calendarShift(today,-7);
 const checkedAt=new Date(now).toISOString();
 const unavailable={state:'unavailable',checkedAt,rowsRead:0,rowsRejected:0,samples:[]};
 if(!db)return unavailable;
 const cached=opportunityHoursCache.get(db);
 if(cached?.today===today&&now>=cached.at&&now-cached.at<300000)return cached.value;
 try{
  const result=await db.prepare(`SELECT cache_key,json_extract(payload,'$.slot') AS slot,
   json_extract(payload,'$.checkedAt') AS checked_at,
   (SELECT json_group_array(json_object(
    'id',json_extract(j.value,'$.id'),'source',json_extract(j.value,'$.source'),
    'issuedAt',json_extract(j.value,'$.issuedAt'),'observedAt',json_extract(j.value,'$.observedAt'),
    'state',json_extract(j.value,'$.state'),'inventory',json_extract(j.value,'$.inventory'),
    'sameStampConflict',json_extract(j.value,'$.sameStampConflict'),
    'olderResponseAt',json_extract(j.value,'$.olderResponseAt'),
    'relayLiftConflicts',json_extract(j.value,'$.relayLiftConflicts')))
    FROM json_each(e.payload,'$.lifts') j) AS lift_rows
   FROM evidence_cache e WHERE cache_key>=? AND cache_key<? ORDER BY cache_key LIMIT 217`)
   .bind('resort-hour:'+start+'T00','resort-hour:'+hourSlot(now+3600000)).all();
  const rows=result.results;
  if(!Array.isArray(rows)||rows.length>=217)return unavailable;
  let rowsRejected=0;const samples=[];
  for(const row of rows){
   const slot=Date.parse(row.slot),check=Date.parse(row.checked_at);
   if(!Number.isFinite(slot)||!Number.isFinite(check)||row.slot!==hourSlot(slot)+':00:00Z'||row.cache_key!=='resort-hour:'+hourSlot(slot)||check<slot||check>=slot+3600000||check>now){rowsRejected++;continue}
   const lifts=JSON.parse(row.lift_rows);
   if(!Array.isArray(lifts)||lifts.length>6){rowsRejected++;continue}
   const seen=new Set(),duplicates=new Set();
   for(const r of lifts){if(seen.has(r.id))duplicates.add(r.id);seen.add(r.id)}
   for(const r of lifts){
    const issue=Date.parse(r.issuedAt),observed=Date.parse(r.observedAt);
    if(!r.id||!r.source||!Number.isFinite(issue)||!Number.isFinite(observed)||observed>check||issue>observed+60000||observed-issue>7200000)continue;
    const date=localSkiTime(issue).date;
    if(date<start||date>today)continue;
    const disputed=duplicates.has(r.id)||!!r.sameStampConflict||r.state==='disputed';
    if(!disputed&&(r.olderResponseAt||!['reported','partial'].includes(r.state)))continue;
    const affected=new Set((Array.isArray(r.relayLiftConflicts)?r.relayLiftConflicts:[]).map(x=>x.name));
    const inventory=Array.isArray(r.inventory)&&r.inventory.length<=150?r.inventory.map(l=>({...l,...(affected.has(l.name)?{sourceConflict:true}:{})})):[];
    samples.push({id:r.id,source:r.source,date,issuedAt:r.issuedAt,observedAt:r.observedAt,
     rawOperations:{inventory,...(disputed?{sameStampConflict:true}:{})}});
   }
  }
  const value={state:rowsRejected?'partial':'read',checkedAt,rowsRead:rows.length,rowsRejected,samples};
  opportunityHoursCache.set(db,{today,at:now,value});return value;
 }catch{return unavailable}
}
export function opportunityHistory(report,history,now,closures=[],archive=null){
 const latest=localSkiTime(now).date,earliest=calendarShift(latest,-7),source=report?.source;
 const dates=Array.from({length:8},(_,i)=>calendarShift(earliest,i));
 const allowed=new Set(['Open','Closed','Closed for day','Hold','Delayed','Scheduled','Weather risk']);
 const samples=new Map(),current=skiSample(report,now);
 if(current)current.rawOperations={inventory:report.lifts,...(report.operationDispute?.lifts?{sameStampConflict:true}:{})};
 const rows=[...history,...(current?[current]:[])];
 const disputed=new Set(rows.filter(row=>row.id===report.id&&row.source===source&&(row.historyLiftDisputed||row.rawOperations?.sameStampConflict)&&Number.isFinite(Date.parse(row.observedAt))&&Date.parse(row.observedAt)<=now).map(row=>Date.parse(row.issuedAt)));
 if(report.operationDispute?.lifts&&Date.parse(report.observedAt)<=now)disputed.add(Date.parse(report.issuedAt));
 for(const row of rows){
  if(!source||row.id!==report.id||row.source!==source||disputed.has(Date.parse(row.issuedAt)))continue;
  const issue=Date.parse(row.issuedAt),check=Date.parse(row.observedAt);
  if(!Number.isFinite(issue)||!Number.isFinite(check)||issue>check+60000||check>now||check-issue>7200000||row.date<earliest||row.date>latest||row.date!==localSkiTime(issue).date)continue;
  const minute=localSkiTime(issue).minute;if(minute<510||minute>=960)continue;
  const dateClosed=closures.some(c=>c.date===row.date&&c.areas?.includes(row.id)&&(!c.status||c.status==='closed'));
  // Legacy open-only samples lack raw status context; skip them.
  // Prefer raw inventory; known disputes
  // and explicitly partial/limited operations are not usable.
  const inventory=Array.isArray(row.rawOperations?.inventory)?row.rawOperations.inventory:[];
  if(!inventory.length)continue;
  const keys=new Set(),duplicates=new Set();
  for(const l of inventory){const key=String(l.id??'');if(keys.has(key))duplicates.add(key);keys.add(key)}
  for(const l of inventory){
   const id=String(l.id??''),status=l.status;
   if(!id)continue;
   const key=JSON.stringify([id,issue]),prior=samples.get(key);
   if(duplicates.has(id)||!allowed.has(status)||l.sourceConflict||status==='Open'&&(!fullNamedLift(l)||dateClosed)){
    if(prior)prior.conflict=true;else samples.set(key,{conflict:true});continue;
   }
   if(prior){if(prior.status!==status)prior.conflict=true;continue}
   samples.set(key,{id,status,issuedAt:row.issuedAt,observedAt:row.observedAt,date:row.date,rawStatus:l.rawStatus||null});
  }
 }
 const byId=new Map();
 for(const row of samples.values())if(!row.conflict){
  const list=byId.get(row.id)||[];list.push(row);byId.set(row.id,list);
 }
 const lifts=[...byId].map(([id,rows])=>{
  rows.sort((a,b)=>Date.parse(a.issuedAt)-Date.parse(b.issuedAt));
  const open=rows.filter(r=>r.status==='Open'),lastOpen=open.at(-1)||null;
  const since=rows.filter(r=>!lastOpen||Date.parse(r.issuedAt)>Date.parse(lastOpen.issuedAt));
  const closed=since.filter(r=>['Closed','Closed for day','Hold'].includes(r.status));
  const daily=dates.map(date=>{
   const dayRows=rows.filter(r=>r.date===date),open=dayRows.filter(r=>r.status==='Open').length,closedHold=dayRows.filter(r=>['Closed','Closed for day','Hold'].includes(r.status)).length;
   return {date,count:dayRows.length,open,closedHold,other:dayRows.length-open-closedHold};
  });
  return {id,daily,sampleDays:daily.filter(d=>d.count).length,firstAt:rows[0].issuedAt,last:rows.at(-1),lastOpen,openDays:[...new Set(open.map(r=>r.date))],sampleCount:rows.length,closedAfter:closed.length,
   closedAfterDays:[...new Set(closed.map(r=>r.date))],otherAfter:since.length-closed.length};
 });
 return {source:source||null,checkedAt:new Date(now).toISOString(),windowStart:earliest,windowEnd:latest,archive:archive?{state:archive.state,checkedAt:archive.checkedAt,rowsRead:archive.rowsRead,rowsRejected:archive.rowsRejected}:null,scope:'selected daytime inventory samples; gaps possible; not continuous access',lifts};
}
// These days have finished. Reuse their small summary until Pacific midnight.
const earlierSkiDays=new WeakMap();
// A later successful XML lift read cannot replace the separately sourced,
// undated daily trail list. On a page timeout, expose the last actual hourly
// HTML receipt as historical context, never in terrain or terrainListing.
const roseTrailSource='https://skirose.com/snow-report/';
export function previousRoseTerrainListing(receipts,now){
 const candidates=[];
 for(const receipt of Array.isArray(receipts)?receipts:[]){
  const rows=(Array.isArray(receipt?.lifts)?receipt.lifts:[]).filter(r=>r?.id==='rose');
  if(rows.length!==1)continue;
  const r=rows[0],t=r.terrainListing;
  if(!t||t.source!==roseTrailSource||t.issuedAt!==null||t.timeUnverified!==true||!Array.isArray(t.trails)||!t.trails.length||t.trails.length>300||t.total!==t.trails.length)continue;
  const pageChecks=(Array.isArray(r.officialOperationSources)?r.officialOperationSources:[]).filter(s=>s?.source===roseTrailSource);
  if(pageChecks.length!==1||pageChecks[0].state!=='report-read'||pageChecks[0].issuedAt!==t.pageIssuedAt||pageChecks[0].checkedAt!==t.checkedAt)continue;
  const checked=Date.parse(t.checkedAt),issue=Date.parse(t.pageIssuedAt);
  if(!Number.isFinite(checked)||!Number.isFinite(issue)||checked>now||now-checked>12*3600000||issue>checked+60000)continue;
  const trails=t.trails,ids=new Set(trails.map(x=>x?.id));
  if(ids.size!==trails.length||trails.some(x=>!x||typeof x.name!=='string'||!x.name||!['Main Side','Slide Bowl'].includes(x.area)||x.id!==x.area+':'+x.name||!['Black','Blue','Green'].includes(x.difficulty)||!['Open','Closed','Unknown'].includes(x.status)||![true,false,null].includes(x.groomed)))continue;
  if(t.open!==trails.filter(x=>x.status==='Open').length||t.closed!==trails.filter(x=>x.status==='Closed').length||t.unknown!==trails.filter(x=>x.status==='Unknown').length||t.groomed!==trails.filter(x=>x.groomed===true).length)continue;
  // Only the last observed page copy, not an assertion about the current day.
  candidates.push(t);
 }
 candidates.sort((a,b)=>Date.parse(b.checkedAt)-Date.parse(a.checkedAt));
 const newest=candidates[0];
 if(!newest||candidates.some(t=>t.checkedAt===newest.checkedAt&&JSON.stringify(t)!==JSON.stringify(newest)))return null;
 return {...newest,archiveSource:'hourly'};
}
// Bounded reread of a proven publisher rollback. Never replace a raw
// report with a reconciled/disputed inventory or a reused observation.
// The two Palisades areas must originate from one coherent new publication.
async function repairOperationFeed(feed,reconciled,refreshOlder){
 const vailIds=['heavenly','kirkwood','northstar'],palIds=['alpine','palisades'];
 const unique=r=>feed.reports.filter(x=>x.id===r.id).length===1;
 const needs=r=>unique(r)&&r.olderResponseAt&&(vailIds.includes(r.id)||palIds.includes(r.id));
 if(!refreshOlder||!reconciled.reports.some(needs))return {feed,attempted:false,recovered:false};
 const attempt=async r=>{
  let next=null;
  try{next=await refreshOlder(r.id)}catch{}
  const issue=Date.parse(next?.issuedAt),observed=Date.parse(next?.observedAt),floor=Date.parse(r.newerIssuedAt||r.issuedAt),initial=Date.parse(r.observedAt);
  const sameSource=next?.id===r.id&&next.source===r.source;
  const valid= sameSource&&!next.unavailable&&Number.isFinite(issue)&&Number.isFinite(observed)&&Number.isFinite(floor)&&Number.isFinite(initial)&&issue<=observed;
  const state=!next||sameSource&&next.unavailable?'source-unavailable':!valid?'invalid-receipt':observed<=initial?'no-new-read':issue<floor?'older-issue':'recovered';
  return {next:state==='recovered'?next:null,receipt:{state,initialIssuedAt:r.issuedAt,initialObservedAt:r.observedAt,requiredIssueAt:r.newerIssuedAt||r.issuedAt,attemptIssuedAt:sameSource&&Number.isFinite(issue)?next.issuedAt:null,attemptObservedAt:sameSource&&Number.isFinite(observed)?next.observedAt:null,...(sameSource&&next.operationCheck?{sourceCheck:next.operationCheck}:{})}};
 };
 const palPair=reconciled.reports.filter(r=>palIds.includes(r.id));
 const retryPal=palPair.length===2&&palPair.every(unique)&&palPair.some(needs)&&palPair[0].source===palPair[1].source;
 const repairs=new Map();
 await Promise.all([
  ...reconciled.reports.filter(r=>vailIds.includes(r.id)&&needs(r)).map(async r=>repairs.set(r.id,await attempt(r))),
  ...(retryPal?[Promise.all(palPair.map(attempt)).then(pair=>{
   const coherent=pair.every(x=>x.next)&&pair[0].next.issuedAt===pair[1].next.issuedAt&&pair[0].next.observedAt===pair[1].next.observedAt;
   pair.forEach((x,i)=>repairs.set(palPair[i].id,coherent?x:{next:null,receipt:{...x.receipt,state:x.next?'shared-pair-incomplete':x.receipt.state}}));
  })]:[])
 ]);
 if(!repairs.size)return {feed,attempted:false,recovered:false};
 const recovered=[...repairs.values()].map(x=>x.next).filter(Boolean);
 const retrievedAt=recovered.length?new Date(Math.max(Number.isFinite(Date.parse(feed.retrievedAt))?Date.parse(feed.retrievedAt):0,...recovered.map(r=>Date.parse(r.observedAt)))).toISOString():feed.retrievedAt;
 return {feed:{...feed,...(retrievedAt?{retrievedAt}:{}),reports:feed.reports.map(r=>{const x=repairs.get(r.id);return x?{...(x.next||r),operationRepair:x.receipt}:r})},attempted:true,recovered:recovered.length>0};
}
// Both scheduled consumers share this one bounded decision. Record the
// original publication before choosing a reread, so an older or conflicting
// source reply remains evidence rather than silently vanishing.
export async function prepareScheduledOperationFeed(db,feed,refreshOlder){
 const now=Date.parse(feed?.retrievedAt);
 if(!db||!refreshOlder||!Number.isFinite(now)||!Array.isArray(feed?.reports))return feed;
 const [operations,samples,foreground]=await Promise.all([recentOperationReceipts(db,now),recentSkiOperationReceipt(db,now),readForegroundOperations(db,now)]);
 const evidence=operations||samples||foreground.receipt?[...(operations||[]),...(samples?[samples]:[]),...(foreground.receipt?[foreground.receipt]:[])]:null;
 if(!evidence)return feed;
 const reconciled=reconcileOperationHistory(feed,evidence,now);
 if(!reconciled.reports.some(r=>r.olderResponseAt))return feed;
 const before=await observeForegroundOperations(db,feed,evidence,now);
 const repair=await repairOperationFeed(feed,reconciled,refreshOlder);
 if(repair.recovered)await observeForegroundOperations(db,repair.feed,[...evidence,...(before.receipt?[before.receipt]:[])],Math.max(now,Date.parse(repair.feed.retrievedAt)));
 return repair.feed;
}
export async function withSkiDay(db,feed,now=Date.now(),closures=[],refreshOlder=null,memory=null){
 let history=[],archive=false;
 const today=localSkiTime(now).date,earliest=calendarShift(today,-1);
 if(db)try{
  const rows=await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key >= ? AND cache_key < ? ORDER BY cache_key DESC LIMIT 220').bind('ski:'+earliest,'ski:'+today+';').all();
  history=rows.results.flatMap(r=>JSON.parse(r.payload));archive=true;
 }catch{}
 // Consecutive closures can leave yesterday with no operating sample.
 // Only retrieve one earlier positive observation per missing area. Keep
 // these samples out of daily totals and never fill a gap with today's data.
 if(archive&&feed.reports.some(r=>!history.some(s=>s.id===r.id&&s.date===earliest&&s.lifts?.open>0)))try{
  const cached=earlierSkiDays.get(db);
  if(cached?.date===today)history.push(...cached.samples);
  else {
   const older=await db.prepare(`SELECT sample FROM (
   SELECT j.value AS sample,ROW_NUMBER() OVER (
     PARTITION BY json_extract(j.value,'$.id')
     ORDER BY json_extract(j.value,'$.date') DESC,json_extract(j.value,'$.lifts.open') DESC,
              json_extract(j.value,'$.issuedAt') DESC
   ) AS position
   FROM evidence_cache e, json_each(e.payload) j
   WHERE e.cache_key>=? AND e.cache_key<? AND json_extract(j.value,'$.lifts.open')>0
  ) WHERE position=1 LIMIT 6`).bind('ski:'+calendarShift(today,-7),'ski:'+earliest).all();
   const samples=older.results.map(row=>JSON.parse(row.sample));
   earlierSkiDays.set(db,{date:today,samples});
   history.push(...samples);
  }
 }catch{} // Unavailable older records must not discard yesterday's observations.
 // Apply known source contradictions before deriving running-lift access or
 // daytime aggregates. Keep prior samples stored but do not count a disputed
 // publication among the day's confirmed highs or distinct lifted inventory.
 const operations=await recentOperationReceipts(db,now);
 const samples=sampleOperationReceipt(history);
 const foreground=await observeForegroundOperations(db,feed,[...(operations||[]),samples],now);
 const persistent=[...(operations||[]),samples,...(foreground.receipt?[foreground.receipt]:[])];
 const observedMemory=memory?.(feed,persistent,now);
 let evidence=operations||archive||foreground.receipt||observedMemory?.receipt?[...persistent,...(observedMemory?.receipt?[observedMemory.receipt]:[])]:null;
 let memoryState=observedMemory?.state??'not-checked';
 let reconciled=reconcileOperationHistory(feed,evidence,now),archiveState=foreground.state;
 const repair=await repairOperationFeed(feed,reconciled,refreshOlder);
 if(repair.attempted){
  if(repair.recovered){
   // Keep prior evidence in the comparison; saving a genuine reread
   // must not erase a previously detected same-issue disagreement.
   const refreshAt=Math.max(now,Date.parse(repair.feed.retrievedAt));
   const refreshed=await observeForegroundOperations(db,repair.feed,evidence||[],refreshAt);
   const combined=[...(evidence||[]),...(refreshed.receipt?[refreshed.receipt]:[])];
   const retained=memory?.(repair.feed,combined,refreshAt);
   evidence=[...combined,...(retained?.receipt?[retained.receipt]:[])];
   memoryState=retained?.state??memoryState;
   archiveState=refreshed.state;
  }
  reconciled=reconcileOperationHistory(repair.feed,evidence,Math.max(now,Date.parse(repair.feed.retrievedAt)||0));
 }
 const current={...reconciled,operationHistoryHours:operations?.filter(r=>r.kind!=='legacy-source-floor').length??null,operationSampleCount:samples.lifts.length,operationForegroundArchive:archiveState,operationForegroundMemory:memoryState};
 const conflicts=operationIssueDisputes(evidence,current.reports);
 history=history.map(sample=>{
  const dispute=conflicts.get(operationIssueKey(sample));
  if(!dispute)return sample;
  return {...sample,...(dispute.lifts?{lifts:null,openLiftIds:undefined,held:null,historyLiftDisputed:true}:{}),...(dispute.terrain?{trails:null}:{})};
 });
 const {days,overall}=summarizeSkiDay(current.reports,history,now);
 const opportunityArchive=await readOpportunityHours(db,now),opportunitySamples=[...history,...opportunityArchive.samples];
 const previousRose=current.reports.some(r=>r.id==='rose'&&!r.terrainListing)?previousRoseTerrainListing(operations,now):null;
 return {...current,reports:current.reports.map(r=>({...r,...(r.id==='rose'&&!r.terrainListing&&previousRose?{previousTerrainListing:previousRose}:{}),skiDay:days[r.id],opportunityHistory:opportunityHistory(r,opportunitySamples,now,closures,opportunityArchive),operationForegroundArchive:archiveState,operationForegroundMemory:memoryState})),overall,archive};
}
export async function captureSkiDay(db,load,now=Date.now()){
 const {date,minute}=localSkiTime(now);
 if(!db||minute<510||minute>964||minute%5!==0)return {state:'idle'};
 const feed=await load(),stamp=Date.parse(feed.retrievedAt);
 if(!Number.isFinite(stamp))return {state:'unavailable'};
 const operations=await recentOperationReceipts(db,now),samples=await recentSkiOperationReceipt(db,now);
 const foreground=await readForegroundOperations(db,now);
 const checked=reconcileOperationHistory(feed,operations||samples||foreground.receipt?[...(operations||[]),...(samples?[samples]:[]),...(foreground.receipt?[foreground.receipt]:[])]:null,stamp);
 const raw=hourlyLiftRows(feed,stamp);
 const rows=checked.reports.map(r=>{
  const sample= skiSample(r,stamp),original=raw.find(x=>x.id===r.id);
  if(!sample)return null;
  // Store only the small named lift/zone inventory and published counts, not
  // entire source pages or descriptive trail details. Compact ID/status
  // tuples make equal-count trail swaps detectable in five-minute samples.
  // Preserve raw states even when the live count is disputed.
  if(original?.source&&['reported','partial','not-reported'].includes(original.state)){
   sample.rawOperations={state:original.state,inventory:original.inventory,trails:original.trails,...(original.zones?{zones:original.zones}:{}),...(original.trailInventory?{trailInventory:original.trailInventory.map(([id,status])=>[id,status])}:{}),...(original.publishedTrails?{publishedTrails:original.publishedTrails}:{}),...(r.operationDispute?.lifts?{sameStampConflict:true}:{}),...(r.operationDispute?.terrain?{terrainDisputed:true,trailDisputed:!!r.operationDispute.terrainCount,zoneDisputed:!!r.operationDispute.zoneDisputed}:{})};
  }
  return sample;
 }).filter(Boolean);
 if(!rows.length)return {state:'unavailable'};
 const key='ski:'+date+':'+String(minute).padStart(4,'0');
 await db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind(key,JSON.stringify(rows),feed.retrievedAt).run();
 if(minute===600)await db.prepare("DELETE FROM evidence_cache WHERE cache_key >= 'ski:' AND cache_key < ?").bind('ski:'+localSkiTime(now-45*86400000).date).run();
 return {state:rows.length===6?'ok':'partial',count:rows.length};
}

// Every hourly sample carries its own source time and original reporting
// windows. A failed poll creates an explicit gap, never a synthetic reading.
const hourAreas=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
const hourCameraPages={heavenly:'https://www.skiheavenly.com/the-mountain/mountain-conditions/mountain-cams.aspx',kirkwood:'https://www.kirkwood.com/the-mountain/mountain-conditions/mountain-cams.aspx',northstar:'https://www.northstarcalifornia.com/the-mountain/mountain-conditions/mountain-cams.aspx',alpine:'https://www.palisadestahoe.com/mountain-information/webcams',palisades:'https://www.palisadestahoe.com/mountain-information/webcams',rose:'https://skirose.com/the-mountain-web-cams/'};
// A page listing a player is not evidence of a live picture. A delivered
// JPEG can itself be hours old. Never use its HTTP Date as a capture time.
export async function checkResortCameras(readPage,readImage,clock=Date.now){
 const pages=new Map();
 const page=url=>{
  if(!pages.has(url))pages.set(url,Promise.resolve().then(()=>readPage(url)).catch(()=>''));
  return pages.get(url);
 };
 return Promise.all(hourAreas.map(async id=>{
  const source=hourCameraPages[id],raw=await page(source),html=typeof raw==='string'?raw:'';
  const stake=['kirkwood','northstar'].includes(id)&&html.includes('//player.brownrice.com/embed/'+id+'snowstake');
  const listed=id==='alpine'?html.includes('palisadestahoe.roundshot.com/alpine/'):
   id==='palisades'?html.includes('relay.ozolio.com/pub.api?cmd=embed'):
   id==='rose'?html.includes('player.brownrice.com/snapshot/mtrose'):
   html.includes('//player.brownrice.com/embed/');
  const row={id,source,pageState:typeof html==='string'&&html.trim()?'read':'unavailable',listed,frameAt:null};
  if(stake){
   row.snapshot='https://player.brownrice.com/snapshot/'+id+'snowstake';
   try{
    const response=await readImage(row.snapshot);
    const evidence=await stakeImageReceipt(response);
    row.imageReceived=!!evidence;
    if(evidence)row.imageEvidence=evidence;
   }catch{row.imageReceived=false}
   if(id==='northstar'&&/Northstar Snow\s*stake camera is cleared daily at 4:30 p\.?m\.?/i.test(html))row.clearing='4:30 PM PT daily';
  }
  return {...row,checkedAt:hourStamp(clock())};
 }));
}
const hourSlot=ms=>new Date(ms).toISOString().slice(0,13);
const hourStamp=ms=>new Date(ms).toISOString();
const hourSnowFields=['overnight','sinceLiftsClosed','last12','last24','last48','last72','storm','newSnow','last7'];
const comparisonSnowFields=[...hourSnowFields,'base','summit','season'];
const sharedSnowFields=['storm','season','baseRange'];
const sharedSnowArea=r=>['palisades','alpine'].includes(r?.id);
const sharedSnowFingerprint=report=>report?.combinedTotals&&sharedSnowArea(report)?JSON.stringify(sharedSnowFields.map(k=>publishedSnowValue(report.combinedTotals[k]))):null;
const sharedSnowDisputed=report=>!!report?.combinedRevisions?.some(other=>Date.parse(other.issuedAt)===Date.parse(report.issuedAt)&&sharedSnowFields.some(k=>{
 const a=publishedSnowValue(report.combinedTotals?.[k]),b=publishedSnowValue(other.combinedTotals?.[k]);return a!==null&&b!==null&&a!==b;
}));
// A batch retrieval clock is not the publication's own read time.
const hourClock=v=>typeof v==='string'&&v.trim()?Date.parse(v):NaN;
const hourOrdered=(r,ceiling=Infinity)=>{const issue=hourClock(r?.issuedAt),read=hourClock(r?.observedAt);return Number.isFinite(issue)&&Number.isFinite(read)&&issue<=read&&read<=ceiling};
function hourSourceState(report,observed,now,maxAge,hasValues){
 if(!report)return 'missing';
 if(report.unavailable)return 'unavailable';
 const issue=Date.parse(report.issuedAt),read=Date.parse(observed);
 if(!hourOrdered({issuedAt:report.issuedAt,observedAt:observed},now))return 'time-unverified';
 if(report.stale||read-issue>maxAge||now-read>600000)return 'stale';
 return hasValues?'reported':'not-reported';
}
const writtenConflict=r=>!!r?.writtenSnow?.differences?.some(d=>d.reason==='conflict');
const unresolvedWritten=r=>!!(r?.writtenDifference||writtenSnowPageDifference(r?.writtenSnow)||r?.writtenConflict||writtenConflict(r));
// A same-clock correction is not a new snowfall observation. Preserve both
// values in detailed history and carry the dispute into the compact receipt.
const sameStampSnowConflict=report=>{
 if(!Number.isFinite(Date.parse(report?.issuedAt)))return false;
 return (report.sameStampRevisions||[]).some(other=>Date.parse(other.issuedAt)===Date.parse(report.issuedAt)&&other.stations?.some(old=>{
  const same=report.stations?.find(station=>stationKey(station)===stationKey(old));
  return same&&comparisonSnowFields.some(field=>{
   const a=publishedSnowValue(same[field]),b=publishedSnowValue(old[field]);return a!==null&&b!==null&&a!==b;
  });
 }));
};
const verifiedSnowRow=r=>r.state==='reported'&&!r.previousDay&&!unresolvedWritten(r)&&!r.alternateSnowIncomplete&&!r.sameStampConflict&&!sameStampSnowConflict(r)&&!r.snowCoverageTruncated;
// Never resolve multiple reports for the same resort by array order. Preserve
// the coverage gap explicitly without archiving one conflicted row as a value.
function uniqueHourlyReport(feed,id){
 const matches=(Array.isArray(feed?.reports)?feed.reports:[]).filter(p=>p?.id===id);
 return matches.length===1?matches[0]:matches.length>1?{id,unavailable:true,stations:[],lifts:[],sourceDuplicateCount:matches.length}:null;
}
function hourlySnowRows(feed,now){
 return hourAreas.map(id=>{
  const r=qualifyLegacyVailSnow(uniqueHourlyReport(feed,id)),stations=r?.stations||[];
  if(r?.sourceDuplicateCount)return {id,source:null,issuedAt:null,observedAt:null,state:'disputed',unavailable:true,sourceDuplicateCount:r.sourceDuplicateCount,stations:[]};
  const conflict=sameStampSnowConflict(r);
  const measured=stations.some(st=>hourSnowFields.some(k=>publishedSnowValue(st[k])!==null));
  const sourceState=hourSourceState(r,r?.observedAt,now,12*3600000,measured);
  const legacyVisibility=stations.some(s=>s.vailWidgetFields?.legacy==='unverified');
  const state=sourceState==='reported'?(conflict?'disputed':r?.snowCoverageTruncated||legacyVisibility?'partial':sourceState):sourceState;
  const writtenDifference=writtenSnowPageDifference(r?.writtenSnow);
  const officialSnowChecks=(r?.officialSnowSources||[]).map(p=>({source:p.source,issuedAt:p.issuedAt||null,checkedAt:p.checkedAt||null,observedAt:p.observedAt||null,reason:p.reason||null,attempts:p.attempts??null,transportFailure:p.transportFailure||null,httpStatus:p.httpStatus??null,state:hourSourceState(p,p.observedAt,now,12*3600000,p.stations?.some(st=>hourSnowFields.some(k=>publishedSnowValue(st[k])!==null)))}));
  const alternateSnowIncomplete=officialSnowChecks.length>0&&officialSnowChecks.some(p=>p.state!=='reported');
  return {id,source:r?.source||null,issuedAt:r?.issuedAt||null,
   ...(stations.some(s=>s.vailWidgetFields&&!s.vailWidgetFields.legacy)?{vailWidgetVisibilityChecked:true}:{}),...(legacyVisibility?{vailWidgetVisibilityUnverified:true}:{}),
   ...(officialSnowChecks.length?{officialSnowChecks,alternateSnowIncomplete}:{}),...(writtenDifference?{writtenDifference}:{}),...(writtenConflict(r)?{writtenConflict:true}:{}),...(conflict?{sameStampConflict:true}:{}),...(r?.snowCoverageTruncated?{snowCoverageTruncated:true}:{}),
   unavailable:['missing','unavailable','time-unverified'].includes(state),stale:state==='stale',
   previousDay:!!r?.previousDay,state,observedAt:r?.observedAt||null,stations,
   ...(r?.olderResponseAt&&r.newerReport?.issuedAt?{olderResponseAt:r.olderResponseAt,newerIssuedAt:r.newerReport.issuedAt}:{}),
   ...(r?.forecast?.writtenCheck?{writtenCheck:r.forecast.writtenCheck}:{}),...(id==='rose'&&r?.parkingSources?{parking:r.parking||[],parkingIssuedAt:r.parkingIssuedAt||null,parkingCheckedAt:r.parkingCheckedAt||null,parkingSources:r.parkingSources,parkingNote:r.parkingNote||null}:{}),...(r?.combinedTotals?{combinedTotals:r.combinedTotals}:{}),...(r?.combinedRevisions?.length?{combinedRevisions:r.combinedRevisions}:{}),writtenSnow:r?.writtenSnow||null,narrative:r?.forecast?.narrative||null,...(r?.forecast?.advisory?{resortAdvisory:r.forecast.advisory}:{}),
   ...(r?.sameStampRevisions?.length?{sameStampRevisions:r.sameStampRevisions}:{}),...(r?.officialSnowSources?{officialSnowSources:r.officialSnowSources}:{})};
 });
}
// A separately dated lot listing is not a lift opening or a current road status.
function roseParkingComparison(current,prior,checkedAt,previousAt,baseline){
 const valid=(r,at)=>{
  if(!r?.parkingSources?.length||!Number.isFinite(Date.parse(at)))return null;
  const allowed=new Set(['https://skirose.com/feed/snow-report-xml','https://skirose.com/snow-report/']);
  const sources=r.parkingSources.filter(x=>allowed.has(x.source)&&!x.unavailable&&Number.isFinite(Date.parse(x.reportIssuedAt))&&Date.parse(x.reportIssuedAt)<=Date.parse(x.checkedAt)&&Number.isFinite(Date.parse(x.checkedAt))&&Date.parse(x.checkedAt)<=Date.parse(at)+60000&&Date.parse(at)-Date.parse(x.checkedAt)<=600000&&x.parking?.length);
  const names=['Main lot','Winters Creek'];
  return {sources,reportIssuedAt:r.parkingIssuedAt||null,rows:Object.fromEntries(names.map(name=>[name,sources.map(s=>({source:s.source,issuedAt:s.reportIssuedAt,status:s.parking.find(p=>p.name===name&&typeof p.status==='string')?.status||null}))]))};
 };
 const a=valid(prior,previousAt),b=valid(current,checkedAt),out={changes:[],from:a?.reportIssuedAt||null,to:b?.reportIssuedAt||null};
 if(!b?.sources.length)return {...out,state:'current-listing-unverified'};
 if(!baseline||!a?.sources.length)return {...out,state:'baseline-missing'};
 let partial=false;
 for(const name of Object.keys(b.rows)){
  const newer=b.rows[name],older=a.rows[name];
  for(const x of newer){
   const p=older.find(y=>y.source===x.source);
   if(!x.status||!p?.status||Date.parse(x.issuedAt)<Date.parse(p.issuedAt)){partial=true;continue}
   if(x.status.toLowerCase()!==p.status.toLowerCase())out.changes.push({name,source:x.source,from:p.status,to:x.status,previousIssuedAt:p.issuedAt,issuedAt:x.issuedAt,kind:x.issuedAt===p.issuedAt?'same-issue-dispute':'published-listing-differs'});
  }
  if(newer.length!==2||older.length!==2)partial=true;
 }
 const disputed=[...Object.values(b.rows),...Object.values(a.rows)].some(x=>x.length===2&&x[0].issuedAt===x[1].issuedAt&&x[0].status&&x[1].status&&x[0].status.toLowerCase()!==x[1].status.toLowerCase());
 return {...out,state:disputed||out.changes.some(c=>c.kind==='same-issue-dispute')?'disputed':partial?'partial':out.changes.length?'published-listing-differs':'same-listed-facts'};
}
function hourlyLiftRows(feed,now){
 return hourAreas.map(id=>{
  const r=uniqueHourlyReport(feed,id),inventory=r?.lifts||[],terrain=r?.terrain,zones=r?.zones||[];
  if(r?.sourceDuplicateCount)return {id,source:null,issuedAt:null,observedAt:null,state:'disputed',unavailable:true,sourceDuplicateCount:r.sourceDuplicateCount,inventory:[],zones:[],lifts:null,trails:null};
  const valid=l=>l.status&&l.status!=='Unknown',knownCount=inventory.filter(valid).length,identity=liftIdentityVerified(inventory),known=identity&&knownCount===inventory.length;
  const sourceState=hourSourceState(r,r?.observedAt,now,2*3600000,knownCount>0);
  const state=sourceState==='reported'&&(!known||r?.officialOperationSources?.some(s=>s.state!=='report-read'))?'partial':sourceState;
  return {id,source:r?.source||null,issuedAt:r?.issuedAt||null,observedAt:r?.observedAt||null,state,
   ...(r?.operationCheck?{operationCheck:r.operationCheck}:{}),
   ...(r?.operationRepair?{operationRepair:r.operationRepair}:{}),
   ...(r?.officialOperationSources?{officialOperationSources:r.officialOperationSources}:{}),
   ...(r?.terrainListing?{terrainListing:r.terrainListing}:{}),
   lifts:known?skiCount(inventory.filter(l=>l.status==='Open').length,inventory.length):null,
   held:known?inventory.filter(l=>l.status==='Hold').length:null,
   // Preserve the individual sourced states even when a total is unknowable.
   // One unexpected status must not hide continued wind holds on other lifts.
   inventory:inventory.length?inventory.map(l=>({id:liftStableKey(l),name:l.name||liftStableKey(l),status:valid(l)?l.status:'Unknown',...(l.rawStatus?{rawStatus:l.rawStatus}:{}),openTime:l.openTime||null,closeTime:l.closeTime||null})):null,
   ...(inventory.length&&!known?{knownLiftCount:knownCount,listedLiftCount:inventory.length,...(!identity?{liftIdentityUnverified:true}:{})}:{}),
   ...(zones.length?{zones:zones.map(z=>({name:z.name,status:valid(z)?z.status:'Unknown',...(z.rawStatus?{rawStatus:z.rawStatus}:{}),...(z.note?{note:z.note}:{})}))}:{}),
   // Store the stable publisher identity and state, not descriptions or
   // grooming labels. Missing IDs and unknown states cannot prove unchanged.
   ...(terrain?.trails?.length?{trailInventory:terrain.trails.map(t=>[String(t.id??''),valid(t)?t.status:'Unknown',t.name||String(t.id??'')])}:{}),
   ...(skiCount(terrain?.publishedOpen,terrain?.publishedTotal)?{publishedTrails:skiCount(terrain.publishedOpen,terrain.publishedTotal)}:{}),
   trails:terrain&&!terrain.unknown?skiCount(terrain.open,terrain.total):null};
 });
}
// Compare the exact preceding scheduled hour. Raw inventory remains distinct
// from a resort's dated day-opening announcements. Missing sources or changed
// measurement stations cannot demonstrate unchanged conditions.
const comparableRows=(a,b)=>a?.source&&a.source===b?.source&&hourOrdered(a)&&hourOrdered(b)&&Date.parse(a.issuedAt)>=Date.parse(b.issuedAt)&&Date.parse(a.observedAt)>Date.parse(b.observedAt);
const stationKey=s=>JSON.stringify([s.name,s.elevationFt??null,s.locationsNote??null]);
const keyed=(rows,key)=>{if(!Array.isArray(rows)||!rows.length)return null;const map=new Map(rows.map(r=>[key(r),r]));return map.size===rows.length&&[...map.keys()].every(k=>k)?map:null};
const atSameStations=(a,b)=>a&&b&&a.size===b.size&&[...a.keys()].every(k=>b.has(k));
const trailById=list=>keyed(list,t=>t[0]);
const knownOperationState=value=>!!value&&value!=='Unknown';
const explicitTrailConflict=x=>x.scope==='trail'||x.scope==='terrain'&&x.field==='count';
const historicalTrailFlag=(r,c)=>{
 if(r?.trailDisputed===true||c?.trailDisputed===true)return true;
 if(r?.trailDisputed===false||c?.trailDisputed===false)return false;
 return !!((r?.terrainDisputed||c?.terrainDisputed)&&(!c?.operationConflicts?.length||c.operationConflicts.some(explicitTrailConflict)||c.terrainChange?.kind==='disputed'));
};
const historicalZoneFlag=(r,c)=>!!(r?.zoneDisputed||c?.zoneDisputed||(r?.terrainDisputed||c?.terrainDisputed)&&!historicalTrailFlag(r,c));
const namedCountsMatch=(row,map)=>!!row.trails&&row.trails.total===map?.size&&[...map.values()].every(t=>['Open','Closed','Closed for day'].includes(t[1]))&&row.trails.open===[...map.values()].filter(t=>t[1]==='Open').length;
const trailLabel=(entry,old)=>entry[2]||old?.[2]||'Trail ID '+entry[0];
const trailSameIdentity=(entry,old)=>old&&(!entry[2]||!old[2]||entry[2]===old[2]);

// When a source sends an older publication, expose the newer observation
// that the archive actually retained. It is historical, never live access.
// Use both counts from one recorded row; compare all same-issue variants
// and withhold a disputed or incomplete count instead of filling gaps.
function newerOperationSummary(newer,prior,current){
 const same=prior.filter(({r})=>Date.parse(r.issuedAt)===Date.parse(newer.issuedAt)&&Date.parse(r.observedAt)<=Date.parse(current.observedAt));
 const actual=same.filter(({r})=>r.inventory?.length||r.trails).sort((a,b)=>Date.parse(b.r.observedAt)-Date.parse(a.r.observedAt));
 const chosen=actual[0]?.r;
 if(!chosen)return null;
 const signature=(list,key)=>{const m=keyed(list,key);if(!m||[...m.values()].some(l=>!l.name||!knownOperationState(l.status)))return null;return JSON.stringify([...m].sort(([a],[b])=>String(a).localeCompare(String(b))).map(([id,l])=>[id,l.name,l.status]))};
 const liftSig=signature(chosen.inventory,l=>l.id);
 const liftDisputed=same.some(({r,comparison:c})=>r.sameStampConflict||c?.liftDisputed||r.operationCoverageTruncated)||
  !!liftSig&&actual.some(({r})=>{const sig=signature(r.inventory,l=>l.id);return sig!==null&&sig!==liftSig});
 const counts=r=>r.trails?skiCount(r.trails.open,r.trails.total):null;
 const trails=counts(chosen);
 const trailSig=rows=>{const m=trailById(rows);if(!m||[...m.values()].some(t=>!['Open','Closed','Closed for day'].includes(t[1])))return null;return JSON.stringify([...m].sort(([a],[b])=>String(a).localeCompare(String(b))).map(([id,t])=>[id,t[1]]))};
 const selectedTrails=trailSig(chosen.trailInventory);
 const trailDisputed=same.some(({r,comparison:c})=>historicalTrailFlag(r,c)||r.operationCoverageTruncated)||
  !!trails&&actual.some(({r})=>{const c=counts(r),sig=trailSig(r.trailInventory);return c&&JSON.stringify(c)!==JSON.stringify(trails)||selectedTrails&&sig&&sig!==selectedTrails});
 const lifts=liftSig&&!liftDisputed?skiCount(chosen.inventory.filter(l=>l.status==='Open').length,chosen.inventory.length):null;
 return {source:chosen.source,issuedAt:chosen.issuedAt,observedAt:chosen.observedAt,lifts,trails:trailDisputed||chosen.trailInventory?.length&&(!selectedTrails||!namedCountsMatch(chosen,trailById(chosen.trailInventory)))?null:trails,liftDisputed,trailDisputed};
}
// Recover same-issue evidence across missing hours without treating an older
// check as the preceding scheduled hour. Only compare known named readings
// from the same source, and retain the actual read time for each discrepancy.
function operationHistoryEvidence(current,receipts){
 if(!current?.source||!hourOrdered(current))return {conflicts:[],rollback:null,liftDisputed:false,terrainDisputed:false,trailDisputed:false,zoneDisputed:false,unidentifiedCountConflict:false,coverageTruncated:false};
 const prior=receipts.flatMap(h=>(h?.lifts||[]).filter(r=>r.id===current.id&&r.source===current.source&&['reported','partial','not-reported','disputed','stale'].includes(r.state)&&hourOrdered(r)&&(Date.parse(r.observedAt)<=Date.parse(current.observedAt)||Date.parse(r.issuedAt)===Date.parse(current.issuedAt))&&(r.inventory?.length||r.trails||r.zones?.length||r.trailInventory?.length||r.publishedTrails||r.sameStampConflict||r.terrainDisputed||r.trailDisputed||r.operationCoverageTruncated||r.legacySourceFloor===true)).map(r=>({r,comparison:h.comparison?.rows?.find(c=>c.id===r.id)})));
 const newer=prior.filter(({r})=>Date.parse(r.issuedAt)>Date.parse(current.issuedAt)&&Date.parse(r.observedAt)<=Date.parse(current.observedAt)).sort((a,b)=>Date.parse(b.r.issuedAt)-Date.parse(a.r.issuedAt)||Date.parse(b.r.observedAt)-Date.parse(a.r.observedAt))[0]?.r;
 const rollback=newer?{returnedAt:current.issuedAt,previousIssuedAt:newer.issuedAt,checkedAt:current.observedAt,source:current.source,newerRecordedOperations:newerOperationSummary(newer,prior,current)}:null;
 const same=prior.filter(({r})=>Date.parse(r.issuedAt)===Date.parse(current.issuedAt));
 const conflicts=[];let unidentifiedCountConflict=false;
 for(const {r} of same){
  const fact=(scope,name,field,from,to,id)=>conflicts.push({scope,name,field,from,to,...(id?{id}:{}),issuedAt:current.issuedAt,previousObservedAt:r.observedAt,observedAt:current.observedAt,source:current.source});
  const compareNamed=(scope,latest,earlier,key)=>{
   const a=keyed(latest,key),b=keyed(earlier,key);if(!a||!b)return;
   for(const [id,entry] of a){
    const old=b.get(id);if(!old||entry.name!==old.name)continue;
    const from=operationWatchStatus(old),to=operationWatchStatus(entry);
    if(from&&to&&from!==to)fact(scope,entry.name,'status',from,to);
    if(scope==='lift'&&entry.status===old.status&&['Scheduled','Hold','Delayed','Weather risk'].includes(entry.status))for(const field of ['openTime','closeTime'])if(old[field]&&entry[field]&&old[field]!==entry[field])fact(scope,entry.name,field,old[field],entry[field]);
   }
  };
  compareNamed('lift',current.inventory,r.inventory,x=>x.id);
  const currentLifts=keyed(current.inventory,x=>x.id),priorLifts=keyed(r.inventory,x=>x.id);
  if(currentLifts&&priorLifts&&(!atSameStations(currentLifts,priorLifts)||[...currentLifts].some(([id,l])=>priorLifts.has(id)&&priorLifts.get(id).name!==l.name)))fact('lift','Lift inventory','inventory',priorLifts.size+' listed · '+[...priorLifts].filter(([id,l])=>!currentLifts.has(id)||currentLifts.get(id).name!==l.name).map(([id,l])=>id+': '+l.name).join(', '),currentLifts.size+' listed · '+[...currentLifts].filter(([id,l])=>!priorLifts.has(id)||priorLifts.get(id).name!==l.name).map(([id,l])=>id+': '+l.name).join(', '));
  compareNamed('terrain',current.zones,r.zones,x=>x.name);
  if(current.trails&&r.trails&&(current.trails.open!==r.trails.open||current.trails.total!==r.trails.total))fact('terrain','Trail count','count',r.trails.open+'/'+r.trails.total,current.trails.open+'/'+current.trails.total);
  if(current.publishedTrails&&r.publishedTrails&&(current.publishedTrails.open!==r.publishedTrails.open||current.publishedTrails.total!==r.publishedTrails.total))fact('trail','Published aggregate','published-count',r.publishedTrails.open+'/'+r.publishedTrails.total,current.publishedTrails.open+'/'+current.publishedTrails.total);
  const a=trailById(current.trailInventory),b=trailById(r.trailInventory);
  if(current.trails&&r.trails&&(current.trails.open!==r.trails.open||current.trails.total!==r.trails.total)&&(!atSameStations(a,b)||!namedCountsMatch(current,a)||!namedCountsMatch(r,b)))unidentifiedCountConflict=true;
  if(a&&b){
   if(!atSameStations(a,b)||[...a].some(([id,t])=>b.has(id)&&!trailSameIdentity(t,b.get(id)))){
    // A changed set is a coverage dispute, never an inferred trail closure.
    const diff=(x,y)=>[...x].filter(([id,t])=>!trailSameIdentity(t,y.get(id))).map(([id])=>id);
    const from=diff(b,a),to=diff(a,b),label=(ids)=>ids.length?ids.slice(0,6).join(', ')+(ids.length>6?' +'+(ids.length-6)+' more':''):'none';
    fact('trail','Trail inventory','inventory',b.size+' listed; differing IDs '+label(from),a.size+' listed; differing IDs '+label(to));
   }
   for(const [id,t] of a){const old=b.get(id);if(trailSameIdentity(t,old)&&knownOperationState(t[1])&&knownOperationState(old[1])&&t[1]!==old[1])fact('trail',trailLabel(t,old),'status',old[1],t[1],id)}
  }
 }
 const unique=[...new Map(conflicts.map(x=>[JSON.stringify([x.scope,x.id||x.name,x.field,x.from,x.to]),x])).values()];
 return {rollback,conflicts:unique,
  liftDisputed:unique.some(x=>x.scope==='lift')||same.some(({r,comparison})=>r.sameStampConflict||comparison?.liftDisputed),
  terrainDisputed:unique.some(x=>x.scope==='terrain'||x.scope==='trail')||same.some(({r,comparison})=>r.terrainDisputed||comparison?.terrainDisputed||historicalTrailFlag(r,comparison)||historicalZoneFlag(r,comparison)),
  trailDisputed:unique.some(explicitTrailConflict)||same.some(({r,comparison})=>historicalTrailFlag(r,comparison)),
  zoneDisputed:unique.some(x=>x.scope==='terrain'&&x.field!=='count')||same.some(({r,comparison})=>historicalZoneFlag(r,comparison)),
  unidentifiedCountConflict,coverageTruncated:same.some(({r})=>r.operationCoverageTruncated===true)};
}
// A successful, directly observed legacy publication of the same operator
// feed establishes an issue floor, not a detailed operating-day sample.
// A cached response, disputed report or a later observation cannot establish
// that a detailed read was already out of date when it was acquired.
function legacyOperationFloors(rows,now){
 const floors=[];
 for(const row of Array.isArray(rows)?rows:[]){
  const r=row?.report,id=r?.id,source=RESORTS[id]?.liftSource;
  if(!source||row.road!=='resort:'+id||row.source!==source||r.source!==source||
   r.check?.state!=='report-read'||r.issueDispute||!hourOrdered(r,now+60000))continue;
  const read=Date.parse(r.observedAt),issue=Date.parse(r.issuedAt);
  if(Date.parse(row.observedAt)!==read||Date.parse(r.check.checkedAt)!==read||read<now-12*3600000||read-issue>24*3600000)continue;
  const lifts=r.lifts;
  if(!Array.isArray(lifts)||!lifts.length||lifts.length>500||lifts.some(l=>!l||typeof l.id!=='string'||!l.id.trim()||/^(null|undefined)$/i.test(l.id)||typeof l.name!=='string'||!l.name.trim()||!['Open','Closed','Scheduled','On-Hold','Unknown'].includes(l.status))||!liftIdentityVerified(lifts)||
   r.total!==lifts.length||r.open!==lifts.filter(l=>l.status==='Open').length||r.holds!==lifts.filter(l=>l.status==='On-Hold').length)continue;
  let ids=[id];
  if(id==='palisades'){
   // Both areas use the same resort-level source issue. Require evidence
   // of both scopes, and do not substitute the combined lift count for either.
   const pal=['Palisades Peak','Emigrant Peak','High Camp','Granite Peak','Snow King Peak','KT Peak'],alpine=['Summit Peak','Scott/Lakeview Peak','Sherwood Bowl'];
   if(!lifts.some(l=>pal.includes(l.mountain))||!lifts.some(l=>alpine.includes(l.mountain)))continue;
   ids=['palisades','alpine'];
  }
  for(const area of ids)floors.push({id:area,source,issuedAt:r.issuedAt,observedAt:r.observedAt,state:'partial',legacySourceFloor:true});
 }
 return floors;
}
// Bound read load by time and rows; only operations fields are needed here.
// A missing archive is not proof that there were no corrections.
async function recentOperationReceipts(db,now){
 if(!db)return null;
 try{
  const result=await db.prepare("SELECT lifts,comparison,NULL AS legacy FROM (SELECT json_extract(payload,'$.lifts') AS lifts,json_extract(payload,'$.comparison') AS comparison FROM evidence_cache WHERE cache_key >= ? AND cache_key < ? ORDER BY cache_key DESC LIMIT 13) UNION ALL SELECT json_group_array(json_object('id',substr(road,8),'source',source,'issuedAt',json_extract(report,'$.issueDispute.issuedAt'),'observedAt',json_extract(report,'$.issueDispute.conflictingObservedAt'),'state','disputed','sameStampConflict',json(CASE WHEN json_extract(report,'$.issueDispute.lifts')=1 THEN 'true' ELSE 'false' END),'terrainDisputed',json(CASE WHEN json_extract(report,'$.issueDispute.terrain')=1 THEN 'true' ELSE 'false' END),'trailDisputed',json(CASE WHEN json_extract(report,'$.issueDispute.terrain')=1 THEN 'true' ELSE 'false' END))) AS lifts,NULL AS comparison,NULL AS legacy FROM road_state WHERE road IN ('resort:heavenly','resort:kirkwood','resort:northstar') AND json_valid(report) AND json_extract(report,'$.issueDispute.state')='same-issue-dispute' AND json_extract(report,'$.issueDispute.issuedAt')=json_extract(report,'$.issuedAt') HAVING COUNT(*)>0 UNION ALL SELECT NULL AS lifts,NULL AS comparison,json_group_array(json_object('road',road,'source',source,'observedAt',observed,'report',json(report))) AS legacy FROM road_state WHERE road IN ('resort:heavenly','resort:kirkwood','resort:northstar','resort:palisades') AND json_valid(report) AND length(report)<=250000 HAVING COUNT(*)>0").bind('resort-hour:'+hourSlot(now-12*3600000),'resort-hour;').all();
  return result.results.flatMap(r=>{
   if(r.legacy){const lifts=legacyOperationFloors(JSON.parse(r.legacy),now);return lifts.length?[{kind:'legacy-source-floor',lifts}]:[]}
   return [{lifts:JSON.parse(r.lifts||'[]'),comparison:JSON.parse(r.comparison||'null')}];
  });
 }catch{return null}
}
function sampleOperationReceipt(samples){
 return {lifts:samples.filter(s=>s.rawOperations&&s.source).map(s=>({id:s.id,source:s.source,issuedAt:s.issuedAt,observedAt:s.observedAt,...s.rawOperations}))};
}
async function recentSkiOperationReceipt(db,now){
 if(!db)return null;
 const {date,minute}=localSkiTime(now);
 try{
  const result=await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key >= ? AND cache_key < ? ORDER BY cache_key DESC LIMIT 25').bind('ski:'+date+':'+String(Math.max(0,minute-120)).padStart(4,'0'),'ski:'+date+';').all();
  return sampleOperationReceipt(result.results.flatMap(r=>JSON.parse(r.payload)));
 }catch{return null}
}
const operationIssueKey=r=>JSON.stringify([r.id,r.source,Number.isFinite(Date.parse(r.issuedAt))?Date.parse(r.issuedAt):null]);
// Retain direct foreground observations too: a brief same-clock revision can
// occur between both scheduled sampling cadences. Only public operator data
// is written, to one bounded cache row; identical reads do not write again.
// CAS prevents concurrent readers from erasing a previously seen variant.
const operationForegroundKey='operation-foreground:v1',operationVariantLimit=4;
const operationForegroundLifetime=48*3600000;
function compactOperationRow(r){
 const {id,source,issuedAt,observedAt,state,inventory,trails,zones,trailInventory,publishedTrails}=r;
 return {id,source,issuedAt,observedAt,state,inventory,trails,...(zones?{zones}:{}),...(trailInventory?{trailInventory}:{}),...(publishedTrails?{publishedTrails}:{})};
}
function foregroundMarker(group){
 const r=group.rows[0],f=group.flags;
 return f&&(f.lifts||f.trails||f.zones||group.truncated)?{id:r.id,source:r.source,issuedAt:r.issuedAt,observedAt:group.rows.map(r=>r.observedAt).sort().at(-1),state:f.lifts||f.trails||f.zones?'disputed':'partial',sameStampConflict:!!f.lifts,terrainDisputed:!!(f.trails||f.zones),trailDisputed:!!f.trails,zoneDisputed:!!f.zones,...(group.truncated?{operationCoverageTruncated:true}:{})}:null;
}
function foregroundReceipt(ledger,now){
 const recent=r=>Number.isFinite(Date.parse(r.observedAt))&&Date.parse(r.observedAt)>=now-operationForegroundLifetime&&Date.parse(r.observedAt)<=now+60000;
 return {lifts:[...(ledger?.groups||[]).flatMap(g=>[...g.rows,foregroundMarker(g)].filter(Boolean)),...(ledger?.disputes||[])].filter(recent)};
}
async function readForegroundOperations(db,now){
 if(!db)return {receipt:null,state:'unavailable',payload:null,ledger:{groups:[],disputes:[]}};
 try{
  const saved=await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').bind(operationForegroundKey).first();
  const ledger=saved?JSON.parse(saved.payload):{groups:[],disputes:[]};
  if(!Array.isArray(ledger.groups)||!Array.isArray(ledger.disputes))throw Error('Invalid operation evidence archive');
  return {payload:saved?.payload??null,ledger,receipt:foregroundReceipt(ledger,now),state:'available'};
 }catch{return {receipt:null,state:'unavailable'};}
}
const operationFingerprint=r=>JSON.stringify([r.inventory,r.trails,r.zones,r.trailInventory,r.publishedTrails]);
function advanceForeground(ledger,feed,evidence,now){
 const recent=r=>Date.parse(r.observedAt)>=now-operationForegroundLifetime&&Date.parse(r.observedAt)<=now+60000;
 const groups=ledger.groups.filter(g=>g.rows.length&&recent(g.rows.at(-1))).map(g=>({...g,rows:[...g.rows],flags:{...g.flags}}));
 const disputes=ledger.disputes.filter(recent);
 const prior=foregroundReceipt({groups,disputes},now);
 for(const r of hourlyLiftRows(feed,now)){
  if(!r.source||!['reported','partial','not-reported'].includes(r.state)||!Number.isFinite(Date.parse(r.issuedAt))||!Number.isFinite(Date.parse(r.observedAt))||Date.parse(r.issuedAt)>Date.parse(r.observedAt)+60000||(!r.inventory?.length&&!r.trailInventory?.length&&!r.trails&&!r.zones?.length))continue;
  const row=compactOperationRow(r),i=groups.findIndex(g=>g.rows[0].id===r.id&&g.rows[0].source===r.source);
  let group=i<0?null:groups[i];
  // Older copies do not overwrite the newest publication from this source.
  if(group&&Date.parse(row.issuedAt)<Date.parse(group.rows[0].issuedAt))continue;
  const dispute=operationHistoryEvidence(row,[...evidence,prior]);
  if(!group||Date.parse(row.issuedAt)>Date.parse(group.rows[0].issuedAt)){
   const old=group&&foregroundMarker(group);if(old)disputes.push(old);
   group={rows:[row],flags:{}};
   if(i<0)groups.push(group);else groups[i]=group;
  }else if(!group.rows.some(x=>operationFingerprint(x)===operationFingerprint(row))){
   if(group.rows.length<operationVariantLimit)group.rows.push(row);
   else {group.truncated=true;group.rows[group.rows.length-1]=row;}
  }
  group.flags={lifts:!!(group.flags.lifts||dispute.liftDisputed),trails:!!(group.flags.trails||dispute.trailDisputed),zones:!!(group.flags.zones||dispute.zoneDisputed)};
 }
 // At most three official source identities per area, with compact historical
 // conflict markers, not complete historic inventories. Old raw observations
 // remain available in the scheduled archive.
 const retained=hourAreas.flatMap(id=>groups.filter(g=>g.rows[0].id===id).sort((a,b)=>Date.parse(b.rows.at(-1).observedAt)-Date.parse(a.rows.at(-1).observedAt)).slice(0,3));
 const markers=hourAreas.flatMap(id=>[...new Map(disputes.filter(r=>r.id===id).sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt)).map(r=>[operationIssueKey(r),r])).values()].slice(0,144));
 return {groups:retained,disputes:markers};
}
// Isolate-local continuity is a bounded fallback, not a durable archive.
export function createOperationForegroundMemory(){
 let ledger={groups:[],disputes:[]};
 return (feed,evidence,now)=>{
  try{
   const next=advanceForeground(ledger,feed,evidence,now);
   if(new TextEncoder().encode(JSON.stringify(next)).length>1500000)return {receipt:foregroundReceipt(ledger,now),state:'read-only'};
   ledger=next;
   return {receipt:foregroundReceipt(ledger,now),state:'isolate-local'};
  }catch{return {receipt:foregroundReceipt(ledger,now),state:'read-only'};}
 };
}
async function observeForegroundOperations(db,feed,evidence,now){
 if(!db)return {receipt:null,state:'unavailable'};
 for(let attempt=0;attempt<3;attempt++){
  const saved=await readForegroundOperations(db,now);if(saved.state==='unavailable')return saved;
  try{
   const ledger=advanceForeground(saved.ledger,feed,evidence,now),payload=JSON.stringify(ledger);
   if(new TextEncoder().encode(payload).length>1500000)return {receipt:saved.receipt,state:'read-only'};
   if(payload===saved.payload||!saved.payload&&!ledger.groups.length)return {receipt:foregroundReceipt(ledger,now),state:'available'};
   const stamp=hourStamp(now);
   const statement=saved.payload==null?db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind(operationForegroundKey,payload,stamp):db.prepare('UPDATE evidence_cache SET payload=?,observed=? WHERE cache_key=? AND payload=?').bind(payload,stamp,operationForegroundKey,saved.payload);
   const res=await statement.run();
   if(res.meta?.changes===1)return {receipt:foregroundReceipt(ledger,now),state:'available'};
  }catch{return {receipt:saved.receipt,state:'read-only'};}
 }
 const saved=await readForegroundOperations(db,now);
 return {...saved,state:saved.receipt?'read-only':'unavailable'};
}
function operationIssueDisputes(receipts,reports){
 const issues=new Map(),groups=new Map();
 const add=(r,lifts,terrain)=>{
  if(!r.source||!Number.isFinite(Date.parse(r.issuedAt))||!lifts&&!terrain)return;
  const key=operationIssueKey(r),old=issues.get(key)||{};
  issues.set(key,{lifts:!!(old.lifts||lifts),terrain:!!(old.terrain||terrain)});
 };
 for(const receipt of receipts||[])for(const r of receipt.lifts||[]){
  const c=receipt.comparison?.rows?.find(x=>x.id===r.id);
  const countDispute=historicalTrailFlag(r,c);
  add(r,r.sameStampConflict||c?.liftDisputed,countDispute);
  if(!r.legacySourceFloor&&r.source&&Number.isFinite(Date.parse(r.issuedAt))&&Number.isFinite(Date.parse(r.observedAt))&&['reported','partial','not-reported','disputed'].includes(r.state)){
   const key=operationIssueKey(r),same=groups.get(key)||[];same.push(r);groups.set(key,same);
  }
 }
 // A contradiction between two daylight samples can predate the hourly
 // receipt, and can remain relevant after the source issues a new report.
 for(const rows of groups.values())if(rows.length>1){
  const sorted=rows.sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt)),current=sorted[0];
  const dispute=operationHistoryEvidence(current,[{lifts:sorted.slice(1)}]);
  add(current,dispute.liftDisputed,dispute.trailDisputed);
 }
 for(const r of reports)add(r,r.operationDispute?.lifts,r.operationDispute?.terrainCount);
 return issues;
}
function repairRollback(r){
 const a=r?.operationRepair;
 // A previously verified rollback must remain unresolved when the reread
 // still returned the initial raw report and a later archive read fails.
 if(!r?.source||!a||a.state==='recovered'||a.initialIssuedAt!==r.issuedAt||a.initialObservedAt!==r.observedAt||!hourOrdered(r)||!(Date.parse(a.requiredIssueAt)>Date.parse(r.issuedAt))||Date.parse(a.requiredIssueAt)>Date.parse(r.observedAt))return null;
 return {returnedAt:r.issuedAt,previousIssuedAt:a.requiredIssueAt,checkedAt:r.observedAt,source:r.source,newerRecordedOperations:null};
}
export function reconcileOperationHistory(feed,receipts,now){
 const rows=hourlyLiftRows(feed,now);
 return {...feed,operationHistoryHours:Array.isArray(receipts)?receipts.filter(r=>r.kind!=='legacy-source-floor').length:null,reports:feed.reports.map(r=>{
  const current=rows.find(x=>x.id===r.id),evidence=operationHistoryEvidence(current,receipts||[]);
  evidence.rollback??=repairRollback(current);
  if(!evidence.rollback&&!evidence.liftDisputed&&!evidence.terrainDisputed)return evidence.coverageTruncated?{...r,operationCoverageTruncated:true}:r;
  const disputedNames=new Set(evidence.conflicts.filter(x=>x.scope==='lift').map(x=>x.name)),zoneNames=new Set(evidence.conflicts.filter(x=>x.scope==='terrain'&&x.field!=='count').map(x=>x.name));
  // If earlier history contains only the unresolved flag, no exact lift
  // identity can be reconstructed. Mark all statuses unknown, not closed.
  const liftAll=evidence.liftDisputed&&(!disputedNames.size||evidence.coverageTruncated||evidence.conflicts.some(x=>x.scope==='lift'&&x.field==='inventory')),zoneAll=evidence.zoneDisputed&&(!zoneNames.size||evidence.coverageTruncated);
  const terrainCount=evidence.trailDisputed;
  const trailIds=new Set(evidence.conflicts.filter(x=>x.scope==='trail'&&x.field==='status').map(x=>x.id));
  // A number-only conflict or legacy flag cannot identify the disputed
  // trails. Preserve the known named statuses when an equal-count swap is
  // isolated, or when only a separate published aggregate changed.
  const trailAll=terrainCount&&(evidence.coverageTruncated||evidence.unidentifiedCountConflict||evidence.conflicts.some(x=>x.scope==='trail'&&x.field==='inventory')||!trailIds.size&&!evidence.conflicts.some(x=>x.scope==='trail'&&x.field==='published-count'));
  const disputed=l=>({...l,reportedStatus:l.status,reportedOpenTime:l.openTime,reportedCloseTime:l.closeTime,status:'Unknown',sourceConflict:true,openTime:null,closeTime:null});
  let terrain=r.terrain;
  if(terrainCount&&terrain){
   const trails=(terrain.trails||[]).map(t=>trailAll||trailIds.has(String(t.id))?disputed(t):t),known=trails.length===terrain.total;
   terrain={...terrain,reportedOpen:terrain.open,reportedClosed:terrain.closed,reportedUnknown:terrain.unknown,sourceConflict:true,trails,
    open:trailAll?0:known?trails.filter(t=>t.status==='Open').length:0,closed:trailAll?0:known?trails.filter(t=>t.status?.startsWith('Closed')).length:0};
   terrain.unknown=terrain.total-terrain.open-terrain.closed;
  }
  return {...r,...(evidence.rollback?{stale:true,olderResponseAt:evidence.rollback.returnedAt,newerIssuedAt:evidence.rollback.previousIssuedAt,olderResponseCheckedAt:evidence.rollback.checkedAt,newerRecordedOperations:evidence.rollback.newerRecordedOperations}:{}),
   operationDispute:{lifts:evidence.liftDisputed,terrain:evidence.terrainDisputed,terrainCount,zoneDisputed:evidence.zoneDisputed,coverageTruncated:evidence.coverageTruncated,conflicts:evidence.conflicts},
   ...(r.lifts?{lifts:r.lifts.map(l=>liftAll||disputedNames.has(l.name)?disputed(l):l)}:{}),
   ...(r.zones?{zones:r.zones.map(z=>zoneAll||zoneNames.has(z.name)?disputed(z):z)}:{}),terrain};
 })};
}
// This is a resort-wide publisher total, not two separate mountain
// measurements. Compare it once, independent of individual stake changes.
function sharedSnowComparison(current,prior,baseline,currentAt,priorAt){
 const pick=rows=>(rows||[]).filter(r=>sharedSnowArea(r)&&r.combinedTotals);
 const a=pick(current),b=pick(prior);
 if(!a.length&&!b.length)return null;
 const latest=a[0],earlier=b[0];
 const disagreement=rows=>rows.length>1&&(new Set(rows.map(r=>r.id)).size!==rows.length||rows.some(r=>r.source!==rows[0].source||Date.parse(r.issuedAt)!==Date.parse(rows[0].issuedAt))||new Set(rows.map(sharedSnowFingerprint)).size>1);
 const facts={source:latest?.source||null,issuedAt:latest?.issuedAt||null,observedAt:latest?.observedAt||null,combinedTotals:latest?.combinedTotals||null,changes:[]};
 if(!latest||latest.unavailable||latest.stale||latest.previousDay||a.some(r=>!hourOrdered(r,currentAt)))return {...facts,state:'unverified'};
 const disputed=disagreement(a)||a.some(sharedSnowDisputed);
 const result=state=>({...facts,state,...(disputed?{combinedRevisions:latest.combinedRevisions||[]}: {})});
 if(!baseline||!earlier||earlier.unavailable||earlier.stale||b.some(r=>!hourOrdered(r,priorAt))||disagreement(b)||!comparableRows(latest,earlier))return result(disputed?'disputed':'unverified');
 const sameIssue=Date.parse(latest.issuedAt)===Date.parse(earlier.issuedAt);
 let missing=false,matched=0;
 for(const field of sharedSnowFields){
  const from=publishedSnowValue(earlier.combinedTotals[field]),to=publishedSnowValue(latest.combinedTotals[field]);
  if(from===null&&to===null)continue;
  if(from===null||to===null){missing=true;continue}
  matched++;
  if(from!==to&&(sameIssue||!b.some(sharedSnowDisputed)))facts.changes.push({field,from,to,kind:sameIssue?'disputed':'reported-change',issuedAt:latest.issuedAt,previousIssuedAt:earlier.issuedAt});
 }
 return result(disputed||facts.changes.some(c=>c.kind==='disputed')?'disputed':!missing&&matched&&!latest.snowCoverageTruncated&&!earlier.snowCoverageTruncated&&!b.some(sharedSnowDisputed)?'compared':'unverified');
}
// Compare published commentary amounts independently from the numeric
// station feed. The publication date is not an accumulation boundary.
function writtenHourlyComparison(a,b,baseline){
 const current=a?.writtenSnow,prior=b?.writtenSnow;
 if(!current&&!prior)return null;
 const facts=w=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(w?.reportDate||''))return null;
  const values=[...['morningFresh','last12','last24','last48','last7'].flatMap(field=>{
   const v=publishedSnowValue(w[field]);return v===null?[]:[[field,w.station||null,v]];
  }),...(w.stationAmounts||[]).flatMap(x=>{
   const v=publishedSnowValue(x.inches);return v===null||!x.station?[]:[[x.field,x.station,v]];
  })].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return values.length?{reportDate:w.reportDate,issuedAt:w.issuedAt||null,values}:null;
 };
 const from=facts(prior),to=facts(current);
 if(!baseline||!from||!to||!a?.source||a.source!==b?.source)return {state:'unverified',from,to};
 if(JSON.stringify(from)===JSON.stringify(to))return {state:'same-published-values'};
 if(to.reportDate<from.reportDate||to.issuedAt&&from.issuedAt&&Date.parse(to.issuedAt)<Date.parse(from.issuedAt))return {state:'older-report',from,to};
 if(JSON.stringify(from.values)===JSON.stringify(to.values))return {state:'new-publication-same-values',from,to};
 return {state:'written-values-differ',from,to};
}
export function compareResortHours(receipt,snow,previous,priorSnow,operationHistory=[]){
 const currentAt=hourClock(receipt.checkedAt),priorAt=hourClock(previous?.checkedAt);
 const baseline=!!previous&&Number.isFinite(currentAt)&&Number.isFinite(priorAt)&&currentAt>priorAt&&Date.parse(receipt.slot)-Date.parse(previous.slot)===3600000;
 const unique=(rows,id)=>{const matches=(Array.isArray(rows)?rows:[]).filter(r=>r?.id===id);return matches.length===1?matches[0]:null};
 const qualify=(r,at)=>hourOrdered(r,at)?r:null;
 const rows=hourAreas.map(id=>{
  const rawA=qualifyLegacyVailSnow(unique(snow,id)),rawB=qualifyLegacyVailSnow(unique(priorSnow,id)),rawL=unique(receipt.lifts,id),rawP=unique(previous?.lifts,id);
  const a=qualify(rawA,currentAt),b=qualify(rawB,priorAt),l=qualify(rawL,currentAt),p=qualify(rawP,priorAt);
  const snowChanges=[],liftChanges=[],liftInventoryChanges=[],zoneChanges=[],trailChanges=[];
  const snowRollback=a?.olderResponseAt&&a.newerIssuedAt?{returnedAt:a.olderResponseAt,previousIssuedAt:a.newerIssuedAt,checkedAt:a.observedAt,source:a.source}:baseline&&a?.source&&a.source===b?.source&&Date.parse(a.observedAt)>Date.parse(b.observedAt)&&Date.parse(a.issuedAt)<Date.parse(b.issuedAt)?{returnedAt:a.issuedAt,previousIssuedAt:b.issuedAt,checkedAt:a.observedAt,source:a.source}:null;
  const historical=operationHistoryEvidence(l,[...(previous?[previous]:[]),...operationHistory]);
  let snowComplete=false,liftComplete=false,terrainComplete=false,snowDisputed=!!(a?.sameStampConflict||sameStampSnowConflict(a)),liftDisputed=historical.liftDisputed,terrainDisputed=historical.terrainDisputed,trailDisputed=historical.trailDisputed,zoneDisputed=historical.zoneDisputed,terrainChange=null;
  const priorComparisons=(previous?.comparison?.rows||[]).filter(r=>r.id===id),priorCompare=priorComparisons.length===1?priorComparisons[0]:null;
  const liftRollback=historical.rollback||repairRollback(l)||(baseline&&l?.source&&l.source===p?.source&&Date.parse(l.observedAt)>Date.parse(p.observedAt)&&Date.parse(l.issuedAt)<Date.parse(p.issuedAt)?{returnedAt:l.issuedAt,previousIssuedAt:p.issuedAt,checkedAt:l.observedAt,source:l.source}:null);
  if(baseline&&comparableRows(a,b)&&!a.unavailable&&!b.unavailable){
   const current=keyed(a.stations,stationKey),prior=keyed(b.stations,stationKey),sameIssue=Date.parse(a.issuedAt)===Date.parse(b.issuedAt);
   // Same-clock disputes remain useful even after the report becomes historical.
   // A different issue compares reported windows only, never accumulation.
   if(atSameStations(current,prior)){
    let matched=0,missing=0;
    for(const [key,s] of current)for(const field of comparisonSnowFields){
     const from=publishedSnowValue(prior.get(key)[field]),to=publishedSnowValue(s[field]);
     if(from===null&&to===null)continue;
     if(from===null||to===null){missing++;continue}
     matched++;
     if(from!==to&&(sameIssue||(a.state==='reported'&&!a.previousDay)))snowChanges.push({station:s.name,field,from,to,kind:sameIssue?'disputed':'reported-change',issuedAt:a.issuedAt,previousIssuedAt:b.issuedAt,source:a.source});
    }
    const disputed=[a,b].some(report=>report.sameStampConflict||sameStampSnowConflict(report));
    snowDisputed=snowDisputed||snowChanges.some(x=>x.kind==='disputed')||(sameIssue&&disputed);
    snowComplete=matched>0&&!missing&&!disputed&&!a.stations.some(s=>s.vailWidgetFields?.legacy)&&!b.stations.some(s=>s.vailWidgetFields?.legacy)&&priorComparisons.length<=1&&receipt.snowForegroundArchive!=='unavailable'&&receipt.snowForegroundArchive!=='read-only'&&verifiedSnowRow(a)&&verifiedSnowRow(b)&&!snowChanges.some(x=>x.kind==='disputed');
   }
  }
  if(baseline&&!liftRollback&&comparableRows(l,p)&&['reported','partial','not-reported'].includes(l.state)&&['reported','partial','not-reported','disputed'].includes(p.state)){
   const current=keyed(l.inventory,r=>r.id),prior=keyed(p.inventory,r=>r.id),sameIssue=Date.parse(l.issuedAt)===Date.parse(p.issuedAt);
   // A new schedule or canceled opening matters even before chairs run.
   // Same-issue revisions are not observed transitions. Carry the dispute
   // until a newer publication and never call the next comparison complete
   // against an unresolved baseline.
   liftDisputed=liftDisputed||(sameIssue&&!!priorCompare?.liftDisputed);
   terrainDisputed=terrainDisputed||(sameIssue&&!!priorCompare?.terrainDisputed);
   trailDisputed=trailDisputed||(sameIssue&&historicalTrailFlag(p,priorCompare));
   zoneDisputed=zoneDisputed||(sameIssue&&historicalZoneFlag(p,priorCompare));
   if(current&&prior){
    const change=(id,entry,field,from,to)=>liftInventoryChanges.push({id,name:entry.name,field,from,to,kind:sameIssue?'disputed':'inventory-change',issuedAt:l.issuedAt,previousIssuedAt:p.issuedAt,source:l.source});
    for(const [id,entry] of current){const old=prior.get(id);if(!old)change(id,entry,'added',null,entry.name);else if(entry.name!==old.name)change(id,entry,'renamed',old.name,entry.name)}
    for(const [id,entry] of prior)if(!current.has(id))change(id,entry,'removed',entry.name,null);
   }
   if(atSameStations(current,prior)&&[...current].every(([key,entry])=>entry.name===prior.get(key).name)){
    const fact=(entry,from,to,field)=>({name:entry.name,from,to,field,kind:sameIssue?'disputed':'reported-change',issuedAt:l.issuedAt,previousIssuedAt:p.issuedAt,source:l.source});
    for(const [key,entry] of current){
     const old=prior.get(key),from=operationWatchStatus(old),to=operationWatchStatus(entry);
     if(!from||!to)continue;
     const important=[from,to].some(status=>/open|hold|delay|risk|scheduled|closed for day|avalanche mitigation/i.test(status));
     if(from!==to&&important&&(sameIssue||!priorCompare?.liftDisputed))liftChanges.push(fact(entry,from,to,'status'));
     if(from===to&&['Scheduled','Hold','Delayed','Weather risk'].includes(to))for(const field of ['openTime','closeTime']){
      if(old[field]&&entry[field]&&old[field]!==entry[field]&&(sameIssue||!priorCompare?.liftDisputed))liftChanges.push(fact(entry,old[field],entry[field],field));
     }
    }
    liftDisputed=liftDisputed||liftChanges.some(x=>x.kind==='disputed');
    liftComplete=l.state==='reported'&&p.state==='reported'&&priorComparisons.length<=1&&!liftDisputed&&!priorCompare?.liftDisputed;
   }
   // Parks, Chutes, and other published named zones are independent of
   // a ski trail denominator. Never turn a zone opening into a trail count.
   const currentZones=keyed(l.zones,z=>z.name),priorZones=keyed(p.zones,z=>z.name);
   if(atSameStations(currentZones,priorZones))for(const [name,z] of currentZones){
    const old=priorZones.get(name),from=operationWatchStatus(old),to=operationWatchStatus(z);
    if(from&&to&&from!==to)zoneChanges.push({name,from,to,kind:sameIssue?'disputed':'reported-change',issuedAt:l.issuedAt,previousIssuedAt:p.issuedAt,source:l.source});
   }
   terrainDisputed=terrainDisputed||zoneChanges.some(z=>z.kind==='disputed');
   const sameInventory=!!l.trails&&!!p.trails&&l.trails.total===p.trails.total;
   if(sameInventory&&l.trails.open!==p.trails.open&&(sameIssue||!priorCompare?.terrainDisputed)){
    terrainChange={from:p.trails.open,to:l.trails.open,total:l.trails.total,kind:sameIssue?'disputed':'reported-change',issuedAt:l.issuedAt,previousIssuedAt:p.issuedAt,source:l.source};
    terrainDisputed=terrainDisputed||sameIssue;
   }
   const currentTrails=trailById(l.trailInventory),priorTrails=trailById(p.trailInventory);
   const allNamed=atSameStations(currentTrails,priorTrails)&&[...currentTrails].every(([id,t])=>trailSameIdentity(t,priorTrails.get(id))&&knownOperationState(t[1])&&knownOperationState(priorTrails.get(id)[1]));
   if(currentTrails&&priorTrails)for(const [id,t] of currentTrails){
    const old=priorTrails.get(id);
    if(trailSameIdentity(t,old)&&knownOperationState(t[1])&&knownOperationState(old[1])&&old[1]!==t[1]&&(sameIssue||!historicalTrailFlag(p,priorCompare)&&!trailDisputed)){
     trailChanges.push({id,name:trailLabel(t,old),from:old[1],to:t[1],kind:sameIssue?'disputed':'reported-change',issuedAt:l.issuedAt,previousIssuedAt:p.issuedAt,source:l.source});
    }
   }
   zoneDisputed=zoneDisputed||zoneChanges.some(t=>t.kind==='disputed');
   trailDisputed=trailDisputed||trailChanges.some(t=>t.kind==='disputed')||terrainChange?.kind==='disputed';
   terrainDisputed=terrainDisputed||trailDisputed;
   // Old archives without named terrain are counts-only, not evidence that
   // a specific trail did not change. A missing or changed inventory must
   // never yield a complete comparison across the transition.
   terrainComplete=sameInventory&&!!allNamed&&priorComparisons.length<=1&&!terrainDisputed&&!priorCompare?.terrainDisputed&&!historicalTrailFlag(p,priorCompare);
  }
  if(historical.coverageTruncated){liftComplete=false;terrainComplete=false;}
  // The raw inventory still describes the operator's publication. An
  // independently dated contradictory relay is not a lift transition, and
  // the adjacent hour cannot certify unchanged or confirmed access.
  if(l?.relayLiftConflicts?.length||p?.relayLiftConflicts?.length||
   l?.relayCheck&&l.relayCheck.state!=='reported'||p?.relayCheck&&p.relayCheck.state!=='reported'){
   liftComplete=false;
   const affected=new Set([...(l?.relayLiftConflicts||[]),...(p?.relayLiftConflicts||[])].map(x=>x.name));
   for(let i=liftChanges.length-1;i>=0;i--)if(affected.has(liftChanges[i].name)&&liftChanges[i].kind!=='disputed')liftChanges.splice(i,1);
  }

  const writtenComparison=writtenHourlyComparison(rawA,rawB,baseline);
  const writtenForecastComparison=compareWrittenForecast(id,rawA,rawB,receipt,previous,baseline,operationHistory);
  const resortAdvisoryComparison=compareResortAdvisory(id,rawA,rawB,receipt,previous,baseline,operationHistory);
  const parkingComparison=id==='rose'?roseParkingComparison(rawA,rawB,receipt.checkedAt,previous?.checkedAt,baseline):null;
  if(writtenComparison&&!['same-published-values','new-publication-same-values'].includes(writtenComparison.state))snowComplete=false;
  return {id,snowComplete,liftComplete,terrainComplete,...(writtenComparison?{writtenComparison}:{}),...(writtenForecastComparison?{writtenForecastComparison}:{}),...(resortAdvisoryComparison?{resortAdvisoryComparison}:{}),...(parkingComparison?{parkingComparison}:{}),...(historical.coverageTruncated?{operationCoverageTruncated:true}:{}),snowChanges,liftChanges,...(liftInventoryChanges.length?{liftInventoryChanges}:{}),terrainChange,...(historical.conflicts.length?{operationConflicts:historical.conflicts}:{}),...(zoneChanges.length?{zoneChanges}:{}),...(trailChanges.length?{trailChanges}:{}),...(terrainDisputed?{trailDisputed:!!trailDisputed,zoneDisputed:!!zoneDisputed}:{}),...(snowDisputed?{snowDisputed:true}:{}),...(snowRollback?{snowRollback}:{}),...(liftDisputed?{liftDisputed:true}:{}),...(terrainDisputed?{terrainDisputed:true}:{}),...(liftRollback?{liftRollback}:{})};
 });
 const shared=sharedSnowComparison(snow,priorSnow,baseline,currentAt,priorAt);
 return {previousSlot:baseline?previous.slot:null,previousCheckedAt:baseline?previous.checkedAt:null,
  state:!baseline?'baseline-missing':rows.every(r=>r.snowComplete&&r.liftComplete&&r.terrainComplete)&&(!shared||shared.state==='compared')?'compared':'partial',
  ...(shared?{sharedSnow:shared}:{}),rows,writtenForecastChanges:rows.reduce((n,r)=>n+(r.writtenForecastComparison?.changes?.length||0),0),changes:rows.reduce((n,r)=>n+r.snowChanges.length+Number(r.writtenComparison?.state==='written-values-differ')+r.liftChanges.length+(r.zoneChanges?.length||0)+(r.trailChanges?.length||0)+Number(!!r.terrainChange),0)+(shared?.changes.length||0)};
}
export async function archiveSnowHour(db,feed,now=Date.now(),receipt=null){
 const slot=hourSlot(now);
 if(!db)return {state:'unavailable'};
 const checkedAt=receipt?.checkedAt||hourStamp(now),rows=hourlySnowRows(feed,Date.parse(checkedAt));
 for(const row of rows)if(receipt?.snow?.some(r=>r.id===row.id&&r.issuedAt===row.issuedAt&&r.sameStampConflict)){row.sameStampConflict=true;if(row.state==='reported')row.state='disputed'}
 const list=[db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind('snow:'+slot,JSON.stringify(rows),feed?.retrievedAt||checkedAt)];
 if(receipt)list.push(db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind('resort-hour:'+slot,JSON.stringify(receipt),checkedAt));
 if(slot.endsWith('T08')){
  const cutoff=hourSlot(now-45*86400000);
  for(const prefix of ['snow:','resort-hour:'])list.push(db.prepare('DELETE FROM evidence_cache WHERE cache_key >= ? AND cache_key < ?').bind(prefix,prefix+cutoff));
 }
 await db.batch(list);
 return {state:rows.every(verifiedSnowRow)?'ok':'partial',count:rows.filter(verifiedSnowRow).length};
}
// Separate written/corroborating evidence from the resort stake comparison.
// Never equate a new bulletin with a newly measured amount, or a missing
// scheduled hour with unchanged conditions.
const hourlyNarrativeIds=['palisades-weather','palisades-operations','lsr-rev','lsr-sto'];
function compareHourlyNarratives(rows,prior,history){
 const usable=r=>r&&['reported','partial','no-scoped-observations','no-snow-values'].includes(r.state)&&Number.isFinite(Date.parse(r.issuedAt));
 const facts=r=>{
  const p=r?.report||{};
  // Period, range, multistation flag and named storm amount are parsed
  // from remarks. Compare publisher evidence, not parser version changes.
  if(r?.id.startsWith('lsr-'))return JSON.stringify({observations:(p.observations||[]).map(({stale,periodHours,range,multiStation,namedStorm,...v})=>v),windDamage:p.windDamage||[]});
  if(r?.id==='palisades-operations')return JSON.stringify({title:p.title,source:p.source,originalForecast:p.originalForecast});
  return JSON.stringify({measured:p.measured,measuredRange:p.measuredRange,stormObserved:p.stormObserved,projection:p.projection,publishedForecasts:p.publishedForecasts,conditionalTotal:p.conditionalTotal,window:p.window,tiers:p.tiers});
 };
 return hourlyNarrativeIds.map(id=>{
  const current=rows.find(r=>r.id===id),adjacent=prior?.narratives?.find(r=>r.id===id);
  const earlier=history.flatMap(h=>h.narratives||[]).filter(r=>r.id===id&&usable(r)&&Date.parse(r.checkedAt)<Date.parse(current?.checkedAt));
  const newer=earlier.filter(r=>Date.parse(r.issuedAt)>Date.parse(current?.issuedAt)).sort((a,b)=>b.issuedAt.localeCompare(a.issuedAt))[0];
  const conflicting=earlier.find(r=>r.issuedAt===current?.issuedAt&&facts(r)!==facts(current));
  if(!usable(current))return {id,state:'unverified'};
  if(newer)return {id,state:'older-issue',previousIssuedAt:newer.issuedAt,previousCheckedAt:newer.checkedAt};
  if(conflicting)return {id,state:'disputed',previousIssuedAt:conflicting.issuedAt,previousCheckedAt:conflicting.checkedAt,previousReport:conflicting.report};
  if(!usable(adjacent))return {id,state:'baseline-missing'};
  return {id,state:facts(current)===facts(adjacent)?'same-values':current.issuedAt!==adjacent.issuedAt?'new-report':'unverified',previousIssuedAt:adjacent.issuedAt,previousCheckedAt:adjacent.checkedAt};
 });
}
// A delayed scheduler tick can still capture this hour. The immutable key
// prevents extra source polls after completion, even with no open browsers.
export async function captureResortHour(db,loadSnow,loadLifts,now=Date.now(),clock=Date.now,loadCameras=null,loadVolunteerSnow=null,loadSnowLab=null,loadSnowStations=null,loadNarratives=null,loadTravelTimes=null,loadMountainWeather=null,loadRoadSigns=null,loadResortRelay=null,loadRoadHistory=null){
 if(!db||new Date(now).getUTCMinutes()<7)return {state:'idle'};
 const slot=hourSlot(now),key='resort-hour:'+slot;
 if(await db.prepare('SELECT cache_key FROM evidence_cache WHERE cache_key=?').bind(key).first())return {state:'already-recorded'};
 const safe=load=>Promise.resolve().then(load).catch(()=>null);
 const [snow,lifts,cameras,volunteer,snowLab,snowStations,narratives,travelTimes,mountainWeather,roadSigns,resortRelay]=await Promise.all([safe(loadSnow),safe(loadLifts),loadCameras?safe(loadCameras):null,loadVolunteerSnow?safe(loadVolunteerSnow):null,loadSnowLab?safe(loadSnowLab):null,loadSnowStations?safe(loadSnowStations):null,loadNarratives?safe(loadNarratives):null,loadTravelTimes?safe(loadTravelTimes):null,loadMountainWeather?safe(loadMountainWeather):null,loadRoadSigns?safe(loadRoadSigns):null,loadResortRelay?safe(loadResortRelay):null]);
 const checkedAt=hourStamp(clock()),check=Date.parse(checkedAt);
 // Use the same historical evidence as the public snow endpoint. A failed hour
 // must not erase a known same-clock dispute or newer source publication.
 const normalizedSnow=snow?{...snow,reports:hourAreas.map(id=>uniqueHourlyReport(snow,id)).filter(Boolean)}:snow;
 const enrichedSnow=normalizedSnow?await withSnowHistory(db,normalizedSnow,check):normalizedSnow;
 const snowDetails=hourlySnowRows(enrichedSnow,check);
 const snowRows=snowDetails.map(({stations,combinedTotals,combinedRevisions,writtenSnow,narrative,sameStampRevisions,officialSnowSources,...r})=>r);
 const liftRows=hourlyLiftRows(lifts,check);
 if(loadResortRelay){
  const raw=uniqueHourlyReport(lifts,'kirkwood'),row=liftRows.find(r=>r.id==='kirkwood'),feed=resortRelay?.resorts?.find(r=>r.id==='kirkwood');
  const at=Date.parse(feed?.relay?.observedAt),source=feed?.relay?.source;
  const valid=/^https:\/\/lists\.merlins\.org\/archives\/kwconditions\/\d{4}-[A-Za-z]+\.txt$/.test(source||'')&&Number.isFinite(at)&&at<=check;
  row.relayCheck={state:!valid?'unavailable':check-at>600000?'stale':feed.postsLimited?'partial':'reported',source:valid?source:null,observedAt:valid?feed.relay.observedAt:null};
  const conflicts=kirkwoodRelayLiftConflicts(raw,feed,check);
  if(conflicts.length)row.relayLiftConflicts=conflicts;
 }

 const receipt={slot:slot+':00:00Z',checkedAt,snow:snowRows,lifts:liftRows,snowForegroundArchive:enrichedSnow?.snowForegroundArchive||'not-checked',scope:'Resort snow and raw lift inventories; not day-opening confirmation'};
 if(loadCameras)receipt.cameras=cameras||[];
 // This coverage receipt is independent of resort totals and comparisons.
 // A successful download without a new observation is not new snowfall.
 if(loadVolunteerSnow)receipt.cocorahs=['CA','NV'].map(state=>{
  const r=Array.isArray(volunteer)?volunteer.find(v=>v.state===state):null,rows=r?.observations||[];
  return {state,checkedAt:r?.checkedAt||checkedAt,source:r?.source||null,
   unavailable:!r||!!r.unavailable,partial:!!r?.partial,scopedRows:r?.scopedRows??null,
   reported:rows.filter(v=>v.snowfall!=null).length,
   recent:rows.filter(v=>v.snowfall!=null&&!v.stale&&Date.parse(v.observedAt)<=check&&check-Date.parse(v.observedAt)<=86400000).length,
   latestObservation:rows.filter(v=>v.snowfall!=null).map(v=>v.observedAt).sort().at(-1)||null,
   conflicts:rows.filter(v=>v.snowfallConflict?.length||v.depthConflict?.length).length};
 });
 if(loadSnowLab)receipt.cssl=snowLab||{unavailable:true,checkedAt};
 // Preserve the independent instruments, including missing or disputed fields.
 // This is snowpack, not snowfall, so these are not added to resort snow totals.
 if(loadSnowStations)receipt.snotel=snowStations||{unavailable:true,retrievedAt:checkedAt,stations:[]};
 if(loadMountainWeather)receipt.mountainWeather=mountainWeather||{checkedAt,stations:[],unavailable:true};
 if(loadRoadSigns)receipt.roadSigns=hourlyRoadSigns(roadSigns,checkedAt);
 if(loadTravelTimes)receipt.travelTimes=travelTimes||{state:'unavailable',checkedAt,rows:[]};
 if(loadNarratives)receipt.narratives=hourlyNarrativeIds.map(id=>Array.isArray(narratives)?narratives.find(r=>r.id===id)||{id,state:'unavailable',checkedAt}: {id,state:'unavailable',checkedAt});
 try{
  const prior=hourSlot(now-3600000),res=await db.prepare('SELECT cache_key,payload FROM evidence_cache WHERE cache_key IN (?,?)').bind('resort-hour:'+prior,'snow:'+prior).all();
  const read=key=>JSON.parse(res.results.find(x=>x.cache_key===key)?.payload||'null');
  const past=await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key >= ? AND cache_key < ? ORDER BY cache_key DESC LIMIT 12').bind('resort-hour:'+hourSlot(now-12*3600000),'resort-hour:'+slot).all();
  const history=past.results.map(r=>JSON.parse(r.payload));
  if(loadCameras)receipt.cameras=compareStakeImages(receipt.cameras,read('resort-hour:'+prior),receipt.slot);
  if(loadRoadHistory){const previous=read('resort-hour:'+prior);receipt.roadHistory=await safe(()=>loadRoadHistory(previous?.slot===prior+':00:00Z'?previous.checkedAt:null,checkedAt))||{state:'unavailable'}}
  if(loadRoadSigns){const previous=read('resort-hour:'+prior);receipt.roadSignComparison=compareHourlyRoadSigns(receipt.roadSigns,previous?.roadSigns,checkedAt,previous?.checkedAt)}
  if(loadTravelTimes){receipt.travelTimeComparison=compareTravelTimes(receipt.travelTimes,read('resort-hour:'+prior)?.travelTimes);receipt.travelTimes=reconcileTravelTimes(receipt.travelTimes,receipt.travelTimeComparison)}
  if(loadMountainWeather)receipt.mountainWeatherComparison=compareMountainObservations(receipt.mountainWeather,read('resort-hour:'+prior)?.mountainWeather,history);
  if(loadNarratives)receipt.narrativeComparison=compareHourlyNarratives(receipt.narratives,read('resort-hour:'+prior),history);
  const [samples,foreground,operations]=await Promise.all([recentSkiOperationReceipt(db,now),readForegroundOperations(db,now),recentOperationReceipts(db,check)]);
  receipt.operationForegroundArchive=foreground.state;
  receipt.comparison=compareResortHours(receipt,snowDetails,read('resort-hour:'+prior),read('snow:'+prior),[...history,...(operations||[]).filter(r=>r.kind==='legacy-source-floor'),...(samples?[samples]:[]),...(foreground.receipt?[foreground.receipt]:[])]);
 }catch{receipt.comparison={state:'unavailable',changes:null,rows:[]}};
 // The adjacent hourly archive may reveal another same-clock discrepancy
 // even when the source did not return its earlier revision directly.
 for(const row of receipt.comparison?.rows||[]){
  if(row.snowDisputed){
   const current=snowRows.find(r=>r.id===row.id);
   if(current){current.sameStampConflict=true;if(current.state==='reported')current.state='disputed'}
  }
  const operation=liftRows.find(r=>r.id===row.id);
  if(operation&&row.liftRollback){operation.olderResponseAt=row.liftRollback.returnedAt;operation.newerIssuedAt=row.liftRollback.previousIssuedAt;operation.state='stale'}
  if(operation&&row.liftDisputed){operation.sameStampConflict=true;if(operation.state==='reported')operation.state='disputed'}
  if(operation&&row.terrainDisputed){operation.terrainDisputed=true;operation.trailDisputed=!!row.trailDisputed;operation.zoneDisputed=!!row.zoneDisputed;}
 }
 // The hourly archive preserves raw inventories, alongside a separate
 // reviewed named-lift access decision. Never resolve damage from a
 // failed/partial comparison or a known conflicting relay.
 const kirkwood=liftRows.find(r=>r.id==='kirkwood'),rawKirkwood=uniqueHourlyReport(lifts,'kirkwood');
 const eligible=kirkwood?.state==='reported'&&!kirkwood.sameStampConflict&&!kirkwood.relayLiftConflicts?.length&&receipt.comparison?.state!=='unavailable';
 const durable=await reviewedLiftResolution(db,check,eligible?verifiedReviewedLiftOpening({reports:[rawKirkwood]},check):null);
 const decision=reviewedLiftDecision(check,durable);
 if(decision)receipt.reviewedLiftDecision=decision;
 receipt.state=receipt.snowForegroundArchive==='available'&&(!receipt.comparison?.sharedSnow||receipt.comparison.sharedSnow.state==='compared')&&!receipt.comparison?.rows?.some(r=>r.snowRollback||r.liftRollback||r.liftDisputed||r.terrainDisputed||r.operationCoverageTruncated)&&snowRows.every(verifiedSnowRow)&&liftRows.every(r=>r.state==='reported'&&r.trails&&!r.relayLiftConflicts?.length&&(!r.relayCheck||r.relayCheck.state==='reported'))?'ok':'partial';
 await archiveSnowHour(db,enrichedSnow,now,receipt);
 return receipt;
}
export async function latestResortHour(db,includeSnowEvidence=false){
 if(!db)return null;
 try{
  // The public receipt can include the measurements already stored for that
  // exact slot. A single bounded canonical-key join, not a history scan or
  // a source refresh, keeps readback immutable even after a later report.
  const latest="SELECT cache_key,payload FROM evidence_cache WHERE cache_key >= 'resort-hour:' AND cache_key < 'resort-hour;' ORDER BY cache_key DESC LIMIT 1";
  const sql=includeSnowEvidence?"SELECT h.cache_key,h.payload,s.payload AS snow_payload FROM ("+latest+") h LEFT JOIN evidence_cache s ON s.cache_key='snow:'||substr(h.cache_key,length('resort-hour:')+1)":latest;
  const r=await db.prepare(sql).bind().first();
  if(!r)return null;
  const receipt=JSON.parse(r.payload);
  if(!includeSnowEvidence)return receipt;
  const legacyIds=new Set((receipt.snow||[]).filter(row=>!row.vailWidgetVisibilityChecked&&['kirkwood','heavenly','northstar'].includes(row.id)&&row.source?.endsWith('/the-mountain/mountain-conditions/snow-and-weather-report.aspx')).map(row=>row.id));
  if(legacyIds.size&&receipt.comparison?.rows){
   receipt.comparison={...receipt.comparison,state:receipt.comparison.state==='compared'?'partial':receipt.comparison.state,rows:receipt.comparison.rows.map(row=>legacyIds.has(row.id)?{...row,snowComplete:false,snowChanges:(row.snowChanges||[]).filter(change=>!['overnight','last12','storm'].includes(change.field)),legacyWidgetVisibilityUnverified:true}:row)};
  }
  let archived=null;
  try{if(Array.isArray(receipt.snow)&&r.cache_key==='resort-hour:'+hourSlot(Date.parse(receipt.slot)))archived=JSON.parse(r.snow_payload||'null')}catch{}
  const unique=(rows,id)=>{const matches=Array.isArray(rows)?rows.filter(v=>v?.id===id):[];return matches.length===1?matches[0]:null};
  if(!Array.isArray(receipt.snow))return {...receipt,snowMeasurementArchive:'unavailable'};
  const snow=receipt.snow.map(row=>{
   const a=qualifyLegacyVailSnow(unique(archived,row.id));
   const matched=unique(receipt.snow,row.id)&&a&&a.source===row.source&&a.issuedAt===row.issuedAt&&a.observedAt===row.observedAt&&Array.isArray(a.stations);
   if(!matched)return {...row,measurementArchive:'unverified'};
   return {...row,...(legacyIds.has(row.id)?{vailWidgetVisibilityUnverified:true,...(row.state==='reported'?{state:'partial'}:{})}:{}),measurementArchive:'matched',stations:a.stations,...(a.sameStampRevisions?.length?{sameStampRevisions:a.sameStampRevisions}:{}),...(a.writtenSnow?{writtenSnow:a.writtenSnow}:{})};
  });
  return {...receipt,snow,snowMeasurementArchive:snow.length===hourAreas.length&&hourAreas.every(id=>unique(snow,id)?.measurementArchive==='matched')?'available':'partial'};
 }catch{return null}
}
// Retain public resort measurements obtained between hourly samples. Keep
// source, issue clock, station identity, and distinct variants; never infer
// a fresh measurement from a fetch time. Store only bounded official data.
// Keep several recent issues plus disputed older ones (not every refresh).
const snowForegroundKey='snow-foreground:v1',snowForegroundLifetime=48*3600000,snowVariantLimit=4,snowIssueLimit=24;
const snowIssueKey=r=>JSON.stringify([r.id,r.source,Date.parse(r.issuedAt)]);
const snowVariantFingerprint=r=>JSON.stringify([snowStationsFingerprint(r.stations),sharedSnowFingerprint(r),(r.sameStampRevisions||[]).filter(v=>snowStationsFingerprint(v.stations)!==snowStationsFingerprint(r.stations)).map(v=>JSON.stringify([v.source,snowStationsFingerprint(v.stations),v.alternateSource||false])).sort()]);
const snowRowValid=(r,now)=>r?.id&&r.source&&!r.unavailable&&r.stations?.length&&hourOrdered(r,now)&&Date.parse(r.issuedAt)>=now-snowForegroundLifetime;
function snowForegroundRows(ledger,now){
 return (ledger?.groups||[]).flatMap(g=>g.rows.filter(r=>snowRowValid(r,now)).map(r=>({...qualifyLegacyVailSnow(r),...(g.truncated?{snowCoverageTruncated:true}:{})})));
}
async function readSnowForeground(db,now){
 if(!db)return {state:'unavailable',rows:[],ledger:{groups:[],truncated:[]},payload:null};
 try{
  const saved=await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').bind(snowForegroundKey).first();
  const ledger=saved?JSON.parse(saved.payload):{groups:[],truncated:[]};
  if(!Array.isArray(ledger.groups)||!Array.isArray(ledger.truncated))throw Error('Invalid snow evidence archive');
  return {state:'available',rows:snowForegroundRows(ledger,now),ledger,payload:saved?.payload??null};
 }catch{return {state:'unavailable',rows:[],ledger:{groups:[],truncated:[]},payload:null}}
}
function advanceSnowForeground(ledger,feed,now){
 const groups=ledger.groups.map(g=>({...g,rows:g.rows.filter(r=>Date.parse(r.issuedAt)>=now-snowForegroundLifetime)})).filter(g=>g.rows.length);
 const truncated=ledger.truncated.filter(r=>Date.parse(r.issuedAt)>=now-snowForegroundLifetime);
 for(const r of feed.reports||[]){
  if(!snowRowValid(r,now)||!hourAreas.includes(r.id))continue;
  const row={id:r.id,source:r.source,issuedAt:r.issuedAt,observedAt:r.observedAt,stations:r.stations,...(r.combinedTotals&&sharedSnowArea(r)?{combinedTotals:r.combinedTotals}:{})};
  const revisions=(r.sameStampRevisions||[]).filter(v=>Date.parse(v.issuedAt)===Date.parse(r.issuedAt)&&v.stations?.length&&snowStationsFingerprint(v.stations)!==snowStationsFingerprint(r.stations)&&(!v.observedAt||Date.parse(v.observedAt)<=now+60000)).map(v=>({issuedAt:v.issuedAt,observedAt:v.observedAt||null,source:v.source||r.source,stations:v.stations,...(v.alternateSource?{alternateSource:true}:{})}));
  if(revisions.length)row.sameStampRevisions=revisions;
  const group=groups.find(g=>snowIssueKey(g.rows[0])===snowIssueKey(row));
  if(!group){groups.push({rows:[row]});continue}
  if(group.rows.some(x=>snowVariantFingerprint(x)===snowVariantFingerprint(row)))continue;
  if(group.rows.length<snowVariantLimit)group.rows.push(row);
  else {group.truncated=true;group.rows[group.rows.length-1]=row}
 }
 const retained=hourAreas.flatMap(id=>{
  const own=groups.filter(g=>g.rows[0].id===id).sort((a,b)=>Date.parse(b.rows[0].issuedAt)-Date.parse(a.rows[0].issuedAt));
  const disputed=g=>g.rows.length>1||g.rows.some(r=>sameStampSnowConflict(r))||g.truncated;
  // Always retain the latest publication, then prioritize older disputes.
  const ordered=own.length?[own[0],...own.slice(1).filter(disputed),...own.slice(1).filter(g=>!disputed(g))]:[];
  for(const g of ordered.slice(snowIssueLimit).filter(disputed)){
   const r=g.rows[0];truncated.push({id:r.id,source:r.source,issuedAt:r.issuedAt});
  }
  return ordered.slice(0,snowIssueLimit);
 });
 // Limit marker storage too; a recent retained marker keeps the area-level
 // disclosure of incomplete disputed history until it expires.
 const markers=hourAreas.flatMap(id=>[...new Map(truncated.filter(r=>r.id===id).sort((a,b)=>Date.parse(b.issuedAt)-Date.parse(a.issuedAt)).map(r=>[snowIssueKey(r),r])).values()].slice(0,snowIssueLimit));
 return {groups:retained,truncated:markers};
}
async function observeSnowForeground(db,feed,now){
 for(let attempt=0;attempt<3;attempt++){
  const saved=await readSnowForeground(db,now);if(saved.state!=='available')return saved;
  try{
   const ledger=advanceSnowForeground(saved.ledger,feed,now),payload=JSON.stringify(ledger);
   if(new TextEncoder().encode(payload).length>1500000)return {...saved,state:'read-only'};
   if(payload===saved.payload||!saved.payload&&!ledger.groups.length)return {...saved,ledger,rows:snowForegroundRows(ledger,now)};
   const stamp=hourStamp(now),statement=saved.payload===null?db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind(snowForegroundKey,payload,stamp):db.prepare('UPDATE evidence_cache SET payload=?,observed=? WHERE cache_key=? AND payload=?').bind(payload,stamp,snowForegroundKey,saved.payload);
   const res=await statement.run();if(res.meta?.changes===1)return {state:'available',ledger,rows:snowForegroundRows(ledger,now),payload};
  }catch{return {...saved,state:'read-only'}}
 }
 const saved=await readSnowForeground(db,now);return {...saved,state:saved.state==='available'?'read-only':saved.state};
}
export async function withSnowHistory(db,feed,now=Date.now()){
 feed={...feed,reports:feed.reports.map(r=>qualifyLegacyVailSnow(r))};
 if(!db)return {...feed,snowForegroundArchive:'unavailable',reports:feed.reports.map(r=>({...r,snowForegroundArchive:'unavailable'}))};
 const foreground=await observeSnowForeground(db,feed,now);
 let result,scheduled=[];try{
  result=await db.prepare('SELECT payload,observed FROM evidence_cache WHERE cache_key>=? AND cache_key<? ORDER BY cache_key DESC LIMIT 48').bind('snow:'+new Date(now-48*3600000).toISOString().slice(0,13),'snow;').all();
  scheduled=result.results.flatMap(x=>JSON.parse(x.payload));
 }catch{result=null;scheduled=[]}
 try{
  const history=[...scheduled.map(r=>qualifyLegacyVailSnow(r)),...foreground.rows];
  return {...feed,snowForegroundArchive:foreground.state,historyHours:result?.results.length??null,reports:feed.reports.map(r=>{
   const old=[...history,...(r.previousReport?[r.previousReport]:[])].filter(p=>p.id===r.id&&!p.unavailable&&p.stations?.length&&Date.parse(p.issuedAt)<=now&&Date.parse(p.issuedAt)>now-48*3600000&&(!r.issuedAt||Date.parse(p.issuedAt)<Date.parse(r.issuedAt))).sort((a,b)=>Date.parse(b.issuedAt)-Date.parse(a.issuedAt)||Date.parse(b.observedAt)-Date.parse(a.observedAt))[0];
   // A successful response can regress to an older cached publication. Keep
   // the returned report as evidence, but never let it pass as fresh. Match
   // the same official source; another source may report a different station.
   const newer=!r.unavailable&&r.source&&Number.isFinite(Date.parse(r.issuedAt))?history.filter(p=>p.id===r.id&&p.source===r.source&&!p.unavailable&&p.stations?.length&&Date.parse(p.issuedAt)>Date.parse(r.issuedAt)&&Date.parse(p.issuedAt)<=now&&Date.parse(p.issuedAt)>now-48*3600000&&Date.parse(p.observedAt)<=now).sort((a,b)=>Date.parse(b.issuedAt)-Date.parse(a.issuedAt)||Date.parse(b.observedAt)-Date.parse(a.observedAt))[0]:null;
   // Flatten archived variants before comparing. In particular, an alternate
   // report seen during a single hour must survive if the next hour fails.
   // Keep the actual read clock/source, not the clock of the later archive.
   const variant=(p,parent)=>({issuedAt:p.issuedAt,stations:p.stations,observedAt:p.observedAt||null,source:p.source||parent.source,...(p.alternateSource?{alternateSource:true}:{})});
   const validVariant=p=>!p.unavailable&&p.stations?.length&&Number.isFinite(Date.parse(p.issuedAt))&&Date.parse(p.issuedAt)<=now&&Date.parse(p.issuedAt)>now-48*3600000&&(!p.observedAt||Date.parse(p.observedAt)<=now);
   const archived=history.filter(p=>p.id===r.id&&!p.unavailable).flatMap(p=>[variant(p,p),...(p.sameStampRevisions||[]).map(v=>variant(v,p))]).filter(validVariant);
   const sameIssue=p=>Number.isFinite(Date.parse(r.issuedAt))&&Date.parse(p.issuedAt)===Date.parse(r.issuedAt);
   const revisions=[...(r.sameStampRevisions||[]).map(v=>variant(v,r)),...archived].filter(p=>validVariant(p)&&sameIssue(p)&&snowStationsFingerprint(p.stations)!==snowStationsFingerprint(r.stations)).map(p=>({...p,issuedAt:r.issuedAt,...(p.source&&r.source&&p.source!==r.source?{alternateSource:true}:{})}));
   const unique=[...new Map(revisions.map(p=>[JSON.stringify([snowStationsFingerprint(p.stations),p.source,p.alternateSource||false]),p])).values()];
   const groups=new Map();for(const p of history.filter(p=>p.id===r.id&&validVariant(p)&&!sameIssue(p))){const issuedAt=new Date(p.issuedAt).toISOString(),g=groups.get(issuedAt)||[];g.push(p);groups.set(issuedAt,g)}
   const historicalRevisions=[...groups].flatMap(([issuedAt,rows])=>{
    const sorted=rows.sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt));
    const latest={...variant(sorted[0],sorted[0]),issuedAt};
    const earlier=[...new Map(archived.filter(p=>Date.parse(p.issuedAt)===Date.parse(issuedAt)&&snowStationsFingerprint(p.stations)!==snowStationsFingerprint(latest.stations)).map(p=>{const v={...p,issuedAt,...(p.source&&latest.source&&p.source!==latest.source?{alternateSource:true}:{})};return [JSON.stringify([snowStationsFingerprint(v.stations),v.source,v.alternateSource||false]),v]})).values()];
    return earlier.length?[{issuedAt,latest,earlier}]:[];
   }).slice(0,4);
   const coverageTruncated=history.some(p=>p.id===r.id&&p.snowCoverageTruncated&&sameIssue(p))||foreground.ledger.truncated.some(p=>p.id===r.id&&sameIssue(p));
   const historyTruncated=foreground.ledger.truncated.some(p=>p.id===r.id);
   const withShared=selected=>{
    if(!selected?.combinedTotals||!sharedSnowArea(selected))return selected;
    const candidates=history.filter(p=>sharedSnowArea(p)&&p.source===selected.source&&validVariant(p)&&Date.parse(p.issuedAt)===Date.parse(selected.issuedAt)).flatMap(p=>[p,...(p.combinedRevisions||[]).map(v=>({...v,id:p.id,source:p.source}))]);
    const fingerprint=sharedSnowFingerprint(selected),distinct=new Map();
    for(const p of [...candidates,...(selected.combinedRevisions||[]).map(v=>({...v,id:selected.id,source:selected.source}))]){
     const key=sharedSnowFingerprint(p);
     if(!key||key===fingerprint||!Number.isFinite(Date.parse(p.issuedAt))||Date.parse(p.issuedAt)!==Date.parse(selected.issuedAt)||p.observedAt&&Date.parse(p.observedAt)>now)continue;
     if(!distinct.has(key))distinct.set(key,{issuedAt:p.issuedAt,observedAt:p.observedAt||null,source:p.source,combinedTotals:p.combinedTotals});
    }
    const {combinedRevisions:rawCombined,...base}=selected;
    return {...base,...(distinct.size?{combinedRevisions:[...distinct.values()]}:{})};
   };
   const {sameStampRevisions:rawRevisions,...report}=withShared(r);
   return {...report,snowForegroundArchive:foreground.state,...(coverageTruncated?{snowCoverageTruncated:true}:{}),...(historyTruncated?{snowHistoryTruncated:true}:{}),...(newer?{stale:true,olderResponseAt:r.issuedAt,newerReport:withShared(newer)}:{}),...(old?{previousReport:withShared(old)}:{}),...(unique.length?{sameStampRevisions:unique}: {}),...(historicalRevisions.length?{historicalRevisions}:{})};
  })};
 }catch{return {...feed,historyHours:null,snowForegroundArchive:foreground.state,reports:feed.reports.map(r=>({...r,snowForegroundArchive:foreground.state}))}}
}
