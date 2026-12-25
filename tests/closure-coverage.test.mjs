import test from 'node:test';
import assert from 'node:assert/strict';
import {overnightReport,archiveHistory} from '../worker/monitor.js';
import {database} from './database.mjs';
const minute=60000,origin=Date.parse('2026-12-06T00:00:00.000Z'),at=m=>new Date(origin+m*minute).toISOString();
const run=(m,status='ok',unavailableRoads=[])=>({started:at(m),finished:at(m),status,detail:JSON.stringify({unavailableRoads})});
const series=(a,b)=>Array.from({length:b-a+1},(_,i)=>run(a+i));
const history=(overrides={})=>({since:at(0),until:at(60),events:[],baseline:[{road:'89',time:at(-1),new_status:'closure'}],runs:series(0,60),...overrides});
test('real 17h20 monitoring outage never becomes a 24h closure-report estimate',()=>{
 const result=overnightReport(history({until:at(1440),runs:[...series(0,175),...series(1215,1440)]}),'89');assert.equal(result.closureMs,400*minute);assert.equal(result.unknownMs,1040*minute);assert.equal(result.coveredMs+result.unknownMs,1440*minute);
});
test('overnight window crossing recovered-service gap counts only the observed 55 minutes',()=>{
 const result=overnightReport(history({since:at(120),until:at(840),runs:series(120,175)}),'89');assert.equal(result.closureMs,55*minute);assert.equal(result.unknownMs,665*minute);
});
test('failed and road-unavailable receipts prevent bridging between neighboring successes',()=>{
 for(const failure of [run(5,'failed'),run(5,'partial',['89']),{...run(5,'partial'),detail:'not JSON'},{...run(5),finished:null}]){const runs=series(0,10);runs[5]=failure;const result=overnightReport(history({until:at(10),runs}),'89');assert.equal(result.closureMs,8*minute);assert.equal(result.unknownMs,2*minute)}
});
test('partial resort failure preserves a road only when its success is explicit',()=>{
 const runs=series(0,10);runs[5]=run(5,'partial',[]);assert.equal(overnightReport(history({until:at(10),runs}),'89').closureMs,10*minute);
});
test('uncovered head and tail stay unknown despite a closed baseline',()=>{
 const result=overnightReport(history({runs:series(10,50)}),'89');assert.equal(result.closureMs,40*minute);assert.equal(result.unknownMs,20*minute);assert.equal(overnightReport(history({runs:[] }),'89').unknownMs,60*minute);
});
test('nearest before/after receipts bracket historical window boundaries',()=>{
 const result=overnightReport(history({since:at(5),until:at(55),runs:[10,20,30,40,50].map(m=>run(m)),runBefore:run(0),runAfter:run(60)}),'89');assert.equal(result.closureMs,50*minute);assert.equal(result.unknownMs,0);
});
test('truncated run receipts cannot bridge omitted history from the pre-window receipt',()=>{
 const result=overnightReport(history({until:at(10),runs:series(5,10),runBefore:run(-1),runsTruncated:true}),'89');assert.equal(result.closureMs,5*minute);assert.equal(result.unknownMs,5*minute);
});
test('unknown report status before first event and after failures is never closure time',()=>{
 const result=overnightReport(history({baseline:[],events:[{road:'89',time:at(20),new_status:'closure'},{road:'89',time:at(40),new_status:'clear'}]}),'89');assert.equal(result.closureMs,20*minute);assert.equal(result.coveredMs,40*minute);assert.equal(result.unknownMs,20*minute);
});
test('incomplete events/baselines make all closure duration unknown',()=>{
 for(const flag of ['eventsTruncated','baselineTruncated']){const result=overnightReport(history({[flag]:true}),'89');assert.equal(result.closureMs,null);assert.equal(result.unknownMs,60*minute)}
});
test('archive adds indexed edge receipts and coverage while preserving every stored event',async()=>{
 const DB=database();for(const m of [-1,0,1,2,30,31,32,61])DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)').run('run-'+m,at(m),at(m),'ok','{"unavailableRoads":[]}');DB.sql.prepare('INSERT INTO road_events(id,road,time,new_status,report,source,kind) VALUES(?,?,?,?,?,?,?)').run('closed','89',at(-5),'closure','Closed','official','baseline');const result=await archiveHistory({DB},new URL('https://test/api/monitor/history?since='+at(0)+'&until='+at(60)));assert.equal(result.runBefore.started,at(-1));assert.equal(result.runAfter.started,at(61));const coverage=result.coverage.roads.find(r=>r.road==='89');assert.equal(coverage.closureMs,4*minute);assert.equal(coverage.unknownMs,56*minute);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,1);for(const direction of ['ASC','DESC']){const plan=DB.sql.prepare('EXPLAIN QUERY PLAN SELECT started,finished,status,detail FROM monitor_runs WHERE started '+(direction==='ASC'?'>':'<')+' ? ORDER BY started '+direction+' LIMIT 1').all(at(0));assert.match(JSON.stringify(plan),/monitor_runs_started/);assert.doesNotMatch(JSON.stringify(plan),/TEMP B-TREE/)}DB.sql.close();
});
test('seasonal Monitor Pass closure does not count as a Tahoe active segment closure',()=>{
 const season='[IN THE CENTRAL CALIFORNIA AREA & SIERRA NEVADA]\nIs closed from the Jct of US 395 (Mono Co) to the Jct of SR 4 /Monitor Pass/ (Alpine Co) - For the Winter - Motorists are advised to use an alternate route';
 const first=history({baseline:[{road:'89',time:at(-1),new_status:'closure',report:season}]});assert.equal(overnightReport(first,'89').closureMs,0);
 first.events=[{road:'89',time:at(30),new_status:'closure',report:season+'\n[IN THE NORTHERN CALIFORNIA AREA]\nIs closed from Tahoe City to Olympic Valley'}];assert.equal(overnightReport(first,'89').closureMs,30*minute);
});
test('US-50 archived detached construction predicate is not counted as a Sierra closure',()=>{
 const bad='is closed from 2300 hrs each night to 0500 hrs each morning Sunday thru Thursday thru 12/24/26 - Due to construction';
 const h=history({baseline:[{road:'50',time:at(-1),new_status:'closure',report:bad+'\nChains are required on all vehicles from Sly Park to Meyers (El Dorado Co)'}]});
 assert.equal(overnightReport(h,'50').closureMs,0);assert.equal(overnightReport(h,'50').coveredMs,60*minute);
 h.baseline[0].report=bad;assert.equal(overnightReport(h,'50').unknownMs,60*minute);
 h.baseline[0].report='Is closed from Meyers to Twin Bridges';assert.equal(overnightReport(h,'50').closureMs,60*minute);
});

test('archived connector closures do not count as highway closure hours',()=>{
 const local='The westbound connector to westbound SR 20 (Nevada Co) is closed - Due to a traffic collision\nWestbound traffic is reduced to 1 lane at the Jct of SR 20 (Nevada Co)';
 const closed=report=>overnightReport(history({baseline:[{road:'80',time:at(-1),new_status:'closure',report}]}),'80');
 assert.equal(closed(local).closureMs,0);assert.equal(closed(local).coveredMs,60*minute);assert.equal(closed('Is closed from Colfax to Truckee').closureMs,60*minute);
});
