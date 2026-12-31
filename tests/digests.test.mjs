import test from 'node:test';
import assert from 'node:assert/strict';
import {database,ownerAllHours} from './database.mjs';
import {flushOutbox,archiveStatus} from '../worker/monitor.js';
const envFor=DB=>{ownerAllHours(DB);return {DB,RESEND_API_KEY:'test-only',ALERT_FROM_EMAIL:'from@example.test',ALERT_TO_EMAIL:'to@example.test'}};
function event(DB,id,{road='resort:heavenly',old='lifts',status='lifts',kind='lift-change'}={}){
 const lift={id:'1',name:'Full event '+id,status:'Open'};const report=road.startsWith('resort:')?JSON.stringify({lifts:[lift]}):'Full event '+id;const before=road.startsWith('resort:')?JSON.stringify({lifts:[{...lift,status:'Closed'}]}):'Previous report';DB.sql.prepare('INSERT INTO road_events(id,road,time,old_status,new_status,old_report,report,source,kind) VALUES(?,?,?,?,?,?,?,?,?)').run(id,road,new Date().toISOString(),old,status,before,report,'https://source.example.test/'+id,kind);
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
 const DB=database(),env=envFor(DB),now=Date.parse('2026-12-30T18:00Z');event(DB,'first');await flushOutbox(env,now);
 event(DB,'waiting');await flushOutbox(env,now);assert.equal(calls.length,1);
 event(DB,'closure',{road:'80',old:'clear',status:'closure',kind:'change'});await flushOutbox(env,now);assert.equal(calls.length,2);assert.ok(JSON.parse(calls[1].body).text.includes('Full event closure'));
 await flushOutbox(env,now+31*60000);assert.equal(calls.length,2);
 assert.match(JSON.parse(calls[1].body).text,/https:\/\/huckfinn.ai\/tahoe\//);
 assert.doesNotMatch(JSON.parse(calls[1].body).text,/chatgpt.site/);
}));
test('eighty reserved messages defer new sends without deleting events or suppressing tracking',()=>withSender(async calls=>{
 const DB=database(),env=envFor(DB);for(let i=0;i<80;i++)DB.sql.prepare('INSERT INTO email_outbox(id,event_id,payload,state,attempts,created,first_attempt) VALUES(?,?,?,?,?,?,?)').run('prior-'+i,'test','{}','accepted',1,new Date().toISOString(),new Date().toISOString());
 event(DB,'new');const result=await flushOutbox(env);assert.equal(result.state,'budget_deferred');assert.equal(calls.length,0);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,1);
 const status=await archiveStatus(env);assert.equal(result.budget.usedLast24Hours,80);assert.equal(status.email.policy.usedLast24Hours,null);assert.equal(status.email.policy.usageAvailable,false);assert.equal(status.settings.enabled,true);
}));
test('routine quota preserves capacity for urgent highway changes',()=>withSender(async calls=>{
 const DB=database(),env=envFor(DB);for(let i=0;i<24;i++)DB.sql.prepare('INSERT INTO email_outbox(id,event_id,payload,state,attempts,created,first_attempt) VALUES(?,?,?,?,?,?,?)').run('digest-routine-prior-'+i,'test','{}','accepted',1,new Date().toISOString(),new Date().toISOString());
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
 const changed=ownerAllHours(DB);changed.resorts={};DB.sql.prepare('UPDATE subscribers SET preferences=? WHERE id=?').run(JSON.stringify(changed),'owner');DB.sql.prepare("UPDATE email_outbox SET first_attempt=? WHERE id LIKE 'prior-%'").run(new Date(Date.now()-25*3600000).toISOString());DB.sql.exec("UPDATE email_outbox SET next_attempt=0 WHERE attempts=0");await flushOutbox(env);assert.equal(calls.length,0);assert.equal(DB.sql.prepare('SELECT state FROM email_outbox WHERE id=?').get('removed').state,'cancelled');
}));
test('monthly reservation budget defers new messages even when the daily budget is empty',()=>withSender(async calls=>{
 const DB=database(),env=envFor(DB);const old=new Date(Date.now()-2*86400000).toISOString();DB.sql.exec('BEGIN');for(let i=0;i<2400;i++)DB.sql.prepare('INSERT INTO email_outbox(id,event_id,payload,state,attempts,created,first_attempt) VALUES(?,?,?,?,?,?,?)').run('prior-'+i,'test','{}','accepted',1,old,old);DB.sql.exec('COMMIT');event(DB,'monthly');assert.equal((await flushOutbox(env)).state,'budget_deferred');assert.equal(calls.length,0);
}));

test('Pacific calendar cap resets at local midnight even on daylight saving boundaries',async()=>{
 const {nextMailDay}=await import('../worker/delivery.js');
 for(const [start,end] of [['2026-03-08T08:00Z','2026-03-09T07:00Z'],['2026-11-01T07:00Z','2026-11-02T08:00Z']])assert.equal(nextMailDay(Date.parse(start)),Date.parse(end));
});
