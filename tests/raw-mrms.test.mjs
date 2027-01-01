import test from 'node:test';import assert from 'node:assert/strict';import {deflateSync,gzipSync} from 'node:zlib';
import {nativeRadarCRC} from '../worker/native-radar.js';
import {selectRawMRMSFrame,rawMRMSFileTarget,unpackRawMRMS,decodeRawMRMSPair,classifyRawMRMS,readRawMRMSFrame,rawMRMSMaskResponse} from '../worker/raw-mrms.js';
const slot=Date.parse('2027-01-01T05:00:00Z'),now=slot+600000,at=slot+35000;
const file='MRMS_ReflectivityAtLowestAltitude_00.50_20270101-050035.grib2.gz',listing='<a href="'+file+'">'+file+'</a>';
const hex=x=>Buffer.from(x,'hex');
function chunk(t,d){const h=Buffer.alloc(8);h.writeUInt32BE(d.length);h.write(t,4);const c=Buffer.alloc(4);c.writeUInt32BE(nativeRadarCRC(Buffer.concat([h.subarray(4),d])));return Buffer.concat([h,d,c])}
function fixture(kind,value,overrides={}){
 const reflect=kind==='ral',bits=reflect?16:8,step=bits/8,stride=7000*step+1,h=Buffer.alloc(13);h.writeUInt32BE(7000);h.writeUInt32BE(3500,4);h[8]=bits;
 const row=Buffer.alloc(stride);for(let x=1;x<stride;x+=step){if(reflect)row.writeUInt16BE(value,x);else row[x]=value}
 const pixels=Buffer.alloc(stride*3500);for(let y=0;y<3500;y++)row.copy(pixels,y*stride);
 const png=Buffer.concat([hex('89504e470d0a1a0a'),chunk('IHDR',h),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
 const s1=hex('000000150100a10000ff010307eb01010500'+(reflect?'23':'00')+'0207');
 const s3=hex('0000004803000175d720000000000201006128ee01006152b0010060ff2700001b5800000dac00000001000f4240034728380db59908300131408911e18f76000027100000271000');
 const s4=hex(reflect?'000000220400000000033908006100000000000000006600000001f4ff0100000000':'00000022040000000008000800610000000000000000660000000000ff0100000000');
 const s5=hex(reflect?'00000015050175d7200029c61c1800000000011000':'00000015050175d7200029c1f00000000000010800');
 const s6=hex('0000000606ff'),s7=Buffer.alloc(5);s7.writeUInt32BE(png.length+5);s7[4]=7;
 const sections=[s1,s3,s4,s5,s6,Buffer.concat([s7,png])];if(overrides.change)overrides.change(sections);
 const body=Buffer.concat([...sections,Buffer.from('7777')]),head=Buffer.alloc(16);head.write('GRIB');head[6]=209;head[7]=2;head.writeBigUInt64BE(BigInt(body.length+16),8);return gzipSync(Buffer.concat([head,body]));
}
const noReturn=fixture('ral',9000),quality=fixture('rqi',36);
test('NOAA source has one exact even-minute slot with separately retained actual scan seconds',()=>{
 assert.equal(selectRawMRMSFrame(listing,slot,now),at);
 assert.equal(selectRawMRMSFrame(listing+listing,slot,now),at);
 assert.equal(selectRawMRMSFrame(listing+listing.replaceAll('050035','050037'),slot,now),null);
 assert.equal(selectRawMRMSFrame(listing,slot+120000,now),null);
 assert.equal(selectRawMRMSFrame(listing,slot,slot-1),null);
 assert.match(rawMRMSFileTarget('ral',at,slot,now),/ReflectivityAtLowestAltitude_00.50_20270101-050035.grib2.gz$/);
 assert.equal(rawMRMSFileTarget('rqi',at,slot,now),null);
 assert.equal(rawMRMSFileTarget('ral',at+120000,slot,now),null);
});
test('no-return, no-coverage and quality are never interchangeable',()=>{
 assert.deepEqual([[9000,35],[0,40],[9000,34],[9000,0],[10099,35],[10100,35],[10100,41],[9001,40],[11000,40]].map(x=>classifyRawMRMS(...x)),[0,2,2,2,0,1,2,2,2]);
});
test('raw GRIB2 verifies exact time and source grid and decodes both inputs',async()=>{
 const r=await decodeRawMRMSPair(noReturn,quality,at,slot,{x:40,y:97,size:768});
 assert.deepEqual(r.counts,{belowThreshold:768**2,echo:0,unknown:0});assert.equal(r.diagnostic.noReturnQualified,768**2);
 await assert.rejects(unpackRawMRMS(noReturn,'ral',at+1000),/time/);
 await assert.rejects(unpackRawMRMS(noReturn,'rqi',at),/geometry/);
 const changed=fixture('ral',9000,{change:s=>s[1][48]^=1});
 await assert.rejects(unpackRawMRMS(changed,'ral',at),/geometry/);
});
test('exact raw frame rejects ambiguous inventory, refusal and truncated data without alternate hidden attempts',async()=>{
 const calls=[],fetcher=async u=>{calls.push(u);return u.endsWith('/')?new Response(listing):u.includes('ReflectivityAtLowestAltitude')?new Response(noReturn):new Response(quality)};
 const raw=await readRawMRMSFrame(slot,now,fetcher,{x:40,y:97,size:768});assert.equal(raw.details.state,'complete');assert.equal(raw.details.observedAt,at);assert.equal(raw.details.qualityAt,slot);assert.equal(calls.length,3);
 const u='https://signal.example/api/storm-raw-radar-mask?at='+slot+'&x=40&y=97';
 const response=await rawMRMSMaskResponse(new Request(u),null,fetcher,now);
 assert.equal(response.status,200);assert.equal(response.headers.get('X-Ridgepop-Radar-Observed'),String(at));assert.equal(response.headers.get('X-Ridgepop-Radar-Quality-At'),String(slot));assert.equal(response.headers.get('X-Ridgepop-Radar-Endpoint'),'noaa-raw-mrms-rqi');assert.equal(response.headers.get('X-Ridgepop-Radar-No-Return-Qualified'),String(768**2));
 assert.equal((await response.arrayBuffer()).byteLength,768**2);
 for(const bad of [u+'&lat=38',u+'&at='+slot,u.replace('x=40','x=0')])assert.equal((await rawMRMSMaskResponse(new Request(bad),null,()=>{throw Error('should not fetch')},now)).status,400);
 let n=0;const denied=await rawMRMSMaskResponse(new Request(u),null,async()=>{n++;return new Response(null,{status:429})},now);assert.equal(n,1);assert.equal(denied.status,502);assert.equal(denied.headers.get('X-Ridgepop-Radar-Directory-Status'),'429');
 n=0;const missing=await readRawMRMSFrame(slot,now,async()=>{n++;return new Response(listing.replaceAll('050035','050235'))});assert.equal(n,1);assert.equal(missing.details.state,'ambiguous-or-missing-slot');
});

test('scheduled raw capture persists separate source history and refuses to reinterpret it as IEM history',async()=>{
 const {gunzipSync}=await import('node:zlib');const {capturePublicRadarRaw,readPublicRadarHealth,readPublicRadarSkill}=await import('../worker/storm-radar-monitor.js');const {compareScheduledRawRadar}=await import('../scripts/live-scheduled-radar-agreement.mjs');const {database}=await import('./database.mjs');
 const latest=Math.floor((now-480000)/120000)*120000,slots=[latest-1200000,latest-600000,latest],files=new Map();
 const changeTime=(source,t)=>{const b=gunzipSync(source),d=new Date(t);b.writeUInt16BE(d.getUTCFullYear(),16+12);b[16+14]=d.getUTCMonth()+1;b[16+15]=d.getUTCDate();b[16+16]=d.getUTCHours();b[16+17]=d.getUTCMinutes();b[16+18]=d.getUTCSeconds();return gzipSync(b)};
 let list='';
 for(const t of slots){const observed=t+35000,u=rawMRMSFileTarget('ral',observed,t,now),q=rawMRMSFileTarget('rqi',t,t,now);list+='<a href="'+u.split('/').pop()+'">scan</a>';files.set(u,changeTime(noReturn,observed));files.set(q,changeTime(quality,t))}
 const calls=[];const fetcher=async u=>{calls.push(u);return u.endsWith('/')?new Response(list):files.has(u)?new Response(files.get(u)):new Response(null,{status:404})};
 const db=database(),r=await capturePublicRadarRaw(db,now,fetcher);assert.equal(calls.length,7);assert.equal(r.state,'abstained');assert.equal(r.rawCheck.completeFrames,3);assert.equal(r.rawCheck.source,'noaa-raw-mrms-rqi');
 const h=await readPublicRadarHealth(db);assert.equal(h.rawCheck.completeFrames,3);assert.equal(h.nativeCheck,undefined);
 assert.equal((await readPublicRadarSkill(db,now,'raw')).length,5);assert.equal((await readPublicRadarSkill(db,now,'native')).length,0);
 const checked=await compareScheduledRawRadar(h,{now,fetcher});
 assert.equal(checked.status,'complete-scheduled-raw-inputs-matched');assert.equal(checked.matched,3);
 const bad={...h,rawCheck:{...h.rawCheck,referenceFrameAt:latest-120000}};
 assert.equal((await compareScheduledRawRadar(bad,{now,fetcher:()=>{throw Error('do not fetch')}})).status,'invalid-scheduled-raw-receipt');
});
test('scheduled raw refusal never falls back, but temporary failure uses independent indexed history and preserves the raw failure',async()=>{
 const {capturePublicRadarRaw,readPublicRadarHealth,readPublicRadarSkill}=await import('../worker/storm-radar-monitor.js');const {database}=await import('./database.mjs');
 let n=0;const denied=database();const d=await capturePublicRadarRaw(denied,now,async()=>{n++;return new Response(null,{status:429})});assert.equal(n,1);assert.equal(d.state,'raw-radar-directory-unavailable');
 const h=Buffer.alloc(13);h.writeUInt32BE(7000);h.writeUInt32BE(3500,4);h[8]=8;h[9]=3;
 const palette=Buffer.alloc(768);palette.set([164,164,255],86*3);palette.set([128,128,128],255*3);
 const png=Buffer.concat([hex('89504e470d0a1a0a'),chunk('IHDR',h),chunk('PLTE',palette),chunk('IDAT',deflateSync(Buffer.alloc(7001*3500))),chunk('IEND',Buffer.alloc(0))]);
 const db=database(),calls=[];const f=await capturePublicRadarRaw(db,now,async u=>{calls.push(u);if(u.includes('mrms.ncep.noaa.gov'))return new Response(null,{status:502});return u.endsWith('.wld')?new Response('0.01\n0\n0\n-0.01\n-129.995\n54.995'):new Response(png,{headers:{'Content-Type':'image/png'}})});
 assert.equal(calls.length,7);assert.equal(f.nativeCheck.completeFrames,3);assert.equal(f.rawFallbackCheck.directoryStatus,502);assert.equal(f.state,'abstained');
 const health=await readPublicRadarHealth(db);assert.equal(health.rawFallbackCheck.directoryStatus,502);
 assert.equal((await readPublicRadarSkill(db,now,'raw')).length,0);assert.equal((await readPublicRadarSkill(db,now,'native')).length,5);
});
