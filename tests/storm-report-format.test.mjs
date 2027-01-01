import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
import {readFileSync} from 'node:fs';

const today='2026-12-31T20:00:00Z';
const raw=readFileSync('app.html','utf8');
test('storm report opens directly from a bookmark, and regular weather opens measured reports',async()=>{
 const a=page({now:today});await a.settle();
 for(const [route,mode] of [['weather/forecast','forecast'],['weather/sequence','sequence'],['weather','measured']]){
  a.run('navigate('+JSON.stringify(route)+')');await a.settle();
  assert.equal(a.run('state.view'),'weather');assert.equal(a.run('wxState.mode'),mode);
 }
 a.press({go:'weather/forecast'});assert.equal(a.run('wxState.mode'),'forecast');
 assert.match(raw,/data-go="weather\/forecast">Storm totals &amp; projections/);
});
test('scorecards preserve every core metric, 6 distinct resort names, and expandable per-resort ranges',async()=>{
 const a=page({now:today});await a.settle();
 const score=a.run('wxForecastTable(false)');
 for(const label of ['Original full storm','Expected so far (original)','Measured storm','Remaining forecast','Next 24h','Days 3–7']){
  assert.equal(score.split('data-label="'+label+'"').length-1,6,label);
 }
 for(const id of ['kirkwood','heavenly','northstar','alpine','palisades','rose']){
  assert.equal(score.split('id="wx-range-'+id+'"').length-1,1);
  assert.ok(score.includes('data-go="resort/'+id+'"'));
 }
 assert.match(score,/wx-scorecard/);
 assert.match(score,/Original forecast unavailable/);
 assert.match(score,/Resort storm report unavailable/);
 assert.match(score,/No verified window/);
 assert.match(score,/NWS forecast ranges &amp; source/);
 assert.match(score,/through the check time, or warning end if earlier.*separate resort-report cutoff/);
 assert.match(a.run("sixAreaTable('measured')"),/wx-observed wx-snowcards/);
 assert.match(a.run('wxForecastTable(true)'),/wx-daycards/);
 assert.match(raw,/grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});
test('resort filter narrows both scorecards without altering Today or mountain comparison',async()=>{
 const a=page({now:today});await a.settle();
 a.run("navigate('weather/forecast')");
 a.elements.get('wxReportArea').onchange({target:{value:'heavenly'}});
 assert.equal(a.run('wxState.reportArea'),'heavenly');
 const view=a.run('wxForecastTable(false)');
 assert.match(view,/data-go="resort\/heavenly"/);
 assert.doesNotMatch(view,/data-go="resort\/kirkwood"/);
 assert.doesNotMatch(a.run("sixAreaTable('measured')"),/data-go="resort\/kirkwood"/);
 assert.match(a.run("sixAreaTable('today')"),/data-go="resort\/kirkwood"/);
 assert.match(a.run("sixAreaTable('compare')"),/data-go="resort\/kirkwood"/);
 a.elements.get('wxReportArea').onchange({target:{value:'all'}});
 assert.match(a.run('wxForecastTable(false)'),/data-go="resort\/kirkwood"/);
});

test('phone scorecards pair original and expected forecasts, then keep measured evidence and later storms full width',async()=>{
 const a=page({now:today});await a.settle();
 const score=a.run('wxForecastTable(false)');
 const rows=[...score.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].slice(1);
 assert.equal(rows.length,6);
 for(const [,row] of rows){
  const labels=[...row.matchAll(/<td[^>]*data-label="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(labels,['Original full storm','Expected so far (original)','Measured storm','Remaining forecast','Next 24h','Days 3–7','NWS ranges by period']);
 }
 // CSS must apply at the same breakpoint as the narrow grid, to every resort,
 // without changing desktop columns or the measured-only snowcards.
 assert.match(raw,/@media\(max-width:760px\)\{\s*\.wx-table\.wx-scorecard td\[data-label="Measured storm"\],\.wx-table\.wx-scorecard td\[data-label="Days 3–7"\]\{grid-column:1\/-1\}\s*\}/);
});

test('remaining snowfall duration, warning-end countdown and omitted time are independently labeled',async()=>{
 const a=page({now:'2026-12-31T23:20:00Z'});await a.settle();
 const check='2026-12-31T23:15:00Z',end='2027-01-02T12:00:00Z';
 const event={start:'2026-12-29T12:00:00Z',end,expires:end,event:'Blizzard Warning',startVerified:true};
 const get=(r)=>a.run('wxRemaining({freshGrid:true,grid:'+JSON.stringify(r)+'},'+JSON.stringify(check)+')');
 const partial=get({event,remainingComplete:{start:'2027-01-01T00:00:00Z',end,inches:8}});
 assert.match(partial,/Partial window/);assert.match(partial,/Forecast window · 36h/);
 assert.match(partial,/Alert ends Jan 2, 4:00 AM PT · 36h 40m from now/);
 assert.match(partial,/Not included · Dec 31, 3:15 PM – 4:00 PM PT/);
 const complete=get({event,remaining:{start:check,end,inches:9}});
 assert.match(complete,/Forecast window · 36h 45m/);assert.match(complete,/36h 40m from now/);assert.doesNotMatch(complete,/Partial window/);
 const missing=get({event});assert.match(missing,/No exact total/);assert.match(missing,/Requested · Dec 31, 3:15 PM – Jan 2, 4:00 AM PT · 36h 45m/);
 const future=get({event:{...event,start:'2027-01-01T12:00:00Z'},remaining:{start:'2027-01-01T12:00:00Z',end,inches:3}});
 assert.match(future,/From warning start/);assert.match(future,/Forecast window · 24h/);assert.match(future,/36h 40m from now/);
});
