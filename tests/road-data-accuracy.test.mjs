import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {roadSnapshot,CA_IDS,CORRIDOR_NAMES} from '../worker/road-snapshot.js';
import {fetchChainPoints} from '../worker/observations.js';
import {runMonitor,roadSnapshots,monitorAPI} from '../worker/monitor.js';
import {pushSnapshot,pushChange} from '../worker/push.js';
import {subscriberPayload} from '../worker/delivery.js';
import {validatePreferences,subscriptionDefaults,eventDecision} from '../worker/subscriptions.js';
import {database} from './database.mjs';
import {page,checkpoints,pageSource} from './page-harness.mjs';
import site from '../dist/server/index.js';

const now='2026-12-28T19:20:00Z';
function clock(t){t.mock.method(Date,'now',()=>Date.parse(now))}
const bulletin=(id,status='clear',report='No traffic restrictions are reported for this area.')=>({id,report,status,source:'https://roads.dot.ca.gov/roadscell.php?roadnumber='+id,fetchedAt:now});
const chp=(incidents=[])=>({retrievedAt:now,incidents,coverage:['TKCC','SACC','GGCC','STCC'].map(center=>({center,status:'ok'}))});
const nv=status=>({retrievedAt:now,groups:['I-80','US-50','SR-431','SR-207','SR-28'].map(route=>({route,source:'https://www.nvroads.com/roadconditions',segments:[{id:'x',segment:route+' section',lastUpdated:now,status}]}))});
const allClear=()=>CA_IDS.map(id=>({route:CORRIDOR_NAMES[id],name:'Checkpoint '+id,status:'R-0'}));
const bay=[
 {route:'SR-89',id:'234',status:'RC',name:'Emerald Bay',direction:'North'},
 {route:'SR-89',id:'233',status:'RC',name:'Bliss State Park',direction:'South'},
 {route:'SR-89',id:'232',status:'R-2',name:'Bliss State Park',direction:'North'}
];
const row=(result,id)=>result.roads.find(r=>r.id===id);
const advance=DB=>DB.sql.exec("UPDATE monitor_runs SET started='2026-01-01T00:00:00Z'");
test('the browser and background worker carry the identical California and Nevada decision functions',()=>{
 const src=readFileSync('worker/road-policy.js','utf8');
 for(const [a,b] of [['function mapFreshTimestamp','const roadRecordTimes='],['const roadRecordTimes=','// "No" only cancels'],['// "No" only cancels','export {reconcileCheckpointStatus']]){
  const part=src.slice(src.indexOf(a),src.indexOf(b)).trim();
  assert.ok(part.length>400&&pageSource.includes(part),a);
 }
});
test('Dec 28 SR-89 reaches the archive, public API, UI, closure watch and email selection with direction intact',async t=>{
 clock(t);
 const DB=database(),road='89',w={kind:'road',road,mode:'closure'};
 const roads=CA_IDS.map(id=>id===road?bulletin(id,'chains','Chains are required from Bliss State Park to Truckee'):bulletin(id));
 const get=points=>roadSnapshot(roads,checkpoints('2026-12-28T19:16:02Z',points),chp(),nv('Dry'));
 const baseline=get([...allClear(),bay[2]]),closed=get([...allClear(),...bay]);
 assert.equal(closed.roads.length,13);
 await runMonitor({DB},async()=>baseline);
 const snap=async()=>pushSnapshot(w,await roadSnapshots({DB}),Date.now());
 const old=await snap();assert.equal(old.status,'chains');
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 advance(DB);
 const result=await runMonitor({DB},async()=>closed);
 assert.equal(result.state,'ok');assert.equal(result.changes,1);
 const event=DB.sql.prepare("SELECT * FROM road_events WHERE kind='change'").get();
 assert.equal(event.new_status,'closure');assert.equal(event.old_status,'chains');
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,1);
 const receipt=JSON.parse(DB.sql.prepare('SELECT detail FROM monitor_runs ORDER BY rowid DESC LIMIT 1').get().detail);
 assert.equal(receipt.coverage.byRoad['89'].pointTimes['234'],'2026-12-28T19:16:02.000Z');
 const email=subscriberPayload({},event,{preferences:{...subscriptionDefaults(),verbosity:'brief'}});
 const push=pushChange(w,old,await snap());
 const archived=await roadSnapshots({DB});
 t.mock.method(globalThis,'fetch',async()=>Response.json(archived));
 const payload=await (await site.fetch(new Request('https://site.test/api/roads'),{BACKGROUND_MONITOR_URL:'https://archive.test',MONITOR_SERVICE_TOKEN:'fixture'})).json();
 const a=page({now,roads:payload.roads,chains:checkpoints(now,bay)});await a.settle();
 for(const s of [event.report,push.body,email.subject,row(payload,road).report,a.elements.get('statusBanner').innerHTML,a.run("tripRoadMarkup('89')"),a.run("sixAreaTable('today')")]){
  assert.match(s,/North · Emerald Bay/);assert.match(s,/South · Bliss State Park/);assert.match(s,/reports differ/);
 }
 advance(DB);
 const again=get([...allClear(),...bay.toReversed()]);
 assert.equal((await runMonitor({DB},async()=>again)).changes,0,'feed order has no alert meaning');
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,1);
});
test('Dec 28 SR-89 missing checkpoints never release a closure over a surviving chains bulletin',async t=>{
 clock(t);
 const DB=database(),w={kind:'road',road:'89',mode:'closure'};
 const snap=async()=>pushSnapshot(w,await roadSnapshots({DB}),Date.now());
 const state=()=>DB.sql.prepare("SELECT * FROM road_state WHERE road='89'").get();
 let sourceClock=Date.parse(now)-60000;
 const check=async(points,{failed=false,at=now,stale=false}={})=>{
  advance(DB);
  const feed=checkpoints(new Date(sourceClock+=1000).toISOString(),points);feed.retrievedAt=now;
  if(failed)feed.districts[0].unavailable=true;
  const report={...bulletin('89','chains','Chains are required from Bliss State Park to Truckee'),fetchedAt:at,stale};
  return runMonitor({DB},async()=>roadSnapshot([report],feed,chp()));
 };
 const earlier='2026-12-28T19:16:02Z';
 await check(bay,{at:earlier});
 const baseline=state(),closed=await snap();
 assert.equal(closed.status,'closure');
 const released=bay.map(p=>({...p,status:'R-2'}));
 for(const [points,options] of [[[],{failed:true}],[[],{failed:true}],[released,{failed:true}],[[bay[2]],{}],[released,{stale:true}]]){
  const result=await check(points,options);
  assert.equal(result.changes,0);assert.ok(result.unavailableRoads.includes('89'));
  assert.deepEqual({...state()},{...baseline,status:'unavailable'});
  assert.equal(await snap(),null);
 }
 assert.equal((await check(bay)).changes,0);
 assert.equal(pushChange(w,closed,await snap()),null);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,1);
 await check([],{failed:true});
 assert.equal((await check(released)).changes,1);
 const change=DB.sql.prepare("SELECT * FROM road_events WHERE kind='change'").get();
 assert.equal(change.old_status,'closure');assert.equal(change.new_status,'chains');
 assert.equal(change.previous_time,now);
 assert.ok(pushChange(w,closed,await snap()));
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,1);
});
test('one omitted SR-89 direction cannot disappear behind another closure, even across repeated polls',async t=>{
 clock(t);
 const DB=database(),[north,south]=bay;
 let sourceClock=Date.parse(now)-60000;
 const check=points=>{
  advance(DB);
  return runMonitor({DB},async()=>roadSnapshot([bulletin('89')],checkpoints(new Date(sourceClock+=1000).toISOString(),points),chp()));
 };
 const state=()=>DB.sql.prepare("SELECT status,report FROM road_state WHERE road='89'").get();
 const open=p=>({...p,status:'R-0'});
 await check([north,south]);
 for(let i=0;i<2;i++){
  const gap=await check([south]);
  assert.equal(gap.changes,0);assert.ok(gap.incomplete.includes('89'));
  assert.equal(state().status,'closure');
  assert.match(state().report,/Closed at South · Bliss State Park/);
  assert.match(state().report,/Prior restriction unverified · RC · North · Emerald Bay/);
 }
 const partial=await check([open(south)]);
 assert.ok(partial.unavailableRoads.includes('89'));assert.equal(partial.changes,0);
 assert.equal(state().status,'unavailable');
 assert.equal((await check([north,south])).changes,0,'coverage recovery is silent');
 assert.equal((await check([open(north),south])).changes,1,'explicit directional release');
 assert.doesNotMatch(state().report,/Emerald Bay/);
 assert.equal((await check([open(north),open(south)])).changes,1);
 assert.equal(state().status,'clear');
});
test('a new SR-89 closure remains observable when another restricted checkpoint disappears',async t=>{
 clock(t);
 for(const status of ['RC','HT','R-2']){
  const DB=database(),[north,south]=bay;
  let sourceClock=Date.parse(now)-60000;
  const check=points=>{
   advance(DB);
   return runMonitor({DB},async()=>roadSnapshot([bulletin('89')],checkpoints(new Date(sourceClock+=1000).toISOString(),points),chp()));
  };
  await check([{...north,status}]);
  assert.equal((await check([south])).changes,1);
  const event=DB.sql.prepare("SELECT * FROM road_events WHERE kind='change'").get();
  assert.equal(event.new_status,'closure');
  assert.match(event.report,/Closed at South · Bliss State Park/);
  assert.ok(event.report.includes('Prior restriction unverified · '+status+' · North · Emerald Bay'));
  assert.equal((await check([{...south,status:'R-0'}])).changes,0);
  assert.equal((await check([north,south].map(p=>({...p,status:'R-0'})))).changes,1);
 }
});
test('Nevada omissions and No Report cannot erase a second closure before the first one clears',async t=>{
 clock(t);
 const DB=database();
 const check=(a,b)=>{
  advance(DB);
  const data=nv('Dry'),rows=data.groups.find(g=>g.route==='SR-28').segments;rows[0].status=a;
  if(b)rows.push({id:'y',segment:'Incline',status:b,lastUpdated:now});
  return runMonitor({DB},async()=>roadSnapshot([],checkpoints(now),chp(),data));
 };
 await check('Road Closed','Road Closed');
 for(const b of ['No Report',null]){
  const gap=await check('Road Closed',b);
  assert.equal(gap.changes,0);assert.ok(gap.incomplete.includes('nv:SR-28'));
 }
 const partial=await check('Dry',null);
 assert.equal(partial.changes,0);assert.ok(partial.unavailableRoads.includes('nv:SR-28'));
 assert.equal((await check('Dry','Dry')).changes,1);
});
test('an incomplete poll may escalate a hold to a fresh closure but cannot clear it',async t=>{
 clock(t);
 const DB=database();
 async function check(status){
  advance(DB);
  const feed=checkpoints(now,[{...bay[0],status}]);feed.districts[1].unavailable=true;
  return runMonitor({DB},async()=>roadSnapshot([bulletin('89')],feed,chp()));
 }
 await check('HT');
 assert.equal((await check('R-2')).changes,0);
 assert.equal((await check('RC')).changes,1);
 const change=DB.sql.prepare("SELECT * FROM road_events WHERE kind='change'").get();
 assert.equal(change.old_status,'hold');assert.equal(change.new_status,'closure');
 assert.equal((await check('R-0')).changes,0);
});
test('a Nevada segment reported dry cannot release a closure on an unknown segment',async t=>{
 clock(t);
 const DB=database();
 const check=async status=>{
  advance(DB);
  const feed=nv('Dry');
  if(status)feed.groups.find(g=>g.route==='SR-28').segments.push({id:'y',segment:'Incline',lastUpdated:now,status});
  return runMonitor({DB},async()=>roadSnapshot([],checkpoints(now),chp(),feed));
 };
 await check('Road Closed');
 const gap=await check('No Report');
 assert.ok(gap.unavailableRoads.includes('nv:SR-28'));assert.equal(gap.changes,0);
 const absent=await check(null);
 assert.ok(absent.unavailableRoads.includes('nv:SR-28'));assert.equal(absent.changes,0);
 assert.equal((await check('Road Closed')).changes,0);
 assert.equal((await check('Dry')).changes,1);
});
test('verified active checkpoints win even with a partial district. All-stale points give no all-clear',t=>{
 clock(t);
 const points=checkpoints(now,Array.from({length:5},(_,i)=>({route:'SR-267',status:'R-2',name:'Northstar '+i})));
 points.districts[0].unavailable=true;
 const current=roadSnapshot([bulletin('267')],points,chp());
 assert.equal(current.roads[0].status,'chains');assert.deepEqual(current.incomplete,['267']);
 assert.match(current.roads[0].report,/R-2 at 5 checkpoints · reports differ/);
 assert.doesNotMatch(current.roads[0].report,/No traffic restrictions/);
 points.retrievedAt='2026-12-28T17:00:00Z';
 assert.equal(roadSnapshot([bulletin('267')],points,chp()).roads[0].status,'report');
});
test('CA-28 includes four in-scope points. R-0 cannot erase a stricter highway report. NV-28 stays independent',async t=>{
 clock(t);
 const pts=await fetchChainPoints(async url=>({data:url.includes('/d3/')?[['Tahoe City',39.169,-120.143],['Dollar Hill E',39.208,-120.093],['Dollar Hill W',39.207,-120.094],['Nevada Stateline',39.227,-120.006]].map(([locationName,latitude,longitude],index)=>({cc:{index,inService:true,location:{route:'SR-28',locationName,latitude,longitude},recordTimestamp:{recordDate:'2026-12-28',recordTime:'11:16:02'},statusData:{status:'R-2'}}})):[{}]}));
 pts.retrievedAt=now;assert.equal(pts.points.length,4);
 const before=roadSnapshot([bulletin('28')],pts,chp(),nv('No Report'));
 assert.match(row(before,'28').report,/R-2 at 4 checkpoints/);
 assert.equal(row(before,'nv:SR-28').status,'unavailable');
 pts.points.forEach(p=>p.status='R-0');
 const after=roadSnapshot([bulletin('28','chains','Chains are required from Tahoe City to the Nevada state line')],pts,chp(),nv('Road Closed'));
 assert.match(row(after,'28').report,/Chains in bulletin · checkpoints R-0 · reports differ/);
 assert.equal(row(after,'28').status,'chains');assert.equal(row(after,'nv:SR-28').status,'closure');
 assert.equal(Object.keys(after.coverage.byRoad['28'].pointTimes).length,4);
});
test('Westbound Howe hazard remains opt-in on the return trip, with no resort or mainline closure inference',t=>{
 clock(t);
 const i={road:'50',scope:'return',direction:'WB',location:'US-50 / Howe Ave',type:'Traffic hazard',id:'fixture',reportedAt:'2026-12-28T17:26:00Z',sourceUrl:'https://m.chp.ca.gov/'};
 const snapshot=items=>roadSnapshot([bulletin('50')],checkpoints(now),chp(items),nv('Dry'));
 const after=snapshot([i]);
 assert.equal(row(after,'50').status,'clear');assert.doesNotMatch(row(after,'50').report,/Howe/);
 assert.equal(row(after,'return:50').status,'advisory');assert.match(row(after,'return:50').report,/9:26 AM PT · WB · US-50 \/ Howe/);
 assert.equal(row(snapshot([{...i,direction:'EB'}]),'return:50').status,'report');
 assert.match(row(snapshot([]),'return:50').report,/clearance unknown/);
 const pref=roads=>validatePreferences({...subscriptionDefaults(),roads});
 const event={road:'return:50',kind:'change'};
 assert.equal(eventDecision(pref(['50']),event).selected,false);
 assert.equal(eventDecision(pref(['return:50']),event).selected,true);
 assert.equal(eventDecision(pref(['nv:SR-28']),{...event,road:'nv:SR-28'}).selected,true);
 const onPass=row(snapshot([{...i,scope:'mountain',location:'Johnson Pass Rd',direction:'unknown'}]),'50');
 assert.equal(onPass.status,'advisory');assert.match(onPass.report,/direction unknown/);
});
test('Missing Nevada reports mark coverage partial. No reopening or repeated alert when the same closure returns',async t=>{
 clock(t);const DB=database();
 const check=status=>runMonitor({DB},async()=>roadSnapshot([],checkpoints(now),chp(),nv(status)));
 await check('Road Closed');advance(DB);
 const x=await check('No Report');assert.equal(x.state,'partial');assert.ok(x.unavailableRoads.includes('nv:SR-28'));
 const snapshot=await roadSnapshots({DB});
 assert.equal(snapshot.roads.find(s=>s.road==='nv:SR-28').status,'unavailable');
 advance(DB);assert.equal((await check('Road Closed')).changes,0);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE kind='change'").get().n,0);
});

test('a fresh archived traffic hold cannot be downgraded to chains by a second reconciliation',t=>{
 clock(t);
 const saved=bulletin('80','hold','Caltrans QuickMap · Traffic held at West · Truckee');
 const current=checkpoints(now,[{route:'I-80',name:'Donner Summit',direction:'West',status:'R-2'}]);
 assert.equal(row(roadSnapshot([saved],current,chp()),'80').status,'hold');
});

test('push does not announce a release or a new closure on coverage-only loss or recovery',()=>{
 const w={kind:'road',road:'89',mode:'closure'};
 const before={status:'closure',observed:now,report:'Caltrans QuickMap · Closed at North and South\nRC · North · Emerald Bay\nRC · South · Bliss State Park'};
 const after={...before,report:'Caltrans QuickMap · Closed at South\nPrior restriction unverified · RC · North · Emerald Bay\nRC · South · Bliss State Park'};
 assert.equal(pushChange(w,before,after),null);
 assert.equal(pushChange(w,after,before),null);
 assert.ok(pushChange(w,before,{...after,report:after.report+'\nRC · South · Tahoe City'}));
});

// Regression from Dec 28, 2:27 PM PT. One incomplete dispatch poll changed
// three unrestricted highways and stripped CHP incidents from I-80 and US-50.
const dispatch=(id,road,location,scope='mountain')=>({
 id,road,location,scope,center:id.slice(6,8)+'CC',type:'Traffic hazard',direction:'WB',reportedAt:now,sourceUrl:'https://m.chp.ca.gov/incident.aspx?id='+id
});
const kingvale=dispatch('261228TK0072','80','I80 W / Kingvale Ofr');
const applegate=dispatch('261228SA0388','80','I80 E / Applegate Exit');
const johnsonPass=dispatch('261228TK0049','50','US50 / Johnson Pass Rd');
const dispatchFeed=(rows,absent=[])=>{
 const feed=chp(rows);
 for(const c of feed.coverage)if(absent.includes(c.center))c.status='unknown';
 return feed;
};
test('v59 dispatch loss and recovery cannot create road alerts or erase reported incident IDs',async t=>{
 clock(t);
 const DB=database();
 const roads=[bulletin('80','advisory','Westbound trucks must stop at Nyack'),bulletin('50','closure','Closed east of Kyburz due to spinouts'),...['88','267','28'].map(id=>bulletin(id))];
 const check=async feed=>{
  advance(DB);
  return runMonitor({DB},async()=>roadSnapshot(roads,checkpoints(now,allClear()),feed));
 };
 const complete=chp([kingvale,applegate,johnsonPass]),offline=dispatchFeed([],['TKCC','SACC','STCC','GGCC']);
 await check(complete);
 const baseline=await roadSnapshots({DB});
 for(const feed of [offline,offline,complete]){
  const result=await check(feed);
  assert.equal(result.changes,0);
  assert.equal(result.state,feed===complete?'ok':'partial');
  const snapshot=await roadSnapshots({DB});
  for(const road of roads){
   const watch={kind:'road',road:road.id,mode:'any'};
   const before=pushSnapshot(watch,baseline,Date.now());
   const after=pushSnapshot(watch,snapshot,Date.now());
   assert.equal(pushChange(watch,before,after),null);
   assert.equal(pushChange(watch,after,before),null);
   if(feed===complete){assert.deepEqual(before,after);continue}
   assert.match(after.report,/CHP coverage incomplete/);
   for(const incident of complete.incidents.filter(i=>i.road===road.id)){
    assert.ok(after.report.includes('Prior incident unverified · CHP '+incident.id));
    assert.doesNotMatch(after.report,/^CHP \d+/m);
    assert.equal(after.report.split('Prior incident unverified · CHP '+incident.id).length,2);
   }
  }
 }
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE kind='change'").get().n,0);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});
test('an incident adds once during a partial read, while only the unreadable center retains prior IDs',async t=>{
 clock(t);
 const DB=database(),west=dispatch('261228SA0456','80','I80 W / Colfax');
 const check=async(rows,gaps=[],report=bulletin('80'))=>{
  advance(DB);
  return runMonitor({DB},async()=>roadSnapshot([report],checkpoints(now,allClear()),dispatchFeed(rows,gaps)));
 };
 await check([kingvale,applegate]);
 assert.equal((await check([applegate],['TKCC'])).changes,0);
 assert.equal((await check([west],['TKCC'])).changes,1);
 const saved=DB.sql.prepare("SELECT * FROM road_state WHERE road='80'").get();
 assert.match(saved.report,/^CHP 261228SA0456/);
 assert.match(saved.report,/Prior incident unverified · CHP 261228TK0072/);
 assert.doesNotMatch(saved.report,/261228SA0388/);
 assert.equal((await check([west,kingvale])).changes,0,'missing center recovers silently');
 assert.equal((await check([west])).changes,1,'verified list changed');
 assert.equal((await check([],['SACC'],bulletin('80','closure','Closed at Donner'))).changes,1,'fresh closure still alerts');
 assert.equal((await check([west],[],bulletin('80','closure','Closed at Donner'))).changes,0);
 assert.equal((await check([west],[],bulletin('80','closure','Closed at Colfax'))).changes,1,'same rank, real bulletin change');
});
test('CHP-only advisories and the Vallejo watch retain independent baseline IDs during gaps',async t=>{
 clock(t);
 const DB=database();
 const solano=dispatch('261228GG1297','80','I80 W / American Canyon Rd','return');
 const davis=dispatch('261228SA0378','80','I80 W / Davis','return');
 const check=async(rows,gaps=[])=>{
  advance(DB);
  return runMonitor({DB},async()=>roadSnapshot([bulletin('80')],checkpoints(now,allClear()),dispatchFeed(rows,gaps),nv('Dry')));
 };
 await check([kingvale,solano]);
 assert.equal((await check([davis],['GGCC','TKCC'])).changes,1);
 const latest=DB.sql.prepare("SELECT * FROM road_events WHERE kind='change'").get();
 assert.equal(latest.road,'return:80');
 assert.match(latest.report,/Prior incident unverified · CHP 261228GG1297/);
 assert.match(latest.report,/^CHP 261228SA0378/);
 const road=DB.sql.prepare("SELECT * FROM road_state WHERE road='80'").get();
 assert.equal(road.status,'report');assert.match(road.report,/Prior incident unverified · CHP 261228TK0072/);
 assert.equal((await check([davis,solano,kingvale])).changes,0);
 assert.equal((await check([])).changes,2,'verified incident lists now differ');
});

test('Sacramento dispatch loss cannot remove a Truckee ticket or alert on recovery',async t=>{
 clock(t);
 const {parseChpDispatch,reconcileChpHistory}=await import('../worker/chp.js');
 const xml='<State><Dispatch ID="SACC"><Log ID="261228TK0022"><LogTime>"Dec 28 2026  5:07AM"</LogTime><LogType>"SIG Alert"</LogType><Location>"US50 E / SLY PARK RD OFR"</Location><Area>"Truckee"</Area></Log></Dispatch></State>';
 const [ticket]=parseChpDispatch(xml,Date.now())[0].rows;
 assert.equal(ticket.center,'TKCC');assert.equal(ticket.listedBy,'SACC');
 const DB=database(),check=async feed=>{
  advance(DB);
  return runMonitor({DB},async()=>roadSnapshot([bulletin('50','closure','Closed at Meyers')],checkpoints(now,allClear()),feed));
 };
 const complete=reconcileChpHistory(dispatchFeed([ticket]),[],Date.now());
 await check(complete.snapshot);
 const gap=reconcileChpHistory(dispatchFeed([],['SACC']),complete.history,Date.now());
 assert.equal(gap.snapshot.priorIncidents[0].id,ticket.id);assert.equal(gap.snapshot.incidents.length,0);
 assert.equal((await check(gap.snapshot)).changes,0);
 assert.match((await roadSnapshots({DB})).roads[0].report,/Prior incident unverified · CHP 261228TK0022/);
 assert.equal((await check(complete.snapshot)).changes,0);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox").get().n,0);
 assert.equal((await check(dispatchFeed([]))).changes,1);
});
test('archived CHP coverage transitions are separate from incident removal',async()=>{
 const p=page({now});await p.settle();
 const line='CHP 261228TK0022 · Dec 28, 5:07 AM PT · EB · US50 E / Sly Park Rd · SIG Alert · https://m.chp.ca.gov/incident.aspx?id=261228TK0022';
 const gap='CHP coverage incomplete. Check QuickMap.';
 const changes=(old_report,report)=>p.run('eventChangeLines('+JSON.stringify({road:'50',old_report,report})+')').join(' ');
 assert.match(changes(line,gap),/Last seen in a previous report/);
 assert.match(changes(gap,line),/Incident clearance remains unverified/);
 assert.doesNotMatch(changes(gap,line),/No longer listed/);
});
test('Dec 30 US-50 intermittent listing while CHP coverage is partial does not duplicate warnings',async t=>{
 clock(t);const DB=database();
 const oldIncident=dispatch('261228TK0022','50','US50 E / SLY PARK RD OFR');
 const steady=dispatch('261228SA0914','50','13561 US50');
 const report=bulletin('50','closure','Closed east of Kyburz due to spinouts');
 const check=async(rows,gaps=[])=>{advance(DB);return runMonitor({DB},async()=>roadSnapshot([report],checkpoints(now,allClear()),dispatchFeed(rows,gaps)))};
 await check([steady,oldIncident]);
 assert.equal((await check([steady],['SACC'])).changes,0);
 const saved=DB.sql.prepare("SELECT * FROM road_state WHERE road='50'").get();
 assert.match(saved.report,/Prior incident unverified · CHP 261228TK0022/);
 assert.equal(saved.status,'closure');
 assert.equal((await check([steady,oldIncident])).changes,0);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE kind='change'").get().n,0);
 assert.equal((await check([steady])).changes,1,'complete listing removal recorded, not a reopening');
});

test('a single CHP omission remains historical and never repeats a US-50 alert',async t=>{
 clock(t);
 const {reconcileChpHistory,fetchChpIncidents}=await import('../worker/chp.js');
 const html='<h2>Traffic for Sacramento</h2><a href="?id=261228TK0022"><span>SIG Alert</span><br>Placerville<br />US50 E / SLY PARK RD OFR<br />Dec 28 2026  5:07AM<br /></a>';
 const feed=await fetchChpIncidents(async url=>url.includes('SACC')?new Response(html):new Response('',{status:503}),Date.now());
 assert.equal(feed.incidents[0].listedBy,'SACC');assert.equal(feed.incidents[0].scope,'mountain');
 const other=await fetchChpIncidents(async()=>new Response(html.replace('Placerville','Davis').replace('US50 E / SLY PARK RD OFR','I80 / Richards Blvd')),Date.now());
 assert.equal(other.incidents.length,0);
 const DB=database(),ticket=dispatch('261228TK0135','50','US50 / SR89');
 let history=[];
 async function read(seconds,rows,expected){
  const at=Date.now()+seconds*1000;
  const {snapshot,history:next}=reconcileChpHistory({...dispatchFeed(rows),retrievedAt:new Date(at).toISOString(),dispatchCheck:{timeState:'checked',responseDate:new Date(at).toISOString(),centers:['TKCC','SACC','GGCC','STCC'].map(center=>({center,status:'ok'}))}},history,at);
  history=next;
  advance(DB);
  const result=await runMonitor({DB},async()=>roadSnapshot([bulletin('50','closure','Closed at Meyers')],checkpoints(now,allClear()),snapshot));
  assert.equal(result.changes,expected,'second '+seconds);
  return snapshot;
 }
 await read(0,[ticket],0);
 const gap=await read(60,[],0);
 assert.equal(gap.incidents.length,0);assert.equal(gap.priorIncidents[0].unverified,true);
 assert.match((await roadSnapshots({DB})).roads[0].report,/Prior incident unverified/);
 await read(61,[],0);
 await read(120,[ticket],0);
 await read(180,[{...ticket,type:'All lanes blocked'}],1);
 await read(210,[],0);
 assert.equal((await read(260,[],1)).priorIncidents.length,0);
 await read(270,[johnsonPass],1);
});

test('Nevada incident expiry or omission cannot emit a clearance or duplicate the returning hazard',async t=>{
 clock(t);
 const DB=database(),id='nv:I-80',at=Date.parse(now);
 const incident={id:'346931',roadway:'I-80',direction:'West',location:'Cabela Dr',lanes:'Right lane blocked',description:'Overturned commercial trailer',observedAt:now,source:'https://www.nvroads.com/map#Incidents-346931'};
 const base={route:'I-80',source:'https://www.nvroads.com/roadconditions',segments:[{id:'123',segment:'From Verdi to Reno',direction:'West',status:'Dry',observedAt:now}],incidentsAt:now};
 const poll=async (incidents,previousIncidents=[])=>{
  advance(DB);
  return runMonitor({DB},async()=>roadSnapshot([],{points:[]},chp(),{retrievedAt:now,groups:[{...base,incidents,previousIncidents}]}));
 };
 const saved=()=>DB.sql.prepare('SELECT * FROM road_state WHERE road=?').get(id);
 assert.equal((await poll([incident])).changes,0);
 assert.equal(saved().status,'advisory');
 assert.equal((await poll([{...incident,stale:true,observedAt:new Date(at-3600000).toISOString()}])).changes,0);
 assert.equal(saved().status,'unavailable');
 assert.match(saved().report,/NV 511 #346931/);
 assert.equal((await poll([],[{...incident,prior:true,stale:true}])).changes,0);
 assert.equal(saved().status,'unavailable');
 assert.equal((await poll([incident])).changes,0);
 assert.equal(saved().status,'advisory');
 assert.equal(DB.sql.prepare("SELECT count(*) n FROM road_events WHERE road=? AND kind='change'").get(id).n,0);
 assert.equal(DB.sql.prepare('SELECT count(*) n FROM email_outbox').get().n,0);
});


test('durable road coverage keeps alternate official checkpoint source without calling it independent',t=>{
 clock(t);
 const source='https://cwwp2.dot.ca.gov/data/d3/cc/ccStatusD03.txt';
 const districts=[{district:3,source,sourceFormat:'text',primarySource:source.replace('.txt','.json'),count:1},{district:10,unavailable:true,count:0}];
 const points=[{route:'I-80',id:'baxter',name:'Baxter',direction:'West',status:'R-2',recordTime:{recordDate:'2026-12-28',recordTime:'11:16:00'},source}];
 const r=roadSnapshot([bulletin('80')],{points,districts,retrievedAt:now},chp());
 assert.deepEqual(r.coverage.checkpointDistricts,districts);
 assert.equal(row(r,'80').evidence.pointTimes.baxter,'2026-12-28T19:16:00.000Z');
 assert.equal(row(r,'80').evidence.pointsVerified,true);
});

test('the background reconciler preserves an opposite and simultaneous hold against a directional bulletin release',t=>{
 clock(t);
 const road=bulletin('80','report','**For Eastbound Traffic:\nTraffic is no longer being held at Truckee (Nevada Co) at 1117 hrs on 12/28/26');
 const ht=(id,direction,recordTime,name='Truckee')=>({id,route:'I-80',status:'HT',name,direction,recordTime:{recordDate:'2026-12-28',recordTime}});
 const feed=checkpoints(now,[ht('earlier-east','East','11:16:00'),ht('same-east','East','11:17:00'),ht('earlier-west','West','11:16:00'),ht('different-place','East','11:16:00','East Truckee')]);
 const r=row(roadSnapshot([road],feed,chp()),'80');
 assert.equal(r.status,'hold');assert.equal(r.evidence.conflict,true);
 assert.ok(!Object.hasOwn(r.evidence.pointTimes,'earlier-east'));
 for(const id of ['same-east','earlier-west','different-place'])assert.ok(Object.hasOwn(r.evidence.pointTimes,id),id);
 assert.match(r.report,/HT · West · Truckee/);
 assert.match(r.report,/HT · East · East Truckee/);
});

test('scope-only SR-89 checkpoint removal does not produce a reopening, push or email; concurrent in-scope changes still do',async t=>{
 clock(t);
 const {coverageOnly,missingRestrictions}=await import('../worker/road-snapshot.js');
 const route='89',old={id:route,status:'chains',report:'Caltrans QuickMap · R-2 at 2 checkpoints\nR-2 · North · Hobart Mills\nR-2 · North · Prosser Dam Road - Truckee',observed:now};
 const next={id:route,status:'chains',report:'Caltrans QuickMap · R-2 at 1 checkpoint\nR-2 · North · Prosser Dam Road - Truckee',fetchedAt:now,evidence:{checkedPlaces:['North · Prosser Dam Road - Truckee']}};
 assert.deepEqual(missingRestrictions(old,next),[]);
 assert.ok(coverageOnly(old,next));
 assert.equal(pushChange({kind:'road',road:route,mode:'any'},old,next),null);
 const changed={...next,status:'closure',report:next.report+'\nRC · South · Bliss State Park'};
 assert.equal(coverageOnly(old,changed),false);
 assert.ok(pushChange({kind:'road',road:route,mode:'any'},old,changed));
 const newChain={...next,report:next.report.replace('Prosser Dam Road - Truckee','Olympic Valley')};
 assert.equal(coverageOnly(old,newChain),false);
 const live=roadSnapshot([bulletin('89','chains','Chains required')],checkpoints(now,[{route:'SR-89',name:'Hobart Mills',direction:'North',status:'R-2'},{route:'SR-89',name:'Prosser Dam Road - Truckee',direction:'North',status:'R-2'}]),chp());
 assert.doesNotMatch(row(live,'89').report,/Hobart Mills/);
 assert.match(row(live,'89').report,/Prosser Dam Road/);
 assert.deepEqual(row(live,'89').evidence.checkedPlaces,['North · Prosser Dam Road - Truckee']);
});

test('Dec 31 I-80 truck turnaround keeps its own checkpoint identity, source clock and vehicle scope',async t=>{
 clock(t);
 const DB=database(),route='I-80',name='CA / NV Stateline - Gold Ranch',direction='West';
 const point=(id,status)=>({id,route,name,direction,status});
 const car=point('3-WAS-80-1-W-196','R-2'),max=point('3-WAS-80-1-W-196a','MAX'),truck=point('3-WAS-80-1-W-196b','TTSD'),other=point('3-WAS-80-1-W-196c','R-0');
 const early='2026-12-28T19:18:00Z',later='2026-12-28T19:19:00Z';
 const make=(at,points)=>roadSnapshot([bulletin('80','chains','Chains required')],checkpoints(at,points),chp());
 const check=async(at,points)=>{advance(DB);return runMonitor({DB},async()=>make(at,points))};
 await check(early,[car,max,truck,other]);
 const confirmed=(await roadSnapshots({DB})).roads.find(r=>r.road==='80');
 assert.ok(confirmed.checkpointReceipts.some(p=>p.id===truck.id&&p.line.startsWith('TTSD')));
 const {missingRestrictions}=await import('../worker/road-snapshot.js');
 assert.deepEqual(missingRestrictions(confirmed,row(make(later,[car,max,other]),'80')),['TTSD · West · '+name]);
 assert.deepEqual(missingRestrictions(confirmed,row(make(early,[car,max,{...truck,status:'R-0'},other]),'80')),['TTSD · West · '+name]);
 const partial=await check(later,[car,max,other]);assert.equal(partial.changes,0);assert.ok(partial.incomplete.includes('80'));
 const stored=(await roadSnapshots({DB})).roads.find(r=>r.road==='80');
 assert.match(stored.report,/Prior restriction unverified · TTSD/);
 assert.ok(stored.checkpointReceipts.some(p=>p.id===truck.id));
 const tta={...truck,status:'TTA'};
 assert.equal((await check(now,[car,max,tta,other])).changes,1);
 const active=(await roadSnapshots({DB})).roads.find(r=>r.road==='80');
 assert.match(active.report,/TTA · West/);assert.doesNotMatch(active.report,/TTSD/);
 const app=page({now,roads:[bulletin('80','chains','Chains required')],chains:checkpoints(now,[car,max,tta,other])});await app.settle();
 const out=app.run("roadDisplay(state.roads.find(r=>r.id==='80'))");
 assert.equal(out.status,'chains');assert.match(app.run("routeNoticeSummary(roadDisplay(state.roads.find(r=>r.id==='80'))).lines.join(' ')"),/All truck–trailer combinations turned back.*West.*Gold Ranch/);
 assert.match(app.run("vehicleNotices(roadDisplay(state.roads.find(r=>r.id==='80'))).join(' ')"),/All truck–trailer combinations turned back/);
 assert.match(app.run("formatRoadReport('TTA · West · Gold Ranch')"),/All truck–trailer combinations turned back/);
});


// R11 controlled reconstruction of the five reported false transitions.
// Dates, source outages and event IDs are replay fixtures, not recovered raw
// historical samples. I-580 names match the independently observed catalog.
test('R11 full scheduled receipt: suppress outage/recovery transitions, preserve genuine closure, and disclose six Nevada gaps and omitted scope',async t=>{
 clock(t);
 const DB=database(),ids=Object.keys(CORRIDOR_NAMES);
 const roads=[bulletin('80','advisory','Westbound trucks must stop at Nyack'),bulletin('50','closure','Closed east of Kyburz due to spinouts'),...['88','89','267','28'].map(id=>bulletin(id))];
 const i580=['From Eastlake Blvd to US-395-ALT','From SR-431 (Mt. Rose Hwy) to I-80','From US-395 to Eastlake Blvd','From US-395-ALT to SR-431 (Mt. Rose Hwy)'];
 const group=(route,segments,stale)=>({route,source:'https://www.nvroads.com/roadconditions',segments:segments.map((segment,i)=>({id:route+i,segment,status:'Dry',lastUpdated:stale?'2026-12-27T19:20:00Z':now})),incidents:[],incidentsAt:now,missingStretches:[]});
 const nvFeed=(stale=false,omit=false,omitApproach=false)=>({retrievedAt:now,groups:['I-80','US-50','SR-431','SR-207','SR-28','I-580'].filter(r=>!(omit&&r==='I-580')).map(r=>group(r,r==='I-580'?i580:[r+' section'],stale)),...(omitApproach?{}:{approach88:group('SR-88',['From California border to US-395'],stale)})});
 const complete=chp([kingvale,applegate,johnsonPass]),offline=dispatchFeed([],['TKCC','SACC','STCC','GGCC']);
 const check=async(feed,nv=nvFeed(),bs=roads)=>{
  advance(DB);
  const result=roadSnapshot(bs,checkpoints(now,allClear()),feed,nv);
  return runMonitor({DB,MONITOR_TRIGGER:'scheduled'},async()=>({...result,expectedRoads:ids,approach88Expected:true}));
 };
 const receipt=async()=> (await (await monitorAPI(new Request('https://example.test/api/monitor/latest'),{DB})).json()).lastRun;
 const browser=page({now:new Date().toISOString()});await browser.settle();
 const render=async()=>{
  const r=await receipt();
  browser.run('Object.assign(state,'+JSON.stringify({latestError:false,latestLoading:false,latestCheckedAt:Date.now(),latestObserved:r.finished,latestStatus:r.status,latestGaps:r.gaps,latestGapSources:r.gapSources,latestResortGaps:r.resortGaps,latestChangeCount:r.changes,latestComparisonComplete:r.comparisonComplete,latestApproach88:r.approach88,latestApproach88Missing:r.approach88Missing,latestServerEvents:[]})+')');
  return {r,markup:browser.run('wxRecent()')};
 };
 await check(complete);
 const baseline=await roadSnapshots({DB});
 const baselineI580=baseline.roads.find(r=>r.road==='nv:I-580');
 assert.ok(i580.every(s=>baselineI580.report.includes(s)));
 for(const feed of [offline,offline,complete]){
  assert.equal((await check(feed)).changes,0,'outage or recovery may not generate a road transition');
  const {r,markup}=await render();
  assert.equal(r.changes,0);
  if(feed===offline){assert.equal(r.status,'partial');assert.equal(r.comparisonComplete,false);assert.match(markup,/Archive coverage incomplete.*0 changes recorded.*Changes may be missing/s);assert.doesNotMatch(markup,/No changes in the verified archive/)}
 }
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE kind='change'").get().n,0);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 // Real closure during the outage must survive and create one event, not a
 // spurious transition on each unavailable group.
 const closed=roads.map(r=>r.id==='80'?bulletin('80','closure','Closed at Donner'):r);
 assert.equal((await check(offline,nvFeed(),closed)).changes,1);
 assert.equal((await check(offline,nvFeed(),closed)).changes,0);
 const observed=(await roadSnapshots({DB})).roads.find(r=>r.road==='80');
 assert.equal(observed.status,'closure');assert.match(observed.report,/Closed at Donner/);
 assert.equal((await check(complete,nvFeed(),closed)).changes,0);
 // Dec 29 zero changes while six groups have no current restriction evidence.
 const stale=await check(complete,nvFeed(true),closed);assert.equal(stale.changes,0);
 const partial=await render();
 const nvGaps=partial.r.gaps.filter(id=>id.startsWith('nv:'));
 assert.deepEqual(new Set(nvGaps),new Set(ids.filter(id=>id.startsWith('nv:'))));
 assert.equal(partial.r.comparisonComplete,false);
 assert.match(partial.markup,/I-580 NV.*0 changes recorded.*Changes may be missing/s);
 assert.doesNotMatch(partial.markup,/No changes in the verified archive/);
 // A silent whole-group omission and missing supplemental approach must
 // be disclosed even if every other returned report is fresh.
 const absent=await check(complete,nvFeed(false,true,true),closed);assert.equal(absent.changes,0);
 assert.equal(absent.state,'partial');assert.ok(absent.unavailableRoads.includes('nv:I-580'));
 const omitted=await render();
 assert.equal(omitted.r.approach88Missing,true);assert.equal(omitted.r.approach88,null);
 assert.deepEqual(omitted.r.gapSources['nv:I-580'],['Road group not returned']);
 assert.match(omitted.markup,/I-580 NV.*NV-88 Kirkwood approach.*0 changes recorded.*Changes may be missing/s);
 const saved=(await roadSnapshots({DB})).roads.find(r=>r.road==='nv:I-580');
 assert.equal(saved.status,'unavailable');assert.equal(saved.report,baselineI580.report);assert.equal(saved.observed,baselineI580.observed);
 assert.equal((await check(complete,nvFeed(),closed)).changes,0);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM road_events WHERE kind='change'").get().n,1);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,1);
});

test('partial Caltrans coverage retains valid dated checkpoint IDs without establishing route clearance',async t=>{
 clock(t);
 const {missingRestrictions}=await import('../worker/road-snapshot.js');
 const make=(id,status,recordTime,statusTime,name='Sand Flat',direction='East')=>({id,route:'US-50',name,direction,status,recordTime:{recordDate:'2026-12-28',recordTime},issueTime:{statusDate:'2026-12-28',statusTime}});
 const previousPoints=[make('hold','HT','11:12:00','11:05:00'),make('truck','MAX','11:12:00','11:05:00'),make('west','HT','11:12:00','11:05:00','Meyers','West')];
 const initial=row(roadSnapshot([bulletin('50','hold','Traffic is being held')],{retrievedAt:now,points:previousPoints},chp()),'50');
 const previous={...initial,checkpointReceipts:initial.evidence.checkpointReceipts};
 const stale=make('stale','R-0','10:00:00','09:55:00','Kyburz');
 const fresh=make('hold','R-2','11:19:00','11:15:00'),backdated=make('hold','R-2','11:19:00','11:00:00'),min=make('truck','MIN','11:19:00','11:16:00');
 const next=points=>row(roadSnapshot([bulletin('50','chains','Chains required')],{retrievedAt:now,points:[...points,stale]},chp()),'50');
 const partial=next([fresh,min]);
 assert.equal(partial.evidence.pointsVerified,false);
 assert.equal(partial.evidence.tripCheck,undefined);
 assert.deepEqual(partial.evidence.checkedPlaces,[]);
 assert.equal(partial.evidence.checkpointReceipts.length,2);
 assert.deepEqual(missingRestrictions(previous,partial),['HT · West · Meyers']);
 assert.deepEqual(missingRestrictions(previous,next([backdated,min])),['HT · East · Sand Flat','HT · West · Meyers']);
 assert.deepEqual(missingRestrictions(previous,next([min])),['HT · East · Sand Flat','HT · West · Meyers']);
});
