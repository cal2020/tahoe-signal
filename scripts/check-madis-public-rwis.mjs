import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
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

// The observation variables use the unlimited recNum dimension in the
// inspected public CDF file. Validate the entire record stride before
// reading a value; an unsupported shape is unknown coverage, not zero.
export function classicRecordReader(data,header){
 const recordVariables=header.variables.filter(v=>v.dimensions[0]?.size===0);
 if(!recordVariables.length||new Set(recordVariables.map(v=>v.name)).size!==recordVariables.length)fail('unverified-record-schema');
 const vars=recordVariables.map(v=>{
  const elements=v.dimensions.slice(1).reduce((n,d)=>n*d.size,1),bytes=elements*typeSize[v.type];
  if(!Number.isSafeInteger(bytes)||bytes<=0||v.size!==Math.ceil(bytes/4)*4)fail('unverified-record-stride');
  return {...v,elements,bytes};
 }).sort((a,b)=>a.offset-b.offset);
 const stride=vars.reduce((sum,v)=>sum+v.size,0),base=vars[0].offset;
 if(!Number.isSafeInteger(stride)||stride<=0)fail('unverified-record-stride');
 for(let i=1;i<vars.length;i++)if(vars[i].offset!==vars[i-1].offset+vars[i-1].size)fail('unverified-record-stride');
 const rowStride=vars.length===1?vars[0].bytes:stride;
 if(header.records&&base+(header.records-1)*rowStride+vars.at(-1).offset-base+vars.at(-1).bytes>data.length)fail('truncated-record-data');
 const byName=new Map(vars.map(v=>[v.name,v]));
 const read=(name,row)=>{
  const v=byName.get(name);
  if(!v||!Number.isSafeInteger(row)||row<0||row>=header.records)fail('missing-record-variable');
  const offset=v.offset+row*rowStride;
  if(v.type===2){
   const raw=data.toString('ascii',offset,offset+v.bytes).replace(/\0.*$/s,'').trim();
   return raw||null;
  }
  if(v.elements!==1)fail('unverified-record-variable-shape');
  const raw=v.type===1?data.readInt8(offset):v.type===3?data.readInt16BE(offset):v.type===4?data.readInt32BE(offset):v.type===5?data.readFloatBE(offset):data.readDoubleBE(offset);
  if(!Number.isFinite(raw)||v.attributes.some(a=>['_FillValue','missing_value'].includes(a.name)&&a.value===raw))return null;
  return raw;
 };
 return {has:name=>byName.has(name),variable:name=>byName.get(name),read};
}
const bounds={south:38.6,west:-120.8,north:39.6,east:-119.7};
// Source inventory only. No pavement values are returned or redistributed.
// Note 17 defines state 0 as no report and 17 as other. Record both numeric
// field presence and the conservative V/bitmask combination separately.
// Do not assume that any QC candidate proves device health or is independent
// of Caltrans/NDOT's direct station network.
export function regionalMadisInventory(data,header,now){
 const reader=classicRecordReader(data,header),get=reader.read;
 const scalar=(key,type,units=null)=>{
  const v=reader.variable(key);
  return !!v&&v.type===type&&v.elements===1&&(!units||v.attributes.some(a=>a.name==='units'&&a.value===units));
 };
 const names=['stationId','providerId','stationName','dataProvider'];
 if(names.some(k=>reader.variable(k)?.type!==2)||!scalar('latitude',5,'degree_north')||!scalar('longitude',5,'degree_east')||!scalar('observationTime',6,'seconds since 1970-1-1 00:00:00.0'))fail('unverified-regional-schema');
 const restriction=reader.variable('restrictedDataLevel');
 const restrictionAvailable=restriction&&[1,3,4].includes(restriction.type)&&restriction.elements===1;
 const sensors=Array.from({length:8},(_,i)=>i+1);
 const qcFields=key=>scalar(key+'CDD',2)&&scalar(key+'CQCA',4)&&scalar(key+'CQCR',4);
 const mappedTemp=sensors.filter(i=>scalar('roadTemperature'+i,5,'kelvin')&&qcFields('roadTemperature'+i));
 const mappedState=sensors.filter(i=>scalar('roadState'+i,3)&&qcFields('roadState'+i));
 if(!mappedTemp.length||!mappedState.length)fail('unverified-pavement-fields');
 const isLabel=s=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9 _./:-]{0,50}$/.test(s);
 let regionalRecords=0,invalidIdentity=0,invalidClock=0;
 const restrictionDistribution=new Map(),latest=new Map();
 const qc=(key,row)=>{
  const descriptor=get(key+'CDD',row),applied=get(key+'CQCA',row),results=get(key+'CQCR',row);
  return {descriptor,applied,results,qualified:descriptor==='V'&&Number.isSafeInteger(applied)&&applied>0&&results===0};
 };
 for(let row=0;row<header.records;row++){
  const lat=get('latitude',row),lon=get('longitude',row);
  if(lat===null||lon===null||lat<bounds.south||lat>bounds.north||lon<bounds.west||lon>bounds.east)continue;
  regionalRecords++;
  const level=restrictionAvailable?get('restrictedDataLevel',row):null;
  const levelKey=level===null?'unknown':String(level);
  restrictionDistribution.set(levelKey,(restrictionDistribution.get(levelKey)||0)+1);
  const id=get('stationId',row),provider=get('dataProvider',row),providerId=get('providerId',row),name=get('stationName',row);
  if(!isLabel(id)||!isLabel(provider)||!isLabel(providerId)){invalidIdentity++;continue}
  const t=get('observationTime',row),ms=t===null?NaN:t*1000;
  if(!Number.isSafeInteger(ms)||ms<946684800000||ms>now){invalidClock++;continue}
  const temperatures=mappedTemp.map(i=>{
   const key='roadTemperature'+i,value=get(key,row);
   return value!==null&&value>=213.15&&value<=353.15?{i,value,...qc(key,row)}:null;
  }).filter(Boolean);
  const states=mappedState.map(i=>{
   const key='roadState'+i,value=get(key,row);
   return Number.isSafeInteger(value)&&value>=1&&value<=18&&value!==17?{i,value,...qc(key,row)}:null;
  }).filter(Boolean);
  const key=provider+'|'+providerId+'|'+id,prior=latest.get(key);
  if(prior?.ms>ms)continue;
  const signature=JSON.stringify([lat,lon,level,temperatures,states]);
  const conflicted=prior?.ms===ms&&(prior.conflicted||prior.signature!==signature);
  latest.set(key,{id,provider,providerId,name:isLabel(name)?name:null,ms,lat,lon,level,signature,conflicted,temperatureFields:temperatures.length,stateFields:states.length,VTemp:temperatures.filter(t=>t.qualified).length,VState:states.filter(t=>t.qualified).length});
 }
 const rows=[...latest.values()],fresh=r=>now-r.ms<=1800000&&!r.conflicted;
 function counts(items){
  return {stationIdentities:items.length,recent:items.filter(fresh).length,conflicted:items.filter(r=>r.conflicted).length,
   recentTempFields:items.filter(r=>fresh(r)&&r.temperatureFields>0).length,recentStateFields:items.filter(r=>fresh(r)&&r.stateFields>0).length,
   recentVTempCandidates:items.filter(r=>fresh(r)&&r.VTemp>0).length,recentVStateCandidates:items.filter(r=>fresh(r)&&r.VState>0).length};
 }
 const byProvider=new Map();for(const r of rows){const a=byProvider.get(r.provider)||[];a.push(r);byProvider.set(r.provider,a)}
 const publicStations=rows.filter(r=>r.level===3).map(({signature,ms,...r})=>({...r,observedAt:at(ms),recent:fresh({...r,ms})}));
 return {status:'regional-source-inventory-observed',scope:'Coarse Tahoe/Reno/Carson bounding box only. Counts of latest unique station identities and recent field/QC candidates, no numeric observations, road-clearance, instrument independence or verified pavement coverage.',bounds,regionalRecords,invalidIdentity,invalidClock,restrictionFieldAvailable:!!restrictionAvailable,restrictionDistribution:Object.fromEntries(restrictionDistribution),mappedTemperatureSensors:mappedTemp,mappedStateSensors:mappedState,...counts(rows),
  providers:Object.fromEntries([...byProvider].map(([name,items])=>[name,counts(items)])),
  stationMetadata:publicStations.sort((a,b)=>a.provider.localeCompare(b.provider)||a.id.localeCompare(b.id)),stationMetadataWithheld:rows.length-publicStations.length};
}

const relevant=v=>/road|pavement|surface|latitude|longitude|station|provider|timeObs|observationTime|timeNominal|timeReceived|subProvider|quality|restrictedDataLevel/i.test(v.name);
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
 const source={index,guest,variableInfo},scope='Read-only public directory, latest listed file and guest query form. Schema/availability and coarse regional inventory inspection only: no road measurement values, hardware health, route scope, instrument independence or completeness claim.';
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
  let regionalInventory;try{regionalInventory=regionalMadisInventory(data,header,clock())}catch(e){regionalInventory={status:'regional-source-inventory-unverified',reason:['unverified-record-schema','unverified-record-stride','truncated-record-data','unverified-regional-schema','unverified-pavement-fields'].includes(e?.message)?e.message:'record-decode-unverified'}}
  return {...result,status:'madis-public-schema-observed',gzip,unpackedBytes:data.length,sha256:createHash('sha256').update(data).digest('hex'),format:'CDF-'+header.version,recordCount:header.records,dimensions:header.dimensions,variableCount:header.variables.length,variables:descriptors(header),variableNames:header.variables.map(v=>v.name),regionalInventory};
 }catch(e){return {...result,status:'madis-public-schema-unverified',error:e?.message?.startsWith('unsupported-netcdf')?e.message:'unverified-file-format'}}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await checkMadisPublicInterface();console.log(JSON.stringify(result));
 if(result.status!=='madis-public-schema-observed')process.exitCode=1;
}
