import test from 'node:test';
import assert from 'node:assert/strict';
import {roadSnapshots} from '../worker/monitor.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
const now='2026-12-31T08:35:50.000Z',issued='2026-12-31T08:33:00.000Z';
test('archive exposes publication time only for the exact road observation',async()=>{
 const DB=database(),clear='No traffic restrictions';
 for(const [id,observed] of [['80',now],['50','2026-12-31T08:32:00.000Z'],['88',now]])DB.sql.prepare('INSERT INTO road_state VALUES(?,?,?,?,?,?,?)').run(id,'h','report',clear,observed,observed,'https://roads.dot.ca.gov/');
 DB.sql.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').run('road:bulletin-source-times',JSON.stringify({'80':{publishedAt:issued,observed:now},'50':{publishedAt:issued,observed:now},'88':{publishedAt:null,observed:now}}),now);
 const snapshot=await roadSnapshots({DB});
 assert.equal(snapshot.bulletinSources['80'].publishedAt,issued);assert.equal(snapshot.bulletinSources['88'].publishedAt,null);assert.equal(snapshot.bulletinSources['50'],undefined);
});
test('public source label never calls an expired or missing source time current',async()=>{
 const a=page({now});await a.settle();
 assert.match(a.run('bulletinIssueLabel({evidence:{bulletinPublishedAt:'+JSON.stringify(issued)+'}})'),/Caltrans bulletin as of Dec 31, 12:33 AM PT/);
 assert.match(a.run('bulletinIssueLabel({fetchedAt:'+JSON.stringify(now)+'})'),/issue time unverified/);
 a.clock.now+=11*60000;
 assert.match(a.run('bulletinIssueLabel({evidence:{bulletinPublishedAt:'+JSON.stringify(issued)+'}})'),/issue time unverified/);
});

test('actual monitor commits the source issue receipt atomically without generating timestamp-only changes',async t=>{
 const {runMonitor}=await import('../worker/monitor.js'),DB=database();
 t.mock.timers.enable({apis:['Date'],now:Date.parse(now)});
 let publishedAt=issued;
 const data=()=>({roads:[{id:'80',status:'report',report:'Specific road notice',source:'https://roads.dot.ca.gov/',fetchedAt:new Date().toISOString(),evidence:{bulletinPublishedAt:publishedAt,bulletinAt:publishedAt}}]});
 await runMonitor({DB},data);
 assert.equal((await roadSnapshots({DB})).bulletinSources['80'].publishedAt,issued);
 t.mock.timers.tick(60000);publishedAt='2026-12-31T08:36:00.000Z';
 const result=await runMonitor({DB},data);
 assert.equal(result.changes,0);
 assert.equal((await roadSnapshots({DB})).bulletinSources['80'].publishedAt,publishedAt);
});
