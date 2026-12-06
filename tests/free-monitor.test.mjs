import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {database,ownerAllHours} from './database.mjs';
import {runMonitor} from '../worker/monitor.js';
import {parseLiftFeed} from '../worker/resorts.js';
import {ensureMonitorSchema} from '../worker/schema-maintenance.js';

const roads=()=>({roads:['80','50','88','89','267'].map(id=>({id,status:'clear',report:'No traffic restrictions for '+id,source:'https://roads.dot.ca.gov/roadscell.php?roadnumber='+id,fetchedAt:new Date().toISOString()}))});
const lift=parseLiftFeed(readFileSync('tests/fixtures/heavenly-lifts.html','utf8'),'heavenly');
const resorts=()=>({resorts:['heavenly','kirkwood','northstar','palisades'].map(id=>({id,observedAt:new Date().toISOString(),lift:{ok:true,...lift},relay:{ok:true,source:'https://example.test/'+id,posts:[]}}))});
function counted(DB){
 let calls=0,inside=false;const queries=[];
 return {get calls(){return calls},queries,reset(){calls=0;queries.length=0},prepare(q){return {bind(...args){const s=DB.prepare(q).bind(...args);return Object.fromEntries(['run','first','all'].map(method=>[method,async(...values)=>{if(!inside){calls++;queries.push(q)}return s[method](...values)}]))}}},async batch(statements){calls++;inside=true;try{return await DB.batch(statements)}finally{inside=false}}};
}

test('a complete unchanged five-highway four-resort armed cron stays within Free invocation limits',async()=>{
 const DB=database();ownerAllHours(DB);const metered=counted(DB),env={DB:metered,MONITOR_TRIGGER:'scheduled',RESEND_API_KEY:'fixture-only',ALERT_FROM_EMAIL:'from@example.test',ALERT_TO_EMAIL:'to@example.test'};
 const original=globalThis.fetch;let sends=0;globalThis.fetch=async()=>{sends++;throw Error('Idle check must not send')};
 try{
  await runMonitor(env,roads,resorts);
  DB.sql.exec("UPDATE monitor_runs SET started='2020-01-01T00:00:00Z'");metered.reset();
  const result=await runMonitor(env,roads,resorts);
  assert.equal(result.state,'ok');assert.equal(result.changes,0);assert.equal(sends,0);
  assert.ok(metered.calls<=40,'All cron phases and cleanup must fit shared Free budget; observed '+metered.calls);
  const run=DB.sql.prepare('SELECT detail FROM monitor_runs ORDER BY started DESC LIMIT 1').get(),detail=JSON.parse(run.detail);
  assert.equal(detail.storage.requests,metered.calls);assert.equal(detail.trigger,'scheduled');
  assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,9);
  assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM monitor_locks').get().n,0);
 }finally{globalThis.fetch=original}
});

test('schema repair backfills old queues once and never rescans them on a fresh isolate',async()=>{
 const DB=database();DB.sql.exec('DROP TABLE delivery_schedule');
 DB.sql.prepare("INSERT INTO email_outbox(id,event_id,payload,state,created,subscriber_id) VALUES('old-notice','old-event','','queued','2026-01-01','owner')").run();
 const metered=counted(DB);await ensureMonitorSchema(metered);
 assert.equal(DB.sql.prepare("SELECT next_prepare FROM delivery_schedule WHERE subscriber_id='owner'").get().next_prepare,0);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox WHERE id='old-notice'").get().n,1);
 const second=counted(DB);await ensureMonitorSchema(second);
 assert.equal(second.calls,1,'A new isolate only reads the tiny durable schema marker');
 assert.ok(second.queries.every(q=>!q.includes('FROM email_outbox')));
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM monitor_schema WHERE version='free-safe-v1'").get().n,1);
});
