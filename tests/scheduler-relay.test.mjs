import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {database,ownerAllHours} from './database.mjs';
import {flushOutbox} from '../worker/delivery.js';
import {runMonitor,proxyMonitor} from '../worker/monitor.js';
import {handleEmailRelay,handleSiteScheduled,runScheduledSourceChecks,runStatelessSchedule,resolveRelayConfiguration,emailDeliveryReady,sendAlertTransport} from '../worker/scheduler.js';
const site='https://tahoe-signal.escape4242.chatgpt.site',relay='https://tahoe-signal-monitor.registration-f01.workers.dev',token='fixture-service-token';
const provider={MONITOR_SERVICE_TOKEN:token,RESEND_API_KEY:'fixture-private-api-key',ALERT_FROM_EMAIL:'Tahoe Signal <tahoe@example.test>',ALERT_TO_EMAIL:'owner@example.test'};
const payload={from:provider.ALERT_FROM_EMAIL,to:['person@example.test'],subject:'[Tahoe Signal] I-80 clear → closure',text:'A real archived fixture change.'};
const request=(path,body,extra={})=>new Request(relay+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
async function mocked(fetcher,fn){const original=globalThis.fetch;globalThis.fetch=fetcher;try{return await fn()}finally{globalThis.fetch=original}}
async function background(overrides={}){const context=vm.createContext({URL,URLSearchParams,Response,Request,AbortSignal,Map,Set,Date,JSON,runStatelessSchedule,handleEmailRelay,ensureMonitorSchema(){throw Error('Stateless paths must not initialize D1')},serviceFailure(){throw Error('D1 fallback must not run')},...overrides}),module=new vm.SourceTextModule(fs.readFileSync('cloudflare/worker.mjs','utf8'),{context});await module.link(()=>{throw Error('No imports expected')});await module.evaluate();return module.namespace.default}
const noDB=new Proxy({},{get(){throw Error('Cloudflare D1 must not be accessed')}});

test('Cloudflare cron calls only the fixed protected Site writer and never touches D1',()=>mocked(async(url,options)=>{
 assert.equal(String(url),site+'/api/monitor/scheduled');assert.equal(options.method,'POST');assert.equal(options.headers.Authorization,'Bearer '+token);assert.equal(options.redirect,'manual');assert.equal(Object.keys(options.headers).some(k=>k.startsWith('oai-authenticated')),false);return Response.json({state:'ok',changes:2});
},async()=>{const worker=await background();let pending;await worker.scheduled({}, {DB:noDB,SITE_MONITOR_URL:site,MONITOR_SERVICE_TOKEN:token},{waitUntil:p=>pending=p});assert.deepEqual(await pending,{state:'ok',changes:2})}));
test('missing or redirected scheduler configuration fails without a legacy database fallback',()=>mocked(async()=>{throw Error('No outbound request permitted')},async()=>{
 for(const target of [undefined,relay,site+'/wrong',site+'/?secret=bad','https://evil.test',site.replace('https:','http:')])await assert.rejects(runStatelessSchedule({DB:noDB,SITE_MONITOR_URL:target,MONITOR_SERVICE_TOKEN:token}),/target is not configured/);
}));
test('relay sender configuration is private, authenticated and independent of storage',async()=>{
 const worker=await background(),env={...provider,DB:noDB};assert.equal((await worker.fetch(new Request(relay+'/api/monitor/email-config'),env)).status,401);
 const response=await worker.fetch(request('/api/monitor/email-config'),env),body=await response.json();assert.deepEqual(body,{configured:true,from:provider.ALERT_FROM_EMAIL,to:provider.ALERT_TO_EMAIL});assert.match(response.headers.get('Cache-Control'),/private, no-store/);assert.equal(JSON.stringify(body).includes(provider.RESEND_API_KEY),false);assert.equal(JSON.stringify(body).includes(token),false);
});
test('relay forwards frozen plain-text payload exactly once with its existing provider key',()=>mocked(async(url,options)=>{
 assert.equal(String(url),'https://api.resend.com/emails');assert.equal(options.headers.Authorization,'Bearer '+provider.RESEND_API_KEY);assert.equal(options.headers['Idempotency-Key'],'tahoe-alert/digest-urgent-frozen');assert.deepEqual(JSON.parse(options.body),payload);assert.equal(options.redirect,'manual');return Response.json({id:'provider-accepted'});
},async()=>{const worker=await background(),response=await worker.fetch(request('/api/monitor/email-relay',{id:'digest-urgent-frozen',payload}),{...provider,DB:noDB});assert.equal(response.status,200);assert.deepEqual(await response.json(),{id:'provider-accepted'})}));
test('relay denies browser requests, unauthorized credentials, arbitrary fields and recipients before sending',()=>mocked(async()=>{throw Error('Invalid input must never send')},async()=>{
 const unauthorized=new Request(relay+'/api/monitor/email-relay',{method:'POST',body:'{}'});assert.equal((await handleEmailRelay(unauthorized,provider)).status,401);
 assert.equal((await handleEmailRelay(request('/api/monitor/email-relay',{id:'digest',payload},{Origin:site}),provider)).status,403);
 for(const bad of [{...payload,from:'someoneelse@example.test'},{...payload,to:['one@example.test','two@example.test']},{...payload,html:'<b>Unapproved HTML</b>'},{...payload,bcc:['other@example.test']},{...payload,subject:'line\ninjection'}])assert.equal((await handleEmailRelay(request('/api/monitor/email-relay',{id:'digest',payload:bad}),provider)).status,400);
 assert.equal((await handleEmailRelay(request('/api/monitor/email-relay',{id:'../other',payload}),provider)).status,400);
 const large=request('/api/monitor/email-relay',{id:'digest',payload},{'Content-Length':'2200001'});assert.equal((await handleEmailRelay(large,provider)).status,413);
}));
test('an uncertain relay result never retries inside the relay',()=>{let attempts=0;return mocked(async()=>{attempts++;throw Error('Uncertain connection')},async()=>{const response=await handleEmailRelay(request('/api/monitor/email-relay',{id:'digest',payload}),provider);assert.equal(response.status,502);assert.equal(attempts,1);assert.deepEqual(await response.json(),{error:'Email provider result uncertain'})})});
test('service writer cannot impersonate a visitor and clears its legacy proxy before local persistence',()=>mocked(async(url,options)=>{assert.equal(String(url),relay+'/api/monitor/email-config');assert.equal(options.headers.Authorization,'Bearer '+token);return Response.json({configured:true,from:provider.ALERT_FROM_EMAIL,to:provider.ALERT_TO_EMAIL,RESEND_API_KEY:'must-never-copy'})},async()=>{
 let calls=0;const run=async env=>{calls++;assert.equal(env.BACKGROUND_MONITOR_URL,'');assert.equal(env.EMAIL_RELAY_URL,relay);assert.equal(env.RESEND_API_KEY,undefined);assert.equal(env.MAIL_LEDGER_REQUIRED,true);assert.equal(env.MAIL_LEDGER_VERIFIED,undefined);assert.equal(env.MONITOR_TRIGGER,'scheduled');assert.equal(env.MONITOR_ENGINE,'sites-managed');assert.equal(env.ALERT_FROM_EMAIL,provider.ALERT_FROM_EMAIL);return {state:'ok',changes:1,email:{state:'ledger_verification_required'}}};
 const env={DB:noDB,BACKGROUND_MONITOR_URL:relay,MONITOR_SERVICE_TOKEN:token};
 assert.equal((await handleSiteScheduled(new Request(site+'/api/monitor/scheduled',{method:'POST'}),env,run)).status,401);
 const browser=new Request(site+'/api/monitor/scheduled',{method:'POST',headers:{Authorization:'Bearer '+token,Origin:site}});assert.equal((await handleSiteScheduled(browser,env,run)).status,403);
 const response=await handleSiteScheduled(new Request(site+'/api/monitor/scheduled',{method:'POST',headers:{Authorization:'Bearer '+token},body:'{"user":"owner","activate":true}'}),env,run);assert.equal(response.status,200);assert.equal(calls,1);assert.equal((await response.json()).email.state,'ledger_verification_required');
}));
test('relay configuration failure does not prevent durable road recording',()=>mocked(async()=>{throw Error('Relay offline')},async()=>{
 let local=false;const response=await handleSiteScheduled(new Request(site+'/api/monitor/scheduled',{method:'POST',headers:{Authorization:'Bearer another-token'}}),{DB:noDB,BACKGROUND_MONITOR_URL:relay,MONITOR_SERVICE_TOKEN:'another-token'},async env=>{local=true;assert.equal(env.BACKGROUND_MONITOR_URL,'');assert.equal(env.EMAIL_RELAY_CONFIGURED,false);return {state:'ok',changes:3,email:{state:'not_configured'}}});assert.equal(response.status,200);assert.equal(local,true);
}));
test('an empty or unverified new primary ledger cannot reserve zero-based quota or send',async()=>{
 const DB={prepare(){throw Error('No fresh budget query is permitted before proof')}};
 for(const proof of [undefined,false,'true']){
  const env={DB,EMAIL_RELAY_URL:relay,EMAIL_RELAY_CONFIGURED:true,MONITOR_SERVICE_TOKEN:token,ALERT_FROM_EMAIL:payload.from,ALERT_TO_EMAIL:provider.ALERT_TO_EMAIL,MAIL_LEDGER_VERIFIED:proof};assert.equal(emailDeliveryReady(env),false);assert.deepEqual(await flushOutbox(env),{state:'ledger_verification_required',accepted:0});
 }
 assert.equal((await flushOutbox({...provider,DB,MAIL_LEDGER_REQUIRED:true})).state,'ledger_verification_required');
});
for(const [label,stamp,crossesMidnight] of [
 ['durable Site retries keep provider body, recipient, reservation and idempotency key through the relay','2026-12-30T20:00:00Z',false],
 ['uncertain delivery crossing Pacific midnight goes to review without a duplicate','2026-12-31T07:59:30Z',true]
])test(label,async()=>{
 const DB=database();ownerAllHours(DB);const now=Date.parse(stamp),at=new Date(now).toISOString();DB.sql.prepare('INSERT INTO road_events(id,road,time,old_status,new_status,old_report,report,source,kind) VALUES(?,?,?,?,?,?,?,?,?)').run('road-change','80',at,'clear','closure','Open','Closed','https://fixture.test','change');DB.sql.prepare("INSERT INTO email_outbox(id,event_id,payload,state,created) VALUES('notice-road','road-change','','queued',?)").run(at);
 const env={DB,EMAIL_RELAY_URL:relay,EMAIL_RELAY_CONFIGURED:true,MONITOR_SERVICE_TOKEN:token,ALERT_FROM_EMAIL:payload.from,ALERT_TO_EMAIL:provider.ALERT_TO_EMAIL,MAIL_LEDGER_VERIFIED:true},providerCalls=[],relayCalls=[];
 await mocked(async(url,options)=>{
  if(String(url)===relay+'/api/monitor/email-relay'){relayCalls.push(options);return handleEmailRelay(new Request(String(url),options),provider)}
  assert.equal(String(url),'https://api.resend.com/emails');providerCalls.push(options);if(providerCalls.length===1)throw Error('Uncertain provider outcome');return Response.json({id:'accepted-after-retry'});
 },async()=>{await flushOutbox(env,now);assert.equal(DB.sql.prepare("SELECT attempts FROM email_outbox WHERE id LIKE 'digest-%'").get().attempts,1);env.ALERT_FROM_EMAIL='Changed <changed@example.test>';await flushOutbox(env,now+60001)});
 if(crossesMidnight){
  assert.equal(providerCalls.length,1);assert.equal(relayCalls.length,1);
  const item=DB.sql.prepare("SELECT state,error FROM email_outbox WHERE id LIKE 'digest-%'").get();
  assert.equal(item.state,'review');assert.match(item.error,/Previous-day delivery uncertain/);return;
 }
 assert.equal(providerCalls.length,2);assert.equal(relayCalls.length,2);assert.equal(providerCalls[0].body,providerCalls[1].body);assert.equal(providerCalls[0].headers['Idempotency-Key'],providerCalls[1].headers['Idempotency-Key']);assert.equal(JSON.parse(providerCalls[1].body).from,payload.from);
 const digest=DB.sql.prepare("SELECT * FROM email_outbox WHERE id LIKE 'digest-%'").get();assert.equal(digest.state,'accepted');assert.equal(digest.attempts,2);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox WHERE attempts>0').get().n,1);assert.equal(DB.sql.prepare("SELECT state FROM email_outbox WHERE id='notice-road'").get().state,'included');
});

test('protected unattended writer persists real local history and accepted email without proxy recursion',async()=>{
 const DB=database();ownerAllHours(DB);const env={DB,BACKGROUND_MONITOR_URL:relay,MONITOR_SERVICE_TOKEN:token,MAIL_LEDGER_VERIFIED:true};let sends=0,mode='clear';const endpoints=[];
 const roads=async()=>({roads:['80','50','88','89','267'].map(id=>({id,status:mode,report:mode+' report '+id,source:'https://source.example.test/'+id,fetchedAt:new Date().toISOString()}))});
 await mocked(async(url,options)=>{
  const endpoint=String(url);endpoints.push(endpoint);
  if(endpoint===relay+'/api/monitor/email-config')return handleEmailRelay(new Request(endpoint,options),provider);
  if(endpoint===relay+'/api/monitor/email-relay')return handleEmailRelay(new Request(endpoint,options),provider);
  assert.equal(endpoint,'https://api.resend.com/emails','The native writer must never call the legacy monitor again');sends++;return Response.json({id:'native-provider-receipt'});
 },async()=>{
  const req=()=>new Request(site+'/api/monitor/scheduled',{method:'POST',headers:{Authorization:'Bearer '+token}}),run=local=>runMonitor(local,roads);
  assert.equal((await handleSiteScheduled(req(),env,run)).status,200);DB.sql.exec("UPDATE monitor_runs SET started='2020-01-01T00:00:00Z'");mode='closure';const response=await handleSiteScheduled(req(),env,run),result=await response.json();assert.equal(result.state,'ok');assert.equal(result.changes,5);assert.equal(result.email.accepted,1);
 });
 assert.equal(sends,1);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,10);const runs=DB.sql.prepare('SELECT * FROM monitor_runs').all();assert.equal(runs.length,2);assert.ok(runs.every(r=>JSON.parse(r.detail).trigger==='scheduled'));assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox WHERE state='accepted'").get().n,1);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM monitor_locks').get().n,0);
});

test('configured managed scheduler freezes every legacy mutation before import or D1 access',()=>mocked(async()=>{throw Error('Frozen legacy writes must not send')},async()=>{
 const worker=await background(),env={...provider,DB:noDB,SITE_MONITOR_URL:site};
 for(const path of ['import','run','settings','subscription','test-email','unsubscribe','unknown-write']){
  const response=await worker.fetch(request('/api/monitor/'+path,{enabled:true,requestId:crypto.randomUUID()}),env);assert.equal(response.status,503,path);assert.equal((await response.json()).code,'LEGACY_WRITES_FROZEN');assert.match(response.headers.get('Cache-Control'),/private, no-store/);
 }
 for(const method of ['PUT','PATCH','DELETE']){const response=await worker.fetch(new Request(relay+'/api/monitor/settings',{method,headers:{Authorization:'Bearer '+token}}),env);assert.equal(response.status,503)}
 assert.equal((await worker.fetch(request('/api/monitor/email-config'),env)).status,200,'Protected stateless configuration remains available during source freeze');
}));

test('frozen legacy reads never run schema upgrades or queue backfills',async()=>{
 let upgrades=0,reads=0;const worker=await background({ensureMonitorSchema(){upgrades++;throw Error('Frozen source must not be upgraded')},async monitorAPI(){reads++;return Response.json({available:true})}});
 const response=await worker.fetch(request('/api/monitor/status'),{...provider,DB:noDB,SITE_MONITOR_URL:site});assert.equal(response.status,200);assert.deepEqual(await response.json(),{available:true});assert.equal(reads,1);assert.equal(upgrades,0);
});


test('legacy Worker runtime supports every authenticated fetch with manual redirect mode',()=>mocked(async(url,options)=>{
 if(options.redirect==='error')throw TypeError('Unsupported redirect mode: error');assert.equal(options.redirect,'manual');
 if(String(url).endsWith('/api/monitor/email-config'))return Response.json({configured:true,from:provider.ALERT_FROM_EMAIL,to:provider.ALERT_TO_EMAIL});
 if(String(url).endsWith('/api/monitor/scheduled'))return Response.json({state:'ok'});
 return Response.json({id:'accepted-fixture'});
},async()=>{
 const configured=await resolveRelayConfiguration({BACKGROUND_MONITOR_URL:relay,MONITOR_SERVICE_TOKEN:'legacy-runtime-fixture'});assert.equal(configured.EMAIL_RELAY_CONFIGURED,true);
 assert.equal((await sendAlertTransport(provider,'legacy-direct',payload)).status,200);
 assert.equal((await sendAlertTransport({...configured,MAIL_LEDGER_VERIFIED:true},'legacy-relay',payload)).status,200);
 assert.equal((await handleEmailRelay(request('/api/monitor/email-relay',{id:'legacy-provider',payload}),provider)).status,200);
 assert.deepEqual(await runStatelessSchedule({SITE_MONITOR_URL:site,MONITOR_SERVICE_TOKEN:token}),{state:'ok'});
}));
test('redirects from every authenticated endpoint stop after one request without consuming or forwarding',async()=>{
 const operations=[
  ['config',()=>resolveRelayConfiguration({BACKGROUND_MONITOR_URL:relay,MONITOR_SERVICE_TOKEN:'redirect-fixture'}),relay+'/api/monitor/email-config'],
  ['direct',()=>sendAlertTransport(provider,'redirect-direct',payload),'https://api.resend.com/emails'],
  ['relay',()=>sendAlertTransport({EMAIL_RELAY_URL:relay,EMAIL_RELAY_CONFIGURED:true,MAIL_LEDGER_VERIFIED:true,MONITOR_SERVICE_TOKEN:token},'redirect-relay',payload),relay+'/api/monitor/email-relay'],
  ['provider',()=>handleEmailRelay(request('/api/monitor/email-relay',{id:'redirect-provider',payload}),provider),'https://api.resend.com/emails'],
  ['schedule',()=>runStatelessSchedule({SITE_MONITOR_URL:site,MONITOR_SERVICE_TOKEN:token}),site+'/api/monitor/scheduled']
 ];
 for(const [name,operation,expectedURL]of operations){let calls=0,parsed=0;await mocked(async(url,options)=>{calls++;assert.equal(String(url),expectedURL);assert.equal(options.redirect,'manual');assert.ok(options.headers.Authorization);const response=new Response('private redirect body',{status:302,headers:{Location:'https://untrusted.example.test/collect'}});response.json=async()=>{parsed++;throw Error('Redirect body must not be parsed')};return response},async()=>{if(name==='config'){const result=await operation();assert.equal(result.EMAIL_RELAY_CONFIGURED,false);assert.deepEqual(result.EMAIL_RELAY_DIAGNOSTIC,{code:'redirect_rejected',status:302})}else if(name==='provider'){assert.equal((await operation()).status,502)}else await assert.rejects(operation(),/redirect rejected/)});assert.equal(calls,1,name);assert.equal(parsed,0,name)}
});

test('legacy authenticated monitor proxy rejects redirects without forwarding credentials or visitor identity',async()=>{
 for(const method of ['GET','POST']){let calls=0,parsed=0;await mocked(async(url,options)=>{calls++;assert.equal(String(url),relay+'/api/monitor/status');assert.equal(options.redirect,'manual');assert.equal(options.headers.get('Authorization'),'Bearer '+token);assert.equal(options.headers.get('oai-authenticated-user-id'),'fixture-person');const response=new Response('redirect body',{status:302,headers:{Location:'https://untrusted.example.test/collect'}});response.json=async()=>{parsed++;throw Error('Redirect must not be parsed')};return response},async()=>{const response=await proxyMonitor(new Request(site+'/api/monitor/status',{method,headers:{'oai-authenticated-user-id':'fixture-person'},...(method==='POST'?{body:'{}'}:{})}),{BACKGROUND_MONITOR_URL:relay,MONITOR_SERVICE_TOKEN:token});assert.equal(response.status,502);assert.deepEqual(await response.json(),{error:'Background monitor redirect rejected'})});assert.equal(calls,1);assert.equal(parsed,0)}
});

test('scheduled evidence still runs once after a road or archive failure and never retries notification delivery',async()=>{
 const results=[],error=Error('road source failed'),db=database();
 const response=await handleSiteScheduled(request('/api/monitor/scheduled',{}),{...provider,DB:db},()=>runScheduledSourceChecks(
  async()=>{results.push('road');throw error},
  async()=>{results.push('push');throw Error('must not send')},
  async()=>{results.push('evidence');await db.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind('fixture:forecast','{}',new Date().toISOString()).run();return {forecast:{state:'reported'}}}
 ));
 assert.equal(response.status,503);assert.deepEqual(results,['road','evidence']);
 assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM evidence_cache WHERE cache_key=?').get('fixture:forecast').n,1);
 assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM email_outbox').get().n,0);
 await assert.rejects(runScheduledSourceChecks(()=>{throw error},()=>{throw Error('must not send')},()=>{throw Error('evidence also unavailable')}),e=>e===error);
});
test('scheduled source receipts are isolated from push failure and respect pause or duplicate checks',async()=>{
 let pushes=0,reads=0;
 const push=()=>{pushes++;throw Error('push unavailable')},evidence=()=>{reads++;return {forecast:{state:'unavailable'},resortHour:{state:'reported'},returnWeather:{state:'not-due'}}};
 assert.deepEqual(await runScheduledSourceChecks(()=>({state:'partial',changes:0}),push,evidence),{state:'partial',changes:0,push:{state:'failed'},forecast:{state:'unavailable'},resortHour:{state:'reported'},returnWeather:{state:'not-due'}});
 for(const state of ['paused','already_running','recently_checked'])assert.deepEqual(await runScheduledSourceChecks(()=>({state}),push,evidence),{state});
 assert.equal(pushes,1);assert.equal(reads,1);
 const out=await runScheduledSourceChecks(()=>({state:'ok',changes:1}),()=>({state:'ok'}),()=>{throw Error('D1 unavailable')});
 assert.deepEqual(out,{state:'ok',changes:1,push:{state:'ok'},sourceChecks:{state:'unavailable'}});
});
