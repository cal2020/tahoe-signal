import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {recordResortData,parseLiftFeed} from '../worker/resorts.js';
import {readFileSync} from 'node:fs';
const cfg={email_enabled:1,resorts:'["heavenly","kirkwood","northstar","palisades"]',resort_kinds:'["lifts","access","parking"]'};
const notice=(text)=>({snapshot:true,snapshotKey:'notices',messageId:'notice-'+text,publishedAt:null,text,source:'https://example.test/notices',categories:['parking']});
const feed=(posts,time='2026-12-06T08:00:00.000Z')=>({resorts:[{id:'northstar',observedAt:time,lift:{ok:false},relay:{ok:true,source:'https://example.test/notices',posts}}]});
function measured(DB){
 let calls=0,inside=false;const queries=[];
 return {get calls(){return calls},queries,prepare(query){return {bind(...args){const s=DB.prepare(query).bind(...args);return Object.fromEntries(['run','first','all'].map(method=>[method,async()=>{if(!inside){calls++;queries.push({query,args})}return s[method]()}]))}}},async batch(statements){calls++;inside=true;try{return await DB.batch(statements)}finally{inside=false}}};
}
test('unchanged undated notices never scan historical posts, regardless of retained archive size',async()=>{
 const DB=database();await recordResortData({DB},feed([notice('No notice')]),cfg);
 DB.sql.exec('BEGIN');for(let i=0;i<10000;i++)DB.sql.prepare("INSERT INTO road_events(id,road,time,new_status,report,source,kind,published) VALUES(?,'resort:northstar','2025-01-01','parking','{}','https://example.test','operations-post',NULL)").run('old-'+i);DB.sql.exec('COMMIT');
 const spy=measured(DB),out=await recordResortData({DB:spy},feed([notice('No notice')],'2026-12-06T08:01:00.000Z'),cfg);
 assert.equal(out.changes,0);assert.equal(spy.calls,2);assert.ok(spy.queries.every(q=>q.query.includes('FROM road_state')));
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,10001);
});
test('changed undated snapshots preserve returning states and dedupe retries through primary-key seeks',async()=>{
 const DB=database();await recordResortData({DB},feed([notice('Open')]),cfg);
 const spy=measured(DB);let changed=feed([notice('Full')],'2026-12-06T08:01:00.000Z');assert.equal((await recordResortData({DB:spy},changed,cfg)).changes,1);
 assert.equal(spy.calls,3);const lookup=spy.queries.find(q=>q.query.includes('FROM road_events'));assert.ok(lookup);const plan=DB.sql.prepare('EXPLAIN QUERY PLAN '+lookup.query).all(...lookup.args).map(r=>r.detail).join('\n');assert.match(plan,/SEARCH road_events USING COVERING INDEX sqlite_autoindex_road_events_1/);assert.doesNotMatch(plan,/SCAN road_events/);
 assert.equal((await recordResortData({DB},changed,cfg)).changes,0);assert.equal((await recordResortData({DB},feed([notice('Open')],'2026-12-06T08:02:00.000Z'),cfg)).changes,1);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,3);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,2);
});
test('failed atomic writes cannot advance a relay checkpoint past unrecorded events',async()=>{
 const DB=database();await recordResortData({DB},feed([notice('Open')]),cfg);const before=DB.sql.prepare("SELECT hash FROM road_state WHERE road='resort:northstar:relay'").get().hash;
 const failed={...DB,async batch(statements){return DB.batch([statements[0],DB.prepare("INSERT INTO monitor_locks(name,token,expires) VALUES(NULL,'invalid',0)").bind(),...statements.slice(1)])}};
 await assert.rejects(recordResortData({DB:failed},feed([notice('Full')],'2026-12-06T08:01:00.000Z'),cfg),/NOT NULL/);
 assert.equal(DB.sql.prepare("SELECT hash FROM road_state WHERE road='resort:northstar:relay'").get().hash,before);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,1);
 assert.equal((await recordResortData({DB},feed([notice('Full')],'2026-12-06T08:01:00.000Z'),cfg)).changes,1);
});
test('all four unchanged resort feeds use two database calls and timestamp-only updates stay silent',async()=>{
 const DB=database(),l=parseLiftFeed(readFileSync('tests/fixtures/heavenly-lifts.html','utf8'),'heavenly'),first={resorts:['heavenly','kirkwood','northstar','palisades'].map(id=>({id,observedAt:'2026-12-06T08:00:00.000Z',lift:{ok:true,...l},relay:{ok:true,source:'https://example.test',posts:[]}}))};
 await recordResortData({DB},first,cfg);for(const r of first.resorts){r.observedAt='2026-12-06T08:01:00.000Z';r.lift.issuedAt=r.observedAt}
 const spy=measured(DB);assert.equal((await recordResortData({DB:spy},first,cfg)).changes,0);assert.equal(spy.calls,2);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,4);
});

test('public status never scans retained outbox rows and legacy usage stays unknown',async()=>{
 const {archiveStatus}=await import('../worker/monitor.js'),DB=database();
 DB.sql.exec('BEGIN');for(let i=0;i<10000;i++)DB.sql.prepare("INSERT INTO email_outbox(id,event_id,payload,state,created) VALUES(?,'test','{}','accepted','2025-01-01')").run('retained-'+i);DB.sql.exec('COMMIT');
 const spy=measured(DB),status=await archiveStatus({DB:spy});
 assert.equal(spy.calls,3);assert.ok(spy.queries.every(q=>!q.query.includes('email_outbox')));assert.equal(status.email.policy.dailyLimit,40);assert.equal(status.email.policy.usedLast24Hours,null);assert.equal(status.email.policy.usageAvailable,false);assert.deepEqual(status.email.counts,[]);assert.equal(status.email.countsAvailable,false);
 const budget={usedLast24Hours:7,usedLast31Days:12,routineUsedLast24Hours:3};DB.sql.prepare('INSERT INTO monitor_runs(id,started,finished,status,detail) VALUES(?,?,?,?,?)').run('receipt','2026-12-06T08:00:00.000Z','2026-12-06T08:00:03.000Z','ok',JSON.stringify({trigger:'scheduled',email:{state:'ready',accepted:0,budget}}));
 const fresh=await archiveStatus({DB:spy});assert.equal(fresh.email.policy.usedLast24Hours,7);assert.equal(fresh.email.policy.usedLast31Days,12);assert.equal(fresh.email.policy.routineUsedLast24Hours,3);assert.equal(fresh.email.policy.usageAvailable,true);assert.equal(fresh.email.policy.observedAt,'2026-12-06T08:00:03.000Z');
});

test('pending read-index migration is idempotent after a partial or repeated application',()=>{
 const DB=database();assert.doesNotThrow(()=>DB.sql.exec(readFileSync('drizzle/0004_launch_read_indexes.sql','utf8')));
 for(const name of ['events_operations_order','events_recent_visible','email_attempted_window','email_queued_order'])assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE type='index' AND name=?").get(name).n,1);
});

test('a full 500-post relay window uses three calls, preserves edits and stays below D1 bind limits',async()=>{
 const DB=database(),posts=Array.from({length:500},(_,i)=>({messageId:'post-'+i,publishedAt:'2026-12-06T08:00:00.000Z',text:'Parking report '+i,source:'https://example.test/archive',categories:['parking']}));
 const make=(items,time)=>({resorts:[{id:'heavenly',observedAt:time,lift:{ok:false},relay:{ok:true,source:'https://example.test/archive',posts:items}}]});
 await recordResortData({DB},make(posts,'2026-12-06T08:00:00.000Z'),cfg);const updated=posts.map((p,i)=>i===400?{...p,text:'Parking report corrected'}:p),spy=measured(DB);
 assert.equal((await recordResortData({DB:spy},make(updated,'2026-12-06T08:01:00.000Z'),cfg)).changes,1);assert.equal(spy.calls,3);const lookup=spy.queries.find(q=>q.query.includes('FROM road_events'));assert.equal(lookup.args.length,1);assert.equal(JSON.parse(lookup.args[0]).length,500);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,501);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,1);
});

test('history bounds same-time imported baselines and run coverage without deleting retained data',async()=>{
 const {archiveHistory}=await import('../worker/monitor.js'),DB=database();DB.sql.exec('BEGIN');
 for(let i=0;i<10000;i++)DB.sql.prepare("INSERT INTO road_events(id,road,time,new_status,report,source,kind,published) VALUES(?,'resort:heavenly','2026-12-05T08:00:00.000Z','parking','{}','https://example.test','operations-baseline',NULL)").run('import-'+i);
 for(let i=0;i<2001;i++)DB.sql.prepare("INSERT INTO monitor_runs(id,started,status) VALUES(?,'2026-12-06T08:01:00.000Z','ok')").run('run-'+i);
 DB.sql.exec('COMMIT');let visits=0;DB.sql.function('audit_visit',()=>{visits++;return 1});const instrumented={...DB,prepare(query){return DB.prepare(query.includes('time=(SELECT')?query.replace(/ ORDER BY (?:rowid|id) LIMIT 101$/, match=>' AND audit_visit()=1'+match):query)}},spy=measured(instrumented);const out=await archiveHistory({DB:spy},new URL('https://example.test/api/monitor/history?since=2026-12-06T08:00:00.000Z&until=2026-12-06T09:00:00.000Z'));
 const baselines=spy.queries.filter(q=>q.query.includes('time=(SELECT'));assert.equal(baselines.length,18);for(const q of baselines){const plan=DB.sql.prepare('EXPLAIN QUERY PLAN '+q.query).all(...q.args).map(r=>r.detail).join('\n');assert.match(plan,/events_road_time/);assert.doesNotMatch(plan,/TEMP B-TREE|SCAN road_events/)}assert.equal(visits,101);
 assert.equal(out.baseline.length,100);assert.equal(out.runs.length,2000);assert.equal(out.baselineTruncated,true);assert.equal(out.runsTruncated,true);assert.equal(out.eventsTruncated,false);assert.equal(out.truncated,true);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,10000);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM monitor_runs').get().n,2001);
});
