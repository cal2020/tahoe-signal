// This file is composed with the tested feed and monitor modules by build.mjs.
// API access is limited to the private dashboard's server-side service credential.
const publicReadCache=new Map();
let cacheDatabase=null;
const cachedPaths=new Set(['/api/monitor/status','/api/monitor/roads','/api/monitor/resorts','/api/monitor/history']);
function clearPublicReads(){publicReadCache.clear()}
function publicReadURL(input){
 const url=new URL(input),params=new URLSearchParams(url.search);url.search='';
 if(url.pathname==='/api/monitor/history'){
  const until=params.get('until')||new Date(Math.floor(Date.now()/60000)*60000).toISOString(),since=params.get('since')||new Date(Date.parse(until)-7*86400000).toISOString();
  if(!Number.isFinite(Date.parse(since))||!Number.isFinite(Date.parse(until))||Date.parse(until)<=Date.parse(since))throw Error('Invalid time range');
  url.searchParams.set('since',new Date(since).toISOString());url.searchParams.set('until',new Date(until).toISOString());
  const road=params.get('road');if(road){if(![...MONITORED_ROADS,...Object.keys(RESORTS).map(id=>'resort:'+id)].includes(road))throw Error('Invalid road');url.searchParams.set('road',road)}
 }
 return url;
}
export default {
  async scheduled(controller,env,ctx){
    ctx.waitUntil(runStatelessSchedule(env));
  },
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname==='/health')return Response.json({service:'Ridgepop background monitor'});
    if(!env.MONITOR_SERVICE_TOKEN||request.headers.get('Authorization')!=='Bearer '+env.MONITOR_SERVICE_TOKEN)return new Response('Unauthorized',{status:401});
    if(['/api/monitor/email-config','/api/monitor/email-relay'].includes(url.pathname))return handleEmailRelay(request,env);
    // Once this Worker schedules the managed Site, its old archive is a frozen
    // migration source. Deny legacy mutations before import or schema/D1 work.
    if(env.SITE_MONITOR_URL&&url.pathname.startsWith('/api/monitor/')&&!['GET','HEAD','OPTIONS'].includes(request.method))return Response.json({error:'Legacy monitor writes are frozen during managed-primary cutover',code:'LEGACY_WRITES_FROZEN'},{status:503,headers:{'Cache-Control':'private, no-store','Retry-After':'60'}});
    if(url.pathname==='/api/monitor/import'&&request.method==='POST')return importArchive(request,env);
    if(!url.pathname.startsWith('/api/monitor/'))return new Response('Not found',{status:404});
    if(cacheDatabase!==env.DB){clearPublicReads();cacheDatabase=env.DB}
    const cacheable=request.method==='GET'&&cachedPaths.has(url.pathname);let readURL=url;
    if(cacheable){try{readURL=publicReadURL(url)}catch{return Response.json({error:'Invalid public report query',code:'INVALID_QUERY'},{status:400,headers:{'Cache-Control':'no-store'}})}}
    const key=readURL.pathname+readURL.search,readRequest=cacheable?new Request(readURL,request):request;
    if(request.method!=='GET')clearPublicReads();
    if(cacheable){const entry=publicReadCache.get(key);if(entry&&entry.expires>Date.now())return (await entry.promise).clone();publicReadCache.delete(key)}
    const run=async()=>{try{if(!env.SITE_MONITOR_URL)await ensureMonitorSchema(env.DB);return await monitorAPI(readRequest,env,()=>backgroundRoadReports(),db=>fetchResortData(url=>remote(url,false,7000),new Date(),readOfficialResortSource,()=>readRecentVailReceipts(db)))}catch(error){return serviceFailure(error)}};
    if(!cacheable)return run();
    // Single-flight and short bounded lifetime prevent each open dashboard from
    // repeating the same archive scans. Identity and write routes never cache.
    const entry={expires:Date.now()+20000,promise:null};
    entry.promise=run().then(response=>{if(!response.ok&&publicReadCache.get(key)===entry)publicReadCache.delete(key);return response});
    if(publicReadCache.size>=64)publicReadCache.delete(publicReadCache.keys().next().value);
    publicReadCache.set(key,entry);return (await entry.promise).clone();
  }
};
