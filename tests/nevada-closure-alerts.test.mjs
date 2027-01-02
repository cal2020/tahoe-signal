import test from 'node:test';
import assert from 'node:assert/strict';
import {database,ownerAllHours} from './database.mjs';
import {nvClosureArchive,nvClosureGroup,newNvClosureNotices,nvClosurePushRoads} from '../worker/nevada-closure-receipt.js';
import {runMonitor,roadSnapshots,archiveHistory,overnightReport} from '../worker/monitor.js';
import {subscriberPayload} from '../worker/delivery.js';
import {eventDecision} from '../worker/subscriptions.js';
import {pushSnapshot,pushChange} from '../worker/push.js';
import {page} from './page-harness.mjs';

const roads=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const source='https://www.nvroads.com/list/events/traffic',iso=t=>new Date(t).toISOString(),minute=60000;
const incident=(road,at,extra={})=>({id:String(100+roads.indexOf(road)),route:road,location:'Fixture junction',direction:'Westbound',source:'https://www.nvroads.com/map#Closures-'+(100+roads.indexOf(road)),fullClosure:true,observedAt:iso(at),...extra});
const raw=(at,events=[],extra={})=>{
 const group=route=>({route,incidentsAt:iso(at),incidentInventoryRejected:0,incidents:events.filter(i=>i.route===route)});
 return {retrievedAt:iso(at),groups:roads.slice(0,-1).map(group),approach88:group('SR-88'),coverage:{incidents:{source,unavailable:false,unscopedRejected:0}},...extra};
};
const receipt=(at,events=[],extra={})=>nvClosureArchive(raw(at,events,extra));
const step=(r,road,now)=>nvClosureGroup(r,road,now);
const sample=(a,b,road,now)=>newNvClosureNotices(step(a,road,now),step(b,road,now),now);

test('Nevada positive incident comparison is independent of restriction and weather data for all seven groups',()=>{
 const now=Date.now(),prior=receipt(now-5*minute),next=receipt(now,roads.map(road=>incident(road,now-minute)));
 for(const road of roads){
  const notices=sample(prior,next,road,now);assert.equal(notices.length,1,road);assert.equal(notices[0].location,'Fixture junction');assert.equal(notices[0].direction,'west');
  assert.deepEqual(sample(next,receipt(now+minute),road,now+minute),[],'Disappearance does not prove reopening');
  assert.deepEqual(sample(next,next,road,now),[],'Duplicate receipt is silent');
  assert.deepEqual(sample(receipt(now-11*minute),next,road,now),[],'Nonadjacent receipt is silent');
 }
});

test('Nevada new closure notices reject stale, future, ambiguous, partial, reused, inactive and conflicting rows',()=>{
 const now=Date.now(),road='SR-88',prior=receipt(now-5*minute);
 for(const reject of [{stale:true},{observedAt:iso(now-6*minute)},{observedAt:iso(now+minute)},{direction:'Unknown'},{fullClosure:false,passageUnverified:true},{scheduled:true},{starts:iso(now+minute)},{ends:iso(now-minute)},{laneConflict:true},{vehicleScopeConflict:true},{issueRollback:{returned:{fullClosure:true}}}]){
  const next=receipt(now,[incident(road,now-minute,reject)]);assert.deepEqual(sample(prior,next,road,now),[],JSON.stringify(reject));
 }
 const same=incident(road,now-minute),next=receipt(now,[same,same]);
 assert.equal(step(next,road,now),null,'Duplicate official source identity');
 assert.deepEqual(sample(receipt(now-5*minute,[incident(road,now-6*minute)]),receipt(now,[same]),road,now),[]);
 assert.equal(step(receipt(now,[same],{coverage:{incidents:{source,unavailable:true,unscopedRejected:0}}}),road,now),null);
 assert.equal(step(receipt(now,[same],{coverage:{incidents:{source,unavailable:false,unscopedRejected:1}}}),road,now),null);
 assert.equal(step(receipt(now+minute,[same]),road,now),null);
});

test('Monitor archives independent positive closure, leaves road state unverified, fans out selected email, and returns exact SR-88 scoped history',async()=>{
 const DB=database(),now=Date.now(),road='SR-88',id='nv:'+road;
 const preferences=ownerAllHours(DB);preferences.roads=[id];preferences.resorts={};
 DB.sql.prepare("UPDATE subscribers SET preferences=? WHERE id='owner'").run(JSON.stringify(preferences));
 // Use controlled historical clocks for adjacency while avoiding cron throttling.
 const a=now-5*minute,b=now-minute;
 const snapshot=r=>({roads:[{id,status:'unavailable',fetchedAt:null,report:'',evidence:{}}],expectedRoads:[id],coverage:{},incomplete:[id],nevadaClosures:r});
 const first=await runMonitor({DB,ALERT_TO_EMAIL:'to@example.test'},async()=>snapshot(receipt(a)));
 assert.equal(first.closureNotices,0);
 DB.sql.prepare('UPDATE monitor_runs SET started=?,finished=?').run(iso(a-1000),iso(a+1000));
 const second=await runMonitor({DB,ALERT_TO_EMAIL:'to@example.test'},async()=>snapshot(receipt(b,[incident(road,b-1000)])));
 assert.equal(second.state,'partial');assert.equal(second.changes,0);assert.equal(second.closureNotices,1);
 const event=DB.sql.prepare("SELECT * FROM road_events WHERE road=?").get(id);
 assert.equal(event.kind,'nv-closure-notice');assert.equal(event.published,iso(b-1000));assert.match(event.report,/complete road restrictions and passage are not established/);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_state WHERE road=?").get(id).n,0);
 assert.equal(eventDecision(preferences,event).selected,true);assert.equal(eventDecision({...preferences,roads:['80']},event).selected,false);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox WHERE event_id=?').get(event.id).n,1);
 for(const verbosity of ['brief','standard','full']){const email=subscriberPayload({},event,{email:'test@example.com',preferences:{...preferences,verbosity}});assert.match(email.subject,/Official 511 local closure notice.*Fixture junction/);assert.doesNotMatch(email.text,/road report changed|reopened/i);assert.match(email.text,/https:\/\/www.nvroads.com\/map#Closures-/);}
 const archived=await roadSnapshots({DB});assert.equal(archived.nevadaClosures.groups.find(g=>g.route===road).events.length,1);assert.equal(archived.nevadaClosureComparisons[0].id,'106');
 const url=new URL('https://test/api/monitor/history?road=nv:SR-88&since='+iso(a-10000)+'&until='+iso(now+minute));
 const history=await archiveHistory({DB},url);
 assert.equal(history.events.length,1);assert.equal(history.events[0].id,event.id);assert.ok(history.approach88);assert.equal(history.baseline.length,0);
 assert.equal(history.coverage,undefined,'Separate approach receipt never claims a duration');const coverage=overnightReport(history,id);assert.equal(coverage.closureMs,0);assert.equal(coverage.coveredMs,0);
 const p=page({now:iso(now)});p.run('state.latestRaw='+JSON.stringify([event]));
 const html=p.run('eventMarkup(normaliseEvent(state.latestRaw[0]))');assert.match(html,/Official local closure notice.*Fixture junction/s);assert.match(html,/complete road restrictions and passage are not established/);
});

test('Independent push watch: initial baseline silent; only any/closure modes notify; disappearance or recovery never reports reopening',()=>{
 const now=Date.now(),road='SR-88',id='nv:'+road;
 const feed=(r,comparisons=[])=>({roads:nvClosurePushRoads({roads:[],nevadaClosures:r,nevadaClosureComparisons:comparisons})});
 const a=receipt(now-5*minute),b=receipt(now,[incident(road,now-minute)]),comparisons=sample(a,b,road,now);
 const first=feed(a),next=feed(b,comparisons),cleared=feed(receipt(now+minute));
 for(const mode of ['any','closure','chains']){
  const w={kind:'road',road:id,mode},old=pushSnapshot(w,first,now-5*minute),current=pushSnapshot(w,next,now);
  assert.equal(old.noticeOnly,true);assert.equal(current.noticeOnly,true);assert.equal(pushChange(w,null,current,now),null);
  assert.equal(pushChange(w,old,pushSnapshot(w,feed(b),now),now),null,'A missing server comparison cannot dispatch a notice across a monitor gap');
  const event=pushChange(w,old,current,now);
  if(mode==='chains')assert.equal(event,null);else {assert.match(event.body,/Road closed \(official 511 local notice\).*Fixture junction.*west/);assert.equal(event.kind,'nv-closure-notice');}
  assert.equal(pushChange(w,current,pushSnapshot(w,cleared,now+minute),now+minute),null);
  assert.equal(pushChange(w,current,current,now),null);
 }
});

test('W11: on-screen watches receive exact independent Nevada closure notices without complete restrictions, persist provenance, and do not replay',async()=>{
 const now=Date.parse('2027-01-02T15:00:00Z'),p=page({now:iso(now-1000)});await p.settle();
 p.run('for(const route of Object.keys(nvScreenTopics))nvWatches.add(route)');
 const feed=(at,events=[],extra={})=>{const r=raw(at,events,extra);return {...r,closureReceipt:nvClosureArchive(r)}};
 const read=(at,events=[],extra={})=>{p.clock.now=at;p.run('sampleNevada('+JSON.stringify(feed(at,events,extra))+')')};
 const count=()=>p.run('coverageChanges.filter(e=>e.kind==="nv-closure-notice").length');
 read(now);assert.equal(count(),0);
 const items=roads.map(r=>incident(r,now+minute,{roadway:r==='I-580'?'US-395':r}));
 read(now+2*minute,items);assert.equal(count(),7);assert.equal(p.run('watchInbox.length'),7);
 const e=JSON.parse(p.run('JSON.stringify(coverageChanges.find(e=>e.id==="nv:I-580"))'));
 assert.equal(e.deviceEventId,'nvclosure-device-I-580-105');assert.match(e.updates[0],/US-395.*Fixture junction.*west/);
 assert.equal(e.published,iso(now+minute));assert.equal(e.previousTime,iso(now));assert.match(e.source,/Closures-105$/);
 read(now+2*minute,items);read(now+3*minute);assert.equal(count(),7);assert.equal(p.run('watchInbox.length'),7);
 // A later same provider ID does not create a new notice; explicit gap and
 // unknown restrictions remain independent of the closure list.
 read(now+4*minute,items.map(i=>({...i,observedAt:iso(now+3.5*minute)})));assert.equal(count(),7);
 const saved=p.storage.get('ts-localCoverageV1');const reopened=page({now:iso(now+4*minute),stored:{'ts-localCoverageV1':saved}});
 await reopened.settle();assert.equal(reopened.run('coverageChanges.filter(e=>e.kind==="nv-closure-notice").length'),7);
 const markup=reopened.run('eventMarkup({...coverageChanges.find(e=>e.id==="nv:I-580"),sourceLabel:"Nevada 511 · observed on this device"})');
 assert.match(markup,/Device-observed official closure notice.*US-395.*Fixture junction/s);assert.match(markup,/Closures-105/);
});

test('W11: on-screen closure comparisons withhold gaps, contradictory rows, rollback, stale issues, and pre-opt-in notices',async()=>{
 const now=Date.parse('2027-01-02T15:00:00Z'),road='SR-88',p=page({now:iso(now-1000)});await p.settle();
 const at=m=>now+m*minute,evt=(m,id,extra={})=>incident(road,at(m),{id:String(id),source:'https://www.nvroads.com/map#Closures-'+id,...extra});
 const feed=(m,events=[],extra={})=>{const r=raw(at(m),events);return {...r,closureReceipt:nvClosureArchive(r),...extra}};
 const read=(m,events=[],extra={})=>{p.clock.now=at(m);p.run('sampleNevada('+JSON.stringify(feed(m,events,extra))+')')};
 const notices=()=>p.run('coverageChanges.filter(e=>e.kind==="nv-closure-notice").length');
 read(0);p.clock.now=at(1);p.run('nvWatches.add("SR-88");screenNvWatchOptIn.set("SR-88",Date.now())');
 read(2,[evt(.5,201)]);assert.equal(notices(),1);assert.equal(p.run('watchInbox.length'),0,'No retroactive watch alert');
 read(3);read(4,[evt(3.5,202,{stale:true})]);assert.equal(notices(),1);
 // An incomplete inventory and an explicit hidden/disconnect gap cannot
 // bridge two apparent positives. First recovery is quiet.
 read(5,[],{closureReceipt:null});read(6,[evt(5.5,203)]);assert.equal(notices(),1);
 p.clock.now=at(7);p.run('markNevadaWatchGap()');read(8,[evt(7.5,204)]);assert.equal(notices(),1);
 // The foreground reconciler's retained same-issue disagreement also wins
 // over a newly returned compact receipt.
 const i=evt(8.5,205),conflict={...i,issueConflict:{prior:i,conflicting:{...i,location:'Different junction'}}};
 const f=feed(9,[i]);f.approach88.incidents=[conflict];p.clock.now=at(9);p.run('sampleNevada('+JSON.stringify(f)+')');assert.equal(notices(),1);
 read(10);read(11,[evt(10.5,206)]);assert.equal(notices(),2);assert.equal(p.run('watchInbox.length'),1);
 // Same retrieval timestamp with changed identity quarantines this baseline.
 read(11,[evt(10.6,207)]);read(12,[evt(11.5,208)]);assert.equal(notices(),2);
 read(13);read(14,[evt(13.5,209)]);assert.equal(notices(),3);assert.equal(p.run('watchInbox.length'),2);
});

test('W20/O08: saved trip and CSV keep exact official local notice identity, source clocks, channel and unknown road status',async()=>{
 const now=Date.parse('2027-01-02T18:00:00Z'),p=page({now:iso(now)});await p.settle();
 const cap=Date.parse('2027-01-02T10:00:00Z'),observed=iso(cap+5*minute),published=iso(cap+4*minute);
 const event={id:'nvclosure-SR-88-106',road:'nv:SR-88',kind:'nv-closure-notice',time:observed,previous_time:iso(cap),published,new_status:'closure',old_status:'unavailable',report:'Official Nevada 511 closure notice · Fixture junction · west\nThis is a listed local closure; complete road restrictions and passage are not established.',source:'https://www.nvroads.com/map#Closures-106'};
 const receipt={area:'rose',day:'2027-01-02',capturedAt:iso(cap-1),roads:[{id:'SR-88'}],operations:{mode:'none',source:'',lifts:[]}};
 const h={road:'nv:SR-88',since:iso(cap-5*minute),until:iso(now),events:[event,{...event,id:'nvclosure-SR-88-extra-106'},{...event,id:'nvclosure-SR-88-107',road:'88'}, {...event,id:'nvclosure-SR-88-108',source:'https://www.nvroads.com/map#Closures-108',previous_time:published}],approach88:{receipts:1,missing:0,verified:0,unverified:1,restrictionsVerified:0,incidentsVerified:1,latest:null,changes:[]}};
 const out=JSON.parse(p.run('JSON.stringify(decisionOutcome('+[receipt,null,null,[{id:'SR-88',data:h}],now].map(JSON.stringify).join(',')+'))'));
 assert.equal(out.events.length,1);assert.equal(out.events[0].id,event.id);assert.equal(out.events[0].published,published);assert.equal(out.coverage[0].coveredMs,null);
 const markup=p.run('decisionOutcomeMarkup('+JSON.stringify(receipt)+','+JSON.stringify(out)+')');assert.match(markup,/Official local closure notice.*Prior closure-list check.*Not a full-road status or passage report/s);
 const csv=JSON.parse(p.run('JSON.stringify(historyCSVRows([normaliseEvent('+JSON.stringify(event)+'),{...normaliseEvent('+JSON.stringify(event)+'),serverId:null,deviceEventId:"nvclosure-device-SR-88-106",sourceLabel:"Nevada 511 · observed on this device"}]))'));
 assert.deepEqual(csv[0].slice(-5),['event_id','event_kind','source_url','previous_observed_at','scope_id']);
 assert.deepEqual(csv[1].slice(-5),[event.id,event.kind,event.source,event.previous_time,event.road]);assert.equal(csv[1][4],'');assert.equal(csv[2][0],'device');assert.equal(csv[2][7],'nvclosure-device-SR-88-106');
 assert.equal(p.run('historyCSVText([["=danger","plain"]])'),"\"'=danger\",\"plain\"");
});
