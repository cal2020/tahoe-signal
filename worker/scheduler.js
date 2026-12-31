// The existing service credential authorizes only server-to-server operations.
// Neither the scheduler nor the relay creates a signed-in visitor identity.
const SCHEDULER_SITE_ORIGIN='https://tahoe-signal.escape4242.chatgpt.site';
const EMAIL_RELAY_ORIGIN='https://tahoe-signal-monitor.registration-f01.workers.dev';
const RELAY_BODY_BYTES=2200000;
const relayConfigurationCache=new Map();
const serviceJSON=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
// Older Worker compatibility dates reject redirect:"error" before any I/O.
// Manual works on both runtimes; never follow or forward credentials to Location.
async function schedulerFetch(url,init){
 const response=await fetch(url,{...init,redirect:'manual'});
 if(response.status>=300&&response.status<400){try{await response.body?.cancel()}catch{}throw Object.assign(Error('Authenticated endpoint redirect rejected'),{relayCode:'redirect_rejected',relayStatus:response.status})}
 return response;
}
export function monitorServiceAuthorized(request,env){
 const secret=env.MONITOR_SERVICE_TOKEN;if(typeof secret!=='string'||!secret)return false;
 const expected='Bearer '+secret,received=request.headers.get('Authorization')||'';let difference=expected.length^received.length;
 for(let i=0;i<Math.max(expected.length,received.length);i++)difference|=(expected.charCodeAt(i)||0)^(received.charCodeAt(i)||0);
 return difference===0;
}
function relayOrigin(env){
 const value=env.EMAIL_RELAY_URL||env.BACKGROUND_MONITOR_URL;if(!value)return null;
 let url;try{url=new URL(value)}catch{return null}
 if(url.origin!==EMAIL_RELAY_ORIGIN||url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!['','/'].includes(url.pathname)||url.origin===SCHEDULER_SITE_ORIGIN)return null;
 return url.origin;
}
export function emailTransportConfigured(env){return !!(env.ALERT_FROM_EMAIL&&env.ALERT_TO_EMAIL&&(env.RESEND_API_KEY||(env.EMAIL_RELAY_CONFIGURED===true&&env.MONITOR_SERVICE_TOKEN&&relayOrigin(env))))}
export function emailDeliveryReady(env){return emailTransportConfigured(env)&&(!(env.MAIL_LEDGER_REQUIRED===true||(!env.RESEND_API_KEY&&env.EMAIL_RELAY_CONFIGURED===true))||env.MAIL_LEDGER_VERIFIED===true)}
export async function resolveRelayConfiguration(env){
 if(env.RESEND_API_KEY)return {...env,EMAIL_RELAY_DIAGNOSTIC:{code:'direct_provider',status:null}};
 const origin=relayOrigin(env);if(!origin||!env.MONITOR_SERVICE_TOKEN)return {...env,EMAIL_RELAY_DIAGNOSTIC:{code:!origin?'relay_not_configured':'service_token_missing',status:null}};
 const cached=relayConfigurationCache.get(origin);let promise;
 if(cached&&cached.token===env.MONITOR_SERVICE_TOKEN&&cached.expires>Date.now())promise=cached.promise;
 else{
  promise=(async()=>{
   let response;try{response=await schedulerFetch(origin+'/api/monitor/email-config',{headers:{Authorization:'Bearer '+env.MONITOR_SERVICE_TOKEN},redirect:'manual',signal:AbortSignal.timeout(10000)})}catch(error){if(error?.relayCode==='redirect_rejected')throw error;throw Object.assign(Error('Email relay request failed'),{relayCode:['AbortError','TimeoutError'].includes(error?.name)?'timeout':'network_error'})}
   const status=Number.isInteger(response.status)&&response.status>=100&&response.status<=599?response.status:null;
   if(!response.ok)throw Object.assign(Error('Email relay configuration unavailable'),{relayCode:'http_error',relayStatus:status});
   let data;try{data=await response.json()}catch{throw Object.assign(Error('Invalid email relay response'),{relayCode:'invalid_response',relayStatus:status})}
   if(data?.configured!==true||typeof data.from!=='string'||typeof data.to!=='string'||!data.from||!/^\S+@\S+\.\S+$/.test(data.to))throw Object.assign(Error('Email relay sender is not configured'),{relayCode:'sender_not_configured',relayStatus:status});
   return {ALERT_FROM_EMAIL:data.from,ALERT_TO_EMAIL:data.to,EMAIL_RELAY_CONFIGURED:true,EMAIL_RELAY_URL:origin,EMAIL_RELAY_DIAGNOSTIC:{code:'ok',status}};
  })();
  const entry={token:env.MONITOR_SERVICE_TOKEN,expires:Date.now()+60000,promise};relayConfigurationCache.set(origin,entry);if(relayConfigurationCache.size>8)relayConfigurationCache.delete(relayConfigurationCache.keys().next().value);promise.catch(()=>{if(relayConfigurationCache.get(origin)===entry)relayConfigurationCache.delete(origin)});
 }
 try{return {...env,...await promise}}catch(error){const code=['http_error','invalid_response','sender_not_configured','network_error','timeout','redirect_rejected'].includes(error?.relayCode)?error.relayCode:'network_error';return {...env,EMAIL_RELAY_CONFIGURED:false,EMAIL_RELAY_URL:origin,EMAIL_RELAY_DIAGNOSTIC:{code,status:Number.isInteger(error?.relayStatus)&&error.relayStatus>=100&&error.relayStatus<=599?error.relayStatus:null}}};
}
export async function sendAlertTransport(env,id,payload){
 if(env.RESEND_API_KEY)return schedulerFetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'tahoe-alert/'+id},body:JSON.stringify(payload),redirect:'manual',signal:AbortSignal.timeout(10000)});
 const origin=relayOrigin(env);if(!origin||!env.MONITOR_SERVICE_TOKEN||env.EMAIL_RELAY_CONFIGURED!==true||env.MAIL_LEDGER_VERIFIED!==true)throw Error('Verified email relay is not ready');
 return schedulerFetch(origin+'/api/monitor/email-relay',{method:'POST',headers:{Authorization:'Bearer '+env.MONITOR_SERVICE_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({id,payload}),redirect:'manual',signal:AbortSignal.timeout(15000)});
}
export async function handleEmailRelay(request,env){
 if(!monitorServiceAuthorized(request,env))return serviceJSON({error:'Unauthorized'},401);
 const url=new URL(request.url);
 if(url.pathname==='/api/monitor/email-config'){
  if(request.method!=='GET')return serviceJSON({error:'Method not allowed'},405);
  const configured=!!(env.RESEND_API_KEY&&env.ALERT_FROM_EMAIL&&env.ALERT_TO_EMAIL);
  return serviceJSON({configured,...(configured?{from:env.ALERT_FROM_EMAIL,to:env.ALERT_TO_EMAIL}:{})});
 }
 if(url.pathname!=='/api/monitor/email-relay')return serviceJSON({error:'Not found'},404);
 if(request.method!=='POST')return serviceJSON({error:'Method not allowed'},405);
 if(!env.RESEND_API_KEY||!env.ALERT_FROM_EMAIL)return serviceJSON({error:'Email provider is not configured'},503);
 if(request.headers.has('Origin'))return serviceJSON({error:'Browser-origin relay requests are denied'},403);
 if(Number(request.headers.get('Content-Length')||0)>RELAY_BODY_BYTES)return serviceJSON({error:'Payload exceeds relay limit'},413);
 let body;try{
  const reader=request.body?.getReader(),chunks=[];let bytes=0;
  if(reader)while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>RELAY_BODY_BYTES){await reader.cancel();return serviceJSON({error:'Payload exceeds relay limit'},413)}chunks.push(part.value)}
  const content=new Uint8Array(bytes);let offset=0;for(const chunk of chunks){content.set(chunk,offset);offset+=chunk.byteLength}body=JSON.parse(new TextDecoder().decode(content));
 }catch{return serviceJSON({error:'Invalid payload'},400)}
 const p=body?.payload;
 if(!/^[A-Za-z0-9_-]{1,200}$/.test(body?.id||'')||!p||Array.isArray(p)||Object.keys(p).some(k=>!['from','to','subject','text'].includes(k))||p.from!==env.ALERT_FROM_EMAIL||!Array.isArray(p.to)||p.to.length!==1||typeof p.to[0]!=='string'||p.to[0].length>254||!/^\S+@\S+\.\S+$/.test(p.to[0])||typeof p.subject!=='string'||!p.subject||p.subject.length>998||/[\r\n]/.test(p.subject)||typeof p.text!=='string'||!p.text)return serviceJSON({error:'Invalid plain-text alert payload'},400);
 try{
  // Forward once. An uncertain result is retried by the durable Site outbox,
  // retaining its frozen payload and the original provider idempotency key.
  const response=await schedulerFetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'tahoe-alert/'+body.id},body:JSON.stringify(p),redirect:'manual',signal:AbortSignal.timeout(10000)}),data=await response.json().catch(()=>({}));
  if(response.ok&&typeof data.id==='string'&&data.id)return serviceJSON({id:data.id},response.status);
  return serviceJSON({error:'Email provider returned '+response.status},response.ok?502:response.status);
 }catch{return serviceJSON({error:'Email provider result uncertain'},502)}
}
export async function runStatelessSchedule(env){
 let target;try{target=new URL(env.SITE_MONITOR_URL||'')}catch{throw Error('Site scheduler target is not configured')}
 if(target.origin!==SCHEDULER_SITE_ORIGIN||!['','/'].includes(target.pathname)||target.search||target.hash||target.username||target.password||!env.MONITOR_SERVICE_TOKEN)throw Error('Site scheduler target is not configured');
 const response=await schedulerFetch(target.origin+'/api/monitor/scheduled',{method:'POST',headers:{Authorization:'Bearer '+env.MONITOR_SERVICE_TOKEN,'Content-Type':'application/json'},body:'{}',redirect:'manual',signal:AbortSignal.timeout(90000)});
 const data=await response.json().catch(()=>null);if(!response.ok||!data||!['ok','partial','already_running','recently_checked','paused'].includes(data.state))throw Error('Protected Site scheduled check failed');return data;
}
export async function handleSiteScheduled(request,env,runLocal){
 if(request.method!=='POST')return serviceJSON({error:'Method not allowed'},405);
 if(!monitorServiceAuthorized(request,env))return serviceJSON({error:'Unauthorized'},401);
 if(request.headers.has('Origin'))return serviceJSON({error:'Browser-origin scheduler requests are denied'},403);
 if(!env.DB)return serviceJSON({error:'Managed archive database is not connected'},503);
 try{
  const configured=await resolveRelayConfiguration(env),origin=relayOrigin(configured);
  // Clear the legacy proxy target before invoking the local writer. Its origin
  // remains available only as the explicit email transport, preventing recursion.
  const local={...configured,BACKGROUND_MONITOR_URL:'',EMAIL_RELAY_URL:origin||undefined,MAIL_LEDGER_REQUIRED:true,MONITOR_TRIGGER:'scheduled',MONITOR_ENGINE:'sites-managed'};
  return serviceJSON(await runLocal(local));
 }catch{return serviceJSON({error:'Protected Site scheduled check failed'},503)}
}

// A failed road/archive cycle must never retry delivery or suppress independent
// weather, snow and operations coverage if their sources/storage still work.
// Preserve the scheduler's original failure response; skip deliberate pause or
// duplicate/in-progress invocations. Evidence is never an alert trigger.
export async function runScheduledSourceChecks(runRoads,runPush,readEvidence){
 let result,failed=false,roadError;
 try{result=await runRoads()}catch(error){failed=true;roadError=error}
 const accepted=!failed&&['ok','partial'].includes(result?.state);
 if(accepted){
  try{result.push=await runPush()}catch{result.push={state:'failed'}}
 }
 if(accepted||failed){
  let evidence;try{evidence=await readEvidence()}catch{evidence={sourceChecks:{state:'unavailable'}}}
  if(accepted&&evidence&&typeof evidence==='object')Object.assign(result,evidence);
 }
 if(failed)throw roadError;
 return result;
}
