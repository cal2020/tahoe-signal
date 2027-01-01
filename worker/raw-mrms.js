// NOAA NCEP operational MRMS GRIB2 (template 5.41, PNG packing).
// Retain the no-return (-99) / no-coverage (-999) distinction lost in
// IEM's indexed display. RQI is a radar sampling uncertainty metric,
// not a guarantee of surface precipitation detection. Conservative 0.5
// cutoff is a product policy, not an official travel or dry-road threshold.
import {nativeRadarCRC,nativeRadarCropAxes} from './native-radar.js';
const rawMrmsRoot='https://mrms.ncep.noaa.gov/2D/',rawMrmsRalProduct='ReflectivityAtLowestAltitude',rawMrmsRqiProduct='RadarQualityIndex';
const rawMrmsW=7000,rawMrmsH=3500,rawMrmsLimit=2*1024*1024,rawMrmsUnpackedLimit=3*1024*1024;
const rawMrmsBytesOf=s=>Uint8Array.from(s.match(/../g),v=>parseInt(v,16));
const rawMrmsSame=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
// Exact operational regular lat/lon grid template 3.0: 7000x3500,
// 0.01°, upper left pixel center 54.995,-129.995; row order north->south.
const rawMrmsGrid=rawMrmsBytesOf('0000004803000175d720000000000201006128ee01006152b0010060ff2700001b5800000dac00000001000f4240034728380db59908300131408911e18f76000027100000271000');
const rawMrmsDefinition={
 ral:{product:rawMrmsRalProduct,level:'00.50',bits:16,sec4:rawMrmsBytesOf('000000220400000000033908006100000000000000006600000001f4ff0100000000'),sec5:rawMrmsBytesOf('00000015050175d7200029c61c1800000000011000')},
 rqi:{product:rawMrmsRqiProduct,level:'00.00',bits:8,sec4:rawMrmsBytesOf('00000022040000000008000800610000000000000000660000000000ff0100000000'),sec5:rawMrmsBytesOf('00000015050175d7200029c1f00000000000010800')}
};
function rawMrmsValidSlot(at,now){return Number.isSafeInteger(at)&&at%120000===0&&at<=now&&now-at<=60*60000}
function rawMrmsStamp(at){return new Date(at).toISOString().slice(0,19).replace(/[-:]/g,'').replace('T','-')}
function rawMrmsDateFromName(stamp){const m=/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(stamp);if(!m)return null;const [,y,mo,d,h,mi,s]=m,t=Date.UTC(+y,+mo-1,+d,+h,+mi,+s);return Number.isFinite(t)&&rawMrmsStamp(t)===stamp?t:null}
export function rawMRMSFileTarget(kind,at,slot,now){
 const d=rawMrmsDefinition[kind];if(!d||!rawMrmsValidSlot(slot,now)||!Number.isSafeInteger(at)||at>now||Math.floor(at/120000)*120000!==slot||kind==='rqi'&&at!==slot)return null;
 return rawMrmsRoot+d.product+'/MRMS_'+d.product+'_'+d.level+'_'+rawMrmsStamp(at)+'.grib2.gz';
}
export function selectRawMRMSFrame(html,slot,now){
 if(!rawMrmsValidSlot(slot,now)||typeof html!=='string'||html.length>512*1024)return null;
 const re=/<a\s+href="MRMS_ReflectivityAtLowestAltitude_00\.50_(\d{8}-\d{6})\.grib2\.gz">/g,times=new Set();
 for(const m of html.matchAll(re)){const t=rawMrmsDateFromName(m[1]);if(t!==null&&Math.floor(t/120000)*120000===slot&&t<=now)times.add(t)}
 return times.size===1?[...times][0]:null;
}
async function rawMrmsReadBounded(stream,max){
 const r=stream?.getReader();if(!r)throw Error('Missing source body');let length=0;const chunks=[];
 try{while(true){const {done,value}=await r.read();if(done)break;length+=value.length;if(length>max)throw Error('Oversized source');chunks.push(value)}}catch(e){try{await r.cancel()}catch{}throw e}
 const out=new Uint8Array(length);let i=0;for(const c of chunks){out.set(c,i);i+=c.length}return out;
}
const rawMrmsDigest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
// GRIB2 section structure, identity, exact recorded timestamp, product,
// geometry, no bitmap, and scale are checked before decoding the PNG.
export async function unpackRawMRMS(gzip,kind,at){
 const spec=rawMrmsDefinition[kind],input=new Uint8Array(gzip);if(!spec||input.length<18||input.length>rawMrmsLimit||input[0]!==31||input[1]!==139)throw Error('Invalid GRIB gzip');
 const b=await rawMrmsReadBounded(new Blob([input]).stream().pipeThrough(new DecompressionStream('gzip')),rawMrmsUnpackedLimit),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 if(b.length<200||String.fromCharCode(...b.subarray(0,4))!=='GRIB'||b[4]||b[5]||b[6]!==209||b[7]!==2||v.getBigUint64(8)!==BigInt(b.length)||String.fromCharCode(...b.subarray(b.length-4))!=='7777')throw Error('Invalid GRIB2 message');
 let i=16;const sections={};
 for(const k of [1,3,4,5,6,7]){
  if(i+5>b.length-4)throw Error('Truncated GRIB2 section');const n=v.getUint32(i);
  if(n<5||n>b.length-4-i||b[i+4]!==k)throw Error('Unexpected GRIB2 section');
  sections[k]=b.subarray(i,i+n);i+=n;
 }
 if(i!==b.length-4)throw Error('Trailing GRIB2 data');
 const s=sections[1],date=s.length===21?Date.UTC(s[12]*256+s[13],s[14]-1,s[15],s[16],s[17],s[18]):null;
 if(s.length!==21||!rawMrmsSame(s.subarray(5,12),rawMrmsBytesOf('00a10000ff0103'))||date!==at||s[19]!==2||s[20]!==7)throw Error('Unverified GRIB2 issue time or publisher');
 if(!rawMrmsSame(sections[3],rawMrmsGrid)||!rawMrmsSame(sections[4],spec.sec4)||!rawMrmsSame(sections[5],spec.sec5)||!rawMrmsSame(sections[6],rawMrmsBytesOf('0000000606ff')))throw Error('Unexpected GRIB2 geometry, product or packing');
 return {png:sections[7].subarray(5),bits:spec.bits,sha256:await rawMrmsDigest(input),bytes:input.length};
}
// Decode only the regional crop; stream all rows to validate the complete
// PNG and avoid holding a 49 MiB national uncompressed raster in memory.
export async function decodeRawMRMSPNG(png,bits,scope){
 const b=new Uint8Array(png),v=new DataView(b.buffer,b.byteOffset,b.byteLength),bytes=bits/8,stride=rawMrmsW*bytes+1;
 if(![8,16].includes(bits)||b.length<33||b.length>rawMrmsUnpackedLimit||[137,80,78,71,13,10,26,10].some((n,i)=>b[i]!==n))throw Error('Invalid GRIB2 PNG');
 let i=8,header=false,ended=false;const chunks=[];
 while(i+12<=b.length){
  const n=v.getUint32(i),type=String.fromCharCode(...b.subarray(i+4,i+8)),d=b.subarray(i+8,i+8+n);
  if(n>b.length-i-12||nativeRadarCRC(b.subarray(i+4,i+8+n))!==v.getUint32(i+8+n)||i===8&&type!=='IHDR')throw Error('Invalid PNG chunk');
  if(type==='IHDR'){if(header||n!==13||v.getUint32(i+8)!==rawMrmsW||v.getUint32(i+12)!==rawMrmsH||d[8]!==bits||d[9]||d[10]||d[11]||d[12])throw Error('Unexpected grayscale PNG');header=true}
  else if(type==='IDAT'){if(!header||!n)throw Error('Invalid PNG pixels');chunks.push(d)}
  else if(type==='IEND'){if(n||i+12!==b.length)throw Error('Invalid PNG end');ended=true;break}
  else if(type[0]===type[0].toUpperCase()||type==='tRNS')throw Error('Unsupported PNG chunk');
  i+=n+12;
 }
 if(!header||!ended||!chunks.length)throw Error('Incomplete grayscale PNG');
 const {xs,ys}=nativeRadarCropAxes(scope),size=xs.length,out=new Uint16Array(size*size);
 const reader=new Blob(chunks).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
 let row=new Uint8Array(stride),previous=new Uint8Array(stride),pos=0,y=0,outY=0;
 const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c};
 try{while(true){const {done,value}=await reader.read();if(done)break;let j=0;while(j<value.length){
  if(y>=rawMrmsH)throw Error('Oversized raster');const n=Math.min(stride-pos,value.length-j);row.set(value.subarray(j,j+n),pos);pos+=n;j+=n;if(pos!==stride)continue;
  const f=row[0];if(f>4)throw Error('Invalid raster filter');
  if(f)for(let x=1;x<stride;x++){const a=x<=bytes?0:row[x-bytes],u=previous[x],c=x<=bytes?0:previous[x-bytes];row[x]=(row[x]+(f===1?a:f===2?u:f===3?Math.floor((a+u)/2):paeth(a,u,c)))&255}
  while(outY<size&&ys[outY]===y){for(let x=0;x<size;x++){const p=1+xs[x]*bytes;out[outY*size+x]=bits===16?row[p]*256+row[p+1]:row[p]}outY++}
  [row,previous]=[previous,row];pos=0;y++;
 }}}catch(e){try{await reader.cancel()}catch{}throw e}
 if(y!==rawMrmsH||pos||outY!==size)throw Error('Incomplete raster');return out;
}
export function classifyRawMRMS(ref,quality){
 // Encoded RALA: physical dBZ=(ref-9990)/10. RQI=(quality-30)/10.
 // Never classify -999 as covered, or missing/low-quality RQI as known.
 if(!Number.isInteger(ref)||!Number.isInteger(quality)||quality<35||quality>40)return 2;
 if(ref===9000)return 0; // -99: coverage but no identified return (may be QC-removed)
 if(ref<9670||ref>10990)return 2; // outside documented/credible reflectivity range
 return ref>=10100?1:0;
}
export async function decodeRawMRMSPair(raw,quality,ralAt,slot,scope){
 const [r,q]=await Promise.all([unpackRawMRMS(raw,'ral',ralAt),unpackRawMRMS(quality,'rqi',slot)]);
 const ref=await decodeRawMRMSPNG(r.png,r.bits,scope),qu=await decodeRawMRMSPNG(q.png,q.bits,scope);
 const mask=new Uint8Array(ref.length),counts={belowThreshold:0,echo:0,unknown:0},diagnostic={noCoverage:0,noReturn:0,noReturnQualified:0,lowQuality:0};
 for(let i=0;i<mask.length;i++){
  const v=ref[i],z=qu[i],m=classifyRawMRMS(v,z);mask[i]=m;counts[['belowThreshold','echo','unknown'][m]]++;
  if(v===0)diagnostic.noCoverage++;if(v===9000){diagnostic.noReturn++;if(m===0)diagnostic.noReturnQualified++}
  if(z<35||z>40)diagnostic.lowQuality++;
 }
 return {mask,counts,diagnostic,maskSha256:await rawMrmsDigest(mask),files:{ral:{bytes:r.bytes,sha256:r.sha256,at:ralAt},rqi:{bytes:q.bytes,sha256:q.sha256,at:slot}}};
}
export async function rawMRMSDirectory(fetcher=fetch){
 let r;try{r=await fetcher(rawMrmsRoot+rawMrmsRalProduct+'/',{redirect:'manual',signal:AbortSignal.timeout(8000),headers:{Accept:'text/html'}})}catch{return {status:'transport-error',html:null}}
 if(!r.ok){try{await r.body?.cancel()}catch{}return {status:r.status,html:null}}
 try{const html=new TextDecoder().decode(await rawMrmsReadBounded(r.body,512*1024));return {status:r.status,html}}catch{return {status:'invalid-directory',html:null}}
}
export async function readRawMRMSFrame(slot,now,fetcher=fetch,scope,directory=null){
 const details={at:slot,source:'noaa-raw-mrms-rqi',state:'unavailable',files:{}};
 if(!rawMrmsValidSlot(slot,now))return {details,frame:null};
 try{
  let d;try{d=directory??await rawMRMSDirectory(fetcher)}catch{details.state='directory-transport-error';return {details,frame:null}}details.directoryStatus=d.status;
  if(!d.html){details.state=d.status==='transport-error'?'directory-transport-error':'directory-unavailable';return {details,frame:null}}
  const ralAt=selectRawMRMSFrame(d.html,slot,now);
  if(ralAt===null){details.state='ambiguous-or-missing-slot';return {details,frame:null}}
  details.observedAt=ralAt;details.qualityAt=slot;details.slotOffsetSeconds=(ralAt-slot)/1000;
  const raw={};
  for(const [kind,at] of [['ral',ralAt],['rqi',slot]]){
   const rec=details.files[kind]={at,state:'unavailable'};
   const target=rawMRMSFileTarget(kind,at,slot,now);if(!target)return {details,frame:null};
   let response;try{response=await fetcher(target,{redirect:'manual',signal:AbortSignal.timeout(8000),headers:{Accept:'application/gzip, application/octet-stream, */*'}})}catch(error){rec.state='transport-error';details.state='transport-error';return {details,frame:null}}rec.httpStatus=response.status;
   if(!response.ok){rec.state='http-error';details.state='http-error';try{await response.body?.cancel()}catch{}return {details,frame:null}}
   if(Number(response.headers.get('content-length')||0)>rawMrmsLimit)throw Error('Oversized raw MRMS');
   raw[kind]=await rawMrmsReadBounded(response.body,rawMrmsLimit);rec.state='received';
  }
  const decoded=await decodeRawMRMSPair(raw.ral,raw.rqi,ralAt,slot,scope);
  details.state='complete';details.counts=decoded.counts;details.diagnostic=decoded.diagnostic;details.maskSha256=decoded.maskSha256;
  for(const f of ['ral','rqi'])Object.assign(details.files[f],decoded.files[f],{state:'read'});
  // Nominal 2-minute alignment drives the 10-minute projection; actual
  // source time is retained separately and not claimed to equal slot.
  return {details,frame:{at:slot,observedAt:ralAt,mask:decoded.mask}};
 }catch(e){details.state='invalid-or-unavailable';return {details,frame:null}}
}

export async function rawMRMSMaskResponse(request,ctx,fetcher=fetch,now=Date.now()){
 const noStore={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
 if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{...noStore,Allow:'GET, HEAD'}});
 const u=new URL(request.url),keys=['at','x','y'];
 if(u.pathname!=='/api/storm-raw-radar-mask'||[...u.searchParams.keys()].length!==3||keys.some(k=>u.searchParams.getAll(k).length!==1||!/^\d{1,15}$/.test(u.searchParams.get(k))))return new Response('Invalid regional mask',{status:400,headers:noStore});
 const [at,x,y]=keys.map(k=>Number(u.searchParams.get(k)));
 if(!rawMrmsValidSlot(at,now)||x<39||x>42||y<95||y>98)return new Response('Invalid regional mask',{status:400,headers:noStore});
 const canonical=new URL(u.origin+'/api/storm-raw-radar-mask');canonical.search=new URLSearchParams({at:String(at),x:String(x),y:String(y),schema:'1'}).toString();const key=new Request(canonical);
 let cache=null;try{cache=globalThis.caches?.default;const hit=await cache?.match(key);if(hit)return request.method==='HEAD'?new Response(null,{status:hit.status,headers:hit.headers}):hit}catch{}
 const r=await readRawMRMSFrame(at,now,fetcher,{x,y,size:768}),d=r.details;
 const receipts={'X-Ridgepop-Radar-Result':d.state,'X-Ridgepop-Radar-Directory-Status':String(d.directoryStatus??'unknown')};
 for(const f of ['ral','rqi'])if(d.files[f]?.httpStatus)receipts['X-Ridgepop-Radar-'+f.toUpperCase()+'-Status']=String(d.files[f].httpStatus);
 if(!r.frame)return new Response('Raw MRMS radar unavailable',{status:502,headers:{...noStore,...receipts}});
 const h={...receipts,'Content-Type':'application/octet-stream','Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff','X-Ridgepop-Radar-Endpoint':'noaa-raw-mrms-rqi','X-Ridgepop-Radar-Frame':String(at),'X-Ridgepop-Radar-Observed':String(d.observedAt),'X-Ridgepop-Radar-Quality-At':String(d.qualityAt),'X-Ridgepop-Radar-Grid':x+','+y+',768','X-Ridgepop-Radar-Mask-SHA256':d.maskSha256,'X-Ridgepop-Radar-RAL-SHA256':d.files.ral.sha256,'X-Ridgepop-Radar-RQI-SHA256':d.files.rqi.sha256,'X-Ridgepop-Radar-Unknown':String(d.counts.unknown),'X-Ridgepop-Radar-Echo':String(d.counts.echo),'X-Ridgepop-Radar-No-Coverage':String(d.diagnostic.noCoverage),'X-Ridgepop-Radar-No-Return':String(d.diagnostic.noReturn),'X-Ridgepop-Radar-No-Return-Qualified':String(d.diagnostic.noReturnQualified),'X-Ridgepop-Radar-Low-Quality':String(d.diagnostic.lowQuality),'X-Ridgepop-Radar-RQI-Min':'0.5'};
 const result=new Response(r.frame.mask,{headers:h});if(cache&&ctx?.waitUntil)ctx.waitUntil(cache.put(key,result.clone()).catch(()=>{}));return request.method==='HEAD'?new Response(null,{headers:h}):result;
}
