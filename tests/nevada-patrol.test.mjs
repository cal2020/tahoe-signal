import test from 'node:test';
import assert from 'node:assert/strict';
import {parseNevadaPatrol,fetchNevadaPatrol,attachNevadaPatrol} from '../worker/nevada-patrol.js';
import {roadSnapshot} from '../worker/road-snapshot.js';
import {runMonitor,monitorAPI} from '../worker/monitor.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
const now=Date.parse('2026-12-31T23:29:30Z'),at=new Date(now).toISOString();
const call=(location,area,id='26W059137',date='12/31/2026',clock='02:51:11 PM')=>[date,clock,'Motorist Assist',location,area,'Possible Delays',id,''];
const calls=[call('US50 &amp; GOLF CLUB;WBEO','CARSON CITY'),call('SR28 1DO; SB','GLENBROOK','26W059127'),call('IR80 E / PEQUOP;ebon blocking','WELLS','26H260655'),call('SUN VALLEY BLVD &amp; EL RANCHO DR','RENO','26H260905'),call('US50 / SR28;WBAT','CARSON CITY','26W059110'),call('IR580 S / NEIL RD','RENO','26W059111')];
function board(rows=calls,stamp='12/31/2026 3:28:36 PM',count=rows.length){
 return '<DIV>Display Last Updated: '+stamp+'</DIV><table ID="Table1"><tr><td colspan="8">Total Current Incidents: '+count+'</td></tr><tr>'+['Date','Time','Type','Location','City/County','Roadway Status','CallID','Event Number'].map(x=>'<th>'+x+'</th>').join('')+'</tr>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</table>';
}
test('active dispatch board keeps old call times, primary highway and regional geography, never infers lane or clearance',()=>{
 const p=parseNevadaPatrol(board(),now);assert.equal(p.status,'current');assert.equal(p.total,6);assert.equal(p.listingAt,'2026-12-31T23:28:36.000Z');assert.deepEqual(p.rows.map(x=>x.route),['US-50','SR-28','US-50','I-580']);assert.equal(p.rows[0].callAt,'2026-12-31T22:51:11.000Z');assert.equal(p.rows[0].location,'US50 & GOLF CLUB;WBEO');assert.equal(p.rows[0].roadwayStatus,'Possible Delays');assert.equal(p.rows[0].direction,undefined);assert.equal(p.rows[0].fullClosure,undefined);
});
test('zero count, stale board, corrupt table, future or DST clock, duplicate IDs and transport failure',async()=>{
 assert.equal(parseNevadaPatrol(board([]),now).total,0);assert.equal(parseNevadaPatrol(board(),now+600000).status,'stale');
 for(const html of [board(calls,undefined,7),board([calls[0],calls[0]]),board().replace('Event Number','Other'),board([], '11/1/2026 1:30:00 AM'),board([], '3/8/2026 2:30:00 AM'),board([], '12/31/2026 3:40:00 PM'),board([call('US50','CARSON CITY','x','12/31/2026','04:00:00 PM')])])assert.throws(()=>parseNevadaPatrol(html,now));
 assert.equal((await fetchNevadaPatrol(async()=>{throw Error('outage')},()=>now)).status,'unavailable');
});
test('all seven groups independent of 511 restrictions, source receipt persists and UI warns against all-clear',async()=>{
 const patrol=parseNevadaPatrol(board(),now),routes=['I-80','US-50','SR-28','SR-431','SR-207','I-580','SR-88'];
 const group=route=>({route,segments:[],incidents:[],incidentsAt:at});
 const before={retrievedAt:at,groups:routes.slice(0,-1).map(group),approach88:group('SR-88')};
 const after=attachNevadaPatrol(before,patrol);assert.equal(after.groups[1].patrol.rows.length,2);assert.equal(after.approach88.patrol.rows.length,0);
 const snap=n=>roadSnapshot([],{retrievedAt:at,points:[]},{retrievedAt:at,incidents:[],coverage:[]},n);
 const baseline=snap(before),current=snap(after);
 assert.deepEqual(current.roads,baseline.roads);assert.deepEqual(current.incomplete,baseline.incomplete);
 assert.equal(current.coverage.nevadaPatrol.counts['US-50'],2);
 const DB=database();await runMonitor({DB},async()=>current);const last=(await (await monitorAPI(new Request('https://example.test/api/monitor/latest'),{DB})).json()).lastRun;
 assert.deepEqual(last.nevadaPatrol,current.coverage.nevadaPatrol);
 assert.equal(last.comparisonComplete,false);
 const p=page({now:at});await p.settle();
 const render=(r,fail=false)=>p.run('nvPatrolMarkup('+JSON.stringify(r)+','+fail+')');
 assert.match(render(after.groups[1].patrol),/Highway Patrol dispatch.*2 regional route listing.*Possible Delays.*call.*exact stretch/s);
 assert.match(render(after.approach88.patrol),/No matching regional calls listed. Not an all-clear/);
 assert.match(render({...after.groups[1].patrol,status:'stale'}),/Older board · current listings unknown/);
 assert.match(render(after.groups[1].patrol,true),/listing unavailable/);
 assert.doesNotMatch(render(after.groups[1].patrol,true),/GOLF CLUB/);
});

test('background Nevada Patrol listing shows seven independently scoped counts, not direction-specific clearance',async()=>{
 const patrol=parseNevadaPatrol(board(),now);
 const groups=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
 const counts=Object.fromEntries(groups.map(route=>[route,patrol.rows.filter(r=>r.route===route).length]));
 const r={status:patrol.status,listingAt:patrol.listingAt,checkedAt:at,total:patrol.total,counts};
 const p=page({now:at});await p.settle();
 const render=(record,finished=at,error=false)=>p.run('state.latestObserved='+JSON.stringify(finished)+';state.latestError='+error+';state.latestNevadaPatrol='+JSON.stringify(record)+';wxNevadaPatrolReceipt()');
 const html=render(r);
 assert.match(html,/Board updated.*4 regional listings/);
 assert.match(html,/US-50<\/strong> · 2 regional calls listed/);
 assert.match(html,/NV-88<\/strong> · 0 regional calls listed/);
 assert.match(html,/not direction-specific road status, restrictions or clearance/);
 assert.match(html,/No listed call does not establish road clearance/);
 assert.match(html,/Official dispatch board/);
 const missing={...r,counts:{...counts,'SR-431':null}};
 const m=render(missing);assert.match(m,/regional counts incomplete/);assert.match(m,/NV-431<\/strong> · Current listing unknown/);
 assert.match(m,/US-50<\/strong> · 2 regional calls listed/);
 const bad=render({...r,total:1});assert.match(bad,/regional counts incomplete/);assert.doesNotMatch(bad,/2 regional calls listed/);
 for(const s of [render({...r,status:'stale'}),render({...r,checkedAt:new Date(now+1000).toISOString()}),render(r,at,true)]){assert.match(s,/Current dispatch listing unverified/);assert.doesNotMatch(s,/2 regional calls listed|0 regional calls listed/);}
});
