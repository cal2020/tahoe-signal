import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {capturePublicRadarTiles as capturePublicRadar,readPublicRadarHealth} from '../worker/storm-radar-monitor.js';
import {compareScheduledRadarTiles} from '../scripts/live-scheduled-radar-agreement.mjs';
import {database} from './database.mjs';
const now=Date.parse('2027-01-01T03:20:00Z');
const chunk=(type,data)=>{const h=Buffer.alloc(8);h.writeUInt32BE(data.length);h.write(type,4);return Buffer.concat([h,data,Buffer.alloc(4)])};
function png(echo=false){
 const header=Buffer.alloc(13);header.writeUInt32BE(256);header.writeUInt32BE(256,4);header[8]=8;header[9]=6;
 const raw=Buffer.alloc(1025*256);if(echo)raw[4]=255;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const image=(which=false)=>new Response(png(which),{headers:{'Content-Type':'image/png'}});
test('exact scheduled source fingerprints are independently reproducible; changed bytes and refusals cannot pass',async()=>{
 const db=database();await capturePublicRadar(db,async()=>({meta:{end_valid:new Date(now-120000).toISOString()}}),now,async()=>image());
 const health=await readPublicRadarHealth(db);assert.equal(health.tileCheck.completeFrames,3);
 assert.ok(health.tileCheck.frames.flatMap(f=>f.tiles).every(t=>/^[0-9a-f]{64}$/.test(t.sha256)));
 let calls=0;const good=await compareScheduledRadarTiles(health,{now,fetcher:async()=>{calls++;return image()}});
 assert.equal(good.status,'complete-scheduled-inputs-matched');assert.equal(good.matched,12);assert.equal(calls,12);
 const repeated=JSON.parse(JSON.stringify(health));repeated.tileCheck.frames[1]=repeated.tileCheck.frames[0];
 const invalid=await compareScheduledRadarTiles(repeated,{now,fetcher:async()=>{calls++;return image()}});
 assert.equal(invalid.status,'invalid-scheduled-tile-receipt');assert.equal(calls,12);
 const changed=await compareScheduledRadarTiles(health,{now,fetcher:async()=>image(true)});
 assert.equal(changed.matched,0);assert.equal(changed.status,'scheduled-inputs-unverified');assert.ok(changed.rows.every(r=>r.state==='different-bytes'));
 calls=0;const denied=await compareScheduledRadarTiles(health,{now,fetcher:async()=>{calls++;return new Response(null,{status:429})}});
 assert.equal(calls,1);assert.equal(denied.unavailable,12);assert.equal(denied.matched,0);
});
test('a retained partial scheduled receipt can verify recorded bytes but never imply a complete mosaic',async()=>{
 const db=database();let n=0;await capturePublicRadar(db,async()=>({meta:{end_valid:new Date(now-120000).toISOString()}}),now,async()=>++n===1?new Response(null,{status:403}):image());
 const health=await readPublicRadarHealth(db),r=await compareScheduledRadarTiles(health,{now,fetcher:async()=>image()});
 assert.equal(health.state,'tiles-unavailable');assert.equal(r.matched,3);assert.equal(r.failedAtCapture,1);assert.equal(r.status,'partial-scheduled-inputs-matched');
});

test('scheduled receipt replays the actual approved reliability endpoint and rejects a foreign one',async()=>{
 const db=database();let n=0;await capturePublicRadar(db,async()=>({meta:{end_valid:new Date(now-120000).toISOString()}}),now,async()=>++n===1?new Response(null,{status:502}):image());
 const h=await readPublicRadarHealth(db),urls=[];const r=await compareScheduledRadarTiles(h,{now,fetcher:async url=>{urls.push(url);return image()}});
 assert.equal(r.matched,12);assert.equal(new URL(urls[0]).origin,'https://iem.weather.im');assert.ok(urls.slice(1).every(u=>new URL(u).origin==='https://mesonet1.agron.iastate.edu'));
 h.tileCheck.frames[0].tiles[0].sourceEndpoint='https://evil.test';urls.length=0;const bad=await compareScheduledRadarTiles(h,{now,fetcher:async url=>{urls.push(url);return image()}});assert.equal(bad.matched,11);assert.equal(urls.length,11);
});
