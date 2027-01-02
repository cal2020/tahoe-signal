import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';

const now='2026-12-26T19:32:00.000Z';
const html=(app,id)=>app.elements.get(id).innerHTML;
const at=seconds=>new Date(Date.parse(now)+seconds*1000).toISOString();
const nv=(seconds=0,status='Chains Required',stale=false)=>({retrievedAt:at(seconds),groups:[{route:'SR-431',segments:[{id:'431-1',segment:'Incline Lake to Mt. Rose',observedAt:at(seconds),status,stale,secondary:[]},{id:'431-2',segment:'Wedge Pkwy',status:'No Report',secondary:[]}]}]});
const routeRow=(app,label)=>html(app,'channelRows').split('<tr>').find(s=>s.startsWith('<th scope="row">'+label+'</th>'));
test('road board includes all twelve core CA and NV entries plus the separately scoped NV-88 approach, unknown coverage, and last-good safeguards',async()=>{
 const app=page({now,nevada:nv()});await app.settle();app.run("navigate('roads')");await app.settle();
 const grid=html(app,'roadScopeGrid');
 assert.equal((grid.match(/scope-chip/g)||[]).length,13);assert.equal((grid.match(/data-road=/g)||[]).length,6);assert.equal((grid.match(/data-nv-detail=/g)||[]).length,7);assert.match(grid,/I-580/);assert.match(grid,/NV-88.*Kirkwood approach.*additional/);
 assert.match(grid,/NV-431<\/b><span class="nv-summary-primary">Chain notice · 1 unknown/);
 assert.match(html(app,'nevadaRoads'),/Not reported — current condition unknown/);
 app.run("supplementalState.nevada.failed=true;renderRoads()");
 assert.match(html(app,'roadScopeGrid'),/NV-431<\/b><span class="nv-summary-primary">Current segment status unknown/);
 assert.match(html(app,'nevadaRoads'),/Refresh failed/);
 app.run("state.roadFilter='saved';setNvWatch('SR-431',true)");
 assert.match(html(app,'roadScopeGrid'),/NV-431/);assert.doesNotMatch(html(app,'roadScopeGrid'),/I-80/);
 app.run("setNvWatch('SR-431',false)");assert.match(html(app,'roadScopeGrid'),/No corridors/);
});
test('Nevada screen watches retain their own scope, ignore unknown and stale records and never enter push or email settings',async()=>{
 const app=page({now,nevada:nv()});await app.settle();
 app.run("setNvWatch('SR-431',true);setNvWatch('SR-395',true)");await app.settle();
 const sample=(seconds,status,stale=false)=>{app.clock.now=Date.parse(at(seconds));return app.run('sampleNevada('+JSON.stringify(nv(seconds,status,stale))+')')};
 sample(1,'No Report');sample(2,'Road Closed',true);sample(3,'Chains Required');
 assert.equal(app.run('watchInbox.length'),0);
 sample(4,'Road Closed');sample(4,'Road Closed');
 assert.equal(app.run('watchInbox.length'),1);
 assert.match(html(app,'watchInbox'),/NV-431.*Chains Required → Road Closed/);
 assert.match(html(app,'watchInbox'),/href="#roads"/);
 assert.deepEqual(plain(app.run('pushWatchConfig()')),[]);
 assert.deepEqual(plain(app.run('emailPreferences.roads')),[]);
 assert.deepEqual(JSON.parse(app.storage.get('ts-nvWatches')),['SR-431']);
 assert.match(routeRow(app,'NV-431'),/Changes.*Off.*Unknown/);
 app.run("setNvWatch('SR-431',false)");sample(5,'Chains Required');
 assert.equal(app.run('watchInbox.length'),1);
});
test('channel matrix shows saved choices separately from edits, independent lift watches, and unavailable channels',async()=>{
 const app=page({now});await app.settle();
 app.run(`state.backgroundUnavailable=false;state.storageUnavailable=false;personalLoadStatus='ready';personalSubscription={signedIn:true,existing:true,subscribed:true,deliveryReady:true,preferences:{...emailDefaults(),roads:['80'],resorts:{palisades:{lifts:['559'],parking:true}}}};emailPreferences.roads=['50'];personalChoiceEdits=true;extraWatches=[{area:'rose',kind:'lifts',point:'1',name:'Magic'}];renderChannelMatrix()`);
 assert.match(routeRow(app,'I-80 · CA'),/Updates/);assert.doesNotMatch(routeRow(app,'US-50 · CA'),/Updates/);
 assert.match(routeRow(app,'Mt. Rose'),/Magic.*Unavailable/);
 assert.match(routeRow(app,'Palisades Olympic Valley'),/Parking.*shared/);
 assert.match(routeRow(app,'Alpine Meadows'),/Parking.*shared/);
 assert.match(app.elements.get('channelSummary').textContent,/Unsaved selections excluded/);
 app.run('personalSubscription.subscribed=false;renderChannelMatrix()');assert.match(routeRow(app,'I-80 · CA'),/Paused/);
 app.run('pushEnabled=true;save("pushWatchSyncPending",true);devicePushControls()');assert.match(routeRow(app,'Mt. Rose'),/Sync pending/);
});
test('shared Palisades report shows only confirmed zone changes in each mountain filter',async()=>{
 const app=page({now});await app.settle();
 const lifts=[{id:'1',name:'Alpine chair',mountain:'Summit Peak',status:'Open'},{id:'2',name:'Olympic chair',mountain:'High Camp',status:'Open'},{id:'3',name:'Unassigned',mountain:'New zone',status:'Open'}];
 const e={id:'combined',kind:'lift-change',road:'resort:palisades',time:now,old_report:JSON.stringify({lifts:lifts.map(l=>({...l,status:'Hold'}))}),report:JSON.stringify({lifts})};
 app.run('state.archive={events:['+JSON.stringify(e)+']};state.historyAvailable=true;state.roadArchiveAvailable=true;state.serverEvents=state.archive.events.map(normaliseEvent)');
 const show=filter=>{app.run("state.historyFilter='resort:"+filter+"';renderHistory()");return html(app,'historyEvents')};
 assert.match(show('alpine'),/Alpine chair/);assert.doesNotMatch(show('alpine'),/Olympic chair|Unassigned/);
 assert.match(show('olympic'),/Olympic chair/);assert.doesNotMatch(show('olympic'),/Alpine chair|Unassigned/);
 assert.match(show('palisades'),/Alpine chair.*Olympic chair.*Unassigned/);
 app.run('state.archive.events[0].old_report=state.archive.events[0].report');
 assert.doesNotMatch(show('alpine'),/Alpine chair/);
});
test('local Rose history records actual recent changes with separate scope and retains unknown states during archive failure',async()=>{
 const app=page({now});await app.settle();
 const observe=(status,t)=>app.run('sampleRose('+JSON.stringify([{id:'rose',observedAt:at(t),issuedAt:at(t),lifts:[{name:'Zephyr',status}]}])+')');
 observe('Open',-25);observe('Unknown',-23);observe('Hold',-20);
 app.run("state.archiveSelection={since:new Date(Date.now()-86400000).toISOString(),until:new Date().toISOString()};state.historyFilter='resort:rose';state.historyAvailable=false;renderHistory()");
 assert.match(html(app,'historyEvents'),/archive is unavailable.*Zephyr: Open → Hold.*Observed on this device/);
 app.run("state.historyFilter='resort:heavenly';state.historyAvailable=undefined;state.roadArchiveAvailable=undefined;state.archiveLoading=true;renderHistory()");
 assert.match(html(app,'historyEvents'),/Loading selected history/);assert.doesNotMatch(html(app,'historyEvents'),/No matching changes|No changes recorded/);
});
test('six fresh source rows are independently discoverable without a combined substitute',async()=>{
 const app=page({now});await app.settle();app.run('renderSourceFreshness()');
 const panel=html(app,'sourceFreshness');
 for(const area of ['Kirkwood','Heavenly','Northstar','Alpine Meadows','Palisades Olympic Valley','Mt. Rose'])assert.ok(panel.includes(area+' · lift report'));
});
test('history filters isolate Nevada I-580, California SR-28 and valley CHP from other corridors',async()=>{
 const app=page({now});await app.settle();
 const create=(road,source,report)=>({id:'event-'+road,kind:'change',road,time:now,old_status:'clear',new_status:'closure',old_report:'Prior report',report,source});
 const events=[
  create('nv:I-580','https://www.nvroads.com/','I-580 independent closure'),
  create('nv:I-80','https://www.nvroads.com/','Nevada I-80 independent closure'),
  create('28','https://roads.dot.ca.gov/?roadnumber=28','SR-28 independent closure'),
  create('return:80','https://m.chp.ca.gov/','Valley I-80 independent closure'),
  create('return:50','https://m.chp.ca.gov/','Valley US-50 independent closure'),
 ];
 app.run('state.archive={events:'+JSON.stringify(events)+'};state.historyAvailable=true;state.roadArchiveAvailable=true;state.archiveLoading=false;state.serverEvents=state.archive.events.map(normaliseEvent)');
 for(const e of events){
  app.run('state.historyFilter='+JSON.stringify(e.road)+';renderHistory()');
  const body=html(app,'historyEvents');
  assert.ok(body.includes(e.report),body);
  for(const other of events.filter(o=>o.road!==e.road))assert.ok(!body.includes(other.report),body);
 }
 app.run("state.historyFilter='nv:I-580';renderHistory()");
 assert.match(app.elements.get('coverageHint').textContent,/Nevada 511 background road-change archive/);
 app.run("state.historyFilter='return:80';renderHistory()");
 assert.match(app.elements.get('coverageHint').textContent,/Valley corridor CHP incident changes/);
});
