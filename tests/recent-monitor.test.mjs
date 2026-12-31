import test from 'node:test';
import assert from 'node:assert/strict';
import {monitorAPI} from '../worker/monitor.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
test('a burst of highway updates cannot displace resort changes or expose private run details',async()=>{
 const DB=database(),at=n=>new Date(Date.now()-60000*n).toISOString();
 const event=DB.sql.prepare("INSERT INTO road_events(id,road,time,new_status,report,source,kind) VALUES(?,?,?,'advisory','check','source',?)");
 for(let i=1;i<=5;i++)event.run('road'+i,'80',at(i),'change');
 event.run('lift','resort:rose',at(6),'lift-change');
 event.run('old','resort:rose',at(190),'lift-change');
 event.run('initial','resort:rose',at(2),'lift-baseline');
 const run=DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)');
 run.run('one',at(3),at(2),'partial',JSON.stringify({unavailableRoads:['nv:I-80','private'],incomplete:['nv:I-80','50'],other:'private'}));
 run.run('two',at(1),null,'running','private');
 const d=await (await monitorAPI(new Request('https://example.org/api/monitor/latest'),{DB})).json();
 assert.deepEqual(d.latest.map(e=>e.id),['road1','road2','road3','lift']);
 assert.deepEqual(d.lastRun.gaps,['50','nv:I-80']);assert.equal(d.lastRun.status,'partial');
 assert.doesNotMatch(JSON.stringify(d),/private/);
});
test('missing coverage remains visible with events and after a failed refresh',async()=>{
 const p=page({now:'2026-12-31T04:00:00Z'});await p.settle();
 p.run("Object.assign(state,{latestError:false,latestLoading:false,latestCheckedAt:Date.now(),latestObserved:new Date().toISOString(),latestStatus:'partial',latestGaps:['nv:I-80','50'],latestServerEvents:[{serverId:'a',text:'Wind advisory',time:new Date().toISOString()}]})");
 assert.match(p.run('wxRecent()'),/coverage incomplete.*I-80 NV, US-50 CA.*Wind advisory/);
 p.run('state.latestError=true');assert.match(p.run('wxRecent()'),/could not be checked.*Previous.*Wind advisory/);
});
