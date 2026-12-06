import {resortEmail} from './resorts.js';
import {deliveryTargets,eventDecision,filterEventForSubscriber,unsubscribeToken} from './subscriptions.js';
const DP_POLICY={routineMinutes:30,dailyLimit:80,routineDailyLimit:48,monthlyLimit:2400};
const dpRun=(db,q,...args)=>db.prepare(q).bind(...args).run();
const dpFirst=(db,q,...args)=>db.prepare(q).bind(...args).first();
const dpRows=async(db,q,...args)=>(await db.prepare(q).bind(...args).all()).results||[];
const dpMembers=item=>item.event_id.startsWith('digest:')?JSON.parse(item.event_id.slice(7)):[];
export async function emailBudget(db,now=Date.now()){
 const day=new Date(now-86400000).toISOString(),month=new Date(now-31*86400000).toISOString();
 const daily=await dpFirst(db,'SELECT COUNT(*) n FROM email_outbox WHERE attempts>0 AND first_attempt>=?',day),monthly=await dpFirst(db,'SELECT COUNT(*) n FROM email_outbox WHERE attempts>0 AND first_attempt>=?',month),routine=await dpFirst(db,"SELECT COUNT(*) n FROM email_outbox WHERE id LIKE 'digest-routine-%' AND attempts>0 AND first_attempt>=?",day);
 return {...DP_POLICY,usedLast24Hours:daily.n,usedLast31Days:monthly.n,routineUsedLast24Hours:routine.n,scope:'Shared by every Tahoe Signal subscriber; other Resend senders also share the provider quota.'};
}
function dpPayload(env,event,target){
 const e=filterEventForSubscriber(event,target.preferences),names={'80':'I-80','50':'US-50','88':'SR-88','89':'SR-89','267':'SR-267'};
 if(e.road.startsWith('resort:'))return resortEmail({...env,ALERT_TO_EMAIL:target.email},e);
 return {from:env.ALERT_FROM_EMAIL,to:[target.email],subject:'[Tahoe Signal] '+names[e.road]+' · '+(e.old_status===e.new_status?'Report updated':e.old_status+' → '+e.new_status),text:names[e.road]+' road report changed.\n\nObserved: '+e.time+'\nPrevious observation: '+e.previous_time+'\nStatus: '+e.old_status+' → '+e.new_status+'\n\nNEW REPORT\n'+e.report+'\n\nPREVIOUS REPORT\n'+e.old_report+'\n\nOfficial source: '+e.source+'\nDashboard: https://tahoe-signal.escape4242.chatgpt.site/#history\n\nObservation times are not exact closure/reopening times. Reports can describe local or scheduled restrictions. Check the official report before travel.'};
}
async function dpEvent(db,item){return dpFirst(db,'SELECT * FROM road_events WHERE id=?',item.event_id)}
// Read notices and their immutable source event together. A digest can contain
// forty members; joining once avoids two D1 subrequests for every member.
const DP_JOIN="SELECT o.*,e.id AS joined_event_id,e.road AS joined_road,e.time AS joined_time,e.previous_time AS joined_previous_time,e.old_status AS joined_old_status,e.new_status AS joined_new_status,e.old_report AS joined_old_report,e.report AS joined_report,e.source AS joined_source,e.kind AS joined_kind,e.published AS joined_published FROM email_outbox o LEFT JOIN road_events e ON e.id=o.event_id ";
function dpJoinedEvent(row){
 if(!row.joined_event_id)return null;
 return Object.fromEntries(['id','road','time','previous_time','old_status','new_status','old_report','report','source','kind','published'].map(k=>[k,row['joined_'+(k==='id'?'event_id':k)]]));
}
const dpNoticeDecision=(row,target,now)=>target.enabled?eventDecision(target.preferences,dpJoinedEvent(row),now):{selected:false,reason:'paused'};
async function dpMemberRows(db,ids){
 const rows=[];for(let i=0;i<ids.length;i+=80){const part=ids.slice(i,i+80);rows.push(...await dpRows(db,DP_JOIN+'WHERE o.id IN ('+part.map(()=>'?').join(',')+')',...part))}return rows;
}
async function dpRebuild(db,digest,target,now){
 const ids=dpMembers(digest),members=(await dpMemberRows(db,ids)).map(item=>({item,decision:dpNoticeDecision(item,target,now)}));
 const stamp=JSON.stringify([target.email,target.preferences]);
 if(digest.policy_stamp===stamp&&members.length===ids.length&&members.every(m=>m.decision.selected))return;
 await db.batch([db.prepare("UPDATE email_outbox SET state='cancelled',error=? WHERE id=?").bind('Unsent digest rebuilt for current preferences and resort hours',digest.id),...members.map(({item,decision})=>db.prepare('UPDATE email_outbox SET state=?,error=? WHERE id=? AND state=?').bind(decision.selected?'queued':decision.reason==='quiet'?'quiet':'cancelled',decision.selected?null:decision.reason==='quiet'?'Resort quiet hours; archived change retained':'Alert no longer selected',item.id,'bundled'))]);
}
async function dpPrepare(env,targets,now){
 const db=env.DB;
 for(const target of targets){
  const unsent=await dpRows(db,"SELECT * FROM email_outbox WHERE subscriber_id=? AND state='queued' AND attempts=0 AND event_id LIKE 'digest:%' ORDER BY created,id LIMIT 2",target.id);
  for(const item of unsent)await dpRebuild(db,item,target,now);
  const pending=await dpRows(db,DP_JOIN+"WHERE o.subscriber_id=? AND o.state='queued' AND o.attempts=0 AND o.event_id<>'test' ORDER BY o.created,o.id LIMIT 200",target.id),groups={urgent:[],routine:[]},updates=[];
  for(const item of pending){
   if(item.event_id.startsWith('digest:'))continue;
   if(item.first_attempt){if(now-Date.parse(item.first_attempt)>23*3600000)updates.push(db.prepare("UPDATE email_outbox SET state='review',error=? WHERE id=?").bind('Retry window expired; delivery requires review to avoid a duplicate.',item.id));continue}
   const event=dpJoinedEvent(item),decision=dpNoticeDecision(item,target,now);
   if(!decision.selected){updates.push(db.prepare('UPDATE email_outbox SET state=?,error=? WHERE id=?').bind(decision.reason==='quiet'?'quiet':'cancelled',decision.reason==='quiet'?'Resort quiet hours; archived change retained':'Alert no longer selected',item.id));continue}
   const urgent=target.preferences.urgentRoads&&!event.road.startsWith('resort:')&&event.old_status!==event.new_status;
   groups[urgent?'urgent':'routine'].push({item,event});
  }
  for(let i=0;i<updates.length;i+=40)await db.batch(updates.slice(i,i+40));
  for(const kind of ['urgent','routine']){
   if(!groups[kind].length)continue;
   if(await dpFirst(db,"SELECT id FROM email_outbox WHERE subscriber_id=? AND id LIKE ? AND state IN ('queued','retry') LIMIT 1",target.id,'digest-'+kind+'-%'))continue;
   if(kind==='routine'){let last=await dpFirst(db,"SELECT MAX(first_attempt) t FROM email_outbox WHERE subscriber_id=? AND id LIKE 'digest-routine-%'",target.id);if(last?.t&&now-Date.parse(last.t)<target.preferences.cadenceMinutes*60000)continue}
   const chosen=[];let size=0;
   for(const entry of groups[kind]){const payload=dpPayload(env,entry.event,target);if(chosen.length&&(chosen.length>=40||size+payload.text.length>150000))break;size+=payload.text.length;chosen.push({...entry,payload})}
   const id='digest-'+kind+'-'+crypto.randomUUID(),members=chosen.map(x=>x.item.id),token=await unsubscribeToken(env,target.id);
   const payload={from:env.ALERT_FROM_EMAIL,to:[target.email],subject:chosen.length===1?chosen[0].payload.subject:'[Tahoe Signal] '+chosen.length+' '+(kind==='urgent'?'road status changes':'updates')+' · '+new Date(now).toISOString(),text:'Tahoe Signal '+(kind==='urgent'?'road alerts':'digest')+' · '+chosen.length+' update(s). All observed changes remain in the dashboard history.\n\n'+chosen.map(x=>x.payload.text).join('\n\n--------------------\n\n')+'\n\nManage your choices: https://tahoe-signal.escape4242.chatgpt.site/#alerts'+(token?'\nStop these emails: https://tahoe-signal.escape4242.chatgpt.site/unsubscribe?token='+token:'')};
   await db.batch([db.prepare('INSERT INTO email_outbox(id,event_id,payload,state,created,subscriber_id,policy_stamp) VALUES(?,?,?,?,?,?,?)').bind(id,'digest:'+JSON.stringify(members),JSON.stringify(payload),'queued',new Date(now).toISOString(),target.id,JSON.stringify([target.email,target.preferences])),...members.map(member=>db.prepare("UPDATE email_outbox SET state='bundled' WHERE id=? AND attempts=0 AND state='queued'").bind(member))]);
  }
 }
}
export async function flushOutbox(env,now=Date.now()){
 const db=env.DB;if(!env.RESEND_API_KEY||!env.ALERT_FROM_EMAIL||!env.ALERT_TO_EMAIL)return {state:'not_configured',accepted:0};
 const cfg=await dpFirst(db,'SELECT * FROM monitor_settings WHERE id=?','owner')||{email_enabled:1,roads:'["80","50","88","89","267"]'};if(!cfg.email_enabled)return {state:'paused',accepted:0};
 const token=crypto.randomUUID();await dpRun(db,"INSERT INTO monitor_locks(name,token,expires) VALUES('email',?,?) ON CONFLICT(name) DO UPDATE SET token=excluded.token,expires=excluded.expires WHERE monitor_locks.expires<?",token,now+180000,now);
 if((await dpFirst(db,"SELECT token FROM monitor_locks WHERE name='email'"))?.token!==token)return {state:'already_sending',accepted:0};
 let accepted=0,deferred=false,attempts=0;
 try{
  const targets=await deliveryTargets(env,cfg),byId=new Map(targets.map(t=>[t.id,t]));await dpPrepare(env,targets,now);
  const budget=await emailBudget(db,now);
  const pending=await dpRows(db,"SELECT o.* FROM email_outbox o LEFT JOIN subscribers s ON s.id=o.subscriber_id WHERE o.state IN ('queued','retry') AND o.next_attempt<=? AND (o.attempts>0 OR o.first_attempt IS NOT NULL OR o.event_id='test' OR o.event_id LIKE 'digest:%') ORDER BY CASE WHEN o.id LIKE 'digest-urgent-%' THEN 0 ELSE 1 END,COALESCE(s.last_delivered,''),o.created,o.id LIMIT 50",now);
  for(const item of pending){
   const target=byId.get(item.subscriber_id);if(!target)continue;
   const fresh=await dpFirst(db,'SELECT version,email,enabled FROM subscribers WHERE id=?',target.id);if(fresh&&(fresh.version!==target.version||fresh.email!==target.email||fresh.enabled!==target.enabled)){if(item.attempts)await dpRun(db,"UPDATE email_outbox SET state='review',error=? WHERE id=?",'Subscription changed during delivery; frozen attempted message held for review',item.id);continue}
   const first=item.first_attempt?Date.parse(item.first_attempt):now;
   if(now-first>23*3600000){await dpRun(db,"UPDATE email_outbox SET state='review',error=? WHERE id=?",'Retry window expired; delivery requires review to avoid a duplicate.',item.id);continue}
   if(item.event_id!=='test'){
    const members=dpMembers(item);let allowed=!!target.enabled,quiet=false;
    const ids=members.length?members:[item.id],rows=await dpMemberRows(db,ids);if(rows.length!==ids.length)allowed=false;
    for(const row of rows){const d=dpNoticeDecision(row,target,now);if(!d.selected)allowed=false;if(d.reason==='quiet')quiet=true}
    if(!allowed){await dpRun(db,'UPDATE email_outbox SET state=?,error=? WHERE id=?',item.attempts?'review':quiet?'quiet':'cancelled',quiet?'Resort quiet hours; frozen attempted message held rather than replayed after closing':'Preferences changed; frozen attempted message held rather than reshaped',item.id);continue}
   }
   if(!item.attempts){if(budget.usedLast24Hours>=DP_POLICY.dailyLimit||budget.usedLast31Days>=DP_POLICY.monthlyLimit||(item.id.startsWith('digest-routine-')&&budget.routineUsedLast24Hours>=DP_POLICY.routineDailyLimit)){deferred=true;continue}}
   const payload=item.payload?JSON.parse(item.payload):dpPayload(env,await dpEvent(db,item),target);
   if(item.attempts&&!payload.to.some(address=>String(address).toLowerCase()===target.email.toLowerCase())){await dpRun(db,"UPDATE email_outbox SET state='review',error=? WHERE id=?",'Verified account email changed; frozen attempted message will not be resent to the old address',item.id);continue}
   await dpRun(db,"UPDATE email_outbox SET payload=?,state='retry',attempts=attempts+1,first_attempt=COALESCE(first_attempt,?),next_attempt=? WHERE id=?",JSON.stringify(payload),new Date(first).toISOString(),now+Math.min(3600000,60000*Math.pow(2,Math.min(item.attempts,6))),item.id);attempts++;if(!item.attempts){budget.usedLast24Hours++;budget.usedLast31Days++;if(item.id.startsWith('digest-routine-'))budget.routineUsedLast24Hours++}
   try{
    const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'tahoe-alert/'+item.id},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)}),d=await r.json().catch(()=>({}));
    if(!r.ok||!d.id){const review=r.status===409||(r.status>=400&&r.status<500&&r.status!==429);await dpRun(db,'UPDATE email_outbox SET state=?,error=? WHERE id=?',review?'review':'retry','Email provider returned '+r.status,item.id);if(r.status===429)break;continue}
    await db.batch([db.prepare("UPDATE email_outbox SET state='accepted',provider_id=?,error=NULL WHERE id=?").bind(String(d.id),item.id),...dpMembers(item).map(member=>db.prepare("UPDATE email_outbox SET state='included',provider_id=?,error=NULL WHERE id=? AND state='bundled'").bind(String(d.id),member)),db.prepare('UPDATE subscribers SET last_delivered=? WHERE id=?').bind(new Date(now).toISOString(),target.id)]);accepted++;
   }catch{await dpRun(db,"UPDATE email_outbox SET error=? WHERE id=?",'Delivery result uncertain; retry uses the same provider idempotency key.',item.id)}
   if(attempts>=5)break;
  }
  return {state:deferred?'budget_deferred':'ready',accepted,budget};
 }finally{await dpRun(db,"DELETE FROM monitor_locks WHERE name='email' AND token=?",token)}
}
