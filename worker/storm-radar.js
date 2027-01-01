// Fixed-scope IEM MRMS radar tile relay. User coordinates are never accepted.
// Archived frame URLs have exact timestamps; failures are deliberately not cached.
export function stormRadarTileTarget(url, now=Date.now(), endpoint='iem'){
 if(!['iem','iem-reliability'].includes(endpoint))return null;
 const u=new URL(url);
 if(u.pathname!=='/api/storm-radar-tile'||[...u.searchParams.keys()].length!==3||['at','x','y'].some(k=>u.searchParams.getAll(k).length!==1))return null;
 const raw=['at','x','y'].map(k=>u.searchParams.get(k));
 if(raw.some(v=>!/^\d{1,15}$/.test(v)))return null;
 const [at,x,y]=raw.map(Number);
 if(!Number.isSafeInteger(at)||at%(2*60000)!==0||at>now+60000||at<now-60*60000||!Number.isInteger(x)||!Number.isInteger(y)||x<39||x>45||y<94||y>102)return null;
 const frame=new Date(at).toISOString().slice(0,16).replace(/[-T:]/g,'');
 return (endpoint==='iem-reliability'?'https://iem.weather.im':'https://mesonet1.agron.iastate.edu')+'/cache/tile.py/1.0.0/mrms::lcref-'+frame+'/8/'+x+'/'+y+'.png';
}
export const transientRadarStatus=status=>[502,503,504,520].includes(status);
export async function stormRadarResponse(request,ctx,fetcher=fetch,now=Date.now()){
 if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD'}});
 const target=stormRadarTileTarget(request.url,now);
 if(!target)return new Response('Invalid radar tile',{status:400,headers:{'Cache-Control':'no-store'}});
 // Cache against the validated canonical public frame path, never a private location.
 const canonical=new URL(request.url);
 canonical.searchParams.set("_validated","2");
 canonical.searchParams.sort();
 const key=new Request(canonical.toString());
 let cache=null;
 try{cache=globalThis.caches?.default;const hit=await cache?.match(key);if(hit)return request.method==='HEAD'?new Response(null,{headers:hit.headers,status:hit.status}):hit}catch{}
 // A transient gateway failure may be isolated to one request. Retry the
 // exact same frame via IEM’s documented reliability endpoint once,
 // never on an access denial, redirect or invalid image.
 let attempts=0,initialStatus=null,lastStatus=null,failure='transport-error',endpoint='iem';
 const receipt=()=>({'X-Ridgepop-Radar-Attempts':String(attempts),'X-Ridgepop-Radar-Endpoint':endpoint,...(initialStatus!==null?{'X-Ridgepop-Radar-Initial-Status':String(initialStatus)}:{}),...(lastStatus!==null?{'X-Ridgepop-Radar-Source-Status':String(lastStatus)}:{})});
 try{
  let upstream;
  for(const timeout of [10000,4500]){
   attempts++;lastStatus=null;endpoint=attempts===1?'iem':'iem-reliability';const url=attempts===1?target:stormRadarTileTarget(request.url,now,endpoint);upstream=await fetcher(url,{signal:AbortSignal.timeout(timeout),redirect:'manual',headers:{Accept:'image/png'}});
   lastStatus=upstream.status;
   if(attempts===1&&transientRadarStatus(upstream.status)){
    initialStatus=upstream.status;
    try{await upstream.body?.cancel()}catch{}
    continue;
   }
   break;
  }
  if(!upstream.ok){failure='source-http';throw Error('Unavailable radar image')}
  failure='invalid-image';
  if(!/^image\/png(?:;|$)/i.test(upstream.headers.get('content-type')||''))throw Error('Unavailable radar image');
  const size=Number(upstream.headers.get('content-length'));
  if(size>1024*1024)throw Error('Radar image too large');
  const bytes=new Uint8Array(await upstream.arrayBuffer());
  if(!validRadarPNG(bytes))throw Error('Malformed radar PNG');
  const result=new Response(bytes,{headers:{'Content-Type':'image/png','Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff',...receipt(),'X-Ridgepop-Radar-Result':'read'}});
  if(cache&&ctx?.waitUntil)ctx.waitUntil(cache.put(key,result.clone()).catch(()=>{}));
  return request.method==='HEAD'?new Response(null,{headers:result.headers}):result;
 }catch{return new Response('Radar tile unavailable',{status:502,headers:{'Cache-Control':'no-store',...receipt(),'X-Ridgepop-Radar-Result':failure}})}
}
// Verify the complete PNG container, including required data and end chunks.
// Full raster decode and transparency checks remain mandatory for prediction.
export function validRadarPNG(bytes){
 const signature=[137,80,78,71,13,10,26,10];
 if(bytes.length<57||bytes.length>1024*1024||signature.some((v,i)=>bytes[i]!==v))return false;
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(view.getUint32(8)!==13||String.fromCharCode(...bytes.slice(12,16))!=='IHDR'||view.getUint32(16)!==256||view.getUint32(20)!==256)return false;
 let data=false;
 for(let at=8;at+12<=bytes.length;){
  const n=view.getUint32(at),kind=String.fromCharCode(...bytes.slice(at+4,at+8));
  if(n>bytes.length-at-12)return false;
  if(kind==='IDAT'&&n>0)data=true;
  if(kind==='IEND')return n===0&&data&&at+12===bytes.length;
  at+=n+12;
 }
 return false;
}
