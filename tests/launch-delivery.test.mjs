import test from 'node:test';
import assert from 'node:assert/strict';
import {database,ownerAllHours} from './database.mjs';
import {flushOutbox,formatDigest} from '../worker/delivery.js';
import {budgetD1} from '../worker/d1-budget.js';
import {subscriptionDefaults} from '../worker/subscriptions.js';
const now=Date.parse('2026-12-05T20:00:00Z'),at=new Date(now).toISOString();
const envFor=DB=>({DB,RESEND_API_KEY:'fixture-only',ALERT_FROM_EMAIL:'from@example.test',ALERT_TO_EMAIL:'owner@example.test',MONITOR_SERVICE_TOKEN:'fixture-only-service'});
function profile(DB,n,road='80'){
 const id='person-'+String(n).padStart(64,'0'),p={...subscriptionDefaults(),roads:[road],quietResorts:false,cadenceMinutes:180};
 DB.sql.prepare('INSERT INTO subscribers(id,email,enabled,preferences,cursor,created,updated,last_delivered) VALUES(?,?,1,?,0,?,?,?)').run(id,'person'+n+'@example.test',JSON.stringify(p),new Date(now-3600000+n).toISOString(),at,new Date(now-60000).toISOString());DB.sql.prepare('INSERT INTO delivery_schedule(subscriber_id,last_prepared,next_prepare) VALUES(?,0,0)').run(id);return id;
}
function event(DB,id,road='80',before='clear',after='clear'){
 DB.sql.prepare('INSERT INTO road_events(id,road,time,old_status,new_status,old_report,report,source,kind) VALUES(?,?,?,?,?,?,?,?,?)').run(id,road,at,before,after,'Previous report','Report '+id,'https://source.example.test/'+id,'change');
}
function notice(DB,id,eventId,subscriber='owner'){
 DB.sql.prepare("INSERT INTO email_outbox(id,event_id,payload,state,created,subscriber_id) VALUES(?,?,?,'queued',?,?)").run(id,eventId,'',at,subscriber);
}
function apiCounter(DB){
 let count=0,inBatch=false;const prepare=DB.prepare.bind(DB),batch=DB.batch.bind(DB);
 DB.prepare=query=>({bind(...args){const statement=prepare(query).bind(...args);return Object.fromEntries(Object.entries(statement).map(([method,fn])=>[method,async(...values)=>{if(!inBatch)count++;return fn(...values)}]))}});
 DB.batch=async statements=>{count++;inBatch=true;try{return await batch(statements)}finally{inBatch=false}};
 return ()=>count;
}
async function sender(fn){const original=globalThis.fetch,calls=[];globalThis.fetch=async(url,options)=>{calls.push(JSON.parse(options.body));return Response.json({id:'receipt-'+calls.length})};try{await fn(calls)}finally{globalThis.fetch=original}}

test('cadence-ineligible older subscribers cannot starve another subscriber urgent highway alert',()=>sender(async calls=>{
 const DB=database(),env=envFor(DB);
 for(let n=1;n<=9;n++){
  const id=profile(DB,n);
  DB.sql.prepare("INSERT INTO email_outbox(id,event_id,payload,state,attempts,created,first_attempt,subscriber_id) VALUES(?,'test','{}','accepted',1,?,?,?)").run('digest-routine-old-'+n,new Date(now-60000).toISOString(),new Date(now-60000).toISOString(),id);
  event(DB,'routine-'+n);notice(DB,'notice-routine-'+n,'routine-'+n,id);
 }
 const urgent=profile(DB,10,'50');event(DB,'urgent','50','clear','closure');notice(DB,'notice-urgent','urgent',urgent);
 await flushOutbox(env,now);
 assert.equal(calls.length,1);assert.deepEqual(calls[0].to,['person10@example.test']);assert.match(calls[0].text,/Report urgent/);
 assert.equal(DB.sql.prepare('SELECT state FROM email_outbox WHERE id=?').get('notice-urgent').state,'included');
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox WHERE id LIKE 'notice-routine-%' AND state='queued'").get().n,9);
}));

test('ten thousand retained notices drain fairly in bounded Free invocations',()=>sender(async calls=>{
 const DB=database();for(let n=0;n<200;n++)event(DB,'discard-'+n,'80');
 for(let n=1;n<=50;n++){const id=profile(DB,n,'50');for(let e=0;e<200;e++)notice(DB,'notice-'+n+'-'+e,'discard-'+e,id)}
 let maxCalls=0;
 for(let turn=0;turn<70;turn++){
  const wrapped=budgetD1(DB,20);await flushOutbox(envFor(wrapped),now+turn*60000);maxCalls=Math.max(maxCalls,wrapped.__d1Budget.used);
  if(turn===12)assert.equal(DB.sql.prepare("SELECT COUNT(DISTINCT subscriber_id) n FROM email_outbox WHERE state='cancelled'").get().n,50,'All recipients receive a fair turn before one queue drains');
 }
 assert.equal(calls.length,0);assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox WHERE state='cancelled'").get().n,10000);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,200);
 assert.ok(maxCalls<=18,'Every drain must fit the shared Free budget, observed '+maxCalls);
}));

test('retrying a forty-member frozen digest reads its events in one bounded join',async()=>{
 const DB=database(),env=envFor(DB);ownerAllHours(DB);for(let n=0;n<40;n++){event(DB,'member-'+n);notice(DB,'notice-member-'+n,'member-'+n)}
 const original=globalThis.fetch,calls=[];globalThis.fetch=async(url,options)=>{calls.push(options);throw Error('uncertain')};
 try{
  await flushOutbox(env,now);DB.sql.exec('UPDATE email_outbox SET next_attempt=0');const count=apiCounter(DB);
  globalThis.fetch=async(url,options)=>{calls.push(options);return Response.json({id:'retry-receipt'})};await flushOutbox(env,now+60000);
  assert.equal(calls.length,2);assert.equal(calls[0].body,calls[1].body);assert.equal(calls[0].headers['Idempotency-Key'],calls[1].headers['Idempotency-Key']);
  assert.ok(count()<25,'Frozen membership checks must avoid member-by-member D1 requests, observed '+count());
  assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox WHERE state='included'").get().n,40);
 }finally{globalThis.fetch=original}
});

test('a delayed full digest preserves all dated headlines and bounds repeated report detail',()=>sender(async calls=>{
 const DB=database();ownerAllHours(DB);
 const id=profile(DB,1);
 DB.sql.prepare('UPDATE subscribers SET preferences=? WHERE id=?').run(JSON.stringify({...subscriptionDefaults(),roads:['80'],quietResorts:false,cadenceMinutes:180,verbosity:'full'}),id);
 for(let n=0;n<36;n++){
  const stamp=new Date(now-(36-n)*3600000).toISOString(),eid='dated-'+String(n).padStart(2,'0');
  event(DB,eid);notice(DB,'notice-'+eid,eid,id);
  DB.sql.prepare('UPDATE road_events SET time=?,report=?,old_report=? WHERE id=?').run(stamp,('Report '+eid+'\n')+('Report detail line\n'.repeat(500)),('Old detail line\n'.repeat(500)),eid);
  DB.sql.prepare('UPDATE email_outbox SET created=? WHERE event_id=?').run(stamp,eid);
 }
 await flushOutbox(envFor(DB),now);assert.equal(calls.length,1);
 const digest=calls[0];assert.match(digest.subject,/36 observed updates · 36 at least 1h old/);
 assert.match(digest.text,/Newest observation in this batch:/);assert.match(digest.text,/Oldest observation in this batch:/);
 assert.match(digest.text,/not a live conditions check/);assert.match(digest.text,/Detail shortened/);
 for(let n=0;n<36;n++)assert.ok(digest.text.includes('https://source.example.test/dated-'+String(n).padStart(2,'0')));
 assert.equal((digest.text.match(/SELECTED REPORT DETAILS/g)||[]).length,1);
 assert.ok(digest.text.length<30000,'Digest should be readable, not a repeated archive');
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox WHERE state='included'").get().n,36);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,36);
}));

test('fresh and old observations share a bounded digest without discarding the middle backlog',()=>sender(async calls=>{
 const DB=database();ownerAllHours(DB);
 for(let n=0;n<102;n++){
  const eid='backlog-'+String(n).padStart(3,'0'),stamp=new Date(now-(101-n)*3600000).toISOString();
  event(DB,eid);notice(DB,'notice-'+eid,eid);
  DB.sql.prepare('UPDATE road_events SET time=? WHERE id=?').run(stamp,eid);
  DB.sql.prepare('UPDATE email_outbox SET created=? WHERE event_id=?').run(stamp,eid);
 }
 await flushOutbox(envFor(DB),now);assert.equal(calls.length,1);
 assert.match(calls[0].text,/source\.example\.test\/backlog-101/);
 assert.match(calls[0].text,/source\.example\.test\/backlog-000/);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox WHERE state='included'").get().n,40);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox WHERE state='queued'").get().n,62);
 assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,102);
}));

test('brief notification labels unverified times and does not show future-dated observations as latest',()=>{
 const mk=(time,name)=>({event:{road:'80',time,source:'https://source.example.test/'+name,kind:'change'},payload:{subject:'[Tahoe Signal] '+name,text:'private report detail'}});
 const digest=formatDigest([mk('missing','unknown'),mk(new Date(now+60000).toISOString(),'future'),mk(new Date(now-60000).toISOString(),'recent')],'routine',now,'brief');
 assert.match(digest.subject,/2 time unverified/);
 assert.match(digest.text,/Newest observation in this batch: Dec 5, 2026, 11:59 AM PT/);
 assert.match(digest.text,/Time unverified: not supplied · unknown/);
 assert.match(digest.text,/Time unverified: .*future/);
 assert.doesNotMatch(digest.text,/private report detail/);
});

test('queued links move to Ridgepop, but uncertain legacy attempts are held without replay',()=>sender(async calls=>{
 const DB=database(),env=envFor(DB);ownerAllHours(DB);
 const old='https://tahoe-signal.escape4242.chatgpt.site/',alias='https://huckfinn.ai/tahoe/';
 const payload=JSON.stringify({from:env.ALERT_FROM_EMAIL,to:[env.ALERT_TO_EMAIL],subject:'Fixture',text:old+'#manage=fake '+alias+'#alerts '+alias+'unsubscribe?token=fake'});
 for(const n of [0,1]){
  DB.sql.prepare('INSERT INTO email_outbox(id,event_id,payload,state,created,subscriber_id,attempts,first_attempt,next_attempt) VALUES(?,?,?,?,?,?,?,?,0)').run('legacy-'+n,'test',payload,n?'retry':'queued',at,'owner',n,n?at:null);
 }
 await flushOutbox(env,now);
 assert.equal(calls.length,1);
 assert.equal(calls[0].text,'https://ridgepop.com/#manage=fake https://ridgepop.com/#alerts https://ridgepop.com/unsubscribe?token=fake');
 const held=DB.sql.prepare("SELECT * FROM email_outbox WHERE id='legacy-1'").get();
 assert.equal(held.state,'review');assert.equal(held.payload,payload);assert.equal(held.attempts,1);
}));
