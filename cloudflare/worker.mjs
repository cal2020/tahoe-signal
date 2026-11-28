// This file is composed with the tested feed and monitor modules by build.mjs.
// API access is limited to the private dashboard's server-side service credential.
export default {
  async scheduled(controller,env,ctx){
    ctx.waitUntil(runMonitor({...env,MONITOR_TRIGGER:'scheduled'},()=>data('roads'),()=>fetchResortData(url=>remote(url))));
  },
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname==='/health')return Response.json({service:'Tahoe Signal background monitor'});
    if(!env.MONITOR_SERVICE_TOKEN||request.headers.get('Authorization')!=='Bearer '+env.MONITOR_SERVICE_TOKEN)return new Response('Unauthorized',{status:401});
    if(url.pathname==='/api/monitor/import'&&request.method==='POST')return importArchive(request,env);
    if(!url.pathname.startsWith('/api/monitor/'))return new Response('Not found',{status:404});
    try{return await monitorAPI(request,env,()=>data('roads'),()=>fetchResortData(url=>remote(url)))}catch{return Response.json({error:'Monitor operation failed'},{status:500})}
  }
};
