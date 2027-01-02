import test from 'node:test';
import assert from 'node:assert/strict';
import {CORRIDOR_NAMES} from '../worker/road-snapshot.js';
import {readHourlyRoadHistory,compareHourlyRoadHistory} from '../worker/hourly-road-history.js';
import {captureResortHour,latestResortHour} from '../worker/ski-day.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
const prior='2026-12-31T20:08:00.000Z',check='2026-12-31T21:08:00.000Z',roads=Object.keys(CORRIDOR_NAMES);
const iso=ms=>new Date(ms).toISOString();
function fixture(gaps=[]){
 const db=database(),start=Date.parse(prior)-60000,byRoad=Object.fromEntries(roads.map(road=>[road,road.startsWith('nv:')?{restrictionsIncomplete:false,incidentCovered:true,incomplete:false}:{pointsVerified:true,chpCovered:true,bulletinAt:prior,incomplete:false}]));
 for(let i=0;i<=12;i++){
  const t=start+i*300000,missing=gaps.includes(i)?['nv:SR-431']:[];
  db.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)').run('run-'+i,iso(t),iso(t+10000),missing.length?'partial':'ok',JSON.stringify({changes:0,coverage:{byRoad},unavailableRoads:missing,incomplete:missing}));
 }
 return db;
}
function change(db,id,road,at,oldStatus,newStatus,oldReport,report,kind='change'){
 db.sql.prepare('INSERT INTO road_events(id,road,time,previous_time,old_status,new_status,old_report,report,source,kind) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,road,at,iso(Date.parse(at)-60000),oldStatus,newStatus,oldReport,report,'https://quickmap.dot.ca.gov/',kind);
}
const closure='Is closed from 3.7 mi south of Truckee to the Jct of SR 28 /in Kings Beach/ - Due to spinouts';
const collision='CHP 261231GG1035 · Dec 31, 2026, 12:59 PM PT · WB · I80 W / I680 N I80 Con · 1183-Trfc Collision-Unkn Inj';
test('hourly receipt retains intermediate December 31 closure and WB incident even with zero changes in final poll',async()=>{
 const db=fixture([5]);change(db,'closure','267','2026-12-31T20:50:50.000Z','hold','closure','HT · South · Northstar Rd',closure);
 change(db,'collision','return:80','2026-12-31T21:01:50.000Z','advisory','advisory','CHP earlier',collision);
 change(db,'gone','return:80','2026-12-31T21:02:50.000Z','advisory','report',collision,'CHP incident list only');
 change(db,'resort','resort:kirkwood','2026-12-31T21:03:50.000Z','report','report','Hold','Open');
 change(db,'wording','267','2026-12-31T21:04:50.000Z','closure','closure',closure,closure,'rewording');
 const receipt=await readHourlyRoadHistory(db,prior,check);
 assert.equal(receipt.state,'partial');assert.equal(receipt.checkCount,13);assert.equal(receipt.changes,3);assert.equal(receipt.rows.find(v=>v.road==='nv:SR-431').state,'unverified');assert.equal(receipt.rows.find(v=>v.road==='267').state,'compared');assert.equal(receipt.events[0].added[0],closure);assert.equal(receipt.events[1].added[0],collision);assert.equal(receipt.events[2].removed[0],collision);
 const p=page({now:check});await p.settle();const html=p.run('wxHourlyRoadHistory({roadHistory:'+JSON.stringify(receipt)+'},true)');
 assert.match(html,/3 recorded changes · 14\/15 corridors compared/);assert.match(html,/Kings Beach.*spinouts/);assert.match(html,/I80 W \/ I680/);assert.match(html,/clearance not confirmed/);assert.doesNotMatch(html,/No changes in this road-control \/ westbound valley CHP comparison/);
 assert.match(p.run('wxHourlyRoadHistory({roadHistory:'+JSON.stringify(receipt)+'},false)'),/Previous hourly road comparison.*0\/15 corridors compared/);
});
test('valid adjacent complete checks may report zero only within the covered source scope',async()=>{
 const db=fixture();const r=await readHourlyRoadHistory(db,prior,check);assert.equal(r.state,'compared');assert.equal(r.changes,0);
 const p=page({now:check});await p.settle();assert.match(p.run('wxHourlyRoadHistory({roadHistory:'+JSON.stringify(r)+'},true)'),/No changes in this road-control \/ westbound valley CHP comparison/);
 db.sql.prepare('UPDATE monitor_runs SET status=?,detail=? WHERE id=?').run('failed','Source down','run-5');const bad=await readHourlyRoadHistory(db,prior,check);assert.equal(bad.state,'partial');assert.equal(bad.rows.filter(x=>x.state==='compared').length,0);
 db.sql.prepare('DELETE FROM monitor_runs WHERE id IN (?,?,?)').run('run-5','run-6','run-7');assert.equal((await readHourlyRoadHistory(db,prior,check)).state,'partial');
 assert.equal((await readHourlyRoadHistory(db,null,check)).state,'baseline-missing');
 assert.equal((await readHourlyRoadHistory(db,prior,'2026-12-31T21:25:00.000Z')).state,'boundary-unverified');
});
test('an old run missing route evidence, overlap, or truncation cannot certify unchanged conditions',async()=>{
 const db=fixture();db.sql.prepare('UPDATE monitor_runs SET detail=? WHERE id=?').run(JSON.stringify({unavailableRoads:[],incomplete:[]}), 'run-5');assert.equal((await readHourlyRoadHistory(db,prior,check)).rows.filter(r=>r.state==='compared').length,0);
 const runs=[{id:'a',started:'2026-12-31T20:07:00.000Z',finished:'2026-12-31T20:08:00.000Z',status:'ok',missing:[],incomplete:[],verifiedRoads:roads},{id:'b',started:'2026-12-31T20:07:30.000Z',finished:'2026-12-31T21:07:30.000Z',status:'ok',missing:[],incomplete:[],verifiedRoads:roads}];
 assert.equal(compareHourlyRoadHistory(runs,[],prior,check).state,'partial');assert.equal(compareHourlyRoadHistory(runs,[],prior,check,{eventsTruncated:true}).truncated,true);
});
test('natural hourly capture stores read-only comparison, does not repeat it within the hour or create alerts',async()=>{
 const db=fixture();let calls=0;
 const load=(p,c)=>{calls++;return readHourlyRoadHistory(db,p,c)};
 const capture=at=>captureResortHour(db,()=>null,()=>null,Date.parse(at),()=>Date.parse(at),null,null,null,null,null,null,null,null,null,load);
 assert.equal((await capture(prior)).roadHistory.state,'baseline-missing');
 change(db,'closure','267','2026-12-31T20:50:50.000Z','hold','closure','HT · South · Northstar Rd',closure);
 const h=await capture(check);assert.equal(h.roadHistory.changes,1);assert.equal(h.roadHistory.previousCheckedAt,prior);assert.equal((await latestResortHour(db,true)).roadHistory.changes,1);assert.equal((await capture('2026-12-31T21:09:00.000Z')).state,'already-recorded');assert.equal(calls,2);assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,1);
});
test('same wording assigned to a different bulletin direction is a directional change, not a heading-only delta',async()=>{
 const db=fixture(),sample='Chains are required between Gold Run and the Nevada State Line';
 change(db,'direction','80','2026-12-31T20:50:50.000Z','chains','chains','**For Eastbound Traffic:\n'+sample,'**For Eastbound Traffic:\n'+sample+'\n**For Westbound Traffic:\n'+sample);
 change(db,'return-inline','return:80','2026-12-31T20:51:50.000Z','closure','closure','**For Westbound Traffic: I-80 is closed at Fairfield','**For Eastbound Traffic: I-80 is closed at Fairfield\n[IN THE BAY AREA]\nA high wind advisory is in effect\n'+collision);
 const h=await readHourlyRoadHistory(db,prior,check);
 assert.deepEqual(h.events[0].added,['Westbound · '+sample]);assert.deepEqual(h.events[0].removed,[]);
 assert.ok(h.events[1].added.includes('Eastbound · I-80 is closed at Fairfield'));
 assert.ok(h.events[1].added.includes('A high wind advisory is in effect'));
 assert.ok(h.events[1].added.includes(collision));assert.deepEqual(h.events[1].removed,['Westbound · I-80 is closed at Fairfield']);
 const p=page({now:check});await p.settle();
 const e={road:'return:80',old_status:'closure',new_status:'closure',old_report:'**For Westbound Traffic: I-80 is closed at Fairfield',report:'**For Eastbound Traffic: I-80 is closed at Fairfield\n[IN THE BAY AREA]\n'+collision};
 const lines=JSON.parse(JSON.stringify(p.run('eventChangeLines('+JSON.stringify(e)+')')));
 assert.ok(lines.includes('Eastbound · I-80 is closed at Fairfield'));
 assert.ok(lines.includes('No longer listed (not confirmation of clearance) · Westbound · I-80 is closed at Fairfield'));
 assert.ok(lines.includes(collision));
});
test('archived Dec 31 westbound high-wind notice keeps its content when the return corridor writes the heading inline',async()=>{
 const db=fixture(),notice='A high wind advisory is in effect from the Sacramento/Yolo Line to the Placer/Nevada Co line - Travel is not recommended for campers, trailers, or permit loads';
 change(db,'wind','return:80','2026-12-31T20:50:50.000Z','report','advisory','No restrictions are reported','**For Westbound Traffic: '+notice);
 const h=await readHourlyRoadHistory(db,prior,check);assert.deepEqual(h.events[0].added,['Westbound · '+notice]);
 const p=page({now:check});await p.settle();assert.match(p.run('eventChangeLines('+JSON.stringify({road:'return:80',old_status:'report',new_status:'advisory',old_report:'No restrictions are reported',report:'**For Westbound Traffic: '+notice})+')').join(' '),/Westbound · A high wind advisory.*permit loads/);
});

test('eastbound valley CHP listing changes are archived independently of legacy westbound notifications',async()=>{
 const db=fixture();
 // Real source-shaped I-80 eastbound ticket retrieved Jan 1 at 1:17 AM PT;
 // timeline and second corridor are controlled replay inputs.
 const ticket='CHP 261231GG2298 · Dec 31, 2026, 11:37 PM PT · EB · I80 E / I80 E SR113 N CON · 1183-Trfc Collision-Unkn Inj · https://m.chp.ca.gov/incident.aspx?id=261231GG2298';
 for(const run of db.sql.prepare('SELECT * FROM monitor_runs').all()){
  const d=JSON.parse(run.detail),i=+run.id.split('-')[1];
  for(const road of ['return:80','return:50'])d.coverage.byRoad[road].eastboundChp={checkedAt:run.started,complete:true,truncated:false,rows:road==='return:80'&&i>=4&&i<10?[ticket]:[],prior:[]};
  db.sql.prepare('UPDATE monitor_runs SET detail=? WHERE id=?').run(JSON.stringify(d),run.id);
 }
 const h=await readHourlyRoadHistory(db,prior,check),east=h.outboundChp[0];
 assert.equal(east.state,'compared');assert.equal(east.events.length,2);assert.deepEqual(east.events[0].added,[ticket]);assert.deepEqual(east.events[1].removed,[ticket]);assert.equal(h.outboundChp[1].events.length,0);assert.equal(h.changes,0);
 assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,0);assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 const p=page({now:check});await p.settle();const html=p.run('wxHourlyRoadHistory({roadHistory:'+JSON.stringify(h)+'},true)');assert.match(html,/Eastbound valley CHP comparison · 2\/2 corridors compared/);assert.match(html,/I80 E SR113 N connector/);assert.match(html,/not confirmation of clearance/);
 const run=db.sql.prepare('SELECT * FROM monitor_runs WHERE id=?').get('run-5'),d=JSON.parse(run.detail);d.coverage.byRoad['return:80'].eastboundChp.complete=false;db.sql.prepare('UPDATE monitor_runs SET detail=? WHERE id=?').run(JSON.stringify(d),run.id);
 assert.equal((await readHourlyRoadHistory(db,prior,check)).outboundChp[0].state,'unverified');
 const last=db.sql.prepare('SELECT * FROM monitor_runs WHERE id=?').get('run-12'),end=JSON.parse(last.detail);end.coverage.byRoad['return:80'].eastboundChp={checkedAt:last.started,complete:false,truncated:false,rows:[],prior:[ticket]};db.sql.prepare('UPDATE monitor_runs SET detail=? WHERE id=?').run(JSON.stringify(end),last.id);
 const partial=await readHourlyRoadHistory(db,prior,check);assert.equal(partial.outboundChp[0].state,'unverified');assert.deepEqual(partial.outboundChp[0].prior,[ticket]);
});
test('independently directed checkpoint and prior restrictions never inherit a preceding opposite-direction heading',async()=>{
 const db=fixture(),head='Caltrans downstream bulletin · **For Westbound Traffic: A high wind advisory is in effect',line='Prior restriction unverified · TS · East · Applegate',other='MIN · East · Fred\'s Place';
 change(db,'opposite','return:80','2026-12-31T20:50:50.000Z','chains','chains',head,head+'\n'+line+'\n'+other);
 const h=await readHourlyRoadHistory(db,prior,check);assert.deepEqual(h.events[0].added,[line,other]);
 const p=page({now:check});await p.settle();const v=JSON.parse(JSON.stringify(p.run('eventChangeLines('+JSON.stringify({road:'return:80',old_status:'chains',new_status:'chains',old_report:head,report:head+'\n'+line+'\n'+other})+')')));assert.deepEqual(v,[line,other]);
});

test('road snapshot captures eastern ticket without mutating legacy notification fingerprint',async()=>{
 const {roadSnapshot}=await import('../worker/road-snapshot.js');const now=new Date().toISOString(),ticket={id:'261231GG2298',direction:'EB',road:'80',scope:'return',location:'I80 E / I80 E SR113 N CON',type:'1183-Trfc Collision-Unkn Inj',reportedAt:now,sourceUrl:'https://m.chp.ca.gov/incident.aspx?id=261231GG2298'};
 const chp={retrievedAt:now,incidents:[ticket],priorIncidents:[],coverage:['SACC','GGCC'].map(center=>({center,status:'ok'}))};
 const evidence=x=>roadSnapshot([],{points:[]},x,{groups:[],retrievedAt:now}).roads.find(r=>r.id==='return:80');
 const east=evidence(chp),without=evidence({...chp,incidents:[]});assert.equal(east.report,without.report);assert.equal(east.status,without.status);assert.equal(east.evidence.eastboundChp.complete,true);assert.match(east.evidence.eastboundChp.rows[0],/261231GG2298.*EB.*SR113/);
 const prior=evidence({...chp,incidents:[],priorIncidents:[{...ticket,unverified:true,lastSeenAt:now}]});assert.equal(prior.evidence.eastboundChp.complete,false);assert.equal(prior.evidence.eastboundChp.prior.length,1);
});

test('independent Caltrans checkpoint trajectories preserve exact direction and issue despite incomplete CHP',async()=>{
 const db=fixture();
 for(const run of db.sql.prepare('SELECT * FROM monitor_runs').all()){
  const d=JSON.parse(run.detail),i=+run.id.split('-')[1];d.coverage.checkpointsAt=run.started;
  for(const road of ['80','50','88','89','267','28']){
   const  v=d.coverage.byRoad[road];v.chpCovered=false;
   v.checkpointReceipts=[{id:road+'-east',line:(road==='80'&&i>=4?'R-2':'R-0')+' · East · Donner Summit',at:run.started,issueAt:i>=4?iso(Date.parse(prior)-60000+4*300000-1000):iso(Date.parse(prior)-120000)},
    {id:road+'-west',line:'R-1 · West · Donner Summit',at:run.started,issueAt:iso(Date.parse(prior)-120000)}];
  }
  db.sql.prepare('UPDATE monitor_runs SET status=?,detail=? WHERE id=?').run('partial',JSON.stringify(d),run.id);
 }
 const h=await readHourlyRoadHistory(db,prior,check);assert.equal(h.rows.filter(v=>v.state==='compared').length,9);
 assert.equal(h.checkpointComparison.filter(v=>v.state==='compared').length,6);
 assert.equal(h.checkpointComparison[0].changes,1);assert.equal(h.checkpointComparison[0].events[0].place,'East · Donner Summit');assert.equal(h.checkpointComparison[0].events[0].to,'R-2');
 const p=page({now:check});await p.settle();const html=p.run('wxHourlyRoadHistory({roadHistory:'+JSON.stringify(h)+'},true)');assert.match(html,/Caltrans checkpoint comparison · 6\/6 corridors compared · 1 recorded control change/);assert.match(html,/East · Donner Summit · R-0 → R-2/);assert.match(html,/not the whole road/);
 // An omitted marker is not a release; an older issue cannot erase R-2.
 const run=db.sql.prepare('SELECT * FROM monitor_runs WHERE id=?').get('run-5'),d=JSON.parse(run.detail);
 d.coverage.byRoad['80'].checkpointReceipts=[{id:'80-east',line:'R-0 · East · Donner Summit',at:run.started,issueAt:iso(Date.parse(prior)-120000)}];
 db.sql.prepare('UPDATE monitor_runs SET detail=? WHERE id=?').run(JSON.stringify(d),run.id);
 const partial=(await readHourlyRoadHistory(db,prior,check)).checkpointComparison[0];assert.equal(partial.state,'unverified');assert.equal(partial.changes,1);assert.ok(partial.conflicts>0);assert.ok(partial.events.every(e=>e.to!=='R-0'));
});

test('hourly gap receipt identifies each archived road source independently without widening comparison or creating alerts',async()=>{
 const db=fixture();
 const road='80',nv='nv:SR-431';
 for(const i of [3,4,5]){
  const run=db.sql.prepare('SELECT * FROM monitor_runs WHERE id=?').get('run-'+i),d=JSON.parse(run.detail);
  if(i===3||i===4)d.coverage.byRoad[road].chpCovered=false;
  if(i===4)d.coverage.byRoad[road].bulletinAt=null;
  if(i===5)d.coverage.byRoad[road].conflict=true;
  if(i===3){d.coverage.byRoad[nv].restrictionsIncomplete=true;d.coverage.byRoad[nv].incidentCovered=false;d.unavailableRoads.push(nv)}
  db.sql.prepare('UPDATE monitor_runs SET status=?,detail=? WHERE id=?').run('partial',JSON.stringify(d),run.id);
 }
 change(db,'event','80','2026-12-31T20:50:50.000Z','chains','closure','R-2 · East · Donner Summit','ROAD CLOSED · East · Donner Summit');
 const h=await readHourlyRoadHistory(db,prior,check);
 assert.equal(h.pollContinuity,'verified');assert.equal(h.state,'partial');assert.equal(h.checkCount,13);assert.equal(h.changes,1);
 const ca=h.rows.find(v=>v.road===road),nevada=h.rows.find(v=>v.road===nv);
 assert.equal(ca.state,'unverified');assert.equal(ca.gapChecks,3);
 assert.deepEqual(ca.gaps.map(g=>[g.reason,g.checks]),[['chp-incidents',2],['ca-bulletin',1],['restriction-conflict',1]]);
 assert.equal(ca.gaps[0].lastAt,'2026-12-31T20:27:10.000Z');
 assert.equal(nevada.gapChecks,1);assert.deepEqual(nevada.gaps.map(g=>g.reason),['nv-restrictions','nv-incidents','route-unavailable']);
 assert.equal(h.rows.find(v=>v.road==='267').state,'compared');assert.equal(h.rows.find(v=>v.road==='267').gapChecks,0);
 assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 const p=page({now:check});await p.settle();
 const html=p.run('wxHourlyRoadHistory({roadHistory:'+JSON.stringify(h)+'},true)');
 assert.match(html,/Why these corridor comparisons are incomplete/);
 assert.match(html,/3\/13 archived checks with a route coverage gap/);
 assert.match(html,/CHP incident coverage unverified<\/span><b>2\/13/);
 assert.match(html,/Nevada 511 restrictions unverified<\/span><b>1\/13/);
 assert.match(html,/These counts describe the archived hour, not the current road status/);
 assert.ok(html.indexOf('East · Donner Summit')<html.indexOf('Why these corridor comparisons'));
 assert.doesNotMatch(html,/No changes in this road-control/);
});
