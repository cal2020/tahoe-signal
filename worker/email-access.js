import {signEmailAccess,equalEmailSignature,emailManagementToken,validatePreferences,subscriptionDefaults,hasSelections,legacyPreferences,subscriptionAPI,emailSessionCookie,mayUseEmailAlerts,emailAlertsOpen} from './subscriptions.js';
const EA_PUBLIC='https://tahoe-signal.escape4242.chatgpt.site/';
const eaJSON=(value,status=200,headers={})=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',...headers}});
const eaFirst=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
export async function emailAccessAPI(request,env,flush){
 const url=new URL(request.url),origin=request.headers.get('Origin');
 if(origin&&![url.origin,'https://cal2020.github.io'].includes(origin))return eaJSON({error:'Cross-origin write denied'},403);
 if(request.method!=='POST')return eaJSON({error:'Use the confirmation button to continue'},405);
 if(!env.MONITOR_SERVICE_TOKEN)return eaJSON({error:'Email access is not configured'},503);
 let body;try{const reader=request.body?.getReader(),chunks=[];let size=0;if(reader)while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>32768){await reader.cancel();throw Error()}chunks.push(part.value)}const bytes=new Uint8Array(size);let offset=0;for(const part of chunks){bytes.set(part,offset);offset+=part.byteLength}body=JSON.parse(new TextDecoder().decode(bytes));if(!body||typeof body!=='object'||Array.isArray(body))throw Error()}catch{return eaJSON({error:'Invalid request'},400)}
 const db=env.DB,now=Date.now();
 if(url.pathname==='/api/email-access/confirm'){
  const match=String(body.token||'').match(/^([a-f0-9-]{36})\.([a-f0-9]{64})$/);if(!match)return eaJSON({error:'This link is invalid or expired. Request another email.'},400);
  const row=await eaFirst(db,'SELECT * FROM email_access_requests WHERE request_id=?',match[1]);
  if(!row||row.used||row.expires<=now||!equalEmailSignature(match[2],await signEmailAccess(env,'confirm:'+row.request_id+':'+row.expires+':'+row.email)))return eaJSON({error:'This link was already used or has expired. Request another email.'},400);
  const subscriber=await eaFirst(db,'SELECT * FROM subscribers WHERE id=?',row.subscriber_id);if(!subscriber||subscriber.email!==row.email)return eaJSON({error:'This link is no longer valid. Request another email.'},400);
  const active="EXISTS(SELECT 1 FROM email_access_requests WHERE request_id=? AND used=0 AND expires>?)";
  // A request made before email became premium confirms the address but starts no emails.
  const start=row.subscribe&&mayUseEmailAlerts(env,row.email,subscriber)?1:0;
  const result=await db.batch([
   db.prepare('UPDATE subscribers SET preferences=?,enabled=1,version=version+1,updated=?,created=?,cursor=(SELECT COALESCE(MAX(rowid),0) FROM road_events) WHERE id=? AND version=0 AND user_key IS NULL AND ?=1 AND '+active).bind(row.preferences,new Date(now).toISOString(),new Date(now).toISOString(),subscriber.id,start,row.request_id,now),
   db.prepare('UPDATE email_access_requests SET used=1 WHERE request_id=? AND used=0 AND expires>?').bind(row.request_id,now)
  ]);
  if(result[1].meta?.changes!==1)return eaJSON({error:'This link was already used. Request another email.'},400);
  const token=await emailManagementToken(env,subscriber),headers=new Headers({Authorization:'Bearer '+token});
  const cfg=await eaFirst(db,'SELECT * FROM monitor_settings WHERE id=?','owner')||{email_enabled:1};
  const response=await subscriptionAPI(new Request(url.origin+'/api/subscription',{headers}),env,cfg);
  return eaJSON({token,settings:await response.json(),message:subscriber.version===0&&start?'Email confirmed. Your selected alerts are enabled.':'Email confirmed. Your current settings are loaded; review and save any changes.'},200,(!origin||origin===url.origin)?{'Set-Cookie':emailSessionCookie(token)}:{});
 }
 if(url.pathname!=='/api/email-access/request')return eaJSON({error:'Not found'},404);
 const email=String(body.email||'').trim().toLowerCase(),requestId=String(body.requestId||'');
 if(email.length>254||!/^[^\s@<>"'`]+@[^\s@<>"'`]+\.[^\s@<>"'`]+$/.test(email)||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(requestId))return eaJSON({error:'Enter a valid email address'},400);
 let preferences=subscriptionDefaults();const subscribe=body.subscribe===true;
 if(subscribe){if(body.consent!==true)return eaJSON({error:'Confirm you want these email updates'},400);try{preferences=validatePreferences(body.preferences);if(!hasSelections(preferences))throw Error('Choose at least one highway, resort category or lift')}catch(e){return eaJSON({error:e.message},400)}}
 // One answer for every address, so the reply never shows who has email alerts.
 const generic=()=>eaJSON({requested:true,message:'If this address has email alerts and sending limits allow, your private email link will arrive shortly. Check spam too. Confirmation links expire after 24 hours. Repeated requests are limited.'},202);
 await db.prepare('DELETE FROM email_access_requests WHERE request_id IN (SELECT request_id FROM email_access_requests WHERE created<? ORDER BY created LIMIT 100)').bind(now-8*86400000).run();
 // Premium gate: an address without email alerts gets no link and no email, and uses none of the sending allowance.
 if(!mayUseEmailAlerts(env,email,await eaFirst(db,'SELECT id,version,created FROM subscribers WHERE email=? ORDER BY version DESC LIMIT 1',email)))return generic();
 let row=await eaFirst(db,'SELECT * FROM email_access_requests WHERE request_id=?',requestId);
 if(row&&(row.email!==email||row.used||row.expires<=now))return generic();
 if(!row){
  const prior=await eaFirst(db,'SELECT * FROM subscribers WHERE email=? ORDER BY enabled DESC,created LIMIT 1',email),hash=await signEmailAccess(env,'email:'+email),ipHash=await signEmailAccess(env,'ip:'+Math.floor(now/86400000)+':'+(request.headers.get('CF-Connecting-IP')||'unknown'));
  const legacyOwner=!prior&&email===env.ALERT_TO_EMAIL?.toLowerCase()&&!(await eaFirst(db,'SELECT id FROM subscribers WHERE id=?','owner'));
  const id=prior?.id||(legacyOwner?'owner':'person-'+hash),expires=now+86400000;
  await db.prepare(`INSERT OR IGNORE INTO email_access_requests(request_id,subscriber_id,email,email_hash,ip_hash,preferences,subscribe,created,expires) SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM email_access_requests WHERE email_hash=? AND created>?)=0 AND (SELECT COUNT(*) FROM email_access_requests WHERE email_hash=? AND created>?)<3 AND (SELECT COUNT(*) FROM email_access_requests WHERE ip_hash=? AND created>?)<5 AND (SELECT COUNT(*) FROM email_access_requests WHERE created>?)<12 AND (SELECT COUNT(*) FROM email_access_requests WHERE created>?)<5`).bind(requestId,id,email,hash,ipHash,JSON.stringify(preferences),+subscribe,now,expires,hash,now-600000,hash,now-86400000,ipHash,now-3600000,now-86400000,now-3600000).run();
  row=await eaFirst(db,'SELECT * FROM email_access_requests WHERE request_id=?',requestId);if(!row&&!emailAlertsOpen(env))return generic(); // only an address with email alerts can get here, so a limit may not answer differently
  if(!row)return eaJSON({error:'A link was requested recently, or the verification sending limit is reached. Wait before requesting another; recent private settings links still work.'},429);
 }
 const confirmation=row.request_id+'.'+await signEmailAccess(env,'confirm:'+row.request_id+':'+row.expires+':'+row.email),id='auth-'+row.request_id;
 const manage=await emailManagementToken(env,{id:row.subscriber_id,email:row.email}),requested=JSON.parse(row.preferences),summary='Requested choices for a new subscription: '+(requested.roads.join(', ')||'No highways')+'; resorts: '+(Object.entries(requested.resorts).map(([id,r])=>id+' ('+(r.lifts==='all'?'all lifts':r.lifts.length+' lifts')+(r.access?', access':'')+(r.parking?', parking':'')+(r.operations?', operations':'')+')').join('; ')||'none')+'; routine interval '+requested.cadenceMinutes+' minutes; '+requested.verbosity+' detail; resort hours '+requested.hours.start+'–'+requested.hours.end+' Pacific.';
 const payload={from:env.ALERT_FROM_EMAIL,to:[row.email],subject:'[Tahoe Signal] Confirm your email and manage alerts',text:'You requested a private Tahoe Signal email link. No ChatGPT account or password is needed.\n\nOpen this link, then press Confirm email:\n'+EA_PUBLIC+'#confirm='+confirmation+'\n\n'+summary+'\n\nPrivate settings link (valid for 30 days):\n'+EA_PUBLIC+'#manage='+manage+'\n\nFor a new subscription, confirmation activates the choices you selected. If you already subscribe, confirmation opens your current settings without replacing them. You can change topics, individual lifts, detail, frequency, quiet hours, pause or unsubscribe there.\n\nThe confirmation link expires after 24 hours and can be confirmed once. The private settings link expires after 30 days. Do not share it. If you did not request this email, ignore it; your existing subscription has not changed.'};
 const stamp=new Date(row.created).toISOString(),legacy=row.subscriber_id==='owner'?(await eaFirst(db,'SELECT * FROM monitor_settings WHERE id=?','owner')||{email_enabled:1,roads:'["80","50","88","89","267"]'}):null;
 await db.batch([
  db.prepare('INSERT OR IGNORE INTO subscribers(id,email,enabled,preferences,cursor,created,updated,version) VALUES(?,?,?,?,(SELECT COALESCE(MAX(rowid),0) FROM road_events),?,?,?)').bind(row.subscriber_id,row.email,legacy?legacy.email_enabled:0,JSON.stringify(legacy?legacyPreferences(legacy):subscriptionDefaults()),stamp,stamp,legacy?1:0),
  db.prepare('INSERT OR IGNORE INTO email_outbox(id,event_id,payload,state,created,subscriber_id) VALUES(?,?,?,?,?,?)').bind(id,'test',JSON.stringify(payload),'queued',stamp,row.subscriber_id),
  db.prepare('INSERT INTO delivery_schedule(subscriber_id,last_prepared,next_prepare) VALUES(?,0,0) ON CONFLICT(subscriber_id) DO UPDATE SET next_prepare=0').bind(row.subscriber_id)
 ]);
 if(flush)await flush();
 return generic();
}
