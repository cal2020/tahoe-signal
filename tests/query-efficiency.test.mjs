import test from 'node:test';
import assert from 'node:assert/strict';
import {database,ownerAllHours} from './database.mjs';
import {archiveHistory,roadSnapshots,monitorAPI} from '../worker/monitor.js';
import {resortStatus} from '../worker/resorts.js';
import {emailBudget,flushOutbox} from '../worker/delivery.js';

function observed(DB){
 const queries=[];
 return {queries,prepare(query){return {bind(...args){const statement=DB.prepare(query).bind(...args);return {async all(){queries.push({query,args});return statement.all()},async first(){queries.push({query,args});return statement.first()},async run(){if(/^SELECT/i.test(query))queries.push({query,args});return statement.run()}}}}},batch:DB.batch};
}
function event(DB,id,road,time,kind='change',published=null){
 const report=kind.startsWith('operations')?JSON.stringify({messageId:id,text:id,categories:['parking'],source:'https://example.test',publishedAt:published}):'Report '+id;
 DB.sql.prepare('INSERT INTO road_events(id,road,time,new_status,report,source,kind,published) VALUES(?,?,?,?,?,?,?,?)').run(id,road,time,'clear',report,'https://example.test',kind,published);
}
function plans(DB,entries){return entries.flatMap(({query,args})=>DB.sql.prepare('EXPLAIN QUERY PLAN '+query).all(...args).map(p=>p.detail)).join('\n')}

test('history baseline seeks each supported stream instead of rescanning the entire event archive',async()=>{
 const DB=database();
 // A large old import makes an accidental per-row correlated baseline costly.
 DB.sql.exec('BEGIN');
 for(let i=0;i<10000;i++)event(DB,'import-'+i,'resort:heavenly','2026-11-01T00:00:00.000Z','operations-baseline','2026-10-31T00:00:00.000Z');
 for(const road of ['80','50','88','89','267','resort:heavenly','resort:kirkwood','resort:palisades','resort:northstar'])event(DB,'latest-'+road,road,'2026-12-04T23:00:00.000Z');
 event(DB,'same-time-post','resort:heavenly','2026-12-04T23:00:00.000Z','operations-post');
 event(DB,'in-window','80','2026-12-05T01:00:00.000Z');
 DB.sql.exec('COMMIT');
 const spy=observed(DB),history=await archiveHistory({DB:spy},new URL('https://test/api/monitor/history?since=2026-12-05T00:00:00.000Z&until=2026-12-05T02:00:00.000Z'));
 assert.equal(history.events.length,1);
 assert.equal(history.baseline.length,10,'Timestamp ties are preserved without returning older imported posts');
 assert.ok(history.baseline.every(e=>e.time==='2026-12-04T23:00:00.000Z'));
 assert.equal(history.baseline.find(e=>e.road==='80').id,'latest-80');
 const baseline=spy.queries.filter(q=>q.query.includes('time=(SELECT'));
 assert.equal(baseline.length,19);
 const plan=plans(DB,baseline);
 assert.doesNotMatch(plan,/CORRELATED|SCAN road_events/);
 assert.match(plan,/SEARCH road_events USING (?:COVERING )?INDEX events_road_time/);
});

test('public road snapshots read only road state keys, regardless of history and subscriber count',async()=>{
 const DB=database(),now=new Date().toISOString();
 for(const road of ['80','50','88','89','267','resort:heavenly','resort:heavenly:relay'])DB.sql.prepare('INSERT INTO road_state VALUES(?,?,?,?,?,?,?)').run(road,'hash','clear','report',now,now,'https://example.test');
 const spy=observed(DB),response=await monitorAPI(new Request('https://test/api/monitor/roads'),{DB:spy});
 assert.equal(response.status,200);const data=await response.json();
 assert.equal(data.available,true);assert.equal(data.roads.length,5);
 assert.equal(data.email,undefined);assert.equal(data.settings,undefined);
 assert.equal(spy.queries.length,1);
 assert.ok(spy.queries.every(q=>!q.query.includes('email_outbox')&&!q.query.includes('monitor_runs')));
 assert.match(plans(DB,spy.queries),/SEARCH road_state USING INDEX sqlite_autoindex_road_state_1/);
});

test('resort operation reads use ordered partial indexes rather than sorting the full post archive',async()=>{
 const DB=database();
 DB.sql.exec('BEGIN');for(let i=0;i<1000;i++)event(DB,'post-'+i,'resort:heavenly','2026-12-05T00:00:00.000Z','operations-post',new Date(Date.UTC(2026,11,1)+i*60000).toISOString());DB.sql.exec('COMMIT');
 const spy=observed(DB),data=await resortStatus({DB:spy});
 assert.equal(data.resorts.find(r=>r.id==='heavenly').posts.length,100);
 assert.equal(data.resorts.find(r=>r.id==='heavenly').posts[0].messageId,'post-999');
 const plan=plans(DB,spy.queries.filter(q=>q.query.includes('ORDER BY COALESCE')));
 assert.match(plan,/events_operations_order/);
 assert.doesNotMatch(plan,/TEMP B-TREE|SCAN road_events/);
});

test('rolling budget scans seek the attempted-message time window and retain exact reservations',async()=>{
 const DB=database(),now=Date.parse('2026-12-05T20:00:00.000Z');
 for(const [id,time,attempts] of [['old','2025-01-01T00:00:00.000Z',1],['digest-routine-recent','2026-12-05T18:00:00.000Z',1],['digest-urgent-recent','2026-12-05T19:00:00.000Z',2],['unsent','2026-12-05T19:00:00.000Z',0]])DB.sql.prepare('INSERT INTO email_outbox(id,event_id,payload,state,created,attempts,first_attempt) VALUES(?,?,?,?,?,?,?)').run(id,'test','{}','queued',time,attempts,time);
 const spy=observed(DB),budget=await emailBudget(spy,now);
 assert.equal(budget.usedLast24Hours,2);assert.equal(budget.usedLast31Days,2);assert.equal(budget.routineUsedLast24Hours,1);
 assert.match(plans(DB,spy.queries),/email_attempted_window/);
 assert.doesNotMatch(plans(DB,spy.queries),/SCAN email_outbox/);
});


test('bounded subscriber queue preparation seeks both ends of its queued-date index instead of sorting retained outbox',async()=>{
 const DB=database(),now=Date.parse('2026-12-05T20:00:00.000Z'),at=new Date(now).toISOString(),preferences=ownerAllHours(DB);
 preferences.roads=['50'];preferences.resorts={};DB.sql.prepare('UPDATE subscribers SET preferences=? WHERE id=?').run(JSON.stringify(preferences),'owner');
 DB.sql.exec('BEGIN');
 for(let i=0;i<10000;i++)DB.sql.prepare("INSERT INTO email_outbox(id,event_id,payload,state,created) VALUES(?,'test','{}','accepted',?)").run('retained-'+i,at);
 for(let i=0;i<200;i++){event(DB,'queued-event-'+i,'80',at);DB.sql.prepare("INSERT INTO email_outbox(id,event_id,payload,state,created) VALUES(?,?,?,'queued',?)").run('notice-'+i,'queued-event-'+i,'',at)}
 DB.sql.exec('COMMIT');const spy=observed(DB);
 await flushOutbox({DB:spy,RESEND_API_KEY:'fixture-only',ALERT_FROM_EMAIL:'from@example.test',ALERT_TO_EMAIL:'owner@example.test'},now);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox WHERE state='cancelled'").get().n,40);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox WHERE state='queued'").get().n,160,'Unvisited notices remain durable');
 const pending=spy.queries.filter(q=>q.query.includes("WHERE o.subscriber_id=? AND o.state='queued' AND o.attempts=0"));
 assert.equal(pending.length,2,'Both oldest and newest notices are read by bounded indexed queries');
 assert.ok(pending.every(q=>/LIMIT 20$/.test(q.query)));
 assert.ok(pending.some(q=>q.query.includes('o.created DESC'))&&pending.some(q=>q.query.includes('o.created ASC')));
 const plan=plans(DB,pending);assert.match(plan,/email_queued_order/);assert.doesNotMatch(plan,/TEMP B-TREE|SCAN (?:email_outbox|o)\b/);
});
