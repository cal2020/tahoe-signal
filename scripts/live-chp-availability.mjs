// Separate source availability from exact incident agreement, clearance and historical coverage.
// Read-only bounded diagnostic: one official XML, at most one mobile request per
// missing center or explicit app-reported presentation conflict, and one KML
// receipt when the app supplied a QuickMap check. No retry or alternate source
// after explicit refusal. Raw ticket IDs stay in memory.
import {pathToFileURL,fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
const centers={TKCC:'Truckee',SACC:'Sacramento',GGCC:'Bay Area',STCC:'Stockton'};
const dispatch='https://media.chp.ca.gov/sa_xml/sa.xml',mobile='https://m.chp.ca.gov/incident.aspx',quickMap='https://quickmap.dot.ca.gov/data/chp-only.kml';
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
function mobileInventory(body){
 const ids=[];let malformed=0;
 for(const match of body.matchAll(/<a\b([^>]*)>/gi)){
  const href=match[1].match(/\bhref\s*=\s*["']?([^"'\s>]+)/i)?.[1]||'';
  if(!/[?&](?:id|log)=/i.test(href)&&!/incident\.aspx\?/i.test(href))continue;
  const id=href.match(/^(?:(?:(?:https:\/\/m\.chp\.ca\.gov)?\/|\.\/)?incident\.aspx)?\?id=(\d{6}[A-Z]{2}\d{4,6})$/i)?.[1]?.toUpperCase();
  if(id)ids.push(id);else malformed++;
 }
 return {ids,malformed};
}
export function mobileCenterRoster(body,center){
 if(typeof body!=='string'||!textOnly(body).includes('Traffic for '+centers[center]))return {state:'unverified',listed:null};
 const {ids,malformed}=mobileInventory(body);
 const mixed=ids.some(id=>id.slice(6,8)!==center.slice(0,2)&&!(center==='SACC'&&id.slice(6,8)==='TK'));
 const explicitEmpty=/<li\b[^>]*>\s*<\/li>/i.test(body)&&/Back to Top/i.test(body)&&!/[?&](?:id|log)=/i.test(body);
 return {state:!mixed&&!malformed&&(ids.length||explicitEmpty)?'listed':'unverified',listed:new Set(ids).size,duplicateLinks:ids.length-new Set(ids).size,malformedLinks:malformed};
}
// Compare the private identity sets, not merely list sizes. No raw IDs,
// names, notes, route or individual incident details leave this function.
function presentationComparison(xml,center,xmlRoster,mobileBody,mobileRoster){
 const scope='All ticket IDs in two official center inventories, retrieved separately; no scoped incident/detail or physical impact verification.';
 if(xmlRoster?.state!=='listed'||mobileRoster?.state!=='listed'||typeof xml!=='string'||typeof mobileBody!=='string')return {state:'unverified',scope};
 const block=[...xml.matchAll(/<Dispatch\s+ID\s*=\s*"([A-Z]{2}CC)"\s*>([\s\S]*?)<\/Dispatch>/g)].find(m=>m[1]===center)?.[2];
 if(block==null)return {state:'unverified',scope};
 const ids=new Set([...block.matchAll(/<Log\s+ID\s*=\s*"(\d{6}[A-Z]{2}\d{4,6})"\s*>/g)].map(m=>m[1])),other=new Set(mobileInventory(mobileBody).ids);
 if(ids.size!==xmlRoster.listed||other.size!==mobileRoster.listed)return {state:'unverified',scope};
 const common=[...ids].filter(id=>other.has(id)).length;
 const xmlOnly=ids.size-common,mobileOnly=other.size-common;
 return {state:xmlOnly||mobileOnly?'rosters-differ':'same-roster',xmlListed:ids.size,mobileListed:other.size,common,xmlOnly,mobileOnly,scope};
}
const safeReceipt=(v)=>v&&typeof v==='object'?Object.fromEntries(['state','status','reason','httpStatus','transportFailure','timeState','timeReason','checkedAt','responseDate','lastModified','ageSeconds','attempts','accessRefused'].filter(k=>['string','number','boolean'].includes(typeof v[k])).map(k=>[k,typeof v[k]==='string'?v[k].slice(0,160):v[k]])):null;
// This audit uses Python's separate XML/HTML parsers, not the production
// QuickMap parser. Only bounded identifier counts leave the process.
export function independentQuickMapInventory(body,dispatchBody=null){
 if(typeof body!=='string'||Buffer.byteLength(body)>3000000)return null;
 const result=spawnSync('python3',[fileURLToPath(new URL('./quickmap-inventory.py',import.meta.url))],{input:body+(typeof dispatchBody==='string'&&Buffer.byteLength(dispatchBody)<=3000000?'\0'+dispatchBody:''),encoding:'utf8',timeout:5000,maxBuffer:4096});
 if(result.status!==0||result.error)return null;
 try{
  const x=JSON.parse(result.stdout),n=v=>Number.isSafeInteger(v)&&v>=0&&v<=5000;
  if(![x.listed,x.recognizedUniqueIdentifiers,x.invalid,x.duplicates,x.bcfsp].every(n)||x.recognizedUniqueIdentifiers+x.invalid+x.duplicates!==x.listed||x.bcfsp>x.recognizedUniqueIdentifiers||x.completeIdentityInventory!==(x.listed>0&&x.invalid===0&&x.duplicates===0))return null;
  return x;
 }catch{return null}
}
const quickMapCounts=v=>{
 const n=x=>Number.isSafeInteger(x)&&x>=0&&x<=5000;
 return v&&['complete','partial'].includes(v.state)&&[v.listed,v.count,v.rejected].every(n)&&v.count+v.rejected===v.listed?{listed:v.listed,count:v.count,rejected:v.rejected}:null;
};
export function compareQuickMapInventory(application,direct,inventory,appFresh,now){
 const scope='Same-publisher identifier inventory counts only; not exact individual ticket details, physical impact, clearance or route passage.';
 const a=quickMapCounts(application),at=Date.parse(application?.lastModified),bt=Date.parse(direct?.lastModified),checked=Date.parse(application?.checkedAt);
 const base={scope,application:a,independent:inventory,applicationIssue:iso(at),independentIssue:iso(bt)};
 if(!appFresh||!a||application?.timeState!=='checked'||!Number.isFinite(checked)||checked>now+60000||now-checked>900000||!Number.isFinite(at)||at>checked+60000||checked-at>900000||direct?.state!=='current'||!Number.isFinite(bt)||!inventory)return {...base,state:'unverified'};
 if(at!==bt)return {...base,state:'different-source-publications'};
 if(!inventory.completeIdentityInventory)return {...base,state:'independent-identity-inventory-incomplete'};
 if(application.state!=='complete'||a.rejected||a.count!==inventory.recognizedUniqueIdentifiers||a.listed!==inventory.listed)return {...base,state:'same-issue-app-inventory-incomplete-or-different'};
 return {...base,state:'same-issue-identifier-counts-match'};
}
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
  const app=await r.json();return {httpStatus:r.status,retrievedAt:app.retrievedAt,coverage:Array.isArray(app.coverage)?app.coverage.filter(c=>Object.hasOwn(centers,c.center)).map(c=>({center:c.center,status:c.status,count:Number.isSafeInteger(c.count)?c.count:null,reason:typeof c.reason==='string'?c.reason.slice(0,160):null,sourceMode:c.sourceMode||null,mobileStatus:c.mobileStatus||null,mobileCheck:safeReceipt(c.mobileCheck),listingConflict:c.listingConflict===true,ticketDisputeCount:Array.isArray(c.ticketDisputes)?c.ticketDisputes.length:null,ticketScopeUnverifiedCount:Array.isArray(c.ticketScopeUnverified)?c.ticketScopeUnverified.length:null})):[],
   dispatchCheck:safeReceipt(app.dispatchCheck),quickMapCheck:app.quickMapCheck?{...safeReceipt(app.quickMapCheck),...quickMapCounts(app.quickMapCheck)}:null,priorCount:Array.isArray(app.priorIncidents)?app.priorIncidents.length:null};
 }catch{return {httpStatus:null}}})();
 const x=await read(dispatch,'application/xml, text/xml'),roster=xmlCenterRoster(x.body),fallback={},app=await appPromise;
 let denied=x.receipt.state==='access-refused';
 const retrieved=Date.parse(app.retrievedAt),initialClock=clock(),appInitiallyFresh=Number.isFinite(retrieved)&&retrieved<=initialClock&&initialClock-retrieved<=600000;
 for(const c of Object.keys(centers)){
  const xmlCurrent=roster[c].state==='listed'&&x.receipt.state==='current';
  const rows=app.coverage?.filter(a=>a.center===c)||[],row=rows.length===1?rows[0]:null;
  const diagnostic=appInitiallyFresh&&row?.status==='partial'&&(row.listingConflict||row.ticketDisputeCount>0||row.ticketScopeUnverifiedCount>0||
   row.reason==='Fresh mobile and dispatch listings differ; unmatched incidents retained'||row.reason==='Same CHP ticket has differing source details; impacts unverified'||row.reason==='Same CHP ticket listed without verified road scope in another presentation');
  if(xmlCurrent&&!diagnostic)continue;
  const purpose=diagnostic&&xmlCurrent?'app-presentation-conflict':'missing-or-unverified-xml';
  if(denied){fallback[c]={state:'paused-after-refusal',purpose};continue}
  const m=await read(mobile+'?DispatchId='+c,'text/html'),mobileRoster=mobileCenterRoster(m.body,c);
  fallback[c]={...m.receipt,roster:mobileRoster,purpose,...(xmlCurrent&&diagnostic?{presentationComparison:presentationComparison(x.body,c,roster[c],m.receipt.state==='current'?m.body:null,mobileRoster)}:{})};
  if(m.receipt.state==='access-refused')denied=true;
 }
 // A direct read is bounded to one KML request; never try after a
 // publisher refusal in this diagnostic or an explicit app-side refusal.
 let map={state:'not-recorded'},inventory=null;
 if(app.quickMapCheck){
  if(denied||refused(app.quickMapCheck.httpStatus)||app.quickMapCheck.accessRefused===true)map={state:'paused-after-refusal'};
  else {
   const q=await read(quickMap,'application/vnd.google-earth.kml+xml, application/xml');map=q.receipt;
   if(map.state==='current')inventory=independentQuickMapInventory(q.body,x.receipt.state==='current'?x.body:null);
  }
 }
 const finished=clock(),appFresh=Number.isFinite(retrieved)&&retrieved<=finished&&finished-retrieved<=600000;
 const results=Object.keys(centers).map(c=>{
  const available=(x.receipt.state==='current'&&roster[c].state==='listed')||(fallback[c]?.state==='current'&&fallback[c]?.roster?.state==='listed');
  const rows=app.coverage?.filter(a=>a.center===c)||[],application=rows.length===1?rows[0]:null;
  return {center:c,independentAvailability:available?'listed':'unverified',application,applicationCurrent:appFresh&&application?.status==='ok'};
 });
 const sourceAvailable=results.filter(x=>x.independentAvailability==='listed').length,appCurrent=results.filter(x=>x.applicationCurrent).length;
 return {status:sourceAvailable===4&&appCurrent===4?'availability-agreement-verified':'availability-incomplete',scope:'Source roster availability and app freshness/coverage only; no exact incident inventory, independent field measurement, closure or passage claim.',startedAt:iso(started),checkedAt:iso(finished),sourceAvailable,appCurrent,total:4,app:{...app,coverage:undefined,appFresh},directXML:{...x.receipt,roster},directMobile:fallback,quickMapInventory:{direct:map,...compareQuickMapInventory(app.quickMapCheck,map,inventory,appFresh,finished)},results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2);if(args.some(x=>x!=='--diagnostic'))throw Error('Unknown argument');
 const result=await checkChpAvailability();console.log(JSON.stringify(result));if((result.status!=='availability-agreement-verified'||result.quickMapInventory.state!=='same-issue-identifier-counts-match')&&!args.includes('--diagnostic'))process.exitCode=1;
}
