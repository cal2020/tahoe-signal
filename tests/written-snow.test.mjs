import test from 'node:test';
import assert from 'node:assert/strict';
import {northstarWrittenSnow} from '../worker/written-snow.js';

// Northstar public Dec 28 report. The issue day was printed without a clock time or stake.
// https://www.northstarcalifornia.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx
const now=Date.parse('2026-12-28T11:30:00-08:00');
const html=`<h2>Northstar Weather Forecast</h2><strong>December 28 2026</strong>
<p>Snowfall in the past 12 hours: <b>0 inches</b><br>
Snowfall in the past 24 hour: 0 inches</p>
<p>Snowfall in the past 7 days : 28 inches</p>
<h3>Mountain Operations &amp; Terrain</h3><p>94 of 100 trails.</p>
<h3>Weather Forecast</h3><p>Tonight: 1 to 2 inches possible.</p>`;
const widget=(issuedAt,name='Summit reporting')=>({issuedAt,stations:[{name,overnight:'12',last24:'20',last7:'28.0'}]});
const read=(widgetReport,body=html,clock=now)=>northstarWrittenSnow(body,widgetReport,clock);

test('Northstar Dec 28 written zeros and seven-day total survive an unavailable widget',()=>{
 assert.deepEqual(read(null),{
  reportDate:'2026-12-28',issuedAt:null,station:null,previousDay:false,last12:'0',last24:'0',last7:'28',differences:[]
 });
 assert.equal(read(null,html,Date.parse('2026-12-29T03:00:00Z')).previousDay,false);
 assert.equal(read(null,html,Date.parse('2026-12-29T08:00:00Z')).previousDay,true);
});

test('Dec 27 archive cannot create a same-window conflict against Dec 28 or replace the written zero',()=>{
 const old=widget('2026-12-27T14:56:00Z'),result=read(old);
 assert.deepEqual(result.differences,[{field:'last24',written:'0',widget:'20',widgetStation:'Summit reporting',
  widgetIssuedAt:old.issuedAt,reason:'different-date'}]);
 assert.equal(old.stations[0].last24,'20');
 assert.equal(result.last24,'0');
 assert.equal(read(widget('2026-12-28T04:30:00Z')).differences[0].reason,'different-date');
 assert.equal(read(widget('2026-12-28T14:56:00Z')).differences[0].reason,'unmatched');
 assert.equal(read(widget(null)).differences[0].reason,'unmatched');
});

test('same-window conflict needs the same duration, reporting clock and named station',()=>{
 const dated=html.replace('December 28 2026','December 28, 2026 at 6:56 AM PST Station: Summit');
 const result=read(widget('2026-12-28T14:56:00Z'),dated);
 assert.equal(result.issuedAt,'2026-12-28T14:56:00.000Z');
 assert.deepEqual(result.differences.map(d=>d.reason),['conflict']);
 assert.equal(read(widget('2026-12-28T14:56:00Z','Base'),dated).differences[0].reason,'different-station');
 assert.equal(read(widget('2026-12-28T14:55:00Z'),dated).differences[0].reason,'unmatched');
 assert.equal(read(widget('2026-12-28T14:56:00Z','Resort reporting station'),dated).differences[0].reason,'unmatched');
});

test('missing, duplicate, future, unrelated, or undated material is never silently converted to zero',()=>{
 const incomplete=read(null,html.replace('hour: 0 inches','hour: —').replace('28 inches','1 inch'));
 assert.equal(incomplete.last24,null);
 assert.equal(incomplete.last7,'1');
 for(const bad of [null,'',html+html,html.replace('December 28 2026','Tomorrow'),html.replace('December','February').replace('28 2026','31 2026'),
  html.replace('December 28','December 29'),html.replace('2026','2026 at 2:30 PM PST'),'<script>'+html+'</script>',
  '<!--'+html+'-->','December 28 2026 Forecast: 1 to 2 inches.','December 28 2026 Snowfall in the past 24 hours: 3 to 7 inches possible.']){
  assert.equal(read(null,bad),null);
 }
});


import {northstarWrittenForecast} from '../worker/written-snow.js';
import {parseVailForecast} from '../worker/snow.js';
const calendarHTML='<h2>December 30 2026</h2><p>Snowfall in the past 24 hours: 23 inches</p><h3>Snow Conditions &amp; Weather Forecast</h3><p>Undated prose 3 inches of 24-hour snowfall.</p><p>Today (Wednesday, Dec. 30): Forecast totals call for 11–17 inches of daytime snow and another 10–14 inches overnight.</p><p>Tomorrow (Thursday, Dec. 31 – New Year\'s Eve): Snow continues, with 7–11 inches of daytime snow and 2–4 inches overnight.</p><p>Looking Ahead (Friday, Jan. 1): Snow lingers, and 4–8 inches of daytime accumulation (plus 1–2 inches overnight)</p><h3>Village Events &amp; Holiday Programming</h3>';
const calendarAt=Date.parse('2026-12-31T11:50:00Z');
test('Northstar target dates across New Year preserve separate day and night forecast ranges without inventing issuance',()=>{
 const result=northstarWrittenForecast(calendarHTML,calendarAt);
 assert.equal(result.issuedAt,null);assert.equal(result.reportDate,'2026-12-30');assert.equal(result.station,null);
 assert.deepEqual(result.amounts.map(a=>[a.targetDate,a.period,a.snow]),[['2026-12-30','Daytime','11–17'],['2026-12-30','Overnight','10–14'],['2026-12-31','Daytime','7–11'],['2026-12-31','Overnight','2–4'],['2027-01-01','Daytime','4–8'],['2027-01-01','Overnight','1–2']]);
 const report=parseVailForecast(calendarHTML,new Date(calendarAt),'northstar');
 assert.deepEqual(report.narrative,result);assert.equal(report.writtenCheck.status,'calendar-snowfall');
 assert.equal(report.widget,null);
 assert.deepEqual(report.writtenCheck.targetDates,['2026-12-30','2026-12-31','2027-01-01']);
 assert.deepEqual(parseVailForecast(calendarHTML,new Date(calendarAt),'heavenly').narrative,null);
 assert.deepEqual(northstarWrittenForecast(calendarHTML,calendarAt+86400000).amounts,result.amounts);
});
test('calendar forecast rejects mismatched weekday, ambiguous year anchors and unrelated content',()=>{
 for(const bad of [calendarHTML.replace('Wednesday','Tuesday'),calendarHTML.replace('Thursday, Dec. 31','Thursday, Dec. 30'),calendarHTML.replace('December 30 2026','December 29 2026'),calendarHTML.replace('Today','This week'),calendarHTML.replace('Village Events','Tickets'),calendarHTML+calendarHTML,'<!--'+calendarHTML+'-->'])assert.equal(northstarWrittenForecast(bad,calendarAt),null);
 const badRange=northstarWrittenForecast(calendarHTML.replace('11–17','17–11'),calendarAt);
 assert.ok(badRange&&!badRange.amounts.some(a=>a.snow==='17–11'));
});

import {heavenlyWrittenSnow,parseVailSnow,fetchSnowReports} from '../worker/snow.js';
import {page} from './page-harness.mjs';
import {compareResortHours} from '../worker/ski-day.js';
const eve=Date.parse('2026-12-31T23:55:00-08:00');
const northstarEve='<h2>Northstar Weather Forecast</h2><p>Thursday, December 31, 2026</p><p>Snowfall in the past 12 hours: 10 inches (<span>17 inches at the summit and 12 inches at mid-mountain)</span><br>Snowfall in the past 24 hour: 23 inches</p><h3>Mountain Operations &amp; Terrain</h3>';
const heavenlyEve='<div class="resort_commentary__body"><p><strong>Thursday, 12/31 | 4:30 PM</strong></p><p>Good morning! We\'ve woken up to an incredible<strong> 38<span><strong> i</strong>nches of fresh snow!</span></strong></p><p>Expect 5–9 inches overnight.</p></div>';
test('Dec 31 Northstar named-station parenthetical does not swallow the following 24-hour amount',()=>{
 const r=northstarWrittenSnow(northstarEve,widget('2026-12-31T14:25:00Z'),eve);
 assert.equal(r.last12,'10');assert.equal(r.last24,'23');assert.deepEqual(r.stationAmounts,[{field:'last12',station:'Summit',inches:'17'},{field:'last12',station:'Mid-mountain',inches:'12'}]);
 assert.equal(r.station,null);assert.equal(r.issuedAt,null);assert.equal(r.differences[0].reason,'unmatched');
 assert.equal(northstarWrittenSnow(northstarEve.replace('17 inches at the summit','17 inches somewhere'),null,eve).last24,null);
});
test('Heavenly numeric date heading and split inline word retain morning narrative without asserting overnight',()=>{
 const r=heavenlyWrittenSnow(heavenlyEve,new Date(eve));
 assert.deepEqual(r,{reportDate:'2026-12-31',issuedAt:'2027-01-01T00:30:00.000Z',station:null,previousDay:false,morningFresh:'38',differences:[]});
 assert.equal(heavenlyWrittenSnow(heavenlyEve,new Date(eve+86400000)).previousDay,true);
 assert.equal(heavenlyWrittenSnow(heavenlyEve.replace('Thursday','Wednesday'),new Date(eve)),null);
 assert.equal(heavenlyWrittenSnow(heavenlyEve.replace('woken up to','expect'),new Date(eve)),null);
 assert.equal(heavenlyWrittenSnow(heavenlyEve.replace('12/31','2/30'),new Date(eve)),null);
 assert.equal(heavenlyWrittenSnow('<script>'+heavenlyEve+'</script>',new Date(eve)),null);
 const fc=parseVailForecast(heavenlyEve,new Date(eve),'heavenly');
 assert.ok(fc.narrative?.amounts.some(a=>a.snow==='5–9'));
 assert.ok(!fc.narrative.amounts.some(a=>a.snow==='38'));
});
test('written source evidence remains separate from station widget and renders named station/date qualifications',async()=>{
 const a=page({now:new Date(eve).toISOString()});await a.settle();
 const h={id:'heavenly',source:'https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',writtenSnow:heavenlyWrittenSnow(heavenlyEve,new Date(eve)),stations:[{name:'Unknown station',overnight:'0'}]};
 const n={id:'northstar',writtenSnow:northstarWrittenSnow(northstarEve,widget('2026-12-31T14:25:00Z'),eve),stations:[{name:'Summit reporting',last24:'17'}]};
 const hm=a.run('writtenSnowMarkup('+JSON.stringify(h)+',false)');
 assert.match(hm,/Morning fresh snow: 38″/);assert.match(hm,/window and measuring station not published/);
 const nm=a.run('writtenSnowMarkup('+JSON.stringify(n)+',false)');
 assert.match(nm,/Summit · 12h 17″/);assert.match(nm,/Mid-mountain · 12h 12″/);assert.match(nm,/24h written 23″ vs widget 20″/);
 assert.equal(h.stations[0].overnight,'0');assert.equal(n.stations[0].last24,'17');
});
test('hourly comparison identifies written amount change without manufacturing numeric snowfall',()=>{
 const row=(e,amount)=>({id:'heavenly',source:'https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',issuedAt:'2026-12-31T23:00:00Z',observedAt:e,state:'reported',stations:[{name:'Stake',last24:'38'}],writtenSnow:{reportDate:'2026-12-31',issuedAt:'2027-01-01T00:30:00Z',morningFresh:amount}});
 const prev={slot:'2027-01-01T06:00:00Z',checkedAt:'2027-01-01T06:10:00Z',lifts:[]},cur={slot:'2027-01-01T07:00:00Z',checkedAt:'2027-01-01T07:10:00Z',lifts:[]};
 const first=row('2027-01-01T06:10:00Z','17'),last=row('2027-01-01T07:10:00Z','38');
 const r=compareResortHours(cur,[last],prev,[first]).rows.find(r=>r.id==='heavenly');
 assert.equal(r.writtenComparison.state,'written-values-differ');assert.equal(r.snowComplete,false);assert.deepEqual(r.snowChanges,[]);
 assert.equal(compareResortHours(cur,[last],prev,[{...last,observedAt:first.observedAt}]).rows.find(r=>r.id==='heavenly').writtenComparison.state,'same-published-values');
});

const jan2=Date.parse('2027-01-02T13:18:00Z');
const heavenlyJan='<div class="resort_commentary__body"><p><strong>1/1/2027 Heavenly Powder Report: Fresh powder</strong></p><p>We\'ve scored 33&quot; of fresh powder in the last 48 hours.</p></div>';
test('Heavenly Jan 1 calendar-only powder report records the stated 48h period without manufacturing station, issue clock or storm total',()=>{
 const r=heavenlyWrittenSnow(heavenlyJan,new Date(jan2));
 assert.deepEqual(r,{reportDate:'2027-01-01',issuedAt:null,station:null,previousDay:true,last48:'33',differences:[]});
 assert.equal(parseVailForecast(heavenlyJan,new Date(jan2),'heavenly').narrative,null);
 const w={issuedAt:'2027-01-01T14:30:00Z',stations:[{name:'Summit reporting',last48:'30'}]};
 assert.deepEqual(heavenlyWrittenSnow(heavenlyJan,new Date(jan2),w).differences,[{field:'last48',written:'33',widget:'30',widgetStation:'Summit reporting',widgetIssuedAt:w.issuedAt,reason:'unmatched'}]);
 assert.equal(heavenlyWrittenSnow(heavenlyJan,new Date(jan2),{...w,issuedAt:'2027-01-02T13:00:00Z'}).differences[0].reason,'different-date');
 assert.equal(w.stations[0].last48,'30');
 for(const bad of [heavenlyJan.replace('1/1/2027','1/3/2027'),heavenlyJan.replace('1/1/2027','2/30/2026'),heavenlyJan.replace("We've scored",'We expect'),heavenlyJan.replace('48 hours','storm'),heavenlyJan.replace('</div>',"<p>We\'ve scored 40 inches of fresh powder in the last 48 hours.</p></div>"),heavenlyJan.replace('</div>','<p>12/31/2026 Heavenly Powder Report:</p></div>'),'<script>'+heavenlyJan+'</script>',heavenlyJan.replace('resort_commentary__body','external')])assert.equal(heavenlyWrittenSnow(bad,new Date(jan2)),null);
});
test('Heavenly rolling 48h written note survives a failed widget and stays separate in the resort details',async t=>{
 t.mock.timers.enable({apis:['Date'],now:jan2});
 const source='https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx';
 const d=await fetchSnowReports(async u=>{if(u===source)return heavenlyJan;throw Error('unavailable')});
 const r=d.reports.find(x=>x.id==='heavenly');
 assert.equal(r.unavailable,true);assert.deepEqual(r.stations,[]);assert.equal(r.writtenSnow.last48,'33');
 const p=page({now:new Date(jan2).toISOString()});await p.settle();
 const html=p.run('writtenSnowMarkup('+JSON.stringify(r)+',false)');
 assert.match(html,/Prior written report · Jan 1 · time unknown/);
 assert.match(html,/48h 33″/);assert.match(html,/Reporting station not specified/);assert.match(html,/exact measurement end time not supplied; not a storm total/);
});
test('a revised calendar-only 48h note is a written change, not a matched fresh snow measurement',()=>{
 const row=(e,amount)=>({id:'heavenly',source:'https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',issuedAt:'2027-01-01T14:00:00Z',observedAt:e,state:'reported',stations:[{name:'Stake',last24:'8'}],writtenSnow:{reportDate:'2027-01-01',issuedAt:null,station:null,last48:amount}});
 const prev={slot:'2027-01-02T12:00:00Z',checkedAt:'2027-01-02T12:10:00Z',lifts:[]},cur={slot:'2027-01-02T13:00:00Z',checkedAt:'2027-01-02T13:10:00Z',lifts:[]};
 const r=compareResortHours(cur,[row(cur.checkedAt,'33')],prev,[row(prev.checkedAt,'30')]).rows.find(x=>x.id==='heavenly');
 assert.equal(r.writtenComparison.state,'written-values-differ');assert.deepEqual(r.snowChanges,[]);assert.equal(r.snowComplete,false);
});
