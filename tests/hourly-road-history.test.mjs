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
 assert.match(html,/3 recorded changes · 13\/14 corridors compared/);assert.match(html,/Kings Beach.*spinouts/);assert.match(html,/I80 W \/ I680/);assert.match(html,/clearance not confirmed/);assert.doesNotMatch(html,/No changes in verified road checks/);
 assert.match(p.run('wxHourlyRoadHistory({roadHistory:'+JSON.stringify(receipt)+'},false)'),/Previous hourly road comparison.*0\/14 corridors compared/);
});
test('valid adjacent complete checks may report zero only within the covered source scope',async()=>{
 const db=fixture();const r=await readHourlyRoadHistory(db,prior,check);assert.equal(r.state,'compared');assert.equal(r.changes,0);
 const p=page({now:check});await p.settle();assert.match(p.run('wxHourlyRoadHistory({roadHistory:'+JSON.stringify(r)+'},true)'),/No changes in verified road checks/);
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
