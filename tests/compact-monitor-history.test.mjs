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
test('W20 saved Nevada review selects its exact prefixed stream, preserves unknown coverage and discloses when the SR-88 approach receipt archive is absent',async()=>{
 const p=page({now:'2027-01-02T18:00:00Z'});await p.settle();
 for(const id of ['I-80','US-50','SR-431','SR-207','SR-28','I-580'])assert.equal(p.run('decisionArchiveRoad('+JSON.stringify(id)+')'),'nv:'+id);
 assert.equal(p.run("decisionArchiveRoad('50')"),'50');assert.equal(p.run("decisionArchiveRoad('SR-88')"),'nv:SR-88');
 const receipt={area:'rose',day:'2027-01-01',capturedAt:at(0),roads:[{id:'US-50'},{id:'SR-431'},{id:'SR-88'}],operations:{mode:'none',source:'',lifts:[]}};
 const roadData=[{id:'US-50',data:{road:'nv:US-50',since:at(0),until:at(120),events:[{id:'nv-event',road:'nv:US-50',kind:'change',time:at(90),published:at(89),new_status:'closure',report:'Dated Nevada closure report',source:'https://www.nvroads.com/'},{id:'ca-event',road:'50',kind:'change',time:at(90),new_status:'clear'}],coverage:{roads:[{road:'nv:US-50',coveredMs:0,unknownMs:120*minute}]}}},{id:'SR-431',data:{road:'nv:SR-28',since:at(0),until:at(120),events:[]}},{id:'SR-88',data:null}];
 const out=plain(p.run('decisionOutcome('+[receipt,null,null,roadData,Date.parse('2027-01-02T18:00:00Z')].map(JSON.stringify).join(',')+')'));
 assert.deepEqual(out.events.map(e=>e.id),['nv-event']);assert.equal(out.coverage[0].coveredMs,0);assert.equal(out.coverage[0].unknownMs,120*minute);assert.equal(out.coverage[1].unavailable,true);assert.equal(out.coverage[2].reason,'No qualifying Nevada SR-88 approach archive returned');
 const markup=p.run('decisionOutcomeMarkup('+JSON.stringify(receipt)+','+JSON.stringify(out)+')');assert.match(markup,/0.0h monitored; 2.0h unknown/);assert.match(markup,/No qualifying Nevada SR-88 approach archive returned/);assert.match(markup,/Dated Nevada closure report/);assert.doesNotMatch(markup,/ca-event/);
});

test('SR-88 history uses bounded monitor approach receipts, not other road events or inferred closure time',async()=>{
 const DB=database(),put=DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)'),diagnostic='z'.repeat(12000);
 const a=(m,over={})=>({checkedAt:at(m),status:'report',report:'Official SR-88 road listing',restrictionsVerified:true,incidentsVerified:true,comparison:'unchanged',previousCheckedAt:at(m-1),...over});
 const write=(m,approach,runStatus='partial')=>put.run('approach-'+m,at(m),at(m+0.1),runStatus,JSON.stringify({coverage:{diagnostic,...(approach?{approach88:approach}:{})}}));
 DB.sql.exec('BEGIN');
 for(let m=0;m<=1440;m++)write(m,a(m,{restrictionsVerified:false,incidentsVerified:true,comparison:'unverified',status:'unavailable'}));
 // Two complete checks, only one independently recorded report change.
 DB.sql.prepare('DELETE FROM monitor_runs WHERE id IN (?,?,?,?,?,?)').run('approach-5','approach-6','approach-7','approach-8','approach-9','approach-10');
 write(5,a(5));write(6,a(6,{status:'closure',comparison:'changed',report:'SR-88 closure notice. '+diagnostic}));
 write(7,a(7,{comparison:'conflict',status:'report'}));
 write(8,a(8,{checkedAt:at(6)})); // reused old clock must not become a new sample
 write(9,null);
 write(10,a(10,{comparison:'changed',status:'closure'}),'failed');
 DB.sql.exec('COMMIT');
 DB.sql.prepare('INSERT INTO road_events(id,road,time,new_status,report,source,kind) VALUES(?,?,?,?,?,?,?)').run('ca88','88',at(6),'closure','Wrong California SR-88 event','https://example.test','change');
 const captured=[],spy={...DB,prepare(query){const statement=DB.prepare(query);return {bind(...args){const bound=statement.bind(...args);return {...bound,async all(){const value=await bound.all();captured.push(JSON.stringify(value).length);return value}}}}}};
 const h=await archiveHistory({DB:spy},new URL('https://test/api/monitor/history?road=nv:SR-88&since='+at(0)+'&until='+at(1440)));
 assert.equal(h.road,'nv:SR-88');assert.equal(h.truncated,false);assert.deepEqual(h.events,[]);assert.deepEqual(h.baseline,[]);assert.equal(h.coverage,undefined);
 assert.equal(h.approach88.receipts,1438);assert.equal(h.approach88.missing,3);assert.equal(h.approach88.verified,3);assert.equal(h.approach88.unverified,1435);assert.equal(h.approach88.restrictionsVerified,3);assert.equal(h.approach88.incidentsVerified,1438);
 assert.equal(h.approach88.changes.length,1);assert.equal(h.approach88.changes[0].status,'closure');assert.equal(h.approach88.changes[0].checkedAt,at(6));assert.equal(h.approach88.changes[0].previousCheckedAt,at(5));assert.equal(h.approach88.changes[0].report.length,600);assert.equal(h.approach88.changes[0].reportTruncated,true);
 assert.equal(h.approach88.latest.status,null);assert.equal(h.approach88.latest.restrictionsVerified,false);assert.equal(h.approach88.latest.incidentsVerified,true);
 assert.ok(captured.length===1&&captured[0]<650000,'SQL projection must not transport raw large diagnostic records');
 assert.ok(DB.sql.prepare('SELECT length(detail) AS bytes FROM monitor_runs WHERE id=?').get('approach-5').bytes>12000);
 DB.sql.close();
});
test('W20 renders only qualified SR-88 changes and separate restriction/incident sample coverage',async()=>{
 const p=page({now:'2027-01-02T18:00:00Z'});await p.settle();
 const receipt={area:'rose',day:'2027-01-01',capturedAt:at(0),roads:[{id:'SR-88'}],operations:{mode:'none',source:'',lifts:[]}};
 const change={checkedAt:at(60),previousCheckedAt:at(59),status:'closure',report:'SR-88 closure notice',restrictionsVerified:true,incidentsVerified:true,comparison:'changed',reportTruncated:true};
 const h={road:'nv:SR-88',since:at(0),until:at(120),events:[{road:'88',kind:'change',id:'wrong',time:at(60),report:'California event'}],approach88:{receipts:3,missing:1,verified:1,unverified:2,restrictionsVerified:1,incidentsVerified:3,latest:{checkedAt:at(120),status:'report',comparison:'unverified',restrictionsVerified:false,incidentsVerified:true},changes:[change,{...change,checkedAt:at(70),restrictionsVerified:false,report:'unqualified road change'},{...change,checkedAt:at(180),report:'outside window'},{...change,comparison:'conflict',report:'disputed change'}],changesOmitted:0}};
 const out=plain(p.run('decisionOutcome('+[receipt,null,null,[{id:'SR-88',data:h}],Date.parse('2027-01-02T18:00:00Z')].map(JSON.stringify).join(',')+')'));
 assert.equal(out.coverage[0].coveredMs,null);assert.equal(out.events.length,0);assert.equal(out.coverage[0].approach88.changes.length,1);assert.equal(out.coverage[0].approach88.latest.status,null);
 const markup=p.run('decisionOutcomeMarkup('+JSON.stringify(receipt)+','+JSON.stringify(out)+')');
 assert.match(markup,/3 dated monitor approach receipts; 1 both restriction and incident checks qualified; 2 unverified; 1 missing/);
 assert.match(markup,/Restriction checks qualified 1; incident checks qualified 3/);assert.match(markup,/Road conditions unverified/);assert.match(markup,/SR-88 closure notice · Report excerpt truncated/);assert.match(markup,/No continuous passage or closure-duration estimate/);
 assert.doesNotMatch(markup,/California event|unqualified road change|outside window|disputed change/);
});
