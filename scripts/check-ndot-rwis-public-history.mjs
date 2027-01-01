// Read-only discovery of NDOT's official public RWIS Table/Map views.
// This is NOT an observation or road-condition adapter. Fetch only these two
// documented pages and their explicit same-origin public script resources.
// Never execute publisher code, follow login, guess endpoints, or send any
// request to discovered API paths. A literal is a lead, not an authorized API.
import {pathToFileURL} from 'node:url';
const origin='https://rwis.its.nv.gov',root=origin+'/RWIS/';
const pages=[['table',root+'TableView'],['map',root]];
const deny=new Set([401,403,429,451]),maxBytes=1400000,maxAssets=8;
const privatePath=/login|logout|signin|signout|register|auth|token|password|admin|private|secret|account|credential|session|write|delete|update|publish|manage/i;
const decode=s=>String(s||'').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'");
function attrs(s){return Object.fromEntries([...s.matchAll(/\b([a-z][a-z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)].map(m=>[m[1].toLowerCase(),decode(m[2]??m[3]??m[4])]))}
function cleanPath(p){
 return p.origin===origin&&!p.username&&!p.password&&!p.hash&&/^\/RWIS\/[a-zA-Z0-9_.\/-]{0,150}$/.test(p.pathname)&&!privatePath.test(p.pathname)&&!p.pathname.includes('..');
}
function asset(raw,base){
 try{
  if(!raw||/[\s\\]/.test(raw))return null;
  const p=new URL(raw,base);
  if(!cleanPath(p)||!(/\.js$/i.test(p.pathname)||/^\/RWIS\/bundles\/[\w.-]+$/i.test(p.pathname)))return null;
  // Version hashes represent cache keys, never access tokens or parameters.
  if(p.search&&(!/^\?v=[A-Za-z0-9_.-]{1,120}$/.test(p.search)))return null;
  if(/(?:jquery|bootstrap|modernizr|moment|highcharts|leaflet|fontawesome|validation|polyfill|analytics|popper|respond|datatables|bootbox|jszip|pdfmake|buttons)(?:[.\/\-]|$)/i.test(p.pathname))return null;
  return p.href;
 }catch{return null}
}
function rank(url){
 const p=new URL(url).pathname;return /table|history|graph|chart|ess|rwis|map/i.test(p.replace(/^\/RWIS\//i,''))?0:/app|main|site|bundle/i.test(p)?1:2;
}
const allowedQueryNames=new Set(['id','centerId','centerid','essId','essid','sensorId','sensorid','parameter','param','start','end','startDate','endDate','from','to','date','dateFrom','dateTo','interval','days','hours','format']);
function literalLead(raw,base,context=''){
 try{
  if(typeof raw!=='string'||!raw||raw.length>220||/[\s\\#]/.test(raw))return null;
  // Exact public API paths or literal relative path fragments. Do not invent
  // a prefix for bare controller/action strings or form a request.
  const [path,query='']=raw.split('?');
  if(privatePath.test(path)||path.includes('..'))return null;
  let literalPath,scope;
  if(/^(?:https:\/\/rwis\.its\.nv\.gov\/RWIS\/|\/RWIS\/|\/?api\/|\.\/api\/)/i.test(path)){
   const p=new URL(path,path.startsWith('api/')?root:base),candidate=p.pathname;
   if(p.origin!==origin||!/^\/RWIS\/api\/(?:[A-Za-z][A-Za-z0-9_-]*\/){1,3}[A-Za-z][A-Za-z0-9_-]*$/i.test(candidate)||privatePath.test(candidate))return null;
   literalPath=candidate;scope='explicit-api-path';
  }else if(/^(?:[A-Za-z][A-Za-z0-9_-]*\/){1,2}(?:Get|Read|List|Query)[A-Za-z0-9_-]+$/.test(path)){
   literalPath=path;scope='relative-fragment';
  }else return null;
  // A string alone is not a documented GET; report only method syntax in
  // the nearby caller, without exporting publisher source text.
  const method=/\b(?:type|method)\s*:\s*['"]POST['"]/i.test(context)||/\$\.post\s*\(/i.test(context)?'post-syntax':/\b(?:type|method)\s*:\s*['"]GET['"]/i.test(context)||/\$\.(?:getJSON|get)\s*\(/i.test(context)?'get-syntax':'unverified';
  const queryNames=[...new Set(query.split('&').map(k=>k.split('=')[0]).filter(k=>allowedQueryNames.has(k)))].sort();
  return {path:literalPath,scope,method,queryNames};
 }catch{return null}
}
// A public data-path lead is not a call until the literal is connected to
// specific GET syntax and a reviewed data object/query construction. Only
// narrow identifiers for station selection are exported; no source snippets.
const boundKeys=new Set(['id','Id','essId','EssId','essID','centerId','CenterId','sensorId','SensorId','stationId','StationId']);
function bindingObject(raw){
 const pairs=[];
 for(const m of String(raw||'').matchAll(/(?:^|,)\s*['"]?([A-Za-z][A-Za-z0-9_-]{0,30})['"]?\s*:\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*){0,3}|\d{1,6})(?=\s*(?:,|$))/g)){
  if(!boundKeys.has(m[1])||privatePath.test(m[2])||m[2].length>90)continue;
  pairs.push({parameter:m[1],reference:/^\d+$/.test(m[2])?'numeric-literal':m[2]});
 }
 return pairs.slice(0,6);
}
function literalBinding(s,m,lead){
 if(lead.scope!=='explicit-api-path')return null;
 const before=s.slice(Math.max(0,m.index-80),m.index),after=s.slice(m.index+m[0].length,m.index+m[0].length+400);
 // jQuery shorthand with literal URL as first argument, explicit object.
 const direct=before.match(/\$\.(getJSON|get)\s*\(\s*$/i);
 if(direct){
  const obj=after.match(/^\s*,\s*\{([^{}]{0,220})\}/),pairs=obj?bindingObject(obj[1]):[];
  const query=after.match(/^\s*\+\s*['"]\?([A-Za-z][A-Za-z0-9_]{0,30})=['"]\s*\+\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*){0,3})/);
  if(query&&boundKeys.has(query[1])&&!privatePath.test(query[2]))pairs.push({parameter:query[1],reference:query[2]});
  return {syntax:direct[1].toLowerCase(),parameters:pairs};
 }
 // The official map also prefixes its literal public path with a local
 // host variable. Require the specific GET caller and immediate data object.
 const prefix=s.slice(Math.max(0,m.index-250),m.index);
 const ajax=prefix.match(/\$\.ajax\s*\(\s*\{\s*(?:type|method)\s*:\s*['"]GET['"]\s*,\s*url\s*:\s*[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*){0,3}\s*\+\s*$/i);
 const args=after.match(/^\s*,\s*data\s*:\s*\{([^{}]{0,220})\}/);
 if(ajax&&args)return {syntax:'ajax-prefixed-get',parameters:bindingObject(args[1])};
 // Conservative AJAX mapping: bound URL property immediately before the
 // literal; require an explicit GET type in the same nearby data object.
 if(/\burl\s*:\s*$/.test(before)){
  const context=s.slice(Math.max(0,m.index-250),m.index+m[0].length+400);
  if(/\$\.ajax\s*\(\s*\{/.test(context)&&/\b(?:type|method)\s*:\s*['"]GET['"]/i.test(context)&&!/\b(?:type|method)\s*:\s*['"]POST['"]/i.test(context)){
   const object=context.match(/\bdata\s*:\s*\{([^{}]{0,220})\}/);
   const pairs=object?bindingObject(object[1]):[];
   const query=after.match(/^\s*\+\s*['"]\?([A-Za-z][A-Za-z0-9_]{0,30})=['"]\s*\+\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*){0,3})/);
   if(query&&boundKeys.has(query[1])&&!privatePath.test(query[2]))pairs.push({parameter:query[1],reference:query[2]});
   return {syntax:'ajax-get',parameters:pairs};
  }
 }
 return null;
}
// Tightly redacted syntax receipt for reviewed station reads/inventory.
// No source dump or request values; retain only known syntactic vocabulary.
const reviewedStationPaths=new Set(['/RWIS/api/EssRawData/GetLatestById','/RWIS/api/EssFlash/GetLatestByEssId','/RWIS/api/EssInventory/GetAll']);
const syntaxNames=new Set('$ ajax get getJSON post fetch url type method data dataType success error function return var let const async then this item selected station ess inventory value val Id id ID EssId essId EssID essID essid StationId stationId selectedId selectedEssId e event obj result response row location properties attributes target currentTarget JSON stringify GET POST encodeURIComponent contentType cache true false null undefined length forEach map'.split(' '));
function stationSyntax(s,m,lead){
 if(!reviewedStationPaths.has(lead.path))return null;
 const start=Math.max(0,m.index-180),end=Math.min(s.length,m.index+m[0].length+250);
 function redact(v){
  return (v.match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60[^\x60]*\x60|[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|[^\sA-Za-z0-9_$]/g)||[]).map(t=>{
   if(/^["'\x60]/.test(t)){const x=t.slice(1,-1);return /^(?:GET|POST|id|Id|essId|EssId|EssID|stationId|StationId|id=|\?id=|&id=|\?essId=|\?)$/.test(x)?JSON.stringify(x):'<str>'}
   if(/^[A-Za-z_$]/.test(t))return syntaxNames.has(t)?t:'_';
   if(/^\d/.test(t))return '<num>';
   return /[-+.,=:;!?/()[\]{}<>*&|]/.test(t)?t:'_';
  }).join(' ').slice(0,600);
 }
 return {before:redact(s.slice(start,m.index)),after:redact(s.slice(m.index+m[0].length,end))};
}
export function inspectRWISScript(s,base=root){
 if(typeof s!=='string'||s.length>maxBytes)return [];
 const found=new Map();
 for(const m of s.matchAll(/(["'`])([^\r\n"'\x60]{2,220})\1/g)){
  const v=literalLead(m[2],base,s.slice(Math.max(0,m.index-120),m.index+m[0].length+120));
  if(v){const binding=literalBinding(s,m,v);if(binding)v.binding=binding;const syntax=stationSyntax(s,m,v);if(syntax)v.syntax=syntax;found.set(JSON.stringify(v),v);}
  if(found.size>=40)break;
 }
 return [...found.values()];
}
export function inspectRWISPage(html,url){
 if(typeof html!=='string'||html.length>maxBytes||!/<title[^>]*>[^<]*(?:Nevada DOT RWIS|RWIS)[^<]*<\/title\s*>/i.test(html))
  return {state:'unverified-page',assets:[],inlineLeads:[],visibleLinks:[],regionOptions:[]};
 const clean=html.replace(/<!--[\s\S]*?-->/g,'');
 const scripts=[...new Set([...clean.matchAll(/<script\b[^>]*>/gi)].map(m=>asset(attrs(m[0]).src,url)).filter(Boolean))].sort((a,b)=>rank(a)-rank(b));
 const inlineLeads=[...new Map([...clean.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].filter(m=>!attrs(m[1]).src).flatMap(m=>inspectRWISScript(m[2],url)).map(v=>[JSON.stringify(v),v])).values()].slice(0,40);
 const visible=clean.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)\s*>/gi,'');
 const links=new Set();for(const m of visible.matchAll(/<a\b[^>]*>/gi)){
  try{const u=new URL(attrs(m[0]).href,url);if(cleanPath(u)&&!u.search&&/table|map|history|graph|chart|faq|sitemap/i.test(u.pathname))links.add(u.pathname)}catch{}
 }
 const regions=[];
 for(const m of visible.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select\s*>/gi)){
  const a=attrs(m[1]);if(!/region|center/i.test([a.id,a.name].join(' ')))continue;
  for(const option of m[2].matchAll(/<option\b([^>]*)>([^<]{0,80})<\/option\s*>/gi)){
   const v=attrs(option[1]).value,label=decode(option[2]).trim();
   if(/^\d{1,3}$/.test(v||'')&&/^(?:district|region|center)\s*\d{1,2}$|^(?:northern|southern|central|reno|las vegas|elko|district \d - [A-Za-z ]+)$/i.test(label))regions.push({id:Number(v),label});
  }
 }
 return {state:'public-view-observed',assets:scripts,inlineLeads,visibleLinks:[...links].slice(0,10),regionOptions:regions.slice(0,10)};
}
async function boundedBody(r,limit=maxBytes){
 const length=Number(r.headers?.get?.('content-length')||0);
 if(length>limit)throw Error('size-limit');
 if(!r.body?.getReader){const s=await r.text();if(new TextEncoder().encode(s).length>limit)throw Error('size-limit');return s}
 const reader=r.body.getReader(),chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw Error('size-limit')}chunks.push(value)}}
 finally{reader.releaseLock()}
 const b=new Uint8Array(size);let offset=0;for(const chunk of chunks){b.set(chunk,offset);offset+=chunk.byteLength}return new TextDecoder().decode(b);
}
export async function checkRWISPublicHistory({fetcher=fetch,clock=Date.now}={}){
 const result={scope:'Official public RWIS table/map and linked-script discovery only. No API candidate requested, no publisher code executed, no historical or live pavement value verified.',pages:[],assets:[],requests:0,denied:null};
 async function read(url,kind){
  if(result.denied)return {state:'suppressed'};
  result.requests++;
  try{
   const r=await fetcher(url,{method:'GET',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(12000),headers:{'User-Agent':'Ridgepop source audit (https://ridgepop.com)','Accept':kind==='page'?'text/html':'application/javascript, text/javascript, */*'}});
   const checkedAt=new Date(clock()).toISOString();
   if(deny.has(r.status)){result.denied={httpStatus:r.status,checkedAt};return {state:'access-refused',httpStatus:r.status,checkedAt}}
   if(!r.ok)return {state:'unavailable',httpStatus:r.status,checkedAt};
   const type=r.headers.get('content-type')||'';
   if(!(kind==='page'?/^text\/html\b/i:/^(?:application|text)\/(?:x-)?(?:java|ecma)script\b/i).test(type))return {state:'unexpected-media-type',httpStatus:r.status,checkedAt};
   try{return {state:'read',httpStatus:r.status,checkedAt,text:await boundedBody(r)}}catch{return {state:'unreadable-or-size-limit',httpStatus:r.status,checkedAt}}
  }catch{return {state:'source-unavailable',checkedAt:new Date(clock()).toISOString()}}
 }
 const candidates=[];
 for(const [kind,url] of pages){
  if(result.denied)break;
  const {text,...receipt}=await read(url,'page');
  const info=text?inspectRWISPage(text,url):null;
  result.pages.push({kind,path:new URL(url).pathname,...receipt,...(info?{view:info.state,linkedScriptCount:info.assets.length,inlineLeads:info.inlineLeads,visibleLinks:info.visibleLinks,regionOptions:info.regionOptions}:{})});
  if(info?.state==='public-view-observed')candidates.push(...info.assets);
 }
 for(const url of [...new Set(candidates)].sort((a,b)=>rank(a)-rank(b)).slice(0,maxAssets)){
  if(result.denied)break;
  const {text,...receipt}=await read(url,'script');
  result.assets.push({path:new URL(url).pathname,...receipt,...(text?{leads:inspectRWISScript(text,url)}:{})});
 }
 const leads=result.pages.flatMap(x=>x.inlineLeads||[]).concat(result.assets.flatMap(x=>x.leads||[]));
 return {...result,status:result.denied?'ndot-rwis-discovery-refused':leads.length?'ndot-rwis-public-path-leads':'ndot-rwis-no-public-path-leads',checkedAt:new Date(clock()).toISOString(),leadCount:new Set(leads.map(x=>JSON.stringify(x))).size};
}
// Research only: exact station IDs are from the existing reviewed roster;
// reconfirm identity in the *current* official District 2 listing before
// querying the public map's demonstrably bound raw-data request.
const selectedStations=[{id:54,name:'US-50 Spooner Summit',route:'US-50'},{id:227,name:'SR-431 Mt Rose Summit',route:'SR-431'},{id:414,name:'I-80 Gold Ranch',route:'I-80'},{id:26,name:'SR-207 Kingsbury',route:'SR-207'},{id:48,name:'SR-28 Crystal Bay',route:'SR-28'},{id:16,name:'I-580 Washoe Valley',route:'I-580'}];
const rawPath='/RWIS/api/EssRawData/GetLatestById';
const safeShapeKeys=new Set('EssId CenterId DeviceDescription IsActive LatitudeInMicroDegs LongitudeInMicroDegs SensorId TableIndex DateTime Parameter Value ValueError SensorAvailability DataThere Data data Result result Rows rows Items items Observations observations Parameters parameters Name name Timestamp timestamp Unit Units unit units'.split(' '));
const surfaceName=x=>typeof x==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,69}$/.test(x)&&/surface|pavement|road(?:temperature|temp|status|condition)|friction|freezingpoint/i.test(x);
// NTCIP 1204 v04.26 sections 5.8.7, 5.8.9 and 5.10.2 distinguish
// precipitation rate/type and visibility category from pavement sensors.
// A roadway snow-depth field would be useful evidence but is not a
// pavement temperature, sensor-health, or road-condition measurement.
const knownAtmosphericParameters=new Set('essAirTemperature essDewpointTemperature essRelativeHumidity windSensorAvgSpeed windSensorGustSpeed essVisibility windSensorAvgDirection windSensorGustDirection essPrecipYesNo essPrecipRate essPrecipSituation essVisibilitySituation'.split(' '));
const knownRoadwaySnowParameters=new Set(['essRoadwaySnowDepth','essRoadwaySnowPackDepth']);
function rosterStation(body,s){
 if(!Array.isArray(body)||body.length>200)return false;
 const matches=body.filter(g=>Array.isArray(g)&&g.some(r=>r?.EssId===s.id));
 return matches.length===1&&matches[0].length>0&&matches[0].length<=80&&matches[0].every(r=>r?.EssId===s.id&&r.CenterId===2&&typeof r.DeviceDescription==='string'&&r.DeviceDescription.replace(/ \([A-Z]\d+\)$/,'')===s.name);
}
export function inspectRawStation(body,station,now){
 let visited=0,truncated=false;const keys=new Set(),surfaceFields=new Set(),parameters=new Set(),rows=[],objects=[];
 function visit(v,depth){
  if(v===null||typeof v!=='object')return;
  if(++visited>5000||depth>6){truncated=true;return}
  if(Array.isArray(v)){for(const x of v){if(visited>5000)break;visit(x,depth+1)}return}
  objects.push(v);
  for(const [k,x] of Object.entries(v)){
   if(safeShapeKeys.has(k))keys.add(k);
   if(surfaceName(k))surfaceFields.add(k);
   if(k==='Parameter'&&surfaceName(x))parameters.add(x);
   if(x&&typeof x==='object')visit(x,depth+1);
  }
  if(surfaceName(v.Parameter))rows.push(v);
 }
 visit(body,0);
 const parameterRows=objects.filter(v=>typeof v.Parameter==='string');
 const knownAtmosphericRows=parameterRows.filter(v=>knownAtmosphericParameters.has(v.Parameter));
 const roadwaySnowRows=parameterRows.filter(v=>knownRoadwaySnowParameters.has(v.Parameter));
 const unclassifiedParameterRows=parameterRows.filter(v=>!knownAtmosphericParameters.has(v.Parameter)&&!knownRoadwaySnowParameters.has(v.Parameter)&&!surfaceName(v.Parameter));
 const stationRows=objects.filter(v=>Object.hasOwn(v,'EssId'));
 const exact=stationRows.filter(v=>v.EssId===station.id&&v.CenterId===2&&typeof v.DeviceDescription==='string'&&v.DeviceDescription.replace(/ \([A-Z]\d+\)$/,'')===station.name);
 const recentQuality=rows.filter(v=>{
  if(!exact.includes(v)||v.IsActive!==true||typeof v.DateTime!=='string'||!/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(v.DateTime))return false;
  const t=Date.parse(v.DateTime),day=new Date(v.DateTime.slice(0,10)+'T00:00:00Z');
  return Number.isFinite(t)&&Number.isFinite(+day)&&day.toISOString().slice(0,10)===v.DateTime.slice(0,10)&&t<=now&&now-t<=30*60000&&v.SensorAvailability==='SENSOR AVAILABLE'&&v.DataThere==='SENSOR AVAILABLE'&&Number.isFinite(v.Value)&&Number.isFinite(v.ValueError)&&v.Value!==v.ValueError;
 });
 return {rootShape:Array.isArray(body)?'array':body&&typeof body==='object'?'object':'other',objectsInspected:objects.length,truncated,knownKeys:[...keys].sort(),surfaceFieldNames:[...surfaceFields].sort(),surfaceParameterNames:[...parameters].sort(),surfaceParameterRows:rows.length,parameterRows:parameterRows.length,knownAtmosphericParameterRows:knownAtmosphericRows.length,roadwaySnowDepthParameterRows:roadwaySnowRows.length,unclassifiedParameterRows:unclassifiedParameterRows.length,stationIdentityRows:stationRows.length,exactStationIdentityRows:exact.length,otherOrUnverifiedIdentityRows:stationRows.length-exact.length,recentActiveSurfaceQualityFlagRows:recentQuality.length};
}
export async function probeReviewedRawStations(discovery,{fetcher=fetch,clock=Date.now}={}){
 const result={scope:'Research only: official public map raw station GET, one reviewed ID in each of six primary road groups. No road-condition or pavement measurement verified; no raw values retained.',status:'public-binding-unverified',requests:0,stations:[],denied:null};
 if(discovery.denied){result.status='discovery-refused';return result}
 const bound=discovery.assets?.some(a=>a.path==='/RWIS/Scripts/Map/Index.js'&&a.state==='read'&&a.leads?.some(l=>l.path===rawPath&&l.binding?.syntax==='ajax-prefixed-get'&&l.binding.parameters.length===1&&l.binding.parameters[0].parameter==='id'&&l.binding.parameters[0].reference==='id'));
 if(!bound)return result;
 async function read(url,limit){
  result.requests++;
  try{
   const r=await fetcher(url,{method:'GET',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(12000),headers:{'User-Agent':'Ridgepop source audit (https://ridgepop.com)','Accept':'application/json'}});
   const checkedAt=new Date(clock()).toISOString();
   if(deny.has(r.status)){result.denied={httpStatus:r.status,checkedAt};return {state:'access-refused',httpStatus:r.status,checkedAt}}
   if(!r.ok)return {state:'unavailable',httpStatus:r.status,checkedAt};
   if(!/^application\/(?:[\w.+-]+\+)?json\b/i.test(r.headers.get('content-type')||''))return {state:'unexpected-media-type',httpStatus:r.status,checkedAt};
   try{return {state:'read',httpStatus:r.status,checkedAt,body:JSON.parse(await boundedBody(r,limit))}}catch{return {state:'unreadable-or-size-limit',httpStatus:r.status,checkedAt}}
  }catch{return {state:'source-unavailable',checkedAt:new Date(clock()).toISOString()}}
 }
 const {body,...roster}=await read(root+'api/EssFlash/GetLatestByCenterId?id=2',4000000);
 result.roster=roster;
 if(roster.state!=='read'){result.status='official-roster-unavailable';return result}
 for(const station of selectedStations){
  if(result.denied)break;
  if(!rosterStation(body,station)){result.stations.push({...station,state:'official-roster-identity-unverified'});continue}
  const url=new URL(origin+rawPath);url.searchParams.set('id',String(station.id));
  const {body:raw,...receipt}=await read(url.href,maxBytes);
  result.stations.push({...station,rosterIdentityConfirmed:true,...receipt,...(receipt.state==='read'?{schema:inspectRawStation(raw,station,clock())}:{})});
 }
 result.status=result.denied?'station-read-refused':result.stations.some(s=>s.state==='read')?'station-schema-read':'no-station-schema-read';
 return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await checkRWISPublicHistory();console.log(JSON.stringify(result));
 if(process.argv.includes('--station-probe'))console.log(JSON.stringify(await probeReviewedRawStations(result)));
}
