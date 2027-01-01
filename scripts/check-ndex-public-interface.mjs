// Public source discovery, not a restriction or coverage check. One read of
// NDOT's documented distribution landing page. Follow only its explicit
// anonymous 'View the latest NDEX incidents exported to Waze' read action.
// Never run publisher code, follow login, guess a feed path or retry denial.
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
  const p=new URL(raw,source);if(p.origin!==new URL(source).origin||p.username||p.password||!/^\/WAZE\/[a-z0-9_./-]*$/i.test(p.pathname)||/login|auth|token|admin|password|private|secret/i.test(p.pathname))return null;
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
const viewLabel='View the latest NDEX incidents exported to Waze';
const publicPage=html=>html.replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
const hiddenName=/^__(?:VIEWSTATE(?:\d+|FIELDCOUNT|GENERATOR)?|EVENTVALIDATION|EVENTTARGET|EVENTARGUMENT|LASTFOCUS|SCROLLPOSITIONX|SCROLLPOSITIONY)$/;
// A field-free GET view is ordinary public navigation. Permit the explicit
// same-agency incident/Waze path from the published form, even if it is
// outside the landing-page directory. No guessed link or secret query.
function publicGetAction(raw){
 try{
  const p=new URL(raw||source,source),base=new URL(source);
  if(p.hostname!==base.hostname||p.port||p.username||p.password||!['http:','https:'].includes(p.protocol)||!/^\/[a-z0-9_./-]+$/i.test(p.pathname)||!/waze|incident/i.test(p.pathname)||/login|auth|token|admin|password|private|secret|publish|manage/i.test(p.pathname)||p.hash)return null;
  // A GET form replaces its action query with successful form controls.
  // Refuse any non-empty provider query rather than send inferred values.
  if(p.search)return null;
  p.protocol='https:';return p.href;
 }catch{return null}
}
function actionDescription(raw){
 try{const p=new URL(raw||source,source);return {protocol:p.protocol,host:p.hostname,publicPath:/^\/[a-z0-9_./-]+$/i.test(p.pathname)&&!/login|auth|token|admin|password|private|secret/i.test(p.pathname)?p.pathname:null,queryNames:[...p.searchParams.keys()].filter(k=>/^[a-zA-Z][\w-]{0,35}$/.test(k)).slice(0,10)}}
 catch{return null}
}
function readAction(html,diagnostics=[]){
 // This is an explicit, anonymous read control, not enrollment, management,
 // publishing or access to a developer/partner API. The browser-equivalent
 // form may include opaque Web Forms state. Never log or forward that state
 // outside the form's exact public same-origin destination.
 if(inspectNDEXPage(html).status!=='ndex-public-controls-observed')return null;
 const visible=publicPage(html),matches=[];
 for(const block of visible.matchAll(/<form\b[^>]*>[\s\S]*?<\/form\s*>/gi)){
  const opening=block[0].match(/^<[^>]+>/)?.[0]||'',form=attrs(opening),inputs=[...block[0].matchAll(/<input\b[^>]*>/gi)].map(m=>({tag:m[0],a:attrs(m[0])}));
  const views=inputs.filter(({a,tag})=>a.type?.toLowerCase()==='submit'&&a.value===viewLabel&&!/\s(?:disabled|hidden)(?:\s|=|\/?>)/i.test(tag)&&!/display\s*:\s*none|visibility\s*:\s*hidden/i.test(a.style||''));
  if(views.length!==1)continue;
  const a=views[0].a,method=(a.formmethod||form.method||'GET').toUpperCase(),rawAction=a.formaction||form.action||source,fieldFree=method==='GET'&&!a.name&&inputs.length===1,target=fieldFree?publicGetAction(rawAction):destination(rawAction);
  diagnostics.push({method,action:target,declaredAction:actionDescription(rawAction),hasNamedControl:!!a.name,hasOnClick:!!a.onclick,hasOnSubmit:!!form.onsubmit,inputTypes:inputs.map(({a})=>(a.type||'text').toLowerCase()),hiddenFieldNames:inputs.filter(({a})=>a.type?.toLowerCase()==='hidden').map(({a})=>hiddenName.test(a.name||'')?a.name:'unreviewed-hidden-field')});
  if(!['GET','POST'].includes(method)||!target||!fieldFree&&(!a.name||!/^[A-Za-z][\w$:.]{0,95}$/.test(a.name))||a.onclick||form.onsubmit||/\btype\s*=\s*['"]?password\b/i.test(block[0])||/login|sign.?in|password|credential|register/i.test(strip(opening)))continue;
  if((a.formenctype||form.enctype||'application/x-www-form-urlencoded').toLowerCase()!=='application/x-www-form-urlencoded')continue;
  const fields=new URLSearchParams(),seen=new Set();
  let valid=true;
  for(const {a:field,tag} of inputs){
   const type=(field.type||'text').toLowerCase();
   if(['button','submit','image','reset'].includes(type)||/\sdisabled(?:\s|=|\/?>)/i.test(tag))continue;
   if(type!=='hidden'||!hiddenName.test(field.name||'')||seen.has(field.name)||typeof field.value!=='string'||field.value.length>1500000){valid=false;break}
   seen.add(field.name);fields.append(field.name,field.value);
  }
  if(!valid||fields.toString().length>1800000||seen.has(a.name)||/<(?:textarea|select)\b/i.test(block[0]))continue;
  if(a.name)fields.append(a.name,a.value);matches.push({target,method,fields,control:viewLabel});
 }
 return matches.length===1?matches[0]:null;
}
const cleanValue=x=>typeof x==='string'?x.replace(/[\r\n\t]+/g,' ').trim().slice(0,350):typeof x==='number'&&Number.isFinite(x)?x:null;
const dateValue=x=>typeof x==='string'&&/T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(x)&&Number.isFinite(Date.parse(x))?new Date(x).toISOString():null;
const roadFields=['id','type','subtype','street','roadway','direction','description','starttime','endtime','updatetime','lastUpdated','updatedAt','creationtime','polyline'];
const field=(row,k)=>Object.entries(row).find(([key])=>key.toLowerCase()===k.toLowerCase())?.[1];
function regional(row){
 const loc=row.location&&typeof row.location==='object'?row.location:{};
 const raw=field(row,'polyline')??field(loc,'polyline');
 if(typeof raw!=='string')return false;
 const coordinates=raw.trim().split(/\s+/).map(Number);
 if(coordinates.length<2||coordinates.length%2||coordinates.some(x=>!Number.isFinite(x)))return false;
 for(let i=0;i<coordinates.length;i+=2)if(coordinates[i]>=38.4&&coordinates[i]<=39.7&&coordinates[i+1]>=-121.2&&coordinates[i+1]<=-119.3)return true;
 return false;
}
function jsonDocument(body,contentType){
 if(!body||body.length>8000000)return null;
 const candidates=[body.trim()];
 if(/^text\/html\b/i.test(contentType||''))for(const m of body.matchAll(/<(pre|textarea)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi))candidates.push(decode(m[2].trim()));
 for(const candidate of candidates){
  if(!/^[\[{]/.test(candidate))continue;
  try{const parsed=JSON.parse(candidate);if(parsed&&typeof parsed==='object')return parsed}catch{}
 }
 return null;
}
export function inspectNDEXRecords(body,contentType,now=Date.now()){
 const data=jsonDocument(body,contentType);
 if(!data)return {status:'ndex-incident-document-unverified'};
 const container=Array.isArray(data)?data:data.incidents,keys=Array.isArray(data)?['array']:Object.keys(data).filter(k=>/^[a-zA-Z][\w-]{0,70}$/.test(k)).slice(0,35);
 const describe=v=>Array.isArray(v)?{kind:'array',count:v.length,firstType:v.length?(Array.isArray(v[0])?'array':typeof v[0]):null,firstKeys:v[0]&&typeof v[0]==='object'&&!Array.isArray(v[0])?Object.keys(v[0]).slice(0,35):[]}:v&&typeof v==='object'?{kind:'object',keys:Object.keys(v).slice(0,35),children:Object.fromEntries(Object.entries(v).slice(0,12).map(([k,x])=>[k,Array.isArray(x)?{kind:'array',count:x.length,firstKeys:x[0]&&typeof x[0]==='object'?Object.keys(x[0]).slice(0,35):[]}:x&&typeof x==='object'?{kind:'object',keys:Object.keys(x).slice(0,35)}:{kind:typeof x}]))}:{kind:container===null?'null':typeof v};
 // Some official CIFS publishers preserve the XML container name when
 // serializing to JSON. Accept its explicit incident member, not arbitrary
 // nested arrays or an unrecognized object as a checked empty inventory.
 const nested=container&&!Array.isArray(container)&&typeof container==='object'?container.incident:undefined;
 const records=Array.isArray(container)?container:Array.isArray(nested)?nested:nested&&typeof nested==='object'&&(field(nested,'id')||nested['@id'])&&field(nested,'type')?[nested]:null;
 const containerShape=describe(container);
 if(!Array.isArray(records)||records.length>10000)return {status:'ndex-incident-schema-unverified',keys,containerShape};
 const normalized=records.map(x=>x?.incident??x),rows=normalized.filter(x=>x&&typeof x==='object'&&!Array.isArray(x));
 if(rows.length!==records.length)return {status:'ndex-incident-schema-unverified',keys,containerShape,listed:records.length};
 const rowKeys=[...new Set(rows.flatMap(x=>Object.keys(x)))].filter(k=>/^[a-zA-Z][\w-]{0,70}$/.test(k)).slice(0,55);
 const summaries=rows.map(row=>{
  const location=row.location&&typeof row.location==='object'?row.location:{};
  const values=Object.fromEntries(roadFields.flatMap(k=>{const v=cleanValue(field(row,k)??field(location,k)??(k==='id'?row['@id']:null));return v===null?[]:[[k,v]]}));
  const timestamp=dateValue(values.updatetime??values.lastUpdated??values.updatedAt);
  return {...values,updateAt:timestamp,regionByPolyline:regional(row)};
 });
 const updated=summaries.filter(x=>x.updateAt&&Date.parse(x.updateAt)<=now&&now-Date.parse(x.updateAt)<=30*60000);
 const listedRegion=summaries.filter(x=>x.regionByPolyline);
 return {status:'ndex-incident-inventory-observed',keys,containerShape,rowKeys,listed:records.length,regionalByPolyline:listedRegion.length,recentUpdateClocks:updated.length,regionalRecentUpdateClocks:updated.filter(x=>x.regionByPolyline).length,regionalSamples:listedRegion.slice(0,35),sample:summaries.slice(0,2),
  timeScope:'Start/end times are event validity, not source-observation clocks. Regional bounding-box samples are not independently scoped road segments or clearance. This public export may omit events or scheduled changes.'};
}
export async function checkNDEXPublicIncidentView({fetcher=fetch,clock=Date.now}={}){
 const scope='One exact public NDOT incident-view action, no partner/API key, no retry, no write or publication. Export evidence only; no claim of current road-condition or route completeness.';
 let r;try{r=await fetcher(source,{method:'GET',cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(15000),headers:{'User-Agent':'Ridgepop source audit (https://ridgepop.com)','Accept':'text/html'}})}catch{return {source,scope,status:'ndex-page-unavailable',checkedAt:new Date(clock()).toISOString()}};
 const pageReceipt={httpStatus:r.status,contentType:r.headers.get('content-type'),checkedAt:new Date(clock()).toISOString()};
 if(!r.ok||!/^text\/html\b/i.test(pageReceipt.contentType||''))return {source,scope,pageReceipt,status:'ndex-page-unavailable'};
 const html=await r.text(),page=inspectNDEXPage(html),diagnostics=[],action=readAction(html,diagnostics);
 if(!action)return {source,scope,pageReceipt,page,diagnostics,status:'ndex-public-read-action-unverified'};
 const receipt={action:action.target,method:action.method,control:action.control};
 const target=new URL(action.target),options={method:action.method,cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(20000),headers:{'User-Agent':'Ridgepop source audit (https://ridgepop.com)','Accept':'application/json,text/plain,text/html','Referer':source}};
 if(action.method==='POST'){options.body=action.fields;options.headers['Content-Type']='application/x-www-form-urlencoded';options.headers.Origin=new URL(source).origin}
 else target.search=action.fields.toString();
 try{r=await fetcher(target.href,options)}catch{return {source,scope,pageReceipt,receipt,status:'ndex-incident-view-unavailable',checkedAt:new Date(clock()).toISOString()}};
 Object.assign(receipt,{httpStatus:r.status,contentType:r.headers.get('content-type'),checkedAt:new Date(clock()).toISOString()});
 if(!r.ok)return {source,scope,pageReceipt,receipt,...(r.status>=300&&r.status<400?{publicRedirect:destination(r.headers.get('location'))}:{}),status:'ndex-incident-view-unavailable'};
 return {source,scope,pageReceipt,receipt,...inspectNDEXRecords(await r.text(),receipt.contentType,clock())};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await checkNDEXPublicIncidentView()));
