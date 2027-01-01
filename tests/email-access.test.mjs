import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {emailAccessAPI} from '../worker/email-access.js';
import {subscriptionAPI,subscriptionDefaults,emailManagementToken} from '../worker/subscriptions.js';
import {flushOutbox} from '../worker/delivery.js';
import site from '../worker/index.js';
const base='https://tahoe-signal.escape4242.chatgpt.site',origin='https://cal2020.github.io';
// Open sign-up: these tests are about links, limits and sessions. tests/premium-email.test.mjs covers who may start.
const envFor=DB=>({DB,EMAIL_ALERTS_ACCESS:'open',MONITOR_SERVICE_TOKEN:'test-email-secret',RESEND_API_KEY:'test-only',ALERT_FROM_EMAIL:'Tahoe <from@example.test>',ALERT_TO_EMAIL:'owner@example.test'});
const prefs=()=>({...subscriptionDefaults(),roads:['50'],cadenceMinutes:180,verbosity:'brief'});
const post=(path,body,extra={})=>new Request(base+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...extra},body:JSON.stringify(body)});
const signup=(env,email='reader@example.test',extra={},flush)=>emailAccessAPI(post('/api/email-access/request',{requestId:crypto.randomUUID(),email,subscribe:true,consent:true,preferences:prefs(),...extra}),env,flush);
const link=DB=>new URL(JSON.parse(DB.sql.prepare("SELECT payload FROM email_outbox WHERE id LIKE 'auth-%' ORDER BY created DESC LIMIT 1").get().payload).text.match(/https:\/\/\S+#confirm=\S+/)[0]).hash.slice('#confirm='.length);
const confirm=(env,token)=>emailAccessAPI(post('/api/email-access/confirm',{token}),env);
const settings=(env,token,body)=>subscriptionAPI(new Request(base+'/api/subscription',{method:body?'POST':'GET',headers:{Origin:origin,Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),env,{email_enabled:1});
test('any email may choose settings, confirm once and manage without a ChatGPT identity',async()=>{
 const DB=database(),env=envFor(DB);assert.equal((await signup(env)).status,202);const pending=DB.sql.prepare('SELECT * FROM subscribers').get();assert.equal(pending.enabled,0);assert.equal(pending.version,0);
 const payload=JSON.parse(DB.sql.prepare('SELECT payload FROM email_outbox').get().payload);assert.match(payload.text,/https:\/\/ridgepop\.com\/#confirm=/);assert.match(payload.text,/https:\/\/ridgepop\.com\/#manage=/);assert.doesNotMatch(payload.text,/huckfinn\.ai|chatgpt\.site/);
 const token=link(DB);assert.equal((await emailAccessAPI(new Request(base+'/api/email-access/confirm?token='+token),env)).status,405);assert.equal(DB.sql.prepare('SELECT enabled FROM subscribers').get().enabled,0);
 const response=await confirm(env,token);assert.equal(response.status,200);const access=await response.json();assert.equal(access.settings.subscribed,true);assert.equal(access.settings.deliveryReady,true);assert.equal(access.settings.email,'reader@example.test');assert.deepEqual(access.settings.preferences,prefs());assert.equal((await confirm(env,token)).status,400);
 const read=await(await settings(env,access.token)).json();assert.equal(read.email,'reader@example.test');const update=await settings(env,access.token,{version:read.version,enabled:true,preferences:{...prefs(),verbosity:'full',cadenceMinutes:1440},email:'victim@example.test'});const changed=await update.json();assert.equal(changed.email,'reader@example.test');assert.equal(changed.preferences.cadenceMinutes,1440);assert.equal(changed.preferences.verbosity,'full');assert.equal((await settings(env,access.token,{version:read.version,enabled:false,preferences:prefs()})).status,409);
 const paused=await(await settings(env,access.token,{version:changed.version,enabled:false,preferences:changed.preferences})).json();assert.equal(paused.subscribed,false);assert.equal((await(await settings(env,access.token)).json()).subscribed,false);
});
test('requesting or confirming access preserves existing subscriptions until an authenticated save',async()=>{
 const DB=database(),env=envFor(DB);DB.sql.prepare('INSERT INTO subscribers(id,user_key,email,enabled,preferences,cursor,created,updated,version) VALUES(?,?,?,?,?,?,?,?,?)').run('owner','person-existing','owner@example.test',1,JSON.stringify({...prefs(),roads:['80']}),7,'2026-12-01','2026-12-01',9);
 await signup(env,'owner@example.test');let row=DB.sql.prepare('SELECT * FROM subscribers').get();assert.equal(row.version,9);assert.deepEqual(JSON.parse(row.preferences).roads,['80']);const access=await(await confirm(env,link(DB))).json();assert.equal(access.settings.version,9);assert.deepEqual(access.settings.preferences.roads,['80']);assert.equal(DB.sql.prepare('SELECT user_key FROM subscribers').get().user_key,'person-existing');
});
test('management-only email does not activate a new subscription',async()=>{
 const DB=database(),env=envFor(DB);await signup(env,'manage@example.test',{subscribe:false,preferences:undefined,consent:false});const access=await(await confirm(env,link(DB))).json();assert.equal(access.settings.subscribed,false);assert.equal(access.settings.existing,false);assert.equal((await settings(env,access.token,{version:0,enabled:true,preferences:prefs(),consent:false})).status,400);assert.equal((await settings(env,access.token,{version:0,enabled:true,preferences:prefs(),consent:true})).status,200);
});
test('forged, expired, wrong-recipient and reused email links never authorize settings',async()=>{
 const DB=database(),env=envFor(DB);await signup(env);const token=link(DB),forged=token.slice(0,-1)+(token.endsWith('0')?'1':'0');assert.equal((await confirm(env,forged)).status,400);const access=await(await confirm(env,token)).json();assert.equal((await settings(env,access.token.slice(0,-1)+'x')).status,401);const expired=await emailManagementToken(env,{id:access.token.split('.')[0],email:'reader@example.test'},Date.now()-1000);assert.equal((await settings(env,expired)).status,401);DB.sql.prepare('UPDATE subscribers SET email=?').run('changed@example.test');assert.equal((await settings(env,access.token)).status,401);
 const other=database(),otherEnv=envFor(other);await signup(otherEnv);const old=link(other);other.sql.exec('UPDATE email_access_requests SET expires=0');assert.equal((await confirm(otherEnv,old)).status,400);
});
test('verification requests are durable and idempotent, with bounded address and global rates',async()=>{
 const DB=database(),env=envFor(DB),requestId=crypto.randomUUID();await signup(env,'reader@example.test',{requestId});const payload=DB.sql.prepare('SELECT payload FROM email_outbox').get().payload;await signup(env,'reader@example.test',{requestId,preferences:{...prefs(),roads:['80']}});assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,1);assert.equal(DB.sql.prepare('SELECT payload FROM email_outbox').get().payload,payload);await signup(env);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_access_requests').get().n,1);
 for(let i=0;i<8;i++)await signup(env,'ip'+i+'@example.test');assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_access_requests').get().n,5);
});
test('confirmation mail obeys the shared provider budget and preserves provider idempotency',async()=>{
 const DB=database(),env=envFor(DB),before=globalThis.fetch,calls=[];globalThis.fetch=async(url,options)=>{calls.push(options);return Response.json({id:'receipt'})};
 try{const requestId=crypto.randomUUID();await signup(env,'reader@example.test',{requestId},()=>flushOutbox(env));await signup(env,'reader@example.test',{requestId},()=>flushOutbox(env));assert.equal(calls.length,1);assert.equal(JSON.parse(calls[0].body).to[0],'reader@example.test');assert.equal(DB.sql.prepare('SELECT enabled FROM subscribers').get().enabled,0)}finally{globalThis.fetch=before}
});
test('external bearer API strips platform identity and permits only its own private preferences',async()=>{
 const DB=database(),env=envFor(DB);await signup(env);const access=await(await confirm(env,link(DB))).json();const r=await site.fetch(new Request(base+'/api/subscription',{headers:{Origin:origin,Authorization:'Bearer '+access.token,'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test'}}),env);assert.equal(r.headers.get('Access-Control-Allow-Origin'),origin);assert.equal((await r.json()).email,'reader@example.test');const bad=await site.fetch(post('/api/subscription',{enabled:false,version:1,preferences:prefs()},{Authorization:'Bearer forged'}),env);assert.equal(bad.status,401);
});
test('verification emails cannot bypass the eighty-message shared cap or send expired links',async()=>{
 const DB=database(),env=envFor(DB),before=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({id:'unexpected'})};
 try{const at=new Date().toISOString();for(let i=0;i<80;i++)DB.sql.prepare("INSERT INTO email_outbox(id,event_id,payload,state,attempts,created,first_attempt) VALUES(?,'test','{}','accepted',1,?,?)").run('existing-'+i,at,at);await signup(env,'budget@example.test',{},()=>flushOutbox(env));assert.equal(calls,0);const item=DB.sql.prepare("SELECT * FROM email_outbox WHERE id LIKE 'auth-%'").get();assert.equal(item.state,'queued');assert.ok(item.next_attempt>Date.now());DB.sql.exec("DELETE FROM email_outbox WHERE id LIKE 'existing-%'; UPDATE email_outbox SET created='2020-01-01T00:00:00Z',next_attempt=0 WHERE id LIKE 'auth-%'; UPDATE delivery_schedule SET next_prepare=0");await flushOutbox(env);assert.equal(calls,0);assert.equal(DB.sql.prepare("SELECT state FROM email_outbox WHERE id LIKE 'auth-%'").get().state,'cancelled')}finally{globalThis.fetch=before}
});
test('legacy owner access cannot create a duplicate recipient or pause its effective defaults',async()=>{
 const DB=database(),env=envFor(DB);await signup(env,'owner@example.test');const row=DB.sql.prepare('SELECT * FROM subscribers').get();assert.equal(row.id,'owner');assert.equal(row.enabled,1);assert.equal(row.version,1);const access=await(await confirm(env,link(DB))).json();assert.equal(access.settings.email,'owner@example.test');assert.equal(access.settings.subscribed,true);assert.notDeepEqual(access.settings.preferences.roads,prefs().roads);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM subscribers').get().n,1);
});
test('invalid request shapes, oversized bodies and foreign origins cannot reserve email work',async()=>{
 const DB=database(),env=envFor(DB);for(const body of [null,[],true,{}, {email:'a@@b.com',requestId:crypto.randomUUID()}])assert.equal((await emailAccessAPI(post('/api/email-access/request',body),env)).status,400);
 assert.equal((await emailAccessAPI(post('/api/email-access/request',{requestId:crypto.randomUUID(),email:'reader@example.test',subscribe:true,consent:false,preferences:prefs()}),env)).status,400);
 assert.equal((await emailAccessAPI(new Request(base+'/api/email-access/request',{method:'POST',headers:{Origin:origin},body:'x'.repeat(33000)}),env)).status,400);
 assert.equal((await emailAccessAPI(new Request(base+'/api/email-access/request',{method:'POST',headers:{Origin:'https://evil.example.test'},body:'{}'}),env)).status,403);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_access_requests').get().n,0);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM subscribers').get().n,0);
});
test('public verification daily reservations stay bounded before a recipient is created',async()=>{
 const DB=database(),env=envFor(DB),now=Date.now();for(let i=0;i<40;i++)DB.sql.prepare('INSERT INTO email_access_requests(request_id,subscriber_id,email,email_hash,ip_hash,preferences,created,expires) VALUES(?,?,?,?,?,?,?,?)').run('prior-'+i,'person-prior','prior@example.test','prior-'+i,'ip-'+i,'{}',now-7200000,now+86400000);
 assert.equal((await signup(env,'limited@example.test')).status,429);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM subscribers').get().n,0);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});
test('verification emails include reusable private management access scoped to the same address',async()=>{
 const DB=database(),env=envFor(DB);await signup(env);const text=JSON.parse(DB.sql.prepare('SELECT payload FROM email_outbox').get().payload).text;const manage=new URL(text.match(/https:\/\/\S+#manage=\S+/)[0]).hash.slice('#manage='.length);const read=await(await settings(env,manage)).json();assert.equal(read.email,'reader@example.test');assert.equal(read.subscribed,false);assert.match(text,/Requested choices/);assert.doesNotMatch(text,/"roads":/);assert.equal((await confirm(env,link(DB))).status,200);assert.equal((await(await settings(env,manage)).json()).subscribed,true);
});

test('the public signup page can load an anonymous email form without cookies, a token or ChatGPT',async()=>{
 const DB={prepare(){throw Error('Anonymous form must not query private storage')}};const r=await site.fetch(new Request(base+'/api/subscription',{headers:{Origin:origin,'X-Tahoe-Email-Only':'1'}}),{DB});assert.equal(r.status,200);assert.equal((await r.json()).signedIn,false);assert.equal(r.headers.get('Access-Control-Allow-Origin'),origin);
});

test('browser application token header supports private settings reads, edits and pause through the full public handler',async()=>{
 const DB=database(),env=envFor(DB);await signup(env);const access=await(await confirm(env,link(DB))).json();
 const headers={Origin:origin,'X-Tahoe-Email-Only':'1','X-Tahoe-Email-Token':access.token};
 const read=await(await site.fetch(new Request(base+'/api/subscription',{headers}),env)).json();assert.equal(read.signedIn,true);
 const update=await site.fetch(post('/api/subscription',{enabled:true,version:read.version,preferences:{...prefs(),cadenceMinutes:60,verbosity:'standard'}},headers),env);assert.equal(update.status,200);const saved=await update.json();assert.equal(saved.preferences.cadenceMinutes,60);
 const pause=await site.fetch(post('/api/subscription',{enabled:false,version:saved.version,preferences:saved.preferences},headers),env);assert.equal(pause.status,200);assert.equal((await pause.json()).subscribed,false);
 const forged=await site.fetch(new Request(base+'/api/subscription',{headers:{...headers,'X-Tahoe-Email-Token':'forged'}}),env);assert.equal(forged.status,401);
 const preflight=await site.fetch(new Request(base+'/api/subscription',{method:'OPTIONS',headers:{Origin:origin}}),env);assert.match(preflight.headers.get('Access-Control-Allow-Headers'),/X-Tahoe-Email-Token/);
});

test('same-origin verified email session restores every saved preference after reload and signs out privately',async()=>{
 const DB=database(),env=envFor(DB);await signup(env);const access=await(await confirm(env,link(DB))).json();
 const url=base+'/api/subscription',headers={'X-Tahoe-Email-Only':'1','X-Tahoe-Email-Token':access.token};
 const first=await site.fetch(new Request(url,{headers}),env),saved=await first.json(),cookie=first.headers.get('Set-Cookie');
 assert.equal(saved.signedIn,true);assert.match(cookie,/HttpOnly/i);assert.match(cookie,/Secure/i);assert.match(cookie,/SameSite=Lax/i);
 const restored=await(await site.fetch(new Request(url,{headers:{'X-Tahoe-Email-Only':'1',Cookie:cookie.split(';')[0]}}),env)).json();
 assert.equal(restored.email,saved.email);assert.equal(restored.version,saved.version);assert.deepEqual(restored.preferences,saved.preferences);
 const anon=await(await site.fetch(new Request(url,{headers:{'X-Tahoe-Email-Only':'1'}}),env)).json();assert.equal(anon.signedIn,false);assert.equal(anon.email,undefined);
 const cross=await(await site.fetch(new Request(url,{headers:{'X-Tahoe-Email-Only':'1',Cookie:cookie.split(';')[0],Origin:origin}}),env)).json();assert.equal(cross.signedIn,false);
 const logout=await site.fetch(new Request(base+'/api/email-session/logout',{method:'POST',headers:{Cookie:cookie.split(';')[0]}}),env);assert.equal(logout.status,200);assert.match(logout.headers.get('Set-Cookie'),/Max-Age=0/);
 assert.equal(DB.sql.prepare('SELECT version FROM subscribers').get().version,saved.version);
});
