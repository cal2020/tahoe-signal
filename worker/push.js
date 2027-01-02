import {nvClosureGroup,newNvClosureNotices} from './nevada-closure-receipt.js';
import {operationWatchStatus} from './operation-watch-status.js';
import {publishedSnowValue,qualifyLegacyVailSnow} from './snow.js';
import {verifiedMountainForecastReceipt} from './local-weather.js';
import {kirkwoodRelayLiftConflicts} from './relay-lifts.js';
import {resortAccessRelevant} from './resorts.js';
import {normalizeRainWatch,rainWatchSnapshot,rainWatchChange} from './storm-radar-monitor.js';
import {normalizeStormTripWatch,stormTripSnapshot,stormTripChange} from './storm-trip-monitor.js';
import {CORRIDOR_NAMES,coverageOnly} from './road-snapshot.js';
import {roadAlertSummary,roadChangeWords,localRoadPhrase,sameRoadReport} from './road-scope.js';
// Standards-based Web Push, independent of the email subscription and quota.
// Public registrations are per-device capabilities, never a public send endpoint.
const PUSH_ORIGIN='https://ridgepop.com';
const PUSH_LIMIT=50, PUSH_SENDS=12, PUSH_DAILY=12, PUSH_INTERVAL=300000;
// New devices allowed from one network in a day, and how long a device that watches nothing and was never reached keeps its place.
const PUSH_NEW_PER_NETWORK=6, PUSH_IDLE_DAYS=14;
const PUSH_AREAS={heavenly:'Heavenly',kirkwood:'Kirkwood',northstar:'Northstar',alpine:'Alpine Meadows',palisades:'Palisades Olympic Valley',rose:'Mt. Rose'};
const PUSH_ROADS=CORRIDOR_NAMES;
const PUSH_TYPES=['lifts','terrain','snow','access','parking','forecast'];
const pushEncoder=new TextEncoder();
const pushBytes=s=>pushEncoder.encode(s);
const pushB64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function pushDecode(s){if(typeof s!=='string'||! /^[A-Za-z0-9_-]+$/.test(s))throw Error('Invalid key');return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0))}
function pushConcat(...parts){const count=parts.reduce((n,p)=>n+p.byteLength,0),out=new Uint8Array(count);let offset=0;for(const part of parts){out.set(new Uint8Array(part),offset);offset+=part.byteLength}return out}
const pushJson=(x,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const pushStmt=(db,q,...v)=>db.prepare(q).bind(...v);
const pushRow=(db,q,...v)=>pushStmt(db,q,...v).first();
const pushRows=async(db,q,...v)=>(await pushStmt(db,q,...v).all()).results||[];
const pushRun=(db,q,...v)=>pushStmt(db,q,...v).run();
function pushConfigured(env){return !!(env.DB&&env.PUSH_VAPID_PUBLIC&&env.PUSH_VAPID_PRIVATE)}
const pushSchemas=[
 "CREATE TABLE IF NOT EXISTS push_devices (id TEXT PRIMARY KEY, endpoint TEXT UNIQUE NOT NULL, subscription TEXT NOT NULL, watches TEXT NOT NULL, baseline TEXT NOT NULL DEFAULT '{}', revision INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, updated INTEGER NOT NULL, last_checked INTEGER, last_accepted INTEGER, last_test INTEGER, test_due INTEGER, test_state TEXT, delivery_state TEXT, daily_window INTEGER NOT NULL DEFAULT 0, daily_count INTEGER NOT NULL DEFAULT 0)",
 "CREATE TABLE IF NOT EXISTS push_poll (id TEXT PRIMARY KEY, next_poll INTEGER NOT NULL, lease TEXT, last_completed INTEGER, state TEXT)",
 "CREATE TABLE IF NOT EXISTS push_poll_receipt (id TEXT PRIMARY KEY, payload TEXT NOT NULL)",
 "CREATE TABLE IF NOT EXISTS push_registrations (network TEXT NOT NULL, created INTEGER NOT NULL)",
 "CREATE INDEX IF NOT EXISTS push_registrations_network ON push_registrations(network,created)"
];
const pushSchemaCache=new WeakMap();
async function ensurePushSchema(db){let task=pushSchemaCache.get(db);if(!task){task=db.batch(pushSchemas.map(sql=>pushStmt(db,sql))).catch(e=>{pushSchemaCache.delete(db);throw e});pushSchemaCache.set(db,task)}await task}
function pushEndpoint(value){
 if(typeof value!=='string'||value.length>2048)throw Error('Invalid push endpoint');const u=new URL(value);
 const h=u.hostname,allowed=h==='web.push.apple.com'||h.endsWith('.push.apple.com')||h==='fcm.googleapis.com'||h==='updates.push.services.mozilla.com'||h.endsWith('.notify.windows.com');
 if(!allowed||u.protocol!=='https:'||u.port||u.username||u.password||u.hash||u.pathname==='/')throw Error('Unsupported push provider');
 return u.href;
}
function pushSubscription(v){const endpoint=pushEndpoint(v?.endpoint),p=pushDecode(v?.keys?.p256dh),a=pushDecode(v?.keys?.auth);if(p.length!==65||p[0]!==4||a.length!==16)throw Error('Invalid push keys');return {endpoint,keys:{p256dh:pushB64(p),auth:pushB64(a)}}}
function pushWatches(value){
 if(!Array.isArray(value)||value.length>150)throw Error('Choose at most 150 device watches');
 const result=new Map();
 for(const w of value){if(!w||typeof w!=='object')throw Error('Invalid watch');let clean;
  if(w.kind==='road'){if(!Object.hasOwn(PUSH_ROADS,w.road)||!['any','closure','chains'].includes(w.mode))throw Error('Invalid highway watch');clean={kind:'road',road:w.road,mode:w.mode}}
  else if(w.kind==='storm-trip'){clean=normalizeStormTripWatch(w);if(!clean)continue}
  else if(w.kind==='rain-break'){clean=normalizeRainWatch(w);if(!clean)continue}
  else{if(!PUSH_TYPES.includes(w.kind)||!Object.hasOwn(PUSH_AREAS,w.area)||typeof w.point!=='string'||w.point.length>150)throw Error('Invalid mountain watch');if(w.kind==='access'&&['alpine','rose'].includes(w.area))throw Error('Watch the highway for this resort');if(!['lifts','terrain'].includes(w.kind)&&w.point)throw Error('Invalid mountain watch point');clean={kind:w.kind,area:w.area,point:w.point}}
  result.set(JSON.stringify(clean),clean)
 }
 if([...result.values()].filter(w=>w.kind==='rain-break').length>1)throw Error('Choose one public rain watch');
 if([...result.values()].filter(w=>w.kind==='storm-trip').length>3)throw Error('Choose at most three storm-window watches');
 return [...result.values()].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
}
async function pushId(token){return pushB64(await crypto.subtle.digest('SHA-256',pushBytes(token)))}
function pushIdentity(req){const t=req.headers.get('X-Tahoe-Push-Key')?.match(/^([A-Za-z0-9_-]{43})$/)?.[1];return t||null}
async function pushReadBody(req){if(Number(req.headers.get('Content-Length')||0)>32768)throw Error('Request too large');const r=req.body?.getReader(),parts=[];let size=0;if(r)while(true){const x=await r.read();if(x.done)break;size+=x.value.length;if(size>32768){await r.cancel();throw Error('Request too large')}parts.push(x.value)}return JSON.parse(new TextDecoder().decode(pushConcat(...parts)))}
async function pushHKDF(ikm,salt,info,size){const key=await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']);return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},key,size*8))}
export async function pushEncrypt(subscription,payload){
 const peer=pushDecode(subscription.keys.p256dh),auth=pushDecode(subscription.keys.auth),pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']),server=new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)),remote=await crypto.subtle.importKey('raw',peer,{name:'ECDH',namedCurve:'P-256'},false,[]);
 const shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:remote},pair.privateKey,256)),ikm=await pushHKDF(shared,auth,pushConcat(pushBytes('WebPush: info\0'),peer,server),32),salt=crypto.getRandomValues(new Uint8Array(16));
 const key=await pushHKDF(ikm,salt,pushBytes('Content-Encoding: aes128gcm\0'),16),nonce=await pushHKDF(ikm,salt,pushBytes('Content-Encoding: nonce\0'),12),raw=pushBytes(JSON.stringify(payload));if(raw.length>3500)throw Error('Push payload too large');
 const aes=await crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt']),cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},aes,pushConcat(raw,new Uint8Array([2]))));
 const header=new Uint8Array(21);header.set(salt);new DataView(header.buffer).setUint32(16,4096);header[20]=server.length;return pushConcat(header,server,cipher);
}
export async function pushAuthorization(env,endpoint,now=Date.now()){
 const pub=pushDecode(env.PUSH_VAPID_PUBLIC),privateJwk=JSON.parse(env.PUSH_VAPID_PRIVATE);
 if(pub.length!==65||pub[0]!==4||privateJwk.x!==pushB64(pub.slice(1,33))||privateJwk.y!==pushB64(pub.slice(33)))throw Error('Push key mismatch');
 const key=await crypto.subtle.importKey('jwk',privateJwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 const header=pushB64(pushBytes(JSON.stringify({typ:'JWT',alg:'ES256'}))),claims=pushB64(pushBytes(JSON.stringify({aud:new URL(endpoint).origin,exp:Math.floor(now/1000)+3600,sub:PUSH_ORIGIN}))),msg=header+'.'+claims;
 const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,pushBytes(msg));return 'vapid t='+msg+'.'+pushB64(sig)+', k='+env.PUSH_VAPID_PUBLIC;
}
export async function sendDevicePush(env,subscription,payload,fetcher=fetch){
 const endpoint=pushEndpoint(subscription.endpoint);
 try{const [body,authorization]=await Promise.all([pushEncrypt(subscription,payload),pushAuthorization(env,endpoint)]);const response=await fetcher(endpoint,{method:'POST',redirect:'manual',headers:{Authorization:authorization,'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:'900',Urgency:'normal',Topic:payload.title==='Ridgepop test'?'tahoe-test':'tahoe-watch'},body,signal:AbortSignal.timeout(8000)});try{await response.body?.cancel()}catch{}
  if(response.ok)return {state:'accepted',status:response.status};if([404,410].includes(response.status))return {state:'expired',status:response.status};return {state:'rejected',status:response.status}
 }catch{return {state:'uncertain'}}
}
function pushReceipt(row){return row?{enabled:true,watchCount:JSON.parse(row.watches).filter(w=>!['storm-trip','rain-break'].includes(w.kind)||w.expires>Date.now()).length,roadWatches:JSON.parse(row.watches).filter(w=>w.kind==='road').map(({kind,road,mode})=>({kind,road,mode})),stormTrips:JSON.parse(row.watches).filter(w=>['storm-trip','rain-break'].includes(w.kind)&&w.expires>Date.now()).map(w=>({...w,lastForecastCheck:JSON.parse(row.baseline)?.[JSON.stringify(w)]?.checkedAt||null})),lastChecked:row.last_checked?new Date(row.last_checked).toISOString():null,lastAccepted:row.last_accepted?new Date(row.last_accepted).toISOString():null,lastTest:row.test_state&&row.last_test?new Date(row.last_test).toISOString():null,testState:row.test_state||null,testDue:row.test_due?new Date(row.test_due).toISOString():null,deliveryState:row.delivery_state||'waiting',dailyCount:row.daily_count,dailyLimit:PUSH_DAILY}: {enabled:false}}
export async function pushAPI(req,env,send=sendDevicePush){
 const u=new URL(req.url),action=u.pathname.split('/').at(-1),method=req.method;
 if(req.headers.has('Origin')&&req.headers.get('Origin')!==u.origin)return pushJson({error:'Cross-origin request denied'},403);
 if(action==='config'&&method==='GET'){let poll=null,receipt=null;if(pushConfigured(env))try{poll=await pushRow(env.DB,"SELECT last_completed,next_poll,state FROM push_poll WHERE id='push'");try{const r=await pushRow(env.DB,"SELECT payload FROM push_poll_receipt WHERE id='push'");receipt=r?JSON.parse(r.payload):null}catch{}}catch{}return pushJson({configured:pushConfigured(env),publicKey:pushConfigured(env)?env.PUSH_VAPID_PUBLIC:null,lastPoll:poll?.last_completed?new Date(poll.last_completed).toISOString():null,nextPoll:poll?.next_poll?new Date(poll.next_poll).toISOString():null,pollState:poll?.state||null,lastCycle:receipt})}
 if(!pushConfigured(env))return pushJson({error:'Background push is not configured'},503);
 const token=pushIdentity(req);if(!token)return pushJson({error:'Device key required'},401);const id=await pushId(token),db=env.DB,now=Date.now();await ensurePushSchema(db);
 if(action==='status'&&method==='GET')return pushJson(pushReceipt(await pushRow(db,'SELECT * FROM push_devices WHERE id=?',id)));
 if(method!=='POST')return pushJson({error:'Method not allowed'},405);
 if(action==='disable'){await pushRun(db,'DELETE FROM push_devices WHERE id=?',id);return pushJson({enabled:false})}
 if(action==='subscribe'){
  let subscription,watches;try{const body=await pushReadBody(req);subscription=pushSubscription(body.subscription);watches=pushWatches(body.watches);await crypto.subtle.importKey('raw',pushDecode(subscription.keys.p256dh),{name:'ECDH',namedCurve:'P-256'},false,[])}catch{return pushJson({error:'Invalid push subscription or watch selection'},400)}
  const prior=await pushRow(db,'SELECT * FROM push_devices WHERE id=?',id);const endpoint=await pushRow(db,'SELECT id FROM push_devices WHERE endpoint=?',subscription.endpoint);if(endpoint&&endpoint.id!==id)return pushJson({error:'This browser subscription already belongs to another device key. Turn off push in browser settings then re-enable.'},409);
  const old=prior?JSON.parse(prior.baseline):{},baseline={};for(const w of watches){const key=JSON.stringify(w);if(old[key])baseline[key]=old[key]}
  if(prior){
   // Tests and receipts belong to one endpoint/key pair. Keep device rate limits.
   const encoded=JSON.stringify(subscription);
   const reset=encoded===prior.subscription?'':',delivery_state=NULL,last_accepted=NULL,last_checked=NULL,test_due=NULL,test_state=NULL';
   const update=await pushRun(db,'UPDATE push_devices SET endpoint=?,subscription=?,watches=?,baseline=?,revision=revision+1,updated=?'+reset+' WHERE id=? AND revision=? AND baseline=?',subscription.endpoint,encoded,JSON.stringify(watches),JSON.stringify(baseline),now,id,prior.revision,prior.baseline);
   if(!update.meta?.changes)return pushJson({error:'Device preferences changed during a check. Retry syncing.'},409)}
  else{
   // A new device counts against its network for a day, so one caller cannot take every place. Only a keyed fingerprint of the address is kept.
   const address=req.headers.get('CF-Connecting-IP'),network=address?await pushId('network:'+env.PUSH_VAPID_PRIVATE+':'+address):null;
   if(network){await pushRun(db,'DELETE FROM push_registrations WHERE created<?',now-2*86400000);if((await pushRow(db,'SELECT COUNT(*) n FROM push_registrations WHERE network=? AND created>?',network,now-86400000)).n>=PUSH_NEW_PER_NETWORK)return pushJson({error:'Too many new devices from this network today. Try again tomorrow.'},429)}
   const added=await pushRun(db,'INSERT OR IGNORE INTO push_devices(id,endpoint,subscription,watches,baseline,created,updated) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM push_devices)<?',id,subscription.endpoint,JSON.stringify(subscription),JSON.stringify(watches),'{}',now,now,PUSH_LIMIT);
   if(network&&added.meta?.changes)await pushRun(db,'INSERT INTO push_registrations(network,created) VALUES(?,?)',network,now);
  }
  const saved=await pushRow(db,'SELECT * FROM push_devices WHERE id=?',id);return saved?pushJson(pushReceipt(saved)):pushJson({error:'Background push capacity reached. Try again later.'},429)
 }
 if(action==='test'){
  const row=await pushRow(db,'SELECT * FROM push_devices WHERE id=?',id);if(!row)return pushJson({error:'Enable background push first'},409);
  // Reserve a fixed, delayed test for the unattended scheduler. Closing the page
  // does not cancel it. The client never supplies notification content.
  const due=now+20000,claim=await pushRun(db,"UPDATE push_devices SET last_test=?,test_due=?,test_state='queued' WHERE id=? AND (last_test IS NULL OR last_test<=?)",now,due,id,now-600000);
  if(!claim.meta?.changes)return pushJson({error:'Please wait 10 minutes between tests'},429);
  return pushJson({state:'queued',testAt:now,due:new Date(due).toISOString()},202)
 }
 return pushJson({error:'Not found'},404)
}
const pushSnowDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
const pushSnowStationKey=s=>JSON.stringify([s?.name,s?.elevationFt??null,s?.locationsNote??null]);
const pushSnowStationName=s=>[s?.name,Number.isFinite(s?.elevationFt)?s.elevationFt+' ft':'',s?.locationsNote||''].filter(Boolean).join(' · ');
function pushFresh(t,now,age){const d=Date.parse(t);return Number.isFinite(d)&&d<=now+300000&&now-d<=age}
function pushClean(value){return String(value||'').replace(/\s+/g,' ').trim().slice(0,500)}
function operationWatchReceipt(r,now){
 const issue=Date.parse(r?.issuedAt),read=Date.parse(r?.observedAt);
 return !!r&&!r.unavailable&&!r.stale&&!r.failedRefresh&&!r.olderResponseAt&&r.operatingAccess?.state!=='closed'&&Number.isFinite(issue)&&Number.isFinite(read)&&issue<=read&&read<=now&&now-issue<=7200000&&now-read<=600000;
}
function operationWatchRows(w,r,disputed=new Set()){
 const zones=w.kind==='terrain'&&!r.terrain?.trails;
 const list=w.kind==='lifts'?r.lifts:r.terrain?.trails||r.zones;
 if(!Array.isArray(list)||w.kind==='terrain'&&r.terrainInventoryInvalid)return null;
 const rows=list.filter(l=>l&&typeof l.name==='string'&&l.name.trim()).map(l=>({row:l,name:l.name.trim(),id:l.id!=null?String(l.id).trim():zones?'zone:'+l.name.trim():''}));
 const names=new Map(),ids=new Map();
 for(const x of rows){const n=x.name.toLowerCase().replace(/\s+/g,' ');names.set(n,(names.get(n)||0)+1);ids.set(x.id,(ids.get(x.id)||0)+1)}
 const out={__issue:new Date(Date.parse(r.issuedAt)).toISOString(),__ids:Object.create(null)};
 for(const {row:l,name,id} of rows){
  if(!id||name.startsWith('__')||name==='constructor'||name==='prototype'||names.get(name.toLowerCase().replace(/\s+/g,' '))!==1||ids.get(id)!==1||(w.point&&String(l.id??l.name)!==w.point)||!operationWatchStatus(l)||w.kind==='lifts'&&disputed.has(id))continue;
  out.__ids[name]=id;out[name]=operationWatchStatus(l)+(w.kind==='lifts'&&(l.openTime||l.closeTime)?' ('+(l.openTime||'?')+'–'+(l.closeTime||'?')+')':'');
 }
 return Object.keys(out.__ids).length?out:null;
}
const operationWatchKind=w=>w.kind==='lifts'||w.kind==='terrain';
const relayPostWatchKind=w=>['access','parking'].includes(w.kind)&&!['alpine','rose'].includes(w.area);
const snowReportWatchKind=w=>w.kind==='snow'||w.kind==='parking'&&['rose','alpine'].includes(w.area);
function operationWatchSameIdentity(old,next,name){
 return Object.hasOwn(old.__ids||{},name)&&Object.hasOwn(next.__ids||{},name)&&old.__ids[name]===next.__ids[name];
}
export function pushSnapshot(w,feeds,now){
 if(w.kind==='storm-trip')return stormTripSnapshot(w,feeds,now);
 if(w.kind==='rain-break')return rainWatchSnapshot(w,feeds,now);
 if(w.kind==='road'){
  const matches=(Array.isArray(feeds.roads)?feeds.roads:[]).filter(r=>r?.road===w.road),r=matches.length===1?matches[0]:null;
  const closureGroup=w.road.startsWith('nv:')?nvClosureGroup(r?.nevadaClosures,w.road.slice(3),now):null;
  const closureComparisons=closureGroup&&Array.isArray(r?.nevadaClosureComparisons)?r.nevadaClosureComparisons.filter(i=>i?.route===closureGroup.route&&i.checkedAt===closureGroup.incidentsAt):[];
  const noticeOnly=closureGroup?{status:'unavailable',report:'',observed:closureGroup.incidentsAt,noticeOnly:true,closureGroup,closureComparisons}:null;
  if(!r||!pushFresh(r.observed,now,600000)||r.status==='unavailable')return noticeOnly;
  if(w.road==='nv:SR-88'){
   const a=r.approach88;
   if(!a||a.checkedAt!==r.observed||a.status!==r.status||typeof a.report!=='string'||!a.report.trim()||a.report!==r.report||!/^https:\/\/(?:www\.)?nvroads\.com\//.test(r.source||'')||a.restrictionsVerified!==true||a.incidentsVerified!==true||!['unchanged','changed','unverified'].includes(a.comparison)||!pushFresh(a.incidentsAt,now,900000)||Date.parse(a.incidentsAt)>now||!Array.isArray(a.segments)||!a.segments.length||a.segments.some(s=>!Array.isArray(s)||typeof s[0]!=='string'||!s[0]||!pushFresh(s[1],now,1800000)||Date.parse(s[1])>now||typeof s[2]!=='string'||!s[2].trim())||new Set(a.segments.map(s=>s[0])).size!==a.segments.length)return noticeOnly;
  }
  return {...(closureGroup?{closureGroup,closureComparisons}:{}),report:String(r.report||'').replace(/[^\S\n]+/g,' ').trim().slice(0,15000),status:r.status,observed:r.observed,...(w.road==='nv:SR-88'?{changedAt:r.changed||null,lastChangeKind:r.lastChangeKind||null}: {})} // one notice per line
 }
 const find=k=>feeds[k]?.reports?.find(r=>r.id===w.area);
 if(['lifts','terrain'].includes(w.kind)){
  const feed=feeds['lift-terrain'],rows=feed?.reports?.filter(r=>r?.id===w.area)||[],r=rows[0];
  if(rows.length!==1||!operationWatchReceipt(r,now))return null;
  if(feed.retrievedAt!=null&&(!Number.isFinite(Date.parse(feed.retrievedAt))||Date.parse(feed.retrievedAt)<Date.parse(r.observedAt)||Date.parse(feed.retrievedAt)>now))return null;
  // A contradictory relay cannot confirm an opening or a hold. Only the
  // disputed chair is suppressed, so other verified changes still reach users.
  const relay=w.kind==='lifts'&&w.area==='kirkwood'?kirkwoodRelayLiftConflicts(r,feeds.resorts?.find(f=>f.id===w.area),now):[];
  const disputed=new Set([...(r.relayLiftConflicts||[]),...relay,...(r.operatingAccess?.liftNotices||[])].map(c=>String(c.id)));
  return operationWatchRows(w,r,disputed);
 }
 if(snowReportWatchKind(w)){
  const feed=feeds.snow,matches=(Array.isArray(feed?.reports)?feed.reports:[]).filter(r=>r?.id===w.area),r=matches.length===1?qualifyLegacyVailSnow(matches[0]):null;
  if(!r||r.unavailable||r.stale||r.previousDay||r.olderResponseAt)return null;
  const snow=w.kind==='snow',issued=snow?r.issuedAt:Object.hasOwn(r,'parkingIssuedAt')?r.parkingIssuedAt:r.issuedAt,checked=snow?r.observedAt:Object.hasOwn(r,'parkingCheckedAt')?r.parkingCheckedAt:r.observedAt;
  const issue=Date.parse(issued),read=Date.parse(checked),envelope=Date.parse(feed.retrievedAt);
  if(!Number.isFinite(issue)||!Number.isFinite(read)||issue>read||read>now||now-read>600000||pushSnowDate.format(issue)!==pushSnowDate.format(now)||now-issue>(snow?43200000:600000)||feed.retrievedAt!=null&&(!Number.isFinite(envelope)||envelope<read||envelope>now))return null;
  const out={__issue:new Date(issue).toISOString()};if(snow){const stations=r.stations||[],labels=stations.map(pushSnowStationName);for(const raw of stations.filter(t=>t.name&&labels.filter(n=>n===pushSnowStationName(t)).length===1)){
   const s={...raw};
   for(const rev of r.sameStampRevisions||[])if(rev.issuedAt===r.issuedAt){
    const old=rev.stations?.find(t=>pushSnowStationKey(t)===pushSnowStationKey(s));
    if(old)for(const k of ['newSnow','last24','sinceLiftsClosed','overnight','storm'])if(old[k]!=null&&raw[k]!=null&&publishedSnowValue(old[k])!==publishedSnowValue(raw[k]))s[k]=null;
   }
   for(const d of r.writtenSnow?.differences||[])if(d.reason==='conflict'&&d.widgetStation===s.name&&d.widgetIssuedAt===r.issuedAt)s[d.field]=null;
   // Older Rose snapshots put New_Snow in last24 without a published window.
   const fields=r.id==='rose'?[['newSnow',Object.hasOwn(s,'newSnow')?s.newSnow:s.last24,'New snow (period unspecified)']]:[['newSnow',s.newSnow,'New snow (period unspecified)'],['last24',s.last24,'24h snow']];
   for(const [k,v,n] of [...fields,['sinceLiftsClosed',s.sinceLiftsClosed,'Since lifts closed'],['overnight',s.overnight,'Overnight'],['storm',s.storm,'Storm snow']]){
    const value=publishedSnowValue(v);
    if(value!==null&&!s.measurementErrors?.includes(k))out[pushSnowStationName(s)+' '+n]=value==='Trace'?value:value.replace('-', '–')+'″';
   }
  }}
  else{
   const lots=Array.isArray(r.parking)?r.parking:[],names=lots.map(p=>typeof p?.name==='string'?p.name.trim().toLowerCase():'');
   if(lots.some(p=>p?.status==='Disputed')||names.some(n=>!n)||new Set(names).size!==names.length)return null;
   for(const p of lots)if(typeof p.status==='string'&&p.status&&p.status!=='Unknown'&&!p.name.startsWith('__')&&!['constructor','prototype'].includes(p.name))out[p.name]=p.status;
  }
  return Object.keys(out).length>1?out:null
 }
 if(relayPostWatchKind(w)){
  const matches=(Array.isArray(feeds.resorts)?feeds.resorts:[]).filter(r=>r?.id===w.area),resort=matches.length===1?matches[0]:null,p=w.kind==='access'?resort?.latestAccess:resort?.latestParking;
  const issued=Date.parse(p?.publishedAt),checked=Date.parse(p?.categoryObservedAt);
  return !p?.retainedFromPreviousRead&&!p?.categoryDisputed&&!p?.earlierCategoryRestriction&&typeof p?.text==='string'&&p.text.trim()&&(w.kind!=='access'||resortAccessRelevant(p.text))&&Number.isFinite(issued)&&Number.isFinite(checked)&&issued<=checked&&checked<=now&&now-issued<=86400000&&now-checked<=600000?{__issue:new Date(issued).toISOString(),[w.kind]:pushClean(p.text)}:null;
 }
 if(w.kind==='forecast'){
  const receipt=verifiedMountainForecastReceipt(feeds['mountain-forecast'],w.area,now);if(!receipt)return null;
  const out={__issue:receipt.issuedAt};for(const p of receipt.periods.slice(0,6)){const amount=String(p.detailedForecast||'').match(/(?:new |total )?snow accumulation of ([^.]+?)(?: possible| expected|\.|$)/i)?.[1]||'';out[new Date(p.startTime).toISOString()]=pushClean(p.shortForecast)+' · '+p.temperature+'°'+p.temperatureUnit+(amount?' · '+amount:'')}
  return out
 }
 return null;
}
// The report a device was last told about stays the one to compare with. The same text saved without line breaks is replaced.
const lastToldReport=(told,next)=>String(told).replace(/\s+/g,' ')===next.replace(/\s+/g,' ')?next:told;
const snowPushNumeric=value=>{
 const normalized=publishedSnowValue(value);
 return normalized!==null&&normalized!=='Trace'&&!normalized.startsWith('<')?normalized.split('-').map(Number):null;
};
export function pushChange(w,old,next,at=Date.now()){
 if(w.kind==='rain-break')return rainWatchChange(w,old,next,at);if(!old||!next)return null;if(w.kind==='storm-trip')return stormTripChange(w,old,next,at);const label=w.kind==='road'?PUSH_ROADS[w.road]:PUSH_AREAS[w.area];
 if(w.kind==='road'){
  const notices=w.mode==='chains'?[]:newNvClosureNotices(old.closureGroup,next.closureGroup,at).filter(i=>Array.isArray(next.closureComparisons)&&next.closureComparisons.some(c=>c.route===i.route&&c.id===i.id&&c.source===i.source&&c.checkedAt===i.checkedAt&&c.previousCheckedAt===i.previousCheckedAt&&c.observedAt===i.observedAt));
  if(notices.length){const i=notices[0];return {body:label+' · Road closed (official 511 local notice) · '+(i.roadway&&i.roadway!==i.route?i.roadway.replace(/\s+/g,' ').slice(0,60)+' · ':'')+i.location.replace(/\s+/g,' ').slice(0,150)+' · '+i.direction+(notices.length>1?' (+'+(notices.length-1)+' more)':'')+' · Check source',url:'/#roads',kind:'nv-closure-notice'};}
  if(old.noticeOnly||next.noticeOnly)return null;
  if(w.road==='nv:SR-88'&&(next.lastChangeKind!=='change'||!Number.isFinite(Date.parse(old.observed))||!(Date.parse(next.changedAt)>Date.parse(old.observed))||Date.parse(next.changedAt)>Date.parse(next.observed)))return null;if(coverageOnly(old,{...next,id:w.road})||old.status===next.status&&sameRoadReport(old.report,next.report,old.observed))return null;if(w.mode==='closure'&&old.status!=='closure'&&next.status!=='closure'||w.mode==='chains'&&old.status!=='chains'&&next.status!=='chains')return null;
  const summary=roadAlertSummary(next.report,next.status);if(summary)return {body:label+' · '+summary,url:'/#roads'};
  const local=localRoadPhrase(next.report,label);return {body:label+' · '+(old.status===next.status?'report updated'+(local?': '+local:' ('+roadChangeWords(null,next.status).replace(/ \(was.*/,'')+')'):roadChangeWords(old.status,next.status,label,old.report,next.report)),url:'/#roads'}}
 if((w.kind==='forecast'||operationWatchKind(w)||relayPostWatchKind(w)||snowReportWatchKind(w))&&(!Number.isFinite(Date.parse(old.__issue))||!Number.isFinite(Date.parse(next.__issue))||Date.parse(next.__issue)<=Date.parse(old.__issue)))return null;
 let changes=Object.entries(next).filter(([k,v])=>!((w.kind==='forecast'||operationWatchKind(w)||relayPostWatchKind(w)||snowReportWatchKind(w))&&k.startsWith('__'))&&Object.hasOwn(old,k)&&old[k]!==v&&(!operationWatchKind(w)||operationWatchSameIdentity(old,next,k)));
 if(w.kind==='snow')changes=changes.filter(([k,v])=>{const a=snowPushNumeric(old[k]),b=snowPushNumeric(v);return a&&b&&(Math.abs(a[0]-b[0])>=2||Math.abs(a.at(-1)-b.at(-1))>=2)});
 if(w.kind==='forecast')changes=changes.filter(([k,v])=>{const re=/(-?\d+(?:\.\d+)?)°([FC])/,a=String(old[k]).match(re),b=String(v).match(re),f=m=>m[2]==='C'?+m[1]*9/5+32:+m[1];return String(old[k]).replace(re,'TEMP')!==String(v).replace(re,'TEMP')||a&&b&&Math.abs(f(a)-f(b))>=5});
 if(!changes.length)return null;
 if(w.kind==='lifts')changes.sort((a,b)=>Number(/^(?:Closed|Hold|Delayed|Reported avalanche|Reported limited|Open · limited)/i.test(b[1]))-Number(/^(?:Closed|Hold|Delayed|Reported avalanche|Reported limited|Open · limited)/i.test(a[1])));
 const text=changes.slice(0,2).map(([k,v])=>w.kind==='forecast'?'Forecast '+old[k]+' → '+v:k+(w.kind==='lifts'&&w.area==='northstar'&&/^Highlands Gondola$/i.test(k)?' (Village–Ritz transport only, not skiing)':'')+': '+old[k]+' → '+v).join('; ');
 return {body:label+' · '+(w.kind==='terrain'?'Published terrain status (lift access not confirmed) · ':'')+text.slice(0,275)+(changes.length>2?' (+'+(changes.length-2)+' more)':''),url:'/#'+(['lifts','terrain'].includes(w.kind)?'lifts/':'resort/')+w.area+(w.kind==='lifts'?'/event/'+at+'/'+encodeURIComponent(changes[0][0]):'')}
}
export async function runPushTests(env,now=Date.now(),send=sendDevicePush){
 if(!pushConfigured(env))return {state:'not_configured'};const db=env.DB;await ensurePushSchema(db);
 const due=await pushRows(db,"SELECT * FROM push_devices WHERE test_state='queued' AND test_due<=? ORDER BY test_due LIMIT 2",now);let attempted=0,accepted=0;
 for(const row of due){const claim=await pushRun(db,"UPDATE push_devices SET test_state='attempted',test_due=NULL WHERE id=? AND subscription=? AND test_state='queued' AND test_due<=?",row.id,row.subscription,now);if(!claim.meta?.changes)continue;
  // A client can delete or rotate a device after a queued test is claimed.
  // Re-read its exact enrollment before initiating a provider request.
  if(!await pushRow(db,"SELECT id FROM push_devices WHERE id=? AND subscription=? AND test_state='attempted' AND last_test=?",row.id,row.subscription,row.last_test))continue;
  attempted++;
  const outcome=now-row.test_due>300000?{state:'expired_test'}:await send(env,JSON.parse(row.subscription),{title:'Ridgepop test',testAt:row.last_test,body:'Background push is working if you see this with Ridgepop closed.',url:'/#alerts'});
  if(outcome.state==='expired')await pushRun(db,'DELETE FROM push_devices WHERE id=? AND subscription=? AND last_test=?',row.id,row.subscription,row.last_test);else await pushRun(db,"UPDATE push_devices SET test_state=?,last_accepted=CASE WHEN ?='accepted' THEN ? ELSE last_accepted END WHERE id=? AND subscription=? AND last_test=?",outcome.state,outcome.state,now,row.id,row.subscription,row.last_test);
  if(outcome.state==='accepted')accepted++
 }
 return {state:'ok',attempted,accepted}
}
export async function runPushCycle(env,readFeed,now=Date.now(),send=sendDevicePush,force=false,{publicRadar=false}={}){
 if(!pushConfigured(env))return {state:'not_configured'};const tests=await runPushTests(env,now,send);const db=env.DB;await ensurePushSchema(db);
 // A scheduler tick can arrive late, or the road read can cross a minute
 // boundary. Lease by five-minute UTC slots, not exact clock minutes.
 const slot=Math.floor(now/PUSH_INTERVAL)*PUSH_INTERVAL,prior=await pushRow(db,"SELECT last_completed FROM push_poll WHERE id='push'");
 const lastSlot=Number.isFinite(prior?.last_completed)?Math.floor(prior.last_completed/PUSH_INTERVAL)*PUSH_INTERVAL:slot-PUSH_INTERVAL;
 const due=(period,offset=0)=>{const span=period*60000,phase=offset*60000;return Math.floor((slot-phase)/span)>Math.floor((lastSlot-phase)/span)};
 const lease=crypto.randomUUID(),claim=await pushRun(db,"INSERT INTO push_poll(id,next_poll,lease,state) VALUES('push',?,?,'checking') ON CONFLICT(id) DO UPDATE SET next_poll=excluded.next_poll,lease=excluded.lease,state='checking' WHERE push_poll.next_poll<=?",force?now+PUSH_INTERVAL:Math.max(slot+PUSH_INTERVAL,now+60000),lease,now);
 if(!claim.meta?.changes)return {state:'not_due',tests};
 try{
  // A device that watches nothing and has never been reached gives its place back.
  await pushRun(db,"DELETE FROM push_devices WHERE watches='[]' AND last_accepted IS NULL AND created<?",now-PUSH_IDLE_DAYS*86400000);
  const devices=await pushRows(db,'SELECT * FROM push_devices ORDER BY COALESCE(last_checked,created),created LIMIT ?',PUSH_LIMIT);
  const watches=devices.flatMap(d=>JSON.parse(d.watches)).filter(w=>!['storm-trip','rain-break'].includes(w.kind)||w.expires>now),has=k=>watches.some(w=>w.kind===k),feeds={},captured={};
  // Shared source reads: snow and forecasts are staggered, and no feed is fetched for an unwatched category.
  const forecastDue=force||due(30,10),snowDue=force||due(15,5),liftDue=force||(!forecastDue&&!snowDue);
  const needs={roads:has('road')||has('storm-trip'),'storm-trip':has('storm-trip'),'rain-break':has('rain-break')||(publicRadar&&due(10)),resorts:has('access')||(liftDue&&watches.some(w=>w.kind==='lifts'&&w.area==='kirkwood'))||watches.some(w=>w.kind==='parking'&&!['rose','alpine'].includes(w.area)), 'lift-terrain':liftDue&&(has('lifts')||has('terrain')),snow:snowDue&&(has('snow')||watches.some(w=>w.kind==='parking'&&['rose','alpine'].includes(w.area))),'mountain-forecast':forecastDue&&has('forecast')};
  await Promise.all(Object.entries(needs).filter(([,v])=>v).map(async([key])=>{try{feeds[key]=await readFeed(key);captured[key]=Date.now()}catch{}}));
  const feedStates=Object.fromEntries(Object.entries(needs).filter(([,v])=>v).map(([key])=>[key,feeds[key]==null?'unavailable':key==='rain-break'?(feeds[key].state||'reported'):'read']));
  const receipts=[],claims=[],jobs=[];let accepted=0,attempted=0,checked=0;
  for(const d of devices){let baseline=JSON.parse(d.baseline),changes=[],roadChanges=new Map(),seen=false;for(const w of JSON.parse(d.watches)){const key=JSON.stringify(w),readAt=captured[w.kind==='road'?'roads':operationWatchKind(w)?'lift-terrain':relayPostWatchKind(w)?'resorts':snowReportWatchKind(w)?'snow':'mountain-forecast'],snapshotAt=(w.kind==='road'||w.kind==='forecast'||operationWatchKind(w)||relayPostWatchKind(w)||snowReportWatchKind(w))&&Number.isFinite(readAt)&&Math.abs(readAt-now)<=300000?Math.max(now,readAt):now,next=pushSnapshot(w,feeds,snapshotAt);if(!next)continue;const previous=baseline[key],priorIssue=Date.parse(previous?.__issue);if((w.kind==='forecast'||operationWatchKind(w)||relayPostWatchKind(w)||snowReportWatchKind(w))&&Number.isFinite(priorIssue)&&Date.parse(next.__issue)<=priorIssue)continue;seen=true;const change=pushChange(w,previous,next,w.kind==='road'?snapshotAt:now);if(change){
    if(w.kind==='parking'){
     const mountain=['rose','alpine'].includes(w.area);
     const published=mountain?null:feeds.resorts?.find(r=>r.id===w.area)?.latestParking?.publishedAt;
     change.parking={area:w.area,publishedAt:published||null,capturedAt:captured[mountain?'snow':'resorts'],processedAt:Date.now()};
    }
    // A single road snapshot can satisfy both closure and chain modes. Count
    // the logical road transition once per device while advancing both baselines.
    if(w.kind!=='road'||!roadChanges.has(w.road)){if(w.kind==='road')roadChanges.set(w.road,changes.length);changes.push(change)}else if(change.kind==='nv-closure-notice')changes[roadChanges.get(w.road)]=change;
   }if(previous&&!change&&(w.kind==='snow'||w.kind==='forecast')&&Number.isFinite(priorIssue)){baseline[key]=Object.fromEntries(Object.entries(next).map(([k,v])=>[k,k==='__issue'||w.kind==='snow'&&(!snowPushNumeric(previous[k])||!snowPushNumeric(v))?v:previous[k]??v]))}else if(previous&&!change&&w.kind==='road')baseline[key]=previous.noticeOnly||next.noticeOnly||w.road==='nv:SR-88'&&next.lastChangeKind==='baseline'?next:{...next,report:lastToldReport(previous.report,next.report)};else baseline[key]=previous&&!snowReportWatchKind(w)&&!['road','forecast','snow','storm-trip','rain-break','lifts','terrain'].includes(w.kind)?{...previous,...next}:next}if(!seen)continue;
   for(const v of Object.values(baseline))if(v?.closureGroup?.events){v.closureGroup={...v.closureGroup,events:v.closureGroup.events.map(({id,source})=>({id,source}))};delete v.closureComparisons;}
   checked++;const activeWindow=now-d.daily_window<86400000,day=activeWindow?d.daily_window:now,count=activeWindow?d.daily_count:0;if(changes.length&&count<PUSH_DAILY&&attempted>=PUSH_SENDS)continue;const eligible=changes.length>0&&count<PUSH_DAILY;
   if(eligible)attempted++;
   claims.push(pushStmt(db,"UPDATE push_devices SET baseline=?,last_checked=?,daily_window=?,daily_count=?,delivery_state=CASE WHEN ? THEN 'attempted' WHEN ? THEN 'rate_limited' ELSE delivery_state END WHERE id=? AND revision=?",JSON.stringify(baseline),now,day,count+(eligible?1:0),+eligible,+(changes.length>0&&!eligible),d.id,d.revision));jobs.push({d,changes,eligible});
  }
  // Atomic baseline/attempt reservation, then delivery. A crash after reservation
  // does not replay an uncertain OS notification or consume email quota.
  const results=claims.length?await db.batch(claims):[];
  // Preferences may change while the batch is committing. Re-read just the
  // reserved devices immediately before dispatch, including endpoint rotation.
  const reserved=jobs.filter((j,i)=>j.eligible&&results[i]?.meta?.changes);
  const live=reserved.length?await db.batch(reserved.map(({d})=>pushStmt(db,
   'SELECT id FROM push_devices WHERE id=? AND revision=? AND subscription=? AND last_checked=?',d.id,d.revision,d.subscription,now))):[];
  await Promise.all(reserved.map(async({d,changes},i)=>{
   if(!live[i]?.results?.length){
    // If a new preference revision won, no delivery was attempted. Restore
    // only this reservation, never the counter for a later polling cycle.
    receipts.push(pushStmt(db,"UPDATE push_devices SET daily_count=max(0,daily_count-1),delivery_state='superseded' WHERE id=? AND last_checked=? AND delivery_state='attempted'",d.id,now));
    return;
   }
   const urgent=c=>/→\s*(?:closed|hold|on hold|blocked)|road closed/i.test(c.body);
   changes.sort((a,b)=>Number(urgent(b))-Number(urgent(a)));
   const first=changes[0],outcome=await send(env,JSON.parse(d.subscription),{title:'Ridgepop',...(first.parking?{parking:{...first.parking,dispatchedAt:Date.now()}}:{}),body:first.body+(changes.length>1?' · '+(changes.length-1)+' more watch changes':''),url:changes.length>1&&!urgent(first)?'/#alerts':first.url});
   if(outcome.state==='expired')receipts.push(pushStmt(db,'DELETE FROM push_devices WHERE id=? AND subscription=? AND revision=?',d.id,d.subscription,d.revision));else receipts.push(pushStmt(db,"UPDATE push_devices SET delivery_state=?,last_accepted=CASE WHEN ?='accepted' THEN ? ELSE last_accepted END WHERE id=? AND subscription=? AND revision=?",outcome.state,outcome.state,now,d.id,d.subscription,d.revision));if(outcome.state==='accepted')accepted++;
  }));
  const state=devices.length?'ok':'idle',cycle={state,startedAt:new Date(now).toISOString(),completedAt:new Date(Math.max(now,Date.now())).toISOString(),devices:devices.length,checked,attempted:live.filter(r=>r.results?.length).length,accepted,tests,feeds:feedStates};
  // Store only aggregate counts/source states, never a subscription or private point.
  await db.batch([...receipts,pushStmt(db,"INSERT INTO push_poll_receipt(id,payload) SELECT 'push',? WHERE EXISTS(SELECT 1 FROM push_poll WHERE id='push' AND lease=?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",JSON.stringify(cycle),lease),pushStmt(db,"UPDATE push_poll SET last_completed=?,state=? WHERE id='push' AND lease=?",now,state,lease)]);
  return cycle
 }catch{await pushRun(db,"UPDATE push_poll SET state='failed' WHERE id='push' AND lease=?",lease).catch(()=>{});return {state:'failed'}}
}
export const PUSH_SERVICE_WORKER=`async function testReceipt(stage,at){
 if(!at||typeof caches==='undefined')return;
 try{
  const cache=await caches.open('tahoe-push-test'),path='/local-push-test';
  const last=await cache.match(path),prior=last?await last.json():null;
  if(prior?.at>at)return;
  const receipt={at,stage,time:Date.now()};
  await cache.put(path,new Response(JSON.stringify(receipt)));
  for(const client of await clients.matchAll({type:'window',includeUncontrolled:true}))client.postMessage?.({type:'tahoe-test-receipt'});
 }catch{}
}
let parkingQueue=Promise.resolve();
function parkingReceipt(timing,receivedAt){
 if(!timing||typeof caches==='undefined'||!['heavenly','kirkwood','northstar','palisades','alpine','rose'].includes(timing.area))return;
 const {area,publishedAt,capturedAt,processedAt,dispatchedAt}=timing;
 if(![capturedAt,processedAt,dispatchedAt,receivedAt].every(Number.isFinite)||capturedAt>processedAt||processedAt>dispatchedAt)return;
 parkingQueue=parkingQueue.then(async()=>{
  const cache=await caches.open('tahoe-parking-receipts'),key='/local-parking-'+area;
  const prior=await cache.match(key);
  if(prior&&(await prior.json()).dispatchedAt>=dispatchedAt)return;
  await cache.put(key,new Response(JSON.stringify({area,publishedAt,capturedAt,processedAt,dispatchedAt,receivedAt})));
  for(const client of await clients.matchAll({type:'window',includeUncontrolled:true}))client.postMessage?.({type:'tahoe-parking-receipt'});
 }).catch(()=>{});
 return parkingQueue;
}
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));self.addEventListener('activate',event=>event.waitUntil(clients.claim()));self.addEventListener('push',event=>{const receivedAt=Date.now();let p={};try{p=event.data?.json()||{}}catch{}const url=new URL(typeof p.url==='string'?p.url:'/#alerts',self.location.origin);const testAt=p.title==='Ridgepop test'&&Number.isSafeInteger(p.testAt)?p.testAt:null;event.waitUntil(Promise.all([parkingReceipt(p.parking,receivedAt),self.registration.showNotification(typeof p.title==='string'?p.title:'Ridgepop',{body:typeof p.body==='string'?p.body:'A watched Tahoe condition changed. Open Ridgepop for details.',icon:'/tahoe-icon.svg',tag:'tahoe-background-'+Date.now(),data:{testAt,url:url.origin===self.location.origin?url.href:self.location.origin+'/#alerts'}}).then(()=>testReceipt('display',testAt))]))});self.addEventListener('notificationclick',event=>{event.notification.close();event.waitUntil((async()=>{await testReceipt('opened',event.notification.data?.testAt);const url=new URL(event.notification.data?.url||'/#alerts',self.location.origin);if(url.origin!==self.location.origin)return;const list=await clients.matchAll({type:'window',includeUncontrolled:true});for(const client of list){if(new URL(client.url).origin===url.origin){await client.navigate(url.href);await client.focus();return}}await clients.openWindow(url.href)})())});`;
