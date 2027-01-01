// County-published public map, not a dispatch API or a pavement sensor.
// Aggregate only the timestamped GPS rows in the official Incline map extent.
// No equipment identities or individual locations leave this service.
export const LOCAL_PLOW_SOURCE='https://www.washoecounty.gov/csd/operations/op-roads/snow-ice/snow_ice_ops_incline.php';
export const LOCAL_PLOW_EXTENT='-120.0126,39.2121,-119.8984,39.2903';
export const LOCAL_PLOW_QUERY='https://utility.arcgis.com/usrsvcs/servers/6c41265a990641519c0a05fe4394d5a7/rest/services/Assets/Assets_SnowRemoval/MapServer/36/query?'+new URLSearchParams({
 f:'json',where:'1=1',geometry:LOCAL_PLOW_EXTENT,geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',returnGeometry:'false',outFields:'OBJECTID,LastLocationTime',resultRecordCount:'100'
}).toString();
function localPlowBlank(now){return {source:LOCAL_PLOW_SOURCE,scope:'Incline Village / Crystal Bay public map extent',checkedAt:new Date(now).toISOString(),status:'unavailable',listed:null,observations:[],invalid:null};}
export function parseLocalPlows(body,now=Date.now()){
 const result=localPlowBlank(now);
 if(body?.error||!Array.isArray(body?.features)||body.features.length>100||body.exceededTransferLimit===true||!Array.isArray(body.fields)||!body.fields.some(f=>f.name==='LastLocationTime'&&f.type==='esriFieldTypeDate')||!body.fields.some(f=>f.name==='OBJECTID'&&f.type==='esriFieldTypeOID'))return result;
 const rows=body.features.map(f=>f?.attributes),ids=rows.map(r=>r?.OBJECTID);
 if(ids.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(ids).size!==ids.length)return result;
 const valid=rows.map(r=>r.LastLocationTime).filter(t=>Number.isSafeInteger(t)&&t>=Date.UTC(2000,0,1)&&t<=now);
 return {...result,status:valid.length===rows.length?'listed':'partial',listed:rows.length,invalid:rows.length-valid.length,
  observations:valid.sort((a,b)=>b-a).map(t=>new Date(t).toISOString())};
}
export async function fetchLocalPlows(fetchJSON,clock=Date.now){
 try{return parseLocalPlows(await fetchJSON(LOCAL_PLOW_QUERY),clock())}
 catch{return localPlowBlank(clock())}
}
