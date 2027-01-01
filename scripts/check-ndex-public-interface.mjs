// Public source discovery, not a restriction or coverage check. One read of
// NDOT's documented distribution landing page. Never submit forms, follow
// authentication, run publisher code, guess endpoints, or retry denial.
import {pathToFileURL} from 'node:url';
const source='https://colondexsrv.its.nv.gov/WAZE/';
const decode=s=>String(s||'').replace(/&(?:amp|quot|apos|#39|#34);/gi,x=>({'&amp;':'&','&quot;':'"','&apos;':"'",'&#39;':"'",'&#34;':'"'})[x.toLowerCase()]||x);
const strip=s=>decode(String(s||'').replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ').trim().slice(0,140);
function attrs(tag){
 const a={};for(const m of tag.matchAll(/\b([a-z][a-z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi))a[m[1].toLowerCase()]=decode(m[2]??m[3]??m[4]);return a;
}
// Only public literal navigation destinations from explicitly visible
// controls, no hidden inputs or forms, no script execution or secret URLs.
function destination(raw){
 try{
  if(!raw||!/^(?:https:\/\/|\.?\.?\/|[a-z0-9_-])/i.test(raw)||/[\s\\?#&]/.test(raw))return null;
  const p=new URL(raw,source);if(p.origin!==new URL(source).origin||p.username||p.password||!/^\/WAZE\/[a-z0-9_./-]+$/i.test(p.pathname)||/login|auth|token|admin|password|private|secret/i.test(p.pathname))return null;
  return p.href;
 }catch{return null}
}
export function inspectNDEXPage(html){
 if(typeof html!=='string'||html.length>2000000)return {status:'ndex-page-unverified',controls:[]};
 const visible=html.replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
 if(!/Nevada Data Exchange/i.test(visible)||!/Waze/i.test(visible)||!/Nevada Department of Transportation|NDOT/i.test(visible))return {status:'ndex-page-unverified',controls:[]};
 const controls=[];
 for(const m of visible.matchAll(/<a\b[^>]*>[\s\S]*?<\/a\s*>|<button\b[^>]*>[\s\S]*?<\/button\s*>|<input\b[^>]*>/gi)){
  const open=m[0].match(/^<[^>]+>/)?.[0],a=attrs(open||''),tag=open?.match(/^<([a-z]+)/i)?.[1]?.toLowerCase();
  if(a.hidden!==undefined||/display\s*:\s*none|visibility\s*:\s*hidden/i.test(a.style||'')||tag==='input'&&!/^(?:button|submit)$/i.test(a.type||''))continue;
  const label=strip(tag==='input'?a.value:m[0]);if(!label||!/json|xml|data|feed|incident|closure|condition/i.test(label))continue;
  const js=a.onclick||'',literal=js.match(/(?:window\.open\(\s*|(?:window\.)?location(?:\.href)?\s*=\s*)['"]([^'"]+)['"]/i)?.[1];
  const target=destination(tag==='a'?a.href:literal);
  controls.push({label,kind:tag,type:a.type||null,publicGet:target??null,requiresInteraction:!target});
 }
 return {status:controls.length?'ndex-public-controls-observed':'ndex-public-page-observed',controls};
}
export async function checkNDEXPublicInterface({fetcher=fetch,clock=Date.now}={}){
 const result={source,scope:'Public NDOT NDEX/Waze landing-page discovery only. No partner-feed requests, roadway observations, coverage or clearance claims.'};
 let r;try{r=await fetcher(source,{method:'GET',cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(15000),headers:{'User-Agent':'Ridgepop source audit (https://ridgepop.com)','Accept':'text/html'}})}catch{return {...result,status:'ndex-page-unavailable',checkedAt:new Date(clock()).toISOString()}};
 const receipt={httpStatus:r.status,contentType:r.headers.get('content-type'),checkedAt:new Date(clock()).toISOString()};
 if(!r.ok||!/^text\/html\b/i.test(receipt.contentType||''))return {...result,...receipt,status:'ndex-page-unavailable'};
 const html=await r.text();return {...result,...receipt,...inspectNDEXPage(html)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await checkNDEXPublicInterface()));
