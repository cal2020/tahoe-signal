import test from 'node:test';
import assert from 'node:assert/strict';
import {database,ownerAllHours} from './database.mjs';
import {budgetD1,d1CanSpend,d1Remaining} from '../worker/d1-budget.js';
import {queueSubscriberEvents,subscriptionDefaults,subscriptionAPI} from '../worker/subscriptions.js';
import {flushOutbox} from '../worker/delivery.js';
const now=Date.parse('2026-12-05T20:00:00Z'),at=new Date(now).toISOString();
const envFor=DB=>({DB,RESEND_API_KEY:'fixture-only',ALERT_FROM_EMAIL:'from@example.test',ALERT_TO_EMAIL:'owner@example.test'});
function event(DB,id,old='clear',next='clear'){
 DB.sql.prepare('INSERT INTO road_events(id,road,time,old_status,new_status,old_report,report,source,kind) VALUES(?,?,?,?,?,?,?,?,?)').run(id,'80',at,old,next,'Before','After '+id,'https://source.example.test','change');
}
function notice(DB,id,subscriber='owner'){
 DB.sql.prepare("INSERT INTO email_outbox(id,event_id,payload,state,created,subscriber_id) VALUES(?,?,?,'queued',?,?)").run('notice-'+id,id,'',at,subscriber);
}
function observe(DB){
 const queries=[],prepare=DB.prepare.bind(DB);
 DB.prepare=q=>{const st=prepare(q);return {bind(...args){const s=st.bind(...args);return Object.fromEntries(Object.entries(s).map(([m,fn])=>[m,async(...values)=>{queries.push(q);return fn(...values)}]))}}};return queries;
}
async function sending(fn){const original=globalThis.fetch,calls=[];globalThis.fetch=async(url,options)=>{calls.push(options);return Response.json({id:'receipt-'+calls.length})};try{await fn(calls)}finally{globalThis.fetch=original}}

test('D1 budget counts an atomic batch once and refuses work before its hard limit',async()=>{
 const DB=database(),wrapped=budgetD1(DB,2);await wrapped.batch([wrapped.prepare('SELECT 1 n').bind(),wrapped.prepare('SELECT 2 n').bind()]);
 assert.equal(wrapped.__d1Budget.used,1);assert.equal(d1Remaining(wrapped),1);assert.equal(d1CanSpend(wrapped,1,1),false);
 assert.equal((await wrapped.prepare('SELECT 3 n').bind().first()).n,3);assert.equal(wrapped.__d1Budget.used,2);
 await assert.rejects(wrapped.prepare('SELECT 4 n').bind().all(),/budget exhausted/);assert.equal(wrapped.__d1Budget.used,2);
 assert.equal(budgetD1(wrapped,100),wrapped,'Nested phases cannot reset the budget');assert.equal(wrapped.__d1Budget.measured,false,'Mocks without row metadata must not claim measured zero reads');
});
test('D1 row metrics retain first and batch metadata and become unknown after a failed query',async()=>{
 const native={prepare(){return {bind(){return this},async all(){return {results:[{n:7}],meta:{rows_read:3,rows_written:0}}},async first(){throw Error('first discards metadata')},async run(){return {meta:{rows_read:1,rows_written:2}}}}},async batch(stmts){return Promise.all(stmts.map(s=>s.run()))}};
 const DB=budgetD1(native,8);assert.equal(await DB.prepare('SELECT').bind().first('n'),7);await DB.batch([DB.prepare('UPDATE').bind(),DB.prepare('UPDATE').bind()]);
 assert.deepEqual(DB.__d1Budget,{used:2,limit:8,rowsRead:5,rowsWritten:4,measured:true});
 const broken=budgetD1({prepare(){return {bind(){return this},async all(){throw Error('quota')}}}},2);await assert.rejects(broken.prepare('SELECT').bind().all(),/quota/);assert.equal(broken.__d1Budget.measured,false);
});
test('cooldown is durable across drains and does not reread joined notices before due',()=>sending(async calls=>{
 const DB=database();ownerAllHours(DB);event(DB,'first');notice(DB,'first');await flushOutbox(envFor(DB),now);
 event(DB,'waiting');notice(DB,'waiting');await flushOutbox(envFor(DB),now+1000);assert.equal(calls.length,1);
 const due=DB.sql.prepare('SELECT next_attempt FROM email_outbox WHERE id=?').get('notice-waiting').next_attempt;assert.ok(due>=now+30*60000);
 const queries=observe(DB),wrapped=budgetD1(DB,20);await flushOutbox(envFor(wrapped),now+60000);assert.equal(calls.length,1);assert.ok(wrapped.__d1Budget.used<=6);
 assert.ok(!queries.some(q=>q.includes('joined_event_id')));assert.ok(!queries.some(q=>q.includes('COUNT(*) monthly')),'No monthly reservation scan while nothing is due');
 await flushOutbox(envFor(DB),now+31*60000);assert.equal(calls.length,2);assert.equal(DB.sql.prepare('SELECT state FROM email_outbox WHERE id=?').get('notice-waiting').state,'included');
}));
test('provider quota defers durable work without minute-by-minute payload or budget scans',()=>sending(async calls=>{
 const DB=database();ownerAllHours(DB);
 for(let i=0;i<80;i++)DB.sql.prepare("INSERT INTO email_outbox(id,event_id,payload,state,attempts,created,first_attempt) VALUES(?,'test','{}','accepted',1,?,?)").run('prior-'+i,at,at);
 event(DB,'deferred');notice(DB,'deferred');assert.equal((await flushOutbox(envFor(DB),now)).state,'budget_deferred');
 const queries=observe(DB);for(let turn=1;turn<=5;turn++){const wrapped=budgetD1(DB,20);await flushOutbox(envFor(wrapped),now+turn*60000);assert.ok(wrapped.__d1Budget.used<=6)}
 assert.equal(calls.length,0);assert.ok(!queries.some(q=>q.includes('joined_event_id')||q.includes('COUNT(*) monthly')));
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,1);assert.equal(DB.sql.prepare('SELECT state FROM email_outbox WHERE id=?').get('notice-deferred').state,'bundled');
 await flushOutbox(envFor(DB),now+86400002);assert.equal(calls.length,1);
}));
test('insufficient invocation budget leaves fanout cursors and notices untouched',async()=>{
 const DB=database(),preferences={...subscriptionDefaults(),roads:['80']};DB.sql.prepare('INSERT INTO subscribers(id,email,preferences,created,updated) VALUES(?,?,?,?,?)').run('person','person@example.test',JSON.stringify(preferences),at,at);event(DB,'work');
 const wrapped=budgetD1(DB,4);assert.equal((await queueSubscriberEvents({DB:wrapped},{},now)).state,'work_deferred');assert.equal(wrapped.__d1Budget.used,0);assert.equal(DB.sql.prepare('SELECT cursor FROM subscribers').get().cursor,0);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});
test('batched fanout commits notices and cursors atomically and retries without duplicates',async()=>{
 const DB=database(),preferences={...subscriptionDefaults(),roads:['80']};for(let i=0;i<6;i++)DB.sql.prepare('INSERT INTO subscribers(id,email,preferences,created,updated) VALUES(?,?,?,?,?)').run('person'+i,'person'+i+'@example.test',JSON.stringify(preferences),at,at);for(let i=0;i<60;i++)event(DB,'event-'+i);
 let fail=true;
 const prepare=DB.prepare.bind(DB);DB.prepare=query=>{const statement=prepare(query);return {bind(...args){const bound=statement.bind(...args);if(query.startsWith('UPDATE subscribers SET cursor='))return {...bound,async run(){if(fail){fail=false;throw Error('interrupted page')}return bound.run()}};return bound}}};
 await assert.rejects(queueSubscriberEvents({DB},{},now),/interrupted page/);assert.equal(DB.sql.prepare('SELECT SUM(cursor) n FROM subscribers').get().n,0);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
 for(let i=0;i<4;i++){const wrapped=budgetD1(DB,5);await queueSubscriberEvents({DB:wrapped},{},now+i*60000);assert.ok(wrapped.__d1Budget.used<=3)}
 assert.equal(DB.sql.prepare('SELECT MIN(cursor) n FROM subscribers').get().n,60);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,360);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM delivery_schedule WHERE next_prepare=0').get().n,6);
 const idle=budgetD1(DB,5);await queueSubscriberEvents({DB:idle},{},now+300000);assert.equal(idle.__d1Budget.used,1);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,360);
});
test('source-created owner notices wake an idle schedule and provider sends remain bounded',()=>sending(async calls=>{
 const DB=database();ownerAllHours(DB);DB.sql.prepare('INSERT INTO delivery_schedule(subscriber_id,last_prepared,next_prepare) VALUES(?,0,NULL)').run('owner');event(DB,'urgent','clear','closure');notice(DB,'urgent');
 const wrapped=budgetD1(DB,20);await flushOutbox(envFor(wrapped),now);assert.equal(calls.length,1);assert.ok(wrapped.__d1Budget.used<=18);assert.equal(DB.sql.prepare('SELECT next_prepare FROM delivery_schedule WHERE subscriber_id=?').get('owner').next_prepare,null);
}));

test('private preference reads stay isolated and never count retained delivery history',async()=>{
 const DB=database();ownerAllHours(DB);for(let i=0;i<5000;i++)DB.sql.prepare("INSERT INTO email_outbox(id,event_id,payload,state,created) VALUES(?,'test','{}','accepted',?)").run('retained-'+i,at);
 const queries=observe(DB),response=await subscriptionAPI(new Request('https://site.test/api/monitor/subscription',{headers:{'oai-authenticated-user-id':'owner-user','oai-authenticated-user-email':'owner@example.test'}}),envFor(DB),{email_enabled:1,roads:'["80"]'}),body=await response.json();
 assert.equal(body.signedIn,true);assert.equal(body.email,'to@example.test');assert.equal(body.delivery.countsAvailable,false);assert.deepEqual(body.delivery.counts,[]);assert.ok(!queries.some(q=>q.includes('email_outbox')));assert.ok(!JSON.stringify(body).includes('retained-'));
});

test('irrelevant imported baselines advance fanout without waking an email budget scan',async()=>{
 const DB=database(),preferences={...subscriptionDefaults(),roads:['80']};DB.sql.prepare('INSERT INTO subscribers(id,email,preferences,created,updated) VALUES(?,?,?,?,?)').run('person','person@example.test',JSON.stringify(preferences),at,at);event(DB,'baseline');DB.sql.exec("UPDATE road_events SET kind='baseline'");
 await queueSubscriberEvents({DB},{},now);assert.equal(DB.sql.prepare('SELECT cursor FROM subscribers').get().cursor,1);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM delivery_schedule').get().n,0);
 const queries=observe(DB);assert.equal((await flushOutbox(envFor(DB),now)).state,'idle');assert.ok(!queries.some(q=>q.includes('COUNT(*) monthly')));
});
