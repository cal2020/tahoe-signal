import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {flushOutbox,archiveStatus} from '../worker/monitor.js';
const envFor=DB=>({DB,RESEND_API_KEY:'test-only',ALERT_FROM_EMAIL:'from@example.test',ALERT_TO_EMAIL:'to@example.test'});
function event(DB,id,{road='resort:heavenly',old='lifts',status='lifts',kind='lift-change'}={}){
 DB.sql.prepare('INSERT INTO road_events(id,road,time,old_status,new_status,report,source,kind) VALUES(?,?,?,?,?,?,?,?)').run(id,road,new Date().toISOString(),old,status,'Report '+id,'https://source.example.test/'+id,kind);
 DB.sql.prepare('INSERT INTO email_outbox(id,event_id,payload,state,created) VALUES(?,?,?,?,?)').run(id,id,JSON.stringify({from:'from@example.test',to:['to@example.test'],subject:'Heavenly '+id,text:'Full event '+id}),'queued',new Date().toISOString());
}
async function withSender(fn){const original=globalThis.fetch,calls=[];globalThis.fetch=async(url,options)=>{calls.push(options);return Response.json({id:'receipt-'+calls.length})};try{await fn(calls)}finally{globalThis.fetch=original}}
test('many routine changes become one message; history retains every event and no duplicate sends',()=>withSender(async calls=>{
 const DB=database(),env=envFor(DB);for(let i=0;i<15;i++)event(DB,'e'+i);
 await flushOutbox(env);await flushOutbox(env);
 assert.equal(calls.length,1);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,15);
 assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM email_outbox WHERE state='included'").get().n,15);
 for(let i=0;i<15;i++)assert.ok(JSON.parse(calls[0].body).text.includes('Full event e'+i));
}));
test('routine updates wait thirty minutes, but highway status transitions bypass the wait',()=>withSender(async calls=>{
 const DB=database(),env=envFor(DB);event(DB,'first');await flushOutbox(env);
 event(DB,'waiting');await flushOutbox(env);assert.equal(calls.length,1);
 event(DB,'closure',{road:'80',old:'clear',status:'closure',kind:'change'});await flushOutbox(env);assert.equal(calls.length,2);assert.ok(JSON.parse(calls[1].body).text.includes('Full event closure'));
 DB.sql.prepare("UPDATE email_outbox SET first_attempt=? WHERE id LIKE 'digest-routine-%'").run(new Date(Date.now()-31*60000).toISOString());await flushOutbox(env);assert.equal(calls.length,3);assert.ok(JSON.parse(calls[2].body).text.includes('Full event waiting'));
}));
test('eighty reserved messages defer new sends without deleting events or suppressing tracking',()=>withSender(async calls=>{
 const DB=database(),env=envFor(DB);for(let i=0;i<80;i++)DB.sql.prepare('INSERT INTO email_outbox(id,event_id,payload,state,attempts,created,first_attempt) VALUES(?,?,?,?,?,?,?)').run('prior-'+i,'test','{}','accepted',1,new Date().toISOString(),new Date().toISOString());
 event(DB,'new');const result=await flushOutbox(env);assert.equal(result.state,'budget_deferred');assert.equal(calls.length,0);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,1);
 const status=await archiveStatus(env);assert.equal(status.email.policy.usedLast24Hours,80);assert.equal(status.settings.enabled,true);
}));
test('routine quota preserves capacity for urgent highway changes',()=>withSender(async calls=>{
 const DB=database(),env=envFor(DB);for(let i=0;i<48;i++)DB.sql.prepare('INSERT INTO email_outbox(id,event_id,payload,state,attempts,created,first_attempt) VALUES(?,?,?,?,?,?,?)').run('digest-routine-prior-'+i,'test','{}','accepted',1,new Date().toISOString(),new Date().toISOString());
 // Last routine send is old enough for another digest, but the 24h allowance is full.
 DB.sql.exec("UPDATE email_outbox SET first_attempt=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 hour')");event(DB,'routine');event(DB,'urgent',{road:'50',old:'closure',status:'clear',kind:'change'});
 await flushOutbox(env);assert.equal(calls.length,1);assert.ok(JSON.parse(calls[0].body).text.includes('Full event urgent'));assert.ok(!JSON.parse(calls[0].body).text.includes('Full event routine'));
}));
test('concurrent drains cannot double-send; digest retry retains membership, body and key',async()=>{
 const DB=database(),env=envFor(DB);event(DB,'a');event(DB,'b');const original=globalThis.fetch,calls=[];
 globalThis.fetch=async(url,options)=>{calls.push(options);throw Error('uncertain')};
 try{await Promise.all([flushOutbox(env),flushOutbox(env)]);assert.equal(calls.length,1);event(DB,'later');DB.sql.exec('UPDATE email_outbox SET next_attempt=0');globalThis.fetch=async(url,options)=>{calls.push(options);return Response.json({id:'retry-receipt'})};await flushOutbox(env);assert.equal(calls.length,2);assert.equal(calls[0].body,calls[1].body);assert.equal(calls[0].headers['Idempotency-Key'],calls[1].headers['Idempotency-Key']);assert.ok(!JSON.parse(calls[1].body).text.includes('Full event later'))}finally{globalThis.fetch=original}
});
test('unsent digest is rebuilt when its selected categories are removed',()=>withSender(async calls=>{
 const DB=database(),env=envFor(DB);for(let i=0;i<80;i++)DB.sql.prepare('INSERT INTO email_outbox(id,event_id,payload,state,attempts,created,first_attempt) VALUES(?,?,?,?,?,?,?)').run('prior-'+i,'test','{}','accepted',1,new Date().toISOString(),new Date().toISOString());event(DB,'removed');await flushOutbox(env);
 DB.sql.prepare('INSERT INTO monitor_settings(id,enabled,roads,email_enabled,updated,resorts) VALUES(?,?,?,?,?,?)').run('owner',1,'["80"]',1,new Date().toISOString(),'[]');DB.sql.prepare("UPDATE email_outbox SET first_attempt=? WHERE id LIKE 'prior-%'").run(new Date(Date.now()-25*3600000).toISOString());await flushOutbox(env);assert.equal(calls.length,0);assert.equal(DB.sql.prepare('SELECT state FROM email_outbox WHERE id=?').get('removed').state,'cancelled');
}));
test('monthly reservation budget defers new messages even when the daily budget is empty',()=>withSender(async calls=>{
 const DB=database(),env=envFor(DB);const old=new Date(Date.now()-2*86400000).toISOString();DB.sql.exec('BEGIN');for(let i=0;i<2400;i++)DB.sql.prepare('INSERT INTO email_outbox(id,event_id,payload,state,attempts,created,first_attempt) VALUES(?,?,?,?,?,?,?)').run('prior-'+i,'test','{}','accepted',1,old,old);DB.sql.exec('COMMIT');event(DB,'monthly');assert.equal((await flushOutbox(env)).state,'budget_deferred');assert.equal(calls.length,0);
}));
