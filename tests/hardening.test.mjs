// Hardening for the soft launch: what a page may run, what a link may open,
// who can take a notification place, and what the page shows when email
// alerts are premium.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {createECDH} from 'node:crypto';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
import {pushAPI,runPushCycle} from '../worker/push.js';
const base='https://tahoe-signal.escape4242.chatgpt.site',html=fs.readFileSync('app.html','utf8');
const built=async()=>{execFileSync(process.execPath,['build.mjs']);return (await import(pathToFileURL('dist/server/index.js').href+'?hardening='+Date.now())).default};
const get=(worker,path,env={})=>worker.fetch(new Request(base+path),env);

test('every page response runs its scripts under a fresh nonce and nothing else',async()=>{
 const worker=await built(),first=await get(worker,'/'),second=await get(worker,'/'),body=await first.text();
 const policy=first.headers.get('Content-Security-Policy'),nonce=policy.match(/script-src 'self' 'nonce-([A-Za-z0-9_-]{20,})'(;|$)/)?.[1];
 assert.ok(nonce,'the policy names one nonce: '+policy);
 assert.doesNotMatch(policy.match(/script-src[^;]*/)[0],/unsafe-inline|unsafe-eval|https:|\*/);
 for(const rule of ["default-src 'self'","connect-src 'self'","object-src 'none'","base-uri 'none'","form-action 'self'","frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com https://*.openai.com"])assert.ok(policy.includes(rule),rule);
 assert.equal(first.headers.get('Content-Security-Policy-Report-Only'),null);
 assert.deepEqual(body.match(/<script\b[^>]*>/g).slice(0,1),['<script nonce="'+nonce+'">']);
 assert.ok(body.includes('<script nonce="'+nonce+'" type="module">'));
 assert.ok(body.includes('<script nonce="'+nonce+'" type="application/ld+json">'));
 assert.doesNotMatch(body,/__TAHOE_SCRIPT_NONCE__/);
 assert.notEqual(second.headers.get('Content-Security-Policy'),policy,'each response has its own nonce');
});

test('the policy can be set to report only or switched off without breaking the page',async()=>{
 const worker=await built();
 const report=await get(worker,'/',{CONTENT_SECURITY_POLICY:'report'});
 assert.match(report.headers.get('Content-Security-Policy-Report-Only'),/script-src 'self' 'nonce-/);
 assert.equal(report.headers.get('Content-Security-Policy'),"object-src 'none'; base-uri 'none'; frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com https://*.openai.com");
 const off=await get(worker,'/',{CONTENT_SECURITY_POLICY:'off'});
 assert.equal(off.headers.get('Content-Security-Policy'),null);assert.equal(off.headers.get('Content-Security-Policy-Report-Only'),null);
 for(const response of [report,off])assert.doesNotMatch(await response.text(),/__TAHOE_SCRIPT_NONCE__/);
});

test('the privacy, Labs and unsubscribe pages carry the same policy',async()=>{
 const worker=await built();
 for(const path of ['/privacy','/labs','/unsubscribe?token=bad']){const response=await get(worker,path,path.startsWith('/unsubscribe')?{DB:database(),MONITOR_SERVICE_TOKEN:'x'}:{});assert.match(response.headers.get('Content-Type'),/^text\/html/,path);assert.match(response.headers.get('Content-Security-Policy')||'',/frame-ancestors 'self' https:\/\/chatgpt\.com/,path)}
});

test('the page has no inline event handler and builds no link or attribute from an unescaped value',()=>{
 const markup=html.slice(0,html.indexOf('<script type="module">')),script=html.slice(html.indexOf('<script type="module">'));
 assert.doesNotMatch(markup,/\son[a-z]+\s*=/i,'no inline handler in the markup');
 assert.doesNotMatch(script,/\son(?:error|load|click|change|input|submit|focus|blur)\s*=\s*["'\\]/i,'no inline handler in markup the page builds');
 assert.equal((html.match(/<script\b/g)||[]).length,3,'two executable scripts and one structured-data script, all marked for a nonce');
 assert.deepEqual(script.match(/href="'\+(?!esc\()[^+]{0,40}/g)||[],[]);
 assert.ok(script.includes(`data-compare="'+esc(e.serverId)+'"`));
});

test('a link from a report cannot run as a script or data address, and a failed radar tile is hidden',()=>{
 // The two guards are the first statements of the page script, before anything is drawn.
 const guards=html.slice(html.indexOf('<script type="module">\n')+23).split('\n').slice(0,5).filter(line=>line.startsWith('window.addEventListener('));
 assert.equal(guards.length,2);
 const listeners={},window={addEventListener:(type,handler,capture)=>{listeners[type]={handler,capture}}};
 new Function('window',guards.join('\n'))(window);
 const click=href=>{let stopped=false;listeners.click.handler({target:{closest:()=>({getAttribute:()=>href})},preventDefault(){stopped=true}});return stopped};
 assert.equal(listeners.click.capture,true);
 for(const href of ['javascript:alert(1)',' JavaScript:alert(1)','data:text/html,<script>alert(1)</script>','vbscript:x'])assert.equal(click(href),true,href);
 for(const href of ['https://roads.dot.ca.gov/','http://example.test/','#alerts','/lifts/heavenly','mailto:a@b.co',''])assert.equal(click(href),false,href);
 listeners.click.handler({target:{closest:()=>null},preventDefault(){throw Error('not a link')}});
 const tile={classList:{contains:name=>name==='radar-tile'},dataset:{},style:{}};listeners.error.handler({target:tile});
 assert.deepEqual([tile.dataset.failed,tile.style.visibility],['1','hidden']);
 listeners.error.handler({target:{}});
});

const b64=v=>Buffer.from(v).toString('base64url'),pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const pushEnv=async()=>({DB:database(),PUSH_VAPID_PUBLIC:b64(await crypto.subtle.exportKey('raw',pair.publicKey)),PUSH_VAPID_PRIVATE:JSON.stringify(await crypto.subtle.exportKey('jwk',pair.privateKey))});
const device=(n,address,watches=[{kind:'road',road:'80',mode:'chains'}])=>new Request(base+'/api/push/subscribe',{method:'POST',headers:{'X-Tahoe-Push-Key':b64(Buffer.alloc(32,n)),Origin:base,...(address?{'CF-Connecting-IP':address}:{})},body:JSON.stringify({subscription:{endpoint:'https://web.push.apple.com/device-'+n,keys:{p256dh:b64(createECDH('prime256v1').generateKeys()),auth:b64(Buffer.alloc(16,n))}},watches})});

test('one network cannot take every notification place, and only a fingerprint of its address is kept',async()=>{
 const env=await pushEnv();
 for(let n=1;n<=6;n++)assert.equal((await pushAPI(device(n,'203.0.113.7'),env)).status,200,'device '+n);
 const refused=await pushAPI(device(7,'203.0.113.7'),env);assert.equal(refused.status,429);assert.match((await refused.json()).error,/this network today/);
 assert.equal((await pushAPI(device(8,'198.51.100.2'),env)).status,200,'another network is not affected');
 assert.equal((await pushAPI(device(1,'203.0.113.7',[]),env)).status,200,'a device already enabled can still change its watches');
 assert.equal(env.DB.sql.prepare('SELECT COUNT(*) n FROM push_devices').get().n,7);
 assert.doesNotMatch(JSON.stringify(env.DB.sql.prepare('SELECT * FROM push_registrations').all()),/203\.0\.113\.7|198\.51\.100\.2/);
 // A day later the same network may add devices again.
 env.DB.sql.prepare('UPDATE push_registrations SET created=created-?').run(86400001);
 assert.equal((await pushAPI(device(7,'203.0.113.7'),env)).status,200);
 // Without a network address from the host there is nothing to count; the overall cap still holds.
 const plain=await pushEnv();for(let n=1;n<=8;n++)assert.equal((await pushAPI(device(n,null),plain)).status,200);
});

test('a device that watches nothing and was never reached gives its place back after two weeks',async()=>{
 const env=await pushEnv(),now=Date.parse('2026-12-25T18:05:00Z'),old=now-15*86400000;
 for(const [n,watches] of [[1,[]],[2,[]],[3,[{kind:'road',road:'80',mode:'chains'}]],[4,[]]])assert.equal((await pushAPI(device(n,null,watches),env)).status,200);
 const id=n=>env.DB.sql.prepare('SELECT id FROM push_devices WHERE endpoint=?').get('https://web.push.apple.com/device-'+n)?.id;
 env.DB.sql.prepare('UPDATE push_devices SET created=? WHERE endpoint IN (?,?,?)').run(old,'https://web.push.apple.com/device-1','https://web.push.apple.com/device-2','https://web.push.apple.com/device-3');
 env.DB.sql.prepare('UPDATE push_devices SET last_accepted=? WHERE endpoint=?').run(old,'https://web.push.apple.com/device-2');
 await runPushCycle(env,async()=>null,now,async()=>({state:'accepted'}),true);
 assert.deepEqual([1,2,3,4].map(n=>!!id(n)),[false,true,true,true],'only the old, empty, never-reached device is removed');
});

const el=(app,id)=>app.elements.get(id),shown=(app,...ids)=>ids.filter(id=>!el(app,id).hidden);
const state=settings=>"personalSubscription="+JSON.stringify(settings)+";personalLoadStatus='ready';state.storageUnavailable=false;state.backgroundUnavailable=false;renderPersonalPreferences()";
const signedIn=extra=>({signedIn:true,email:'reader@example.test',accountEmail:'reader@example.test',version:0,saved:false,existing:false,subscribed:false,deliveryReady:true,preferences:{roads:[],resorts:{},cadenceMinutes:30,verbosity:'standard',urgentRoads:true,quietResorts:true,hours:{start:'06:00',end:'16:00'}},...extra});

test('when email is premium the page says so, offers no sign-up and keeps the private-link request',async()=>{
 const app=page({now:'2026-12-25T17:15:00Z'});await app.settle();
 app.run("emailAlertsMode='premium';"+state({signedIn:false,emailAlerts:'premium'}));
 assert.equal(el(app,'personalAlertStatus').textContent,'Email alerts are a premium feature. On-screen watches and phone notifications are free and need no email.');
 assert.deepEqual(shown(app,'personalSignIn','emailAddressField','beginNewSubscription','subscriptionChoices'),['personalSignIn','emailAddressField']);
 assert.match(el(app,'personalSignInHelp').textContent,/^Already have email alerts\? Get your private link by email\./);
 assert.equal(app.run('emailLocked()'),true);
 // Choices made on this device before email became premium do not reopen sign-up.
 app.run("localFollowDraft={version:1,actions:[{kind:'road',id:'80',selected:true}],requiresReview:false};renderPersonalPreferences()");
 assert.equal(el(app,'subscriptionChoices').hidden,true);assert.match(el(app,'localFollowDraftMessage').textContent,/Email alerts are a premium feature\. These choices stay on this device\./);
 // A public copy keeps pointing to the main site, where email choices are kept.
 app.run("window.tahoePublicCopy=true;localFollowDraft={version:1,actions:[],requiresReview:false};renderPersonalPreferences()");
 assert.match(el(app,'personalAlertStatus').textContent,/kept on the main Ridgepop site/);assert.equal(el(app,'emailOnMainSite').hidden,false);
});

test('a signed-in address without email alerts is told so and cannot save; one with them is not held back',async()=>{
 const app=page({now:'2026-12-25T17:15:00Z'});await app.settle();
 app.run("emailAlertsMode='premium';"+state(signedIn({emailAlerts:'premium',premium:false})));
 assert.match(el(app,'personalAlertStatus').textContent,/premium feature, and this address does not have them/);
 assert.equal(el(app,'savePersonalAlerts').disabled,true);assert.equal(el(app,'subscriptionChoices').hidden,true);
 for(const allowed of [{premium:true},{existing:true,version:2,saved:true}]){
  app.run(state(signedIn({emailAlerts:'premium',premium:false,...allowed})));
  assert.equal(app.run('emailLocked()'),false);assert.equal(el(app,'savePersonalAlerts').disabled,false);assert.equal(el(app,'subscriptionChoices').hidden,false);
  assert.doesNotMatch(el(app,'personalAlertStatus').textContent,/premium/);
 }
});

test('the page learns the mode from the service, and open sign-up looks as it did',async()=>{
 const app=page({now:'2026-12-25T17:15:00Z'});await app.settle();
 assert.equal(app.run('emailAlertsMode'),'premium'); // Signup stays locked until the service explicitly enables it.
 app.run("personalLoadPromise=null;fetch=async()=>Response.json({signedIn:false,emailAlerts:'premium'})");await app.run('loadPersonalSubscription()');
 assert.equal(app.run('emailAlertsMode'),'premium');assert.equal(app.run('emailLocked()'),true);
 app.run("personalLoadPromise=null;fetch=async()=>Response.json({signedIn:false,emailAlerts:'open'})");await app.run('loadPersonalSubscription()');
 app.run("state.storageUnavailable=false;state.backgroundUnavailable=false;renderPersonalPreferences()");
 assert.equal(app.run('emailLocked()'),false);
 assert.equal(el(app,'personalAlertStatus').textContent,'This browser is not linked to your email alerts yet.');
 assert.deepEqual(shown(app,'personalSignIn','emailAddressField','beginNewSubscription','subscriptionChoices'),['personalSignIn','emailAddressField','beginNewSubscription']);
 assert.doesNotMatch(html,/Subscribe to email updates/);
});

test('Ridgepop domain serves branded links and install metadata while preserving old entry points',async()=>{
 const worker=await built();
 const get=(host,path='/',method='GET')=>worker.fetch(new Request('https://'+host+path,{method}));
 const main=await (await get('ridgepop.com')).text();
 assert.ok(main.includes("const PUBLIC_SHARE_URL='https://ridgepop.com/'"));
 assert.ok(main.includes('property="og:url" content="https://ridgepop.com/"'));
 assert.ok(main.includes('href="https://huckfinn.ai/labs/"'));
 assert.ok(main.includes('aria-label="Ridgepop home"'));
 assert.ok((await (await get('ridgepop.com','/labs/')).text()).includes('href="https://ridgepop.com/"'));
 assert.equal((await (await get('ridgepop.com','/tahoe.webmanifest')).json()).name,'Ridgepop');
 assert.equal((await get('www.ridgepop.com','/roads?a=1')).headers.get('Location'),'https://ridgepop.com/roads?a=1');
 assert.equal((await get('ridgepop.com','/api/ridgepop-ready','HEAD')).headers.get('X-Ridgepop-Site'),'ridgepop-v1');
 assert.equal((await get('example.org','/api/ridgepop-ready','HEAD')).headers.get('X-Ridgepop-Site'),null);
});
