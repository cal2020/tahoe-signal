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

// One complete Rose source receipt, shared before any parsing. Both the
// XML and HTML have their own independent two-attempt budget and result.
// Older raw-reader integrations can still supply strings; a managed reader
// returns an already completed receipt, so consumers do not retry it again.
export async function readRoseSourceReceipt(fetchText,source,clock=Date.now){
 for(let attempts=1;attempts<=2;attempts++){
  try{
   const body=await fetchText(source);
   if(body&&typeof body==='object'&&typeof body.ok==='boolean'&&Number.isFinite(Date.parse(body.checkedAt))&&[1,2].includes(body.attempts))return body;
   const at=new Date(clock()).toISOString();
   return {ok:true,text:body,observedAt:at,checkedAt:at,attempts};
  }catch(error){
   const failure=sourceTransportFailure(error);
   if(attempts===2||/\b4\d\d\b/.test(String(error?.message)))return {ok:false,checkedAt:new Date(clock()).toISOString(),attempts,...failure};
  }
 }
}
// Only these two known public URLs are shared; no arbitrary source is cached.
// Hold a completed failure briefly too, preventing overlapping endpoints
// from multiplying retry budgets. The original receipt clock and attempt
// count are immutable. This is an isolate-local lease, not global coverage.
export function createSharedRoseReader(load,{clock=Date.now,ttl=15000,refreshFloor=5000,failureTtl=5000,rejectionTtl=60000}={}){
 const entries=new Map();
 return function read(url,{refresh=false}={}){
  if(!roseReportURLs.has(url))throw Error('Unknown Mt. Rose report URL');
  const now=clock(),prior=entries.get(url);
  const replaceSuccess=refresh&&prior?.success&&now-prior.completedAt>=refreshFloor;
  if(prior&&(prior.pending||prior.expires>now&&now>=prior.completedAt&&!replaceSuccess))return prior.promise;
  const entry={pending:true,expires:Infinity,promise:null};
  const transport=roseReportTransport(load,7000);
  entry.promise=readRoseSourceReceipt(transport,url,clock).then(receipt=>{
   entry.completedAt=Date.parse(receipt.checkedAt);entry.success=receipt.ok;
   const pause=({401:1800000,403:1800000,429:3600000,451:21600000})[receipt.httpStatus]||0;
   entry.expires=entry.completedAt+(receipt.ok?ttl:receipt.httpStatus>=400&&receipt.httpStatus<500?Math.max(rejectionTtl,pause):failureTtl);
   return Object.freeze(receipt);
  }).finally(()=>{entry.pending=false});
  entries.set(url,entry);
  return entry.promise;
 };
}

// HTTP cache clocks are transport diagnostics, never a resort publication
// timestamp. Only bounded numeric/date/directive fields are retained.
export function resortCacheReceipt(value){
 const out={};
 for(const key of ['responseDate','lastModified'])if(typeof value?.[key]==='string'&&Number.isFinite(Date.parse(value[key])))out[key]=new Date(Date.parse(value[key])).toISOString();
 for(const key of ['ageSeconds','maxAgeSeconds','sharedMaxAgeSeconds'])if(Number.isSafeInteger(value?.[key])&&value[key]>=0&&value[key]<=315360000)out[key]=value[key];
 for(const key of ['noCache','noStore','mustRevalidate'])if(value?.[key]===true)out[key]=true;
 const vary=['accept','accept-encoding','accept-language','user-agent','*'].filter(k=>Array.isArray(value?.vary)&&value.vary.includes(k));
 if(vary.length)out.vary=vary;
 return Object.keys(out).length?out:null;
}
export function resortResponseCache(headers){
 const get=k=>headers?.get?.(k)??null;
 const max=get('cache-control')||'',seconds=v=>typeof v==='string'&&/^\d{1,10}$/.test(v.trim())?Number(v):null;
 const directive=k=>max.split(',').map(s=>s.trim()).find(s=>s.toLowerCase().startsWith(k+'='))?.split('=')[1]?.replace(/^"|"$/g,'');
 const has=k=>max.split(',').some(s=>s.trim().toLowerCase()===k);
 return resortCacheReceipt({responseDate:get('date'),lastModified:get('last-modified'),ageSeconds:seconds(get('age')),maxAgeSeconds:seconds(directive('max-age')),sharedMaxAgeSeconds:seconds(directive('s-maxage')),noCache:has('no-cache'),noStore:has('no-store'),mustRevalidate:has('must-revalidate'),vary:(get('vary')||'').toLowerCase().split(',').map(s=>s.trim())});
}

// One short, bounded raw-report lease for the same official resort resource.
// Consumers get the real response observation clock, never the time at which
// another consumer reused the bytes. No failed or expired read is made current.
const sharedResortFailureReceipt=Symbol("resort source failure receipt");
export function createSharedResortReader(load,{now=Date.now,ttl=30000,refreshFloor=5000,failureTtl=2000,maxEntries=8,retryLoad=null}={}){
 const entries=new Map();
 return function read(url,{refresh=false,repair=false}={}){
  const instant=now(),existing=entries.get(url);
  // Explicit refresh can retire only a successful lease after a short minimum
  // interval. A known rollback can request one immediate repair per lease.
  // Neither path retires an in-flight or failed receipt.
  const replaceSuccess=existing?.success&&(refresh&&instant-existing.completedAt>=refreshFloor||repair&&!existing.repair);
  if(existing&&(existing.pending||existing.expires>instant&&!replaceSuccess))return existing.promise;
  if(existing)entries.delete(url);
  for(const [key,e] of entries)if(!e.pending&&e.expires<=instant)entries.delete(key);
  // Keep the cache bounded without evicting an in-flight source read.
  if(entries.size>=maxEntries){const key=[...entries].find(([,e])=>!e.pending&&e.success)?.[0];if(key!==undefined)entries.delete(key);else return Promise.reject(Error('Resort source reader capacity unavailable'))}
  const entry={pending:true,expires:Infinity,promise:null,repair};
  let retry=null;
  entry.promise=Promise.resolve().then(()=>load(url)).catch(error=>{
   const {httpStatus}=sourceTransportFailure(error);
   // Only retry a transient server reply on the same URL, with the caller's
   // shorter timeout. Authentication, rate-limit, invalid bodies, timeouts
   // and other failures retain their original classification.
   if(!retryLoad||![502,503,504,520].includes(httpStatus))throw error;
   retry={attempts:2,initialHttpStatus:httpStatus,recovered:false};
   return Promise.resolve().then(()=>retryLoad(url)).then(text=>{retry.recovered=true;return text});
  }).then(raw=>{
   const text=typeof raw==='string'?raw:raw?.text,responseCache=resortCacheReceipt(raw?.responseCache);
   if(typeof text!=='string')throw Error('Invalid resort response');
   entry.completedAt=now();entry.success=true;
   const observedAt=new Date(entry.completedAt).toISOString();
   entry.expires=entry.completedAt+ttl;
   return {text,observedAt,...(responseCache?{responseCache}:{}),...(retry?{retry}:{})};
  }).catch(error=>{
   const failure=sourceTransportFailure(error),pause=({401:1800000,403:1800000,429:3600000,451:21600000})[failure.httpStatus]||0;
   entry.completedAt=now();entry.success=false;entry.expires=entry.completedAt+Math.max(failureTtl,pause);
   // Preserve the failed request clock even when another consumer joins/reuses it.
   const denied=Error("Resort source unavailable");denied[sharedResortFailureReceipt]={state:"source-unavailable",checkedAt:new Date(entry.completedAt).toISOString(),...failure,...(retry?{retry:{...retry,recovered:false}}:{})};throw denied;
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
  const report=parse(receipt.text),responseCache=resortCacheReceipt(receipt.responseCache);
  return {ok:true,report,observedAt:receipt.observedAt,check:{state:'report-read',checkedAt:receipt.observedAt,...(responseCache?{responseCache}:{}),...(receipt.retry?{retry:receipt.retry}:{})}};
 }catch{const responseCache=resortCacheReceipt(receipt.responseCache);return {ok:false,check:{state:'report-invalid',checkedAt:receipt.observedAt,...(responseCache?{responseCache}:{}),...(receipt.retry?{retry:receipt.retry}:{})}}}
}
