
import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {database} from './database.mjs';
import {runMonitor,roadSnapshots} from '../worker/monitor.js';
import {roadSnapshot,CORRIDOR_NAMES} from '../worker/road-snapshot.js';
import {stormApproach88Roads,stormRoadsVerified,stormPairRoute} from '../worker/storm-trip-monitor.js';
import {pushSnapshot,pushChange} from '../worker/push.js';
import {validatePreferences,eventDecision} from '../worker/subscriptions.js';
const now=Date.parse('2027-01-02T15:00:00Z'),minute=60000,iso=t=>new Date(t).toISOString();
const id='nv:SR-88',source='https://www.nvroads.com/roadconditions';
const row=(at,status='No Restrictions')=>({id:'88-1',segment:'From California border to US-395',direction:'North',status,lastUpdated:iso(at),observedAt:iso(at),sourceStale:false,stale:false});
const group=(at,status='No Restrictions')=>({route:'SR-88',source,segments:[row(at,status)],knownStretches:1,missingStretches:[],incidentsAt:iso(at),incidents:[],incidentInventoryRejected:0});
const nv=(at,status='No Restrictions')=>({retrievedAt:iso(at),groups:[],approach88:group(at,status),coverage:{incidents:{unavailable:false}}});
const evidence=(read,obs=read,status='report',condition='No Restrictions')=>{
 const report=status==='chains'?'Chains Required\nNorth · From California border to US-395 · Chains Required':'No Restrictions\nNorth · From California border to US-395 · No Restrictions';
 const check={directions:status==='report'?['north']:[],oldestPoint:iso(obs),incidentsAt:iso(read)};
 const receipt={checkedAt:iso(read),status,report,segments:[['88-1',iso(obs),'North · From California border to US-395']],incidentTimes:{},incidentsAt:iso(read),restrictionsVerified:true,incidentsVerified:true,nvTripCheck:check};
 const road={id,source,status,report,fetchedAt:iso(read),evidence:{nvTripCheck:check,segments:[['88-1',iso(obs)]],incidentCovered:true,restrictionsIncomplete:false,incomplete:false}};
 return {roads:[road],expectedRoads:[id],approach88Expected:true,coverage:{approach88:receipt,byRoad:{[id]:road.evidence}}};
};
test('W11/O01: all seven NV screen topics, refresh counts, push preferences and distinct SR-88 email scope; no implicit push migration',()=>{
 const p=page({now:iso(now),stored:{'ts-nvWatches':JSON.stringify(['SR-207','SR-88'])}});
 assert.match(p.elements.get('nvWatchOptions').innerHTML,/data-nv-toggle="SR-88" checked/);
 assert.match(p.elements.get('nvPushOptions').innerHTML,/data-nv-push="SR-88"/);
 assert.deepEqual(plain(p.run('pushWatchConfig().filter(w=>w.kind==="road"&&w.road.startsWith("nv:"))')),[]);
 p.run('setNvPushWatch("SR-88","chains+closure");setNvPushWatch("SR-431","any")');
 assert.deepEqual(plain(p.run('pushWatchConfig().filter(w=>w.kind==="road"&&w.road.startsWith("nv:"))')),[{kind:'road',road:id,mode:'chains'},{kind:'road',road:id,mode:'closure'},{kind:'road',road:'nv:SR-431',mode:'any'}]);
 p.run('setNvWatch("SR-88",false)');assert.equal(p.run('nvWatches.has("SR-88")'),false);assert.equal(p.run('nvPushRules.get("SR-88")'),'chains+closure');
 p.run('setNvPushWatch("SR-88","off")');assert.equal(p.run('pushWatchConfig().some(w=>w.road==="nv:SR-88")'),false);
 assert.equal(p.run('currentNevadaCount('+JSON.stringify(nv(now))+')'),1);
 assert.match(p.elements.get('channelRows').innerHTML,/NV-88/);
 const prefs=validatePreferences({roads:[id],resorts:{},cadenceMinutes:60,urgentRoads:true,quietResorts:true,hours:{start:'06:00',end:'18:00'}});
 assert.deepEqual(prefs.roads,[id]);assert.equal(eventDecision(prefs,{road:id,kind:'change'}).selected,true);assert.equal(eventDecision(prefs,{road:'88',kind:'change'}).selected,false);
 assert.ok(Object.hasOwn(CORRIDOR_NAMES,id));
});
test('W11/A02/O08: local SR-88 watches never turn a same-clock dispute or recovered baseline into a notification',()=>{
 const p=page({now:iso(now)});
 const sample=(read,obs,status)=>{p.clock.now=read;const data=nv(read,status);data.approach88.segments[0].observedAt=iso(obs);p.run('sampleNevada('+JSON.stringify(data)+')')};
 p.run('nvWatches.add("SR-88")');
 sample(now,now,'No Restrictions');assert.equal(p.run('coverageChanges.length'),0);
 sample(now+minute,now,'Chains Required');assert.equal(p.run('coverageChanges.length'),0);assert.match(p.run('JSON.stringify(coverageLast["nv:SR-88"].conflicts)'),/From California border/);
 sample(now+2*minute,now+2*minute,'Chains Required');assert.equal(p.run('coverageChanges.length'),0);
 sample(now+3*minute,now+3*minute,'No Restrictions');assert.equal(p.run('coverageChanges.length'),1);assert.equal(p.run('coverageChanges[0].id'),id);
 sample(now+4*minute,now+minute,'Chains Required');assert.equal(p.run('coverageChanges.length'),1);
 assert.match(p.run('watchInbox[0].text'),/NV-88/);
});
test('R10/O01: worker supplies independent SR-88 road-state input only for the correct approach slot; partial list cannot establish current status',t=>{
 t.mock.method(Date,'now',()=>now);
 const ca={retrievedAt:iso(now),points:[],districts:[]},chp={retrievedAt:iso(now),incidents:[],coverage:[]};
 const complete=roadSnapshot([],ca,chp,nv(now));
 assert.equal(complete.roads.filter(r=>r.id===id).length,1);assert.equal(complete.coverage.approach88.restrictionsVerified,true);assert.equal(complete.coverage.approach88.incidentsVerified,true);
 assert.equal(complete.roads.some(r=>r.id==='88'),false);
 const wrong=nv(now);wrong.groups=[wrong.approach88];assert.equal(roadSnapshot([],ca,chp,wrong).roads.some(r=>r.id===id),false);
 const partial=nv(now);partial.approach88.missingStretches=['unmatched'];const held=roadSnapshot([],ca,chp,partial);
 assert.equal(held.roads.find(r=>r.id===id).status,'unavailable');assert.equal(held.coverage.approach88.restrictionsVerified,false);
});
test('A02/A04/W11: SR-88 monitor qualifying transition creates exactly one change; same-clock dispute and post-gap rebaseline cannot alert',async t=>{
 t.mock.timers.enable({apis:['Date'],now});const DB=database();
 const step=async (n,obs,st,missing=false)=>{const at=now+n*minute;t.mock.timers.setTime(at);return runMonitor({DB},async()=>missing?{roads:[],expectedRoads:[id],approach88Expected:true,coverage:{}}:evidence(at,now+obs*minute,st))};
 const snapshot=async()=>{const x=await roadSnapshots({DB});return {road:x.roads.find(r=>r.road===id),approach:x.approach88}};
 const events=()=>DB.sql.prepare("SELECT kind,old_status,new_status FROM road_events WHERE road=? ORDER BY time").all(id);
 await step(0,0,'report');let a=await snapshot();assert.equal(a.road.lastChangeKind,'baseline');assert.equal(a.approach.comparison,'unverified');
 await step(1,0,'report');a=await snapshot();assert.equal(a.approach.comparison,'unchanged');const w={kind:'road',road:id,mode:'any'},snap=(x,at)=>pushSnapshot(w,{roads:[{...x.road,approach88:x.approach}]},at);
 const before=snap(a,now+minute);assert.ok(before);assert.equal(events().length,1);
 for(const mutated of [{...a.approach,report:'different same-clock report'},{...a.approach,segments:[['88-1',iso(now-30*minute),'North · From California border to US-395']]},{...a.approach,incidentsAt:iso(now-15*minute)},{...a.approach,segments:[...a.approach.segments,...a.approach.segments]}])assert.equal(snap({...a,approach:mutated},now+minute),null);
 await step(2,2,'chains');a=await snapshot();assert.equal(a.approach.comparison,'changed');assert.equal(a.road.lastChangeKind,'change');
 const change=snap(a,now+2*minute);assert.match(pushChange(w,before,change,now+2*minute).body,/NV-88/);assert.equal(pushChange(w,change,change,now+2*minute),null);
 assert.deepEqual(events().map(e=>e.kind),['baseline','change']);
 await step(3,2,'report');a=await snapshot();assert.equal(a.approach.comparison,'conflict');assert.equal(a.road.status,'unavailable');assert.equal(snap(a,now+3*minute),null);
 await step(4,4,'report');a=await snapshot();assert.equal(a.approach.comparison,'unverified');assert.equal(a.road.lastChangeKind,'baseline');assert.equal(pushChange(w,change,snap(a,now+4*minute),now+4*minute),null);
 assert.deepEqual(events().map(e=>e.kind),['baseline','change','baseline']);
 await step(5,5,'report',true);a=await snapshot();assert.equal(a.approach,null);assert.equal(a.road.status,'unavailable');
 await step(6,6,'chains');a=await snapshot();assert.equal(a.road.lastChangeKind,'baseline');assert.equal(a.approach.comparison,'unverified');
 assert.deepEqual(events().map(e=>e.kind),['baseline','change','baseline','baseline']);
 // Same reported condition after a gap must clear the old delivery marker too.
 await step(7,7,'chains',true);await step(8,8,'chains');a=await snapshot();assert.equal(a.road.lastChangeKind,'baseline');assert.equal(a.road.changed,iso(now+8*minute));assert.equal(pushChange(w,before,snap(a,now+8*minute),now+8*minute),null);
 assert.deepEqual(events().map(e=>e.kind),['baseline','change','baseline','baseline','baseline']);
 DB.sql.close();
});
test('W04: new integrated archive row must match the separately compared SR-88 receipt before weather advice qualifies',()=>{
 const check={directions:['north'],oldestPoint:iso(now),incidentsAt:iso(now)},a={checkedAt:iso(now),status:'report',report:'No Restrictions',restrictionsVerified:true,incidentsVerified:true,comparison:'unchanged',nvTripCheck:check};
 const raw={road:id,source,report:'No Restrictions',observed:iso(now),status:'report',nvTripCheck:check};
 const route=stormPairRoute('SR-88 state line','Minden (US-395)').route;
 for(const [rows,expected] of [[[],true],[[raw],true],[[{...raw,report:'Other report'}],false],[[{...raw,source:'https://unverified.example/'}],false],[[{...raw,nvTripCheck:{...check,directions:['south']}}],false],[[raw,raw],false]]){
  const r=stormApproach88Roads(rows,a);assert.equal(stormRoadsVerified(route,'east',r,now),expected);
 }
});

test('W11/O04/O08: Nevada device segment gaps, hidden intervals, transport failure and identity changes establish quiet baselines',()=>{
 const p=page({now:iso(now)});p.run('nvWatches.add("SR-88")');
 const sample=(m,rows,missing=false)=>{p.clock.now=now+m*minute;const d=nv(p.clock.now);if(missing)delete d.approach88;else d.approach88.segments=rows;p.run('sampleNevada('+JSON.stringify(d)+')')};
 const x=(m,status,id='88-1',extra={})=>({...row(now+m*minute,status),id,...extra});
 const count=()=>p.run('coverageChanges.filter(e=>e.kind!=="recovery").length');
 sample(0,[x(0,'Dry'),x(0,'Dry','88-2')]);assert.equal(count(),0);
 sample(1,[x(1,'Chains Required'),x(1,'Dry','88-2')]);assert.equal(count(),1);
 assert.match(p.run('coverageChanges[0].updates[0]'),/511 #88-1.*Dry → Chains Required/);
 // A missing row affects only its identity; an adjacent independent row can change.
 sample(2,[x(2,'Road Closed','88-2')]);assert.equal(count(),2);
 sample(3,[x(3,'Dry'),x(3,'Road Closed','88-2')]);assert.equal(count(),2);
 assert.match(p.run('coverageChanges.find(e=>e.kind==="recovery").updates[0]'),/earlier verified Chains Required.*latest reported Dry.*Change time between readings unverified/);
 sample(4,[x(4,'Chains Required'),x(4,'Road Closed','88-2')]);assert.equal(count(),3);
 // A fully missing group, stale source row and ID reused for a different location
 // must never manufacture a transition or disturb an unrelated road.
 sample(5,[],true);sample(6,[x(6,'Dry')]);assert.equal(count(),3);
 sample(7,[x(7,'Road Closed','88-1',{stale:true})]);sample(8,[x(8,'Road Closed')]);assert.equal(count(),3);
 sample(9,[x(9,'Chains Required','88-1',{segment:'Different approach'})]);assert.equal(count(),3);
 sample(10,[x(10,'Dry','88-1',{segment:'Different approach'})]);assert.equal(count(),4);
 // More than ten minutes without an adjacent check is a gap, not an event.
 sample(21,[x(21,'Road Closed','88-1',{segment:'Different approach'})]);assert.equal(count(),4);
 p.clock.now=now+22*minute;p.run('markNevadaWatchGap()');
 sample(23,[x(23,'Dry','88-1',{segment:'Different approach'})]);assert.equal(count(),4);
 sample(24,[x(24,'Chains Required','88-1',{segment:'Different approach'})]);assert.equal(count(),5);
 // A rollback creates its own gap; later recovery cannot be a manufactured change.
 sample(25,[x(23,'Dry','88-1',{segment:'Different approach'})]);sample(26,[x(26,'Dry','88-1',{segment:'Different approach'})]);assert.equal(count(),5);
 assert.equal(p.run('watchInbox.length'),5);
 const saved=JSON.parse(p.storage.get('ts-localCoverageV1'));assert.ok(saved.changes.some(e=>e.kind==='recovery'));
 const reopened=page({now:iso(now+26*minute),stored:{'ts-localCoverageV1':JSON.stringify(saved)}});assert.ok(reopened.run('coverageChanges.some(e=>e.kind==="recovery")'));
});
test('W11/A01/A06: road push choices show exact server registration, legacy unknown, pending change/removal and stale receipt',()=>{
 const p=page({now:iso(now)});
 p.run('save("pushDeviceKey","test-local-device-key");setNvPushWatch("SR-88","chains+closure")');
 assert.equal(p.run('load("pushWatchSyncPending",false)'),true);
 p.run('save("pushWatchSyncPending",false);devicePushReceipt({enabled:true,watchCount:2})');
 assert.match(p.run('nvRoadPushStatus("SR-88")'),/Registration unconfirmed/);
 const roadWatches=[{kind:'road',road:id,mode:'chains'},{kind:'road',road:id,mode:'closure'},{kind:'road',road:'nv:SR-431',mode:'any'}];
 p.run('devicePushReceipt('+JSON.stringify({enabled:true,watchCount:3,roadWatches})+')');
 assert.match(p.run('nvRoadPushStatus("SR-88")'),/Registered · delivery unverified/);
 assert.match(p.run('nvRoadPushStatus("SR-431")'),/Earlier registration · removal unconfirmed/);
 assert.match(p.elements.get('channelRows').innerHTML,/NV-88.*Registered · delivery unverified/);
 p.run('nvPushRules.set("SR-88","closure");save("pushWatchSyncPending",true);renderChannelMatrix()');
 assert.match(p.run('nvRoadPushStatus("SR-88")'),/Earlier registration · change unconfirmed/);
 p.run('nvPushRules.delete("SR-88");renderChannelMatrix()');assert.match(p.run('nvRoadPushStatus("SR-88")'),/removal unconfirmed/);
 p.run('save("pushWatchSyncPending",false);nvPushRules.set("SR-88","chains+closure")');p.clock.now+=11*minute;assert.match(p.run('nvRoadPushStatus("SR-88")'),/Last receipt · unverified/);
 p.run('save("pushRevocationPending",true)');assert.match(p.run('nvRoadPushStatus("SR-88")'),/Server removal unconfirmed/);
});
