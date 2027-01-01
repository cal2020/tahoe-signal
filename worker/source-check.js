// Only expose bounded, controlled transport classifications. Never publish
// arbitrary exception text (it may contain URLs, credentials or request data).
export function sourceTransportFailure(error){
 const message=String(error?.message||'');
 const status=message.match(/^(?:Source returned|HTTP) ([45]\d{2})$/);
 if(status)return {transportFailure:'http-status',httpStatus:Number(status[1])};
 if(error?.name==='TimeoutError'||/^timeout$/i.test(message))return {transportFailure:'timeout'};
 if(error?.name==='AbortError')return {transportFailure:'aborted'};
 return {transportFailure:'network-error'};
}

// The official Mt. Rose WordPress responses can take longer than the other
// resorts even when they contain current, valid reports. Keep one shared
// per-source budget per sweep, with time for the first response and a short
// retry, below the foreground 25-second deadline. Other sources keep their
// existing budgets. No time or content is inferred from an expired attempt.
const roseReportURLs=new Set(['https://skirose.com/feed/snow-report-xml','https://skirose.com/snow-report/']);
export function roseReportTransport(load,defaultTimeout){
 const attempts=new Map();
 return url=>{
  if(!roseReportURLs.has(url))return load(url,defaultTimeout);
  const n=(attempts.get(url)||0)+1;attempts.set(url,n);
  if(n>2)throw Error('Mt. Rose report attempt budget exhausted');
  return load(url,n===1?18000:4000);
 };
}

// One short, bounded raw-report lease for the same official resort resource.
// Consumers get the real response observation clock, never the time at which
// another consumer reused the bytes. No failed or expired read is made current.
const sharedResortFailureReceipt=Symbol("resort source failure receipt");
export function createSharedResortReader(load,{now=Date.now,ttl=30000,failureTtl=2000,maxEntries=8,retryLoad=null}={}){
 const entries=new Map();
 return function read(url){
  const instant=now(),existing=entries.get(url);
  if(existing&&(existing.pending||existing.expires>instant))return existing.promise;
  if(existing)entries.delete(url);
  for(const [key,e] of entries)if(!e.pending&&e.expires<=instant)entries.delete(key);
  // Keep the cache bounded without evicting an in-flight source read.
  if(entries.size>=maxEntries){const key=[...entries].find(([,e])=>!e.pending)?.[0];if(key!==undefined)entries.delete(key)}
  const entry={pending:true,expires:Infinity,promise:null};
  let retry=null;
  entry.promise=Promise.resolve().then(()=>load(url)).catch(error=>{
   const {httpStatus}=sourceTransportFailure(error);
   // Only retry a transient server reply on the same URL, with the caller's
   // shorter timeout. Authentication, rate-limit, invalid bodies, timeouts
   // and other failures retain their original classification.
   if(!retryLoad||![502,503,504,520].includes(httpStatus))throw error;
   retry={attempts:2,initialHttpStatus:httpStatus,recovered:false};
   return Promise.resolve().then(()=>retryLoad(url)).then(text=>{retry.recovered=true;return text});
  }).then(text=>{
   if(typeof text!=='string')throw Error('Invalid resort response');
   const observedAt=new Date(now()).toISOString();
   entry.expires=now()+ttl;
   return {text,observedAt,...(retry?{retry}:{})};
  }).catch(error=>{
   entry.expires=now()+failureTtl;
   // Preserve the failed request clock even when another consumer joins/reuses it.
   const failure=Error("Resort source unavailable");failure[sharedResortFailureReceipt]={state:"source-unavailable",checkedAt:new Date(now()).toISOString(),...sourceTransportFailure(error),...(retry?{retry:{...retry,recovered:false}}:{})};throw failure;
  }).finally(()=>{entry.pending=false});
  if(entries.size<maxEntries)entries.set(url,entry);
  return entry.promise;
 };
}

// A transport failure is not a successful report with zero lifts. Preserve
// parse/identity/timestamp errors separately, and never emit raw source URLs
// (a resort feed configuration can contain a public access token).
export async function readResortReport(read,parse,clock=Date.now){
 let receipt;
 try{
  const raw=await read();
  receipt=typeof raw==='string'?{text:raw,observedAt:new Date(clock()).toISOString()}:raw;
  if(typeof receipt?.text!=='string'||!Number.isFinite(Date.parse(receipt.observedAt)))throw Error('Invalid source receipt');
 }catch(error){return {ok:false,check:error?.[sharedResortFailureReceipt]||{state:'source-unavailable',checkedAt:new Date(clock()).toISOString(),...sourceTransportFailure(error)}}}
 try{
  const report=parse(receipt.text);
  return {ok:true,report,observedAt:receipt.observedAt,check:{state:'report-read',checkedAt:receipt.observedAt,...(receipt.retry?{retry:receipt.retry}:{})}};
 }catch{return {ok:false,check:{state:'report-invalid',checkedAt:receipt.observedAt,...(receipt.retry?{retry:receipt.retry}:{})}}}
}
