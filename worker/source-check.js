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
