// Independent public-list transport. Never substitute the app response for an official list.
const hosts=['www.nvroads.com','prod-nv.ibi511.com'];
const paths=['/List/GetData/RoadConditions','/List/GetData/traffic','/List/GetData/WeatherStations','/List/GetData/MessageSigns'];
const minimumPause=status=>[401,403,429,451].includes(status)?({401:1800000,403:1800000,429:3600000,451:21600000})[status]:0;
// Only the exact publisher, finite observation clock and valid deadline are
// eligible for reuse. A restored receipt is not a new provider observation.
export function normalizeNevadaAuditPause(value,now){
 const checked=Date.parse(value?.checkedAt),retry=Date.parse(value?.retryAt),minimum=minimumPause(value?.httpStatus);
 if(!hosts.includes(value?.host)||!paths.includes(value?.path)||!minimum||!Number.isFinite(checked)||checked>now||!Number.isFinite(retry)||retry<checked+minimum)return null;
 return {host:value.host,path:value.path,httpStatus:value.httpStatus,checkedAt:new Date(checked).toISOString(),retryAt:new Date(retry).toISOString()};
}
export function createNevadaAuditSession(clock=Date.now,{priorDenial=null,pauseStateUnverified=false}={}){
 let denial=normalizeNevadaAuditPause(priorDenial,clock()),freshDenial=false,active=0;const waiting=[];
 const blocked=()=>denial&&clock()<Date.parse(denial.retryAt)?denial:null;
 const deny=(failure,retryAfter)=>{
  const now=clock(),minimum=minimumPause(failure?.httpStatus);
  if(!minimum||!hosts.includes(failure?.host)||!paths.includes(failure?.path))return blocked();
  const value=typeof retryAfter==='string'?retryAfter.trim():'',requested=/^\d+$/.test(value)?now+Number(value)*1000:Date.parse(value);
  const retryAt=new Date(Math.max(now+minimum,Number.isFinite(requested)&&requested<=8640000000000000?requested:0)).toISOString();
  const previous=blocked();freshDenial=true;
  if(previous){if(Date.parse(retryAt)>Date.parse(previous.retryAt))denial={...previous,retryAt};}
  else denial={host:failure.host,path:failure.path,httpStatus:failure.httpStatus,checkedAt:new Date(now).toISOString(),retryAt};
  return denial;
 };
 return {blocked,deny,newDenial:()=>freshDenial,pauseStateUnverified:()=>pauseStateUnverified,run:async task=>{
  if(active>=3)await new Promise(resolve=>waiting.push(resolve));else active++;
  try{return await task()}finally{const next=waiting.shift();if(next)next();else active--}
 }};
}
export function nevadaAuditReader(fetcher,session=createNevadaAuditSession()){
 const failures=[];let publicRequests=0;
 async function read(url){
  const u=new URL(url),list=u.pathname.startsWith('/List/GetData/'),officialList=list&&['www.nvroads.com','prod-nv.ibi511.com'].includes(u.hostname);
  const headers={accept:'application/json','user-agent':'RidgepopAudit/1.0 (https://ridgepop.com)'};
  if(list){
   headers.referer=u.origin+'/roadconditions';
   headers['x-requested-with']='XMLHttpRequest';
  }
  const fail=(reason,extra={})=>{failures.push({host:u.hostname,path:u.pathname,reason,...extra});return null};
  const request=async()=>{
  const blocked=session.blocked();
  if(officialList&&blocked)return fail('provider-access-paused',{blockedHttpStatus:blocked.httpStatus,denialCheckedAt:blocked.checkedAt,retryAt:blocked.retryAt,networkRequested:false});
  if(officialList&&session.pauseStateUnverified())return fail('provider-pause-state-unverified',{networkRequested:false});
  if(officialList)publicRequests++;
  try{
   const response=await fetcher(url,{headers,signal:AbortSignal.timeout(25000)});
   if(!response.ok){
    if(officialList&&[401,403,429,451].includes(response.status))session.deny({host:u.hostname,path:u.pathname,httpStatus:response.status},response.headers?.get?.('Retry-After'));
    return fail('http-'+(response.status||'unknown'));
   }
   try{return await response.json()}catch{return fail('invalid-json')}
  }catch(e){return fail(e?.name==='TimeoutError'?'timeout':'transport')}
  };
  return officialList?session.run(request):request();
 }
 async function list(kind,query,host){
  const rows=[],ids=new Set(),path='/List/GetData/'+kind;
  let total=null;
  // The complete statewide message-sign directory is larger than six pages.
  // Cap this independently requested inventory at 1,200 records.
  const limit=kind==='MessageSigns'&&query===''?12:6;
  for(let page=1;page<=limit;page++){
   const u=new URL('https://'+host+path);
   u.searchParams.set('query',JSON.stringify({columns:[],order:[],start:rows.length,length:100,search:{value:query}}));
   u.searchParams.set('lang','en');
   const fail=reason=>{failures.push({host,path,page,reason});return null};
   const d=await read(u);
   if(d===null)return null;
   if(!Number.isSafeInteger(d?.recordsFiltered)||d.recordsFiltered<0||!Array.isArray(d.data))return fail('invalid-page');
   if(total!==null&&total!==d.recordsFiltered)return fail('count-changed');
   total=d.recordsFiltered;
   for(const r of d.data){
    const id=String(kind==='WeatherStations'?r?.DT_RowId:r?.id??r?.DT_RowId);
    if(!/^\d+$/.test(id))return fail('invalid-id');
    if(ids.has(id))return fail('duplicate-id');
    ids.add(id);rows.push(r);
   }
   if(rows.length===total)return rows;
   if(!d.data.length||rows.length>total)return fail('page-count-mismatch');
  }
  failures.push({host,path,reason:'page-limit'});return null;
 }
 async function official(kind,query){
  for(const host of ['www.nvroads.com','prod-nv.ibi511.com']){
   const rows=await list(kind,query,host);
   if(rows!==null)return {rows,host};
   if(session.blocked()||session.pauseStateUnverified())break;
  }
  return {rows:null,host:null};
 }
 return {read,official,failures,blocked:session.blocked,publicRequests:()=>publicRequests};
}
