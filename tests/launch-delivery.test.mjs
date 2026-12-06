import test from 'node:test';
import assert from 'node:assert/strict';
import {database,ownerAllHours} from './database.mjs';
import {flushOutbox} from '../worker/delivery.js';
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
