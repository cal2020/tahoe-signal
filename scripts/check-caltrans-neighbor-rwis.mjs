// Research only: official adjacent Caltrans district inventories, not a
// current-pavement adapter. Never turn missing coverage into a road status.
import {pathToFileURL} from 'node:url';
export const districtUrls=Object.freeze(Object.fromEntries([2,9,10].map(d=>[d,`https://cwwp2.dot.ca.gov/data/d${d}/rwis/rwisStatusD${String(d).padStart(2,'0')}.json`])));
const routes=new Set(['I-80','US-50','SR-28','SR-89','SR-88','SR-267','US-395']);
const numeric=v=>typeof v==='string'&&/^-?\d+(?:\.\d+)?$/.test(v)?Number(v):null;
const box=Object.freeze({south:38.6,north:39.6,west:-120.8,east:-119.3});
const within=(lat,lon)=>lat>=box.south&&lat<=box.north&&lon>=box.west&&lon<=box.east;
export function inspectDistrict(body,district){
 if(!Object.hasOwn(districtUrls,district)||!Array.isArray(body?.data)||!body.data.length||body.data.length>1000)throw Error('Invalid district listing');
 const entries=[],ids=new Set();
 for(const x of body.data){
  const r=x?.rwis,l=r?.location,p=r?.rwisData?.pavementSensorData;
  const lat=numeric(l?.latitude),lon=numeric(l?.longitude),count=numeric(p?.numEssPavementSensors);
  if(!r||typeof r.index!=='string'||!/^\d+$/.test(r.index)||ids.has(r.index)||l?.district!==String(district)||typeof l.route!=='string'||!l.route||typeof l.locationName!=='string'||!l.locationName||lat===null||Math.abs(lat)>90||lon===null||Math.abs(lon)>180)throw Error('Invalid or duplicate station identity');
  ids.add(r.index);
  const surfaceInventoryKnown=Number.isInteger(count)&&count>=0&&count<=8&&Array.isArray(p?.essPavementSensorTable)&&p.essPavementSensorTable.length===count;
  entries.push({index:r.index,name:l.locationName,route:l.route,lat,lon,surfaceInventoryKnown,pavementSensors:surfaceInventoryKnown?count:null});
 }
 const regional=entries.filter(r=>routes.has(r.route)&&within(r.lat,r.lon));
 return {district,listing:'read',total:entries.length,unknownSensorInventory:entries.filter(r=>!r.surfaceInventoryKnown).length,stationsWithPavement:entries.filter(r=>r.pavementSensors>0).length,regionalStations:regional.length,regionalWithPavement:regional.filter(r=>r.pavementSensors>0).length,regionalUnknown:regional.filter(r=>!r.surfaceInventoryKnown).length,regional};
}
export async function checkNeighborDistricts({fetcher=fetch,clock=Date.now}={}){
 const results=[];
 for(const [id,source] of Object.entries(districtUrls)){
  const district=Number(id),base={district,source};
  let response;
  try{response=await fetcher(source,{signal:AbortSignal.timeout(20000),redirect:'error',cache:'no-store',headers:{Accept:'application/json','Cache-Control':'no-cache','User-Agent':'RidgepopAudit/1.0 (https://ridgepop.com)'}})}catch{results.push({...base,listing:'source-unavailable'});continue}
  if(!response.ok){results.push({...base,listing:'source-unavailable',httpStatus:response.status});if([401,403,429,451].includes(response.status))break;continue}
  try{
   const max=2*1024*1024,reader=response.body.getReader();let size=0;const chunks=[];
   try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error('Response too large')}chunks.push(value)}}finally{reader.releaseLock()}
   const bytes=new Uint8Array(size);let off=0;for(const v of chunks){bytes.set(v,off);off+=v.byteLength}
   const report=inspectDistrict(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)),district);
   results.push({...base,...report});
  }catch{results.push({...base,listing:'report-invalid-or-unreadable'})}
 }
 // A denial stops the same-host sweep; omitted districts remain unknown.
 for(const [id,source] of Object.entries(districtUrls))if(!results.some(r=>r.district===Number(id)))results.push({district:Number(id),source,listing:'not-read-after-denial'});
 return {checkedAt:new Date(clock()).toISOString(),scope:'Official neighboring-district inventory only. Coarse regional coordinates and exact route labels are discovery candidates, not station identity, usable measurements, coverage or clearance.',region:box,results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await checkNeighborDistricts()));
