// Independent pavement fetch qualification. A refusal applies to a publisher,
// not just one encoding or query. Sequential per-publisher reads make a
// newly observed refusal visible before the next queued request.
const providers=['direct','iem','madis'];
const minimum=status=>({401:1800000,403:1800000,429:3600000,451:21600000})[status]||0;
export function pavementProvider(input){
 try{
  const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(u.protocol!=='https:'||u.username||u.password)return null;
  if(u.hostname==='cwwp2.dot.ca.gov'&&/^\/data\/d(?:3|10)\/rwis\//.test(u.pathname))return 'direct';
  if(u.hostname==='mesonet.agron.iastate.edu'&&['/api/1/currents.json','/cgi-bin/request/rwis.py'].includes(u.pathname))return 'iem';
  if(u.hostname==='madis-data.ncep.noaa.gov'&&u.pathname==='/madisPublic/cgi-bin/madisXmlPublicDir')return 'madis';
 }catch{}
 return null;
}
export function normalizePavementPause(value,now){
 const checked=Date.parse(value?.checkedAt),retry=Date.parse(value?.retryAt);
 if(!providers.includes(value?.provider)||pavementProvider(value?.source)!==value.provider||!minimum(value.httpStatus)||!Number.isFinite(checked)||!Number.isFinite(retry)||checked>now||retry<checked+minimum(value.httpStatus)||new Date(checked).toISOString()!==value.checkedAt||new Date(retry).toISOString()!==value.retryAt)return null;
 const u=new URL(value.source);
 return {provider:value.provider,source:u.origin+u.pathname,httpStatus:value.httpStatus,checkedAt:value.checkedAt,retryAt:value.retryAt};
}
export function createPavementAuditSession(clock=Date.now,{priorDenials=[],pauseStateUnverified=false}={}){
 const receipts=new Map(),uncertain=new Set(pauseStateUnverified?providers:[]),queues=new Map();
 let changed=false;
 const active=provider=>{const r=receipts.get(provider);return r&&clock()<Date.parse(r.retryAt)?r:null};
 const ingest=(value,provider,initial=false)=>{
  const receipt=normalizePavementPause(value,clock());
  if(!receipt||receipt.provider!==provider){if(providers.includes(provider))uncertain.add(provider);else providers.forEach(p=>uncertain.add(p));return false}
  const old=receipts.get(provider);
  if(!old||Date.parse(receipt.retryAt)>Date.parse(old.retryAt)){receipts.set(provider,receipt);if(!initial)changed=true}
  return true;
 };
 if(!Array.isArray(priorDenials))providers.forEach(p=>uncertain.add(p));
 else for(const r of priorDenials)ingest(r,r?.provider,true);
 const restriction=provider=>{
  const r=active(provider);
  return r?{state:'provider-suppressed',requested:false,blockedHttpStatus:r.httpStatus,denialCheckedAt:r.checkedAt,retryAt:r.retryAt}:uncertain.has(provider)?{state:'provider-pause-unverified',requested:false}:null;
 };
 function observeApp(app){
  for(const p of providers)if(app?.pauseStorage?.[p]==='unverified')uncertain.add(p);
  const direct=app?.directSourceAccess;
  if(minimum(direct?.httpStatus)){
   const source=direct.host==='cwwp2.dot.ca.gov'&&[3,10].includes(direct.district)?'https://cwwp2.dot.ca.gov/data/d'+direct.district+'/rwis/':null;
   ingest({...direct,provider:'direct',source},'direct');
  }
  for(const [key,provider] of [['backup','iem'],['currentMirror','iem'],['madis','madis']]){
   for(const c of [...(Array.isArray(app?.[key]?.checks)?app[key].checks:[]),app?.[key]?.browserCheck].filter(Boolean)){
    if(c.state==='provider-pause-unverified')uncertain.add(provider);
    if(minimum(c.httpStatus))ingest({...c,provider,source:c.deniedSource||c.url},provider);
   }
  }
 }
 function wrap(fetcher){
  return async (input,options={})=>{
   const provider=pavementProvider(input);
   if(!provider)return fetcher(input,options);
   const previous=queues.get(provider)||Promise.resolve();
   const turn=previous.catch(()=>{}).then(async()=>{
    const blocked=restriction(provider);
    if(blocked){const error=Error('Pavement publisher read deferred');error.auditPause=blocked;throw error}
    const response=await fetcher(input,options);
    if(minimum(response.status)){
     const now=clock(),value=response.headers?.get?.('Retry-After')?.trim()||'',requested=/^\d+$/.test(value)?now+Number(value)*1000:Date.parse(value);
     const retry=Math.max(now+minimum(response.status),Number.isFinite(requested)&&requested<=8640000000000000?requested:0);
     const source=typeof input==='string'||input instanceof URL?String(input):input.url;
     ingest({provider,source,httpStatus:response.status,checkedAt:new Date(now).toISOString(),retryAt:new Date(retry).toISOString()},provider);
    }
    return response;
   });
   queues.set(provider,turn.then(()=>{},()=>{}));
   return turn;
  };
 }
 return {wrap,observeApp,restriction,changed:()=>changed,receipts:()=>[...receipts.values()].sort((a,b)=>a.provider.localeCompare(b.provider)),unverified:()=>[...uncertain].sort()};
}
