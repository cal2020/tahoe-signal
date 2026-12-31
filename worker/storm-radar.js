// Fixed-scope IEM MRMS radar tile relay. User coordinates are never accepted.
// Archived frame URLs have exact timestamps; failures are deliberately not cached.
export function stormRadarTileTarget(url, now=Date.now()){
 const u=new URL(url);
 if(u.pathname!=='/api/storm-radar-tile'||[...u.searchParams.keys()].length!==3||['at','x','y'].some(k=>u.searchParams.getAll(k).length!==1))return null;
 const raw=['at','x','y'].map(k=>u.searchParams.get(k));
 if(raw.some(v=>!/^\d{1,15}$/.test(v)))return null;
 const [at,x,y]=raw.map(Number);
 if(!Number.isSafeInteger(at)||at%(2*60000)!==0||at>now+60000||at<now-60*60000||!Number.isInteger(x)||!Number.isInteger(y)||x<39||x>45||y<94||y>102)return null;
 const frame=new Date(at).toISOString().slice(0,16).replace(/[-T:]/g,'');
 return 'https://mesonet1.agron.iastate.edu/cache/tile.py/1.0.0/mrms::lcref-'+frame+'/8/'+x+'/'+y+'.png';
}
export async function stormRadarResponse(request,ctx,fetcher=fetch,now=Date.now()){
 if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD'}});
 const target=stormRadarTileTarget(request.url,now);
 if(!target)return new Response('Invalid radar tile',{status:400,headers:{'Cache-Control':'no-store'}});
 // Cache against the validated canonical public frame path, never a private location.
 const canonical=new URL(request.url);
 canonical.searchParams.sort();
 const key=new Request(canonical.toString());
 let cache=null;
 try{cache=globalThis.caches?.default;const hit=await cache?.match(key);if(hit)return request.method==='HEAD'?new Response(null,{headers:hit.headers,status:hit.status}):hit}catch{}
 try{
  const upstream=await fetcher(target,{signal:AbortSignal.timeout(15000),redirect:'manual',headers:{Accept:'image/png'}});
  if(!upstream.ok||!/^image\/png(?:;|$)/i.test(upstream.headers.get('content-type')||''))throw Error('Unavailable radar image');
  const size=Number(upstream.headers.get('content-length'));
  if(size>1024*1024)throw Error('Radar image too large');
  const bytes=new Uint8Array(await upstream.arrayBuffer());
  const signature=[137,80,78,71,13,10,26,10];
  if(bytes.length<33||bytes.length>1024*1024||signature.some((v,i)=>bytes[i]!==v)||String.fromCharCode(...bytes.slice(12,16))!=='IHDR')throw Error('Invalid radar PNG');
  const view=new DataView(bytes.buffer);
  if(view.getUint32(16)!==256||view.getUint32(20)!==256)throw Error('Unexpected radar tile dimensions');
  const result=new Response(bytes,{headers:{'Content-Type':'image/png','Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff'}});
  if(cache&&ctx?.waitUntil)ctx.waitUntil(cache.put(key,result.clone()).catch(()=>{}));
  return request.method==='HEAD'?new Response(null,{headers:result.headers}):result;
 }catch{return new Response('Radar tile unavailable',{status:502,headers:{'Cache-Control':'no-store'}})}
}
