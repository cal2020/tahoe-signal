import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCocorahs,fetchCocorahs,cocorahsURL} from '../worker/cocorahs.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2026-12-31T08:45:00Z');
const header='ObservationDate,ObservationTime,EntryDateTime,StationNumber,StationName,Latitude,Longitude,TotalPrecipAmt,NewSnowDepth,NewSnowSWE,TotalSnowDepth,TotalSnowSWE,DateTimeStamp';
const row=(id='CA-ED-35',name='South Lake Tahoe 1.4 ESE',snow='7.0',depth='19.0',date='2026-12-30',clock='1:10 PM',lat='38.93',lon='-119.94')=>[date,clock,date+' 02:20 PM',id,name,lat,lon,'2.2',snow,'0.4',depth,'NA','2026-12-31 12:00 AM'].join(',');
const csv=(...rows)=>[header,...rows].join('\r\n');
test('daily volunteer measurements preserve exact Pacific window and distinguish depth, trace, zero and missing',()=>{
 const r=parseCocorahs(csv(row(),row('CA-ED-9','Tahoma','T','0'),row('CA-NV-70','Truckee','NA','5'),row('CA-NV-47','Truckee','0','NA'),row('CA-XX-1','Unrelated','12','30','2026-12-30','1:10 PM','37.1'),row('NV-WH-1','Reno','60','100')), 'CA',now);
 assert.equal(r.scopedRows,4);assert.equal(r.partial,false);
 const lake=r.observations.find(v=>v.stationId==='CA-ED-35');
 assert.equal(lake.snowfall,7);assert.equal(lake.depth,19);assert.equal(lake.observedAt,'2026-12-30T21:10:00.000Z');assert.equal(lake.windowStart,'2026-12-29T21:10:00.000Z');
 assert.equal(r.observations.find(v=>v.stationId==='CA-ED-9').snowfall,'trace');
 assert.equal(r.observations.find(v=>v.stationId==='CA-NV-70').snowfall,null);
 assert.equal(r.observations.find(v=>v.stationId==='CA-NV-47').snowfall,0);
});
test('same station/time conflict withholds both competing values, not a low or averaged total',()=>{
 const r=parseCocorahs(csv(row(),row(),row(undefined,undefined,'0','29')),'CA',now).observations[0];
 assert.equal(r.snowfall,null);assert.equal(r.depth,null);assert.deepEqual(r.snowfallConflict,[7,0]);assert.deepEqual(r.depthConflict,[19,29]);
});
test('future, malformed, ambiguous DST and stale observation dates never create a current measurement',()=>{
 const r=parseCocorahs(csv(row(undefined,undefined,'7','19','2026-12-31','7:00 AM'),row('CA-NV-47','Truckee','7','19','2026-12-30','12:00 AM'),row('CA-NV-48','Truckee','NA','NA')), 'CA',now);
 assert.equal(r.partial,true);assert.equal(r.observations.length,1);assert.equal(r.observations[0].stale,true);
 const dst=parseCocorahs(csv(row(undefined,undefined,'7','19','2026-11-01','1:15 AM')),'CA',Date.parse('2026-11-01T12:00Z'));
 assert.equal(dst.observations.length,0);assert.equal(dst.partial,true);
 assert.throws(()=>parseCocorahs('<html>Unavailable</html>','CA',now));
});
test('bounded CA and Nevada exports, independent errors and date range',async()=>{
 assert.match(cocorahsURL('CA',now),/StartDate=2026-12-30&EndDate=2026-12-31&State=CA$/);
 const reports=await fetchCocorahs(async u=>{if(u.endsWith('=NV'))throw Error('unavailable');return csv(row())},now);
 assert.equal(reports[0].observations.length,1);assert.equal(reports[1].unavailable,true);
 const app=page({now:new Date(now).toISOString()});await app.settle();
 app.run('wxState.data='+JSON.stringify({cocorahs:reports,retrievedAt:new Date(now).toISOString()})+';wxState.failed=false');
 const html=app.run('wxVolunteerSnow(wxState.data,false)');
 assert.match(html,/Reported 24h snow\/sleet: <strong>7″/);
 assert.match(html,/Total snowpack depth: 19″/);assert.match(html,/Source unavailable; snowfall unknown/);
 assert.match(html,/CA-ED-35/);assert.match(html,/elevation not supplied/);
 assert.doesNotMatch(app.run("sixAreaTable('measured')"),/CoCoRaHS|CA-ED-35/);
});

test('natural hourly receipt records volunteer coverage once without treating it as resort snowfall',async()=>{
 const {database}=await import('./database.mjs');
 const {captureResortHour,latestResortHour}=await import('../worker/ski-day.js');
 const db=database();let calls=0;
 const read=()=>{calls++;return fetchCocorahs(async u=>u.endsWith('=CA')?csv(row()):'invalid',now)};
 const first=await captureResortHour(db,()=>null,()=>null,now,()=>now,null,read);
 assert.equal(first.cocorahs[0].recent,1);assert.equal(first.cocorahs[0].latestObservation,'2026-12-30T21:10:00.000Z');
 assert.equal(first.cocorahs[1].unavailable,true);assert.equal(first.state,'partial');
 assert.equal(first.snow.filter(v=>v.state==='reported').length,0);
 assert.equal((await captureResortHour(db,()=>null,()=>null,now+60000,()=>now+60000,null,read)).state,'already-recorded');
 assert.equal(calls,1);assert.deepEqual((await latestResortHour(db)).cocorahs,first.cocorahs);
});
