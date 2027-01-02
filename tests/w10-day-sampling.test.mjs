import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeSkiDay,skiSample,withSkiDay} from '../worker/ski-day.js';
import {page} from './page-harness.mjs';
import {database} from './database.mjs';

const day='2026-12-30',at=(h,m=0)=>new Date(Date.UTC(2026,11,30,h+8,m)).toISOString();
const source='https://example.test/operations';
const report=(h,open,trails)=>({id:'heavenly',source,issuedAt:at(h),observedAt:at(h),lifts:['A','B','C','D'].map(id=>({id,name:id,status:open.includes(id)?'Open':'Closed'})),terrain:{open:trails,total:100,unknown:0,trails:[]}});
const sample=r=>skiSample(r,Date.parse(r.observedAt));

test('W10 after closing: peaks, paired trails, latest report, repeat reads, gaps and current zero are distinct',async()=>{
 const a=report(9,['A','B'],31),b=report(12,['A','C','D'],52),c=report(15,['B','D'],43),closed=report(17,[],0);
 const rows=[sample(a),sample({...a,observedAt:at(9,5)}),sample(a),sample(b),sample(c)];
 const summary=summarizeSkiDay([closed],rows,Date.parse(at(17))),d=summary.days.heavenly,o=summary.overall;
 assert.equal(d.high.lifts.open,3);assert.equal(d.high.issuedAt,at(12));assert.equal(d.high.trails.open,52);
 assert.equal(d.latest.lifts.open,2);assert.equal(d.latest.issuedAt,at(15));assert.equal(d.latest.trails.open,43);
 assert.equal(o.simultaneous.lifts.trailsAtLiftSample.open,52);assert.equal(o.distinctLifts.open,4);
 assert.deepEqual(d.coverage,{date:day,expectedBuckets:90,observedBuckets:4,missingBuckets:86,distinctIssues:3,repeatedReads:1,firstObservedAt:at(9),lastObservedAt:at(15),scope:'Five-minute daytime check buckets with a valid published lift or trail count; not continuous access or proof of publisher coverage.'});
 assert.equal(o.coverage.missingBuckets,86);
 const ui=page({now:at(17)});await ui.settle();
 ui.run('Object.assign(liftView,{attempted:true,selected:"heavenly",archive:true,overall:'+JSON.stringify(o)+',reports:'+JSON.stringify({heavenly:{...closed,skiDay:d}})+'});renderSkiSummary()');
 assert.match(ui.elements.get('todaySkiDay').innerHTML,/4\/90 resort check buckets with a count · 86 gaps · 3 distinct publications · 1 repeated publication reads/);
 assert.match(ui.elements.get('todaySkiDay').innerHTML,/observed lower bounds on published inventory/);
 assert.match(ui.elements.get('todaySkiDay').innerHTML,/same five-minute check bucket, not synchronized publications/);
 assert.match(ui.run("skiContext(liftView.reports.heavenly)"),/Highest sampled lift count.*3\/4 lifts.*12:00 PM.*52\/100 trails.*Latest daytime report.*2\/4 lifts.*3:00 PM.*43\/100 trails/s);
 assert.match(ui.run("wxLiftCell('heavenly',liftView.reports.heavenly)"),/3\/4.*0 running/s);
});

test('W10 current-day denominator excludes future slots; new device uses archive and Pacific midnight retains prior date',async()=>{
 const a=sample(report(9,['A','B'],31)),b=sample(report(12,['C'],52));
 const d=summarizeSkiDay([report(12,['C'],52)],[a,b],Date.parse(at(12)));
 assert.equal(d.days.heavenly.coverage.expectedBuckets,43);assert.equal(d.days.heavenly.coverage.observedBuckets,2);assert.equal(d.days.heavenly.coverage.missingBuckets,41);
 assert.equal(d.days.heavenly.coverage.repeatedReads,0);
 const db=database();db.sql.prepare('INSERT OR REPLACE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').run('ski:'+day+':0720',JSON.stringify([a,b]),at(12));
 const midnight=at(24),closed={...report(17,[],0),issuedAt:midnight,observedAt:midnight};
 const first=await withSkiDay(db,{reports:[closed],retrievedAt:midnight},Date.parse(midnight));
 assert.equal(first.archive,true);assert.equal(first.overall.date,day);assert.equal(first.reports[0].skiDay.coverage.expectedBuckets,90);assert.equal(first.reports[0].skiDay.coverage.observedBuckets,2);
 const unavailable=await withSkiDay(null,{reports:[closed],retrievedAt:midnight},Date.parse(midnight));
 assert.equal(unavailable.archive,false);assert.equal(unavailable.overall.lifts,null);assert.equal(unavailable.overall.coverage.observedBuckets,0);assert.equal(unavailable.overall.coverage.missingBuckets,90);
 const ui=page({now:midnight});await ui.settle();
 ui.run('Object.assign(liftView,{attempted:true,archive:true,overall:'+JSON.stringify(first.overall)+'});renderSkiSummary()');
 assert.match(ui.elements.get('todaySkiDay').innerHTML,/2026-12-30/);assert.match(ui.elements.get('todaySkiDay').innerHTML,/2\/90 resort check buckets/);
});
