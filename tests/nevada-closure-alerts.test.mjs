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
