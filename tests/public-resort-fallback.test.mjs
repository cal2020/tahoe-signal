import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import site from '../dist/server/index.js';
const original=globalThis.fetch;
const env={BACKGROUND_MONITOR_URL:'https://backend.test',MONITOR_SERVICE_TOKEN:'test-service'};
// Historic fixtures are used for source shape. Tests for a current report must
// explicitly set the publication clock instead of assuming it is fresh.
const nowStamp=(age=0)=>new Date(Date.now()-age).toISOString();
const vail=(name,stamp=nowStamp())=>readFileSync('tests/fixtures/'+name+'-lifts.html','utf8').replace(/("Date"\s*:\s*)"[^"]+"/,'$1"'+stamp+'"');
const pal=(stamp=nowStamp())=>readFileSync('tests/fixtures/palisades.json','utf8').replace(/("LastUpdate"\s*:\s*)"[^"]+"/g,'$1"'+stamp+'"');
test('resort reads continue from real-source adapters during archive failure and never claim archived coverage',async()=>{
 let sourceCalls=0;
 globalThis.fetch=async url=>{
  const u=new URL(url);if(u.hostname==='backend.test')return Response.json({code:'STORAGE_LIMIT'},{status:503});sourceCalls++;
  if(u.hostname==='v4.mtnfeed.com')return Response.json({resortIds:[61],bearerToken:'fixture-config-value'});
  if(u.hostname==='mtnpowder.com')return new Response(pal());
  for(const [host,name]of [['skiheavenly.com','heavenly'],['kirkwood.com','kirkwood'],['northstarcalifornia.com','northstar']])if(u.hostname.endsWith(host))return new Response(vail(name));
  throw Error('relay unavailable');
 };
 try{
  const responses=await Promise.all(Array.from({length:12},()=>site.fetch(new Request('https://site.test/api/monitor/resorts'),env)));
  const d=await responses[0].json();assert.equal(d.archiveAvailable,false);assert.equal(d.resorts.length,4);assert.ok(d.resorts.every(r=>r.lifts?.total>0&&!r.liftStale));assert.equal(d.resorts.find(r=>r.id==='heavenly').latestAccess,null);assert.equal(d.resorts.find(r=>r.id==='heavenly').relay,null);assert.ok(sourceCalls<12,'coalesce source reads, rather than fetching every resort per viewer');assert.doesNotMatch(JSON.stringify(d),/fixture-config-value/);
 }finally{globalThis.fetch=original}
});
test('total source failure never invents lift, road, parking or sample data',async()=>{
 const worker=(await import('../dist/server/index.js?failed-resort-sources')).default;
 globalThis.fetch=async url=>{if(new URL(url).hostname==='backend.test')return new Response('storage unavailable',{status:503});throw Error('source unavailable')};
 try{const r=await worker.fetch(new Request('https://site.test/api/monitor/resorts'),env);const d=await r.json();assert.equal(d.archiveAvailable,false);assert.ok(d.resorts.every(x=>x.lifts===null&&x.liftStale&&x.posts.length===0&&x.latestAccess===null&&x.latestParking===null))}finally{globalThis.fetch=original}
});

test('a healthy archive response with missing lifts embeds fresh official lifts while retaining historical operation context',async()=>{
 const worker=(await import('../dist/server/index.js?stale-archived-resort')).default;
 globalThis.fetch=async input=>{
  const u=new URL(input);if(u.hostname==='backend.test')return Response.json({available:true,resorts:[{id:'heavenly',name:'Heavenly',lifts:null,liftStale:true,posts:[{id:'retained',text:'Retained historical access notice'}],latestAccess:{text:'Retained access notice'}}]});
  if(u.hostname.endsWith('skiheavenly.com'))return new Response(vail('heavenly'));throw Error('other source unavailable');
 };
 try{const r=await worker.fetch(new Request('https://site.test/api/monitor/resorts'),env),d=await r.json(),heavenly=d.resorts[0];assert.equal(r.status,200);assert.ok(heavenly.lifts.total>0);assert.equal(heavenly.liftStale,false);assert.equal(heavenly.liveSourceFallback,true);assert.equal(heavenly.posts[0].id,'retained');assert.equal(heavenly.latestAccess.text,'Retained access notice')}finally{globalThis.fetch=original}
});

test('managed database failure still serves real resort lifts without contacting the email relay',async()=>{
 const worker=(await import('../dist/server/index.js?managed-resort-outage')).default;
 globalThis.fetch=async input=>{const u=new URL(input);assert.notEqual(u.hostname,'tahoe-signal-monitor.registration-f01.workers.dev');if(u.hostname==='v4.mtnfeed.com')return Response.json({resortIds:[61],bearerToken:'fixture-only'});if(u.hostname==='mtnpowder.com')return new Response(pal());for(const [host,name]of[['skiheavenly.com','heavenly'],['kirkwood.com','kirkwood'],['northstarcalifornia.com','northstar']])if(u.hostname.endsWith(host))return new Response(vail(name));throw Error('relay unavailable')};
 try{const r=await worker.fetch(new Request('https://site.test/api/monitor/resorts'),{DB:{prepare(){throw Error('transient managed failure')}},MONITOR_STORAGE_MODE:'sites-managed',MONITOR_MIGRATION_ID:'managedtest20261206',MONITOR_MIGRATION_DIGEST:'b'.repeat(64),MONITOR_SERVICE_TOKEN:'secret',BACKGROUND_MONITOR_URL:'https://tahoe-signal-monitor.registration-f01.workers.dev'}),d=await r.json();assert.equal(r.status,200);assert.equal(d.archiveAvailable,false);assert.ok(d.resorts.every(r=>r.lifts?.total>0&&!r.liftStale))}finally{globalThis.fetch=original}
});

test('a successful direct read of a day-old publication remains historical when archive is unavailable',async()=>{
 const worker=(await import('../dist/server/index.js?expired-direct-resort')).default,issued=nowStamp(48*3600000);
 globalThis.fetch=async input=>{const u=new URL(input);if(u.hostname==='backend.test')return Response.json({code:'STORAGE_LIMIT'},{status:503});if(u.hostname.endsWith('skiheavenly.com'))return new Response(vail('heavenly',issued));throw Error('other source unavailable')};
 try{const d=await (await worker.fetch(new Request('https://site.test/api/monitor/resorts'),env)).json(),h=d.resorts.find(r=>r.id==='heavenly');assert.ok(h.lifts.total>0);assert.equal(h.lifts.issuedAt,issued);assert.equal(h.liftStale,true);assert.equal(d.archiveAvailable,false)}
 finally{globalThis.fetch=original}
});
test('a direct lift page cannot supersede a newer archive after its observation becomes stale',async()=>{
 const worker=(await import('../dist/server/index.js?older-direct-resort')).default,issued=nowStamp(12*60000),observed=nowStamp(11*60000),older=nowStamp(20*60000);
 globalThis.fetch=async input=>{
  const u=new URL(input);if(u.hostname==='backend.test')return Response.json({available:true,resorts:[{id:'heavenly',name:'Heavenly',lifts:{issuedAt:issued,total:1,lifts:[{id:'1',status:'Closed'}]},liftObservedAt:observed,liftStale:false,posts:[{id:'retained'}]}]});
  if(u.hostname.endsWith('skiheavenly.com'))return new Response(vail('heavenly',older));throw Error('other source unavailable');
 };
 try{const d=await (await worker.fetch(new Request('https://site.test/api/monitor/resorts'),env)).json(),h=d.resorts[0];assert.equal(h.lifts.issuedAt,issued);assert.equal(h.liftObservedAt,observed);assert.equal(h.liftStale,true);assert.equal(h.lifts.lifts[0].status,'Closed');assert.equal(h.posts[0].id,'retained')}
 finally{globalThis.fetch=original}
});
test('old archive publication is explicitly stale despite recent retrieval and failed refresh',async()=>{
 const worker=(await import('../dist/server/index.js?expired-archive-resort')).default,issued=nowStamp(48*3600000),observed=nowStamp();
 globalThis.fetch=async input=>{if(new URL(input).hostname==='backend.test')return Response.json({available:true,resorts:[{id:'heavenly',lifts:{issuedAt:issued,total:1,lifts:[{id:'1',status:'Open'}]},liftObservedAt:observed,liftStale:false,posts:[]}]});throw Error('source unavailable')};
 try{const d=await (await worker.fetch(new Request('https://site.test/api/monitor/resorts'),env)).json();assert.equal(d.resorts[0].liftStale,true);assert.equal(d.resorts[0].lifts.issuedAt,issued)}
 finally{globalThis.fetch=original}
});

test('a direct same-issue refresh cannot requalify a known disputed archive; only a newer publication can recover',async()=>{
 const issued=nowStamp(3*60000),observed=nowStamp(2*60000);
 const fixture=await import('../worker/resorts.js'),prior=fixture.parseLiftFeed(vail('heavenly',issued),'heavenly');
 const dispute={state:'same-issue-dispute',issuedAt:issued,priorObservedAt:observed,conflictingObservedAt:nowStamp(60000),lifts:true,terrain:false};
 for(const update of [false,true]){
  const worker=(await import('../dist/server/index.js?disputed-legacy-'+update)).default;
  globalThis.fetch=async input=>{
   const u=new URL(input);
   if(u.hostname==='backend.test')return Response.json({available:true,resorts:[{id:'heavenly',name:'Heavenly',lifts:{...prior,issueDispute:dispute},liftObservedAt:observed,liftStale:true,posts:[]}]});
   if(u.hostname.endsWith('skiheavenly.com'))return new Response(vail('heavenly',update?nowStamp(1000):issued));
   throw Error('other source unavailable');
  };
  try{const d=await(await worker.fetch(new Request('https://site.test/api/monitor/resorts'),env)).json(),h=d.resorts.find(x=>x.id==='heavenly');
   assert.equal(h.liftStale,!update);if(update)assert.equal(h.lifts.issueDispute,undefined);else assert.deepEqual(h.lifts.issueDispute,dispute);
  }finally{globalThis.fetch=original}
 }
});

test('public resort endpoint repairs a due operations category even with current lift observations; keeps archived access and parking evidence separate',async()=>{
 const worker=(await import('../dist/server/index.js?category-only-refresh')).default,now=Date.now(),stamp=age=>new Date(now-age).toISOString(),checked=stamp(15*60000),issue=stamp(20*60000);
 const month=new Intl.DateTimeFormat('en-US',{year:'numeric',month:'long',timeZone:'America/Los_Angeles'}).formatToParts(new Date(now)),part=kind=>month.find(p=>p.type===kind).value;
 const source='https://lists.merlins.org/archives/kwconditions/'+part('year')+'-'+part('month')+'.txt';
 const prior=(text,kind)=>({messageId:kind,eventId:kind,text,publishedAt:issue,observedAt:checked,categoryObservedAt:checked,source,categories:[kind],sourceLabel:'Marc Merlin conditions relay'});
 const access=prior('Kirkwood Meadows Drive is closed.','access'),parking=prior('All parking lots are full.','parking'),archive={resorts:['heavenly','kirkwood','northstar','palisades'].map(id=>({id,lifts:{issuedAt:stamp(60000),total:1,lifts:[{id:'fixture',status:'Open'}]},liftObservedAt:stamp(30000),liftStale:false,relay:{source:id==='kirkwood'?source:'https://example.test/other',observedAt:id==='kirkwood'?checked:stamp(30000)},posts:id==='kirkwood'?[access,parking]:[],latestAccess:id==='kirkwood'?access:null,latestParking:id==='kirkwood'?parking:null}))};
 let relayCalls=0;
 globalThis.fetch=async input=>{
  const u=new URL(input);if(u.hostname==='backend.test')return Response.json(archive);
  if(u.href===source){relayCalls++;return new Response('From test Fri Jan 1 09:00:00 2027\nDate: '+new Date(now-30000).toUTCString()+'\nMessage-ID: <fresh@fixture.invalid>\n\nKirkwood Meadows Drive is open.\n')}
  if(u.hostname.endsWith('kirkwood.com'))return new Response(vail('kirkwood',stamp(10000)));
  throw Error('fixture only');
 };
 try{
  const r=await worker.fetch(new Request('https://site.test/api/monitor/resorts'),env),data=await r.json(),k=data.resorts.find(x=>x.id==='kirkwood');
  assert.equal(relayCalls,1);assert.equal(k.latestAccess.text,'Kirkwood Meadows Drive is open.');assert.ok(Date.parse(k.latestAccess.categoryObservedAt)>=now);assert.equal(k.latestAccess.categoryObservedAt,k.relay.observedAt);assert.equal(k.latestParking.categoryObservedAt,null);assert.equal(k.latestParking.previousRelayCheckedAt,checked);assert.equal(k.posts.find(p=>p.eventId==='parking').observedAt,checked);
 }finally{globalThis.fetch=original}
});
