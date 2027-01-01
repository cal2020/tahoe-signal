import test from 'node:test';
import assert from 'node:assert/strict';
import {archiveHistory,overnightReport} from '../worker/monitor.js';
import {database} from './database.mjs';
import {page,plain} from './page-harness.mjs';
const minute=60000,start=Date.parse('2027-01-01T08:00:00Z'),at=n=>new Date(start+n*minute).toISOString();
test('a whole day of large monitor receipts is compact on the DB wire without losing events, gaps or source records',async()=>{
 const DB=database(),put=DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)');
 const diagnostic='z'.repeat(12000),detail=JSON.stringify({unavailableRoads:[],trigger:'scheduled',coverage:{diagnostic}});DB.sql.exec('BEGIN');
 for(let m=-1;m<=1441;m++){
  const special=m===60?JSON.stringify({unavailableRoads:['89'],coverage:{diagnostic}}):m===120?JSON.stringify({unavailableRoads:[],incomplete:['89'],coverage:{diagnostic}}):m===180?'malformed':detail;
  put.run('r'+m,at(m),at(m),m===60||m===120?'partial':'ok',special);
 }
 const insert=DB.sql.prepare('INSERT INTO road_events(id,road,time,new_status,report,source,kind) VALUES(?,?,?,?,?,?,?)');
 insert.run('before','89',at(-5),'closure','Closed from Tahoe City to Olympic Valley','https://example.test','baseline');
 const exactReport='Reopened from Tahoe City to Olympic Valley. '+diagnostic;
 insert.run('after','89',at(720),'clear',exactReport,'https://example.test','change');DB.sql.exec('COMMIT');
 // Observe the database boundary, not just a post-transfer JS projection.
 const captured=[],spy={...DB,prepare(query){const statement=DB.prepare(query);return {bind(...args){const bound=statement.bind(...args);return {...bound,async all(){const value=await bound.all();if(query.includes('FROM monitor_runs'))captured.push(JSON.stringify(value).length);return value},async run(){const value=await bound.run();if(query.includes('FROM monitor_runs'))captured.push(JSON.stringify(value).length);return value}}}}}};
 const h=await archiveHistory({DB:spy},new URL('https://test/api/monitor/history?road=89&since='+at(0)+'&until='+at(1440)));
 assert.equal(h.runDetailProjection,'coverage-v1');assert.equal(h.runs.length,1441);assert.equal(h.truncated,false);assert.equal(h.runBefore.started,at(-1));assert.equal(h.runAfter.started,at(1441));
 assert.ok(captured.length>=1);assert.ok(Math.max(...captured)<400000,'Compact SQL result must be below 400 KB before JSON transport');
 assert.ok(JSON.stringify(h).length<500000);assert.equal(h.events.find(x=>x.id==='after').report,exactReport);
 assert.equal(JSON.parse(h.runs.find(x=>x.started===at(60)).detail).unavailableRoads[0],'89');
 assert.equal(JSON.parse(h.runs.find(x=>x.started===at(120)).detail).incomplete[0],'89');
 assert.equal(h.runs.find(x=>x.started===at(180)).detail,null);
 assert.ok(DB.sql.prepare('SELECT length(detail) AS bytes FROM monitor_runs WHERE id=?').get('r0').bytes>12000,'Raw diagnostic stays intact in storage');
 const coverage=h.coverage.roads.find(x=>x.road==='89');assert.equal(coverage.coveredMs,1434*minute);assert.equal(coverage.unknownMs,6*minute);assert.equal(coverage.closureMs,714*minute);
 DB.sql.close();
});
test('malformed success receipts cannot bracket coverage and improperly typed lists do not throw',()=>{
 const baseline=[{road:'89',time:at(-1),new_status:'closure'}],run=(i,detail)=>({started:at(i),finished:at(i),status:'ok',detail});
 for(const bad of ['not JSON',null,'{"incomplete":42}','{"unavailableRoads":"89"}','[]']){
  const h={since:at(0),until:at(4),baseline,events:[],runs:[run(0,'{}'),run(1,'{}'),run(2,bad),run(3,'{}'),run(4,'{}')]};
  assert.equal(overnightReport(h,'89').coveredMs,2*minute);
 }
});
test('W20 saved Nevada review selects its exact prefixed stream, preserves unknown coverage and excludes SR-88 without an event stream',async()=>{
 const p=page({now:'2027-01-02T18:00:00Z'});await p.settle();
 for(const id of ['I-80','US-50','SR-431','SR-207','SR-28','I-580'])assert.equal(p.run('decisionArchiveRoad('+JSON.stringify(id)+')'),'nv:'+id);
 assert.equal(p.run("decisionArchiveRoad('50')"),'50');assert.equal(p.run("decisionArchiveRoad('SR-88')"),null);
 const receipt={area:'rose',day:'2027-01-01',capturedAt:at(0),roads:[{id:'US-50'},{id:'SR-431'},{id:'SR-88'}],operations:{mode:'none',source:'',lifts:[]}};
 const roadData=[{id:'US-50',data:{road:'nv:US-50',since:at(0),until:at(120),events:[{id:'nv-event',road:'nv:US-50',kind:'change',time:at(90),published:at(89),new_status:'closure',report:'Dated Nevada closure report',source:'https://www.nvroads.com/'},{id:'ca-event',road:'50',kind:'change',time:at(90),new_status:'clear'}],coverage:{roads:[{road:'nv:US-50',coveredMs:0,unknownMs:120*minute}]}}},{id:'SR-431',data:{road:'nv:SR-28',since:at(0),until:at(120),events:[]}},{id:'SR-88',data:null}];
 const out=plain(p.run('decisionOutcome('+[receipt,null,null,roadData,Date.parse('2027-01-02T18:00:00Z')].map(JSON.stringify).join(',')+')'));
 assert.deepEqual(out.events.map(e=>e.id),['nv-event']);assert.equal(out.coverage[0].coveredMs,0);assert.equal(out.coverage[0].unknownMs,120*minute);assert.equal(out.coverage[1].unavailable,true);assert.equal(out.coverage[2].reason,'No dedicated Nevada SR-88 event stream');
 const markup=p.run('decisionOutcomeMarkup('+JSON.stringify(receipt)+','+JSON.stringify(out)+')');assert.match(markup,/0.0h monitored; 2.0h unknown/);assert.match(markup,/No dedicated Nevada SR-88 event stream/);assert.match(markup,/Dated Nevada closure report/);assert.doesNotMatch(markup,/ca-event/);
});
