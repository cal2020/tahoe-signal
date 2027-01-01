// Independent reconstruction of the exact public source tiles used by the
// scheduled monitor. A browser/current tile check is not evidence that these
// historical bytes are identical, and successful retrieval later does not
// erase a previously failed attempt.
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {stormRadarTileTarget} from '../worker/storm-radar.js';
import {publicRadarDecodePNG} from '../worker/storm-radar-monitor.js';
import {nativeRadarArchiveTarget,decodeNativeRadarPNG} from '../worker/native-radar.js';
import {rawMRMSFileTarget,decodeRawMRMSPair} from '../worker/raw-mrms.js';
export async function compareScheduledRadarTiles(health,{fetcher=fetch,now=Date.now()}={}){
 const check=health?.tileCheck,scope='Independent exact image-byte reconciliation of successful scheduled source reads; not proof of forecast accuracy or absence of rain.';
 if(!check||!Array.isArray(check.frames)||!check.frames.length)return {status:'no-scheduled-tile-receipt',scope,checkedAt:new Date(now).toISOString(),health};
 const result={scope,checkedAt:new Date(now).toISOString(),health,rows:[],matched:0,total:0,unavailable:0,failedAtCapture:0};
 let denied=false;
 const latest=Math.floor(check.metadataAt/120000)*120000;
 const expected=[latest-1200000,latest-600000,latest];
 if(!Number.isFinite(check.metadataAt)||check.requestedFrames!==3||check.frames.length>3||check.frames.some((f,i)=>f?.at!==expected[i])){
  result.status='invalid-scheduled-tile-receipt';result.invalidReceipt=true;return result;
 }
 for(const f of check.frames){
  if(!Array.isArray(f.tiles)||f.tiles.length!==4||new Set(f.tiles.map(t=>t.x+'|'+t.y)).size!==4){result.invalidReceipt=true;continue}
  for(const t of f.tiles){
   if(t.state!=='read'){result.failedAtCapture++;continue}
   result.total++;
   const row={at:f.at,x:t.x,y:t.y,sourceEndpoint:t.sourceEndpoint??'iem',expected:t.sha256||null,matched:false};result.rows.push(row);
   const url=stormRadarTileTarget('https://ridgepop.com/api/storm-radar-tile?at='+f.at+'&x='+t.x+'&y='+t.y,now,row.sourceEndpoint);
   if(!url||!Number.isInteger(t.x)||![40,41].includes(t.x)||![98,99].includes(t.y)||!/^([0-9a-f]{64})$/.test(t.sha256||'')){row.state='receipt-unavailable';result.unavailable++;continue}
   if(denied){row.state='source-refused';result.unavailable++;continue}
   try{
    const r=await fetcher(url,{redirect:'manual',signal:AbortSignal.timeout(15000),headers:{Accept:'image/png'},cache:'no-store'});
    if([401,403,429].includes(r.status))denied=true;
    if(!r.ok){row.state='http-error';row.httpStatus=r.status;result.unavailable++;continue}
    if(!/^image\/png(?:;|$)/i.test(r.headers.get('content-type')||'')||Number(r.headers.get('content-length')||0)>1048576)throw Error('invalid image response');
    const b=await r.arrayBuffer();await publicRadarDecodePNG(b);row.actual=createHash('sha256').update(new Uint8Array(b)).digest('hex');
    row.matched=row.actual===row.expected;row.state=row.matched?'matched':'different-bytes';if(row.matched)result.matched++;
   }catch{row.state='source-unavailable';result.unavailable++}
  }
 }
 const all=check.requestedFrames===3&&check.frames.length===3&&check.completeFrames===3&&check.frames.every(f=>f.state==='complete')&&result.total===12&&result.matched===12&&!result.invalidReceipt;
 result.status=all?'complete-scheduled-inputs-matched':result.matched?'partial-scheduled-inputs-matched':'scheduled-inputs-unverified';
 return result;
}
// Native archive receipts verify both source files and the reconstructed
// crop. A successful later read cannot erase an initially failed capture.
export async function compareScheduledNativeRadar(health,{fetcher=fetch,now=Date.now()}={}){
 const c=health?.nativeCheck,scope='Independent exact archived raster and world-file byte reconciliation, plus reconstructed crop; not physical rainfall or forecast skill.';
 const out={scope,checkedAt:new Date(now).toISOString(),health,rows:[],matched:0,total:0,failedAtCapture:0,unavailable:0};
 const fail=state=>({...out,status:state});
 if(!c||!Array.isArray(c.frames)||!c.frames.length)return fail('no-scheduled-native-receipt');
 const reference=c.selection==='fixed-lag-archive'?c.referenceFrameAt:c.metadataAt;
 if(c.selection==='fixed-lag-archive'&&(!Number.isSafeInteger(c.requestedAt)||reference!==Math.floor((c.requestedAt-480000)/120000)*120000||c.lagMinutes!==(c.requestedAt-reference)/60000||health.checked!==c.requestedAt))return fail('invalid-scheduled-native-receipt');
 if(c.source!=='iem-indexed-mrms'||c.thresholdDbz!==11||c.zeroIsUnknown!==true||c.requestedFrames!==3||c.frames.length>3||!Number.isSafeInteger(reference)||reference%120000||c.frames.some((f,i)=>f.at!==reference-(2-i)*600000))return fail('invalid-scheduled-native-receipt');
 let denied=false;
 for(const frame of c.frames){
  if(frame.state!=='complete'){out.failedAtCapture++;continue}
  const row={at:frame.at,matched:false,files:{}};out.rows.push(row);out.total++;
  const base=nativeRadarArchiveTarget(frame.at,now);
  if(!base||!frame.files||!frame.counts||!/^[0-9a-f]{64}$/.test(frame.maskSha256||'')){row.state='invalid-receipt';continue}
  if(denied){row.state='source-refused';out.unavailable++;continue}
  let raw={};try{
   for(const ext of ['wld','png']){
    const expected=frame.files[ext],limit=ext==='wld'?128:2097152;
    if(expected?.state!=='read'||!/^[0-9a-f]{64}$/.test(expected.sha256||''))throw Error('invalid receipt');
    const endpoint=expected.endpoint??'iem-archive',target=nativeRadarArchiveTarget(frame.at,now,endpoint);if(!target)throw Error('unrecognized endpoint');
    const r=await fetcher(target+'.'+ext,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000),headers:{Accept:ext==='png'?'image/png':'text/plain, application/octet-stream, */*'}});
    const file=row.files[ext]={endpoint,httpStatus:r.status,expected:expected.sha256};
    if([401,403,429].includes(r.status))denied=true;
    if(!r.ok||Number(r.headers.get('content-length')||0)>limit||ext==='png'&&!/^image\/png(?:;|$)/i.test(r.headers.get('content-type')||''))throw Error('source unavailable');
    raw[ext]=new Uint8Array(await r.arrayBuffer());if(raw[ext].length>limit)throw Error('source size');
    file.actual=createHash('sha256').update(raw[ext]).digest('hex');file.matched=file.actual===file.expected&&raw[ext].length===expected.bytes;
   }
   const d=await decodeNativeRadarPNG(raw.png,new TextDecoder().decode(raw.wld));
   row.maskSha256=createHash('sha256').update(d.mask).digest('hex');row.counts=d.counts;
   row.matched=Object.values(row.files).every(f=>f.matched)&&row.maskSha256===frame.maskSha256&&['echo','belowThreshold','unknown'].every(k=>row.counts[k]===frame.counts[k]);
   row.state=row.matched?'matched':'different-bytes-or-crop';if(row.matched)out.matched++;
  }catch{row.state='source-unavailable';out.unavailable++}
 }
 const all=c.frames.length===3&&c.completeFrames===3&&out.total===3&&out.matched===3;
 return fail(all?'complete-scheduled-native-inputs-matched':out.matched?'partial-scheduled-native-inputs-matched':'scheduled-native-inputs-unverified');
}
export async function compareScheduledRawRadar(health,{fetcher=fetch,now=Date.now()}={}){
 const c=health?.rawCheck,scope='Exact NOAA raw source bytes and RQI-conditioned crop reconciliation; not physical rainfall or forecast skill.';
 const out={scope,checkedAt:new Date(now).toISOString(),health,rows:[],matched:0,total:0,failedAtCapture:0,unavailable:0};
 const fail=status=>({...out,status});
 if(!c||!Array.isArray(c.frames)||!c.frames.length)return fail('no-scheduled-raw-receipt');
 const reference=c.referenceFrameAt;
 if(c.source!=='noaa-raw-mrms-rqi'||c.selection!=='fixed-lag-raw-slot'||c.thresholdDbz!==11||c.rqiMinimum!==.5||c.requestedFrames!==3||c.frames.length>3||!Number.isSafeInteger(c.requestedAt)||reference!==Math.floor((c.requestedAt-480000)/120000)*120000||c.lagMinutes!==(c.requestedAt-reference)/60000||health.checked!==c.requestedAt||c.frames.some((f,i)=>f.at!==reference-(2-i)*600000))return fail('invalid-scheduled-raw-receipt');
 let denied=false;
 for(const f of c.frames){
  if(f.state!=='complete'){out.failedAtCapture++;continue}
  const row={at:f.at,observedAt:f.observedAt,qualityAt:f.qualityAt,files:{},matched:false};out.rows.push(row);out.total++;
  if(denied){row.state='source-refused';out.unavailable++;continue}
  try{
   if(f.qualityAt!==f.at||!f.counts||!f.diagnostic||!f.files||!/^[0-9a-f]{64}$/.test(f.maskSha256||''))throw Error('invalid frame receipt');
   const raw={};for(const kind of ['ral','rqi']){
    const detail=f.files[kind],at=kind==='ral'?f.observedAt:f.qualityAt,url=rawMRMSFileTarget(kind,at,f.at,now);
    if(!url||detail?.state!=='read'||detail.at!==at||!/^[0-9a-f]{64}$/.test(detail.sha256||''))throw Error('invalid file receipt');
    const r=await fetcher(url,{redirect:'manual',signal:AbortSignal.timeout(15000),cache:'no-store',headers:{Accept:'application/gzip, application/octet-stream, */*'}});
    const file=row.files[kind]={at,url,httpStatus:r.status,expected:detail.sha256};
    if([401,403,429].includes(r.status))denied=true;
    if(!r.ok||Number(r.headers.get('content-length')||0)>2097152){try{await r.body?.cancel()}catch{}throw Error('source unavailable')}
    raw[kind]=new Uint8Array(await r.arrayBuffer());if(raw[kind].length>2097152)throw Error('oversized source');
    file.actual=createHash('sha256').update(raw[kind]).digest('hex');file.matched=file.actual===file.expected&&raw[kind].length===detail.bytes;
   }
   const d=await decodeRawMRMSPair(raw.ral,raw.rqi,f.observedAt,f.qualityAt);
   row.maskSha256=d.maskSha256;row.counts=d.counts;row.diagnostic=d.diagnostic;
   row.matched=Object.values(row.files).every(z=>z.matched)&&d.maskSha256===f.maskSha256&&Object.keys(d.counts).every(k=>d.counts[k]===f.counts[k])&&Object.keys(d.diagnostic).every(k=>d.diagnostic[k]===f.diagnostic[k]);
   row.state=row.matched?'matched':'different-bytes-or-crop';if(row.matched)out.matched++;
  }catch{row.state='source-unavailable';out.unavailable++}
 }
 return fail(c.frames.length===3&&c.completeFrames===3&&out.total===3&&out.matched===3?'complete-scheduled-raw-inputs-matched':out.matched?'partial-scheduled-raw-inputs-matched':'scheduled-raw-inputs-unverified');
}
export async function checkLiveScheduledRadar({origin='https://ridgepop.com',fetcher=fetch,now=Date.now()}={}){
 const read=async path=>{const r=await fetcher(origin+path,{cache:'no-store',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('HTTP '+r.status);return r.json()};
 const [version,accuracy]=await Promise.all([read('/api/version'),read('/api/storm-accuracy')]);
 return {build:version.build,...await (accuracy.radarHealth?.rawCheck?compareScheduledRawRadar:accuracy.radarHealth?.nativeCheck||(!accuracy.radarHealth?.tileCheck&&Array.isArray(accuracy.radar))?compareScheduledNativeRadar:compareScheduledRadarTiles)(accuracy.radarHealth,{fetcher,now})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const r=await checkLiveScheduledRadar();console.log(JSON.stringify(r,null,2));
 if(!['complete-scheduled-inputs-matched','complete-scheduled-native-inputs-matched','complete-scheduled-raw-inputs-matched'].includes(r.status))process.exitCode=1;
}
