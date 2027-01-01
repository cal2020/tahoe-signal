import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
const index='https://madis-data.ncep.noaa.gov/madisPublic1/data/LDAD/rwis/netCDF/';
const guest='https://madis-data.ncep.noaa.gov/public/sfcdumpguest.shtml';
const variableInfo='https://madis.ncep.noaa.gov/sfc_mesonet_variable_list.shtml';
const MAX_INDEX=1024*1024,MAX_FILE=4*1024*1024,MAX_UNPACKED=64*1024*1024;
const typeSize={1:1,2:1,3:2,4:4,5:4,6:8};
const at=ms=>new Date(ms).toISOString();
function fail(reason){throw Error(reason)}
// The names in the explicitly linked public directory are the only file
// candidates. No constructed time fallback, credentials or alternate host.
export function latestMadisFile(html,now){
 const links=[...String(html).matchAll(/\bhref\s*=\s*["'](\d{8}_\d{4}\.gz)["']/gi)].map(m=>m[1]);
 const dates=[...new Set(links)].map(name=>{
  const m=/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})\.gz$/.exec(name);
  const ms=Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5]);
  const date=at(ms),roundTrip=date.slice(0,10).replaceAll('-','')+'_'+date.slice(11,16).replace(':','')+'.gz';
  return roundTrip===name&&ms<=now?{name,nominalAt:date}:null;
 }).filter(Boolean).sort((a,b)=>b.nominalAt.localeCompare(a.nominalAt));
 return dates[0]??null;
}
async function get(fetcher,url,maxBytes,clock){
 const startedAt=at(clock());
 let res;
 try{res=await fetcher(url,{headers:{'User-Agent':'RidgepopAudit/1.0 (https://ridgepop.com)','Cache-Control':'no-cache'},signal:AbortSignal.timeout(20000),redirect:'error',cache:'no-store'})}
 catch{return {receipt:{url,startedAt,checkedAt:at(clock()),state:'transport-unavailable'},body:null}}
 const receipt={url,startedAt,checkedAt:at(clock()),status:res.status,lastModified:res.headers.get('last-modified'),date:res.headers.get('date'),contentType:res.headers.get('content-type'),declaredBytes:res.headers.get('content-length')};
 if(!res.ok)return {receipt:{...receipt,state:'http-unavailable'},body:null};
 const expected=Number(receipt.declaredBytes);
 if(Number.isFinite(expected)&&expected>maxBytes){await res.body?.cancel();return {receipt:{...receipt,state:'size-limit'},body:null}}
 const chunks=[];let n=0;
 try{
  if(!res.body)return {receipt:{...receipt,state:'empty-body'},body:null};
  const reader=res.body.getReader();
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   n+=value.byteLength;if(n>maxBytes){await reader.cancel();return {receipt:{...receipt,state:'size-limit'},body:null}}
   chunks.push(Buffer.from(value));
  }
 }catch{return {receipt:{...receipt,state:'body-unavailable'},body:null}}
 return {receipt:{...receipt,checkedAt:at(clock()),bytes:n,state:'response-read'},body:Buffer.concat(chunks,n)};
}
// Bounded, read-only classic netCDF header inspection. Do not interpret
// any unknown storage type or unreviewed variable as a surface observation.
export function classicHeader(data){
 if(!Buffer.isBuffer(data)||data.length<8||data.toString('ascii',0,3)!=='CDF'||![1,2].includes(data[3]))fail('unsupported-netcdf-format');
 const version=data[3];let p=4;
 const take=n=>{if(!Number.isSafeInteger(n)||n<0||p+n>data.length)fail('truncated-netcdf-header');const x=p;p+=n;return x};
 const u32=()=>data.readUInt32BE(take(4));
 const pad=n=>(4-n%4)%4;
 const name=()=>{const n=u32();if(n>256)fail('invalid-netcdf-name');const v=data.toString('utf8',take(n),p);take(pad(n));if(!/^[A-Za-z_][\w .-]*$/.test(v))fail('invalid-netcdf-name');return v};
 const entries=(tag,limit,read)=>{const t=u32(),n=u32();if(t===0&&n===0)return [];if(t!==tag||n>limit)fail('unsupported-netcdf-list');return Array.from({length:n},read)};
 const records=u32();if(records===0xffffffff||records>1000000)fail('unsupported-netcdf-record-count');
 const dimensions=entries(10,256,()=>({name:name(),size:u32()}));
 const attr=()=>entries(12,256,()=>{
  const key=name(),type=u32(),n=u32(),size=typeSize[type];
  if(!size||n>1024*1024)fail('unsupported-netcdf-attribute');
  const length=n*size,offset=take(length);take(pad(length));
  let value=null;
  if(type===2&&n<=4096)value=data.toString('utf8',offset,offset+n).replace(/\0+$/,'');
  if(n===1&&type!==2)value=type===1?data.readInt8(offset):type===3?data.readInt16BE(offset):type===4?data.readInt32BE(offset):type===5?data.readFloatBE(offset):data.readDoubleBE(offset);
  return {name:key,type,count:n,value};
 });
 const globalAttributes=attr(),variables=entries(11,1024,()=>{
  const key=name(),dimCount=u32();if(dimCount>32)fail('invalid-netcdf-rank');
  const dims=Array.from({length:dimCount},()=>u32());if(dims.some(d=>d>=dimensions.length))fail('invalid-netcdf-dimension');
  const attributes=attr(),type=u32(),size=u32();
  if(!typeSize[type])fail('unsupported-netcdf-variable-type');
  const offset=version===1?u32():Number(data.readBigUInt64BE(take(8)));if(!Number.isSafeInteger(offset)||offset>data.length)fail('invalid-netcdf-variable-offset');
  return {name:key,dimensions:dims.map(i=>dimensions[i]),type,size,offset,attributes};
 });
 if(variables.some(v=>v.offset<p))fail('invalid-netcdf-variable-offset');
 return {version,records,dimensions,globalAttributes,variables};
}
const relevant=v=>/road|pavement|surface|latitude|longitude|station|provider|timeObs|observationTime|timeNominal|timeReceived|subProvider|quality/i.test(v.name);
const descriptors=h=>h.variables.filter(relevant).map(v=>({name:v.name,dimensions:v.dimensions.map(d=>d.name),type:v.type,attributes:v.attributes.filter(a=>['units','long_name','_FillValue','missing_value','description','valid_range'].includes(a.name)).map(a=>({name:a.name,value:a.value}))}));
function inspectGuest(html){
 const clean=s=>String(s).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
 const fields=attrs=>Object.fromEntries([...attrs.matchAll(/([a-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)].map(m=>[m[1].toLowerCase(),m[2]??m[3]??m[4]]));
 const forms=[...String(html).matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map(m=>{
  const attrs=fields(m[1]),action=attrs.action?new URL(attrs.action,guest):null;
  return {method:(attrs.method||'get').toUpperCase(),action:action?.origin==='https://madis-data.ncep.noaa.gov'?action.pathname:null,controls:[...m[2].matchAll(/<(input|select|button)\b([^>]*)>/gi)].map(d=>{
   const f=fields(d[2]),type=(f.type||d[1]).toLowerCase();
   return {type,name:f.name||null,...(type==='hidden'?{}:{value:f.value||null}),checked:/\bchecked\b/i.test(d[2]),disabled:/\bdisabled\b/i.test(d[2])};
  }).slice(0,100),labelSummary:clean(m[2]).slice(0,700)};
 });
 return {forms,variableLink:String(html).includes('variableSelection')};
}
export async function checkMadisPublicInterface({fetcher=fetch,clock=Date.now}={}){
 const source={index,guest,variableInfo},scope='Read-only public directory, latest listed file and guest query form. Schema/availability inspection only: no road measurement, quality, route scope, instrument independence or completeness claim.';
 const [directory,form]=await Promise.all([get(fetcher,index,MAX_INDEX,clock),get(fetcher,guest,MAX_INDEX,clock)]);
 const result={source,scope,indexReceipt:directory.receipt,guestReceipt:form.receipt,guestForm:form.body?inspectGuest(form.body.toString('utf8')):null};
 const latest=directory.body?latestMadisFile(directory.body.toString('utf8'),clock()):null;
 if(!latest)return {...result,status:'madis-public-file-unavailable'};
 result.latest=latest;
 const file=await get(fetcher,new URL(latest.name,index).href,MAX_FILE,clock);result.fileReceipt=file.receipt;
 if(!file.body)return {...result,status:'madis-public-file-unavailable'};
 try{
  const gzip=file.body[0]===31&&file.body[1]===139;
  const data=gzip?gunzipSync(file.body,{maxOutputLength:MAX_UNPACKED}):file.body;
  const header=classicHeader(data);
  return {...result,status:'madis-public-schema-observed',gzip,unpackedBytes:data.length,format:'CDF-'+header.version,recordCount:header.records,dimensions:header.dimensions,variableCount:header.variables.length,variables:descriptors(header),variableNames:header.variables.map(v=>v.name)};
 }catch(e){return {...result,status:'madis-public-schema-unverified',error:e?.message?.startsWith('unsupported-netcdf')?e.message:'unverified-file-format'}}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await checkMadisPublicInterface();console.log(JSON.stringify(result));
 if(result.status!=='madis-public-schema-observed')process.exitCode=1;
}
