import {nvClosureGroup,newNvClosureNotices,nvClosureNoticeReport} from './nevada-closure-receipt.js';
import {resortCacheReceipt} from './source-check.js';
import {rwisReceipt} from './nevada-rwis.js';
import {nevadaMonitorReceipt} from './nevada-monitor-receipt.js';
import {PATROL_ROUTES} from './nevada-patrol.js';
import {retainCheckpointReceipts} from './road-policy.js';
import {latestForecastSweep} from './forecast-history.js';
import {latestResortHour} from './ski-day.js';
import {latestOutboundChpReceipt} from './hourly-road-history.js';
import {CORRIDOR_NAMES,coverageOnly,withChpCoverage,missingRestrictions,priorRestriction,restrictionRank} from './road-snapshot.js';
import {scopedRoadReport,routeStatus,isLocalClosure,roadChangeWords,roadSubject,sameRoadReport,pacificStamp} from './road-scope.js';
import {emailTransportConfigured} from './scheduler.js';
import {ensureMonitorSchema} from './schema-maintenance.js';
import {budgetD1} from './d1-budget.js';
import {flushOutbox,DP_POLICY,subscriberPayload,emailBudget} from './delivery.js';
export {flushOutbox};
import {subscriptionAPI,unsubscribeAPI,queueSubscriberEvents,eventDecision} from './subscriptions.js';
import {RESORTS,resortEmail,resortSubscribed,recordResortData,resortStatus,resortOperationsReceipt,resortRollbackReceipt} from './resorts.js';
export async function proxyMonitor(request,env){let u=new URL(request.url);if(request.method==='POST'&&request.headers.get('Origin')&&request.headers.get('Origin')!==u.origin)return json({error:'Cross-origin write denied'},403);let target=new URL(env.BACKGROUND_MONITOR_URL);if(target.protocol!=='https:'||!env.MONITOR_SERVICE_TOKEN)throw Error('Invalid backend configuration');let headers=new Headers({'Authorization':'Bearer '+env.MONITOR_SERVICE_TOKEN,'Content-Type':'application/json'});let user=request.headers.get('oai-authenticated-user-id');if(user)headers.set('oai-authenticated-user-id',user);let email=request.headers.get('oai-authenticated-user-email');if(email)headers.set('oai-authenticated-user-email',email);let result=await fetch(new URL(u.pathname+u.search,target),{method:request.method,headers,redirect:'manual',...(request.method==='POST'?{body:await request.text()}:{}),signal:AbortSignal.timeout(request.method==='GET'?(u.pathname==='/api/monitor/roads'?3000:10000):90000)});if(result.status>=300&&result.status<400){try{await result.body?.cancel()}catch{}return json({error:'Background monitor redirect rejected'},502)}return new Response(result.body,{status:result.status,headers:{'Content-Type':'application/json','Cache-Control':'private, no-store',...(result.headers.get('Retry-After')?{'Retry-After':result.headers.get('Retry-After')}:{})}})}
const MONITORED_ROADS=Object.keys(CORRIDOR_NAMES);
const roadSlots=MONITORED_ROADS.map(()=>'?').join(',');
const ROAD_LABELS=CORRIDOR_NAMES;
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});
const runSQL=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const firstSQL=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
async function rowsSQL(db,sql,...args){return (await db.prepare(sql).bind(...args).all()).results||[]}
const defaults=()=>({id:'owner',enabled:1,roads:JSON.stringify(['80','50','88','89','267']),email_enabled:1,updated:new Date().toISOString()});
async function settingsFor(db){return await firstSQL(db,'SELECT * FROM monitor_settings WHERE id = ?','owner')||defaults()}
const emailConfigured=env=>emailTransportConfigured(env);
function unverifiedDowngrade(old,road,missing){
 const e=road.evidence;
 if(!old||!e||(restrictionRank[road.status]??0)>=(restrictionRank[old.status]??0))return false;
 // A weaker surviving source cannot release a restriction from a lost source.
 // Incident coverage is independent of verified chain and closure changes.
 return missing.length>0||e.incomplete||e.bulletinAt===null||e.pointsVerified===false||old.status==='advisory'&&e.chpCovered===false&&!coverageOnly(old,road);
}
async function hashReport(report){let bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(report.replace(/\s+/g,' ').trim()));return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')}
function deliveryPayload(env,e){if(e.road?.startsWith('resort:'))return resortEmail(env,e);if(e.kind==='nv-closure-notice')return subscriberPayload(env,e,{email:env.ALERT_TO_EMAIL,preferences:{}});return {from:env.ALERT_FROM_EMAIL,to:[env.ALERT_TO_EMAIL],subject:'[Ridgepop] '+ROAD_LABELS[e.road]+' · '+roadSubject(e,ROAD_LABELS[e.road]),text:ROAD_LABELS[e.road]+' road report changed.\n\nObserved: '+pacificStamp(e.time)+'\nPrevious observation: '+pacificStamp(e.previous_time)+'\nStatus: '+roadChangeWords(e.old_status,e.new_status,ROAD_LABELS[e.road],e.old_report,e.report)+'\n\nNEW REPORT\n'+e.report+'\n\nPREVIOUS REPORT\n'+e.old_report+'\n\nOfficial source: '+e.source+'\nDashboard: https://ridgepop.com/#history\n\nObservation times are not exact closure or reopening times. Reports may describe scheduled or local segment restrictions. Read the official report before travel.\n\nManage or stop alerts in My alerts on the dashboard.'}}
// Compare only the immediately preceding sample of the same supplemental
// approach. Missing restrictions or incidents cannot prove a release.
function compareApproach88(current,previous){
 if(!current)return null;
 const result={...current,comparison:'unverified',previousCheckedAt:null};
 if(current.restrictionsVerified!==true||current.incidentsVerified!==true||!previous||!previous.finished||!['ok','partial'].includes(previous.status))return result;
 let prior;try{prior=JSON.parse(previous.detail)?.coverage?.approach88}catch{return result}
 if(prior?.restrictionsVerified!==true||prior.incidentsVerified!==true)return result;
 const elapsed=Date.parse(current.checkedAt)-Date.parse(prior.checkedAt);
 if(!Number.isFinite(elapsed)||elapsed<=0||elapsed>600000)return result;
 // Identity includes the recorded segment and direction, not only the
 // provider ID. Source timestamps may repeat on genuinely distinct reads.
 const segments=a=>{
  if(!Array.isArray(a.segments)||!a.segments.length)return null;
  const out=new Map(),read=Date.parse(a.checkedAt);
  for(const row of a.segments){
   if(!Array.isArray(row))return null;
   const [id,at,place]=row,t=Date.parse(at);
   if(typeof id!=='string'||!id||out.has(id)||typeof place!=='string'||!place.trim()||!Number.isFinite(t)||t>read||read-t>3600000)return null;
   out.set(id,{at:t,place});
  }
  return out;
 };
 const old=segments(prior),next=segments(current);
 if(!old||!next||old.size!==next.size||[...old].some(([id,v])=>!next.has(id)||next.get(id).place!==v.place||next.get(id).at<v.at))return result;
 const incidentClock=a=>{const t=Date.parse(a.incidentsAt),read=Date.parse(a.checkedAt);return Number.isFinite(t)&&t<=read+60000&&read-t<=600000?t:NaN};
 if(!(incidentClock(current)>=incidentClock(prior)))return result;
 for(const [id,at] of Object.entries(prior.incidentTimes||{}))if(current.incidentTimes?.[id]&&!(Date.parse(current.incidentTimes[id])>=Date.parse(at)))return result;
 const changed=current.status!==prior.status||current.report!==prior.report;
 // Repeated retrieval of a disputed source clock does not resolve it.
 const sameClock=[...next].every(([id,v])=>v.at===old.get(id).at)&&JSON.stringify(Object.entries(current.incidentTimes||{}).sort())===JSON.stringify(Object.entries(prior.incidentTimes||{}).sort());
 if(prior.comparison==='conflict'){
  if(sameClock)return {...result,comparison:'conflict',previousCheckedAt:prior.previousCheckedAt,previousReport:prior.previousReport};
  return result;
 }
 // A changed report at identical source timestamps is disputed, not a
 // confirmed change. At least one relevant source must have advanced.
 if(changed&&sameClock)return {...result,comparison:'conflict',previousCheckedAt:prior.checkedAt,previousReport:prior.report};
 return {...result,comparison:changed?'changed':'unchanged',previousCheckedAt:prior.checkedAt,...(changed?{previousReport:prior.report}:{})};
}
export async function runMonitor(env,fetchRoads,fetchResorts=null,refreshOlder=null){
 if(env.BACKGROUND_MONITOR_URL)return (await proxyMonitor(new Request('https://site.internal/api/monitor/run',{method:'POST'}),env)).json();
 if(!env.DB)throw Error('Archive database is not connected');
 const schemaKey=env.DB;env={...env,DB:budgetD1(env.DB,40)};
 await ensureMonitorSchema(env.DB,schemaKey);
 const db=env.DB,now=Date.now(),id=crypto.randomUUID();
 await runSQL(db,"INSERT INTO monitor_locks(name,token,expires) VALUES('poll',?,?) ON CONFLICT(name) DO UPDATE SET token=excluded.token,expires=excluded.expires WHERE monitor_locks.expires < ?",id,now+180000,now);
 const lock=await firstSQL(db,"SELECT token FROM monitor_locks WHERE name='poll'");
 if(lock?.token!==id)return {state:'already_running'};
 try{
  const initial=await db.batch([db.prepare('SELECT * FROM monitor_settings WHERE id=?').bind('owner'),db.prepare('SELECT started,finished,status,detail FROM monitor_runs ORDER BY started DESC LIMIT 1').bind()]);
  const cfg=initial[0].results?.[0]||defaults(),previous=initial[1].results?.[0];
  if(!cfg.enabled)return {state:'paused'};
  if(previous&&now-Date.parse(previous.started)<30000)return {state:'recently_checked'};
  await runSQL(db,'INSERT INTO monitor_runs(id,started,status) VALUES(?,?,?)',id,new Date(now).toISOString(),'running');
  const [roadResult,resortResult]=await Promise.allSettled([fetchRoads(),fetchResorts?fetchResorts(db):Promise.resolve(null)]);
  if(roadResult.status!=='fulfilled')throw roadResult.reason;
  // During outages only the public status changes. Recover the last verified
  // status from the matching event, even after several incomplete polls.
  const previousRoads=await rowsSQL(db,`SELECT s.*,(SELECT payload FROM evidence_cache WHERE cache_key='road:bulletin-source-times') AS bulletin_sources,CASE WHEN s.status='unavailable' THEN
   (SELECT new_status FROM road_events WHERE road=s.road AND time=s.changed AND kind<>'nv-closure-notice' ORDER BY rowid DESC LIMIT 1)
   END AS verified_status FROM road_state s WHERE s.road IN (${roadSlots})`,...MONITORED_ROADS);
  let bulletinSources={};try{bulletinSources=JSON.parse(previousRoads[0]?.bulletin_sources||(previousRoads.length?'':(await firstSQL(db,"SELECT payload FROM evidence_cache WHERE cache_key='road:bulletin-source-times'"))?.payload)||'{}')}catch{}
  const result=roadResult.value,oldRoads=new Map(previousRoads.map(r=>[r.road,{...r,status:r.verified_status||r.status,checkpointReceipts:bulletinSources[r.road]?.checkpointReceipts}])),writes=[];
  // The official event-list receipt is independent of restriction availability.
  // A failed list replaces its current receipt, not the last restriction.
  const cachedClosures=bulletinSources.__nevadaClosures,priorClosures=previous?.finished&&['ok','partial'].includes(previous.status)&&Date.parse(cachedClosures?.retrievedAt)>=Date.parse(previous.started)&&Date.parse(cachedClosures?.retrievedAt)<=Date.parse(previous.finished)?cachedClosures:null;
  if(Object.hasOwn(result,'nevadaClosures'))bulletinSources.__nevadaClosures=result.nevadaClosures;
  const fullChangeReports=new Map(),noticeWrites=[],closureComparisons=[];
  let changes=0,closureNotices=0;const failed=[],comparedRoads=new Set();
  const expected=Array.isArray(result.expectedRoads)?MONITORED_ROADS.filter(id=>result.expectedRoads.includes(id)):[];
  const returned=new Set(result.roads.map(r=>r.id));
  // A valid HTTP response is not proof that the full requested scope was
  // returned. Mark missing groups unavailable without inventing changes,
  // replacing the last good report, or advancing its observation clock.
  for(const id of expected.filter(id=>!returned.has(id))){
   failed.push(id);
   result.incomplete=[...new Set([...(result.incomplete||[]),id])];
   result.coverage??={};result.coverage.byRoad??={};
   result.coverage.byRoad[id]={sourceMissing:true};
   if(oldRoads.has(id))writes.push(db.prepare("UPDATE road_state SET status='unavailable' WHERE road=?").bind(id));
  }
  const approach88Missing=result.approach88Expected===true&&!result.coverage?.approach88;
  if(approach88Missing){result.coverage??={};result.coverage.approach88Missing=true;}
  const approach88=compareApproach88(result.coverage?.approach88,previous);
  if(approach88)result.coverage.approach88=approach88;
  // Replace a failed/missing expected receipt, never reuse prior current directions.
  if(result.approach88Expected===true||approach88)bulletinSources.__approach88=approach88?{checkedAt:approach88.checkedAt,status:approach88.status,restrictionsVerified:approach88.restrictionsVerified,incidentsVerified:approach88.incidentsVerified,comparison:approach88.comparison,previousCheckedAt:approach88.previousCheckedAt,report:approach88.report,segments:approach88.segments,incidentsAt:approach88.incidentsAt,nvTripCheck:approach88.nvTripCheck}:null;
  for(let road of result.roads){
   if(!Object.hasOwn(CORRIDOR_NAMES,road.id))continue;
   const old=oldRoads.get(road.id);
   // SR-88 changes require the independent, immediately preceding
   // compared approach receipt. A first sample or post-gap recovery
   // establishes a quiet baseline, never an alert. A disputed issue does
   // not replace the last verified observation.
   const isApproach=road.id==='nv:SR-88';
   const approachReady=!isApproach||!!(approach88&&approach88.restrictionsVerified===true&&approach88.incidentsVerified===true&&approach88.comparison!=='conflict'&&road.fetchedAt===approach88.checkedAt&&road.report===approach88.report&&road.status===approach88.status);
   if(!approachReady){
    failed.push(road.id);
    if(old)writes.push(db.prepare("UPDATE road_state SET status='unavailable' WHERE road=?").bind(road.id));
    continue;
   }
   const approachBaseline=isApproach&&(!old||!['changed','unchanged'].includes(approach88.comparison)||old.observed!==approach88.previousCheckedAt||
     (approach88.comparison==='changed'?old.report!==approach88.previousReport:old.report!==road.report));
   road=withChpCoverage(old,road);
   const missing=missingRestrictions(old,road);
   if(!road.fetchedAt||road.status==='unavailable'||unverifiedDowngrade(old,road,missing)){
    failed.push(road.id);
    // Suppress stale current status immediately. No outage or recovery alert.
    // Preserve the last verified report, observation time and event baseline.
    if(road.evidence&&oldRoads.has(road.id))writes.push(db.prepare("UPDATE road_state SET status='unavailable' WHERE road=?").bind(road.id));
    continue
   }
   if(missing.length){
    // A different verified restriction remains active. Keep it visible and
    // carry the unresolved directions through future polls and restarts.
    road={...road,report:[road.report,...missing.map(s=>priorRestriction+s)].join('\n')};
    if(!result.incomplete?.includes(road.id))result.incomplete=[...(result.incomplete||[]),road.id];
   }
   if(road.evidence&&Object.hasOwn(road.evidence,'bulletinPublishedAt'))bulletinSources[road.id]={observed:road.fetchedAt,...(road.evidence.tripCheck?{tripCheck:road.evidence.tripCheck}:{}),publishedAt:road.evidence.bulletinPublishedAt,source:road.evidence.bulletinSource||null,primarySource:road.evidence.bulletinPrimarySource||null,sourceFormat:road.evidence.bulletinSourceFormat||null,...(Array.isArray(road.evidence.checkpointReceipts)?{checkpointReceipts:retainCheckpointReceipts(old?.checkpointReceipts,road.evidence.checkpointReceipts)}:{})};
   if(road.evidence?.nvTripCheck)bulletinSources[road.id]={observed:road.fetchedAt,nvTripCheck:road.evidence.nvTripCheck};
   const previous=previousRoads.find(r=>r.road===road.id);
   if(!approachBaseline&&previous&&previous.status!=='unavailable'&&!missing.length&&Number.isFinite(Date.parse(previous.observed))&&Date.parse(road.fetchedAt)>=Date.parse(previous.observed)&&Date.parse(road.fetchedAt)-Date.parse(previous.observed)<=600000)comparedRoads.add(road.id);
   const hash=await hashReport(road.report);
   const previousScoped=old?.report?.startsWith('[')?scopedRoadReport(road.id,old.report):null;
   if(!approachBaseline&&(coverageOnly(old,road)||previousScoped&&await hashReport(previousScoped.report)===hash)){writes.push(db.prepare('UPDATE road_state SET hash=?,status=?,report=?,observed=?,source=? WHERE road=?').bind(hash,road.status,road.report,road.fetchedAt,road.source,road.id));continue}
   if(!approachBaseline&&old?.hash===hash){writes.push(db.prepare('UPDATE road_state SET observed=?,source=?,status=? WHERE road=?').bind(road.fetchedAt,road.source,road.status,road.id));continue}
   // A start time that is only added, dropped or rephrased is archived, but nobody is alerted again.
   let reworded=!!old&&old.status===road.status&&sameRoadReport(previousScoped?.report||old.report,road.report,old.observed);
   // Two silent steps can add up to a new start time, so the report people were last told about has to match too.
   if(reworded){const told=await firstSQL(db,"SELECT report FROM road_events WHERE road=? AND kind NOT IN ('rewording','nv-closure-notice') ORDER BY time DESC,rowid DESC LIMIT 1",road.id);reworded=!!told&&sameRoadReport(told.report,road.report,old.observed)}
   const event={id:crypto.randomUUID(),road:road.id,time:road.fetchedAt,previous_time:old?.observed||null,old_status:previousScoped?.status||old?.status||null,new_status:road.status,old_report:previousScoped?.report||old?.report||null,report:road.report,source:road.source,kind:!old||approachBaseline?'baseline':reworded?'rewording':'change'};
   writes.push(db.prepare('INSERT INTO road_events(id,road,time,previous_time,old_status,new_status,old_report,report,source,kind) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(...Object.values(event)),db.prepare('INSERT INTO road_state(road,hash,status,report,observed,changed,source) VALUES(?,?,?,?,?,?,?) ON CONFLICT(road) DO UPDATE SET hash=excluded.hash,status=excluded.status,report=excluded.report,observed=excluded.observed,changed=excluded.changed,source=excluded.source').bind(road.id,hash,road.status,road.report,road.fetchedAt,road.fetchedAt,road.source));
   if(old&&!reworded&&!approachBaseline){changes++;fullChangeReports.set(road.id,road.report);if(cfg.email_enabled&&JSON.parse(cfg.roads).includes(road.id)){const payload=emailConfigured(env)?JSON.stringify(deliveryPayload(env,event)):'';writes.push(db.prepare('INSERT INTO email_outbox(id,event_id,payload,state,created) VALUES(?,?,?,?,?)').bind(event.id,event.id,payload,'queued',event.time))}}
  }
  // A newly issued, adjacent official local closure may be known even when
  // complete road restrictions are not. Never overwrite an aggregate status.
  for(const key of MONITORED_ROADS.filter(k=>k.startsWith('nv:'))){
   const route=key.slice(3),before=nvClosureGroup(priorClosures,route,Date.now()),after=nvClosureGroup(result.nevadaClosures,route,Date.now());
   for(const notice of newNvClosureNotices(before,after,Date.now())){
    const {id,source,checkedAt,previousCheckedAt,observedAt}=notice;closureComparisons.push({route,id,source,checkedAt,previousCheckedAt,observedAt});
    const normal=fullChangeReports.get(key)||'';
    if(normal.split('\n').some(line=>line.includes('NV 511 #'+notice.id+' ·')&&line.includes(notice.source)))continue;
    const e={id:'nvclosure-'+route+'-'+notice.id,road:key,time:notice.checkedAt,previous_time:notice.previousCheckedAt,old_status:'unavailable',new_status:'closure',old_report:'The previous complete closure list did not contain this event ID. This does not establish that the road was open.',report:nvClosureNoticeReport(notice),source:notice.source,kind:'nv-closure-notice',published:notice.observedAt};
    noticeWrites.push(writes.length);writes.push(db.prepare('INSERT OR IGNORE INTO road_events(id,road,time,previous_time,old_status,new_status,old_report,report,source,kind,published) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(...Object.values(e)));
    if(cfg.email_enabled&&JSON.parse(cfg.roads).includes(key)){const payload=emailConfigured(env)?JSON.stringify(deliveryPayload(env,e)):'';writes.push(db.prepare('INSERT OR IGNORE INTO email_outbox(id,event_id,payload,state,created) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM road_events WHERE id=? AND time=?)').bind(e.id,e.id,payload,'queued',e.time,e.id,e.time))}
   }
  }
  if(Object.hasOwn(result,'nevadaClosures'))bulletinSources.__nvClosureComparisons=closureComparisons;
  // All road observations commit together in one D1 subrequest. Events and
  // their snapshots/outbox rows remain atomic; batching never skips a change.
  // Store one bounded public source-time receipt atomically with the road
  // rows. Do not include publication time in the change-event fingerprint.
  if(Object.keys(bulletinSources).length)writes.push(db.prepare("INSERT INTO evidence_cache(cache_key,payload,observed) VALUES('road:bulletin-source-times',?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed").bind(JSON.stringify(bulletinSources),new Date().toISOString()));
  if(writes.length){const results=await db.batch(writes);closureNotices=noticeWrites.filter(i=>results[i]?.meta?.changes>0).length;}
  const resortSummary=resortResult.status==='fulfilled'&&resortResult.value?await recordResortData(env,resortResult.value,cfg,refreshOlder):{changes:0,failed:resortResult.status==='rejected'?['resort-sources']:[]};
  changes+=resortSummary.changes;
  const resortUnverified=Object.values(resortSummary.sourceChecks||{}).some(c=>['older-response','historical-or-undated','reused-receipt','shared-receipt','same-issue-dispute'].includes(c.state));
  const partial=failed.length||result.incomplete?.length||resortSummary.failed.length||resortUnverified||approach88Missing||!!(approach88&&(!approach88.restrictionsVerified||!approach88.incidentsVerified));
  await queueSubscriberEvents(env,cfg);
  const mail=await flushOutbox(env);
  const comparisonComplete=!partial&&(!approach88||['unchanged','changed'].includes(approach88.comparison))&&MONITORED_ROADS.every(id=>comparedRoads.has(id))&&resortSummary.comparisonComplete===true;
  const detail=JSON.stringify({changes,closureNotices,comparisonComplete,unavailableRoads:failed,coverage:result.coverage,incomplete:result.incomplete,resorts:resortSummary,trigger:env.MONITOR_TRIGGER||'manual',email:{state:mail.state,accepted:mail.accepted,budget:mail.budget||null},storage:{requests:db.__d1Budget.used+2,requestLimit:db.__d1Budget.limit,measured:db.__d1Budget.measured,rowsRead:db.__d1Budget.measured?db.__d1Budget.rowsRead:null,rowsWritten:db.__d1Budget.measured?db.__d1Budget.rowsWritten:null,measurementScope:'Source, fanout and delivery work; row totals exclude final receipt and lease cleanup'}});
  await runSQL(db,'UPDATE monitor_runs SET finished=?,status=?,detail=? WHERE id=?',new Date().toISOString(),partial?'partial':'ok',detail,id);
  return {state:partial?'partial':'ok',changes,closureNotices,unavailableRoads:failed,...(result.incomplete?{incomplete:result.incomplete}:{}),resorts:resortSummary,email:mail};
 }catch(e){
  await runSQL(db,'UPDATE monitor_runs SET finished=?,status=?,detail=? WHERE id=?',new Date().toISOString(),'failed','Source check or database operation failed',id);throw e;
 }finally{await runSQL(db,"DELETE FROM monitor_locks WHERE name='poll' AND token=?",id)}
}
export async function roadSnapshots(env){
 if(env.BACKGROUND_MONITOR_URL)return (await proxyMonitor(new Request('https://site.internal/api/monitor/roads'),env)).json();
 if(!env.DB)return {available:false,error:'Archive database not connected'};
 // One indexed singleton alongside the bounded road-state keys, not a
 // monitor_runs scan. Match metadata to the exact archived observation.
 const rows=await rowsSQL(env.DB,"SELECT road_state.*, (SELECT payload FROM evidence_cache WHERE cache_key='road:bulletin-source-times') AS bulletin_sources, (SELECT kind FROM road_events WHERE road=road_state.road AND time=road_state.changed AND kind<>'nv-closure-notice' ORDER BY rowid DESC LIMIT 1) AS lastChangeKind FROM (SELECT 1) seed LEFT JOIN road_state ON road_state.road IN ("+roadSlots+") ORDER BY road_state.road",...MONITORED_ROADS);
 let metadata={};try{metadata=JSON.parse(rows[0]?.bulletin_sources||'{}')}catch{}
 const bulletinSources={},roads=rows.filter(r=>r.road).map(({bulletin_sources,lastChangeKind,...r})=>{
  const source=metadata?.[r.road],at=Date.parse(source?.publishedAt);
  if(source?.observed===r.observed&&r.status!=='unavailable'&&Object.hasOwn(source,'publishedAt')){
   bulletinSources[r.road]={...(source.tripCheck?{tripCheck:source.tripCheck}:{}),publishedAt:Number.isFinite(at)&&at<=Date.parse(r.observed)+120000?new Date(at).toISOString():null,checkedAt:source.observed,source:source.source||null,primarySource:source.primarySource||null,sourceFormat:source.sourceFormat||null};
  }
  const nvTripCheck=source?.observed===r.observed&&r.status==='report'?source.nvTripCheck:null;
  return {...r,...(r.road==='nv:SR-88'?{lastChangeKind}:{}),...(nvTripCheck?{nvTripCheck}:{}),...(Array.isArray(source?.checkpointReceipts)?{checkpointReceipts:source.checkpointReceipts}:{})};
 });
 return {available:true,roads,bulletinSources,...(Object.hasOwn(metadata,'__nevadaClosures')?{nevadaClosures:metadata.__nevadaClosures,nevadaClosureComparisons:metadata.__nvClosureComparisons||[]}:{}),...(Object.hasOwn(metadata,'__approach88')?{approach88:metadata.__approach88}:{}),retrievedAt:new Date().toISOString()};
}
export async function archiveStatus(env,privateAudit=false){
 if(env.BACKGROUND_MONITOR_URL)return (await proxyMonitor(new Request('https://site.internal/api/monitor/status'),env)).json();
 if(!env.DB)return {available:false,error:'Archive database not connected'};
 const cfg=await settingsFor(env.DB),recent=await rowsSQL(env.DB,'SELECT * FROM monitor_runs ORDER BY started DESC LIMIT 20'),last=recent[0]||null,states=(await roadSnapshots(env)).roads;
 const completed=recent.find(r=>r.finished&&['ok','partial','failed'].includes(r.status))||null;
 let receipt=null;try{receipt=JSON.parse(completed?.detail||'{}').email?.budget}catch{}
 let ownerSubscription=null,deliveryCounts=null;if(privateAudit){try{const [owner,budget,counts]=await Promise.all([firstSQL(env.DB,'SELECT email,enabled,preferences,version,last_delivered FROM subscribers WHERE id=?','owner'),emailBudget(env.DB),rowsSQL(env.DB,'SELECT state,COUNT(*) AS count FROM email_outbox WHERE first_attempt>=? GROUP BY state',new Date(Date.now()-31*86400000).toISOString())]);ownerSubscription=owner?{...owner,preferences:JSON.parse(owner.preferences),enabled:!!owner.enabled}:null;receipt=budget;deliveryCounts=counts}catch{}}
 const usage={};for(const name of ['usedLast24Hours','usedLast31Days','routineUsedLast24Hours'])usage[name]=Number.isFinite(receipt?.[name])&&receipt[name]>=0?receipt[name]:null;
 const scheduled=recent.find(r=>{try{return !!r.finished&&['ok','partial','failed'].includes(r.status)&&JSON.parse(r.detail||'{}').trigger==='scheduled'}catch{return false}})||null;
 return {available:true,lastRun:last,lastCompletedRun:completed,lastScheduledRun:scheduled,engine:env.MONITOR_ENGINE||'site',stale:!last||Date.now()-Date.parse(last.started)>10*60000,roads:states.filter(s=>MONITORED_ROADS.includes(s.road)),settings:{resorts:JSON.parse(cfg.resorts||'["heavenly","kirkwood"]'),resortKinds:JSON.parse(cfg.resort_kinds||'["lifts","access","parking"]'),enabled:!!cfg.enabled,roads:JSON.parse(cfg.roads),emailEnabled:!!cfg.email_enabled},email:{policy:{...DP_POLICY,...usage,usageAvailable:Object.values(usage).every(n=>n!==null),observedAt:receipt?(privateAudit?new Date().toISOString():completed?.finished):null,scope:'Sending limits are shared across Ridgepop subscribers. Usage is the last recorded delivery observation, not a fresh outbox scan.'},configured:emailConfigured(env),recipient:env.ALERT_TO_EMAIL||null,counts:deliveryCounts||[],countsAvailable:!!deliveryCounts,...(privateAudit?{ownerSubscription}: {})},pollingNote:'Scheduled checks observe changes; transitions between checks can be missed. Gaps over 10 minutes are flagged.'};
}
// Only adjacent completed checks can bracket an estimate. A failed check or a
// long silent interval never inherits the last closure status as known coverage.
export function overnightReport(history,road){
 const start=Date.parse(history.since),end=Date.parse(history.until),total=end-start,maxGap=600000;
 const incomplete=history.eventsTruncated===true||history.baselineTruncated===true||(history.truncated===true&&!Object.hasOwn(history,'eventsTruncated')&&!Object.hasOwn(history,'baselineTruncated'))||(history.road&&history.road!==road);
 if(!Number.isFinite(total)||total<=0)throw Error('Invalid coverage window');
 if(incomplete)return {road,closureMs:null,coveredMs:0,unknownMs:total,incompleteHistory:true};
 const validStatus=status=>typeof status==='string'&&status!==''&&status!=='unavailable';
 const baseline=(history.baseline||[]).filter(e=>e.road===road&&e.kind!=='nv-closure-notice'&&Date.parse(e.time)<start).sort((a,b)=>Date.parse(b.time)-Date.parse(a.time))[0];
 const changes=(history.events||[]).filter(e=>e.road===road&&e.kind!=='nv-closure-notice'&&Date.parse(e.time)>=start&&Date.parse(e.time)<=end).sort((a,b)=>Date.parse(a.time)-Date.parse(b.time));
 const effective=e=>{if(e?.new_status!=='closure'||typeof e.report!=='string')return e?.new_status;
  // Older US-50 observations contain a detached Sacramento construction predicate.
  // Re-evaluate only that known malformed notice; preserve the stored reports.
  if(road==='50'&&/(?:^|\n)is closed from \d{4} hrs each night/i.test(e.report)){const scoped=scopedRoadReport(road,e.report);return scoped.status==='closure'||scoped.status==='chains'||scoped.status==='clear'?scoped.status:'unavailable'}
  // Connector and lane closures were archived as highway closures before December 24, 2026. Stored rows are untouched.
  if(e.report.includes('Caltrans QuickMap · ')||road.startsWith('nv:'))return e.new_status;
  if(!e.report.startsWith('[')&&e.report.split('\n').some(isLocalClosure))return routeStatus(e.report);
  return /(?:for the winter|seasonal closure|closed for (?:the )?season)/i.test(e.report)?(e.report.startsWith('[')?scopedRoadReport(road,e.report).status:routeStatus(e.report)):e.new_status;
 };
 const segments=[];let cursor=start,status=effective(baseline);
 for(const event of changes){const at=Date.parse(event.time);if(at>cursor)segments.push({start:cursor,end:at,status});cursor=at;status=effective(event)}if(cursor<end)segments.push({start:cursor,end,status});
 const receipts=[...(history.runs||[]),...(!history.runsTruncated&&history.runBefore?[history.runBefore]:[]),...(history.runAfter?[history.runAfter]:[])].map(run=>{
  const begun=Date.parse(run.started),at=Date.parse(run.finished);let detail;try{detail=typeof run.detail==='string'?JSON.parse(run.detail):run.detail}catch{}
  const unavailable=detail?.unavailableRoads,incomplete=detail?.incomplete;
  // A malformed receipt cannot establish that a named road was checked.
  const valid=!!detail&&typeof detail==='object'&&!Array.isArray(detail)&&(unavailable==null||Array.isArray(unavailable))&&(incomplete==null||Array.isArray(incomplete));
  const good=valid&&((run.status==='ok'&&(!Array.isArray(unavailable)||!unavailable.includes(road)))||(run.status==='partial'&&Array.isArray(unavailable)&&!unavailable.includes(road)));
  return {begun,at,good:good&&!incomplete?.includes(road)&&Number.isFinite(begun)&&Number.isFinite(at)&&at>=begun&&at-begun<=maxGap};
 }).sort((a,b)=>a.begun-b.begun);
 if(receipts.some(r=>!Number.isFinite(r.begun)))return {road,closureMs:0,coveredMs:0,unknownMs:total,incompleteHistory:false};
 // Overlapping runs do not prove a clean observation boundary.
 for(let i=0;i+1<receipts.length;i++)if(receipts[i+1].begun<receipts[i].at)receipts[i].good=false;
 const intervals=[];
 for(let i=1;i<receipts.length;i++){const a=receipts[i-1],b=receipts[i];if(!a.good||!b.good||b.at<=a.at||b.at-a.at>maxGap||b.begun<a.at)continue;const from=Math.max(start,a.at),to=Math.min(end,b.at);if(to>from)intervals.push({start:from,end:to})}
 let coveredMs=0,closureMs=0,j=0;
 for(const interval of intervals){while(j<segments.length&&segments[j].end<=interval.start)j++;for(let k=j;k<segments.length&&segments[k].start<interval.end;k++){const segment=segments[k],duration=Math.min(interval.end,segment.end)-Math.max(interval.start,segment.start);if(duration>0&&validStatus(segment.status)){coveredMs+=duration;if(segment.status==='closure')closureMs+=duration}}}
 return {road,closureMs,coveredMs,unknownMs:Math.max(0,total-coveredMs),incompleteHistory:false};
}
// A single monitor receipt contains large per-source checkpoint, forecast and
// delivery diagnostics. Public history needs only run clocks/status and these
// coverage fields. Project inside SQL, before the DB transport, not after a
// potentially tens-of-megabytes result. Full original records stay in storage.
const HISTORY_RUN_FIELDS=`started,finished,status,
 CASE WHEN json_valid(detail) THEN
  CASE WHEN json_type(detail)='object' THEN json_object(
   'unavailableRoads',json_extract(detail,'$.unavailableRoads'),
   'incomplete',json_extract(detail,'$.incomplete'),
   'trigger',json_extract(detail,'$.trigger')
  ) ELSE NULL END
 ELSE NULL END AS detail`;
// SR-88's independent approach receipts supplement its subscriber event stream.
// They retain the exact observation/check clocks and comparison outcome. Project only that public evidence before D1 transport.
async function approach88History(db,since,until){
 const start=Date.parse(since),end=Date.parse(until);
 const rows=await rowsSQL(db,`WITH receipt_window AS (
  SELECT started,finished,status AS runStatus,
   CASE WHEN json_valid(detail) THEN CASE WHEN json_type(detail,'$.coverage.approach88')='object'
    THEN json_extract(detail,'$.coverage.approach88') END END AS a
  FROM monitor_runs WHERE started BETWEEN ? AND ? ORDER BY started DESC LIMIT 2001
 )
 SELECT started,finished,runStatus,json_extract(a,'$.checkedAt') AS checkedAt,
  json_extract(a,'$.status') AS status,json_extract(a,'$.comparison') AS comparison,
  json_extract(a,'$.previousCheckedAt') AS previousCheckedAt,
  json_type(a,'$.restrictionsVerified')='true' AS restrictionsVerified,
  json_type(a,'$.incidentsVerified')='true' AS incidentsVerified,
  CASE WHEN json_extract(a,'$.comparison')='changed' AND json_type(a,'$.report')='text'
   THEN substr(json_extract(a,'$.report'),1,600) END AS report,
  CASE WHEN json_extract(a,'$.comparison')='changed' AND json_type(a,'$.report')='text'
   THEN length(json_extract(a,'$.report'))>600 END AS reportTruncated
 FROM receipt_window ORDER BY started DESC`,new Date(start-180000).toISOString(),new Date(end).toISOString());
 const truncated=rows.length>2000,receipts=[],changes=[];let missing=0,unverified=0,restrictionsVerified=0,incidentsVerified=0,verified=0;
 for(const row of rows.slice(0,2000)){
  const checked=Date.parse(row.checkedAt),began=Date.parse(row.started),finished=Date.parse(row.finished);
  if(!(began>=start&&began<=end||checked>=start&&checked<=end))continue;
  if(!['ok','partial'].includes(row.runStatus)||typeof row.checkedAt!=='string'||!Number.isFinite(checked)||checked<start||checked>end||checked<began||!Number.isFinite(finished)||checked>finished){missing++;continue}
  const restrictions=row.restrictionsVerified===1,incidents=row.incidentsVerified===1,both=restrictions&&incidents;
  if(restrictions)restrictionsVerified++;
  if(incidents)incidentsVerified++;
  if(both)verified++;else unverified++;
  const status=both&&typeof row.status==='string'&&['report','closure','chains','advisory'].includes(row.status)?row.status:null;
  const previous=Date.parse(row.previousCheckedAt);
  const comparison=both&&['changed','unchanged','conflict'].includes(row.comparison)&&Number.isFinite(previous)&&previous<checked&&checked-previous<=600000?row.comparison:'unverified';
  const receipt={checkedAt:row.checkedAt,status,restrictionsVerified:restrictions,incidentsVerified:incidents,comparison};
  receipts.push(receipt);
  if(comparison==='changed'&&status&&typeof row.report==='string'&&row.report.trim())changes.push({...receipt,previousCheckedAt:row.previousCheckedAt,report:row.report,reportTruncated:row.reportTruncated===1});
 }
 return {road:'nv:SR-88',since,until,events:[],baseline:[],latest:[],runs:[],truncated,
  approach88:{scope:'Nevada SR-88 independent monitor approach receipts; separate from road events, not continuous passage verification',
   receipts:receipts.length,missing,unverified,restrictionsVerified,incidentsVerified,verified,latest:receipts[0]||null,
   changes:changes.slice(0,20).reverse(),changesOmitted:Math.max(0,changes.length-20)}};
}
export async function archiveHistory(env,url){
 const since=url.searchParams.get('since')||new Date(Date.now()-7*86400000).toISOString(),until=url.searchParams.get('until')||new Date().toISOString();
 if(!Number.isFinite(Date.parse(since))||!Number.isFinite(Date.parse(until))||Date.parse(until)<=Date.parse(since))throw Error('Invalid time range');
 const road=url.searchParams.get('road');
 if(road==='nv:SR-88'){
  const approach=await approach88History(env.DB,since,until),db=env.DB;
  // Preserve the original compact receipt stream and no-duration contract;
  // fetch only this exact route's event pages, not general monitor runs.
  const [events,baseline,latest]=await db.batch([
   db.prepare('SELECT * FROM road_events WHERE road=? AND time BETWEEN ? AND ? ORDER BY time DESC LIMIT 1001').bind(road,since,until),
   db.prepare("SELECT * FROM road_events WHERE road=? AND kind<>'nv-closure-notice' AND time=(SELECT time FROM road_events WHERE road=? AND kind<>'nv-closure-notice' AND time<? ORDER BY time DESC LIMIT 1) ORDER BY rowid LIMIT 101").bind(road,road,since),
   db.prepare('SELECT * FROM road_events WHERE road=? ORDER BY time DESC LIMIT 3').bind(road)]);
  const e=events.results||[],b=baseline.results||[];
  return {...approach,events:e.slice(0,1000),baseline:b.slice(0,100),latest:latest.results||[],eventsTruncated:e.length>1000,baselineTruncated:b.length>100,truncated:approach.truncated||e.length>1000||b.length>100};
 }
 const args=[since,until];let clause='time >= ? AND time <= ?';
 if(road&&(MONITORED_ROADS.includes(road)||Object.keys(RESORTS).map(id=>'resort:'+id).includes(road))){clause+=' AND road=?';args.push(road)}
 const events=await rowsSQL(env.DB,'SELECT * FROM road_events WHERE '+clause+' ORDER BY time DESC LIMIT 1001',...args);
 const runs=await rowsSQL(env.DB,`SELECT ${HISTORY_RUN_FIELDS} FROM monitor_runs WHERE started >= ? AND started <= ? ORDER BY started DESC LIMIT 2001`,since,until);
 const edges=await env.DB.batch([env.DB.prepare(`SELECT ${HISTORY_RUN_FIELDS} FROM monitor_runs WHERE started < ? ORDER BY started DESC LIMIT 1`).bind(since),env.DB.prepare(`SELECT ${HISTORY_RUN_FIELDS} FROM monitor_runs WHERE started > ? ORDER BY started ASC LIMIT 1`).bind(until)]);
 // Preserve normal timestamp ties, but a large first-import batch must not make
 // a public history response grow with the entire retained archive.
 const pages=await Promise.all((args.length>2?[road]:[...MONITORED_ROADS,...Object.keys(RESORTS).map(id=>'resort:'+id)]).map(id=>rowsSQL(env.DB,"SELECT * FROM road_events WHERE road=? AND kind<>'nv-closure-notice' AND time=(SELECT time FROM road_events WHERE road=? AND kind<>'nv-closure-notice' AND time<? ORDER BY time DESC LIMIT 1) ORDER BY rowid LIMIT 101",id,id,since)));
 const eventsTruncated=events.length>1000,runsTruncated=runs.length>2000,baselineTruncated=pages.some(page=>page.length>100);
 const latest=await rowsSQL(env.DB,"SELECT * FROM road_events WHERE kind <> 'operations-baseline' ORDER BY time DESC LIMIT 3");
 const history={events:events.slice(0,1000),latest,baseline:pages.flatMap(page=>page.slice(0,100)),runDetailProjection:'coverage-v1',runs:runs.slice(0,2000),runBefore:edges[0].results?.[0]||null,runAfter:edges[1].results?.[0]||null,eventsTruncated,runsTruncated,baselineTruncated,truncated:eventsTruncated||runsTruncated||baselineTruncated,since,until,road:road||null};
 history.coverage={maxGapMinutes:10,method:'Adjacent successful road checks only; failed checks, long gaps and unbracketed edges are unknown',roads:MONITORED_ROADS.map(id=>overnightReport(history,id))};
 return history;
}
export async function monitorAPI(request,env,fetchRoads,fetchResorts=null,refreshOlder=null){if(env.BACKGROUND_MONITOR_URL)return proxyMonitor(request,env);let url=new URL(request.url),path=url.pathname;if(!env.DB)return json({error:'Archive database not connected'},503);if(path==='/api/monitor/subscription')return subscriptionAPI(request,env,await settingsFor(env.DB));if(path==='/api/monitor/unsubscribe')return unsubscribeAPI(request,env,await settingsFor(env.DB));if(request.method==='GET'&&path==='/api/monitor/roads')return json(await roadSnapshots(env));if(request.method==='GET'&&path==='/api/monitor/resorts')return json(await resortStatus(env));if(request.method==='GET'&&path==='/api/monitor/status')return json(await archiveStatus(env));if(request.method==='GET'&&path==='/api/monitor/latest')return json(await recentMonitorChanges(env.DB));if(request.method==='GET'&&path==='/api/monitor/history')return json(await archiveHistory(env,url));if(request.method!=='POST')return json({error:'Method not allowed'},405);let origin=request.headers.get('Origin');if(origin&&origin!==url.origin)return json({error:'Cross-origin write denied'},403);if(path==='/api/monitor/run')return json(await runMonitor(env,fetchRoads,fetchResorts,refreshOlder));if(path==='/api/monitor/test-email'){if(!request.headers.get('oai-authenticated-user-id'))return json({error:'Sign in to send a test'},401);if(!emailConfigured(env))return json({error:'Email sender setup required'},503);let body=await request.json();if(!/^[a-f0-9-]{36}$/.test(body.requestId||''))return json({error:'Valid request ID required'},400);let id='test-'+body.requestId;
 const saved=await (await subscriptionAPI(new Request(url.origin+'/api/monitor/subscription',{headers:request.headers}),env,await settingsFor(env.DB))).json();
 if(!saved.signedIn)return json({error:'Sign in to send your settings preview'},401);
 const preferences=saved.preferences,selected=[...preferences.roads,...Object.keys(preferences.resorts).map(id=>'resort:'+id)],recent=selected.length?await rowsSQL(env.DB,'SELECT * FROM road_events WHERE road IN ('+selected.map(()=>'?').join(',')+') ORDER BY time DESC LIMIT 100',...selected):[],seen=new Set(),samples=[];
 for(const event of recent){const key=event.road+':'+event.kind;if(seen.has(key)||!eventDecision({...preferences,quietResorts:false},event).selected)continue;seen.add(key);samples.push(subscriberPayload(env,event,{email:saved.email,preferences}).text);if(samples.length===8)break}
 const payload={from:env.ALERT_FROM_EMAIL,to:[saved.email],subject:'[Ridgepop] Your alert settings · test preview',text:'Your requested test email. These are recent recorded reports for your saved selections, not new alerts. This preview does not change your subscription, cadence or quiet hours.\n\nFrequency: '+preferences.cadenceMinutes+' minutes\nDetail: '+(preferences.verbosity||'full')+'\n\n'+(samples.join('\n\n--------------------\n\n')||'No matching recent changes are recorded for your selections.')+'\n\nManage your choices: https://ridgepop.com/#alerts'};await runSQL(env.DB,'INSERT OR IGNORE INTO email_outbox(id,event_id,payload,state,created) VALUES(?,?,?,?,?)',id,'test',JSON.stringify(payload),'queued',new Date().toISOString());await flushOutbox(env);return json(await firstSQL(env.DB,'SELECT id,state,provider_id,error FROM email_outbox WHERE id=?',id))}if(path==='/api/monitor/settings'){if(!request.headers.get('oai-authenticated-user-id'))return json({error:'Sign in to change alert settings'},401);let body=await request.json();if(body.resorts!==undefined&&(!Array.isArray(body.resorts)||body.resorts.some(r=>!RESORTS[r])))return json({error:'Invalid resort selection'},400);if(body.resortKinds!==undefined&&(!Array.isArray(body.resortKinds)||body.resortKinds.some(k=>!['lifts','access','parking','operations'].includes(k))))return json({error:'Invalid resort alert category'},400);if(typeof body.enabled!=='boolean'||typeof body.emailEnabled!=='boolean'||!Array.isArray(body.roads)||!body.roads.length||body.roads.some(r=>!MONITORED_ROADS.includes(r)))return json({error:'Choose at least one valid road and valid enabled settings'},400);await runSQL(env.DB,'INSERT INTO monitor_settings(id,enabled,roads,email_enabled,updated) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,roads=excluded.roads,email_enabled=excluded.email_enabled,updated=excluded.updated','owner',+body.enabled,JSON.stringify([...new Set(body.roads)]),+body.emailEnabled,new Date().toISOString());if(body.resorts!==undefined||body.resortKinds!==undefined){let old=await settingsFor(env.DB);await runSQL(env.DB,'UPDATE monitor_settings SET resorts=?,resort_kinds=? WHERE id=?',JSON.stringify(body.resorts??JSON.parse(old.resorts)),JSON.stringify(body.resortKinds??JSON.parse(old.resort_kinds)),'owner')}return json(await archiveStatus(env))}return json({error:'Not found'},404)}
export async function mcpEndpoint(request,env,fetchRoads,fetchResorts=null,refreshOlder=null){let msg=await request.json(),result;if(msg.method==='server/discover')result={supportedVersions:['2026-07-28'],capabilities:{tools:{}}};else if(msg.method==='initialize')result={protocolVersion:'2026-07-28',serverInfo:{name:'Ridgepop Monitor',version:'2.0.0'},capabilities:{tools:{}}};else if(msg.method==='tools/list')result={tools:[{name:'check_roads_and_send_alerts',description:'Fetch all five official Caltrans reports, durably archive observed changes and drain the configured owner email outbox. Works without a browser. Safe against overlapping and repeated checks.',inputSchema:{type:'object',properties:{},additionalProperties:false}},{name:'read_monitor_status',description:'Read durable road monitor health, source observation times and email queue status.',inputSchema:{type:'object',properties:{},additionalProperties:false}}]};else if(msg.method==='tools/call'){try{let value;if(msg.params?.name==='check_roads_and_send_alerts')value=await runMonitor(env,fetchRoads,fetchResorts,refreshOlder);else if(msg.params?.name==='read_monitor_status')value=await archiveStatus(env,true);else throw Error('Unknown tool');result={content:[{type:'text',text:JSON.stringify(value)}]}}catch{result={isError:true,content:[{type:'text',text:'Monitor failed. Check the dashboard health panel; do not assume the reports or emails were updated.'}]}}}else if(msg.method?.startsWith('notifications/'))return new Response(null,{status:202});else return json({jsonrpc:'2.0',id:msg.id??null,error:{code:-32601,message:'Method not found'}},400);return json({jsonrpc:'2.0',id:msg.id??null,result})}


// Bound both queries by time so a busy category cannot hide the other one.
// Only expose recognized public corridor IDs, never raw run diagnostics.
async function recentMonitorChanges(db){
 const now=Date.now(),since=new Date(now-3*3600000).toISOString(),retrievedAt=new Date(now).toISOString();
 // Restriction starts and releases must not disappear behind a burst of
 // ordinary updates. Rank both sides of the transition, then by capture
 // time; a newer reopening is ahead of the older closure at equal rank.
 const severity=col=>`CASE ${col} WHEN 'closure' THEN 4 WHEN 'hold' THEN 3 WHEN 'chains' THEN 2 WHEN 'advisory' THEN 1 ELSE 0 END`;
 const recent=mountain=>{
  const ids=mountain?['kirkwood','heavenly','northstar','alpine','palisades','rose'].map(id=>'resort:'+id):MONITORED_ROADS;
  return rowsSQL(db,`SELECT * FROM road_events WHERE time BETWEEN ? AND ?
  AND kind NOT IN ('baseline','lift-baseline','operations-baseline')
  AND road IN (${ids.map(()=>'?').join(',')}) ORDER BY ${mountain?'':`MAX(${severity('old_status')},${severity('new_status')}) DESC,`} time DESC,id DESC LIMIT 3`,since,retrievedAt,...ids);
 };
 const [roads,resorts,hourly,forecastSweep,run]=await Promise.all([recent(false),recent(true),latestResortHour(db,true),latestForecastSweep(db,now),
  firstSQL(db,'SELECT started,finished,status,detail FROM monitor_runs WHERE finished IS NOT NULL ORDER BY started DESC LIMIT 1')]);
 const latest=[...roads,...resorts].sort((a,b)=>b.time.localeCompare(a.time));
 if(!run)return {latest,lastRun:null,hourly,forecastSweep,retrievedAt};
 let gaps=[],gapSources={},gapDiagnostics={},resortGaps=[],resortSourceChecks={},resortOperationsChecks={},changes=null,closureNotices=null,comparisonComplete=false,approach88=null,approach88Missing=false,chpCheck=null,nevadaPatrol=null,nevadaDirectRWIS=null,nevada511Check=null,outboundChp=[];
 try{
  const d=JSON.parse(run.detail);
  outboundChp=latestOutboundChpReceipt(run,d?.coverage,now);
  gaps=MONITORED_ROADS.filter(id=>[d?.unavailableRoads,d?.incomplete].some(list=>Array.isArray(list)&&list.includes(id)));
  for(const id of gaps){
   const e=d?.coverage?.byRoad?.[id];
   const sources=[];
   if(e?.sourceMissing===true)sources.push('Road group not returned');
   if(e?.bulletinAt===null)sources.push('Caltrans bulletin');
   if(e?.pointsVerified===false)sources.push('QuickMap checkpoints');
   if(e?.chpCovered===false)sources.push('CHP incidents');
   if(e?.unverifiedIncidentIds?.length)sources.push('CHP prior incidents awaiting reconciliation');
   if(e?.bulletinClockConflict===true)sources.push('Caltrans bulletin clock conflict');
   const states=['quickmap-still-listed','quickmap-disputed','quickmap-unverified','dispatch-ticket-scope-unverified','dispatch-center-unverified','awaiting-new-dispatch-receipt','awaiting-second-dispatch-check','unclassified'];
   if(e?.chpCovered===false||e?.bulletinClockConflict===true)gapDiagnostics[id]={priorIncidentCount:Array.isArray(e?.unverifiedIncidentIds)?e.unverifiedIncidentIds.length:null,reconciliation:Object.fromEntries(states.filter(k=>Number.isSafeInteger(e?.chpReconciliation?.[k])&&e.chpReconciliation[k]>0&&e.chpReconciliation[k]<=150).map(k=>[k,e.chpReconciliation[k]])),missingCenters:['TKCC','SACC','GGCC','STCC'].filter(k=>e?.chpMissing?.includes(k)),bulletinClockConflict:e?.bulletinClockConflict===true};
   if(e?.restrictionsIncomplete===true)sources.push('Nevada 511 restrictions');
   if(e?.incidentCovered===false)sources.push('Nevada 511 incidents');
   if(sources.length)gapSources[id]=sources;
  }
  if(Number.isFinite(Date.parse(d?.coverage?.chpAt))&&Array.isArray(d?.coverage?.centers)){
   // These are bounded server-generated transport receipts, not dispatch
   // notes or the raw incident feed. Do not expose the remainder of the run.
   const names={TKCC:'Truckee',SACC:'Sacramento',GGCC:'Bay Area',STCC:'Stockton'};
   const pickCheck=c=>c?Object.fromEntries(['state','timeState','reason','timeReason','transportFailure','httpStatus','responseDate','lastModified','ageSeconds','checkedAt','attempts','count','listed','rejected'].filter(k=>typeof c[k]==='string'||Number.isFinite(c[k])).map(k=>[k,c[k]])):null;
   const dispatch=d.coverage.chpDispatchCheck,dispatchCheck=pickCheck(dispatch);
   if(dispatchCheck?.attempts===2&&dispatch.firstAttempt)dispatchCheck.firstAttempt=pickCheck(dispatch.firstAttempt);
   chpCheck={retrievedAt:d.coverage.chpAt,coverage:d.coverage.centers.filter(c=>Object.hasOwn(names,c.center)).slice(0,4)
    .map(c=>({center:c.center,name:names[c.center],status:c.status,reason:c.reason,mobileStatus:c.mobileStatus,mobileReason:c.mobileReason,mobileCheck:pickCheck(c.mobileCheck),sourceMode:c.sourceMode})),
    dispatchCheck,quickMapCheck:pickCheck(d.coverage.chpQuickMapCheck)};
  }
  nevadaDirectRWIS=rwisReceipt(d?.coverage?.nevadaDirectRWIS);
  nevada511Check=nevadaMonitorReceipt(d?.coverage,run.finished);
  const p=d?.coverage?.nevadaPatrol;
  if(p&&['current','stale','unavailable'].includes(p.status)&&Number.isFinite(Date.parse(p.checkedAt)))nevadaPatrol={status:p.status,checkedAt:p.checkedAt,listingAt:Number.isFinite(Date.parse(p.listingAt))?p.listingAt:null,total:Number.isSafeInteger(p.total)&&p.total>=0&&p.total<=500?p.total:null,counts:Object.fromEntries(PATROL_ROUTES.filter(r=>Number.isSafeInteger(p.counts?.[r])&&p.counts[r]>=0&&p.counts[r]<=500).map(r=>[r,p.counts[r]]))};
  const a=d?.coverage?.approach88;
  approach88Missing=d?.coverage?.approach88Missing===true&&!a;
  if(a&&typeof a.report==='string'&&Number.isFinite(Date.parse(a.checkedAt))){
   const checked=Date.parse(a.checkedAt),prior=Date.parse(a.previousCheckedAt),both=a.restrictionsVerified===true&&a.incidentsVerified===true;
   const adjacent=Number.isFinite(prior)&&prior<checked&&checked-prior<=600000;
   approach88={
    checkedAt:a.checkedAt,status:a.status,report:a.report,segments:Array.isArray(a.segments)?a.segments:[],incidentsAt:a.incidentsAt||null,
    restrictionsVerified:a.restrictionsVerified===true,incidentsVerified:a.incidentsVerified===true,
    comparison:both&&adjacent&&['changed','unchanged','conflict'].includes(a.comparison)?a.comparison:a.comparison==='conflict'?'conflict':'unverified',previousCheckedAt:a.previousCheckedAt||null,previousReport:typeof a.previousReport==='string'?a.previousReport:null
   };
  }else if(a)approach88Missing=true;
  const failures=Array.isArray(d?.resorts?.failed)?d.resorts.failed:[];
  resortGaps=Object.keys(RESORTS).flatMap(id=>['lifts','operations'].filter(k=>failures.includes(id+':'+k)).map(k=>id+':'+k));
  if(failures.includes('resort-sources'))resortGaps.push('resort-sources');
  for(const id of Object.keys(RESORTS)){
   const operations=resortOperationsReceipt(id,d?.resorts?.operationsSourceChecks?.[id]);if(operations)resortOperationsChecks[id]=operations;
   const c=d?.resorts?.sourceChecks?.[id];
   if(!c||!['report-read','source-unavailable','report-invalid','configuration-unavailable','configuration-invalid','older-response','historical-or-undated','reused-receipt','shared-receipt','same-issue-dispute'].includes(c.state))continue;
   const timestamp=v=>Number.isFinite(Date.parse(v))?new Date(Date.parse(v)).toISOString():null;
   resortSourceChecks[id]={state:c.state,checkedAt:timestamp(c.checkedAt),issuedAt:timestamp(c.issuedAt),observedAt:timestamp(c.observedAt),...(['http-status','timeout','aborted','network-error'].includes(c.transportFailure)?{transportFailure:c.transportFailure}:{}),...(Number.isInteger(c.httpStatus)&&c.httpStatus>=400&&c.httpStatus<=599?{httpStatus:c.httpStatus}:{}),...(c.retry?.attempts===2&&[502,503,504,520].includes(c.retry.initialHttpStatus)&&typeof c.retry.recovered==="boolean"?{retry:{attempts:2,initialHttpStatus:c.retry.initialHttpStatus,recovered:c.retry.recovered}}:{})};
   const responseCache=resortCacheReceipt(c.responseCache);if(responseCache)resortSourceChecks[id].responseCache=responseCache;
   const rollback=resortRollbackReceipt(c.rollback);if(rollback)resortSourceChecks[id].rollback=rollback;
   if(!['report-read'].includes(c.state)&&!resortGaps.includes(id+':lifts'))resortGaps.push(id+':lifts');
  }
  if(Number.isSafeInteger(d?.changes)&&d.changes>=0)changes=d.changes;
  if(Number.isSafeInteger(d?.closureNotices)&&d.closureNotices>=0)closureNotices=d.closureNotices;
  comparisonComplete=run.status==='ok'&&!gaps.length&&!resortGaps.length&&!approach88Missing&&(!approach88||approach88.restrictionsVerified&&approach88.incidentsVerified&&['changed','unchanged'].includes(approach88.comparison))&&changes!==null&&d?.comparisonComplete===true;
 }catch{}
 const {started,finished,status}=run;
 return {latest,lastRun:{started,finished,status,gaps,gapSources,gapDiagnostics,resortGaps,resortSourceChecks,resortOperationsChecks,changes,closureNotices,comparisonComplete,approach88,approach88Missing,chpCheck,nevadaPatrol,nevadaDirectRWIS,nevada511Check,outboundChp},hourly,forecastSweep,retrievedAt};
}
