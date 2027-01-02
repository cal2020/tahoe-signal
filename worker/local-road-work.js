// Public municipal construction schedules, not Nevada 511 restrictions or live clearance.
// The city may publish a multi-day range with weekday/hour exceptions in its notice.
export const CARSON_WORK_MAP='https://experience.arcgis.com/experience/a38b2c5a341d46d393cfad16ad64401f';
const carsonWorkRoot='https://services5.arcgis.com/C0ejqMIMxJZHALms/arcgis/rest/services/RoadClosures_Public2/FeatureServer';
// The Reno web map repeats its line layer in category-filtered views; query each
// underlying layer exactly once. Records are schedules, not live traffic.
export const RENO_WORK_MAP='https://pwmaps.reno.gov/portal/apps/experiencebuilder/experience/?id=14b360da0a6c4c8faa1d59ff05473b9d';
const renoWorkRoot='https://pwmaps.reno.gov/server/rest/services/PublicWorks/Reno_Road_Construction_VIEW/MapServer';
const renoWorkLayers=[['projects',1],['maintenance',0],['detours',2]];
const carsonWorkLayers=[['closures',1],['blocks',0],['detours',2]];
const carsonWorkFields='OBJECTID,street,description,starttime,endtime,last_edited_date,activeincid';
const carsonWorkDay=86400000;
function carsonWorkStamp(t){return new Date(t).toISOString().slice(0,19).replace('T',' ')}
export function carsonWorkQuery(layer,now){
 return workQuery(carsonWorkRoot,layer,now);
}
export function renoWorkQuery(layer,now){return workQuery(renoWorkRoot,layer,now)}
function workQuery(root,layer,now){
 return root+'/'+layer+'/query?'+new URLSearchParams({f:'json',where:"endtime >= TIMESTAMP '"+carsonWorkStamp(now)+"' AND starttime <= TIMESTAMP '"+carsonWorkStamp(now+2*carsonWorkDay)+"'",outFields:carsonWorkFields,returnGeometry:'false',orderByFields:'starttime ASC,OBJECTID ASC',resultRecordCount:'100'});
}
function carsonWorkBlank(kind,reason='source-response-unverified'){return {kind,status:'unavailable',listed:null,invalid:null,notices:[],reason}}
function carsonWorkDate(t){return Number.isSafeInteger(t)&&t>=Date.UTC(2000,0,1)&&t<=Date.UTC(2100,0,1)}
function carsonWorkText(v,n){return typeof v==='string'&&v.trim()&&v.length<=n?v.trim().replace(/\s+/g,' '):null}
export function parseCarsonWork(body,kind,now){
 const blank=carsonWorkBlank(kind);
 if(body?.error)return {...blank,reason:'publisher-error'};
 if(body?.exceededTransferLimit===true||Array.isArray(body?.features)&&body.features.length>100)return {...blank,reason:'inventory-truncated'};
 if(body?.objectIdFieldName==='OBJECTID'&&Array.isArray(body?.features)&&body.features.length===0)return {...blank,status:'listed',listed:0,invalid:0,reason:null};
 const fields=Object.fromEntries((Array.isArray(body?.fields)?body.fields:[]).map(f=>[f?.name,f?.type]));
 if(!Array.isArray(body?.features)||fields.OBJECTID!=='esriFieldTypeOID'||['starttime','endtime','last_edited_date'].some(k=>fields[k]!=='esriFieldTypeDate')||['street','description','activeincid'].some(k=>fields[k]!=='esriFieldTypeString'))return {...blank,reason:'schema-unverified'};
 const rows=body.features.map(f=>f?.attributes),ids=rows.map(r=>r?.OBJECTID);
 if(ids.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(ids).size!==ids.length)return {...blank,reason:'record-identity-unverified'};
 const notices=[],rejectedReasons={};
 for(const r of rows){
  const street=carsonWorkText(r.street,200),description=carsonWorkText(r.description,4000),start=r.starttime,end=r.endtime,edited=r.last_edited_date;
  const reason=!street||!description?'missing-notice-text':!carsonWorkDate(start)||!carsonWorkDate(end)||start>end||!carsonWorkDate(edited)||edited>now?'invalid-record-clock':end<now||start>now+2*carsonWorkDay?'outside-query-window':![null,'Yes','No'].includes(r.activeincid)?'unrecognized-incident-flag':null;
  if(reason){rejectedReasons[reason]=(rejectedReasons[reason]||0)+1;continue}
  notices.push({id:r.OBJECTID,street,description,startAt:new Date(start).toISOString(),endAt:new Date(end).toISOString(),editedAt:new Date(edited).toISOString(),incidentFlag:r.activeincid});
 }
 const invalid=rows.length-notices.length;
 return {...blank,status:invalid?'partial':'listed',listed:rows.length,invalid,notices,reason:invalid?'invalid-records':null,...(invalid?{rejectedReasons}:{})};
}
export async function fetchCarsonWork(fetchJSON,clock=Date.now){return fetchMunicipalWork(fetchJSON,clock,carsonWorkLayers,carsonWorkQuery,CARSON_WORK_MAP,'Carson City municipal road work')}
export async function fetchRenoWork(fetchJSON,clock=Date.now){return fetchMunicipalWork(fetchJSON,clock,renoWorkLayers,renoWorkQuery,RENO_WORK_MAP,'Reno municipal road work')}
async function fetchMunicipalWork(fetchJSON,clock,definitions,query,source,scope){
 const now=Math.floor(clock()/1000)*1000,layers=await Promise.all(definitions.map(async ([kind,layer])=>{
  try{return parseCarsonWork(await fetchJSON(query(layer,now)),kind,now)}catch(error){const status=/^Source returned (\d{3})$/.exec(error?.message||'');return {...carsonWorkBlank(kind,status?'http-error':error?.name==='TimeoutError'?'request-timeout':'request-failed'),...(status?{httpStatus:Number(status[1])}:{})}}
 }));
 return {source,scope,checkedAt:new Date(now).toISOString(),windowEnd:new Date(now+2*carsonWorkDay).toISOString(),status:layers.every(l=>l.status==='listed')?'listed':layers.every(l=>l.status==='unavailable')?'unavailable':'partial',layers};
}
