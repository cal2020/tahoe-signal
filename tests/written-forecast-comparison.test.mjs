import test from 'node:test';
import assert from 'node:assert/strict';
import {compareWrittenForecast} from '../worker/written-forecast-comparison.js';
import {captureResortHour,latestResortHour,compareResortHours} from '../worker/ski-day.js';
import {parseVailForecast} from '../worker/snow.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';

const source='https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx';
const prior={slot:'2026-12-21T00:00:00Z',checkedAt:'2026-12-21T00:08:00Z',lifts:[]};
const current={slot:'2026-12-21T01:00:00Z',checkedAt:'2026-12-21T01:08:00Z',lifts:[]};
const html=(clock,range,second=' and another 1–3 Monday')=>'<div class="resort_commentary__body"><p><strong>Sunday December 20 at '+clock+' PM</strong></p><p>We expect '+range+' inches overnight'+second+'.</p></div>';
function row(receipt,clock,range,second){
 const forecast=parseVailForecast(html(clock,range,second),new Date(receipt.checkedAt),'heavenly');
 return {id:'heavenly',source,issuedAt:'2026-12-20T14:40:00Z',observedAt:receipt.checkedAt,state:'reported',stations:[{name:'Stake',last24:'12'}],narrative:forecast.narrative,writtenCheck:forecast.writtenCheck,forecast};
}
const a=row(prior,'3:30','5–9'),b=row(current,'4:30','8–12');
const cmp=(next=b,old=a,previous=prior,baseline=true)=>compareWrittenForecast('heavenly',next,old,current,previous,baseline);

test('hourly commentary comparisons retain the same explicitly labelled target, publication and source',()=>{
 const c=cmp();
 assert.equal(c.state,'published-ranges-differ');assert.equal(c.matchedTargets,2);
 assert.deepEqual(c.changes,[{targetDate:'2026-12-20',period:'Overnight',from:'5–9',to:'8–12',kind:'new-publication'}]);
 assert.equal(c.from.issuedAt,'2026-12-20T23:30:00.000Z');assert.equal(c.to.issuedAt,'2026-12-21T00:30:00.000Z');
 assert.equal(Date.parse(c.to.checkedAt),Date.parse(current.checkedAt));assert.equal(c.source,source);
 assert.deepEqual(c.added,[]);assert.deepEqual(c.removed,[]);
 const report=compareResortHours(current,[b],prior,[a]);const h=report.rows.find(r=>r.id==='heavenly');
 assert.deepEqual(h.writtenForecastComparison,c);assert.equal(report.writtenForecastChanges,1);assert.equal(report.changes,0);assert.deepEqual(h.snowChanges,[]);
});

test('same issue and target revisions disputed; changed labels are not comparable or zero',()=>{
 const c=cmp(row(current,'3:30','8–12'));
 assert.equal(c.state,'same-issue-dispute');assert.equal(c.changes[0].kind,'same-issue-dispute');
 const onlyMonday={...b,narrative:{...b.narrative,amounts:b.narrative.amounts.filter(v=>v.period==='Monday')}};
 const removed=cmp(onlyMonday);assert.equal(removed.state,'target-set-changed');
 assert.equal(removed.changes.length,0);assert.equal(removed.removed[0].snow,'5–9');assert.equal(removed.removed[0].period,'Overnight');
 const shifted=cmp({...b,narrative:{...b.narrative,amounts:[{targetDate:'2026-12-21',period:'Overnight',snow:'8–12'}]}});
 assert.equal(shifted.matchedTargets,0);assert.equal(shifted.added.length,1);assert.equal(shifted.removed.length,2);
});

test('unverified source, duplicate label, stale fetch or missing publication cannot certify no change',()=>{
 for(const bad of [{...b,source:'https://other.example/'},{...b,narrative:{...b.narrative,issuedAt:null}},{...b,narrative:{...b.narrative,amounts:[...b.narrative.amounts,b.narrative.amounts[0]]}},{...b,narrative:{...b.narrative,amounts:[{targetDate:'2026-12-32',period:'Overnight',snow:'5–9'}]}},{...b,narrative:{...b.narrative,amounts:[{targetDate:'2026-12-20',period:'Overnight',snow:'9–5'}]}},{...b,writtenCheck:{...b.writtenCheck,checkedAt:prior.checkedAt}},{...b,writtenCheck:{status:'source-unavailable',checkedAt:current.checkedAt}},null])assert.equal(cmp(bad).state,'unverified-current');
 assert.equal(cmp({...b,writtenCheck:{status:'empty',checkedAt:current.checkedAt}}).state,'empty-commentary');
 assert.equal(cmp(b,null).state,'baseline-missing');assert.equal(cmp(b,a,prior,false).state,'baseline-missing');
 assert.equal(cmp(row(current,'2:30','6–10')).state,'older-publication');
 assert.equal(cmp(row(current,'4:30','5–9')).state,'same-published-ranges');
});

test('calendar-dated Northstar claims keep issue time unknown and never match a different publication format',()=>{
 const src='https://www.northstarcalifornia.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx';
 const n=(receipt,snow)=>({id:'northstar',source:src,writtenCheck:{status:'calendar-snowfall',checkedAt:receipt.checkedAt},narrative:{scope:'calendar-targets',station:null,reportDate:'2026-12-20',issuedAt:null,amounts:[{targetDate:'2026-12-21',period:'Daytime',snow}]}});
 const from=n(prior,'1–3'),to=n(current,'2–4'),c=compareWrittenForecast('northstar',to,from,current,prior,true);
 assert.equal(c.state,'published-ranges-differ');assert.equal(c.changes[0].kind,'issue-time-unverified');assert.equal(c.to.issuedAt,null);
 const altered={...to,writtenCheck:{...to.writtenCheck,status:'dated-snowfall'},narrative:{issuedAt:'2026-12-21T00:30:00Z',amounts:to.narrative.amounts}};
 assert.equal(compareWrittenForecast('northstar',altered,from,current,prior,true).state,'scope-changed');
});

test('scheduled archive preserves comparison and UI separates forecasts from measurements',async()=>{
 const db=database();
 const load=r=>({reports:[r],retrievedAt:r.observedAt});
 const prev=await captureResortHour(db,()=>load(a),()=>null,Date.parse(prior.checkedAt),()=>Date.parse(prior.checkedAt));
 assert.equal(prev.comparison.rows.find(r=>r.id==='heavenly').writtenForecastComparison.state,'baseline-missing');
 const latest=await captureResortHour(db,()=>load(b),()=>null,Date.parse(current.checkedAt),()=>Date.parse(current.checkedAt));
 assert.equal(latest.comparison.writtenForecastChanges,1);
 const result=await latestResortHour(db,true);
 assert.equal(result.comparison.writtenForecastChanges,1);
 const p=page({now:current.checkedAt});await p.settle();
 const content=p.run('wxHourlyWrittenForecast('+JSON.stringify(result.comparison)+',true)');
 assert.match(content,/1 differing matched target ranges · 1\/3 areas compared · incomplete/);
 assert.match(content,/2026-12-20 PT · Overnight · 5–9″ → 8–12″/);
 assert.match(content,/not measured snowfall|Not measured snowfall/);assert.match(content,/Current numerical commentary unverified/);
 const stale=p.run('wxHourlyWrittenForecast('+JSON.stringify(result.comparison)+',false)');assert.match(stale,/previous check/);assert.doesNotMatch(stale,/5–9″ → 8–12″/);
});

test('same-issue discrepancy is retained after a repeat or intervening missing report, not counted again',()=>{
 const changed=cmp(row(current,'3:30','8–12'));
 const disputeReceipt={...current,comparison:{rows:[{id:'heavenly',writtenForecastComparison:changed}]}};
 const repeat={slot:'2026-12-21T02:00:00Z',checkedAt:'2026-12-21T02:08:00Z',lifts:[]};
 const same=row(repeat,'3:30','8–12'),p=row(current,'3:30','8–12');
 const result=compareWrittenForecast('heavenly',same,p,repeat,disputeReceipt,true);
 assert.equal(result.state,'same-issue-dispute');assert.equal(result.changes.length,0);assert.equal(result.retainedDispute.changes[0].from,'5–9');
 const afterGap=compareWrittenForecast('heavenly',same,null,repeat,current,false,[disputeReceipt]);
 assert.equal(afterGap.state,'same-issue-dispute');assert.ok(afterGap.retainedDispute);
 assert.equal(compareWrittenForecast('heavenly',row(repeat,'4:30','8–12'),p,repeat,disputeReceipt,true).retainedDispute,undefined);
 assert.equal(cmp({...b,writtenCheck:{status:'empty',checkedAt:prior.checkedAt}}).state,'unverified-current');
});
