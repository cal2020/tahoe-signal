import {RESORTS} from './resorts.js';
const SS_ROADS=['80','50','88','89','267'];
const ssRun=(db,q,...args)=>db.prepare(q).bind(...args).run();
const ssFirst=(db,q,...args)=>db.prepare(q).bind(...args).first();
const ssRows=async(db,q,...args)=>(await db.prepare(q).bind(...args).all()).results||[];
const ssJSON=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'private, no-store'}});
export const subscriptionDefaults=()=>({roads:[],resorts:{},cadenceMinutes:30,urgentRoads:true,quietResorts:true,hours:{start:'06:00',end:'16:00'}});
export function validatePreferences(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Choose alert preferences');
 const p=subscriptionDefaults();
 if(!Array.isArray(value.roads)||value.roads.length>5||value.roads.some(r=>!SS_ROADS.includes(r)))throw Error('Invalid highway selection');
 p.roads=[...new Set(value.roads)];
 if(!value.resorts||typeof value.resorts!=='object'||Array.isArray(value.resorts)||Object.keys(value.resorts).some(id=>!Object.hasOwn(RESORTS,id)))throw Error('Invalid resort selection');
 for(const [id,r]of Object.entries(value.resorts)){
  if(!r||typeof r!=='object')throw Error('Invalid resort preferences');
  if(r.lifts!=='all'&&(!Array.isArray(r.lifts)||r.lifts.length>100||r.lifts.some(id=>typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(id))))throw Error('Invalid lift selection');
  for(const k of ['access','parking','operations'])if(typeof r[k]!=='boolean')throw Error('Invalid resort category');
  p.resorts[id]={lifts:r.lifts==='all'?'all':[...new Set(r.lifts)],access:r.access,parking:r.parking,operations:r.operations};
 }
 if(![30,60,180].includes(value.cadenceMinutes))throw Error('Choose a supported digest frequency');
 p.cadenceMinutes=value.cadenceMinutes;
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
export function selectedLiftChanges(event,choice){
 let next,old;try{next=JSON.parse(event.report).lifts||[];old=JSON.parse(event.old_report||'{"lifts":[]}').lifts||[]}catch{return []}
 const before=new Map(old.map(l=>[l.id,l])),after=new Map(next.map(l=>[l.id,l]));
 return [...new Set([...before.keys(),...after.keys()])].filter(id=>(choice==='all'||choice.includes(id))&&JSON.stringify(before.get(id))!==JSON.stringify(after.get(id)));
}
export function eventDecision(p,event,now=Date.now()){
 if(!event)return {selected:false,reason:'removed'};
 if(SS_ROADS.includes(event.road))return {selected:p.roads.includes(event.road),reason:'selection'};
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
export async function deliveryTargets(env,cfg){
 const records=await ssRows(env.DB,"SELECT s.* FROM subscribers s WHERE EXISTS(SELECT 1 FROM email_outbox o WHERE o.subscriber_id=s.id AND o.state IN ('queued','retry')) ORDER BY COALESCE(last_delivered,created),id LIMIT 50");
 if(!records.some(r=>r.id==='owner')){const owner=await ssFirst(env.DB,'SELECT * FROM subscribers WHERE id=?','owner');if(owner)records.unshift(owner)}
 if(!records.some(r=>r.id==='owner'))records.unshift({id:'owner',email:env.ALERT_TO_EMAIL||'',enabled:cfg.email_enabled,preferences:JSON.stringify(legacyPreferences(cfg)),version:0,created:'legacy',updated:cfg.updated,last_delivered:null});
 return records.map(r=>({...r,preferences:JSON.parse(r.preferences)}));
}
async function ssHash(s){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,'0')).join('')}
async function ssIdentity(request,env){
 const user=request.headers.get('oai-authenticated-user-id'),email=request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
 if(!user||user.length>300||!email||email.length>254||!/^\S+@\S+\.\S+$/.test(email))return null;
 const key='person-'+await ssHash(user),bound=await ssFirst(env.DB,'SELECT id FROM subscribers WHERE user_key=?',key);if(bound)return {id:bound.id,key,email};const owner=await ssFirst(env.DB,'SELECT user_key FROM subscribers WHERE id=?','owner');return {id:email===env.ALERT_TO_EMAIL?.toLowerCase()&&(!owner?.user_key||owner.user_key===key)?'owner':key,key,email};
}
export async function subscriptionAPI(request,env,cfg){
 const user=await ssIdentity(request,env);
 if(!user)return request.method==='GET'?ssJSON({signedIn:false,signInUrl:'/signin-with-chatgpt?return_to=%2F%23alerts'}):ssJSON({error:'Sign in to manage your own email alerts'},401);
 const db=env.DB,prior=await ssFirst(db,'SELECT * FROM subscribers WHERE id=?',user.id),legacy=user.id==='owner';
 if(request.method==='GET'){
  const prefs=prior?JSON.parse(prior.preferences):legacy?legacyPreferences(cfg):subscriptionDefaults();
  const counts=await ssRows(db,'SELECT state,COUNT(*) count FROM email_outbox WHERE subscriber_id=? GROUP BY state',user.id);
  return ssJSON({signedIn:true,email:prior?.email||user.email,accountEmail:user.email,emailChangePending:!!prior&&prior.email!==user.email,subscribed:prior?!!prior.enabled:legacy&&!!cfg.email_enabled,existing:!!prior||legacy,saved:!!prior,version:prior?.version||0,preferences:prefs,delivery:{resortWindowOpen:resortWindowOpen(prefs),timezone:'America/Los_Angeles',counts,lastDelivered:prior?.last_delivered||null},serviceEmailEnabled:!!cfg.email_enabled,deliveryReady:!!(cfg.email_enabled&&env.RESEND_API_KEY&&env.ALERT_FROM_EMAIL)});
 }
 if(request.method!=='POST')return ssJSON({error:'Method not allowed'},405);
 const origin=request.headers.get('Origin');if(origin&&origin!==new URL(request.url).origin)return ssJSON({error:'Cross-origin write denied'},403);
 let body;try{const raw=await request.text();if(raw.length>32768)throw Error();body=JSON.parse(raw)}catch{return ssJSON({error:'Invalid preferences'},400)}
 if(typeof body.enabled!=='boolean'||!Number.isInteger(body.version)||body.version<0)return ssJSON({error:'Invalid subscription update'},400);
 if(body.version!==(prior?.version||0))return ssJSON({error:'Preferences changed in another tab. Reload and try again.'},409);
 if(!prior&&!legacy&&body.consent!==true)return ssJSON({error:'Confirm you want email updates'},400);
 let prefs;try{prefs=validatePreferences(body.preferences);if(body.enabled&&!hasSelections(prefs))throw Error('Choose at least one highway, resort category or lift')}catch(e){return ssJSON({error:e.message},400)}
 const now=new Date().toISOString(),last=await ssFirst(db,'SELECT COALESCE(MAX(rowid),0) n FROM road_events');let result;
 if(prior)result=await ssRun(db,'UPDATE subscribers SET user_key=?,email=?,enabled=?,preferences=?,updated=?,cursor=?,version=version+1 WHERE id=? AND version=?',user.key,user.email,+body.enabled,JSON.stringify(prefs),now,last.n,user.id,body.version);
 else{const last=await ssFirst(db,'SELECT COALESCE(MAX(rowid),0) n FROM road_events');result=await ssRun(db,'INSERT OR IGNORE INTO subscribers(id,user_key,email,enabled,preferences,cursor,created,updated,version) VALUES(?,?,?,?,?,?,?,?,1)',user.id,user.key,user.email,+body.enabled,JSON.stringify(prefs),last.n,now,now)}
 if(result.meta?.changes!==1)return ssJSON({error:'Preferences changed in another tab. Reload and try again.'},409);
 return subscriptionAPI(new Request(request.url,{headers:request.headers}),env,cfg);
}
export async function queueSubscriberEvents(env,cfg,now=Date.now()){
 // Bounded round-robin fanout: advance cursors only after notification rows are durable.
 const db=env.DB,targets=await ssRows(db,'SELECT * FROM subscribers WHERE enabled=1 ORDER BY COALESCE(last_scanned,created),id LIMIT 10');
 for(const t of targets){
  const events=await ssRows(db,'SELECT rowid sequence,* FROM road_events WHERE rowid>? ORDER BY rowid LIMIT 50',t.cursor),p=JSON.parse(t.preferences);let statements=[];
  for(const e of events){if(!['change','lift-change','operations-post'].includes(e.kind))continue;const decision=eventDecision(p,e,now);if(!decision.selected&&decision.reason!=='quiet')continue;
   const id=t.id==='owner'?e.id:'notice-'+await ssHash(t.id+'\n'+e.id);
   statements.push(db.prepare('INSERT OR IGNORE INTO email_outbox(id,event_id,payload,state,created,subscriber_id) VALUES(?,?,?,?,?,?)').bind(id,e.id,'',decision.selected?'queued':'quiet',e.time,t.id));
  }
  for(let i=0;i<statements.length;i+=40)await db.batch(statements.slice(i,i+40));
  // INSERT OR IGNORE makes retry after an interrupted page harmless. Advance only
  // after the entire page is durable, so interrupted batches cannot lose events.
  await ssRun(db,'UPDATE subscribers SET cursor=?,last_scanned=? WHERE id=? AND version=?',events.at(-1)?.sequence||t.cursor,new Date(now).toISOString(),t.id,t.version);
 }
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
