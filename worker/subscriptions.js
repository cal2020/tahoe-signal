import {CORRIDOR_NAMES} from './road-snapshot.js';
import {RESORTS} from './resorts.js';
import {emailDeliveryReady,monitorServiceAuthorized} from './scheduler.js';
import {d1CanSpend} from './d1-budget.js';
const SS_ROADS=Object.keys(CORRIDOR_NAMES);
const ssRun=(db,q,...args)=>db.prepare(q).bind(...args).run();
const ssFirst=(db,q,...args)=>db.prepare(q).bind(...args).first();
const ssRows=async(db,q,...args)=>(await db.prepare(q).bind(...args).all()).results||[];
const ssJSON=(d,status=200,headers={})=>Response.json(d,{status,headers:{'Cache-Control':'private, no-store',...headers}});
const SS_COOKIE='tahoe_email_session';
export function emailSessionCookie(token=''){const expires=Number(token.split('.')[1]);const age=token&&Number.isFinite(expires)?Math.max(0,Math.floor((expires-Date.now())/1000)):0;return SS_COOKIE+'='+token+'; Path=/api; Max-Age='+age+'; Secure; HttpOnly; SameSite=Lax'}
export function emailSessionFromCookie(request){if(request.headers.get('X-Tahoe-Ignore-Session')==='1')return null;const token=(request.headers.get('Cookie')||'').split(/;\s*/).find(v=>v.startsWith(SS_COOKIE+'='))?.slice(SS_COOKIE.length+1);return /^(?:owner|person-[a-f0-9]{64})\.\d{13}\.[a-f0-9]{64}$/.test(token||'')?token:null}

// Email alerts are a premium feature: the email provider's allowance is small
// and shared with other projects. Unless EMAIL_ALERTS_ACCESS is "open", only
// the owner, the addresses listed in PREMIUM_EMAILS and people who subscribed
// before email became premium may use email. On-screen watches and phone notifications stay free.
export const emailAlertsOpen=env=>env?.EMAIL_ALERTS_ACCESS==='open';
export function premiumEmail(env,email){
 const address=String(email||'').trim().toLowerCase();if(!address)return false;
 if([env?.ALERT_OWNER_EMAIL,env?.ALERT_TO_EMAIL].some(owner=>typeof owner==='string'&&owner.trim().toLowerCase()===address))return true;
 return String(env?.PREMIUM_EMAILS||'').toLowerCase().split(/[\s,;]+/).includes(address);
}
// Email became premium at this moment. Subscriptions started before it keep email.
// Later ones have it only while their address is listed, so taking an address
// off PREMIUM_EMAILS stops its emails; its choices stay saved.
export const EMAIL_PREMIUM_SINCE=Date.parse('2026-12-27T00:00:00Z');
const subscribedBeforePremium=s=>s.id==='owner'||!(Date.parse(s.created)>=EMAIL_PREMIUM_SINCE);
// A subscriber row at version 0 is only a pending request; it has never subscribed.
export const mayUseEmailAlerts=(env,email,subscriber)=>emailAlertsOpen(env)||premiumEmail(env,email)||(!!subscriber&&subscriber.version>0&&subscribedBeforePremium(subscriber));
export const emailAlertsMode=env=>emailAlertsOpen(env)?'open':'premium';
export const subscriptionDefaults=()=>({roads:[],resorts:{},cadenceMinutes:30,verbosity:'standard',urgentRoads:true,quietResorts:true,hours:{start:'06:00',end:'16:00'}});
export function validatePreferences(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Choose alert preferences');
 const p=subscriptionDefaults();
 if(!Array.isArray(value.roads)||value.roads.length>SS_ROADS.length||value.roads.some(r=>!SS_ROADS.includes(r)))throw Error('Invalid highway selection');
 p.roads=[...new Set(value.roads)];
 if(!value.resorts||typeof value.resorts!=='object'||Array.isArray(value.resorts)||Object.keys(value.resorts).some(id=>!Object.hasOwn(RESORTS,id)))throw Error('Invalid resort selection');
 for(const [id,r]of Object.entries(value.resorts)){
  if(!r||typeof r!=='object')throw Error('Invalid resort preferences');
  if(r.lifts!=='all'&&(!Array.isArray(r.lifts)||r.lifts.length>100||r.lifts.some(id=>typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(id))))throw Error('Invalid lift selection');
  for(const k of ['access','parking','operations'])if(typeof r[k]!=='boolean')throw Error('Invalid resort category');
  p.resorts[id]={lifts:r.lifts==='all'?'all':[...new Set(r.lifts)],access:r.access,parking:r.parking,operations:r.operations};
 }
 if(![30,60,180,1440].includes(value.cadenceMinutes))throw Error('Choose a supported digest frequency');
 p.cadenceMinutes=value.cadenceMinutes;
 if(value.verbosity!==undefined&&!['brief','standard','full'].includes(value.verbosity))throw Error('Choose a supported email detail level');
 p.verbosity=value.verbosity??'full';
 for(const k of ['urgentRoads','quietResorts']){if(typeof value[k]!=='boolean')throw Error('Invalid delivery preference');p[k]=value[k]}
 if(!value.hours||typeof value.hours.start!=='string'||typeof value.hours.end!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value.hours.start)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value.hours.end)||value.hours.start>=value.hours.end)throw Error('Choose daytime resort alert hours');
 p.hours={start:value.hours.start,end:value.hours.end};return p;
}
export function hasSelections(p){return p.roads.length||Object.values(p.resorts).some(r=>r.lifts==='all'||r.lifts.length||r.access||r.parking||r.operations)}
export function legacyPreferences(cfg){
 const p=subscriptionDefaults();p.roads=JSON.parse(cfg.roads||'[]');const kinds=JSON.parse(cfg.resort_kinds||'["lifts","access","parking"]');
 for(const id of JSON.parse(cfg.resorts||'["heavenly","kirkwood","palisades","northstar"]'))if(RESORTS[id])p.resorts[id]={lifts:kinds.includes('lifts')?'all':[],access:kinds.includes('access'),parking:kinds.includes('parking'),operations:kinds.includes('operations')};return p;
}
export function pacificParts(value){return Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]))}
export function resortWindowOpen(p,value=Date.now()){
 if(!p.quietResorts)return true;const t=pacificParts(value),clock=t.hour+':'+t.minute;return clock>=p.hours.start&&clock<p.hours.end;
}
function ssSameDay(a,b){const x=pacificParts(a),y=pacificParts(b);return x.year===y.year&&x.month===y.month&&x.day===y.day}
// Only what an alert shows counts; a resort rewording a status that still reads the same is not a change.
const shown=l=>l&&{status:l.status,openTime:l.openTime,closeTime:l.closeTime};
export function selectedLiftChanges(event,choice){
 let next,old;try{next=JSON.parse(event.report).lifts||[];old=JSON.parse(event.old_report||'{"lifts":[]}').lifts||[]}catch{return []}
 const before=new Map(old.map(l=>[l.id,l])),after=new Map(next.map(l=>[l.id,l]));
 return [...new Set([...before.keys(),...after.keys()])].filter(id=>!before.get(id)?.sourceConflict&&!after.get(id)?.sourceConflict&&(choice==='all'||choice.includes(id))&&JSON.stringify(shown(before.get(id)))!==JSON.stringify(shown(after.get(id))));
}
export function eventDecision(p,event,now=Date.now()){
 if(!event)return {selected:false,reason:'removed'};
 if(SS_ROADS.includes(event.road))return {selected:p.roads.includes(event.road)&&event.kind!=='rewording',reason:'selection'};
 if(!event.road.startsWith('resort:'))return {selected:false,reason:'selection'};
 const r=p.resorts[event.road.split(':')[1]];if(!r)return {selected:false,reason:'selection'};
 let selected=event.kind==='lift-change'?selectedLiftChanges(event,r.lifts).length>0:event.new_status.split(',').some(k=>k==='lifts'?r.lifts==='all':r[k]===true);
 if(!selected)return {selected:false,reason:'selection'};
 if(p.quietResorts&&(!resortWindowOpen(p,now)||!resortWindowOpen(p,event.time)||!ssSameDay(now,event.time)))return {selected:false,reason:'quiet'};
 return {selected:true,reason:'selected'};
}
export function filterEventForSubscriber(event,p){
 if(event.kind!=='lift-change')return event;
 const choice=p.resorts[event.road.split(':')[1]]?.lifts;if(choice==='all')return event;
 const filter=raw=>{let d=JSON.parse(raw||'{"lifts":[]}');d.lifts=(d.lifts||[]).filter(l=>choice?.includes(l.id));return JSON.stringify(d)};
 return {...event,report:filter(event.report),old_report:filter(event.old_report)};
}
export async function deliveryTargets(env,cfg,now=Date.now()){
 const records=await ssRows(env.DB,`SELECT d.subscriber_id AS target_id,d.last_prepared,s.*,
 EXISTS(SELECT 1 FROM (SELECT event_id,id FROM email_outbox WHERE subscriber_id=d.subscriber_id AND state='queued' AND next_attempt<=? ORDER BY next_attempt LIMIT 40) o LEFT JOIN road_events e ON e.id=o.event_id WHERE o.id LIKE 'digest-urgent-%' OR (e.road IN (${SS_ROADS.map(()=>'?').join(',')}) AND e.old_status<>e.new_status)) AS urgent_work
 FROM (SELECT * FROM delivery_schedule WHERE next_prepare IS NOT NULL AND next_prepare<=? ORDER BY last_prepared,subscriber_id LIMIT 16) d LEFT JOIN subscribers s ON s.id=d.subscriber_id ORDER BY d.last_prepared,d.subscriber_id`,now,...SS_ROADS,now);
 // One priority slot keeps urgent roads moving. Three fair slots guarantee
 // progress even while another recipient receives continuous urgent changes.
 const priority=records.find(r=>r.urgent_work),chosen=priority?[priority,...records.filter(r=>r!==priority)].slice(0,4):records.slice(0,4);
 return chosen.map(row=>{const id=row.target_id,record=row.id?row:id==='owner'?{id,email:env.ALERT_TO_EMAIL||'',enabled:cfg.email_enabled,preferences:JSON.stringify(legacyPreferences(cfg)),version:0,created:'legacy',updated:cfg.updated,last_delivered:null}:{id,email:'',enabled:0,preferences:JSON.stringify(subscriptionDefaults()),version:0};return {...record,allowed:mayUseEmailAlerts(env,record.email,{...record,version:1}),preferences:JSON.parse(record.preferences)}});
}
async function ssHash(s){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,'0')).join('')}
export async function signEmailAccess(env,value){
 if(!env.MONITOR_SERVICE_TOKEN)throw Error('Email access is not configured');
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.MONITOR_SERVICE_TOKEN),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(value))),n=>n.toString(16).padStart(2,'0')).join('');
}
export function equalEmailSignature(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0}
export async function emailManagementToken(env,target,expires=Date.now()+30*86400000){
 if(!env.MONITOR_SERVICE_TOKEN)return null;
 const value=target.id+'.'+expires;
 return value+'.'+await signEmailAccess(env,'manage:'+value+':'+target.email.toLowerCase());
}
async function ssIdentity(request,env){
 const bearer=request.headers.get('Authorization');
 if(bearer&&!monitorServiceAuthorized(request,env)){
  const match=bearer.match(/^Bearer ((?:owner|person-[a-f0-9]{64}))\.(\d{13})\.([a-f0-9]{64})$/);
  if(!match||Number(match[2])<=Date.now()||Number(match[2])>Date.now()+31*86400000)return null;
  const record=await ssFirst(env.DB,'SELECT * FROM subscribers WHERE id=?',match[1]);
  if(!record||!equalEmailSignature(match[3],await signEmailAccess(env,'manage:'+match[1]+'.'+match[2]+':'+record.email.toLowerCase())))return null;
  return {id:record.id,key:record.user_key,email:record.email};
 }
 if(request.headers.get('X-Tahoe-Email-Only')==='1')return null;
 const user=request.headers.get('oai-authenticated-user-id'),email=request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
 if(!user||user.length>300||!email||email.length>254||!/^\S+@\S+\.\S+$/.test(email))return null;
 const key='person-'+await ssHash(user),bound=await ssFirst(env.DB,'SELECT id FROM subscribers WHERE user_key=?',key);if(bound)return {id:bound.id,key,email};const byEmail=await ssFirst(env.DB,'SELECT id FROM subscribers WHERE email=? ORDER BY enabled DESC,created LIMIT 1',email);if(byEmail)return {id:byEmail.id,key,email};const owner=await ssFirst(env.DB,'SELECT user_key FROM subscribers WHERE id=?','owner');return {id:email===env.ALERT_TO_EMAIL?.toLowerCase()&&(!owner?.user_key||owner.user_key===key)?'owner':key,key,email};
}
export async function subscriptionAPI(request,env,cfg){
 const user=await ssIdentity(request,env);
 if(!user)return request.method==='GET'&&!request.headers.has('Authorization')?ssJSON({signedIn:false,emailAlerts:emailAlertsMode(env)}):ssJSON({error:'This email link has expired or is invalid. Request a new settings link.'},401,{'Set-Cookie':emailSessionCookie()});
 const db=env.DB,prior=await ssFirst(db,'SELECT * FROM subscribers WHERE id=?',user.id),legacy=user.id==='owner',allowed=legacy||mayUseEmailAlerts(env,user.email,prior);
 if(request.method==='GET'){
  const prefs=prior?JSON.parse(prior.preferences):legacy?legacyPreferences(cfg):subscriptionDefaults();
  let browserHeaders={};const origin=request.headers.get('Origin');if(prior&&prior.email.toLowerCase()===user.email.toLowerCase()&&(!origin||origin===new URL(request.url).origin)){const bearer=request.headers.get('Authorization');const validToken=bearer?.match(/^Bearer ((?:owner|person-[a-f0-9]{64})\.\d{13}\.[a-f0-9]{64})$/)?.[1];const token=validToken||await emailManagementToken(env,prior);if(token)browserHeaders={'Set-Cookie':emailSessionCookie(token)}}
  return ssJSON({signedIn:true,emailAlerts:emailAlertsMode(env),premium:allowed,accessEnded:!!prior&&prior.version>0&&!allowed,email:prior?.email||user.email,accountEmail:user.email,emailChangePending:!!prior&&prior.email!==user.email,subscribed:prior?!!prior.enabled&&allowed:legacy&&!!cfg.email_enabled,existing:(!!prior&&prior.version>0)||legacy,saved:!!prior,version:prior?.version||0,preferences:prefs,delivery:{resortWindowOpen:resortWindowOpen(prefs),timezone:'America/Los_Angeles',counts:[],countsAvailable:false,lastDelivered:prior?.last_delivered||null},serviceEmailEnabled:!!cfg.email_enabled,deliveryReady:!!(cfg.email_enabled&&emailDeliveryReady(env))},200,browserHeaders);
 }
 if(request.method!=='POST')return ssJSON({error:'Method not allowed'},405);
 const origin=request.headers.get('Origin');if(origin&&origin!==new URL(request.url).origin&&!(origin==='https://cal2020.github.io'&&request.headers.has('Authorization')))return ssJSON({error:'Cross-origin write denied'},403);
 let body;try{const raw=await request.text();if(raw.length>32768)throw Error();body=JSON.parse(raw)}catch{return ssJSON({error:'Invalid preferences'},400)}
 if(typeof body.enabled!=='boolean'||!Number.isInteger(body.version)||body.version<0)return ssJSON({error:'Invalid subscription update'},400);
 if(body.version!==(prior?.version||0))return ssJSON({error:'Preferences changed in another tab. Reload and try again.'},409);
 // Starting or resuming email is premium. Anyone who has subscribed can still pause.
 if(!allowed&&(body.enabled||!prior||prior.version===0))return ssJSON({error:'Email alerts are a premium feature, and this address does not have them. On-screen watches and phone notifications are free.',code:'PREMIUM_REQUIRED'},403);
 if(((!prior&&!legacy)||prior?.version===0)&&body.consent!==true)return ssJSON({error:'Confirm you want email updates'},400);
 let prefs;try{prefs=validatePreferences(body.preferences);if(body.enabled&&!hasSelections(prefs))throw Error('Choose at least one highway, resort category or lift')}catch(e){return ssJSON({error:e.message},400)}
 const now=new Date().toISOString(),last=await ssFirst(db,'SELECT COALESCE(MAX(rowid),0) n FROM road_events');let result;
 if(prior)result=await ssRun(db,'UPDATE subscribers SET user_key=?,email=?,enabled=?,preferences=?,updated=?,cursor=?,created=CASE WHEN version=0 THEN ? ELSE created END,version=version+1 WHERE id=? AND version=?',user.key,user.email,+body.enabled,JSON.stringify(prefs),now,last.n,now,user.id,body.version);
 else{const last=await ssFirst(db,'SELECT COALESCE(MAX(rowid),0) n FROM road_events');result=await ssRun(db,'INSERT OR IGNORE INTO subscribers(id,user_key,email,enabled,preferences,cursor,created,updated,version) VALUES(?,?,?,?,?,?,?,?,1)',user.id,user.key,user.email,+body.enabled,JSON.stringify(prefs),last.n,now,now)}
 if(result.meta?.changes!==1)return ssJSON({error:'Preferences changed in another tab. Reload and try again.'},409);
 await db.batch([
  db.prepare("UPDATE email_outbox SET next_attempt=0 WHERE subscriber_id=? AND state='queued' AND attempts=0").bind(user.id),
  db.prepare("UPDATE email_outbox SET state='review',error=? WHERE subscriber_id=? AND state IN ('queued','retry') AND attempts>0").bind('Subscription changed; frozen attempted message held for review',user.id),
  db.prepare("INSERT INTO delivery_schedule(subscriber_id,last_prepared,next_prepare) VALUES(?,0,(SELECT MIN(next_attempt) FROM email_outbox WHERE subscriber_id=? AND state IN ('queued','retry'))) ON CONFLICT(subscriber_id) DO UPDATE SET next_prepare=excluded.next_prepare").bind(user.id,user.id)
 ]);
 return subscriptionAPI(new Request(request.url,{headers:request.headers}),env,cfg);
}
export async function queueSubscriberEvents(env,cfg,now=Date.now()){
 const db=env.DB;if(!d1CanSpend(db,3,2))return {state:'work_deferred',subscribers:0};
 // Only subscribers behind the immutable event log need work. Round-robin is
 // durable, and all notification inserts plus cursor advances commit together.
 const targets=await ssRows(db,'SELECT * FROM subscribers WHERE enabled=1 AND cursor<(SELECT COALESCE(MAX(rowid),0) FROM road_events) ORDER BY COALESCE(last_scanned,created),id LIMIT 4');
 if(!targets.length)return {state:'idle',subscribers:0};
 const pages=await db.batch(targets.map(t=>db.prepare('SELECT rowid sequence,* FROM road_events WHERE rowid>? ORDER BY rowid LIMIT 50').bind(t.cursor))),statements=[];
 for(let i=0;i<targets.length;i++){
  const t=targets[i],events=pages[i].results||[],p=JSON.parse(t.preferences);let wake=false;
  // An address without email alerts moves past these changes, so none pile up for later.
  if(mayUseEmailAlerts(env,t.email,{...t,version:1}))for(const e of events){if(!['change','lift-change','operations-post','nv-closure-notice'].includes(e.kind))continue;const decision=eventDecision(p,e,now);if(!decision.selected&&decision.reason!=='quiet')continue;if(decision.selected)wake=true;
   const id=t.id==='owner'?e.id:'notice-'+await ssHash(t.id+'\n'+e.id);
   statements.push(db.prepare('INSERT OR IGNORE INTO email_outbox(id,event_id,payload,state,created,subscriber_id) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM subscribers WHERE id=? AND version=? AND enabled=1)').bind(id,e.id,'',decision.selected?'queued':'quiet',e.time,t.id,t.id,t.version));
  }
  if(wake)statements.push(db.prepare('INSERT INTO delivery_schedule(subscriber_id,last_prepared,next_prepare) VALUES(?,0,0) ON CONFLICT(subscriber_id) DO UPDATE SET next_prepare=0').bind(t.id));
  statements.push(db.prepare('UPDATE subscribers SET cursor=MAX(cursor,?),last_scanned=? WHERE id=? AND version=? AND enabled=1').bind(events.at(-1)?.sequence||t.cursor,new Date(now).toISOString(),t.id,t.version));
 }
 await db.batch(statements);return {state:'ready',subscribers:targets.length};
}
export async function unsubscribeToken(env,id){
 if(!env.MONITOR_SERVICE_TOKEN)return null;
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.MONITOR_SERVICE_TOKEN),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const signature=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('unsubscribe:'+id))),n=>n.toString(16).padStart(2,'0')).join('');return id+'.'+signature;
}
export async function unsubscribeAPI(request,env,cfg){
 let token;if(request.method==='GET')token=new URL(request.url).searchParams.get('token');else if(request.method==='POST'){try{token=(await request.json()).token}catch{return ssJSON({error:'Invalid unsubscribe link'},400)}}else return ssJSON({error:'Method not allowed'},405);
 const match=String(token||'').match(/^(owner|person-[a-f0-9]{64})\.([a-f0-9]{64})$/);if(!match||!env.MONITOR_SERVICE_TOKEN)return ssJSON({error:'Invalid unsubscribe link'},400);
 const expected=await unsubscribeToken(env,match[1]);let diff=0;for(let i=0;i<expected.length;i++)diff|=expected.charCodeAt(i)^String(token).charCodeAt(i);if(diff)return ssJSON({error:'Invalid unsubscribe link'},400);
 const prior=await ssFirst(env.DB,'SELECT * FROM subscribers WHERE id=?',match[1]);if(!prior&&match[1]!=='owner')return ssJSON({error:'Invalid unsubscribe link'},400);
 if(request.method==='POST'){
  const now=new Date().toISOString();
  if(prior)await ssRun(env.DB,'UPDATE subscribers SET enabled=0,version=version+1,updated=? WHERE id=? AND enabled<>0',now,match[1]);
  else{const last=await ssFirst(env.DB,'SELECT COALESCE(MAX(rowid),0) n FROM road_events');await ssRun(env.DB,'INSERT OR IGNORE INTO subscribers(id,email,enabled,preferences,cursor,created,updated,version) VALUES(?,?,0,?,?,?,?,1)','owner',env.ALERT_TO_EMAIL,JSON.stringify(legacyPreferences(cfg)),last.n,now,now)}
 }
 return ssJSON({valid:true,paused:request.method==='POST'||prior?.enabled===0});
}
