import {stormRadarTileTarget,transientRadarStatus} from './storm-radar.js';
import {readNativeRadarFrame} from './native-radar.js';
import {rawMRMSDirectory,readRawMRMSFrame} from './raw-mrms.js';
// Fixed public Vallejo point (not a subscriber address) and bounded 2×2
// mosaic. Public verification runs independently of device subscriptions.
const publicRadarMinute=60000,publicRadarPoint={x:271.865,y:167.047},publicRadarSize=512;
const publicRadarSchema="CREATE TABLE IF NOT EXISTS storm_radar_skill (issued INTEGER NOT NULL,lead INTEGER NOT NULL,target INTEGER NOT NULL,predicted TEXT NOT NULL,actual TEXT,state TEXT NOT NULL DEFAULT 'pending',PRIMARY KEY(issued,lead))";
export function publicRadarMotion(older,newer,w,h,maxShift=32){
 if(older?.length!==w*h||newer?.length!==w*h||w<=2*maxShift||h<=2*maxShift)return null;
 const score=(dx,dy,stride)=>{
  let both=0,union=0,aCount=0,bCount=0,known=0,sampled=0;
  for(let y=maxShift;y<h-maxShift;y+=stride)for(let x=maxShift;x<w-maxShift;x+=stride){
   const a=older[(y-dy)*w+x-dx],b=newer[y*w+x];sampled++;if(a>1||b>1)continue;known++;aCount+=a;bCount+=b;both+=a&&b?1:0;union+=a||b?1:0;
  }
  return known>=sampled*.70&&aCount>=15&&bCount>=15&&union?both/union:-1;
 };
 let best={score:-1,dx:0,dy:0};
 for(let dy=-maxShift;dy<=maxShift;dy+=4)for(let dx=-maxShift;dx<=maxShift;dx+=4){
  const s=score(dx,dy,8);if(s>best.score)best={score:s,dx,dy};
 }
 if(best.score<0)return null;
 let refined={score:-1,dx:0,dy:0};
 for(let dy=best.dy-3;dy<=best.dy+3;dy++)for(let dx=best.dx-3;dx<=best.dx+3;dx++){
  if(Math.abs(dx)>maxShift||Math.abs(dy)>maxShift)continue;
  const s=score(dx,dy,4);if(s>refined.score)refined={score:s,dx,dy};
 }
 if(refined.score<.46||Math.abs(refined.dx)>=maxShift||Math.abs(refined.dy)>=maxShift)return null;
 return refined;
}
export function publicRadarProject(frames,w,h,target,now=Date.now()){
 if(!Array.isArray(frames)||frames.length!==3||frames.some(f=>f.mask?.length!==w*h||!Number.isFinite(f.at)))return null;
 const [a,b,c]=frames,step=b.at-a.at;
 if(step!==10*publicRadarMinute||c.at-b.at!==step||now-c.at>12*publicRadarMinute||c.at>now+publicRadarMinute)return null;
 const u=publicRadarMotion(a.mask,b.mask,w,h),v=publicRadarMotion(b.mask,c.mask,w,h);
 if(!u||!v)return null;
 const actual=frames.map(f=>f.observedAt??f.at),d1=actual[1]-actual[0],d2=actual[2]-actual[1];
 if(actual.some((t,i)=>!Number.isFinite(t)||t<frames[i].at||t>=frames[i].at+120000)||Math.abs(d1-step)>=120000||Math.abs(d2-step)>=120000||actual[2]>now+publicRadarMinute)return null;
 u.dx*=step/d1;u.dy*=step/d1;v.dx*=step/d2;v.dy*=step/d2;
 if(Math.hypot(u.dx-v.dx,u.dy-v.dy)>6)return null;
 const dx=(u.dx+v.dx)/2,dy=(u.dy+v.dy)/2;
 const disagreement=Math.hypot(u.dx-v.dx,u.dy-v.dy);
 const buckets=[];
 for(let mins=0;mins<=120;mins+=5){
  const at=Math.ceil(now/(5*publicRadarMinute))*5*publicRadarMinute+mins*publicRadarMinute,t=(at-actual[2])/step;
  if(t<0||t>12)continue;
  const x=Math.round(target.x-dx*t),y=Math.round(target.y-dy*t),radius=Math.ceil(3+Math.max(1,disagreement)*t);
  if(x-radius<0||x+radius>=w||y-radius<0||y+radius>=h){buckets.push({at,state:'unknown'});continue}
  let echo=0,total=0,unknown=0;
  for(let j=-radius;j<=radius;j++)for(let i=-radius;i<=radius;i++)if(i*i+j*j<=radius*radius){const cell=c.mask[(y+j)*w+x+i];if(cell>1)unknown++;else echo+=cell;total++}
  buckets.push({at,state:unknown?'unknown':echo===0?'no-echo':echo===total?'echo':'mixed'});
 }
 const windows=[];let start=null,end=null;
 for(const row of [...buckets,{state:'unknown'}]){
  if(row.state==='no-echo'){if(start===null)start=row.at;end=row.at;continue}
  if(start!==null&&end-start>=15*publicRadarMinute)windows.push({start,end,minutes:(end-start)/publicRadarMinute});
  start=end=null;
 }
 return {at:c.at,observedAt:actual[2],buckets,windows,motion:{dx,dy,agreement:Math.min(u.score,v.score)}};
}
// Accept only bounded 256×256 noninterlaced 8-bit RGBA radar PNGs. Unknown
// formats or truncated/decompression failures are not treated as no echo.
export async function publicRadarDecodePNG(buffer){
 const b=new Uint8Array(buffer),view=new DataView(b.buffer,b.byteOffset,b.byteLength);
 if(b.length<33||b.length>1024*1024||[137,80,78,71,13,10,26,10].some((v,i)=>b[i]!==v)||view.getUint32(8)!==13||String.fromCharCode(...b.slice(12,16))!=='IHDR'||view.getUint32(16)!==256||view.getUint32(20)!==256||b[24]!==8||b[25]!==6||b[26]||b[27]||b[28])throw Error('Unsupported radar PNG');
 const chunks=[];let bytes=0,end=false;
 for(let i=8;i+12<=b.length;){const n=view.getUint32(i),type=String.fromCharCode(...b.slice(i+4,i+8));if(n>b.length-i-12)throw Error('Malformed PNG');if(type==='IDAT'){chunks.push(b.slice(i+8,i+8+n));bytes+=n}if(type==='IEND'){end=true;break}i+=n+12}
 if(!bytes||!end)throw Error('Incomplete radar PNG');
 const compressed=new Uint8Array(bytes);let offset=0;for(const c of chunks){compressed.set(c,offset);offset+=c.length}
 const stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate')),reader=stream.getReader(),stride=1024,expected=(stride+1)*256,raw=new Uint8Array(expected);offset=0;
 while(true){const {done,value}=await reader.read();if(done)break;if(offset+value.length>expected){await reader.cancel();throw Error('Oversized radar PNG')}raw.set(value,offset);offset+=value.length}
 if(offset!==expected)throw Error('Incomplete raster');
 const pixels=new Uint8Array(stride*256),mask=new Uint8Array(256*256);
 const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c};
 for(let y=0;y<256;y++){const filter=raw[y*(stride+1)];if(filter>4)throw Error('Invalid PNG filter');for(let x=0;x<stride;x++){
  const i=y*stride+x,a=x>=4?pixels[i-4]:0,b=y?pixels[i-stride]:0,c=y&&x>=4?pixels[i-stride-4]:0;
  pixels[i]=(raw[y*(stride+1)+1+x]+(filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):filter===4?paeth(a,b,c):0))&255;
  if(x%4===3)mask[(y*stride+x)>>2]=pixels[i]>=128?1:0;
 }}
 return {mask,transparent:pixels.some((v,i)=>i%4===3&&v===0)};
}
// Retry each eligible tile at most once, with three retries per capture. Never
// change the frame time/coordinates, retry an access denial, or construct a partial mosaic.
async function publicRadarFrame(at,now,fetcher,budget){
 const mask=new Uint8Array(publicRadarSize**2);
 const tile=async i=>{
  const x=i%2,y=Math.floor(i/2),column=40+x,row=98+y;
  const tileURL='https://ridgepop.com/api/storm-radar-tile?at='+at+'&x='+column+'&y='+row;
  const details={x:column,y:row,attempts:0,sourceEndpoint:'iem'};
  const read=async()=>{
   details.attempts++;details.sourceEndpoint=details.attempts===1?'iem':'iem-reliability';
   const target=stormRadarTileTarget(tileURL,now,details.sourceEndpoint);
   if(!target)return {state:'invalid-tile-time'};
   let r;
   try{r=await fetcher(target,{redirect:'manual',signal:AbortSignal.timeout(details.attempts===1?12000:4500),headers:{Accept:'image/png'}})}
   catch(e){return {state:e?.name==='TimeoutError'?'timeout':e?.name==='AbortError'?'aborted':'transport-error'}}
   if(!r.ok){try{await r.body?.cancel()}catch{}return {state:'http-error',httpStatus:r.status}}
   if(!/^image\/png(?:;|$)/i.test(r.headers.get('content-type')||''))return {state:'invalid-content-type'};
   if(Number(r.headers.get('content-length')||0)>1048576)return {state:'oversized-tile'};
   try{
    const bytes=await r.arrayBuffer(),decoded=await publicRadarDecodePNG(bytes);
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    return {state:'read',...decoded,sha256};
   }
   catch{return {state:'invalid-png'}}
  };
  return {x,y,details,read,result:await read()};
 };
 // Settle all first attempts before deciding whether retry is permissible.
 // A 401/403/429 anywhere in the frame suppresses any further source requests.
 const tiles=await Promise.all([0,1,2,3].map(tile));
 const denied=tiles.some(t=>t.result.state==='http-error'&&[401,403,429].includes(t.result.httpStatus));
 if(!denied&&budget.remaining>0){
  const failed=tiles.filter(t=>t.result.state==='http-error'&&transientRadarStatus(t.result.httpStatus));
  for(const t of failed.slice(0,budget.remaining)){
   budget.remaining--;
   t.details.initialHttpStatus=t.result.httpStatus;t.result=await t.read();
   if(t.result.state==='http-error'&&[401,403,429].includes(t.result.httpStatus))break;
  }
 }
 const details={at,state:'complete',tiles:tiles.map(t=>({...t.details,state:t.result.state,...(t.result.httpStatus?{httpStatus:t.result.httpStatus}:{}),...(t.result.sha256?{sha256:t.result.sha256}:{}),...(t.details.attempts===2?{recovered:t.result.state==='read'}:{})}))};
 if(tiles.some(t=>t.result.state!=='read')){details.state='incomplete';return {details,frame:null}}
 if(!tiles.some(t=>t.result.transparent)){details.state='transparency-unverified';return {details,frame:null}}
 for(const t of tiles)for(let j=0;j<256;j++)mask.set(t.result.mask.subarray(j*256,j*256+256),(t.y*256+j)*publicRadarSize+t.x*256);
 return {details,frame:{at,mask}};
}
export function publicRadarObserved(frame){
 const x=Math.round(publicRadarPoint.x),y=Math.round(publicRadarPoint.y);let n=0,echo=0;
 if(frame?.mask?.length!==publicRadarSize**2)return 'unknown';
 for(let j=-3;j<=3;j++)for(let i=-3;i<=3;i++)if(i*i+j*j<=9){const cell=frame.mask[(y+j)*publicRadarSize+x+i];if(cell!==0&&cell!==1)return 'unknown';n++;echo+=cell}
 return echo===0?'no-echo':echo===n?'echo':'mixed';
}
async function publicRadarTrack(db,frames,receipt,now,source='tiles'){
 if(!db)return;const table=source==='raw'?'storm_radar_skill_raw_v1':source==='native'?'storm_radar_skill_native_v2':source==='native-v1'?'storm_radar_skill_native':'storm_radar_skill';await db.prepare(publicRadarSchema.replace('storm_radar_skill',table)).bind().run();
 const frameAt=f=>source==='raw'?(f.observedAt??f.at):f.at,latest=frameAt(frames.at(-1));
 const pending=(await db.prepare("SELECT * FROM "+table+" WHERE state='pending' AND target<=? LIMIT 150").bind(latest+3*publicRadarMinute).all()).results||[];
 const updates=[];
 for(const p of pending){
  const f=frames.filter(f=>frameAt(f)>p.issued&&Math.abs(frameAt(f)-p.target)<=3*publicRadarMinute).sort((a,b)=>Math.abs(frameAt(a)-p.target)-Math.abs(frameAt(b)-p.target))[0];
  if(f){const actual=publicRadarObserved(f);updates.push(db.prepare("UPDATE "+table+" SET actual=?,state=? WHERE issued=? AND lead=? AND state='pending'").bind(actual,['echo','no-echo'].includes(actual)&&['echo','no-echo'].includes(p.predicted)?'matched':'abstained',p.issued,p.lead))}
  else if(latest>p.target+3*publicRadarMinute)updates.push(db.prepare("UPDATE "+table+" SET state='missing' WHERE issued=? AND lead=? AND state='pending'").bind(p.issued,p.lead));
 }
 for(const lead of [15,30,60,90,120]){
  const target=latest+lead*publicRadarMinute;
  if(target<=now)continue;
  const b=receipt?.buckets.filter(x=>Math.abs(x.at-target)<=3*publicRadarMinute&&x.at>now).sort((a,b)=>Math.abs(a.at-target)-Math.abs(b.at-target))[0];
  updates.push(db.prepare("INSERT OR IGNORE INTO "+table+"(issued,lead,target,predicted,state) VALUES(?,?,?,?,?)").bind(latest,lead,b?.at??target,b?.state??'unknown',b&&['echo','no-echo'].includes(b.state)?'pending':'abstained'));
 }
 updates.push(db.prepare("DELETE FROM "+table+" WHERE issued<?").bind(latest-30*86400000));
 // Bound batches to comfortably fit the D1 prepared statement limit.
 for(let i=0;i<updates.length;i+=50)await db.batch(updates.slice(i,i+50));
}
const radarHealthSchema="CREATE TABLE IF NOT EXISTS storm_radar_health(id TEXT PRIMARY KEY, checked INTEGER NOT NULL, state TEXT NOT NULL, frame INTEGER)";
const radarHealthDetailSchema="CREATE TABLE IF NOT EXISTS storm_radar_health_detail(id TEXT PRIMARY KEY, checked INTEGER NOT NULL, payload TEXT NOT NULL)";
async function radarHealth(db,checked,result){
 try{if(db){
  await db.prepare(radarHealthSchema).bind().run();
  await db.prepare(radarHealthDetailSchema).bind().run();
  await db.batch([
   db.prepare("INSERT INTO storm_radar_health(id,checked,state,frame) VALUES('vallejo',?,?,?) ON CONFLICT(id) DO UPDATE SET checked=excluded.checked,state=excluded.state,frame=excluded.frame WHERE excluded.checked>=storm_radar_health.checked").bind(checked,result.state,result.at??null),
   db.prepare("INSERT INTO storm_radar_health_detail(id,checked,payload) VALUES('vallejo',?,?) ON CONFLICT(id) DO UPDATE SET checked=excluded.checked,payload=excluded.payload WHERE excluded.checked>=storm_radar_health_detail.checked").bind(checked,JSON.stringify(result.rawCheck?{rawCheck:result.rawCheck}:result.nativeCheck?{nativeCheck:result.nativeCheck,...(result.rawFallbackCheck?{rawFallbackCheck:result.rawFallbackCheck}:{})}:result.tileCheck??null))
  ]);
 }}catch{}
 return result;
}
export async function readPublicRadarHealth(db){
 if(!db)return {state:'storage-unavailable'};
 try{
  const health=await db.prepare("SELECT checked,state,frame FROM storm_radar_health WHERE id='vallejo'").bind().first();
  if(!health)return {state:'not-yet-checked'};
  try{
   const detail=await db.prepare("SELECT checked,payload FROM storm_radar_health_detail WHERE id='vallejo'").bind().first();
   if(detail?.checked===health.checked){const tileCheck=JSON.parse(detail.payload);if(tileCheck)return tileCheck.rawCheck?{...health,rawCheck:tileCheck.rawCheck}:tileCheck.nativeCheck?{...health,nativeCheck:tileCheck.nativeCheck,...(tileCheck.rawFallbackCheck?{rawFallbackCheck:tileCheck.rawFallbackCheck}:{})}:{...health,tileCheck}}
  }catch{}
  return health;
 }catch(e){return {state:/no such table/i.test(String(e))?'not-yet-checked':'storage-unavailable'}}
}
// Retained for archival tile-based controlled replays only.
export async function capturePublicRadarTiles(db,read,now=Date.now(),fetcher=fetch){
 let latest;
 try{const metadata=await read('https://mesonet.agron.iastate.edu/data/gis/images/4326/mrms/lcref.json');latest=Date.parse(metadata?.meta?.end_valid)}catch{return radarHealth(db,now,{state:'metadata-unavailable',windows:[]})}
 if(!Number.isFinite(latest)||latest>now+publicRadarMinute||now-latest>12*publicRadarMinute)return radarHealth(db,now,{state:'metadata-stale',windows:[]});
 const at=Math.floor(latest/(2*publicRadarMinute))*2*publicRadarMinute;
 // The Worker permits six simultaneous requests awaiting headers. Read one
 // four-tile frame at a time and allow three exact-frame alternate retries.
 const frames=[],checks=[],budget={remaining:3},tileCheck={metadataAt:latest,requestedFrames:3,frames:checks,completeFrames:0,retryBudget:3};
 for(const t of [at-20*publicRadarMinute,at-10*publicRadarMinute,at]){
  const result=await publicRadarFrame(t,now,fetcher,budget);checks.push(result.details);
  if(!result.frame)return radarHealth(db,now,{state:'tiles-unavailable',windows:[],tileCheck});
  frames.push(result.frame);tileCheck.completeFrames++;
 }
 const receipt=publicRadarProject(frames,publicRadarSize,publicRadarSize,publicRadarPoint,now);
 let skill='recorded';try{await publicRadarTrack(db,frames,receipt,now)}catch{skill='storage-unavailable'}
 return radarHealth(db,now,receipt?{state:skill==='recorded'?'reported':skill,at:receipt.at,windows:receipt.windows,motion:receipt.motion,tileCheck}:{state:skill==='recorded'?'abstained':skill,at,windows:[],tileCheck});
}
// Fixed-lag selection uses the documented archive filename's valid UTC
// time, not a claim about the publisher's latest frame. No metadata call is
// required for this job. A missing exact file fails closed without guessing
// another time or retrying a refused request; bounded transient recovery uses the same file.
export function publicRadarArchiveTime(now){
 return Number.isSafeInteger(now)&&now>=30*publicRadarMinute?Math.floor((now-8*publicRadarMinute)/(2*publicRadarMinute))*2*publicRadarMinute:null;
}
export async function capturePublicRadar(db,now=Date.now(),fetcher=fetch,rawFallbackCheck=null){
 const latest=publicRadarArchiveTime(now);
 if(latest===null)return radarHealth(db,Date.now(),{state:'invalid-schedule-time',windows:[]});
 const nativeCheck={source:'iem-indexed-mrms',selection:'fixed-lag-archive',referenceFrameAt:latest,requestedAt:now,lagMinutes:(now-latest)/publicRadarMinute,requestedFrames:3,completeFrames:0,thresholdDbz:11,zeroIsUnknown:true,frames:[]},frames=[];
 const recovery={remaining:3};
 for(const at of [latest-20*publicRadarMinute,latest-10*publicRadarMinute,latest]){
  const result=await readNativeRadarFrame(at,now,fetcher,undefined,recovery);nativeCheck.frames.push(result.details);
  if(!result.frame)return radarHealth(db,now,{state:'native-raster-unavailable',windows:[],nativeCheck,rawFallbackCheck});
  frames.push(result.frame);nativeCheck.completeFrames++;
 }
 const receipt=publicRadarProject(frames,publicRadarSize,publicRadarSize,publicRadarPoint,now);
 let skill='recorded';try{await publicRadarTrack(db,frames,receipt,now,'native')}catch{skill='storage-unavailable'}
 return radarHealth(db,now,receipt?{state:skill==='recorded'?'reported':skill,at:receipt.at,windows:receipt.windows,motion:receipt.motion,nativeCheck,rawFallbackCheck}:{state:skill==='recorded'?'abstained':skill,at:latest,windows:[],nativeCheck,rawFallbackCheck});
}
// The new NOAA source retains meaningful no-return and quality distinctions.
// Store its outcome history separately: never pool with IEM indexed or tile skill.
export async function capturePublicRadarRaw(db,now=Date.now(),fetcher=fetch){
 const latest=publicRadarArchiveTime(now);
 if(latest===null)return radarHealth(db,Date.now(),{state:'invalid-schedule-time',windows:[]});
 const rawCheck={source:'noaa-raw-mrms-rqi',selection:'fixed-lag-raw-slot',referenceFrameAt:latest,requestedAt:now,lagMinutes:(now-latest)/publicRadarMinute,requestedFrames:3,completeFrames:0,thresholdDbz:11,rqiMinimum:.5,frames:[]},frames=[];
 let directory;try{directory=await rawMRMSDirectory(fetcher);rawCheck.directoryStatus=directory.status}catch{rawCheck.directoryStatus='transport-error'}
 if(!directory?.html){
  if(rawCheck.directoryStatus==='transport-error'||[502,503,504,520].includes(rawCheck.directoryStatus))return capturePublicRadar(db,now,fetcher,rawCheck);
  return radarHealth(db,now,{state:'raw-radar-directory-unavailable',windows:[],rawCheck});
 }
 for(const at of [latest-20*publicRadarMinute,latest-10*publicRadarMinute,latest]){
  const result=await readRawMRMSFrame(at,now,fetcher,undefined,directory);rawCheck.frames.push(result.details);
  if(!result.frame){
   const statuses=Object.values(result.details.files).map(f=>f.httpStatus).filter(Number.isFinite);
   if(!statuses.some(s=>[401,403,429].includes(s))&&(result.details.state==='transport-error'||statuses.some(s=>[502,503,504,520].includes(s))))return capturePublicRadar(db,now,fetcher,rawCheck);
   return radarHealth(db,now,{state:'raw-radar-unavailable',windows:[],rawCheck});
  }
  frames.push(result.frame);rawCheck.completeFrames++;
 }
 const receipt=publicRadarProject(frames,publicRadarSize,publicRadarSize,publicRadarPoint,now);
 let skill='recorded';try{await publicRadarTrack(db,frames,receipt,now,'raw')}catch{skill='storage-unavailable'}
 return radarHealth(db,now,receipt?{state:skill==='recorded'?'reported':skill,at:receipt.at,windows:receipt.windows,motion:receipt.motion,rawCheck}:{state:skill==='recorded'?'abstained':skill,at:latest,windows:[],rawCheck});
}
export async function readPublicRadarSkill(db,now=Date.now(),source='tiles'){
 const table=source==='raw'?'storm_radar_skill_raw_v1':source==='native'?'storm_radar_skill_native_v2':source==='native-v1'?'storm_radar_skill_native':'storm_radar_skill';
 if(!db)return [];
 try{return (await db.prepare("SELECT lead,COUNT(*) AS captured,SUM(CASE WHEN state='pending' THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN state='matched' THEN 1 ELSE 0 END) AS matched,SUM(CASE WHEN state='matched' AND actual=predicted THEN 1 ELSE 0 END) AS correct,SUM(CASE WHEN state='matched' AND predicted='no-echo' THEN 1 ELSE 0 END) AS predicted_dry,SUM(CASE WHEN state='matched' AND predicted='no-echo' AND actual='echo' THEN 1 ELSE 0 END) AS false_dry,SUM(CASE WHEN state='abstained' THEN 1 ELSE 0 END) AS abstained,SUM(CASE WHEN state='missing' THEN 1 ELSE 0 END) AS missing FROM "+table+" WHERE issued>=? GROUP BY lead ORDER BY lead").bind(now-30*86400000).all()).results||[]}catch{return []}
}
export function normalizeRainWatch(w,now=Date.now()){
 if(w.area!=='vallejo'||!Number.isSafeInteger(w.expires)||w.expires>now+24*3600000+60000)throw Error('Invalid public rain watch');
 return w.expires>now?{kind:'rain-break',area:'vallejo',expires:w.expires}:null;
}
export function rainWatchSnapshot(w,feeds,now){
 const r=feeds['rain-break'];if(w.expires<=now||!r||r.state&&r.state!=='reported'||!Number.isFinite(r.at)||now-r.at>12*publicRadarMinute||r.at>now+publicRadarMinute)return null;
 const window=r.windows?.find(wd=>wd.start>=now&&wd.start<=now+45*publicRadarMinute&&wd.end<=w.expires&&wd.minutes>=15);
 return {window:window||null,checkedAt:now,radarAt:r.at};
}
export function rainWatchChange(w,old,next,now){
 const a=next?.window,b=old?.window;if(!a||a.start<now||a.end>w.expires||!Number.isFinite(a.minutes))return null;
 if(b&&a.start<=b.end&&a.end>=b.start)return null;
 const time=t=>new Date(t).toLocaleTimeString('en-US',{timeZone:'America/Los_Angeles',hour:'numeric',minute:'2-digit'});
 return {body:'Central Vallejo radar: possible below-11-dBZ window '+time(a.start)+'–'+time(a.end)+' PT ('+a.minutes+' min). Experimental; not your exact address or guaranteed dry weather. Check live radar.',url:'/#weather'};
}
