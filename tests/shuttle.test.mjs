import test from 'node:test';
import assert from 'node:assert/strict';
import {parseKingsburyTimetable,fetchShuttleTimetable,HEAVENLY_SHUTTLE_SOURCE} from '../worker/shuttle.js';
import {page} from './page-harness.mjs';
const now='2026-12-30T18:00:00Z';
const table=(rows)=>'<table><thead><tr>'+['Transit Center','Boulder Lodge','Stagecoach Lodge','Boulder Lodge (Return)'].map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
const rows=[
 ['6:40','6:55','7:05','7:10'],['7:45','8:00','8:30','8:35'],['9:00','9:15','9:50','9:55'],['10:20','10:35','11:10','11:15'],
 ['11:40','11:55','12:30','12:35'],['1:00','1:15','1:50','1:55'],['2:20','2:35','3:10','3:15'],['3:40','3:55','4:30','4:35'],['5:00','5:15','5:30','5:35']
];
test('official daytime clock rolls through noon, preserves separate directional stops',async()=>{
 const result=await fetchShuttleTimetable(async url=>{assert.equal(url,HEAVENLY_SHUTTLE_SOURCE);return table(rows)},Date.parse(now));
 assert.equal(result.dateConfirmed,false);assert.equal(result.liveServiceConfirmed,false);assert.equal(result.clockInferred,true);
 assert.deepEqual(result.rows[4],[700,715,750,755]);assert.deepEqual(result.rows.at(-1),[1020,1035,1050,1055]);
});
test('malformed, ambiguous, duplicated or unavailable timetable is unknown',async()=>{
 for(const html of ['<p>not available</p>',table(rows)+table(rows),table([rows[0],['7:05','7:20','7:45']]),table([rows[0],['1:05','1:20','1:45','1:50']]),table([['6:40 PM','6:55','7:05','7:10'],rows[1]])])assert.equal(parseKingsburyTimetable(html),null);
 assert.equal((await fetchShuttleTimetable(async()=>{throw Error('outage')},Date.parse(now))).unavailable,true);
});
test('direction-specific published time comparisons; closure and stale data withhold recommendation',async()=>{
 const p=page({now});await p.settle();
 const result=await fetchShuttleTimetable(async()=>table(rows),Date.parse(now));
 p.run('shuttleRead.data='+JSON.stringify(result));
 p.run("tripBudget.startBack='16:30';tripBudget.transfer='15';tripBudget.reserve='5'");
 const render=(base='stage',mode='live',blocked=false,day='dayPlanToday()')=>p.run("kingsburyReturn('"+base+"',"+day+",{mode:'"+mode+"'},"+blocked+")");
 assert.match(render(),/Pickup: Boulder Lodge → Stagecoach Lodge/);
 assert.match(render(),/Last printed departure: 5:15 PM PT/);
 assert.match(render(),/Next printed departure 5:15 PM PT; Stagecoach Lodge listed at 5:30 PM PT/);
 assert.match(render('boulder'),/Pickup: Stagecoach Lodge → Boulder Lodge/);
 assert.match(render('boulder'),/Next printed departure 5:30 PM PT; Boulder Lodge listed at 5:35 PM PT/);
 assert.match(render('stage','shut'),/Do not rely on this shuttle/);
 assert.doesNotMatch(render('stage','shut'),/Next printed departure/);
 assert.doesNotMatch(render('stage','live',true),/Next printed departure/);
 assert.doesNotMatch(render('stage','live',false,"'2026-12-31'"),/Next printed departure/);
 p.run("tripBudget.startBack='16:55'");assert.match(render(),/at or after the last printed departure/);
 p.run("tripBudget.startBack='16:30';tripBudget.reserve=''");assert.match(render(),/enter Start transfer/);
 p.clock.now+=31*60000;assert.match(render(),/unavailable or older/);assert.doesNotMatch(render(),/Last printed departure/);
});

test('deployed Worker bundle serves the timetable endpoint, not just the imported parser',async()=>{
 const {execFileSync}=await import('node:child_process');
 execFileSync(process.execPath,['build.mjs']);
 const {default:worker}=await import('../dist/server/index.js?shuttle-bundle');
 const before=globalThis.fetch;
 try{
  globalThis.fetch=async url=>{assert.equal(String(url),HEAVENLY_SHUTTLE_SOURCE);return new Response(table(rows))};
  const response=await worker.fetch(new Request('https://site.test/api/shuttle-timetable'),{});
  assert.equal(response.status,200);
  const data=await response.json();
  assert.equal(data.kind,'printed-timetable');assert.equal(data.dateConfirmed,false);
  assert.deepEqual(data.rows.at(-1),[1020,1035,1050,1055]);
 }finally{globalThis.fetch=before}
});
