import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain,mountain} from './page-harness.mjs';
import {pushSnapshot,pushChange,runPushCycle} from '../worker/push.js';
import {withOperatingAccess} from '../worker/ski-day.js';
import {database} from './database.mjs';

const now='2026-12-31T20:56:28Z',issuedAt='2026-12-31T20:47:53Z';
const closure={date:'2026-12-31',areas:['kirkwood'],source:'https://www.kirkwood.com/',status:'closed',text:'Kirkwood closed for the day.'};
const watches=['lifts','terrain'].map(kind=>({kind,area:'kirkwood',point:''}));
const report=status=>({id:'kirkwood',issuedAt,observedAt:now,
 lifts:[{id:'3191',name:'#5 Solitude',status},{id:'3184',name:'#6 Cornice Express',status:'Hold'}],
 terrain:{trails:[{id:'123',name:'Test trail',status}]}});
const relaySource='https://lists.merlins.org/archives/kwconditions/2026-December.txt';
const relay={id:'kirkwood',relay:{source:relaySource,observedAt:now},
 posts:[{source:relaySource,observedAt:now,publishedAt:'2026-12-31T20:49:49Z',categories:['lifts'],text:'Kirkwood Conditions - 12:50 | Lift Update\nChair 5 is now CLOSED for the day.'}]};

async function fixture(){
 const p=page({now});await p.settle();
 p.run('extraWatches='+JSON.stringify(watches)+';liftView.selected="kirkwood";accessBases.kirkwood="village";liftView.reports.kirkwood='+JSON.stringify({...report('Closed'),issuedAt:'2026-12-31T20:40:00Z'})+';processLiftWatches([liftView.reports.kirkwood])');
 p.run('liftView.reports.kirkwood='+JSON.stringify(report('Open')));
 return p;
}

test('a same-day closure overrides open listings in device watches, lodge access and old alert links',async()=>{
 const p=await fixture();
 p.run('updateOperatingNotices('+JSON.stringify({closures:[closure]})+');state.liftAlertContext={area:"kirkwood",time:Date.now(),name:"#5 Solitude"};trackAccess("kirkwood");renderLiftTerrain();processLiftWatches([liftView.reports.kirkwood])');
 assert.deepEqual(plain(p.run('watchInbox')),[]);
 assert.equal(p.run('accessNow("kirkwood")'),null);
 assert.equal(p.run('accessLine("kirkwood")'),'');
 assert.equal(p.elements.get('liftAccess').hidden,true);
 assert.equal(p.card(),'');
 assert.match(p.elements.get('liftSummary').innerHTML,/Latest report: Closed today/);
 assert.doesNotMatch(p.elements.get('liftSummary').innerHTML,/Latest report: Open/);
 assert.equal(p.run('liftView.reports.kirkwood.lifts[0].status'),'Open','retain raw inventory');
});

test('a closure on one side only blocks the shared lodge route, not the other mountain’s own list',async()=>{
 const p=page({now});await p.settle();
 const alpineClosure={...closure,areas:['alpine'],source:'https://blog.palisadestahoe.com/operations/',text:'Alpine closed for the day.'};
 const map=p.run('accessMap("palisades")'),alpineIds=['988','990','991','997','998','999'];
 const trails=[...new Set(map.links.flatMap(l=>Array.isArray(l[2])?l[2]:[]))].map(id=>({id,status:'Open',difficulty:'Green',area:'connector'}));
 p.feeds.lifts=['palisades','alpine'].map(id=>{
  const r=mountain(p.run,id,{}, {now:Date.parse(now),trails});
  r.lifts=r.lifts.filter(l=>alpineIds.includes(l.id)===(id==='alpine'));return r;
 });
 await p.open('palisades');
 p.run('accessBases.palisades="alpine";renderLiftTerrain()');
 assert.match(p.words(),/Reaches the upper mountain/);
 p.run('updateOperatingNotices('+JSON.stringify({closures:[alpineClosure]})+');renderLiftTerrain()');
 assert.equal(p.run('todaySkiClosure("palisades")'),null);
 assert.match(p.card(),/Alpine Meadows is closed today/);
 assert.equal(p.run('accessNow("palisades")'),null);
 assert.match(p.elements.get('liftSummary').innerHTML,/Listed lifts open/);
 for(const result of [p.words(),p.run('dayPlanText("palisades")')]){
  assert.match(result,/Cross-mountain access is unavailable/);
  assert.doesNotMatch(result,/Reaches |Switch to |Plan B from/);
 }
});

test('both notification paths suppress a conflicting chair and preserve verified changes elsewhere',async()=>{
 const p=await fixture(),r=report('Open');
 r.lifts[1].status='Open';
 p.run('state.resortFeeds='+JSON.stringify([relay])+';processLiftWatches('+JSON.stringify([r])+')');
 const inbox=p.run('watchInbox.map(x=>x.text).join(" ")');
 assert.doesNotMatch(inbox,/Solitude/);
 assert.match(inbox,/Cornice Express: Hold → Open/);
 assert.match(inbox,/Test trail: Closed → Open/);
 const snapshot=()=>pushSnapshot(watches[0],{'lift-terrain':{reports:[r]},resorts:[relay]},Date.parse(now));
 assert.deepEqual(plain(snapshot()),{__issue:new Date(issuedAt).toISOString(),__ids:{'#6 Cornice Express':'3184'},'#6 Cornice Express':'Open'});
 r.issuedAt='2026-12-31T20:55:00Z';
 assert.deepEqual(plain(snapshot()),{__issue:new Date(r.issuedAt).toISOString(),__ids:{'#5 Solitude':'3191','#6 Cornice Express':'3184'},'#5 Solitude':'Open','#6 Cornice Express':'Open'});
});

test('push rejects stale, rolled back, disputed and closed lift and trail reports',()=>{
 const read=(w,feed)=>pushSnapshot(w,{'lift-terrain':feed},Date.parse(now));
 for(const w of watches){
  const r=report('Open'),feed={reports:[r]};
  assert.ok(read(w,feed));
  for(const flag of [{stale:true},{failedRefresh:true},{olderResponseAt:issuedAt}]){
   assert.equal(read(w,{reports:[{...r,...flag}]}),null);
  }
  assert.equal(read(w,withOperatingAccess(feed,{closures:[closure]},Date.parse(now))),null);
  assert.ok(read(w,withOperatingAccess(feed,{closures:[{...closure,date:'2026-12-30'}]},Date.parse(now))));
  for(const l of [...r.lifts,...r.terrain.trails])l.sourceConflict=true;
  assert.equal(read(w,feed),null);
 }
});

test('an unattended Kirkwood lift watch checks the relay without requiring a separate parking watch',async()=>{
 const t=Date.parse(now),env={DB:database(),PUSH_VAPID_PUBLIC:'fixture',PUSH_VAPID_PRIVATE:'fixture'};
 const sent=[],send=async(_env,_device,payload)=>{sent.push(payload);return {state:'accepted'}};
 const checked=[],r=report('Open'),watch={...watches[0],point:'3191'};
 const read=async key=>{checked.push(key);return key==='resorts'?[relay]:{reports:[r]}};
 await runPushCycle(env,read,t-300001,send,true);
 env.DB.sql.prepare('INSERT INTO push_devices(id,endpoint,subscription,watches,baseline,created,updated) VALUES(?,?,?,?,?,?,?)')
  .run('fixture','https://example.invalid/fixture','{}',JSON.stringify([watch]),JSON.stringify({[JSON.stringify(watch)]:{__issue:'2026-12-31T20:40:00Z',__ids:{'#5 Solitude':'3191'},'#5 Solitude':'Hold'}}),t,t);
 await runPushCycle(env,read,t,send,true);
 assert.deepEqual(checked.sort(),['lift-terrain','resorts']);
 assert.equal(sent.length,0);
 r.issuedAt='2026-12-31T20:55:00Z';
 await runPushCycle(env,read,t+300001,send,true);
 assert.equal(sent.length,1);
 assert.match(sent[0].body,/Solitude.*Open/);
});

test('both paths reject ambiguous area or asset identities, future clocks, and invalid terrain without creating false transitions',async()=>{
 const p=await fixture(),t=Date.parse(now),w=watches[0],trail=watches[1],read=(w,rows,receipt)=>pushSnapshot(w,{'lift-terrain':{reports:rows,...(receipt?{retrievedAt:receipt}:{})}},t);
 const base=report('Open'),stamp=ms=>new Date(ms).toISOString(),prior=plain(p.run('watchBaselines'));
 const cases=[
  [base,base],
  [{...base,issuedAt:stamp(t+1)}],
  [{...base,observedAt:stamp(t+1)}],
  [{...base,issuedAt:now,observedAt:stamp(t-1)}],
  [{...base,observedAt:stamp(t-600001)}]
 ];
 for(const rows of cases){
  for(const watch of watches)assert.equal(read(watch,rows),null);
  p.run('processLiftWatches('+JSON.stringify(rows)+')');
  assert.deepEqual(plain(p.run('watchBaselines')),prior);
 }
 assert.equal(read(w,[base],stamp(t-1)),null);
 for(const duplicate of [{...base.lifts[0],id:'other'},{...base.lifts[0],name:'different'}]){
  const next={...base,lifts:[...base.lifts,duplicate]};
  const snapshot=read(w,[next]);assert.ok(snapshot);assert.deepEqual(Object.keys(snapshot.__ids),['#6 Cornice Express']);
  assert.equal(read({...w,point:'3191'},[next]),null);
 }
 assert.equal(read(trail,[{...base,terrainInventoryInvalid:true}]),null);
 assert.ok(read(trail,[{...base,lifts:[]}]),'named trail status independent of lifts');
 p.run('processLiftWatches('+JSON.stringify([{...base,lifts:[]}])+')');
 assert.match(p.run('watchInbox[0].text'),/Published terrain status \(lift access not confirmed\).*Test trail: Closed → Open/);
});

test('newer operation issues alone may change identity-bound baselines; legacy baselines silently migrate',async()=>{
 const p=await fixture(),w=watches[0],t=Date.parse(now),r=report('Open');
 const snapshot=(x)=>pushSnapshot(w,{'lift-terrain':{reports:[x]}},t);
 const before={...r,issuedAt:'2026-12-31T20:40:00Z',lifts:r.lifts.map(l=>({...l,status:'Closed'}))};
 const first=snapshot(before),next=snapshot(r);
 assert.equal(pushChange(w,{'#5 Solitude':'Closed'},next),null);
 assert.match(pushChange(w,first,next).body,/Solitude: Closed → Open/);
 assert.equal(pushChange(w,next,first),null);
 assert.equal(pushChange(w,next,snapshot({...r,lifts:before.lifts})),null);
 const renamed={...r,issuedAt:now,lifts:[{...r.lifts[0],id:'changed',status:'Closed'},r.lifts[1]]};
 assert.equal(pushChange(w,next,snapshot(renamed)),null);
 p.run('processLiftWatches('+JSON.stringify([r])+')');
 const count=p.run('watchInbox.length'),saved=plain(p.run('watchBaselines'));
 p.run('processLiftWatches('+JSON.stringify([before])+');processLiftWatches('+JSON.stringify([{...r,lifts:before.lifts}])+')');
 assert.equal(p.run('watchInbox.length'),count);assert.deepEqual(plain(p.run('watchBaselines')),saved);
 p.run('processLiftWatches('+JSON.stringify([renamed])+')');assert.equal(p.run('watchInbox.length'),count);
});

test('scheduler preserves the newest verified baseline and never sends a migration, rollback, or same-issue alert',async()=>{
 const t=Date.parse(now),env={DB:database(),PUSH_VAPID_PUBLIC:'fixture',PUSH_VAPID_PRIVATE:'fixture'},w={...watches[0],area:'northstar'},sent=[];
 let r={...report('Open'),id:'northstar'},clock=t;
 const send=async(_env,_device,payload)=>{sent.push(payload);return {state:'accepted'}};
 const read=async()=>({retrievedAt:r.observedAt,reports:[r]});
 await runPushCycle(env,read,t-300001,send,true);
 const key=JSON.stringify(w);
 env.DB.sql.prepare('INSERT INTO push_devices(id,endpoint,subscription,watches,baseline,created,updated) VALUES(?,?,?,?,?,?,?)').run('fixture','https://example.invalid/fixture','{}',JSON.stringify([w]),JSON.stringify({[key]:{'#5 Solitude':'Closed'}}),t,t);
 const tick=async(issue,status)=>{r={...r,issuedAt:issue,observedAt:new Date(clock).toISOString(),lifts:r.lifts.map(l=>({...l,status}))};await runPushCycle(env,read,clock,send,true);clock+=300001;return JSON.parse(env.DB.sql.prepare('SELECT baseline FROM push_devices').get().baseline)[key]};
 const a=await tick(issuedAt,'Open');assert.equal(sent.length,0);assert.ok(a.__ids);
 assert.deepEqual(await tick(issuedAt,'Closed'),a);
 assert.deepEqual(await tick('2026-12-31T20:40:00Z','Closed'),a);
 const b=await tick('2026-12-31T21:00:00Z','Closed');assert.equal(sent.length,1);assert.match(sent[0].body,/Open → Closed/);assert.notEqual(b.__issue,a.__issue);
});

test('relay access watches reject address-only posts, future, duplicate and regressed source clocks without rewriting baselines',async()=>{
 const p=page({now});await p.settle();
 const watch={kind:'access',area:'heavenly',point:''},stamp=ms=>new Date(ms).toISOString(),t=Date.parse(now);
 const feed=(text,issued,checked=t)=>({id:'heavenly',relay:{observedAt:stamp(checked)},latestAccess:{text,publishedAt:stamp(issued),categoryObservedAt:stamp(checked)}});
 const parking="Heavenly Conditions - 11:30 AM | PARKING UPDATE: California Base and Boulder parking lots are full. Parking is available at approved street locations, at 1 College Drive (CA), and at 175 Hwy 50 (Douglas County parking garage) with free shuttle service 'til 5 PM.";
 const baseline=feed('Access road open',t-300000),incoming=feed('Access road closed',t-100000);
 const run=rows=>{p.run('state.resortLoadState="ready";state.resortFeeds='+JSON.stringify(rows)+';processAccessWatches()')};
 const read=rows=>pushSnapshot(watch,{resorts:rows},t);
 p.run('extraWatches='+JSON.stringify([watch]));
 run([baseline]);assert.deepEqual(plain(p.run('watchInbox')),[]);
 const original=plain(p.run('watchBaselines'));
 for(const rows of [[feed(parking,t-60000)],[feed('Access road closed',t+1,t)],[feed('Access road closed',t-700000,t-600001)],[baseline,baseline],[{...incoming,latestAccess:{...incoming.latestAccess,categoryObservedAt:null}}],[{...incoming,latestAccess:{...incoming.latestAccess,retainedFromPreviousRead:true}}]]){
  assert.equal(read(rows),null);run(rows);assert.deepEqual(plain(p.run('watchBaselines')),original);
 }
 assert.ok(read([baseline]));run([incoming]);assert.equal(p.run('watchInbox.length'),1);
 const accepted=plain(p.run('watchBaselines'));
 run([baseline]);run([feed('Access road open',t-100000)]);assert.deepEqual(plain(p.run('watchBaselines')),accepted);assert.equal(p.run('watchInbox.length'),1);
 assert.equal(pushChange(watch,read([incoming]),read([baseline]),t),null);
 assert.equal(pushChange(watch,read([incoming]),read([feed('Access road open',t-100000)]),t),null);
 assert.match(pushChange(watch,read([baseline]),read([incoming]),t).body,/Access road closed/);
});
