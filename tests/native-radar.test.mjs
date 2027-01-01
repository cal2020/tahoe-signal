import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {nativeRadarCRC,nativeRadarWorld,nativeRadarCell,nativeRadarArchiveTarget,decodeNativeRadarPNG,readNativeRadarFrame} from '../worker/native-radar.js';
import {capturePublicRadar,readPublicRadarHealth,readPublicRadarSkill,publicRadarMotion,publicRadarProject} from '../worker/storm-radar-monitor.js';
import {compareScheduledNativeRadar} from '../scripts/live-scheduled-radar-agreement.mjs';
import {database} from './database.mjs';
const world='0.01\n0.00\n0.00\n-0.01\n-129.995\n54.995',now=Date.parse('2027-01-01T04:20:00Z'),at=now-4*60000;
function chunk(type,data){const h=Buffer.alloc(8);h.writeUInt32BE(data.length);h.write(type,4);const crc=Buffer.alloc(4);crc.writeUInt32BE(nativeRadarCRC(Buffer.concat([h.subarray(4),data])));return Buffer.concat([h,data,crc])}
function png(index=0){
 const h=Buffer.alloc(13);h.writeUInt32BE(7000);h.writeUInt32BE(3500,4);h[8]=8;h[9]=3;
 const palette=Buffer.alloc(768);palette.set([164,164,255],86*3);palette.set([128,128,128],255*3);
 const raw=Buffer.alloc(7001*3500,index);for(let i=0;i<raw.length;i+=7001)raw[i]=0;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('PLTE',palette),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const zero=png(),echo=png(100);
const read=async()=>({meta:{product:'lcref',start_valid:new Date(at).toISOString(),end_valid:new Date(at).toISOString()}});
const response=(u,b=zero)=>u.endsWith('.wld')?new Response(world):new Response(b,{headers:{'Content-Type':'image/png'}});
test('native exact timestamp, world transform and zero/missing semantics',async()=>{
 assert.equal(nativeRadarArchiveTarget(at,now),'https://mesonet.agron.iastate.edu/archive/data/2027/01/01/GIS/mrms/lcref_202701010416');
 assert.equal(nativeRadarArchiveTarget(at+60000,now),null);assert.equal(nativeRadarArchiveTarget(now-61*60000,now),null);
 assert.throws(()=>nativeRadarWorld(world.replace('54.995','54.99')));assert.deepEqual([0,1,85,86,254,255].map(nativeRadarCell),[2,0,0,1,1,2]);
 const d=await decodeNativeRadarPNG(zero,world);assert.deepEqual(d.counts,{belowThreshold:0,echo:0,unknown:262144});assert.ok(d.mask.every(v=>v===2));
 const e=await decodeNativeRadarPNG(echo,world);assert.equal(e.counts.echo,262144);
 const corrupt=Buffer.from(zero);corrupt[100]^=1;await assert.rejects(decodeNativeRadarPNG(corrupt,world),/checksum/);
 await assert.rejects(decodeNativeRadarPNG(zero.subarray(0,-12),world),/Incomplete/);
});
test('unknown coverage cannot create matching motion or low-echo windows',()=>{
 const a=new Uint8Array(512*512).fill(2);assert.equal(publicRadarMotion(a,a,512,512),null);
 const f=[at-1200000,at-600000,at].map(at=>({at,mask:a}));assert.equal(publicRadarProject(f,512,512,{x:271,y:167},now),null);
});
test('complete native frames retain exact receipts but unknowns abstain, with separate legacy scores',async()=>{
 const db=database(),urls=[];
 const r=await capturePublicRadar(db,read,now,async u=>{urls.push(u);return response(u)});
 assert.equal(r.state,'abstained');assert.equal(r.nativeCheck.completeFrames,3);assert.equal(urls.length,6);
 const health=await readPublicRadarHealth(db);assert.equal(health.nativeCheck.completeFrames,3);assert.equal(health.tileCheck,undefined);
 const native=await readPublicRadarSkill(db,now,'native');assert.ok(native.length===5&&native.every(row=>row.abstained===1&&row.matched===0));
 assert.deepEqual(await readPublicRadarSkill(db,now),[]);
 const match=await compareScheduledNativeRadar(health,{now,fetcher:async u=>response(u)});
 assert.equal(match.status,'complete-scheduled-native-inputs-matched');assert.equal(match.matched,3);
 const disputed=await compareScheduledNativeRadar(health,{now,fetcher:async u=>response(u,echo)});
 assert.equal(disputed.matched,0);
});
test('denials, wrong coordinates and missing native frames never request another frame or predict',async()=>{
 let urls=[];const db=database();
 const denied=await capturePublicRadar(db,read,now,async u=>{urls.push(u);return new Response('',{status:429})});
 assert.equal(denied.state,'native-raster-unavailable');assert.equal(urls.length,1);assert.equal(denied.nativeCheck.completeFrames,0);assert.deepEqual(denied.windows,[]);
 urls=[];const bad=await readNativeRadarFrame(at,now,async u=>{urls.push(u);return new Response('0.01\n0\n0\n-0.01\n-130\n55')});assert.equal(bad.frame,null);assert.equal(urls.length,1);
});
