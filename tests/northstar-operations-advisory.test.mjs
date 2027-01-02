import test from 'node:test';
import assert from 'node:assert/strict';
import {parseVailForecast,fetchSnowReports} from '../worker/snow.js';
import {compareResortAdvisory} from '../worker/resort-commentary-advisory.js';
import {captureResortHour,latestResortHour} from '../worker/ski-day.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
const source='https://www.northstarcalifornia.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx';
const first={slot:'2027-01-01T07:00:00Z',checkedAt:'2027-01-01T07:08:00Z',lifts:[]};
const next={slot:'2027-01-01T08:00:00Z',checkedAt:'2027-01-01T08:08:00Z',lifts:[]};
const note=(heading='Thursday, December 31, 2026',names='Arrow Express, Backside Express, Big Springs Gondola, Comstock Express, Highlands Gondola, Martis Camp Express, Rendezvous Triple, Tahoe Zephyr Express, The Big Easy Quad, Village Express, and Vista Express',carpets=true)=>'<div class="resort_commentary__body"><p>Our Mountain Operations teams are actively working to clear lifts, downed trees, and trails for the safety of our guests, alongside ongoing avalanche control work. Expect delays, wind holds, and dynamic openings throughout the day—check Epic Mix Alerts.</p><h3>Weather &amp; Snowfall</h3><p>'+heading+'</p><p>Snowfall in the past 12 hours: 10 inches (17 inches at the summit and 12 inches at mid-mountain)</p><p>Snowfall in the past 24 hour: 23 inches</p><h3>Mountain Operations &amp; Terrain</h3><p>Opening &amp; Status: Terrain and lift openings are provisional and storm-dependent, with frontside priorities (such as Big Springs Gondola, Vista, Arrow, and Comstock) targeted first as safety work clears.</p><p>Scheduled / Featured Lifts (when cleared): '+names+'.</p><p>Learning Terrain: '+(carpets?'No Carpets will be open today for learning terrain.':'Check the lift page.')+'</p><p>Terrain Parks: Closed while crews dig out and rebuild features after the storm.</p><h3>Snow Conditions &amp; Weather Forecast</h3><p>Today: Heavy snow.</p><h3>Village Events &amp; Holiday Programming</h3></div>';
const parse=(text=note(),receipt=next)=>parseVailForecast(text,new Date(receipt.checkedAt),'northstar');
const row=(receipt,html=note())=>{const forecast=parse(html,receipt);return {id:'northstar',source,issuedAt:'2026-12-31T14:25:00Z',observedAt:receipt.checkedAt,stations:[{name:'Stake',last24:'17'}],forecast,resortAdvisory:forecast.advisory,writtenCheck:forecast.writtenCheck}};
test('Northstar direct Dec 31 source plan is calendar evidence, not an actual lift, terrain or warning observation',()=>{
 const a=parse().advisory;
 assert.equal(a.issuedAt,null);assert.equal(a.reportDate,'2026-12-31');assert.equal(a.previousDay,true);
 assert.deepEqual(a.priorityLifts,['Arrow','Big Springs Gondola','Comstock','Vista']);assert.equal(a.scheduledLifts.length,11);
 assert.equal(a.learningCarpetsClosed,true);assert.equal(a.terrainParksClosed,true);
 assert.equal(a.undatedAvalancheWork,true);assert.equal(a.undatedWindHoldRisk,true);
 assert.equal(a.provisionalOpenings,true);assert.equal(a.forecastWind,undefined);assert.equal(parse().narrative,null);
 for(const html of [note('Wednesday, December 31, 2026'),note('Saturday, January 2, 2027'),note().replace('resort_commentary__body','external'),'<script>'+note()+'</script>',note()+note()])assert.equal(parse(html).advisory,undefined);
 assert.equal(parse(note(undefined,'Arrow Express, Arrow Express')).advisory.scheduledLifts,undefined);
 assert.equal(parse(note().replace('are provisional','are not provisional')).advisory.scheduledLifts,undefined);
 assert.equal(parse(note().replace('No Carpets will be open','Carpets will be open')).advisory.learningCarpetsClosed,undefined);
});
test('Northstar note survives the failed numeric widget; never used as measured snowfall or raw operations',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse(next.checkedAt)});
 const d=await fetchSnowReports(async u=>{if(u===source)return note();throw Error('unavailable')});
 const r=d.reports.find(x=>x.id==='northstar');
 assert.equal(r.unavailable,true);assert.deepEqual(r.stations,[]);assert.equal(r.forecast.advisory.scheduledLifts.length,11);assert.equal(r.writtenSnow.last24,'23');
});
test('calendar comparisons use exact source/date, not clock speculation or lift reopening on removed plan',()=>{
 const a=row(first),b=row(next,note(undefined,'Arrow Express, Big Springs Gondola',false));
 const comparison=compareResortAdvisory('northstar',b,a,next,first,true);
 assert.equal(comparison.state,'same-report-date-differs');
 assert.deepEqual(comparison.changes.map(x=>[x.field,x.kind]),[['scheduledLifts','same-report-date-differs'],['learningCarpetsClosed','no-longer-stated']]);
 assert.equal(comparison.changes[1].to,null);
 const reorder=row(next,note(undefined,parse().advisory.scheduledLifts.slice().reverse().join(', ')));
 assert.equal(compareResortAdvisory('northstar',reorder,a,next,first,true).state,'same-published-facts');
 assert.equal(compareResortAdvisory('northstar',row(next,note('Wednesday, December 30, 2026')),a,next,first,true).state,'older-report-date');
 assert.equal(compareResortAdvisory('northstar',{...b,source:'https://example.com'},a,next,first,true).state,'current-note-unverified');
 assert.equal(compareResortAdvisory('northstar',{...b,resortAdvisory:{...b.resortAdvisory,checkedAt:first.checkedAt}},a,next,first,true).state,'current-note-unverified');
});
test('adjacent-hour Northstar archive and browser separately show prior-day conditional plan and date-unverified page preface',async()=>{
 const a=row(first),b=row(next,note(undefined,'Arrow Express, Big Springs Gondola',false));
 const db=database(),load=r=>({reports:[r],retrievedAt:r.observedAt});
 await captureResortHour(db,()=>load(a),()=>null,Date.parse(first.checkedAt),()=>Date.parse(first.checkedAt));
 await captureResortHour(db,()=>load(b),()=>null,Date.parse(next.checkedAt),()=>Date.parse(next.checkedAt));
 const r=await latestResortHour(db,true);assert.equal(r.snow.find(x=>x.id==='northstar').resortAdvisory.scheduledLifts.length,2);
 assert.equal(r.comparison.rows.find(x=>x.id==='northstar').resortAdvisoryComparison.state,'same-report-date-differs');assert.equal(r.comparison.changes,0);
 const p=page({now:next.checkedAt});await p.settle();
 const html=p.run('wxHourlyResortAdvisory('+JSON.stringify(r)+',true)');
 assert.match(html,/Northstar operations and terrain note/);assert.match(html,/Prior-day or earlier note/);assert.match(html,/publication time unverified/);assert.match(html,/Conditional lift list · 2 named/);
 assert.match(html,/date unverified/);assert.match(html,/not a cancellation or clearance/);assert.match(html,/Not a current lift or terrain status/);
 const rendered=p.run('resortForecastMarkup('+JSON.stringify(a)+')');
 assert.match(rendered,/Conditional lift list · 11 named/);assert.match(rendered,/Learning carpets planned closed/);assert.match(rendered,/priorities/i);
});

test('Jan 1 ordinal heading without a year comma retains the prior-day provisional seven-lift operations note',async t=>{
 const at={checkedAt:'2027-01-02T13:18:00Z'};
 const html=note('Friday, January 1<sup>st</sup> 2027','Arrow Express, Big Springs Gondola, Comstock Express, Tahoe Zephyr Express, Village Express, Vista Express, The Big Easy Quad').replace('10 inches (17 inches at the summit and 12 inches at mid-mountain)','2 inches').replace('23 inches','20 inches');
 const forecast=parse(html,at);
 assert.equal(forecast.advisory.reportDate,'2027-01-01');assert.equal(forecast.advisory.issuedAt,null);assert.equal(forecast.advisory.previousDay,true);assert.equal(forecast.advisory.scheduledLifts.length,7);
 assert.equal(forecast.narrative,null);assert.equal(parse(html.replace('Friday','Monday'),at).advisory,undefined);
 assert.equal(parse(html.replace('Friday, January 1<sup>st</sup>','Sunday, January 3<sup>rd</sup>'),at).advisory,undefined);
 t.mock.timers.enable({apis:['Date'],now:Date.parse(at.checkedAt)});
 const d=await fetchSnowReports(async u=>{if(u===source)return html;throw Error('unavailable')});
 const r=d.reports.find(x=>x.id==='northstar');
 assert.equal(r.unavailable,true);assert.deepEqual(r.stations,[]);assert.equal(r.writtenSnow.last12,'2');assert.equal(r.writtenSnow.last24,'20');assert.equal(r.forecast.advisory.scheduledLifts.length,7);
});

test('Jan 1 Northstar lifts possible but not guaranteed are a distinct plan, not scheduled or open inventory',async()=>{
 const receipt={slot:'2027-01-02T14:00:00Z',checkedAt:'2027-01-02T14:32:00Z',lifts:[]};
 const names='Arrow Express, Big Springs Gondola, Comstock Express, Highlands Gondola, Tahoe Zephyr Express, The Big Easy Quad, and Vista Express';
 const body=note('Friday, January 1st 2027',names).replace('.</p><p>Learning Terrain:', '. Backside Express and Martis Camp Express are possible but not guaranteed.</p><p>Learning Terrain:');
 const r=row(receipt,body),f=r.resortAdvisory;
 assert.equal(f.scheduledLifts.length,7);assert.deepEqual(f.possibleLifts,['Backside Express','Martis Camp Express']);assert.equal(f.previousDay,true);
 assert.ok(!f.scheduledLifts.includes('Backside Express'));
 for(const bad of [body.replace('possible but not guaranteed','guaranteed'),body.replace('Backside Express and Martis Camp Express','Backside Express and Arrow Express'),body.replace('Backside Express and Martis Camp Express','Backside Express and Backside Express')])assert.equal(parse(bad,receipt).advisory.possibleLifts,undefined);
 const prev={...receipt,slot:'2027-01-02T13:00:00Z',checkedAt:'2027-01-02T13:32:00Z'};
 const first=row(prev,body.replace(' Backside Express and Martis Camp Express are possible but not guaranteed.',''));
 const cmp=compareResortAdvisory('northstar',r,first,receipt,prev,true);
 assert.equal(cmp.state,'same-report-date-differs');assert.deepEqual(cmp.changes,[{field:'possibleLifts',from:null,to:['Backside Express','Martis Camp Express'],kind:'newly-stated'}]);
 const ui=page({now:receipt.checkedAt});await ui.settle();
 const h=ui.run('resortForecastMarkup('+JSON.stringify(r)+')');
 assert.match(h,/Conditional lift list · 7 named/);assert.match(h,/Possible, not guaranteed · 2 named/);assert.match(h,/Backside Express, Martis Camp Express/);assert.match(h,/Not a current lift or terrain status/);assert.match(h,/Prior-day or earlier note/);
});
