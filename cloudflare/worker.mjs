// This file is composed with the tested feed and monitor modules by build.mjs.
// API access is limited to the private dashboard's server-side service credential.
const publicReadCache=new Map();
let cacheDatabase=null;
const cachedPaths=new Set(['/api/monitor/status','/api/monitor/roads','/api/monitor/resorts','/api/monitor/history']);
function clearPublicReads(){publicReadCache.clear()}
export default {
  async scheduled(controller,env,ctx){
    ctx.waitUntil(runMonitor({...env,MONITOR_TRIGGER:'scheduled'},()=>data('roads'),()=>fetchResortData(url=>remote(url))).finally(clearPublicReads));
  },
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname==='/health')return Response.json({service:'Tahoe Signal background monitor'});
    if(!env.MONITOR_SERVICE_TOKEN||request.headers.get('Authorization')!=='Bearer '+env.MONITOR_SERVICE_TOKEN)return new Response('Unauthorized',{status:401});
    if(url.pathname==='/api/monitor/import'&&request.method==='POST')return importArchive(request,env);
    if(!url.pathname.startsWith('/api/monitor/'))return new Response('Not found',{status:404});
    if(cacheDatabase!==env.DB){clearPublicReads();cacheDatabase=env.DB}
    const cacheable=request.method==='GET'&&cachedPaths.has(url.pathname),key=url.pathname+url.search;
    if(request.method!=='GET')clearPublicReads();
    if(cacheable){const entry=publicReadCache.get(key);if(entry&&entry.expires>Date.now())return (await entry.promise).clone();publicReadCache.delete(key)}
    const run=async()=>{try{return await monitorAPI(request,env,()=>data('roads'),()=>fetchResortData(url=>remote(url)))}catch(error){return serviceFailure(error)}};
    if(!cacheable)return run();
    // Single-flight and short bounded lifetime prevent each open dashboard from
    // repeating the same archive scans. Identity and write routes never cache.
    const entry={expires:Date.now()+20000,promise:null};
    entry.promise=run().then(response=>{if(!response.ok&&publicReadCache.get(key)===entry)publicReadCache.delete(key);return response});
    if(publicReadCache.size>=64)publicReadCache.delete(publicReadCache.keys().next().value);
    publicReadCache.set(key,entry);return (await entry.promise).clone();
  }
};
