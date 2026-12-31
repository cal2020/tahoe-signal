import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain,mountain} from './page-harness.mjs';
import {pushSnapshot,runPushCycle} from '../worker/push.js';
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
 assert.deepEqual(snapshot(),{'#6 Cornice Express':'Open'});
 r.issuedAt='2026-12-31T20:55:00Z';
 assert.deepEqual(snapshot(),{'#5 Solitude':'Open','#6 Cornice Express':'Open'});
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
  .run('fixture','https://example.invalid/fixture','{}',JSON.stringify([watch]),JSON.stringify({[JSON.stringify(watch)]:{'#5 Solitude':'Hold'}}),t,t);
 await runPushCycle(env,read,t,send,true);
 assert.deepEqual(checked.sort(),['lift-terrain','resorts']);
 assert.equal(sent.length,0);
 r.issuedAt='2026-12-31T20:55:00Z';
 await runPushCycle(env,read,t+300001,send,true);
 assert.equal(sent.length,1);
 assert.match(sent[0].body,/Solitude.*Open/);
});
