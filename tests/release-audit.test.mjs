import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../dist/server/index.js';
import {fetchPavement} from '../worker/observations.js';
import {archiveHistory} from '../worker/monitor.js';
import {recordResortData} from '../worker/resorts.js';
import {buildState} from '../scripts/check-live.mjs';
import {database} from './database.mjs';
const get=(path,env={})=>worker.fetch(new Request('https://site.test'+path),env);
const station=(at)=>({data:[{rwis:{index:'1',inService:'true',recordTimestamp:at,location:{route:'I-80',locationName:'Donner',latitude:'39.33',longitude:'-120.35'},rwisData:{humidityPrecipData:{essPrecipSituation:'3'},pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essSurfaceStatus:'5',essPavementSensorError:'2'}}]}}}}]});
test('an all-stale pavement JSON snapshot falls back to a fresh CSV, and is kept when CSV fails',async()=>{
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
 const stale=station({recordDate:'2026-05-19',recordTime:'12:56:01'}),csv='index,recordDate,recordTime,locationName,longitude,latitude,route,inService,essPrecipSituation,essSurfaceStatus.1,essPavementSensorError.1\n1,'+[p.year,p.month,p.day].join('-')+','+[p.hour,p.minute,p.second].join(':')+',Donner,-120.35,39.33,I-80,true,3,5,2';
 const fresh=await fetchPavement(async()=>stale,async()=>csv);assert.equal(fresh.points[0].stale,false);assert.deepEqual(fresh.points[0].conditions,['Wet']);
 const kept=await fetchPavement(async()=>stale,async()=>{throw Error()});assert.equal(kept.points[0].stale,true);assert.ok(!kept.districts[0].unavailable);
});
test('version, icon and privacy routes respond, and privacy contact is optional and validated',async()=>{
 assert.equal((await (await get('/api/version')).json()).build,readFileSync('dist/build-id.txt','utf8').trim());
 const icon=await get('/apple-touch-icon.png');assert.equal(icon.headers.get('Content-Type'),'image/png');assert.equal(Buffer.from(await icon.arrayBuffer()).subarray(1,4).toString(),'PNG');
 assert.doesNotMatch(await (await get('/privacy')).text(),/mailto:/);assert.match(await (await get('/privacy')).text(),/fingerprint of your IP address/,'The page names everything an email request stores');assert.match(await (await get('/privacy',{PRIVACY_CONTACT:'privacy@example.test'})).text(),/mailto:privacy@example\.test/);assert.doesNotMatch(await (await get('/privacy',{PRIVACY_CONTACT:'"><script>@x.y'})).text(),/<script>/);
});
test('the live check can tell a stale deployment from a current one',async()=>{
 const f=build=>async()=>Response.json({build});assert.equal((await buildState({fetcher:f('abc'),expected:'abc'})).current,true);assert.equal((await buildState({fetcher:f('old'),expected:'abc'})).current,false);assert.equal((await buildState({fetcher:async()=>new Response('',{status:404}),expected:'abc'})).deployed,null);
});
test('a one-road history request returns only that road baseline',async()=>{
 const DB=database();for(const road of ['80','50'])DB.sql.prepare("INSERT INTO road_events(id,road,time,new_status,report,source,kind) VALUES(?,?,?,?,?,?,?)").run('b'+road,road,'2026-12-23T00:00:00.000Z','clear','x','s','baseline');
 const q=road=>archiveHistory({DB},new URL('https://t.test/?since=2026-12-24T00:00:00.000Z&until=2026-12-24T02:00:00.000Z'+road));assert.deepEqual((await q('&road=80')).baseline.map(e=>e.road),['80']);assert.equal((await q('')).baseline.length,2);
});
test('a persistently older lift page remains historical after thirty minutes',async()=>{
 const DB=database(),cfg={email_enabled:0,roads:'[]',resorts:'[]',resort_kinds:'[]'},at=m=>new Date(Date.parse('2026-12-24T17:00:00Z')+m*60000).toISOString();
 const save=(seen,issued,status)=>recordResortData({DB},{resorts:[{id:'heavenly',observedAt:at(seen),lift:{ok:true,issuedAt:at(issued),open:0,total:1,holds:0,lifts:[{id:'1',name:'A',status,rawStatus:status}]},relay:{ok:false}}]},cfg);
 await save(0,0,'Open');assert.equal((await save(5,-10,'Closed')).changes,0);assert.equal((await save(31,-10,'Closed')).changes,0);
 assert.equal(JSON.parse(DB.sql.prepare("SELECT report FROM road_state WHERE road='resort:heavenly'").get().report).issuedAt,at(0));
 assert.equal((await save(32,32,'Closed')).changes,1,'a genuinely newer publication can recover the feed');
});
