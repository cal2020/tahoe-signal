import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
import {readOpportunityHours,opportunityHistory,withSkiDay} from '../worker/ski-day.js';

const now='2026-12-31T19:00:00Z',clock=Date.parse(now),source='https://example.invalid/operator';
const clocked=(day,hour,minute='00')=>'2026-12-'+day+'T'+hour+':'+minute+':00Z';
const chair=(id,status,extra={})=>({id,name:'Chair '+id,status,rawStatus:status,...extra});
const sample=(issuedAt,inventory,extra={})=>({id:'kirkwood',source,issuedAt,observedAt:issuedAt,state:'reported',inventory,...extra});
const current={id:'kirkwood',source,issuedAt:now,observedAt:now,lifts:[chair('3190','Scheduled'),chair('3131','Scheduled'),chair('3184','Open')]};
function put(db,at,lifts,extra={}){
 const slot=at.slice(0,13)+':00:00Z',receipt={slot,checkedAt:at,lifts,...extra};
 db.sql.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').run('resort-hour:'+slot.slice(0,13),JSON.stringify(receipt),at);
}
function seed(db){
 const first=clocked('24','18'),same=clocked('24','19'),closed=clocked('25','18'),bad=clocked('26','18'),badAgain=clocked('26','19'),held=clocked('28','18'),partial=clocked('29','18'),today=clocked('31','18');
 put(db,clocked('23','18','07'),[sample(clocked('23','18'),[chair('3190','Open')])]);
 put(db,clocked('24','18','07'),[sample(first,[chair('3190','Open'),chair('3184','Open')])]);
 put(db,clocked('24','19','07'),[sample(first,[chair('3190','Open'),chair('3184','Open')],{observedAt:same})]);
 put(db,clocked('25','18','07'),[sample(closed,[chair('3190','Closed'),chair('3184','Open')])]);
 put(db,clocked('26','18','07'),[sample(bad,[chair('3190','Open')])]);
 put(db,clocked('26','19','07'),[sample(bad,[chair('3190','Open')],{observedAt:badAgain,sameStampConflict:true,state:'disputed'})]);
 put(db,clocked('28','18','07'),[sample(held,[chair('3190','Hold'),chair('3184','Open')])]);
 put(db,clocked('29','18','07'),[sample(partial,[chair('3190','Open',{rawStatus:'Open to midstation only'}),chair('3184','Open')])]);
 put(db,clocked('30','18','07'),[sample(clocked('30','18'),[chair('3190','Open')],{source:'https://example.invalid/other'})]);
 put(db,clocked('31','18','07'),[sample(today,[chair('3190','Closed'),chair('3184','Open')])]);
 put(db,clocked('31','20','07'),[sample(clocked('31','20'),[chair('3190','Open')])]);
}
test('W13 bounded hourly archive reads all eight PT dates without inventing unsampled access; identical issues deduplicate',async()=>{
 const db=database();seed(db);
 const archive=await readOpportunityHours(db,clock);
 assert.equal(archive.state,'read');assert.equal(archive.rowsRead,9);assert.equal(archive.rowsRejected,0);
 assert.equal(archive.samples.length,9);assert.ok(archive.samples.every(r=>r.date>='2026-12-24'&&r.date<='2026-12-31'));
 assert.equal(archive.samples[0].rawOperations.inventory[0].status,'Open');
 assert.equal(archive.samples.find(r=>r.rawOperations.sameStampConflict).date,'2026-12-26');
 const h=opportunityHistory(current,archive.samples,clock,[],archive),back=h.lifts.find(l=>l.id==='3190');
 assert.equal(h.windowStart,'2026-12-24');assert.equal(h.windowEnd,'2026-12-31');assert.equal(back.sampleDays,4);
 assert.equal(back.sampleCount,5);assert.equal(back.lastOpen.issuedAt,clocked('24','18'));assert.equal(back.closedAfter,3);
 assert.deepEqual(back.daily.filter(d=>!d.count).map(d=>d.date),['2026-12-26','2026-12-27','2026-12-29','2026-12-30']);
 assert.deepEqual(back.daily.at(-1),{date:'2026-12-31',count:2,open:0,closedHold:1,other:1});
 assert.equal(h.lifts.find(l=>l.id==='3184').openDays.length,5);
});
test('W13 archived issue conflict defeats an otherwise qualified five-minute sample; missing or invalid archive remains unknown',async()=>{
 const db=database();seed(db);
 const archive=await readOpportunityHours(db,clock),bad=sample(clocked('26','18'),[chair('3190','Open')]);
 const row={...bad,date:'2026-12-26',rawOperations:{inventory:bad.inventory}};
 const h=opportunityHistory(current,[row,...archive.samples],clock);
 assert.equal(h.lifts.find(l=>l.id==='3190').daily[2].count,0);
 const invalid=database();put(invalid,clocked('24','18','07'),[sample(clocked('24','18'),[chair('3190','Open')])],{slot:'2026-12-25T18:00:00Z'});
 const rejected=await readOpportunityHours(invalid,clock);assert.equal(rejected.state,'partial');assert.equal(rejected.rowsRejected,1);assert.equal(rejected.samples.length,0);
 assert.equal((await readOpportunityHours(null,clock)).state,'unavailable');
});
test('W13 actual lift API enrichment includes older hourly closures and daily missing rows without changing the ski-day peak',async()=>{
 const db=database();seed(db);
 const feed={retrievedAt:now,reports:[current]},result=await withSkiDay(db,feed,clock);
 const r=result.reports[0],back=r.opportunityHistory.lifts.find(l=>l.id==='3190');
 assert.equal(back.lastOpen.issuedAt,clocked('24','18'));assert.equal(back.closedAfter,3);
 assert.equal(r.opportunityHistory.archive.rowsRead,9);
 // Both databases include the same migration-provided historical samples;
 // only the candidate database has the new synthetic hourly receipts.
 const baseline=await withSkiDay(database(),feed,clock);assert.deepEqual(r.skiDay,baseline.reports[0].skiDay);
 const p=page({now});await p.settle();
 p.run('liftView.reports='+JSON.stringify({kirkwood:r}));
 const markup=p.run("opportunityMarkup('kirkwood',dayPlanToday())");
 assert.match(markup,/Daily sampled history \(4\/8 dates\)/);
 assert.match(markup,/Dec 27 · No qualified sample/);
 assert.match(markup,/Dec 25 · 0 Open · 1 closed\/hold/);
 assert.match(markup,/9 hourly receipts read/);
 assert.match(markup,/could|cannot establish continuous running/);
 assert.match(markup,/Snowfall since last verified zone access:<\/strong> Not established/);
});
