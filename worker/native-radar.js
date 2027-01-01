// IEM's documented indexed MRMS 2-minute lowest-elevation reflectivity PNG
// and its matching affine world file. This is the same radar product as the
// rendered layers, but preserves palette indexes and a reproducible grid.
const nativeRadarRoots={ 'iem-archive':'https://mesonet.agron.iastate.edu/archive/data/', 'iem-reliability':'https://iem.weather.im/archive/data/' };
const nativeW=7000,nativeH=3500,nativeMax=2*1024*1024,nativeCrop=512;
const nativeCRCTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0});
export function nativeRadarCRC(bytes){let c=0xffffffff;for(const b of bytes)c=nativeCRCTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0}
export function nativeRadarArchiveTarget(at,now=Date.now(),endpoint='iem-archive'){
 if(!Object.hasOwn(nativeRadarRoots,endpoint))return null;
 if(!Number.isSafeInteger(at)||at%120000||at>now+60000||now-at>60*60000)return null;
 const iso=new Date(at).toISOString(),day=iso.slice(0,10).replaceAll('-','/'),stamp=iso.slice(0,16).replace(/[-T:]/g,'');
 return nativeRadarRoots[endpoint]+day+'/GIS/mrms/lcref_'+stamp;
}
export function nativeRadarWorld(text){
 const a=String(text).trim().split(/\s+/);
 if(a.length!==6||a.some(v=>!/^[-+]?\d+(?:\.\d+)?$/.test(v)))throw Error('Invalid world file');
 const n=a.map(Number);
 if(n.some((v,i)=>v!==[0.01,0,0,-0.01,-129.995,54.995][i]))throw Error('Unexpected MRMS grid');
 return n;
}
export function nativeRadarCell(index){
 // Index 255 is documented missing; 0 (-32 dBZ) is also seen off
 // coverage, so never use either as evidence for an echo-free window.
 // IEM's rendered ramp begins at 11 dBZ (index 86).
 return index===255||index===0?2:index>=86?1:0;
}
export function nativeRadarCropAxes({x=40,y=98,size=nativeCrop}={}){
 if(!Number.isInteger(x)||!Number.isInteger(y)||![512,768].includes(size)||x<39||x>42||y<95||y>98)throw Error('Invalid public raster scope');
 const xs=new Int32Array(size),ys=new Int32Array(size);
 for(let i=0;i<size;i++){
  const lon=(x*256+i+.5)/65536*360-180;
  const lat=Math.atan(Math.sinh(Math.PI*(1-2*(y*256+i+.5)/65536)))*180/Math.PI;
  xs[i]=Math.floor((lon+130)/.01);ys[i]=Math.floor((55-lat)/.01);
 }
 if(xs[0]<0||xs.at(-1)>=nativeW||ys[0]<0||ys.at(-1)>=nativeH)throw Error('Crop outside MRMS raster');
 return {xs,ys};
}
export async function decodeNativeRadarPNG(buffer,worldText,scope){
 nativeRadarWorld(worldText);
 const b=new Uint8Array(buffer),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 if(b.length<33||b.length>nativeMax||[137,80,78,71,13,10,26,10].some((n,i)=>b[i]!==n))throw Error('Invalid radar PNG');
 const chunks=[];let palette=false,ended=false,header=false,i=8;
 while(i+12<=b.length){
  const len=v.getUint32(i),type=String.fromCharCode(...b.subarray(i+4,i+8)),data=b.subarray(i+8,i+8+len);
  if(len>b.length-i-12||nativeRadarCRC(b.subarray(i+4,i+8+len))!==v.getUint32(i+8+len))throw Error('PNG checksum or length error');
  if(i===8&&type!=='IHDR')throw Error('Missing PNG header');
  if(type==='IHDR'){
   if(header||len!==13||v.getUint32(i+8)!==nativeW||v.getUint32(i+12)!==nativeH||data[8]!==8||data[9]!==3||data[10]||data[11]||data[12])throw Error('Unexpected indexed MRMS PNG');
   header=true;
  }else if(type==='PLTE'){
   // Verify representative public color-ramp entries, rather than
   // accepting an unrelated indexed product with the same dimensions.
   if(palette||len!==768||[0,0,0].some((n,j)=>data[j]!==n)||[0,0,0].some((n,j)=>data[85*3+j]!==n)||[164,164,255].some((n,j)=>data[86*3+j]!==n)||[128,128,128].some((n,j)=>data[255*3+j]!==n))throw Error('Unexpected reflectivity palette');
   palette=true;
  }else if(type==='IDAT'){if(!palette||!len)throw Error('Missing palette or pixels');chunks.push(data)}
  else if(type==='IEND'){if(len||i+12!==b.length)throw Error('Invalid PNG end');ended=true;break}
  else if(type==='tRNS'||type[0]===type[0].toUpperCase())throw Error('Unexpected PNG chunk');
  i+=len+12;
 }
 if(!header||!palette||!ended||!chunks.length)throw Error('Incomplete radar PNG');
 const {xs,ys}=nativeRadarCropAxes(scope),size=xs.length,mask=new Uint8Array(size*size),counts=[0,0,0];
 const reader=new Blob(chunks).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
 let row=new Uint8Array(nativeW+1),previous=new Uint8Array(nativeW+1),pos=0,y=0,outY=0;
 const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c};
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   let j=0;
   while(j<value.length){
    if(y>=nativeH)throw Error('Oversized source raster');
    const n=Math.min(nativeW+1-pos,value.length-j);row.set(value.subarray(j,j+n),pos);pos+=n;j+=n;
    if(pos!==nativeW+1)continue;
    const f=row[0];if(f>4)throw Error('Invalid raster filter');
    if(f)for(let x=1;x<=nativeW;x++){const a=x===1?0:row[x-1],u=previous[x],c=x===1?0:previous[x-1];row[x]=(row[x]+(f===1?a:f===2?u:f===3?Math.floor((a+u)/2):paeth(a,u,c)))&255}
    while(outY<size&&ys[outY]===y){for(let x=0;x<size;x++){const m=nativeRadarCell(row[xs[x]+1]);mask[outY*size+x]=m;counts[m]++}outY++}
    [row,previous]=[previous,row];pos=0;y++;
   }
  }
 }catch(e){try{await reader.cancel()}catch{}throw e}
 if(y!==nativeH||pos||outY!==size)throw Error('Incomplete source raster');
 return {mask,counts:{belowThreshold:counts[0],echo:counts[1],unknown:counts[2]}};
}
async function nativeRadarBytes(response,limit){
 if(Number(response.headers.get('content-length')||0)>limit)throw Error('Oversized source');
 const rd=response.body?.getReader();if(!rd)throw Error('No body');
 let size=0;const chunks=[];
 try{while(true){const {done,value}=await rd.read();if(done)break;size+=value.length;if(size>limit)throw Error('Oversized source');chunks.push(value)}}catch(e){try{await rd.cancel()}catch{}throw e}
 const b=new Uint8Array(size);let i=0;for(const chunk of chunks){b.set(chunk,i);i+=chunk.length}return b;
}
async function nativeRadarHash(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')}
// IEM documents this reliability endpoint for intermittent disconnects and
// timeouts. It serves the same exact archive; never switch on a refusal,
// rate limit, redirect, missing file, or malformed payload.
const nativeRadarTransient=status=>[502,503,504,520].includes(status);
function nativeRadarTransportError(error){return ['TimeoutError','AbortError','TypeError','NetworkError'].includes(error?.name)}
export async function readNativeRadarFrame(at,now,fetcher=fetch,scope,recovery={remaining:2}){
 const base=nativeRadarArchiveTarget(at,now),details={at,state:'unavailable',source:'iem-indexed-mrms',files:{}};
 if(!base)return {details,frame:null};
 try{
  const raw={};
  // Validate georeference before the raster. One alternate per file, bounded
  // by a shared recovery budget for the three scheduled frames.
  for(const [ext,limit] of [['wld',128],['png',nativeMax]]){
   const record=details.files[ext]={state:'unavailable',attempts:[]};
   for(const endpoint of ['iem-archive','iem-reliability']){
    if(endpoint==='iem-reliability'){if(recovery.remaining<1)break;recovery.remaining--}
    const attempt={endpoint,state:'unavailable'};record.attempts.push(attempt);record.endpoint=endpoint;delete record.httpStatus;
    let r;
    try{r=await fetcher(nativeRadarArchiveTarget(at,now,endpoint)+'.'+ext,{redirect:'manual',signal:AbortSignal.timeout(endpoint==='iem-archive'?7000:6000),headers:{Accept:ext==='png'?'image/png':'text/plain, application/octet-stream, */*'}})}catch(error){
     record.state=attempt.state='transport-error';
     if(endpoint==='iem-archive'&&nativeRadarTransportError(error)&&recovery.remaining>0)continue;
     return {details,frame:null};
    }
    record.httpStatus=attempt.httpStatus=r.status;
    if(!r.ok){record.state=attempt.state='http-error';try{await r.body?.cancel()}catch{}
     if(endpoint==='iem-archive'&&nativeRadarTransient(r.status)&&recovery.remaining>0)continue;
     return {details,frame:null};
    }
    if(ext==='png'&&!/^image\/png(?:;|$)/i.test(r.headers.get('content-type')||'')){record.state=attempt.state='invalid-content-type';try{await r.body?.cancel()}catch{}return {details,frame:null}}
    try{raw[ext]=await nativeRadarBytes(r,limit);if(ext==='wld')nativeRadarWorld(new TextDecoder().decode(raw[ext]));record.sha256=await nativeRadarHash(raw[ext]);record.bytes=raw[ext].length;record.state=attempt.state='read'}
    catch(error){record.state=attempt.state='invalid-content';return {details,frame:null}}
    break;
   }
   if(record.state!=='read')return {details,frame:null};
  }
  const decoded=await decodeNativeRadarPNG(raw.png,new TextDecoder().decode(raw.wld),scope);
  details.state='complete';details.maskSha256=await nativeRadarHash(decoded.mask);details.counts=decoded.counts;
  return {details,frame:{at,mask:decoded.mask}}
 }catch{details.state='invalid-raster';return {details,frame:null}}
}

// Regional masks for the private point planner. Only a coarse, fixed 3×3
// Web Mercator tile group leaves the browser, never the user's exact point.
// Every byte is 0=below 11 dBZ, 1=echo, 2=unknown coverage.
export async function nativeRadarMaskResponse(request,ctx,fetcher=fetch,now=Date.now()){
 const noStore={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
 if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{...noStore,Allow:'GET, HEAD'}});
 const u=new URL(request.url),keys=['at','x','y'];
 if(u.pathname!=='/api/storm-radar-mask'||[...u.searchParams.keys()].length!==3||keys.some(k=>u.searchParams.getAll(k).length!==1||!/^\d{1,15}$/.test(u.searchParams.get(k))))return new Response('Invalid regional mask',{status:400,headers:noStore});
 const [at,x,y]=keys.map(k=>Number(u.searchParams.get(k)));
 if(!nativeRadarArchiveTarget(at,now)||x<39||x>42||y<95||y>98)return new Response('Invalid regional mask',{status:400,headers:noStore});
 const canonical=new URL(u.origin+'/api/storm-radar-mask');canonical.search=new URLSearchParams({at:String(at),x:String(x),y:String(y),schema:'2'}).toString();
 const key=new Request(canonical);
 let cache=null;try{cache=globalThis.caches?.default;const hit=await cache?.match(key);if(hit)return request.method==='HEAD'?new Response(null,{status:hit.status,headers:hit.headers}):hit}catch{}
 const r=await readNativeRadarFrame(at,now,fetcher,{x,y,size:768});
 const provenance={};for(const ext of ['wld','png']){const f=r.details.files[ext];if(f){const prefix='X-Ridgepop-Radar-'+ext.toUpperCase();provenance[prefix+'-Endpoint']=f.endpoint||'unavailable';provenance[prefix+'-Attempts']=String(f.attempts?.length||0);provenance[prefix+'-State']=f.state;if(f.httpStatus)provenance[prefix+'-Status']=String(f.httpStatus);if(f.attempts?.length>1)provenance[prefix+'-Initial']=f.attempts[0].state+(f.attempts[0].httpStatus?' '+f.attempts[0].httpStatus:'')}}
 if(!r.frame)return new Response('Indexed radar unavailable',{status:502,headers:{...noStore,...provenance,'X-Ridgepop-Radar-Result':r.details.state}});
 const d=r.details,h={...provenance,'Content-Type':'application/octet-stream','Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff','X-Ridgepop-Radar-Endpoint':'iem-indexed-mrms','X-Ridgepop-Radar-Frame':String(at),'X-Ridgepop-Radar-Grid':x+','+y+',768','X-Ridgepop-Radar-Mask-SHA256':d.maskSha256,'X-Ridgepop-Radar-PNG-SHA256':d.files.png.sha256,'X-Ridgepop-Radar-WLD-SHA256':d.files.wld.sha256,'X-Ridgepop-Radar-Unknown':String(d.counts.unknown),'X-Ridgepop-Radar-Echo':String(d.counts.echo)};
 const result=new Response(r.frame.mask,{headers:h});
 if(cache&&ctx?.waitUntil)ctx.waitUntil(cache.put(key,result.clone()).catch(()=>{}));
 return request.method==='HEAD'?new Response(null,{headers:h}):result;
}
