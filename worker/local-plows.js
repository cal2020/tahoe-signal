// County-published public map, not a dispatch API or a pavement sensor.
// Aggregate only the timestamped GPS rows in the official Incline map extent.
// No equipment identities or individual equipment locations leave this service.
export const LOCAL_PLOW_SOURCE='https://www.washoecounty.gov/csd/operations/op-roads/snow-ice/snow_ice_ops_incline.php';
export const LOCAL_PLOW_EXTENT='-120.0126,39.2121,-119.8984,39.2903';
const localPlowRoot='https://utility.arcgis.com/usrsvcs/servers/6c41265a990641519c0a05fe4394d5a7/rest/services/Assets/Assets_SnowRemoval/MapServer/36/query?';
const localPlowScope={f:'json',where:'1=1',geometry:LOCAL_PLOW_EXTENT,geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',returnGeometry:'false',cacheHint:'false'};
export const LOCAL_PLOW_QUERY=localPlowRoot+new URLSearchParams({...localPlowScope,outFields:'OBJECTID,LastLocationTime',resultRecordCount:'100'}).toString();
// A different query on the same public layer: count rows and verify the
// newest observation clock. This detects mismatches without exposing IDs.
export const LOCAL_PLOW_STATS_QUERY=localPlowRoot+new URLSearchParams({...localPlowScope,outStatistics:JSON.stringify([
 {statisticType:'count',onStatisticField:'OBJECTID',outStatisticFieldName:'equipment_count'},
 {statisticType:'max',onStatisticField:'LastLocationTime',outStatisticFieldName:'latest_gps'}
])}).toString();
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
function parseLocalPlowStats(body){
 if(body?.error||body?.exceededTransferLimit===true||!Array.isArray(body?.features)||body.features.length!==1||!Array.isArray(body.fields)||!body.fields.some(f=>f.name==='equipment_count'&&['esriFieldTypeInteger','esriFieldTypeSmallInteger','esriFieldTypeBigInteger'].includes(f.type))||!body.fields.some(f=>f.name==='latest_gps'&&f.type==='esriFieldTypeDate'))return null;
 const row=body.features[0]?.attributes,count=row?.equipment_count,latest=row?.latest_gps;
 if(!Number.isSafeInteger(count)||count<0||count>100||!(latest===null||Number.isSafeInteger(latest))||count===0&&latest!==null)return null;
 return {count,latest};
}
export async function fetchLocalPlows(fetchJSON,clock=Date.now){
 const read=async url=>{try{return await fetchJSON(url)}catch{return null}};
 const [rows,stats]=await Promise.all([read(LOCAL_PLOW_QUERY),read(LOCAL_PLOW_STATS_QUERY)]);
 const now=clock(),result=parseLocalPlows(rows,now),summary=parseLocalPlowStats(stats);
 if(result.status==='unavailable'||!summary)return {...localPlowBlank(now),agreement:{state:'unavailable',rowCount:result.listed,aggregateCount:summary?.count??null}};
 const rawClocks=rows.features.map(f=>f.attributes.LastLocationTime);
 const rawValid=rawClocks.every(t=>t===null||Number.isSafeInteger(t));
 const numeric=rawClocks.filter(Number.isSafeInteger);
 const newest=numeric.length?Math.max(...numeric):null;
 if(!rawValid||result.listed!==summary.count||newest!==summary.latest)return {...localPlowBlank(now),status:'disputed',agreement:{state:'disputed',rowCount:result.listed,aggregateCount:summary.count}};
 return {...result,agreement:{state:'matched',rowCount:result.listed,aggregateCount:summary.count}};
}
// ArcGIS's public layer advertises a 30-second upstream cache. Do not add
// a Worker/subrequest cache on top of it, especially for an empty result.
export async function readLocalPlowJSON(url){
 const r=await fetch(url,{headers:{'User-Agent':'TahoeSignal/1.0 (Tahoe road conditions dashboard)','Accept':'application/json','Cache-Control':'no-cache'},cache:'no-store',signal:AbortSignal.timeout(7000)});
 if(!r.ok)throw Error('County source unavailable');
 return r.json();
}
