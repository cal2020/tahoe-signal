import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {nativeRadarCRC,nativeRadarWorld,nativeRadarCell,nativeRadarArchiveTarget,decodeNativeRadarPNG,readNativeRadarFrame} from '../worker/native-radar.js';
import {capturePublicRadar,readPublicRadarHealth,readPublicRadarSkill,publicRadarMotion,publicRadarProject,publicRadarObserved,publicRadarArchiveTime} from '../worker/storm-radar-monitor.js';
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
 const r=await capturePublicRadar(db,now,async u=>{urls.push(u);return response(u)});
 assert.equal(r.state,'abstained');assert.equal(r.nativeCheck.completeFrames,3);assert.equal(urls.length,6);
 assert.equal(r.nativeCheck.selection,'fixed-lag-archive');assert.equal(r.nativeCheck.referenceFrameAt,now-8*60000);assert.equal(r.nativeCheck.requestedAt,now);assert.equal(r.nativeCheck.lagMinutes,8);
 assert.deepEqual(urls,[now-28*60000,now-18*60000,now-8*60000].flatMap(t=>['.wld','.png'].map(ext=>nativeRadarArchiveTarget(t,now)+ext)));

 const health=await readPublicRadarHealth(db);assert.equal(health.nativeCheck.completeFrames,3);assert.equal(health.tileCheck,undefined);
 const native=await readPublicRadarSkill(db,now,'native');assert.ok(native.length===5&&native.every(row=>row.abstained===1&&row.matched===0));
 assert.deepEqual(await readPublicRadarSkill(db,now),[]);
 const match=await compareScheduledNativeRadar(health,{now,fetcher:async u=>response(u)});
 assert.equal(match.status,'complete-scheduled-native-inputs-matched');assert.equal(match.matched,3);
 const disputed=await compareScheduledNativeRadar(health,{now,fetcher:async u=>response(u,echo)});
 assert.equal(disputed.matched,0);
 const fabricated={...health,nativeCheck:{...health.nativeCheck,referenceFrameAt:health.nativeCheck.referenceFrameAt-120000}};
 assert.equal((await compareScheduledNativeRadar(fabricated,{now,fetcher:()=>{throw Error('must not fetch')}})).status,'invalid-scheduled-native-receipt');
});
test('denials, wrong coordinates and missing native frames never request another frame or predict',async()=>{
 let urls=[];const db=database();
 const denied=await capturePublicRadar(db,now,async u=>{urls.push(u);return new Response('',{status:429})});
 assert.equal(denied.state,'native-raster-unavailable');assert.equal(urls.length,1);assert.equal(denied.nativeCheck.completeFrames,0);assert.deepEqual(denied.windows,[]);
 urls=[];const bad=await readNativeRadarFrame(at,now,async u=>{urls.push(u);return new Response('0.01\n0\n0\n-0.01\n-130\n55')});assert.equal(bad.frame,null);assert.equal(urls.length,1);
});

test('fixed archive selection uses an even UTC minute and only 8–10 minute latency',()=>{
 assert.equal(publicRadarArchiveTime(now),now-8*60000);
 assert.equal(publicRadarArchiveTime(now+119999),now-8*60000);
 assert.equal(publicRadarArchiveTime(now+120000),now-6*60000);
 const midnight=Date.parse('2027-01-01T00:05:00Z');
 assert.equal(new Date(publicRadarArchiveTime(midnight)).toISOString(),'2026-12-31T23:56:00.000Z');
 assert.equal(publicRadarArchiveTime(NaN),null);
});
test('missing target pixels abstain; cannot accidentally sum to an all-echo score',()=>{
 const m=new Uint8Array(512*512).fill(1),index=167*512+272;
 assert.equal(publicRadarObserved({mask:m}),'echo');
 m[index]=2;m[index+1]=0; // 2 + 0 equals 1 + 1, but clearly not all echo.
 assert.equal(publicRadarObserved({mask:m}),'unknown');
 m.fill(0);assert.equal(publicRadarObserved({mask:m}),'no-echo');
 m[index]=1;assert.equal(publicRadarObserved({mask:m}),'mixed');
 m[index]=255;assert.equal(publicRadarObserved({mask:m}),'unknown');
 assert.equal(publicRadarObserved({mask:[]}), 'unknown');
});
test('legacy indexed scores are not pooled with corrected outcomes',async()=>{
 const db=database();
 await db.prepare("CREATE TABLE storm_radar_skill_native (issued INTEGER NOT NULL,lead INTEGER NOT NULL,target INTEGER NOT NULL,predicted TEXT NOT NULL,actual TEXT,state TEXT NOT NULL,PRIMARY KEY(issued,lead))").bind().run();
 await db.prepare("INSERT INTO storm_radar_skill_native VALUES(?,?,?,?,?,?)").bind(now-600000,15,now+300000,'echo','echo','matched').run();
 assert.equal((await readPublicRadarSkill(db,now,'native-v1'))[0].matched,1);
 const r=await capturePublicRadar(db,now,async u=>response(u));assert.equal(r.state,'abstained');
 assert.ok((await readPublicRadarSkill(db,now,'native')).every(x=>x.matched===0));
 assert.equal((await readPublicRadarSkill(db,now,'native-v1'))[0].matched,1);
});

test('private point regional mask is exact indexed archive data, not rendered transparent tiles',async()=>{
 const {nativeRadarMaskResponse}=await import('../worker/native-radar.js');
 const u='https://signal.example/api/storm-radar-mask?at='+at+'&x=39&y=95',calls=[];
 const r=await nativeRadarMaskResponse(new Request(u),null,async u=>{calls.push(u);return response(u)},now);
 assert.equal(r.status,200);assert.deepEqual(calls,[nativeRadarArchiveTarget(at,now)+'.wld',nativeRadarArchiveTarget(at,now)+'.png']);
 assert.equal(r.headers.get('X-Ridgepop-Radar-Grid'),'39,95,768');
 assert.equal(r.headers.get('X-Ridgepop-Radar-Frame'),String(at));
 assert.equal(r.headers.get('X-Ridgepop-Radar-Unknown'),String(768**2));
 const bytes=new Uint8Array(await r.arrayBuffer());assert.equal(bytes.length,768**2);assert.ok(bytes.every(x=>x===2));
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 assert.equal(r.headers.get('X-Ridgepop-Radar-Mask-SHA256'),hash);
 for(const bad of [u+'&lat=38.1',u+'&x=40',u.replace('x=39','x=38'),u.replace('y=95','y=99'),u.replace(String(at),String(at+60000))]){
  assert.equal((await nativeRadarMaskResponse(new Request(bad),null,()=>{throw Error('must not fetch')},now)).status,400);
 }
 assert.equal((await nativeRadarMaskResponse(new Request(u,{method:'POST'}),null,()=>{throw Error('must not fetch')},now)).status,405);
 let n=0;const refused=await nativeRadarMaskResponse(new Request(u),null,async()=>{n++;return new Response(null,{status:429})},now);
 assert.equal(n,1);assert.equal(refused.status,502);assert.equal(refused.headers.get('Cache-Control'),'no-store');
});

test('native archive bounded failover preserves endpoint, exact files, and refuses every non-transient failure',async()=>{
 const calls=[];let first=true;const r=await readNativeRadarFrame(at,now,async u=>{calls.push(u);if(first){first=false;throw new DOMException('transport timeout','TimeoutError')}return response(u)});
 assert.equal(r.details.state,'complete');assert.deepEqual(calls,[nativeRadarArchiveTarget(at,now)+'.wld',nativeRadarArchiveTarget(at,now,'iem-reliability')+'.wld',nativeRadarArchiveTarget(at,now)+'.png']);
 assert.deepEqual(r.details.files.wld.attempts,[{endpoint:'iem-archive',state:'transport-error'},{endpoint:'iem-reliability',state:'read',httpStatus:200}]);assert.equal(r.details.files.wld.endpoint,'iem-reliability');assert.equal(r.details.files.png.endpoint,'iem-archive');
 for(const status of [301,401,403,404,429,500]){let n=0;const x=await readNativeRadarFrame(at,now,async()=>{n++;return new Response(null,{status})});assert.equal(n,1);assert.equal(x.frame,null);assert.equal(x.details.files.wld.httpStatus,status)}
 let n=0;const exhausted=await readNativeRadarFrame(at,now,async()=>{n++;return new Response(null,{status:502})},undefined,{remaining:0});assert.equal(n,1);assert.equal(exhausted.frame,null);
 const refusal=await readNativeRadarFrame(at,now,async u=>new URL(u).hostname==='mesonet.agron.iastate.edu'?new Response(null,{status:503}):new Response(null,{status:429}));assert.equal(refusal.frame,null);assert.equal(refusal.details.files.wld.attempts.length,2);assert.equal(refusal.details.files.wld.httpStatus,429);
 const bad=await readNativeRadarFrame(at,now,async u=>{if(u.endsWith('.wld'))return response(u);return new Response('not png',{headers:{'Content-Type':'image/png'}})});assert.equal(bad.frame,null);assert.equal(bad.details.files.png.attempts.length,1);
});
test('scheduled native archives share a strict retry budget and independent audit reads exact used endpoint',async()=>{
 const db=database(),calls=[];
 const r=await capturePublicRadar(db,now,async u=>{calls.push(u);if(new URL(u).hostname==='mesonet.agron.iastate.edu'&&u.endsWith('.wld'))return new Response(null,{status:504});return response(u)});
 assert.equal(r.nativeCheck.completeFrames,3);assert.equal(calls.length,9);assert.equal(calls.filter(u=>u.includes('iem.weather.im')).length,3);
 const check=[];const independent=await compareScheduledNativeRadar(await readPublicRadarHealth(db),{now,fetcher:async u=>{check.push(u);return response(u)}});
 assert.equal(independent.matched,3);assert.ok(check.every(u=>u.endsWith('.wld')?u.includes('iem.weather.im'):u.includes('mesonet.agron.iastate.edu')));
 const bounded=await capturePublicRadar(database(),now,async u=>new URL(u).hostname==='mesonet.agron.iastate.edu'?new Response(null,{status:502}):response(u));
 assert.equal(bounded.nativeCheck.completeFrames,1);assert.equal(bounded.nativeCheck.frames.flatMap(f=>Object.values(f.files).flatMap(x=>x.attempts)).filter(a=>a.endpoint==='iem-reliability').length,3);
});
