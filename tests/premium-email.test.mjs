// Email alerts are a premium feature. Unless EMAIL_ALERTS_ACCESS is "open",
// only the owner, the addresses in PREMIUM_EMAILS and people who already
// subscribed may use email. Everyone else gets no link and no email, and uses
// none of the provider's small sending allowance.
import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {emailAccessAPI} from '../worker/email-access.js';
import {subscriptionAPI,subscriptionDefaults,emailManagementToken,mayUseEmailAlerts,premiumEmail,queueSubscriberEvents,EMAIL_PREMIUM_SINCE} from '../worker/subscriptions.js';
import {flushOutbox} from '../worker/delivery.js';
import site from '../worker/index.js';
const base='https://tahoe-signal.escape4242.chatgpt.site';
const envFor=(DB,extra={})=>({DB,MONITOR_SERVICE_TOKEN:'test-premium-secret',RESEND_API_KEY:'test-only',ALERT_FROM_EMAIL:'Tahoe <from@example.test>',ALERT_TO_EMAIL:'owner@example.test',...extra});
const prefs=()=>({...subscriptionDefaults(),roads:['50'],cadenceMinutes:180,verbosity:'brief'});
const post=(path,body,headers={})=>new Request(base+path,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
const ask=(env,email,extra={},flush)=>emailAccessAPI(post('/api/email-access/request',{requestId:crypto.randomUUID(),email,subscribe:true,consent:true,preferences:prefs(),...extra}),env,flush);
const count=(DB,table)=>DB.sql.prepare('SELECT COUNT(*) n FROM '+table).get().n;
const confirmToken=DB=>new URL(JSON.parse(DB.sql.prepare("SELECT payload FROM email_outbox WHERE id LIKE 'auth-%' ORDER BY created DESC LIMIT 1").get().payload).text.match(/https:\/\/\S+#confirm=\S+/)[0]).hash.slice('#confirm='.length);
const confirm=(env,token)=>emailAccessAPI(post('/api/email-access/confirm',{token}),env);
const person=(name,body,email=name+'@example.test')=>new Request(base+'/api/subscription',{method:body?'POST':'GET',headers:{Origin:base,'oai-authenticated-user-id':'user-'+name,'oai-authenticated-user-email':email,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
const cfg={email_enabled:1};
const start=version=>({enabled:true,version,consent:true,preferences:prefs()});

test('by default an address without email alerts gets no link, no email and no record',async()=>{
 const DB=database(),env=envFor(DB,{PREMIUM_EMAILS:'member@example.test'});let flushed=0;
 const stranger=await ask(env,'stranger@example.test',{},()=>{flushed++}),member=await ask(env,'member@example.test',{},()=>{flushed++});
 assert.equal(stranger.status,202);assert.equal(member.status,202);
 // The reply is the same either way, so it never shows who has email alerts.
 assert.deepEqual(await stranger.json(),await member.json());
 assert.equal(flushed,1);
 assert.deepEqual(DB.sql.prepare('SELECT email FROM email_access_requests').all().map(r=>r.email),['member@example.test']);
 assert.deepEqual(DB.sql.prepare('SELECT email FROM subscribers').all().map(r=>r.email),['member@example.test']);
 assert.equal(count(DB,'email_outbox'),1);
 // Asking again and again as a stranger never reaches the shared request limits or the outbox.
 for(let i=0;i<30;i++)assert.equal((await ask(env,'stranger'+i+'@example.test')).status,202);
 assert.equal(count(DB,'email_access_requests'),1);assert.equal(count(DB,'email_outbox'),1);
});

test('the premium list, the owner and open mode decide who may start',()=>{
 const env={ALERT_TO_EMAIL:'Owner@Example.test',ALERT_OWNER_EMAIL:'site-owner@example.test',PREMIUM_EMAILS:' A@x.test, b@x.test;c@x.test\nD@X.TEST '};
 for(const email of ['a@x.test','B@x.test','c@x.test','d@x.test','owner@example.test','SITE-OWNER@example.test'])assert.equal(premiumEmail(env,email),true,email);
 for(const email of ['e@x.test','x.test','','a@x.test.evil.test',null,undefined])assert.equal(premiumEmail(env,email),false,String(email));
 assert.equal(premiumEmail({},'a@x.test'),false);assert.equal(premiumEmail({PREMIUM_EMAILS:''},''),false);
 assert.equal(mayUseEmailAlerts({},'new@x.test',null),false);
 assert.equal(mayUseEmailAlerts({},'new@x.test',{version:0}),false,'a pending request is not a subscription');
 assert.equal(mayUseEmailAlerts({},'old@x.test',{version:3}),true,'someone who already subscribed keeps email');
 assert.equal(mayUseEmailAlerts({EMAIL_ALERTS_ACCESS:'open'},'new@x.test',null),true);
 for(const value of ['OPEN','true','1',true,'premium',''])assert.equal(mayUseEmailAlerts({EMAIL_ALERTS_ACCESS:value},'new@x.test',null),false,'only the exact word open opens sign-up: '+value);
});

test('a premium address confirms and receives its chosen alerts',async()=>{
 const DB=database(),env=envFor(DB,{PREMIUM_EMAILS:'member@example.test'});
 assert.equal((await ask(env,'Member@Example.test')).status,202);
 const response=await confirm(env,confirmToken(DB));assert.equal(response.status,200);
 const access=await response.json();assert.equal(access.settings.subscribed,true);assert.equal(access.settings.emailAlerts,'premium');assert.equal(access.settings.premium,true);
 assert.equal(DB.sql.prepare('SELECT enabled FROM subscribers WHERE email=?').get('member@example.test').enabled,1);
});

test('someone who already subscribed can still get a link, manage, pause and resume',async()=>{
 const DB=database(),env=envFor(DB),now='2026-12-01T18:00:00.000Z';
 DB.sql.prepare('INSERT INTO subscribers(id,email,enabled,preferences,cursor,created,updated,version) VALUES(?,?,?,?,?,?,?,?)').run('person-'+'a'.repeat(64),'early@example.test',0,JSON.stringify(prefs()),0,now,now,2);
 assert.equal((await ask(env,'early@example.test',{subscribe:false})).status,202);assert.equal(count(DB,'email_outbox'),1);
 const token=await emailManagementToken(env,{id:'person-'+'a'.repeat(64),email:'early@example.test'});
 const call=body=>subscriptionAPI(new Request(base+'/api/subscription',{method:body?'POST':'GET',headers:{Origin:base,Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),env,cfg);
 const before=await(await call()).json();assert.equal(before.premium,true);assert.equal(before.subscribed,false);
 const resumed=await call({enabled:true,version:2,preferences:prefs()});assert.equal(resumed.status,200);assert.equal((await resumed.json()).subscribed,true);
});

test('a signed-in visitor without email alerts cannot start, even by saving a paused subscription first',async()=>{
 const DB=database(),env=envFor(DB,{PREMIUM_EMAILS:'member@example.test'});
 const seen=await(await subscriptionAPI(person('walker'),env,cfg)).json();
 assert.equal(seen.signedIn,true);assert.equal(seen.emailAlerts,'premium');assert.equal(seen.premium,false);
 for(const body of [start(0),{...start(0),enabled:false}]){
  const refused=await subscriptionAPI(person('walker',body),env,cfg);assert.equal(refused.status,403);assert.equal((await refused.json()).code,'PREMIUM_REQUIRED');
 }
 assert.equal(count(DB,'subscribers'),0);assert.equal(count(DB,'email_outbox'),0);
 const member=await subscriptionAPI(person('member',start(0)),env,cfg);assert.equal(member.status,200);assert.equal((await member.json()).subscribed,true);
 // The site owner signs in with the owner address and manages the original subscription.
 const owner=await(await subscriptionAPI(person('owner'),env,cfg)).json();assert.equal(owner.premium,true);
});

test('a request made while sign-up was open confirms the address but starts no emails once email is premium',async()=>{
 const DB=database(),open=envFor(DB,{EMAIL_ALERTS_ACCESS:'open'});
 assert.equal((await ask(open,'late@example.test')).status,202);const token=confirmToken(DB);
 const response=await confirm(envFor(DB),token);assert.equal(response.status,200);
 const access=await response.json();assert.equal(access.settings.subscribed,false);assert.equal(access.settings.premium,false);
 const row=DB.sql.prepare('SELECT enabled,version FROM subscribers WHERE email=?').get('late@example.test');assert.deepEqual([row.enabled,row.version],[0,0]);
 const refused=await subscriptionAPI(new Request(base+'/api/subscription',{method:'POST',headers:{Origin:base,Authorization:'Bearer '+access.token,'Content-Type':'application/json'},body:JSON.stringify(start(0))}),envFor(DB),cfg);
 assert.equal(refused.status,403);
});

test('the page is told whether email is premium or open, signed in or not',async()=>{
 const anonymous=env=>site.fetch(new Request(base+'/api/subscription',{headers:{Accept:'application/json'}}),env).then(r=>r.json());
 assert.deepEqual(await anonymous({}),{signedIn:false,emailAlerts:'premium'});
 assert.deepEqual(await anonymous({EMAIL_ALERTS_ACCESS:'open'}),{signedIn:false,emailAlerts:'open'});
});

test('one address cannot use up the daily link allowance',async()=>{
 const DB=database(),env=envFor(DB,{PREMIUM_EMAILS:'member@example.test other@example.test'});
 // Three links in a day for one address, however the ten-minute spacing is met.
 for(let i=0;i<3;i++){assert.equal((await ask(env,'member@example.test')).status,202);DB.sql.prepare('UPDATE email_access_requests SET created=created-?').run(700000)}
 const over=await ask(env,'member@example.test'),stranger=await ask(env,'nobody@example.test');
 assert.deepEqual([over.status,await over.text()],[stranger.status,await stranger.text()],'a limit must not show who has email alerts');assert.equal(count(DB,'email_access_requests'),3);
 DB.sql.prepare('UPDATE email_access_requests SET created=created-?').run(3600000);
 assert.equal((await ask(env,'other@example.test')).status,202,'another address still gets its link');
});

test('an address that could carry markup is refused before anything is stored',async()=>{
 const DB=database(),env=envFor(DB,{EMAIL_ALERTS_ACCESS:'open'});
 for(const email of ['<svg/onload=alert(1)>@x.test','a"b@x.test',"a'b@x.test",'a@x.te<st','a`b@x.test'])assert.equal((await ask(env,email)).status,400,email);
 assert.equal(count(DB,'email_access_requests'),0);assert.equal(count(DB,'subscribers'),0);
});

test('asking twice, or while sending fails or is slow, looks the same as asking for an unknown address',async()=>{
 const answer=async r=>[r.status,await r.text()],DB=database(),env=envFor(DB,{PREMIUM_EMAILS:'member@example.test'}),unknown=await answer(await ask(env,'nobody@example.test'));
 assert.deepEqual(await answer(await ask(env,'member@example.test')),unknown);assert.deepEqual(await answer(await ask(env,'member@example.test')),unknown);
 assert.equal(count(DB,'email_outbox'),1,'the second request sends nothing');
 const open=envFor(database(),{EMAIL_ALERTS_ACCESS:'open'});await ask(open,'a@example.test');assert.equal((await ask(open,'a@example.test')).status,429,'open sign-up still explains the wait');
 const waiting=[],served=await site.fetch(new Request(base+'/api/email-access/request',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({requestId:crypto.randomUUID(),email:'member@example.test',subscribe:false})}),envFor(database(),{PREMIUM_EMAILS:'member@example.test'}),{waitUntil:p=>waiting.push(p)});
 assert.deepEqual(await answer(served),unknown);assert.equal(waiting.length,1,'sending happens after the reply');await Promise.all(waiting);
});

const after=new Date(EMAIL_PREMIUM_SINCE+86400000).toISOString(),before=new Date(EMAIL_PREMIUM_SINCE-86400000).toISOString();
const addSubscriber=(DB,letter,email,created)=>{const id='person-'+letter.repeat(64);DB.sql.prepare('INSERT INTO subscribers(id,email,enabled,preferences,cursor,created,updated,version) VALUES(?,?,1,?,0,?,?,1)').run(id,email,JSON.stringify({...prefs(),cadenceMinutes:30}),created,created);return id};
const addEvent=(DB,id,at)=>DB.sql.prepare("INSERT INTO road_events(id,road,time,previous_time,old_status,new_status,old_report,report,source,kind) VALUES(?,'50',?,?,'clear','closure','Open','Closed','https://roads.dot.ca.gov/','change')").run(id,at,at);
async function deliver(DB,env,now){
 const sent=[],original=globalThis.fetch;globalThis.fetch=async(url,options)=>{sent.push(...JSON.parse(options.body).to);return Response.json({id:crypto.randomUUID()})};
 try{await queueSubscriberEvents(env,cfg,now);for(let i=0;i<4;i++)await flushOutbox(env,now+i*61000)}finally{globalThis.fetch=original}
 return sent.sort();
}
test('taking an address off the list stops its emails; early subscribers and listed addresses keep theirs',async()=>{
 const DB=database(),now=EMAIL_PREMIUM_SINCE+2*86400000,listed={PREMIUM_EMAILS:'member@example.test removed@example.test'};
 addSubscriber(DB,'a','early@example.test',before);addSubscriber(DB,'b','member@example.test',after);addSubscriber(DB,'c','removed@example.test',after);
 addEvent(DB,'one',new Date(now).toISOString());
 assert.deepEqual(await deliver(DB,envFor(DB,listed),now),['early@example.test','member@example.test','removed@example.test']);
 // The next change is already waiting to be sent when the address is taken off.
 addEvent(DB,'two',new Date(now+3600000).toISOString());await queueSubscriberEvents(envFor(DB,listed),cfg,now+3600000);
 const off=envFor(DB,{PREMIUM_EMAILS:'member@example.test'});
 assert.deepEqual(await deliver(DB,off,now+3600000),['early@example.test','member@example.test']);
 addEvent(DB,'three',new Date(now+93600000).toISOString());
 assert.deepEqual(await deliver(DB,off,now+93600000),['early@example.test','member@example.test']);
 // Added back: nothing from the time away arrives, only what happens next.
 assert.deepEqual(await deliver(DB,envFor(DB,listed),now+97200000),[]);
 addEvent(DB,'four',new Date(now+100800000).toISOString());
 assert.deepEqual(await deliver(DB,envFor(DB,listed),now+100800000),['early@example.test','member@example.test','removed@example.test']);
});
test('a removed address is told, can pause, and cannot resume or get a new link',async()=>{
 const DB=database(),env=envFor(DB),id=addSubscriber(DB,'c','removed@example.test',after),token=await emailManagementToken(env,{id,email:'removed@example.test'});
 const call=body=>subscriptionAPI(new Request(base+'/api/subscription',{method:body?'POST':'GET',headers:{Origin:base,Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),env,cfg);
 const seen=await(await call()).json();assert.deepEqual([seen.premium,seen.accessEnded,seen.subscribed,seen.preferences.roads],[false,true,false,['50']]);
 assert.equal((await call({enabled:true,version:1,preferences:prefs()})).status,403);
 assert.equal((await call({enabled:false,version:1,preferences:prefs()})).status,200);
 assert.equal((await ask(env,'removed@example.test',{subscribe:false})).status,202);assert.equal(count(DB,'email_outbox'),0);
 const early=addSubscriber(DB,'a','early@example.test',before);assert.equal(mayUseEmailAlerts(env,'early@example.test',DB.sql.prepare('SELECT * FROM subscribers WHERE id=?').get(early)),true);
});
test('an old unconfirmed request counts from the day it starts, not the day it was asked for',async()=>{
 const DB=database(),env=envFor(DB,{PREMIUM_EMAILS:'member@example.test'});assert.equal((await ask(env,'member@example.test')).status,202);
 DB.sql.prepare('UPDATE subscribers SET created=?').run(before);const started=Date.now();assert.equal((await confirm(env,confirmToken(DB))).status,200);
 assert.ok(Date.parse(DB.sql.prepare('SELECT created FROM subscribers').get().created)>=started);
});
