// Independent reconstruction of the exact public source tiles used by the
// scheduled monitor. A browser/current tile check is not evidence that these
// historical bytes are identical, and successful retrieval later does not
// erase a previously failed attempt.
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {stormRadarTileTarget} from '../worker/storm-radar.js';
import {publicRadarDecodePNG} from '../worker/storm-radar-monitor.js';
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
export async function checkLiveScheduledRadar({origin='https://ridgepop.com',fetcher=fetch,now=Date.now()}={}){
 const read=async path=>{const r=await fetcher(origin+path,{cache:'no-store',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('HTTP '+r.status);return r.json()};
 const [version,accuracy]=await Promise.all([read('/api/version'),read('/api/storm-accuracy')]);
 return {build:version.build,...await compareScheduledRadarTiles(accuracy.radarHealth,{fetcher,now})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const r=await checkLiveScheduledRadar();console.log(JSON.stringify(r,null,2));
 if(r.status!=='complete-scheduled-inputs-matched')process.exitCode=1;
}
