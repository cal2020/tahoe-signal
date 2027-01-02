// Separate source availability from exact incident agreement, clearance and historical coverage.
// Read-only bounded diagnostic: one official XML, at most one mobile request per
// missing center, no retry or alternate request after explicit refusal. No raw ticket bodies.
import {pathToFileURL} from 'node:url';
import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
const centers={TKCC:'Truckee',SACC:'Sacramento',GGCC:'Bay Area',STCC:'Stockton'};
const dispatch='https://media.chp.ca.gov/sa_xml/sa.xml',mobile='https://m.chp.ca.gov/incident.aspx';
const refused=s=>[401,403,429,451].includes(s);
const iso=t=>Number.isFinite(t)?new Date(t).toISOString():null;
const textOnly=s=>s.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
export function chpAvailabilityClock(headers,now){
 const date=headers.get('date'),modified=headers.get('last-modified'),age=headers.get('age');
 const d=Date.parse(date),m=Date.parse(modified);
 const out={date:iso(d),lastModified:iso(m),ageSeconds:age!==null&&/^\d+$/.test(age)&&Number.isSafeInteger(+age)?+age:null};
 if((date===null&&modified===null)||(date!==null&&!Number.isFinite(d))||(modified!==null&&!Number.isFinite(m))||age!==null&&out.ageSeconds===null)return {...out,state:'clock-unverified'};
 if([d,m].some(t=>Number.isFinite(t)&&t>now+60000)||Number.isFinite(d)&&Number.isFinite(m)&&m>d+60000)return {...out,state:'clock-unverified'};
 if(out.ageSeconds>900||[d,m].some(t=>Number.isFinite(t)&&now-t>900000))return {...out,state:'stale'};
 return {...out,state:'current'};
}
export function xmlCenterRoster(body){
 const empty=()=>Object.fromEntries(Object.keys(centers).map(c=>[c,{state:'unverified',listed:null}]));
 if(typeof body!=='string'||!/^\s*(?:<\?xml[^>]*\?>\s*)?<State>[\s\S]*<\/State>\s*$/i.test(body)||/<!DOCTYPE|<!ENTITY/i.test(body))return empty();
 const out=empty();
 for(const c of Object.keys(centers)){
  const blocks=[...body.matchAll(/<Dispatch\s+ID\s*=\s*"([A-Z]{2}CC)"\s*>([\s\S]*?)<\/Dispatch>/g)].filter(m=>m[1]===c);
  if(blocks.length!==1)continue;
  const b=blocks[0][2],ids=[...b.matchAll(/<Log\s+ID\s*=\s*"(\d{6}[A-Z]{2}\d{4,6})"\s*>/g)].map(m=>m[1]);
  const opened=(b.match(/<Log\b/gi)||[]).length,closed=(b.match(/<\/Log>/gi)||[]).length;
  out[c]={state:ids.length===opened&&closed===opened&&ids.length===new Set(ids).size?'listed':'unverified',listed:ids.length,duplicateCount:ids.length-new Set(ids).size};
 }
 return out;
}
export function mobileCenterRoster(body,center){
 if(typeof body!=='string'||!textOnly(body).includes('Traffic for '+centers[center]))return {state:'unverified',listed:null};
 const ids=[...body.matchAll(/\bhref\s*=\s*["']?(?:(?:(?:https:\/\/m\.chp\.ca\.gov)?\/|\.\/)?incident\.aspx)?\?id=(\d{6}[A-Z]{2}\d{4,6})(?=["'\s>])/gi)].map(m=>m[1].toUpperCase());
 const mixed=ids.some(id=>id.slice(6,8)!==center.slice(0,2)&&!(center==='SACC'&&id.slice(6,8)==='TK'));
 const explicitEmpty=/<li\b[^>]*>\s*<\/li>/i.test(body)&&/Back to Top/i.test(body)&&!/[?&](?:id|log)=/i.test(body);
 return {state:!mixed&&(ids.length||explicitEmpty)?'listed':'unverified',listed:new Set(ids).size,duplicateLinks:ids.length-new Set(ids).size};
}
const safeReceipt=(v)=>v&&typeof v==='object'?Object.fromEntries(['state','status','reason','httpStatus','transportFailure','timeState','timeReason','checkedAt','responseDate','lastModified','ageSeconds','attempts','accessRefused'].filter(k=>['string','number','boolean'].includes(typeof v[k])).map(k=>[k,typeof v[k]==='string'?v[k].slice(0,160):v[k]])):null;
export async function checkChpAvailability({fetcher=fetch,clock=Date.now,origin=PUBLIC_ORIGIN}={}){
 const started=clock();
 const read=async(url,accept)=>{
  let response=null;const requestedAt=iso(clock());
  try{
   response=await fetcher(url,{headers:{Accept:accept,'Cache-Control':'no-cache'},signal:AbortSignal.timeout(10000),redirect:'error'});
   const at=clock(),receipt={source:url,requestedAt,checkedAt:iso(at),httpStatus:response.status,...chpAvailabilityClock(response.headers,at)};
   if(!response.ok){response.body?.cancel?.().catch(()=>{});return {receipt:{...receipt,state:refused(response.status)?'access-refused':'http-error'}}}
   if(receipt.state!=='current'||Number(response.headers.get('content-length'))>3000000){response.body?.cancel?.().catch(()=>{});return {receipt:{...receipt,state:receipt.state==='current'?'oversize':receipt.state}}}
   const body=await response.text();return body.length<=3000000?{receipt,body}:{receipt:{...receipt,state:'oversize'}};
  }catch(e){return {receipt:{source:url,requestedAt,checkedAt:iso(clock()),httpStatus:response?.status??null,state:/NotAllowedError|SecurityError|denied|blocked|not allowed|forbidden|unauthorized|restricted|EACCES|EPERM/i.test(String(e))?'access-refused':'transport-error'}}}
 };
 const appPromise=(async()=>{try{
  const r=await fetcher(origin+'/api/incidents',{signal:AbortSignal.timeout(25000),headers:{Accept:'application/json','Cache-Control':'no-cache'},redirect:'error'});
  if(!r.ok)return {httpStatus:r.status};
  const app=await r.json();return {httpStatus:r.status,retrievedAt:app.retrievedAt,coverage:Array.isArray(app.coverage)?app.coverage.filter(c=>Object.hasOwn(centers,c.center)).map(c=>({center:c.center,status:c.status,count:Number.isSafeInteger(c.count)?c.count:null,reason:typeof c.reason==='string'?c.reason.slice(0,160):null,sourceMode:c.sourceMode||null,mobileStatus:c.mobileStatus||null,mobileCheck:safeReceipt(c.mobileCheck)})):[],
   dispatchCheck:safeReceipt(app.dispatchCheck),quickMapCheck:safeReceipt(app.quickMapCheck),priorCount:Array.isArray(app.priorIncidents)?app.priorIncidents.length:null};
 }catch{return {httpStatus:null}}})();
 const x=await read(dispatch,'application/xml, text/xml'),roster=xmlCenterRoster(x.body),fallback={};
 let denied=x.receipt.state==='access-refused';
 for(const c of Object.keys(centers)){
  if(roster[c].state==='listed'&&x.receipt.state==='current')continue;
  if(denied){fallback[c]={state:'paused-after-refusal'};continue}
  const m=await read(mobile+'?DispatchId='+c,'text/html');
  fallback[c]={...m.receipt,roster:mobileCenterRoster(m.body,c)};
  if(m.receipt.state==='access-refused')denied=true;
 }
 const app=await appPromise,finished=clock(),retrieved=Date.parse(app.retrievedAt),appFresh=Number.isFinite(retrieved)&&retrieved<=finished&&finished-retrieved<=600000;
 const results=Object.keys(centers).map(c=>{
  const available=(x.receipt.state==='current'&&roster[c].state==='listed')||(fallback[c]?.state==='current'&&fallback[c]?.roster?.state==='listed');
  const rows=app.coverage?.filter(a=>a.center===c)||[],application=rows.length===1?rows[0]:null;
  return {center:c,independentAvailability:available?'listed':'unverified',application,applicationCurrent:appFresh&&application?.status==='ok'};
 });
 const sourceAvailable=results.filter(x=>x.independentAvailability==='listed').length,appCurrent=results.filter(x=>x.applicationCurrent).length;
 return {status:sourceAvailable===4&&appCurrent===4?'availability-agreement-verified':'availability-incomplete',scope:'Source roster availability and app freshness/coverage only; no exact incident inventory, independent field measurement, closure or passage claim.',startedAt:iso(started),checkedAt:iso(finished),sourceAvailable,appCurrent,total:4,app:{...app,coverage:undefined,appFresh},directXML:{...x.receipt,roster},directMobile:fallback,results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2);if(args.some(x=>x!=='--diagnostic'))throw Error('Unknown argument');
 const result=await checkChpAvailability();console.log(JSON.stringify(result));if(result.status!=='availability-agreement-verified'&&!args.includes('--diagnostic'))process.exitCode=1;
}
