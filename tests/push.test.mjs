import {nvClosurePushRoads} from '../worker/nevada-closure-receipt.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createECDH,createPublicKey,verify,hkdfSync,createDecipheriv} from 'node:crypto';
import vm from 'node:vm';
import {database} from './database.mjs';
import {pushEncrypt,pushAuthorization,sendDevicePush,pushAPI,runPushTests,runPushCycle,pushChange,pushSnapshot,PUSH_SERVICE_WORKER} from '../worker/push.js';
const b64=v=>Buffer.from(v).toString('base64url');
const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const publicKey=b64(await crypto.subtle.exportKey('raw',pair.publicKey)),privateKey=await crypto.subtle.exportKey('jwk',pair.privateKey);
const receiver=createECDH('prime256v1');const peer=receiver.generateKeys();const auth=Buffer.alloc(16,42);
const subscription={endpoint:'https://web.push.apple.com/example-device',keys:{p256dh:b64(peer),auth:b64(auth)}};
function env(){return {DB:database(),PUSH_VAPID_PUBLIC:publicKey,PUSH_VAPID_PRIVATE:JSON.stringify(privateKey)}}
const token=b64(Buffer.alloc(32,7)),other=b64(Buffer.alloc(32,9)),origin='https://tahoe-signal.escape4242.chatgpt.site';
const watch={kind:'road',road:'80',mode:'chains'},watch2={kind:'snow',area:'heavenly',point:''};
const req=(action,body,key=token,extra={})=>new Request(origin+'/api/push/'+action,{method:body===undefined?'GET':'POST',headers:{'X-Tahoe-Push-Key':key,Origin:origin,...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
const register=(e,watches=[watch])=>pushAPI(req('subscribe',{subscription,watches}),e);
const freshRoad=(now,status,report)=>[{road:'80',status,report,observed:new Date(now).toISOString()}];
test('RFC 8291 encrypted payload decrypts through independent Node ECDH/HKDF/AES-GCM',async()=>{
 const payload={title:'Ridgepop',body:'snow measured',url:'/#alerts'},record=Buffer.from(await pushEncrypt(subscription,payload));
 const salt=record.subarray(0,16),size=record.readUInt32BE(16),server=record.subarray(21,21+record[20]),cipher=record.subarray(21+record[20]);assert.equal(size,4096);assert.equal(server.length,65);
 const shared=receiver.computeSecret(server),ikm=Buffer.from(hkdfSync('sha256',shared,auth,Buffer.concat([Buffer.from('WebPush: info\0'),peer,server]),32)),key=hkdfSync('sha256',ikm,salt,'Content-Encoding: aes128gcm\0',16),nonce=hkdfSync('sha256',ikm,salt,'Content-Encoding: nonce\0',12);
 const d=createDecipheriv('aes-128-gcm',key,nonce);d.setAuthTag(cipher.subarray(-16));const clear=Buffer.concat([d.update(cipher.subarray(0,-16)),d.final()]);assert.equal(clear.at(-1),2);assert.deepEqual(JSON.parse(clear.subarray(0,-1)),payload)
});
test('RFC 8292 VAPID signature and audience validate independently',async()=>{
 const e=env(),header=await pushAuthorization(e,subscription.endpoint,Date.UTC(2026,11,21,22));const match=header.match(/^vapid t=([^,]+), k=(.+)$/);assert.equal(match[2],publicKey);
 const [h,p,signature]=match[1].split('.'),claims=JSON.parse(Buffer.from(p,'base64url'));assert.equal(claims.aud,'https://web.push.apple.com');assert.equal(claims.exp,Date.UTC(2026,11,21,23)/1000);
 const key=createPublicKey({key:{kty:'EC',crv:'P-256',x:privateKey.x,y:privateKey.y},format:'jwk'});assert.ok(verify('sha256',Buffer.from(h+'.'+p),{key,dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url')))
});
test('provider HTTP request is encrypted, nonredirecting and distinguishes expiration from acceptance',async()=>{
 const e=env();let calls=0;const payload={title:'test',body:'hello'};
 const accepted=await sendDevicePush(e,subscription,payload,async(url,opt)=>{calls++;assert.equal(url,subscription.endpoint);assert.equal(opt.redirect,'manual');assert.equal(opt.headers['Content-Encoding'],'aes128gcm');assert.ok(opt.headers.Authorization.startsWith('vapid t='));assert.ok(opt.body.length>100);return new Response(null,{status:201})});
 assert.equal(accepted.state,'accepted');assert.equal(calls,1);assert.equal((await sendDevicePush(e,subscription,payload,async()=>new Response(null,{status:410}))).state,'expired');assert.equal((await sendDevicePush(e,subscription,payload,async()=>{throw Error('network')})).state,'uncertain')
});
test('per-device enrollment, ownership isolation, duplicate endpoint protection, validation and disable',async()=>{
 const e=env();assert.equal((await register(e)).status,200);assert.equal((await (await pushAPI(req('status'),e)).json()).watchCount,1);
 assert.equal((await (await pushAPI(req('status',undefined,other),e)).json()).enabled,false);
 assert.equal((await pushAPI(req('subscribe',{subscription,watches:[watch]},other),e)).status,409);
 assert.equal((await pushAPI(req('subscribe',{subscription:{...subscription,endpoint:'https://127.0.0.1/private'},watches:[watch]},other),e)).status,400);
 assert.equal((await pushAPI(req('subscribe',{subscription,watches:[{kind:'road',road:'99',mode:'any'}]}),e)).status,400);
 assert.equal((await pushAPI(req('disable',{},token,{Origin:'https://evil.example'}),e)).status,403);
 assert.equal((await pushAPI(req('disable',{},token),e)).status,200);assert.equal((await (await pushAPI(req('status'),e)).json()).enabled,false);
 const emails=e.DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get();assert.equal(emails.n,0)
});
test('delayed real test is durable, one fixed message, no immediate delivery, independent of browser',async()=>{
 const e=env();await register(e);let sent=0;const send=async(_,sub,payload)=>{sent++;assert.equal(sub.endpoint,subscription.endpoint);assert.match(payload.title,/test/);return {state:'accepted',status:201}};
 const queued=await pushAPI(req('test',{}),e,send);assert.equal(queued.status,202);const d=await queued.json(),due=Date.parse(d.due);assert.equal(sent,0);
 assert.equal((await pushAPI(req('test',{}),e)).status,429);assert.equal((await runPushTests(e,due-1,send)).attempted,0);assert.equal((await runPushTests(e,due+1,send)).accepted,1);assert.equal((await runPushTests(e,due+2000,send)).attempted,0);assert.equal(sent,1);
 const status=await (await pushAPI(req('status'),e)).json();assert.equal(status.testState,'accepted');assert.ok(status.lastAccepted)
});
test('routine cycle seeds without sending, detects genuine road changes, skips unrelated or stale data, avoids duplicate delivery',async()=>{
 const e=env();await register(e);let now=Date.UTC(2026,11,21,20),status='chains',report='Chains required near Donner';let sent=0;const send=async(_,sub,payload)=>{sent++;assert.equal(sub.endpoint,subscription.endpoint);assert.match(payload.body,/I-80/);return {state:'accepted'}},read=async k=>{assert.equal(k,'roads');return freshRoad(now,status,report)};
 assert.equal((await runPushCycle(e,read,now,send,true)).accepted,0);assert.equal(sent,0);now+=300001;status='clear';report='No restrictions';assert.equal((await runPushCycle(e,read,now,send,true)).accepted,1);assert.equal(sent,1);
 now+=300001;assert.equal((await runPushCycle(e,read,now,send,true)).accepted,0);assert.equal(sent,1);
 now+=300001;assert.equal((await runPushCycle(e,()=>freshRoad(now-900000,'closure','stale'),now,send,true)).accepted,0);
 const d=await (await pushAPI(req('status'),e)).json();assert.equal(d.deliveryState,'accepted');assert.equal(d.dailyCount,1);assert.equal(e.DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0)
});
test('fresh measured snow only, separate station labels, accumulated material change and stale feed rejection',()=>{
 const now=Date.UTC(2026,11,21,20),r={id:'heavenly',issuedAt:new Date(now-3600000).toISOString(),observedAt:new Date(now).toISOString(),stations:[{name:'Base',last24:'12',storm:null},{name:'Summit',last24:'14'}]};const feeds={snow:{reports:[r]}};
 assert.deepEqual(pushSnapshot(watch2,feeds,now),{__issue:r.issuedAt,'Base 24h snow':'12″','Summit 24h snow':'14″'});const prior={__issue:new Date(now-7200000).toISOString(),'Base 24h snow':'12″'};assert.equal(pushChange(watch2,prior,{__issue:r.issuedAt,'Base 24h snow':'13″'}),null);assert.match(pushChange(watch2,prior,{__issue:r.issuedAt,'Base 24h snow':'15″'}).body,/15″/);
 r.stale=true;assert.equal(pushSnapshot(watch2,feeds,now),null);
});
test('service worker shows an actual push notification and same-origin click navigates',async()=>{
 const events={},shown=[],opened=[];const self={location:{origin},addEventListener:(n,f)=>events[n]=f,registration:{showNotification:async(...args)=>shown.push(args)}},clients={matchAll:async()=>[],openWindow:async u=>opened.push(u)};
 vm.runInNewContext(PUSH_SERVICE_WORKER,{self,clients,URL,Date});let promise;events.push({data:{json:()=>({title:'Ridgepop',body:'I-80 chains lifted',url:'/#roads'})},waitUntil:p=>promise=p});await promise;assert.equal(shown[0][0],'Ridgepop');assert.equal(shown[0][1].body,'I-80 chains lifted');
 events.notificationclick({notification:{close(){},data:shown[0][1].data},waitUntil:p=>promise=p});await promise;assert.equal(opened[0],origin+'/#roads');
 events.push({data:{json:()=>({url:'https://evil.example'})},waitUntil:p=>promise=p});await promise;assert.equal(shown[1][1].data.url,origin+'/#alerts')
});
test('queued test reaches simulated browser and records display and click independently',async()=>{
 const e=env();await register(e);
 const queued=await (await pushAPI(req('test',{}),e)).json(),events={},entries=new Map(),opened=[];
 let shown,work;
 const self={location:{origin},addEventListener:(n,f)=>events[n]=f,registration:{showNotification:async(title,options)=>{shown=options}}};
 const clients={matchAll:async()=>[],openWindow:async url=>opened.push(url)};
 const caches={open:async()=>({match:async key=>entries.get(key)?.clone(),put:async(k,r)=>entries.set(k,r)})};
 vm.runInNewContext(PUSH_SERVICE_WORKER,{self,clients,caches,Response,Date,URL});
 const sent=await runPushTests(e,Date.parse(queued.due)+1,async(_,sub,payload)=>{
  events.push({data:{json:()=>payload},waitUntil:p=>work=p});await work;
  return {state:'accepted',status:201};
 });
 const read=async()=> {const receipt=await entries.get('/local-push-test').clone().json();assert.equal(receipt.at,queued.testAt);return receipt.stage;};
 assert.equal(sent.accepted,1);assert.equal(await read(),'display');assert.equal(opened.length,0);
 events.notificationclick({notification:{close(){},data:shown.data},waitUntil:p=>work=p});await work;
 assert.equal(await read(),'opened');assert.deepEqual(opened,[origin+'/#alerts']);
 // A prior queued message can be displayed late but cannot replace a newer proof.
 events.push({data:{json:()=>({title:'Ridgepop test',testAt:queued.testAt-600000,url:'/#alerts'})},waitUntil:p=>work=p});await work;
 assert.equal(await read(),'opened');
});
test('subscription rotation isolates queued tests and receipts while preserving cooldown',async()=>{
 for(const phase of ['queued','sending','accepted']){
  const e=env();await register(e);
  const due=Date.parse((await (await pushAPI(req('test',{}),e)).json()).due);
  const replacement=phase==='sending'?{...subscription,keys:{...subscription.keys,auth:b64(Buffer.alloc(16,43))}}:{...subscription,endpoint:subscription.endpoint+'-new'};
  const rotate=async()=>assert.equal((await pushAPI(req('subscribe',{subscription:replacement,watches:[watch]}),e)).status,200);
  if(phase==='queued')await rotate();
  const result=await runPushTests(e,due+1,async()=>{if(phase==='sending')await rotate();return {state:'accepted'}});
  if(phase==='queued')assert.equal(result.attempted,0);
  if(phase==='accepted'){
   assert.ok((await (await register(e,[watch2])).json()).lastAccepted);
   await rotate();
  }
  const status=await (await pushAPI(req('status'),e)).json();
  for(const key of ['testState','lastAccepted','lastTest','lastChecked','testDue'])assert.equal(status[key],null,key);
  assert.equal((await pushAPI(req('test',{}),e)).status,429);
 }
});
test('snow alerts ignore conflicting values under the same report timestamp',()=>{
 const issuedAt='2026-12-30T14:43:00Z',r={id:'heavenly',issuedAt,observedAt:'2026-12-30T18:00:00Z',stations:[{name:'Resort station',last24:'0',overnight:'0',storm:'10'}],sameStampRevisions:[{issuedAt,stations:[{name:'Resort station',last24:'4',overnight:'4',storm:'10'}]}]};
 const w={kind:'snow',area:'heavenly'},v=pushSnapshot(w,{snow:{reports:[r]}},Date.parse('2026-12-30T18:00:00Z'));
 assert.deepEqual(v,{__issue:new Date(issuedAt).toISOString(),'Resort station Storm snow':'10″'});assert.equal(pushChange(w,{__issue:'2026-12-30T14:30:00Z','Resort station 24h snow':'4″','Resort station Overnight':'4″','Resort station Storm snow':'10″'},v),null);
});
test('A05 two devices stay independent when one changes topic, pauses or unsubscribes after reservation',async()=>{
 for(const action of ['disable','pause','change']){
  const e=env(),second={...subscription,endpoint:subscription.endpoint+'-two'};
  assert.equal((await register(e)).status,200);
  assert.equal((await pushAPI(req('subscribe',{subscription:second,watches:[watch]},other),e)).status,200);
  let now=Date.UTC(2026,11,30,15),sent=[];
  const send=async(_,s)=>{sent.push(s.endpoint);return {state:'accepted'}};
  await runPushCycle(e,()=>freshRoad(now,'chains','Chains required'),now,send,true);
  now+=300001;
  const batch=e.DB.batch.bind(e.DB);let edited=false;
  e.DB.batch=async statements=>{
   const result=await batch(statements);
   if(!edited&&e.DB.sql.prepare("SELECT count(*) n FROM push_devices WHERE delivery_state='attempted'").get().n===2){
    edited=true;
    const response=await pushAPI(action==='disable'?req('disable',{}):req('subscribe',{subscription,watches:action==='pause'?[]:[watch2]}),e);
    assert.equal(response.status,200);
   }
   return result;
  };
  const run=await runPushCycle(e,()=>freshRoad(now,'clear','No restrictions'),now,send,true);
  assert.equal(edited,true);assert.deepEqual(sent,[second.endpoint]);assert.equal(run.attempted,1);
  assert.equal(e.DB.sql.prepare('SELECT SUM(daily_count) total FROM push_devices').get().total,1);
  assert.equal(e.DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 }
});
test('A07 parking timing follows a synthetic notification from feed capture through browser receipt',async t=>{
 const {page}=await import('./page-harness.mjs');
 const e=env(),start=Date.parse('2026-12-30T07:30:00-08:00');
 let now=start-300001,full=false,payload;
 t.mock.method(Date,'now',()=>now);
 await register(e,[{kind:'parking',area:'heavenly',point:''}]);
 const read=()=>[{id:'heavenly',relay:{observedAt:new Date(now).toISOString()},latestParking:{text:full?'Lot full':'Lot open',publishedAt:new Date(now).toISOString(),categoryObservedAt:new Date(now).toISOString()}}];
 const send=async(_,sub,p)=>{payload=p;return {state:'accepted'}};
 await runPushCycle(e,read,now,send,true);
 full=true;now=start;
 const result=await runPushCycle(e,read,now,send,true);
 assert.equal(result.accepted,1);assert.equal(payload.parking.area,'heavenly');
 const p=page({now:'2026-12-30T16:00:00Z'});await p.settle();
 const verdict=r=>p.run("parkingTimingText("+JSON.stringify(r)+",'2026-12-30T07:45')");
 assert.match(verdict(null),/unverified/);
 for(const [minutes,expected]of [[20,/5 min late/],[10,/5 min to act/],[15,/at the deadline/]]){
  const events={},entries=new Map(),shown=[];let work;
  const self={location:{origin},addEventListener:(n,f)=>events[n]=f,registration:{showNotification:async title=>shown.push(title)}};
  const caches={open:async()=>({match:async key=>entries.get(key)?.clone(),put:async(key,r)=>entries.set(key,r)})};
  now=start+minutes*60000;
  vm.runInNewContext(PUSH_SERVICE_WORKER,{self,clients:{matchAll:async()=>[]},caches,Response,Date,URL});
  events.push({data:{json:()=>payload},waitUntil:p=>work=p});await work;
  const record=await entries.get('/local-parking-heavenly').clone().json();
  assert.equal(record.receivedAt,now);assert.equal(record.capturedAt,start);assert.equal(record.processedAt,start);assert.equal(record.dispatchedAt,start);
  assert.match(verdict(record),expected);assert.match(verdict({...record,receivedAt:start-1}),/unverified/);
  assert.deepEqual(shown,['Ridgepop']);
  assert.equal(record.body,undefined);
 }
});

test('storm-window device watch persists and sends one improved forecast alert from the unattended cycle',async()=>{
 const e=env();let now=Date.now();const w={kind:'storm-trip',route:'north',direction:'east',duration:220,horizon:6,expires:now+6*3600000};
 assert.equal((await register(e,[w])).status,200);const status=await (await pushAPI(req('status'),e)).json();assert.equal(status.stormTrips[0].route,'north');
 const names=['Vallejo','Fairfield','Vacaville','Davis','West Sacramento','Sacramento','Roseville','Auburn','Colfax','Donner Summit','Truckee','Tahoe City'];
 let rain=true,restricted=false,calls=0;
 const read=async key=>{const iso=new Date(now-10000).toISOString();if(key==='roads')return ['return:80','80','89'].map(road=>({road,status:restricted?'closure':road==='return:80'?'report':'clear',report:restricted?'Road closed':'No restrictions',observed:iso,bulletin:{publishedAt:iso,checkedAt:iso,tripCheck:{directions:['east','south'],chpAt:iso,oldestPoint:iso}}}));assert.equal(key,'storm-trip');return {laneClosures:{retrievedAt:iso,districts:[3,4,10].map(district=>({district,current:true,issuedAt:iso,unknown:0})),rows:[]},points:names.map(name=>({name,issuedAt:iso,gridIssuedAt:iso,gridElevationDifferenceFt:0,roadElevationFt:name==='Donner Summit'?7239:null,elevationFt:1000,warnings:[],hours:Array.from({length:36},(_,i)=>({start:now-3600000+i*3600000,end:now+i*3600000,forecast:rain?'Rain':'Cloudy',temperatureF:50,precipChance:rain?80:10,gustMph:10,snowLevelFt:10000,daylight:true}))}))}};
 const send=async(_,sub,payload)=>{calls++;assert.match(payload.body,/Forecast window improved/);assert.match(payload.body,/not road clearance/);assert.equal(payload.url,'/#plan');return {state:'accepted'}};
 assert.equal((await runPushCycle(e,read,now,send,true)).accepted,0);
 now+=300001;rain=false;restricted=true;assert.equal((await runPushCycle(e,read,now,send,true)).accepted,0);
 now+=300001;restricted=false;assert.equal((await runPushCycle(e,read,now,send,true)).accepted,1);
 now+=300001;assert.equal((await runPushCycle(e,read,now,send,true)).accepted,0);assert.equal(calls,1);
 now=w.expires+300001;assert.equal((await runPushCycle(e,read,now,send,true)).accepted,0);assert.equal(calls,1);
 assert.equal((await pushAPI(req('subscribe',{subscription,watches:[{...w,route:'unknown'}]}),e)).status,400);
});

test('public Vallejo rain watch runs with app closed and suppresses repeated or expired notifications',async()=>{
 const e=env(),now=Date.now(),w={kind:'rain-break',area:'vallejo',expires:now+6*3600000};
 assert.equal((await register(e,[w])).status,200);
 let calls=0;const read=async key=>{assert.equal(key,'rain-break');return {at:now,windows:[{start:now+600000,end:now+1800000,minutes:20}]}};
 const send=async(_,sub,p)=>{calls++;assert.match(p.body,/Central Vallejo radar/);return {state:'accepted'}};
 assert.equal((await runPushCycle(e,read,now,send,true)).accepted,1);
 assert.equal((await runPushCycle(e,read,now+300001,send,true)).accepted,0);
 assert.equal((await runPushCycle(e,read,w.expires+1,send,true)).accepted,0);
 assert.equal(calls,1);
});

test('unattended push lease catches late ticks without skipping an entire five-minute slot',async()=>{
 const e=env(),at=Date.UTC(2026,11,31,22,6,45),read=async key=>freshRoad(at,'clear','No restrictions');
 await register(e,[watch]);
 const first=await runPushCycle(e,read,at,async()=>({state:'accepted'}));assert.equal(first.state,'ok');
 const early=await runPushCycle(e,read,at+2*60000,async()=>({state:'accepted'}));assert.equal(early.state,'not_due');
 const next=await runPushCycle(e,read,Date.UTC(2026,11,31,22,10,1),async()=>({state:'accepted'}));assert.equal(next.state,'ok');
 const cfg=await (await pushAPI(req('config'),e)).json();assert.equal(cfg.lastCycle.state,'ok');assert.equal(cfg.lastPoll,'2026-12-31T22:10:01.000Z');assert.equal(cfg.lastCycle.feeds.roads,'read');
});
test('independent public radar verification continues when there are no devices',async()=>{
 const e=env(),at=Date.UTC(2026,11,31,22,20,20),keys=[];
 const r=await runPushCycle(e,async key=>{keys.push(key);return {state:'abstained',at,windows:[]}},at,undefined,false,{publicRadar:true});
 assert.deepEqual(keys,['rain-break']);assert.equal(r.state,'idle');assert.equal(r.feeds['rain-break'],'abstained');
 const cfg=await (await pushAPI(req('config'),e)).json();assert.equal(cfg.lastCycle.feeds['rain-break'],'abstained');assert.equal(cfg.lastCycle.devices,0);
});

test('S03 qualified snow observations persist in a scheduled test-device baseline, numeric notification threshold remains conservative',async()=>{
 const e=env();await register(e,[watch2]);let now=Date.now(),sent=[];
 const send=async(_env,_sub,payload)=>{sent.push(payload);return {state:'accepted',status:201}};
 const tick=async(value,extra={})=>{
  const r={id:'heavenly',issuedAt:new Date(now).toISOString(),observedAt:new Date(now).toISOString(),stations:[{name:'Base',last24:value,...extra}]};
  const result=await runPushCycle(e,async key=>key==='snow'?{reports:[r]}:null,now,send,true);
  now+=300001;
  const row=e.DB.sql.prepare('SELECT baseline FROM push_devices').get(),b=Object.values(JSON.parse(row.baseline))[0];
  return {result,v:b?.['Base 24h snow']};
 };
 assert.equal((await tick('5')).v,'5″');
 assert.equal((await tick('Trace')).v,'Trace');
 assert.equal((await tick('<0.5')).v,'<0.5″');
 assert.equal((await tick('2')).v,'2″','qualifier is not treated as an exact numeric baseline');
 assert.equal(sent.length,0);
 assert.equal((await tick('3')).v,'2″','subthreshold numeric change accumulates');
 assert.equal((await tick('4')).v,'4″');assert.equal(sent.length,1);
 assert.match(sent[0].body,/2″ → 4″/);
 await tick(null,{measurementErrors:['last24']});await tick(null);
 assert.equal(sent.length,1);
});

test('A05 revoked local permission removes only that server enrollment, even after the watch batch was reserved; retry and no email fallback',async()=>{
 const {page}=await import('./page-harness.mjs');
 const e=env(),second={...subscription,endpoint:subscription.endpoint+'-two'};
 await register(e);await pushAPI(req('subscribe',{subscription:second,watches:[watch]},other),e);
 const p=page();await p.settle();
 p.run('window.isSecureContext=true;window.Notification={permission:"granted"};var Notification=window.Notification;window.PushManager={};navigator.serviceWorker={};save("pushDeviceKey",'+JSON.stringify(token)+');pushEnabled=true;save("pushWatchSyncPending",true);save("pushTestStart",123)');
 // No live network, no real device: the actual client code calls the actual
 // worker API through a synthetic transport with its own device credential.
 let fail=true,attempts=[];
 const transport=async(action,body,key)=>{
  attempts.push({action,key});if(fail)throw Error('offline');
  const response=await pushAPI(req(action,body,key),e);if(!response.ok)throw Error('HTTP '+response.status);return response.json();
 };
 p.run('window.testTransport=null');p.run('window').testTransport=transport;p.run('devicePushRequest=(action,body,key=pushDeviceToken())=>window.testTransport(action,body,key)');
 p.run('Notification.permission="denied"');
 await p.run('restoreDevicePush()');
 assert.equal(p.run('pushEnabled'),false);assert.equal(p.run("load('pushRevocationPending',false)"),true);assert.equal(p.run('pushDeviceToken()'),token);
 assert.match(p.elements.get('notifyWatchStatus').textContent,/server removal unconfirmed/);
 assert.equal((await (await pushAPI(req('status'),e)).json()).enabled,true);
 let now=Date.UTC(2026,11,30,15),sent=[];
 const send=async(_,s)=>{sent.push(s.endpoint);return {state:'accepted'}};
 await runPushCycle(e,()=>freshRoad(now,'chains','Chains required'),now,send,true);now+=300001;
 const batch=e.DB.batch.bind(e.DB);let edited=false;fail=false;
 e.DB.batch=async statements=>{
  const result=await batch(statements);
  if(!edited&&e.DB.sql.prepare("SELECT count(*) n FROM push_devices WHERE delivery_state='attempted'").get().n===2){edited=true;await p.run('restoreDevicePush()')}
  return result;
 };
 const run=await runPushCycle(e,()=>freshRoad(now,'clear','No restrictions'),now,send,true);
 assert.equal(edited,true);assert.deepEqual(sent,[second.endpoint]);assert.equal(run.attempted,1);assert.equal(p.run("load('pushRevocationPending',false)"),false);assert.equal(p.run('pushDeviceToken()'),'');assert.equal(p.run("load('pushTestStart',0)"),0);
 assert.deepEqual(attempts.map(a=>a.key),[token,token]);assert.deepEqual(attempts.map(a=>a.action),['disable','disable']);
 assert.equal((await (await pushAPI(req('status'),e)).json()).enabled,false);assert.equal((await (await pushAPI(req('status',undefined,other),e)).json()).enabled,true);
 assert.equal(e.DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});
test('A05 provider expiration retires only the revoked device; no repeat or email fallback, other device continues',async()=>{
 const e=env(),second={...subscription,endpoint:subscription.endpoint+'-two'};
 await register(e);await pushAPI(req('subscribe',{subscription:second,watches:[watch]},other),e);
 let now=Date.UTC(2026,11,30,15),sent=[];
 const send=async(_,s)=>{sent.push(s.endpoint);return {state:s.endpoint===subscription.endpoint?'expired':'accepted',status:s.endpoint===subscription.endpoint?410:201}};
 await runPushCycle(e,()=>freshRoad(now,'chains','Chains required'),now,send,true);now+=300001;
 let run=await runPushCycle(e,()=>freshRoad(now,'clear','No restrictions'),now,send,true);
 assert.equal(run.attempted,2);assert.equal(run.accepted,1);
 assert.equal((await (await pushAPI(req('status'),e)).json()).enabled,false);
 assert.equal((await (await pushAPI(req('status',undefined,other),e)).json()).enabled,true);
 sent=[];now+=300001;run=await runPushCycle(e,()=>freshRoad(now,'chains','Chains required'),now,send,true);
 assert.deepEqual(sent,[second.endpoint]);assert.equal(run.accepted,1);assert.equal(e.DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});
test('A05 queued test is rechecked after claim, disabling one synthetic enrollment does not send its queued test or affect another',async()=>{
 const e=env(),second={...subscription,endpoint:subscription.endpoint+'-two'};
 await register(e);await pushAPI(req('subscribe',{subscription:second,watches:[watch]},other),e);
 const first=await (await pushAPI(req('test',{}),e)).json(),next=await (await pushAPI(req('test',{},other),e)).json();let revoked=false;
 const prepare=e.DB.prepare.bind(e.DB);
 e.DB.prepare=query=>{const statement=prepare(query);if(!query.startsWith("UPDATE push_devices SET test_state='attempted'"))return statement;
  return {bind(...args){const bound=statement.bind(...args);return {...bound,async run(){const result=await bound.run();if(!revoked&&args[1]===JSON.stringify(subscription)){revoked=true;assert.equal((await pushAPI(req('disable',{}),e)).status,200)}return result}}}}};
 const sent=[],result=await runPushTests(e,Math.max(Date.parse(first.due),Date.parse(next.due))+1,async(_,s)=>{sent.push(s.endpoint);return {state:'accepted'}});
 assert.equal(revoked,true);assert.deepEqual(sent,[second.endpoint]);assert.equal(result.attempted,1);assert.equal(result.accepted,1);
 assert.equal((await (await pushAPI(req('status'),e)).json()).enabled,false);assert.equal((await (await pushAPI(req('status',undefined,other),e)).json()).testState,'accepted');
 assert.equal(e.DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});


test('scheduled forecast watch retains baseline through stale and regressed receipts and sends only a newer confirmed change',async()=>{
 const e=env(),w={kind:'forecast',area:'heavenly',point:''};await register(e,[w]);
 let now=Date.parse('2026-12-28T18:00:00Z'),issue=now-600000,checked=now,temp=30,verified=true,sent=[];
 const start=new Date(now-600000).toISOString(),end=new Date(now+7200000).toISOString();
 const read=async key=>{assert.equal(key,'mountain-forecast');return {retrievedAt:new Date(checked).toISOString(),reports:[{id:w.area,issuedAt:new Date(issue).toISOString(),checkedAt:new Date(checked).toISOString(),narrativeSequenceVerified:verified,periods:[{name:'Today',startTime:start,endTime:end,temperature:temp,temperatureUnit:'F',shortForecast:'Cloudy'}]}]}};
 const send=async(_env,_sub,payload)=>{sent.push(payload);return {state:'accepted'}};
 const tick=()=>runPushCycle(e,read,now,send,true);
 assert.equal((await tick()).accepted,0);
 now+=300001;temp=20;checked=now-21*60000;assert.equal((await tick()).accepted,0);
 now+=300001;checked=now;assert.equal((await tick()).accepted,0); // same issue, different content
 now+=300001;checked=now;issue-=60000;assert.equal((await tick()).accepted,0); // regressed issue
 now+=300001;checked=now;issue=now-60000;verified=false;assert.equal((await tick()).accepted,0);
 now+=300001;checked=now;issue=now-60000;verified=true;assert.equal((await tick()).accepted,1);
 assert.equal(sent.length,1);assert.match(sent[0].body,/30°F → Cloudy · 20°F/);
 now+=300001;checked=now;assert.equal((await tick()).accepted,0);assert.equal(sent.length,1);
});


test('scheduled forecast receipt is compared at the actual completed read, not the earlier scheduler start',async()=>{
 const e=env(),w={kind:'forecast',area:'heavenly',point:''};await register(e,[w]);const now=Date.now();
 const issue=new Date(now-600000).toISOString(),start=new Date(now-60000).toISOString(),end=new Date(now+3600000).toISOString();
 let observed;
 const read=async()=>{await new Promise(resolve=>setTimeout(resolve,10));observed=Date.now();assert.ok(observed>now);const clock=new Date(observed).toISOString();return {retrievedAt:clock,reports:[{id:w.area,issuedAt:issue,checkedAt:clock,narrativeSequenceVerified:true,periods:[{name:'Today',startTime:start,endTime:end,temperature:28,temperatureUnit:'F',shortForecast:'Snow'}]}]}};
 const result=await runPushCycle(e,read,now,()=>{throw Error('a baseline must not send')},true);
 assert.equal(result.accepted,0);
 const row=e.DB.sql.prepare('SELECT baseline FROM push_devices').get(),b=Object.values(JSON.parse(row.baseline))[0];assert.equal(b.__issue,issue);assert.equal(b[start],'Snow · 28°F');
});

test('A01/A02/W11: exact road subscriptions are device-private; combined Nevada chains and closure modes send one logical change',async()=>{
 const e=env(),road='nv:SR-88',selected=[{kind:'road',road,mode:'chains'},{kind:'road',road,mode:'closure'}];
 const registered=await (await register(e,selected)).json();assert.deepEqual(registered.roadWatches,selected);
 const status=await (await pushAPI(req('status'),e)).json();assert.deepEqual(status.roadWatches,selected);
 assert.equal(Object.hasOwn(await (await pushAPI(req('status',undefined,other),e)).json(),'roadWatches'),false);
 assert.equal(Object.hasOwn(await (await pushAPI(new Request(origin+'/api/push/config'),e)).json(),'roadWatches'),false);
 let now=Date.UTC(2027,0,2,15),condition='chains',report='Chains Required',kind='baseline',comparison='unverified';
 const read=async()=>{const observed=new Date(now).toISOString();return [{road,source:'https://www.nvroads.com/roadconditions',status:condition,report,observed,changed:observed,lastChangeKind:kind,approach88:{checkedAt:observed,status:condition,report,restrictionsVerified:true,incidentsVerified:true,comparison,incidentsAt:observed,segments:[['88-1',observed,'From California border to US-395']]}}]};
 const sends=[],send=async(_,sub,payload)=>{sends.push(payload);return {state:'accepted'}};
 assert.equal((await runPushCycle(e,read,now,send,true)).accepted,0);
 now+=300001;condition='closure';report='Road Closed';kind='change';comparison='changed';
 assert.equal((await runPushCycle(e,read,now,send,true)).accepted,1);assert.equal(sends.length,1);assert.match(sends[0].body,/NV-88/);assert.doesNotMatch(sends[0].body,/more watch changes/);
 assert.equal((await (await pushAPI(req('status'),e)).json()).dailyCount,1);
 const baseline=JSON.parse(e.DB.sql.prepare('SELECT baseline FROM push_devices').get().baseline);assert.equal(Object.keys(baseline).length,2);assert.ok(Object.values(baseline).every(x=>x.status==='closure'));
 assert.deepEqual((await (await register(e,[])).json()).roadWatches,[]);
 e.DB.sql.close();
});

test('W11: independent Nevada official closure dispatches once for overlapping device modes with incomplete restrictions',async()=>{
 const e=env(),route='SR-88',road='nv:'+route,watches=[{kind:'road',road,mode:'any'},{kind:'road',road,mode:'chains'},{kind:'road',road,mode:'closure'}];
 await register(e,watches);
 let now=Date.UTC(2027,0,2,15),prior=now,active=false,confirmed=false;
 const iso=t=>new Date(t).toISOString();
 const read=async()=>{const item={id:'321',route,location:'Fixture junction',direction:'Westbound',source:'https://www.nvroads.com/map#Closures-321',observedAt:iso(prior+60000),starts:null,ends:null,scheduled:false,stale:false,previous:false,disputed:false};
  return nvClosurePushRoads({roads:[],nevadaClosures:{source:'https://www.nvroads.com/list/events/traffic',retrievedAt:iso(now),groups:[{route,incidentsAt:iso(now),complete:true,events:active?[item]:[]}]},nevadaClosureComparisons:active&&confirmed?[{route,id:item.id,source:item.source,checkedAt:iso(now),previousCheckedAt:iso(prior),observedAt:item.observedAt}]:[]});
 };
 const sends=[],send=async(_,sub,payload)=>{sends.push(payload);return {state:'accepted'}};
 assert.equal((await runPushCycle(e,read,now,send,true)).accepted,0);
 now+=300001;active=true;confirmed=true;
 assert.equal((await runPushCycle(e,read,now,send,true)).accepted,1);assert.equal(sends.length,1);assert.match(sends[0].body,/Road closed \(official 511 local notice\).*Fixture junction/);assert.doesNotMatch(sends[0].body,/more watch changes/);
 assert.equal((await (await pushAPI(req('status'),e)).json()).dailyCount,1);
 now+=300001;active=false;confirmed=false;assert.equal((await runPushCycle(e,read,now,send,true)).accepted,0);assert.equal(sends.length,1);
 e.DB.sql.close();
});
