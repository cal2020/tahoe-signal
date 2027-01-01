// Research only: official adjacent Caltrans district inventories, not a
// current-pavement adapter. Never turn missing coverage into a road status.
import {pathToFileURL} from 'node:url';
export const districtUrls=Object.freeze(Object.fromEntries([2,9,10].map(d=>[d,`https://cwwp2.dot.ca.gov/data/d${d}/rwis/rwisStatusD${String(d).padStart(2,'0')}.json`])));
export const districtCsvUrls=Object.freeze(Object.fromEntries(Object.entries(districtUrls).map(([d,s])=>[d,s.replace(/\.json$/,'.csv')])));
const routes=new Set(['I-80','US-50','SR-28','SR-89','SR-88','SR-267','US-395']);
const numeric=v=>typeof v==='string'&&/^-?\d+(?:\.\d+)?$/.test(v)?Number(v):null;
const box=Object.freeze({south:38.6,north:39.6,west:-120.8,east:-119.3});
const within=(lat,lon)=>lat>=box.south&&lat<=box.north&&lon>=box.west&&lon<=box.east;
const validCount=n=>Number.isInteger(n)&&n>=0&&n<=8;
function summarize(records,district){
 if(!Object.hasOwn(districtUrls,district)||!Array.isArray(records)||!records.length||records.length>1000)throw Error('Invalid district listing');
 const entries=[],ids=new Set();
 for(const r of records){
  const lat=numeric(r.lat),lon=numeric(r.lon);
  if(typeof r.index!=='string'||!/^\d+$/.test(r.index)||ids.has(r.index)||r.district!==String(district)||typeof r.route!=='string'||!r.route.trim()||typeof r.name!=='string'||!r.name.trim()||lat===null||Math.abs(lat)>90||lon===null||Math.abs(lon)>180)throw Error('Invalid or duplicate station identity');
  ids.add(r.index);
  entries.push({index:r.index,name:r.name,route:r.route,lat,lon,surfaceInventoryKnown:r.known,pavementSensors:r.known?r.count:null});
 }
 const regional=entries.filter(r=>routes.has(r.route)&&within(r.lat,r.lon));
 return {district,listing:'read',total:entries.length,unknownSensorInventory:entries.filter(r=>!r.surfaceInventoryKnown).length,stationsWithPavement:entries.filter(r=>r.pavementSensors>0).length,regionalStations:regional.length,regionalWithPavement:regional.filter(r=>r.pavementSensors>0).length,regionalUnknown:regional.filter(r=>!r.surfaceInventoryKnown).length,regional};
}
export function inspectDistrict(body,district){
 if(!Array.isArray(body?.data))throw Error('Invalid district listing');
 return summarize(body.data.map(x=>{
  const r=x?.rwis,l=r?.location,p=r?.rwisData?.pavementSensorData,count=numeric(p?.numEssPavementSensors);
  return {index:r?.index,district:l?.district,name:l?.locationName,route:l?.route,lat:l?.latitude,lon:l?.longitude,count,known:validCount(count)&&Array.isArray(p?.essPavementSensorTable)&&p.essPavementSensorTable.length===count};
 }),district);
}
// Exact CSV representation from the same documented RWIS inventory. Strict
// quoting, complete headers, complete records and unique station identity.
function csvRows(input){
 const s=input.replace(/^\uFEFF/,''),rows=[];
 let row=[],field='',state='start';
 function fieldEnd(){row.push(field);field='';state='start'}
 function rowEnd(){fieldEnd();rows.push(row);row=[]}
 for(let i=0;i<s.length;i++){
  const c=s[i];
  if(state==='quoted'){
   if(c==='"'){if(s[i+1]==='"'){field+='"';i++}else state='closed'}else field+=c;
  }else if(c===',')fieldEnd();
  else if(c==='\n'||c==='\r'){if(c==='\r'){if(s[i+1]!=='\n')throw Error('Invalid CSV newline');i++}rowEnd()}
  else if(state==='closed')throw Error('Unexpected CSV character after quote');
  else if(c==='"'){if(state!=='start')throw Error('Unexpected CSV quote');state='quoted'}
  else{field+=c;state='plain'}
  if(rows.length>1001||row.length>1000)throw Error('CSV exceeds inventory bounds');
 }
 if(state==='quoted')throw Error('Unclosed CSV quote');
 if(row.length||state!=='start')rowEnd();
 return rows;
}
const slotFields=['essPavementSensorLocation','essSurfaceStatus','essSurfaceTemperature','essPavementSensorError'];
const fields=['index','district','locationName','route','latitude','longitude','numEssPavementSensors',...slotFields.flatMap(k=>Array.from({length:8},(_,i)=>k+'.'+(i+1)))];
const absent=v=>v===''||v==='Not Reported';
export function inspectDistrictCsv(input,district){
 const [header,...rows]=csvRows(input);
 if(!header||new Set(header).size!==header.length||!fields.every(k=>header.includes(k)))throw Error('Missing or duplicate CSV headers');
 const cols=Object.fromEntries(header.map((v,i)=>[v,i]));
 return summarize(rows.map(row=>{
  if(row.length!==header.length)throw Error('Incomplete or extra CSV fields');
  const at=k=>row[cols[k]],count=numeric(at('numEssPavementSensors'));
  const known=validCount(count)&&slotFields.every(k=>Array.from({length:8-count},(_,i)=>at(k+'.'+(count+i+1))).every(absent));
  return {index:at('index'),district:at('district'),name:at('locationName'),route:at('route'),lat:at('latitude'),lon:at('longitude'),count,known};
 }),district);
}
const denied=status=>[401,403,429,451].includes(status);
async function boundedText(response){
 const max=2*1024*1024,reader=response.body.getReader();let size=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error('Response too large')}chunks.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(size);let off=0;for(const v of chunks){bytes.set(v,off);off+=v.byteLength}
 return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
async function readInventory(fetcher,district,source,format){
 const base={source,format};let response;
 try{response=await fetcher(source,{signal:AbortSignal.timeout(20000),redirect:'error',cache:'no-store',headers:{Accept:format==='json'?'application/json':'text/csv','Cache-Control':'no-cache','User-Agent':'RidgepopAudit/1.0 (https://ridgepop.com)'}})}catch{return {...base,listing:'source-unavailable'}}
 if(!response.ok)return {...base,listing:'source-unavailable',httpStatus:response.status};
 let raw;try{raw=await boundedText(response)}catch{return {...base,listing:'report-invalid-or-unreadable',httpStatus:response.status}}
 try{const report=format==='json'?inspectDistrict(JSON.parse(raw),district):inspectDistrictCsv(raw,district);return {...base,...report,httpStatus:response.status}}
 catch{return {...base,listing:'report-invalid-or-unreadable',httpStatus:response.status,invalidRepresentation:true}}
}
export async function checkNeighborDistricts({fetcher=fetch,clock=Date.now}={}){
 const results=[];
 for(const [id,source] of Object.entries(districtUrls)){
  const district=Number(id),json=await readInventory(fetcher,district,source,'json'),attempts=[json];
  let selected=json;
  // Only a complete, successful HTTP response with an invalid representation
  // justifies the documented CSV read. No fallback after access denial, outage,
  // truncated/oversize body, or an actual valid inventory (even one with zero).
  if(json.invalidRepresentation&&json.httpStatus===200){selected=await readInventory(fetcher,district,districtCsvUrls[id],'csv');attempts.push(selected)}
  results.push({district,...selected,attempts:attempts.map(({source,format,listing,httpStatus,invalidRepresentation})=>({source,format,listing,httpStatus,invalidRepresentation}))});
  if(denied(selected.httpStatus))break;
 }
 for(const [id,source] of Object.entries(districtUrls))if(!results.some(r=>r.district===Number(id)))results.push({district:Number(id),source,listing:'not-read-after-denial',attempts:[]});
 return {checkedAt:new Date(clock()).toISOString(),scope:'Official neighboring-district inventory only. Coarse regional coordinates and exact route labels are discovery candidates, not station identity, usable measurements, coverage or clearance. CSV and JSON are representations of the same provider.',region:box,results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await checkNeighborDistricts()));
