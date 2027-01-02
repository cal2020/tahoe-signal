import test from 'node:test';
import assert from 'node:assert/strict';
import {page,checkpoints} from './page-harness.mjs';
import {fetchChainPoints} from '../worker/observations.js';

const now='2026-12-28T09:36:00Z';
const clear='No traffic restrictions are reported for this area.';
const words=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const state=async data=>{
 const roads=['80','50','88','89','267','28'].map(id=>({id,status:'clear',report:clear,fetchedAt:now}));
 const app=page({now,roads});await app.settle();
 app.run('supplementalState.chains={data:'+JSON.stringify(data)+'};renderRoads();drawDecisionViews()');
 return app;
};
test('an unavailable district cannot hide an active closure reported by another district',async()=>{
 const data=checkpoints(now,[{route:'SR-89',status:'RC',direction:'North',name:'Emerald Bay'}]);
 data.districts[1].unavailable=true;
 const app=await state(data);
 for(const row of [app.elements.get('statusBanner').innerHTML,app.elements.get('routeList').innerHTML,app.run("tripRoadMarkup('89')")])
  assert.match(words(row),/Closed at North · Emerald Bay · reports differ/);
 app.run("supplementalState.chains.failed=true");
 assert.doesNotMatch(app.run("tripRoadMarkup('89')"),/No restrictions/);
 app.run("Object.assign(state.roads.find(r=>r.id==='89'),{status:'chains',report:'Chains required'})");
 assert.match(words(app.run("tripRoadMarkup('89')")),/Chain controls · prior closure or hold unverified/);
});
test('Caltrans CA-28 supplement is distinct from Nevada in the Mt. Rose plan, routes, and road board',async()=>{
 const entry={inService:'true',index:7,location:{route:'SR-28',locationName:'Kings Beach',latitude:39.24,longitude:-120.02,direction:'East'},
  statusData:{status:'R-2'},recordTimestamp:{recordDate:'2026-12-28',recordTime:'01:33:02'}};
 const data=await fetchChainPoints(async url=>({data:[{cc:url.includes('/d3/')?entry:{...entry,inService:'false'}}]}));
 data.retrievedAt=now;
 assert.equal(data.points.length,1);
 const app=await state(data);
 assert.match(words(app.elements.get('statusBanner').innerHTML),/R-2 at 1 checkpoint · reports differ: SR-28/);
 for(const row of ['routeCards','roadScopeGrid','resortCards'])
  assert.match(words(app.elements.get(row).innerHTML),/SR-28(?: · CA)?.*\bR-2\b/);
 assert.match(words(app.run("tripRoadMarkup('28')")),/R-2 · East · Kings Beach/);
 assert.doesNotMatch(words(app.run("tripRoadMarkup('SR-28')")),/\bR-2\b/);
 app.clock.now+=31*60000;
 assert.match(words(app.run("tripRoadMarkup('28')")),/Status unknown/);
 assert.doesNotMatch(app.run("tripRoadMarkup('28')"),/\bR-2\b|No restrictions/);
});

test('a second live SR-89 closure supersedes the archived single-direction label across all views and local watches',async()=>{
 const north={route:'SR-89',status:'RC',direction:'North',name:'Emerald Bay'};
 const south={route:'SR-89',status:'RC',direction:'South',name:'Bliss State Park'};
 const app=await state(checkpoints(now,[north]));
 const report='Caltrans QuickMap · Closed at North · Emerald Bay · reports differ\nRC · North · Emerald Bay\nChains from Bliss State Park';
 app.run("Object.assign(state.roads.find(r=>r.id==='89'),{status:'closure',report:"+JSON.stringify(report)+"});rememberRoads();state.rules=[{road:'89',kind:'closure'}];window.sent=[];watchEmit=text=>window.sent.push(text)");
 app.feeds.chains=checkpoints(now,[north,south]);
 await app.run("loadSupplemental('chains',true)");await app.settle();
 for(const text of [app.elements.get('statusBanner').innerHTML,app.elements.get('routeList').innerHTML,app.run("tripRoadMarkup('89')"),app.run("sixAreaTable('today')"),app.run("state.history.find(r=>r.id==='89').text"),app.run('window.sent[0]')]){
  for(const phrase of ['North · Emerald Bay','South · Bliss State Park','reports differ'])assert.ok(words(text).includes(phrase),words(text).slice(0,230));
 }
 app.run('rememberRoads()');
 assert.equal(app.run('window.sent.length'),1);
});
test('aged Nevada restrictions stay qualified and cannot make a stale dry segment clear',async()=>{
 const app=await state(checkpoints(now));
 const segments=[{segment:'A',status:'Dry',observedAt:'2026-12-26T01:10:00Z'},{segment:'B',status:'Road Closed',observedAt:'2026-12-27T20:00:00Z'}];
 app.feeds.nevada={retrievedAt:now,groups:[{route:'SR-431',segments}]};
 await app.run("loadSupplemental('nevada',true)");
 const trip=words(app.run("tripRoadMarkup('SR-431')"));
 assert.match(trip,/Status unknown/);assert.match(trip,/Unknown · Earlier notice · Road Closed/);assert.doesNotMatch(trip,/Dry/);
 assert.match(words(app.elements.get('statusBanner').innerHTML),/Earlier closure · current unknown: NV-431/);
});

test('a missing district cannot turn a checkpoint closure into a browser chain or reopening alert',async()=>{
 const north={route:'SR-89',status:'RC',direction:'North',name:'Emerald Bay'};
 const app=await state(checkpoints(now,[north]));
 app.run("Object.assign(state.roads.find(r=>r.id==='89'),{status:'chains',report:'Chains required'});rememberRoads();state.rules=[{road:'89',kind:'closure'}];window.sent=[];watchEmit=text=>window.sent.push(text)");
 const update=async data=>{app.feeds.chains=data;await app.run("loadSupplemental('chains',true)");await app.settle()};
 const partial=checkpoints(now,[]);partial.districts[0].unavailable=true;
 await update(partial);
 assert.equal(app.run('window.sent.length'),0);
 assert.equal(app.run("savedList('snapshot').find(r=>r.id==='89').status"),'closure');
 await update(checkpoints(now,[north]));
 assert.equal(app.run('window.sent.length'),0);
 await update(checkpoints(now,[{...north,status:'R-0'}]));
 assert.equal(app.run('window.sent.length'),1);
});
test('omitting one closed direction then lifting the other cannot establish a clear road on device',async()=>{
 const north={route:'SR-89',status:'RC',direction:'North',name:'Emerald Bay'};
 const south={route:'SR-89',status:'RC',direction:'South',name:'Bliss State Park'};
 const app=await state(checkpoints(now,[north,south]));
 app.run("rememberRoads();state.rules=[{road:'89',kind:'closure'}];window.sent=[];watchEmit=text=>window.sent.push(text)");
 for(const points of [[south],[{...south,status:'R-0'}]]){
  app.feeds.chains=checkpoints(now,points);
  await app.run("loadSupplemental('chains',true)");await app.settle();
  assert.equal(app.run('window.sent.length'),0);
  assert.doesNotMatch(words(app.run("tripRoadMarkup('89')")),/No restrictions|No traffic restrictions/);
 }
 app.feeds.chains=checkpoints(now,[north,south].map(p=>({...p,status:'R-0'})));
 await app.run("loadSupplemental('chains',true)");await app.settle();
 assert.equal(app.run('window.sent.length'),1);
 assert.match(words(app.run("tripRoadMarkup('89')")),/No restrictions/);
});

test('display a dated dispatch detail separately from incident time and never convert lost CHP coverage to an all clear',async()=>{
 const app=await state(checkpoints(now));
 const listing={id:'261228TK0001',road:'80',type:'Traffic hazard',direction:'WB',location:'Kingvale',scope:'mountain',reportedAt:'2026-12-28T09:05:00Z',
  detail:{summary:'Semi reported in lane 2',reportedAt:'2026-12-28T09:15:00Z',sourceUrl:'https://example.org'}};
 const feed={retrievedAt:now,incidents:[listing],coverage:[{name:'Truckee',status:'ok'}]};
 const render=()=>app.run('renderChp('+JSON.stringify(feed)+')');
 render();
 for(const id of ['mountainIncidents','returnIncidents']){
  const html=app.elements.get(id).innerHTML;
  assert.match(words(html),/Kingvale.*1:05.*Semi reported in lane 2.*Dispatch.*1:15/);
  assert.match(html,/https:\/\/media\.chp\.ca\.gov\/sa_xml\/sa\.xml/);
  assert.doesNotMatch(html,/example\.org/);
 }
 listing.detail.reportedAt='2026-12-28T08:00:00Z';render();
 assert.doesNotMatch(app.elements.get('returnIncidents').innerHTML,/Semi reported/);
 feed.incidents=[];feed.coverage[0].status='unknown';render();
 assert.match(app.elements.get('returnIncidents').innerHTML,/unavailable or stale/);
 assert.doesNotMatch(app.elements.get('returnIncidents').innerHTML,/No matching incidents/);
});

test('the on-screen watch and monitor use identical CHP coverage comparisons',async()=>{
 const {readFileSync}=await import('node:fs');
 const src=readFileSync('worker/road-snapshot.js','utf8'),html=readFileSync('app.html','utf8');
 const block=src.slice(src.indexOf('export const priorIncident='),src.indexOf('const chpNotices=')).replaceAll('export ','');
 assert.ok(block.includes('function coverageOnly('));
 assert.ok(html.includes(block));
});
test('Dec 28 mobile watch ignores center outage and recovery but records new incidents and closures',async()=>{
 const app=await state(checkpoints(now));
 const gap='CHP coverage incomplete. Check QuickMap.',incident='CHP 261228TK0072 · WB · Kingvale',notice='Lane impact and clearance unconfirmed.';
 const baseline='All westbound trucks are required to stop at the brake check area west of Nyack';
 const live=[incident,notice,baseline].join('\n');
 const read=(status,report)=>app.run("Object.assign(state.roads.find(r=>r.id==='80'),"+JSON.stringify({status,report})+");rememberRoads()");
 read('advisory',live);
 app.run("state.history=[];state.rules=[{road:'80',kind:'any'}];window.sent=[];watchEmit=text=>window.sent.push(text)");
 const lost=[baseline,gap,'Prior incident unverified · '+incident].join('\n');
 read('advisory',lost);read('advisory',lost);read('advisory',live);
 assert.equal(app.run("state.history.filter(r=>r.id==='80').length"),0);
 assert.equal(app.run('window.sent.length'),0);
 read('advisory','CHP 261228SA0388 · EB · Applegate\n'+live);
 assert.equal(app.run('window.sent.length'),1);
 read('closure','Is closed at Kingvale\n'+gap);
 assert.equal(app.run('window.sent.length'),2);
});

test('Dec 28 US-50 one-way reopening stays ahead of separate CHP incidents across views and alerts',async()=>{
 const {oneWayControl,roadSubject}=await import('../worker/road-scope.js');
 const app=await state(checkpoints(now));
 assert.equal(app.run('oneWayControl.toString()'),oneWayControl.toString());
 const bulletin='Is reopened to 1-way controlled traffic at 1.6 mi east of Kyburz (El Dorado Co) at 0115 hrs on 12/28/26 - Due to spinouts';
 const report='CHP 261228SA0126 · construction · https://m.chp.ca.gov/\nCHP 261228TK0049 · slide · https://m.chp.ca.gov/\nLane impact and clearance unconfirmed.\n'+bulletin;
 const row={id:'50',status:'advisory',fetchedAt:now,report};
 app.run("Object.assign(state.roads.find(r=>r.id==='50'),"+JSON.stringify(row)+");renderRoads();drawDecisionViews()");
 const expected='One-way traffic control at 1.6 mi east of Kyburz · CHP incident';
 assert.equal(roadSubject({old_status:'closure',new_status:'advisory',report},'US-50'),expected);
 for(const h of [app.elements.get('statusBanner').innerHTML,app.elements.get('routeList').innerHTML,app.run("tripRoadMarkup('50')"),app.run("sixAreaTable('today')")])
  assert.ok(words(h).includes(expected),words(h).slice(0,230));
 assert.equal(app.run('routeNoticeSummary('+JSON.stringify(row)+').lines[0]'),bulletin);
 assert.equal(oneWayControl(report,'closure'),'');
 for(const text of ['One-way traffic control is no longer in effect','One-way traffic control will be required','CHP 123 · one-way traffic control'])
  assert.equal(oneWayControl(text,'advisory'),'');
});

test('cached Hobart Mills rows cannot create an active Truckee alert or a scope-correction watch alert',async()=>{
 const pair=[
  {route:'SR-89',status:'R-2',direction:'North',name:'Hobart Mills'},
  {route:'SR-89',status:'R-2',direction:'North',name:'Prosser Dam Road - Truckee'}
 ];
 const app=await state(checkpoints(now,pair));
 const before='R-2 at 2 checkpoints · reports differ\nR-2 · North · Hobart Mills\nR-2 · North · Prosser Dam Road - Truckee';
 app.run("save('snapshot',[{id:'89',status:'chains',report:"+JSON.stringify(before)+",fetchedAt:"+JSON.stringify(now)+"}]);state.rules=[{road:'89',kind:'any'}];window.sent=[];watchEmit=text=>window.sent.push(text);rememberRoads()");
 assert.doesNotMatch(app.run("tripRoadMarkup('89')"),/Hobart Mills/);
 assert.match(app.run("tripRoadMarkup('89')"),/Prosser Dam Road/);
 assert.equal(app.run("window.sent.length"),0);
});

test('partial Caltrans inventory preserves valid closure evidence but cannot establish unrestricted passage',async()=>{
 const data=checkpoints(now,[{id:'good',route:'SR-89',status:'RC',direction:'North',name:'Emerald Bay'}]);
 data.districts[0].partial=true;data.districts[0].rejected=2;
 const app=await state(data);
 assert.match(words(app.elements.get('roadScopeGrid').innerHTML),/Closed at North · Emerald Bay/);
 assert.equal(app.run('checkpointsVerified("89",supplementalState.chains,"SR-89")'),false);
 assert.match(app.elements.get('chainPoints').innerHTML,/partial inventory \(2 unverified records\)/);
 app.run('renderSourceFreshness()');assert.match(app.elements.get('sourceFreshness').innerHTML,/Unknown for District 3/);
 const clean=checkpoints(now,[{id:'good',route:'US-50',status:'R-0',direction:'East',name:'Meyers'}]);clean.districts[0].partial=true;clean.districts[0].rejected=1;
 const b=await state(clean);
 assert.match(words(b.elements.get('roadScopeGrid').innerHTML),/Checkpoints not verified/);
 assert.equal(b.run('checkpointsVerified("50",supplementalState.chains,"US-50")'),false);
});
