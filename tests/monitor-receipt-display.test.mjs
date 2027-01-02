import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
import {archiveStatus} from '../worker/monitor.js';

const now='2027-01-02T02:59:00.000Z';
const running={started:'2027-01-02T02:58:49.188Z',finished:null,status:'running'};
const previous={started:'2027-01-02T02:57:49.116Z',finished:'2027-01-02T02:58:00.976Z',status:'partial'};
test('History and Alerts keep the last completed scheduled receipt while the next poll runs',async()=>{
 const app=page({now});await app.settle();
 const status={settings:{enabled:true},stale:false,lastRun:running,lastScheduledRun:previous};
 const show=d=>app.run('monitorReceiptPresentation('+JSON.stringify(d)+')');
 let view=show(status);
 assert.match(view.health,/Check in progress since/);assert.match(view.health,/Last completed scheduled check/);assert.match(view.health,/Partial source coverage/);
 assert.doesNotMatch(view.health,/interrupted|failed/i);
 assert.match(view.notice,/New check in progress.*partial source coverage/);
 const failed={...status,lastRun:{...running,finished:now,status:'failed'}};
 assert.match(show(failed).health,/Source check failed/);
 assert.match(show({...status,stale:true}).health,/Check not confirmed complete.*Receipt overdue/);
 assert.match(show({...status,lastScheduledRun:null}).health,/No completed check verified/);
 assert.match(show({...status,lastRun:{...running,started:'2027-01-02T03:59:00Z'}}).health,/Latest check unverified/);
 assert.match(show({...status,settings:{enabled:false}}).health,/History refresh paused/);
 assert.match(show({...status,lastRun:{...previous,status:'ok'},lastScheduledRun:null}).health,/Last completed check.*Source check completed/);
 assert.match(show({...status,lastCompletedRun:{...previous,finished:'2027-01-02T02:58:15Z',status:'ok'}}).health,/Last completed check.*Source check completed/);
 assert.match(show({...status,lastScheduledRun:{...previous,started:'2027-01-02T02:58:01Z'}}).health,/No completed check verified/);
});
test('native monitor status retains the completed receipt and its dated email budget instead of taking the running row as evidence',async()=>{
 const DB=database();
 const q=DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)');
 const budget={usedLast24Hours:1,usedLast31Days:2,routineUsedLast24Hours:1};
 q.run('completed',previous.started,previous.finished,'partial',JSON.stringify({trigger:'scheduled',email:{budget}}));
 q.run('running',running.started,null,'running',JSON.stringify({trigger:'scheduled'}));
 const status=await archiveStatus({DB});
 assert.equal(status.lastRun.id,'running');assert.equal(status.lastCompletedRun.id,'completed');assert.equal(status.lastScheduledRun.id,'completed');
 assert.equal(status.email.policy.observedAt,previous.finished);assert.equal(status.email.policy.usedLast24Hours,1);
 const latest=await (await import('../worker/monitor.js')).monitorAPI(new Request('https://example.test/api/monitor/latest'),{DB},async()=>({roads:[]}));
 const data=await latest.json();assert.equal(data.lastRun.finished,previous.finished);assert.equal(data.lastRun.status,'partial');
});
