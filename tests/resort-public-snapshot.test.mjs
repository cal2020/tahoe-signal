import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {recordResortData,resortStatus} from '../worker/resorts.js';
const ids=['heavenly','kirkwood','northstar','palisades'];
const cfg={email_enabled:1,resorts:JSON.stringify(ids),resort_kinds:'["lifts","access","parking","operations"]'};
const post=(id,text='Report '+id,categories=['operations'],publishedAt='2026-12-06T08:00:00.000Z')=>({messageId:id,text,categories,publishedAt,source:'https://example.test/report',sourceLabel:'Official fixture'});
const feed=(posts=[],observedAt='2026-12-06T08:00:00.000Z')=>({resorts:ids.map(id=>({id,observedAt,lift:{ok:false},relay:{ok:true,source:'https://example.test/'+id,posts:id==='heavenly'?posts:[]}}))});
function spy(DB){const queries=[],batches=[];let calls=0;return {queries,batches,get calls(){return calls},prepare(query){const wrap=s=>({bind(...args){return wrap(s.bind(...args))},async all(){calls++;queries.push(query);return s.all()},async run(){calls++;queries.push(query);return s.run()},async first(){calls++;queries.push(query);return s.first()}});return wrap(DB.prepare(query))},async batch(statements){calls++;batches.push(statements.length);const before=calls;const results=await DB.batch(statements);calls=before;return results}}}
const heavenly=data=>data.resorts.find(r=>r.id==='heavenly');
function rawPosts(DB){return DB.sql.prepare("SELECT * FROM road_events WHERE road='resort:heavenly' AND kind IN ('operations-post','operations-baseline') ORDER BY COALESCE(published,time) DESC LIMIT 100").all().map(e=>({...JSON.parse(e.report),eventId:e.id,observedAt:e.time}))}

test('seeded public resort reads use one keyed state query and preserve clean metadata and full post fields',async()=>{
 const DB=database(),posts=[post('parking','Parking lot full',['parking']),post('access','Road closed',['access'])];await recordResortData({DB},feed(posts),cfg);const measured=spy(DB),report=heavenly(await resortStatus({DB:measured}));
 assert.equal(measured.calls,1);assert.ok(measured.queries.every(q=>q.includes('FROM road_state')&&!q.includes('road_events')));assert.deepEqual(report.posts,rawPosts(DB));assert.equal(report.latestAccess.text,'Road closed');assert.equal(report.latestParking.text,'Parking lot full');assert.deepEqual(Object.keys(report.relay).sort(),['latestPublishedAt','observedAt','source']);assert.equal(report.postsLimited,undefined);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);
});
test('legacy metadata is seeded in one read batch without inventing events or emails',async()=>{
 const DB=database(),posts=[post('old','Legacy parking text',['parking'])];await recordResortData({DB},feed(posts),cfg);for(const row of DB.sql.prepare("SELECT * FROM road_state WHERE road LIKE '%:relay'").all()){const meta=JSON.parse(row.report);delete meta.publicPosts;DB.sql.prepare('UPDATE road_state SET report=?,hash=? WHERE road=?').run(JSON.stringify(meta),row.hash.replace('posts-v2:','posts-v1:'),row.road)}
 const before=DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,measured=spy(DB);const result=await recordResortData({DB:measured},feed(posts,'2026-12-06T08:01:00.000Z'),cfg);assert.equal(result.changes,0);assert.equal(measured.calls,3);assert.equal(measured.batches[0],5,'Four legacy seeds and the identity lookup share one D1 read batch');assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,before);assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM email_outbox').get().n,0);const read=spy(DB),report=heavenly(await resortStatus({DB:read}));assert.equal(read.calls,1);assert.equal(report.posts[0].observedAt,'2026-12-06T08:00:00.000Z');assert.equal(report.relay.observedAt,'2026-12-06T08:01:00.000Z');
});
test('empty month rollover and failed upstream checks retain the archived public posts and category facts',async()=>{
 const DB=database();await recordResortData({DB},feed([post('access','Access closed',['access']),post('lot','Lot full',['parking'])]),cfg);await recordResortData({DB},feed([],'2027-01-01T08:00:00.000Z'),cfg);const before=heavenly(await resortStatus({DB}));assert.equal(before.posts.length,2);assert.equal(before.latestParking.text,'Lot full');assert.equal(before.latestAccess.text,'Access closed');
 const failed=feed([],'2027-01-01T08:01:00.000Z');for(const r of failed.resorts)r.relay={ok:false};await recordResortData({DB},failed,cfg);const measured=spy(DB),after=heavenly(await resortStatus({DB:measured}));assert.equal(measured.calls,1);assert.deepEqual(after.posts,before.posts);assert.deepEqual(after.latestAccess,before.latestAccess);assert.equal(after.relay.observedAt,before.relay.observedAt);
});
test('new posts merge in archive tie order and retain the most recent hundred without deleting history',async()=>{
 const DB=database(),posts=Array.from({length:150},(_,i)=>post('same-'+i));await recordResortData({DB},feed(posts),cfg);assert.deepEqual(heavenly(await resortStatus({DB})).posts,rawPosts(DB));posts.push(post('new-tie'));await recordResortData({DB},feed(posts,'2026-12-06T08:01:00.000Z'),cfg);const report=heavenly(await resortStatus({DB}));assert.equal(report.posts.length,100);assert.equal(report.posts[0].messageId,'new-tie');assert.deepEqual(report.posts,rawPosts(DB));assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,151);
});
test('byte-limited cache omits whole post bodies while retaining full latest access and parking facts',async()=>{
 const DB=database(),posts=Array.from({length:6},(_,i)=>post('large-'+i,String(i).repeat(350000),i===0?['parking']:i===1?['access']:['operations']));await recordResortData({DB},feed(posts),cfg);const stored=DB.sql.prepare("SELECT report FROM road_state WHERE road='resort:heavenly:relay'").get().report;assert.ok(Buffer.byteLength(stored)<=1800000);const measured=spy(DB),report=heavenly(await resortStatus({DB:measured}));assert.equal(measured.calls,1);assert.equal(report.postsLimited,true);assert.ok(report.posts.length<6);assert.equal(report.latestParking.text,posts[0].text);assert.equal(report.latestAccess.text,posts[1].text);assert.ok(report.posts.every(p=>p.text.length===350000));assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,6);
});
test('a single oversized category post falls back to the full archive instead of truncating its text',async()=>{
 const DB=database(),text='X'.repeat(1850000);await recordResortData({DB},feed([post('oversized',text,['parking','access'])]),cfg);const row=DB.sql.prepare("SELECT report FROM road_state WHERE road='resort:heavenly:relay'").get();assert.ok(Buffer.byteLength(row.report)<1800000);const measured=spy(DB),report=heavenly(await resortStatus({DB:measured}));assert.equal(measured.calls,2);assert.equal(report.postsLimited,true);assert.equal(report.posts[0].text,text);assert.equal(report.latestParking.text,text);assert.equal(report.latestAccess.text,text);
});
test('limited snapshots retain rank references so categories expire exactly when they leave the newest hundred',async()=>{
 const DB=database(),large=Array.from({length:6},(_,i)=>post('rank-large-'+i,String(i).repeat(350000),i===0?['parking']:i===1?['access']:['operations']));await recordResortData({DB},feed(large),cfg);assert.equal(heavenly(await resortStatus({DB})).postsLimited,true);
 const small=Array.from({length:99},(_,i)=>post('rank-small-'+i));await recordResortData({DB},feed([...large,...small],'2026-12-06T08:01:00.000Z'),cfg);const report=heavenly(await resortStatus({DB}));assert.equal(report.posts.length,100);assert.equal(report.latestParking,null);assert.equal(report.latestAccess,null);assert.equal(report.postsLimited,undefined);assert.deepEqual(report.posts,rawPosts(DB));assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM road_events').get().n,105);
});
test('a malformed cached version uses the indexed legacy query and cannot hide archived posts',async()=>{
 const DB=database();await recordResortData({DB},feed([post('legacy-fallback')]),cfg);const row=DB.sql.prepare("SELECT report FROM road_state WHERE road='resort:heavenly:relay'").get(),meta=JSON.parse(row.report);meta.publicPosts.version=999;DB.sql.prepare("UPDATE road_state SET report=? WHERE road='resort:heavenly:relay'").run(JSON.stringify(meta));const measured=spy(DB),report=heavenly(await resortStatus({DB:measured}));assert.equal(measured.calls,2);assert.equal(report.posts[0].messageId,'legacy-fallback');assert.deepEqual(Object.keys(report.relay).sort(),['latestPublishedAt','observedAt','source']);
});
test('an unchanged warm relay does not parse or reserialize its cached post report',async()=>{
 const DB=database(),posts=[post('warm')];await recordResortData({DB},feed(posts),cfg);const native=JSON.parse;JSON.parse=()=>{throw Error('Cached report must not be parsed on an unchanged source check')};try{const result=await recordResortData({DB},feed(posts,'2026-12-06T08:01:00.000Z'),cfg);assert.equal(result.changes,0)}finally{JSON.parse=native}const report=heavenly(await resortStatus({DB}));assert.equal(report.relay.observedAt,'2026-12-06T08:01:00.000Z');assert.equal(report.posts[0].observedAt,'2026-12-06T08:00:00.000Z');
});

test('category receipt is proven by exact dated post in latest publisher inventory, not unrelated whole-feed clock',async()=>{
 const DB=database(),start='2026-12-06T08:00:00.000Z',second='2026-12-06T08:01:00.000Z',third='2026-12-06T08:02:00.000Z',fourth='2026-12-06T08:03:00.000Z';
 const access=post('access','Northstar Drive closed',['access'],start),lot=post('lot','All parking lots full',['parking'],start);
 await recordResortData({DB},feed([access,lot],start),cfg);
 let f=heavenly(await resortStatus({DB}));assert.equal(f.latestAccess.categoryObservedAt,start);assert.equal(f.latestParking.categoryObservedAt,start);
 await recordResortData({DB},feed([access,lot],second),cfg);
 f=heavenly(await resortStatus({DB}));assert.equal(f.latestAccess.categoryObservedAt,second);assert.equal(f.latestParking.categoryObservedAt,second);assert.equal(f.posts.find(x=>x.messageId==='access').observedAt,start);
 await recordResortData({DB},feed([lot],third),cfg);f=heavenly(await resortStatus({DB}));
 assert.equal(f.relay.observedAt,third);assert.equal(f.latestAccess.publishedAt,start);assert.equal(f.latestAccess.categoryObservedAt,null);assert.equal(f.latestAccess.retainedFromPreviousRead,true);assert.equal(f.latestAccess.previousRelayCheckedAt,start);assert.equal(f.latestParking.categoryObservedAt,third);
 const contradictory=post('conflicting','Northstar Drive open',['access'],start);
 await recordResortData({DB},feed([access,contradictory,lot],fourth),cfg);f=heavenly(await resortStatus({DB}));
 assert.equal(f.latestAccess.categoryObservedAt,null);assert.equal(f.latestAccess.categoryDisputed,true);assert.equal(f.latestAccess.retainedFromPreviousRead,true);assert.equal(f.latestParking.categoryObservedAt,fourth);
 const fifth='2026-12-06T08:04:00.000Z',sixth='2026-12-06T08:05:00.000Z';
 await recordResortData({DB},feed([contradictory,lot],fifth),cfg);f=heavenly(await resortStatus({DB}));
 assert.equal(f.latestAccess.categoryDisputed,true);assert.equal(f.latestAccess.categoryObservedAt,null);assert.equal(f.latestAccess.text,'Northstar Drive closed');
 await recordResortData({DB},feed([post('new','Northstar Drive reopened',['access'],sixth),lot],sixth),cfg);f=heavenly(await resortStatus({DB}));
 assert.equal(f.latestAccess.categoryDisputed,undefined);assert.equal(f.latestAccess.categoryObservedAt,sixth);assert.equal(f.latestAccess.earlierCategoryRestriction,undefined);
 DB.sql.close();
});
