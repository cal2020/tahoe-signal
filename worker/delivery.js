import {nvClosureNoticeSubject} from './nevada-closure-receipt.js';
import {CORRIDOR_NAMES} from './road-snapshot.js';
import {roadChangeWords,roadSubject,pacificStamp} from './road-scope.js';
import {resortEmail,relayReportText} from './resorts.js';
import {emailTransportConfigured,sendAlertTransport} from './scheduler.js';
import {d1CanSpend} from './d1-budget.js';
import {deliveryTargets,eventDecision,filterEventForSubscriber,unsubscribeToken,emailManagementToken} from './subscriptions.js';
export const DP_POLICY={recipientDailyLimit:2,routineMinutes:30,dailyLimit:40,routineDailyLimit:24,monthlyLimit:1000};
const dpRun=(db,q,...args)=>db.prepare(q).bind(...args).run();
const dpFirst=(db,q,...args)=>db.prepare(q).bind(...args).first();
const dpRows=async(db,q,...args)=>(await db.prepare(q).bind(...args).all()).results||[];
const dpMembers=item=>item.event_id.startsWith('digest:')?JSON.parse(item.event_id.slice(7)):[];
export async function emailBudget(db,now=Date.now()){
 const day=new Date(now-86400000).toISOString(),month=new Date(now-31*86400000).toISOString();
 const row=await dpFirst(db,`SELECT COUNT(*) monthly,
 COALESCE(SUM(first_attempt>=?),0) daily,
 COALESCE(SUM(first_attempt>=? AND id LIKE 'digest-routine-%'),0) routine,
 MIN(CASE WHEN first_attempt>=? THEN first_attempt END) daily_oldest,
 MIN(CASE WHEN first_attempt>=? AND id LIKE 'digest-routine-%' THEN first_attempt END) routine_oldest,
 MIN(first_attempt) monthly_oldest FROM email_outbox WHERE attempts>0 AND first_attempt>=?`,day,day,day,day,month);
 return {...DP_POLICY,usedLast24Hours:row.daily,usedLast31Days:row.monthly,routineUsedLast24Hours:row.routine,
 nextDailyAt:row.daily_oldest?Date.parse(row.daily_oldest)+86400001:now,nextRoutineAt:row.routine_oldest?Date.parse(row.routine_oldest)+86400001:now,nextMonthlyAt:row.monthly_oldest?Date.parse(row.monthly_oldest)+31*86400000+1:now,
 scope:'Shared by every Ridgepop subscriber; other Resend senders also share the provider quota.'};
}
function dpOriginalPayload(env,event,target){
 const e=filterEventForSubscriber(event,target.preferences),names=CORRIDOR_NAMES;
 if(e.road.startsWith('resort:'))return resortEmail({...env,ALERT_TO_EMAIL:target.email},e);
 if(e.kind==='nv-closure-notice')return {from:env.ALERT_FROM_EMAIL,to:[target.email],subject:'[Ridgepop] '+names[e.road]+' · '+nvClosureNoticeSubject(e),text:e.report+'\n\nObserved: '+pacificStamp(e.time)+'\nSource issue: '+pacificStamp(e.published)+'\nPrevious closure-list check: '+pacificStamp(e.previous_time)+'\nOfficial source: '+e.source+'\nHistory: https://ridgepop.com/#history\n\nThis is a dated observation, not a live passage check.'};
 return {from:env.ALERT_FROM_EMAIL,to:[target.email],subject:'[Ridgepop] '+names[e.road]+' · '+roadSubject(e,names[e.road]),text:names[e.road]+' road report changed.\n\nObserved: '+pacificStamp(e.time)+'\nPrevious observation: '+pacificStamp(e.previous_time)+'\nStatus: '+roadChangeWords(e.old_status,e.new_status,names[e.road],e.old_report,e.report)+'\n\nNEW REPORT\n'+e.report+'\n\nPREVIOUS REPORT\n'+e.old_report+'\n\nOfficial source: '+e.source+'\nDashboard: https://ridgepop.com/#history\n\nObservation times are not exact closure/reopening times. Reports can describe local or scheduled restrictions. Check the official report before travel.'};
}
export function readableResortReport(raw){
 if(!raw)return 'Not recorded';
 let data;try{data=JSON.parse(raw)}catch{return 'Source report unavailable; use the official source link.'}
 if(Array.isArray(data.lifts))return data.lifts.map(l=>String(l.name||'Unnamed lift')+': '+String(l.status||'Unknown')+(l.mountain?' · '+l.mountain:'')+(l.openTime?' · Opens '+l.openTime:'')+(l.closeTime?' · Closes '+l.closeTime:'')).join('\n')||'No selected lifts reported';
 return typeof data.text==='string'?(data.sourceLabel==='Marc Merlin conditions relay'?relayReportText(data.text):data.text):'No readable operations report supplied';
}
// Format only new, unattempted digests. Frozen retries retain their payload.
export function subscriberPayload(env,event,target){
 const original=dpOriginalPayload(env,event,target),mode=target.preferences.verbosity;
 if(!mode)return original;
 const e=filterEventForSubscriber(event,target.preferences);
 const links='Official source: '+e.source+'\nHistory: https://ridgepop.com/#history';
 if(mode==='brief')return {...original,text:original.subject+'\nObserved: '+pacificStamp(e.time)+'\n'+links};
 if(mode==='standard'&&!e.road.startsWith('resort:'))return {...original,text:original.subject+'\nObserved: '+pacificStamp(e.time)+'\n\n'+e.report+'\n\n'+links+'\n\nReports may describe local or scheduled restrictions. Check official sources before travel.'};
 if(mode==='full'&&e.road.startsWith('resort:'))return {...original,text:original.text+'\n\nCURRENT SOURCE REPORT\n'+readableResortReport(e.report)+'\n\nPREVIOUS SOURCE REPORT\n'+readableResortReport(e.old_report)};
 return original;
}
// Every selected event stays in the dated index, with detailed comparisons
// limited to the newest observation per source/topic. Preparation is not a
// source refresh, and older queued notices must not read like live conditions.
const DIGEST_POLICY='email-digest-v4',DIGEST_HISTORY='https://ridgepop.com/#history';
const digestTime=x=>Date.parse(x.event.time);
const digestAge=(entry,now)=>{const t=digestTime(entry);return !Number.isFinite(t)||t>now?'unknown':now-t>=3600000?'older':'recent'};
const digestTitle=entry=>String(entry.payload.subject||'Report changed').replace(/^\[(?:Ridgepop|Tahoe Signal)\]\s*/,'').replace(/\s+/g,' ').slice(0,240);
const digestSource=entry=>{try{const u=new URL(entry.event.source);return ['https:','http:'].includes(u.protocol)&&u.href.length<=800?u.href:DIGEST_HISTORY}catch{return DIGEST_HISTORY}};
function digestDetail(text,max){
 const copy=String(text||'').replaceAll('CURRENT SOURCE REPORT','NEWER SOURCE REPORT (at the observation time)');
 if(copy.length<=max)return copy;
 const cut=copy.lastIndexOf('\n',max);
 return (cut>max/2?copy.slice(0,cut):copy.slice(0,max))+'\n[Detail shortened; use the dated History or official source link for the complete report.]';
}
export function formatDigest(chosen,kind,now,mode){
 const orderTime=x=>digestAge(x,now)==='unknown'?-Infinity:digestTime(x);
 const ordered=[...chosen].sort((a,b)=>orderTime(b)-orderTime(a));
 const older=ordered.filter(x=>digestAge(x,now)==='older').length,unknown=ordered.filter(x=>digestAge(x,now)==='unknown').length;
 const valid=ordered.filter(x=>digestAge(x,now)!=='unknown'),scope=kind==='urgent'?(ordered.some(x=>x.event.kind==='nv-closure-notice')?'road changes and closure notices':'road status changes'):'observed updates';
 const ageLabel=(older?' · '+older+' at least 1h old':'')+(unknown?' · '+unknown+' time unverified':'');
 const subject=ordered.length===1?'[Ridgepop] '+(older||unknown?'Dated report · ':'')+digestTitle(ordered[0]):'[Ridgepop] '+ordered.length+' '+scope+ageLabel;
 const header=['Ridgepop · '+ordered.length+' '+scope, 'Prepared: '+pacificStamp(now), 'Newest observation in this batch: '+pacificStamp(valid[0]?.event.time), 'Oldest observation in this batch: '+pacificStamp(valid.at(-1)?.event.time), older+' at least one hour old at preparation'+(unknown?'; '+unknown+' observation time(s) unverified':'')+'. These are dated observations, not a live conditions check. Read each earlier entry as a historical '+(ordered.some(x=>x.event.kind==='nv-closure-notice')?'observation':'change')+'. Silence does not establish that conditions are unchanged. Check official sources before travel.'];
 const lines=ordered.map(x=>'• '+(digestAge(x,now)==='unknown'?'Time unverified: ':'')+pacificStamp(x.event.time)+' · '+digestTitle(x)+'\n  '+digestSource(x));
 const parts=[header.join('\n'),'ALL DATED CHANGES (newest first)\n'+lines.join('\n')];
 if(mode!=='brief'){
  const seen=new Set(),details=[];let remaining=18000;
  const compact=ordered.every(x=>x.payload.text.length<1800)&&ordered.reduce((sum,x)=>sum+x.payload.text.length+100,0)<=remaining;
  for(const x of ordered){const group=x.event.road+'|'+(x.event.kind||'change');if(!compact&&seen.has(group))continue;seen.add(group);
   if(remaining<500)continue;
   const detail=digestDetail(x.payload.text,Math.min(mode==='full'?3500:1800,remaining-150));
   const block='Observed '+pacificStamp(x.event.time)+'\n'+detail;details.push(block);remaining-=block.length;
  }
  if(details.length)parts.push((compact?'DATED REPORT DETAILS':'SELECTED REPORT DETAILS (newest per source/topic; older comparisons in History)')+'\n'+details.join('\n\n--------------------\n\n'));
 }
 parts.push('All observed changes and full retained comparisons: '+DIGEST_HISTORY);
 return {subject,text:parts.join('\n\n')};
}
async function dpEvent(db,item){return dpFirst(db,'SELECT * FROM road_events WHERE id=?',item.event_id)}
// Read notices and their immutable source event together. A digest can contain
// forty members; joining once avoids two D1 subrequests for every member.
const DP_JOIN="SELECT o.*,e.id AS joined_event_id,e.road AS joined_road,e.time AS joined_time,e.previous_time AS joined_previous_time,e.old_status AS joined_old_status,e.new_status AS joined_new_status,e.old_report AS joined_old_report,e.report AS joined_report,e.source AS joined_source,e.kind AS joined_kind,e.published AS joined_published FROM email_outbox o LEFT JOIN road_events e ON e.id=o.event_id ";
function dpJoinedEvent(row){
 if(!row.joined_event_id)return null;
 return Object.fromEntries(['id','road','time','previous_time','old_status','new_status','old_report','report','source','kind','published'].map(k=>[k,row['joined_'+(k==='id'?'event_id':k)]]));
}
const dpNoticeDecision=(row,target,now)=>target.enabled&&target.allowed!==false?eventDecision(target.preferences,dpJoinedEvent(row),now):{selected:false,reason:'paused'};
function dpState(db,ids,state,error,condition=""){
 const statements=[];for(let i=0;i<ids.length;i+=80){const part=ids.slice(i,i+80);statements.push(db.prepare('UPDATE email_outbox SET state=?,error=? WHERE id IN ('+part.map(()=>'?').join(',')+')'+condition).bind(state,error,...part))}return statements;
}
function dpDue(db,ids,due){const statements=[];for(let i=0;i<ids.length;i+=80){const part=ids.slice(i,i+80);statements.push(db.prepare('UPDATE email_outbox SET next_attempt=? WHERE id IN ('+part.map(()=>'?').join(',')+") AND state='queued' AND attempts=0").bind(due,...part))}return statements}
function dpSchedule(db,id,now){return db.prepare("UPDATE delivery_schedule SET last_prepared=?,next_prepare=(SELECT MIN(next_attempt) FROM email_outbox WHERE subscriber_id=? AND state IN ('queued','retry')) WHERE subscriber_id=?").bind(now,id,id)}
function dpBudgetDue(budget,kind,now){let due=0;if(budget.usedLast24Hours>=DP_POLICY.dailyLimit)due=Math.max(due,budget.nextDailyAt);if(budget.usedLast31Days>=DP_POLICY.monthlyLimit)due=Math.max(due,budget.nextMonthlyAt);if(kind==='routine'&&budget.routineUsedLast24Hours>=DP_POLICY.routineDailyLimit)due=Math.max(due,budget.nextRoutineAt);return due?Math.max(now+60000,due):0}
async function dpPrepare(env,targets,now,budget){
 const db=env.DB,reads=[];
 // The oldest half continues draining delayed notices; the newest half
 // prevents fresh observations being hidden behind an old backlog.
 const queued=DP_JOIN.replace("email_outbox o LEFT","email_outbox o INDEXED BY email_queued_order LEFT")+"WHERE o.subscriber_id=? AND o.state='queued' AND o.attempts=0 AND o.next_attempt<=? AND o.event_id<>'test' AND o.event_id NOT LIKE 'digest:%' ";
 for(const t of targets){reads.push(db.prepare(queued+"ORDER BY o.created DESC,o.id DESC LIMIT 20").bind(t.id,now),db.prepare(queued+"ORDER BY o.created ASC,o.id ASC LIMIT 20").bind(t.id,now),db.prepare("SELECT * FROM email_outbox WHERE subscriber_id=? AND state IN ('queued','retry') AND event_id LIKE 'digest:%' ORDER BY created,id LIMIT 4").bind(t.id),db.prepare("SELECT MAX(first_attempt) t FROM email_outbox WHERE attempts>0 AND first_attempt>=? AND subscriber_id=? AND id LIKE 'digest-routine-%'").bind(new Date(now-1440*60000).toISOString(),t.id))}
 const data=await db.batch(reads),digests=[];
 for(let i=0;i<targets.length;i++)for(const d of data[i*4+2].results||[])if(!d.attempts&&!d.first_attempt&&d.state==='queued')digests.push({target:targets[i],digest:d,ids:dpMembers(d)});
 let memberData=[];if(digests.length)memberData=await db.batch(digests.map(d=>db.prepare(DP_JOIN+'WHERE o.id IN ('+d.ids.map(()=>'?').join(',')+')').bind(...d.ids)));
 const statements=[],recovered=new Map(),cancelled=new Set();
 for(let i=0;i<digests.length;i++){
  const {target,digest,ids}=digests[i],members=memberData[i].results||[],decisions=members.map(item=>({item,decision:dpNoticeDecision(item,target,now)}));
  if(digest.policy_stamp===JSON.stringify([target.email,target.preferences,DIGEST_POLICY])&&members.length===ids.length&&decisions.every(x=>x.decision.selected))continue;
  cancelled.add(digest.id);statements.push(...dpState(db,[digest.id],'cancelled','Unsent digest rebuilt for current preferences and resort hours'));
  for(const [state,reason] of [['queued',null],['quiet','Resort quiet hours; archived change retained'],['cancelled','Alert no longer selected']]){
   const chosen=decisions.filter(x=>(x.decision.selected?'queued':x.decision.reason==='quiet'?'quiet':'cancelled')===state);statements.push(...dpState(db,chosen.map(x=>x.item.id),state,reason," AND state='bundled'"));
   if(state==='queued')recovered.set(target.id,[...(recovered.get(target.id)||[]),...chosen.map(x=>x.item)]);
  }
 }
 for(let i=0;i<targets.length;i++){
  const target=targets[i],pending=[...(data[i*4].results||[]),...(data[i*4+1].results||[]),...(recovered.get(target.id)||[])],existing=(data[i*4+2].results||[]).filter(d=>!cancelled.has(d.id)),last=(data[i*4+3].results||[])[0]?.t,groups={urgent:[],routine:[]},discard={quiet:[],cancelled:[],review:[]},seen=new Set();
  for(const item of pending){if(seen.has(item.id))continue;seen.add(item.id);
   if(item.first_attempt){if(now-Date.parse(item.first_attempt)>23*3600000)discard.review.push(item.id);continue}
   const event=dpJoinedEvent(item),decision=dpNoticeDecision(item,target,now);
   if(!decision.selected){discard[decision.reason==='quiet'?'quiet':'cancelled'].push(item.id);continue}
   const urgent=target.preferences.urgentRoads&&!event.road.startsWith('resort:')&&event.old_status!==event.new_status;groups[urgent?'urgent':'routine'].push({item,event});
  }
  statements.push(...dpState(db,discard.quiet,'quiet','Resort quiet hours; archived change retained'),...dpState(db,discard.cancelled,'cancelled','Alert no longer selected'),...dpState(db,discard.review,'review','Retry window expired; delivery requires review to avoid a duplicate.'));
  for(const kind of ['urgent','routine']){
   if(!groups[kind].length)continue;
   const waiting=existing.find(d=>d.id.startsWith('digest-'+kind+'-')),budgetDue=dpBudgetDue(budget,kind,now),cadenceDue=kind==='routine'&&last?Date.parse(last)+target.preferences.cadenceMinutes*60000:0,due=Math.max(budgetDue,cadenceDue);
   if(waiting||due>now){statements.push(...dpDue(db,groups[kind].map(x=>x.item.id),Math.max(now+60000,waiting?.next_attempt||0,due)));if(waiting)continue;if(cadenceDue>now)continue}
   groups[kind].sort((a,b)=>Date.parse(b.event.time)-Date.parse(a.event.time));
   const chosen=groups[kind].slice(0,40).map(entry=>({...entry,payload:subscriberPayload(env,entry.event,target)}));
   const id='digest-'+kind+'-'+crypto.randomUUID(),members=chosen.map(x=>x.item.id),token=await unsubscribeToken(env,target.id),manage=await emailManagementToken(env,target);
   const digest=formatDigest(chosen,kind,now,target.preferences.verbosity);
   const payload={from:env.ALERT_FROM_EMAIL,to:[target.email],subject:digest.subject,text:digest.text+'\n\nManage your choices: https://ridgepop.com/'+(manage?'#manage='+manage:'#alerts')+(token?'\nStop these emails: https://ridgepop.com/unsubscribe?token='+token:'')};
   statements.push(db.prepare('INSERT INTO email_outbox(id,event_id,payload,state,created,subscriber_id,policy_stamp,next_attempt) VALUES(?,?,?,?,?,?,?,?)').bind(id,'digest:'+JSON.stringify(members),JSON.stringify(payload),'queued',new Date(now).toISOString(),target.id,JSON.stringify([target.email,target.preferences,DIGEST_POLICY]),budgetDue),...dpState(db,members,'bundled',null," AND attempts=0 AND state='queued'"));
   if(chosen.length<groups[kind].length)statements.push(...dpDue(db,groups[kind].slice(chosen.length).map(x=>x.item.id),now+60000));
  }
  statements.push(dpSchedule(db,target.id,now));
 }
 if(statements.length)await db.batch(statements);
}
// Count first attempts, including uncertain provider results, under the existing
// email lock. All addresses share the service budget above. This separate cap
// follows the recipient across owner/subscriber IDs and both priority levels.
const mailDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
export function nextMailDay(now){
 let lo=now,hi=now+26*3600000;
 while(hi-lo>1){const mid=Math.floor((hi+lo)/2);if(mailDay.format(mid)===mailDay.format(now))lo=mid;else hi=mid}
 return hi;
}
async function recipientCounts(db,now){
 const rows=await dpRows(db,"SELECT first_attempt,payload FROM email_outbox WHERE attempts>0 AND first_attempt>=? AND event_id<>'test'",new Date(now-26*3600000).toISOString());
 const counts=new Map();
 for(const row of rows){
  if(mailDay.format(Date.parse(row.first_attempt))!==mailDay.format(now))continue;
  const email=JSON.parse(row.payload||'{}')?.to?.[0]?.toLowerCase();
  if(email)counts.set(email,(counts.get(email)||0)+1);
 }
 return counts;
}
export async function flushOutbox(env,now=Date.now()){
 const db=env.DB;if((env.MAIL_LEDGER_REQUIRED===true||env.EMAIL_RELAY_CONFIGURED===true)&&env.MAIL_LEDGER_VERIFIED!==true)return {state:'ledger_verification_required',accepted:0};if(!emailTransportConfigured(env))return {state:'not_configured',accepted:0};
 if(!d1CanSpend(db,18,2))return {state:'work_deferred',accepted:0};
 const cfg=await dpFirst(db,'SELECT * FROM monitor_settings WHERE id=?','owner')||{email_enabled:1,roads:'["80","50","88","89","267"]'};if(!cfg.email_enabled)return {state:'paused',accepted:0};
 const token=crypto.randomUUID();await dpRun(db,"INSERT INTO monitor_locks(name,token,expires) VALUES('email',?,?) ON CONFLICT(name) DO UPDATE SET token=excluded.token,expires=excluded.expires WHERE monitor_locks.expires<?",token,now+180000,now);
 if((await dpFirst(db,"SELECT token FROM monitor_locks WHERE name='email'"))?.token!==token)return {state:'already_sending',accepted:0};
 let accepted=0,deferred=false,attempts=0;
 try{
  // Legacy owner notices are created directly by the source recorder. Personal
  // fanout wakes its own schedule in the same transaction as notice creation.
  await dpRun(db,"INSERT INTO delivery_schedule(subscriber_id,last_prepared,next_prepare) SELECT 'owner',0,0 WHERE EXISTS(SELECT 1 FROM email_outbox WHERE subscriber_id='owner' AND state IN ('queued','retry') AND next_attempt<=?) ON CONFLICT(subscriber_id) DO UPDATE SET next_prepare=0 WHERE delivery_schedule.next_prepare IS NULL OR delivery_schedule.next_prepare>?",now,now);
  const targets=await deliveryTargets(env,cfg,now),byId=new Map(targets.map(t=>[t.id,t]));if(!targets.length)return {state:'idle',accepted:0};
  const budget=await emailBudget(db,now);await dpPrepare(env,targets,now,budget);
  const pending=await dpRows(db,"SELECT * FROM email_outbox WHERE subscriber_id IN ("+targets.map(()=>'?').join(',')+") AND state IN ('queued','retry') AND next_attempt<=? AND (attempts>0 OR first_attempt IS NOT NULL OR event_id='test' OR event_id LIKE 'digest:%') ORDER BY CASE WHEN id LIKE 'digest-urgent-%' THEN 0 ELSE 1 END,created,id LIMIT 8",...targets.map(t=>t.id),now);
  const counts=pending.length?await recipientCounts(db,now):new Map();
  const readStatements=[db.prepare('SELECT id,version,email,enabled FROM subscribers WHERE id IN ('+targets.map(()=>'?').join(',')+')').bind(...targets.map(t=>t.id))];
  for(const item of pending){const ids=dpMembers(item).length?dpMembers(item):[item.id];readStatements.push(db.prepare(DP_JOIN+'WHERE o.id IN ('+ids.map(()=>'?').join(',')+')').bind(...ids))}
  const freshData=await db.batch(readStatements),freshById=new Map((freshData[0].results||[]).map(s=>[s.id,s])),updates=[];
  for(let i=0;i<pending.length;i++){
   const item=pending[i],target=byId.get(item.subscriber_id),fresh=freshById.get(target.id);if(fresh&&(fresh.version!==target.version||fresh.email!==target.email||fresh.enabled!==target.enabled)){if(item.attempts)updates.push(...dpState(db,[item.id],'review','Subscription changed during delivery; frozen attempted message held for review'));continue}
   if(item.id.startsWith('auth-')&&now-Date.parse(item.created)>=86400000){updates.push(...dpState(db,[item.id],item.attempts?'review':'cancelled','Verification link expired; request a new email link'));continue}
   const first=item.first_attempt?Date.parse(item.first_attempt):now;
   if(now-first>23*3600000){updates.push(...dpState(db,[item.id],'review','Retry window expired; delivery requires review to avoid a duplicate.'));continue}
   if(item.event_id!=='test'){
    const ids=dpMembers(item).length?dpMembers(item):[item.id],rows=freshData[i+1].results||[];let allowed=!!target.enabled&&target.allowed!==false&&rows.length===ids.length,quiet=false;
    for(const row of rows){const d=dpNoticeDecision(row,target,now);if(!d.selected)allowed=false;if(d.reason==='quiet')quiet=true}
    if(!allowed){updates.push(...dpState(db,[item.id],item.attempts?'review':quiet?'quiet':'cancelled',quiet?'Resort quiet hours; frozen attempted message held rather than replayed after closing':'Preferences changed; frozen attempted message held rather than reshaped'));continue}
   }
   const due=!item.attempts?dpBudgetDue(budget,item.id.startsWith('digest-routine-')?'routine':'urgent',now):0;
   if(due){deferred=true;updates.push(...dpDue(db,[item.id],due));continue}
   const payload=item.payload?JSON.parse(item.payload):subscriberPayload(env,dpJoinedEvent((freshData[i+1].results||[])[0]),target);
   if(item.attempts&&!payload.to.some(address=>String(address).toLowerCase()===target.email.toLowerCase())){updates.push(...dpState(db,[item.id],'review','Verified account email changed; frozen attempted message will not be resent to the old address'));continue}
   if(attempts>=2)break;
   // Never retry a stale account link or mutate a provider's frozen request.
   const legacy=['https://tahoe-signal.escape4242.chatgpt.site/','https://huckfinn.ai/tahoe/'];
   if(legacy.some(origin=>payload.text?.includes(origin))){
    if(item.attempts){
     updates.push(...dpState(db,[item.id],'review','Previous delivery uncertain. Retired link held to prevent duplicate delivery.'));
     continue;
    }
    for(const origin of legacy)payload.text=payload.text.replaceAll(origin,'https://ridgepop.com/');
   }
   if(item.event_id!=='test'){
    const key=target.email.toLowerCase(),used=counts.get(key)||0;
    if(item.attempts&&mailDay.format(first)!==mailDay.format(now)){
     updates.push(...dpState(db,[item.id],'review','Previous-day delivery uncertain. Check history before retrying.'));continue;
    }
    if(!item.attempts&&used>=DP_POLICY.recipientDailyLimit){deferred=true;updates.push(...dpDue(db,[item.id],nextMailDay(now)));continue}
    if(!item.attempts)counts.set(key,used+1);
   }
   if(attempts){
    const current=await db.prepare('SELECT version,email,enabled FROM subscribers WHERE id=?').bind(target.id).first();
    if(current?(current.version!==target.version||current.email!==target.email||current.enabled!==target.enabled):freshById.has(target.id))continue;
   }
   await dpRun(db,"UPDATE email_outbox SET payload=?,state='retry',attempts=attempts+1,first_attempt=COALESCE(first_attempt,?),next_attempt=? WHERE id=?",JSON.stringify(payload),new Date(first).toISOString(),now+Math.min(3600000,60000*Math.pow(2,Math.min(item.attempts,6))),item.id);attempts++;if(!item.attempts){budget.usedLast24Hours++;budget.usedLast31Days++;if(item.id.startsWith('digest-routine-'))budget.routineUsedLast24Hours++}
   try{
    const r=await sendAlertTransport(env,item.id,payload),d=await r.json().catch(()=>({}));
    if(!r.ok||!d.id){const review=r.status===409||(r.status>=400&&r.status<500&&r.status!==429);await dpRun(db,'UPDATE email_outbox SET state=?,error=? WHERE id=?',review?'review':'retry','Email provider returned '+r.status,item.id);if(r.status===429)break;continue}
    await db.batch([db.prepare("UPDATE email_outbox SET state='accepted',provider_id=?,error=NULL WHERE id=?").bind(String(d.id),item.id),...(dpMembers(item).length?[db.prepare("UPDATE email_outbox SET state='included',provider_id=?,error=NULL WHERE id IN ("+dpMembers(item).map(()=>'?').join(',')+") AND state='bundled'").bind(String(d.id),...dpMembers(item))]:[]),db.prepare('UPDATE subscribers SET last_delivered=? WHERE id=?').bind(new Date(now).toISOString(),target.id)]);accepted++;
   }catch{await dpRun(db,"UPDATE email_outbox SET error=? WHERE id=?",'Delivery result uncertain; retry uses the same provider idempotency key.',item.id)}
  }
  updates.push(...targets.map(t=>dpSchedule(db,t.id,now)));if(updates.length)await db.batch(updates);
  deferred ||= budget.usedLast24Hours>=DP_POLICY.dailyLimit||budget.usedLast31Days>=DP_POLICY.monthlyLimit||budget.routineUsedLast24Hours>=DP_POLICY.routineDailyLimit;
  return {state:deferred?'budget_deferred':'ready',accepted,budget};
 }finally{await dpRun(db,"DELETE FROM monitor_locks WHERE name='email' AND token=?",token)}
}
