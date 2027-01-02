// Independently compare the exact query window in production with all three
// public municipal layers. Preserve unavailable/partial evidence without
// calling it a listing pass or inferring lane status.
import {pathToFileURL} from 'node:url';
const DEFAULT_ORIGIN=process.env.RIDGEPOP_URL||'https://ridgepop.com';
const stamp=t=>new Date(t).toISOString();
const sql=t=>stamp(t).slice(0,19).replace('T',' ');
export async function checkLiveMunicipalAgreement({fetcher=fetch,clock=Date.now,origin=DEFAULT_ORIGIN,reno=false}={}){
 const source=reno?'https://pwmaps.reno.gov/portal/apps/experiencebuilder/experience/?id=14b360da0a6c4c8faa1d59ff05473b9d':'https://experience.arcgis.com/experience/a38b2c5a341d46d393cfad16ad64401f';
 const root=reno?'https://pwmaps.reno.gov/server/rest/services/PublicWorks/Reno_Road_Construction_VIEW/MapServer':'https://services5.arcgis.com/C0ejqMIMxJZHALms/arcgis/rest/services/RoadClosures_Public2/FeatureServer';
 const layers=reno?[['projects',1],['maintenance',0],['detours',2]]:[['closures',1],['blocks',0],['detours',2]];
 async function read(url){
  const startedAt=stamp(clock());let r;
  try{r=await fetcher(url,{signal:AbortSignal.timeout(20000),cache:'no-store',headers:{'Accept':'application/json','Cache-Control':'no-cache'}})}
  catch(e){return {data:null,receipt:{url,startedAt,checkedAt:stamp(clock()),state:e?.name==='TimeoutError'?'request-timeout':'request-failed'}}}
  const receipt={url,startedAt,checkedAt:stamp(clock()),httpStatus:r.status,date:r.headers.get('date'),lastModified:r.headers.get('last-modified')};
  if(!r.ok)return {data:null,receipt:{...receipt,state:'http-error'}};
  try{const data=await r.json();return {data:data?.error?null:data,receipt:{...receipt,state:data?.error?'publisher-error':'response-read'}}}
  catch{return {data:null,receipt:{...receipt,state:'response-invalid'}}}
 }
 const appRead=await read(origin+(reno?'/api/reno-road-work':'/api/local-road-work'));
 const app=appRead.data,checked=Date.parse(app?.checkedAt),end=Date.parse(app?.windowEnd),now=clock();
 const scope='Municipal published schedules only; not current highway restrictions, lane status or road clearance.';
 const appIdentity=app?.source===source&&Number.isFinite(checked)&&checked<=now&&now-checked<300000&&end-checked===172800000&&Array.isArray(app.layers)&&app.layers.length===3&&layers.every(([k])=>app.layers.filter(l=>l?.kind===k).length===1);
 const base={city:reno?'Reno':'Carson City',scope,appReceipt:appRead.receipt,appStatus:app?.status??null,appCheckedAt:app?.checkedAt??null,windowEnd:app?.windowEnd??null};
 if(!appIdentity)return {...base,status:'municipal-listing-agreement-incomplete',matchedLayers:0,totalLayers:3,issues:['App source, exact query window or layer roster not verified'],matches:[]};
 const matches=await Promise.all(layers.map(async ([kind,n])=>{
  const fields='OBJECTID,street,description,starttime,endtime,last_edited_date,activeincid';
  const params=new URLSearchParams({f:'json',where:"endtime >= TIMESTAMP '"+sql(checked)+"' AND starttime <= TIMESTAMP '"+sql(end)+"'",outFields:fields,returnGeometry:'false',orderByFields:'starttime ASC,OBJECTID ASC',resultRecordCount:'100'});
  const sourceRead=await read(root+'/'+n+'/query?'+params),original=sourceRead.data,layer=app.layers.find(l=>l.kind===kind);
  const info={kind,appState:layer.status,appReason:layer.reason??null,appListed:layer.listed??null,appInvalid:layer.invalid??null,receipt:sourceRead.receipt,sourceCount:Array.isArray(original?.features)?original.features.length:null,matched:0};
  if(!original||!Array.isArray(original.features)||original.exceededTransferLimit===true||original.features.length>100)return {...info,state:'source-incomplete'};
  const schema=Object.fromEntries((Array.isArray(original.fields)?original.fields:[]).map(f=>[f?.name,f?.type]));
  const typedSchema=schema.OBJECTID==='esriFieldTypeOID'&&['street','description','activeincid'].every(k=>schema[k]==='esriFieldTypeString')&&['starttime','endtime','last_edited_date'].every(k=>schema[k]==='esriFieldTypeDate');
  // ArcGIS MapServer may omit objectIdFieldName on a zero-result layer
  // while retaining the complete typed fields. Either exact identifier on
  // an empty inventory or full typed schema is qualified; a bare [] is not.
  const sourceSchemaEvidence={typedSchema,explicitObjectId:original.objectIdFieldName==='OBJECTID'};
  if(!typedSchema&&!(original.features.length===0&&sourceSchemaEvidence.explicitObjectId))return {...info,sourceSchemaEvidence,state:'source-schema-unverified'};
  if(layer.status!=='listed'||layer.invalid!==0||!Array.isArray(layer.notices)||layer.listed!==original.features.length||layer.notices.length!==original.features.length)return {...info,state:'app-incomplete-or-count-mismatch'};
  const ids=original.features.map(f=>f?.attributes?.OBJECTID);
  if(ids.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(ids).size!==ids.length)return {...info,state:'source-identity-unverified'};
  const safeText=v=>typeof v==='string'&&v.trim()?v.trim().replace(/\s+/g,' '):null;
  const time=v=>Number.isSafeInteger(v)&&v>=Date.UTC(2000,0,1)&&v<=Date.UTC(2100,0,1)?stamp(v):null;
  let matched=0;
  for(const {attributes:a} of original.features){
   const records=layer.notices.filter(r=>r?.id===a.OBJECTID),r=records[0],street=safeText(a.street),description=safeText(a.description),startAt=time(a.starttime),endAt=time(a.endtime),editedAt=time(a.last_edited_date);
   if(records.length===1&&street&&description&&startAt&&endAt&&editedAt&&a.starttime<=a.endtime&&a.starttime<=end&&a.endtime>=checked&&a.last_edited_date<=checked&&[null,'Yes','No'].includes(a.activeincid)&&r.street===street&&r.description===description&&r.startAt===startAt&&r.endAt===endAt&&r.editedAt===editedAt&&r.incidentFlag===a.activeincid)matched++;
  }
  return {...info,sourceSchemaEvidence,matched,state:matched===original.features.length?'matched-source':'field-mismatch'};
 }));
 const matchedLayers=matches.filter(m=>m.state==='matched-source').length;
 return {...base,status:matchedLayers===3&&app.status==='listed'?'municipal-listing-agreement-verified':'municipal-listing-agreement-incomplete',matchedLayers,totalLayers:3,matches};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await checkLiveMunicipalAgreement({reno:process.argv.includes('--reno')});
 console.log(JSON.stringify(result,null,2));
 if(result.status!=='municipal-listing-agreement-verified')process.exitCode=1;
}
