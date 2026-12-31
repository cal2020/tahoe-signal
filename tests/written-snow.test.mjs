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
