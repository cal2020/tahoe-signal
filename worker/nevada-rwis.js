// Direct public NDOT RWIS distributor; NOT a separate physical instrument.
// Reviewed on Dec 31 against the District 2 public dashboard and NV 511 names.
// Keep this source separate from verified 511 weather, restrictions and pavement.
export const RWIS_SOURCE='https://rwis.its.nv.gov/RWIS/';
export const RWIS_API=RWIS_SOURCE+'api/EssFlash/GetLatestByCenterId?id=2';
const rwisRoutes=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const rwisReviewed={
 'I-80':[[413,'I-80 Gold Ranch NI'],[414,'I-80 Gold Ranch']],
 'US-50':[[12,'US-50 Kahle Drive'],[14,'US-50 Glenbrook'],[54,'US-50 Spooner Summit'],[56,'US-50 Cave Rock'],[58,'US-50 Zephyr Cove'],[60,'US-50 Spooner/Carson'],[216,'US-50 Spooner/Carson NI'],[431,'US-50 Spooner/Carson SW']],
 'SR-431':[[10,'SR-431 Incline Village'],[40,'SR-431 Diamond Peak'],[42,'SR-431 Mt Rose Dugway'],[44,'SR-431 Bulls Eye'],[227,'SR-431 Mt Rose Summit']],
 'SR-207':[[26,'SR-207 Kingsbury']],
 'SR-28':[[48,'SR-28 Crystal Bay'],[50,'SR-28 Sand Harbor'],[52,'SR-28 Secret Creek'],[583,'SR28 Crystal Bay NI']],
 'I-580':[[16,'I-580 Washoe Valley'],[24,'I-580 Browns Creek'],[46,'I-580 S. Virginia'],[62,'US-395/US-50'],[64,'US-395 Airport Rd'],[74,'I-580 Reno Yard'],[88,'I-580 Arrowhead'],[222,'I-580 Washoe Valley NEW']],
 'SR-88':[]
};
const rwisStationById=new Map(Object.entries(rwisReviewed).flatMap(([route,rows])=>rows.map(([id,name])=>[id,{route,name}])));
const rwisStationName=x=>typeof x==='string'?x.replace(/ \([A-Z]\d+\)$/,''):'';
// NTCIP 1204 v03.08 §§5.6.10.5, 5.6.10.9, 5.8.6: direction is integer
// degrees (0=calm/variable, 361=error); precipitation 1/2=detected/not
// detected, 3=error. Neither field measures pavement or precipitation type.
// https://www.ntcip.org/file/2018/11/NTCIP1204v0308r3withErrata.pdf
const rwisFields={
 essAirTemperature:['airF',-80,130],essDewpointTemperature:['dewF',-100,130],essRelativeHumidity:['humidityPct',0,100],
 windSensorAvgSpeed:['windMph',0,220],windSensorGustSpeed:['gustMph',0,220],essVisibility:['visibilityFt',0,1000000],
 windSensorAvgDirection:['windDirectionDeg',0,360,true],windSensorGustDirection:['gustDirectionDeg',0,360,true],essPrecipYesNo:['precipitationCode',1,2,true]
};
// Explicit numeric error code, availability and source offset must all agree.
function rwisExactClock(s){
 if(typeof s!=='string'||!/^20\d{2}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(s))return null;
 const day=new Date(s.slice(0,10)+'T00:00:00Z'),t=Date.parse(s);
 return Number.isFinite(t)&&Number.isFinite(+day)&&day.toISOString().slice(0,10)===s.slice(0,10)?new Date(t).toISOString():null;
}
function rwisFieldValue(r,now,range){
 const observedAt=rwisExactClock(r.DateTime),time=Date.parse(observedAt),recent=!!observedAt&&time<=now&&now-time<=30*60000;
 const numeric=Number.isFinite(r.Value)&&Number.isFinite(r.ValueError)&&r.Value!==r.ValueError&&r.Value>=range[1]&&r.Value<=range[2]&&(!range[3]||Number.isInteger(r.Value));
 const valid=r.SensorAvailability==='SENSOR AVAILABLE'&&r.DataThere==='SENSOR AVAILABLE'&&numeric;
 return {observedAt,value:valid&&recent?r.Value:null,status:!valid?'unavailable':!recent?'expired-or-invalid-clock':'dated-reading'};
}
// The live NDOT dashboard shows Diamond Peak air temperature from
// table index 1 while index 2 explicitly reports NO DATA. A missing
// sibling is not a conflicting observation. Only accept a unique usable
// row when every sibling is explicitly absent and has distinct identity.
// Multiple measured rows (even identical values) remain ambiguous.
function rwisFieldRows(rows,now,range){
 if(rows.length===1)return rwisFieldValue(rows[0],now,range);
 const empty={observedAt:null,value:null,status:rows.length?'ambiguous':'unavailable'};
 if(rows.length<2||rows.some(r=>!Number.isInteger(r.SensorId)||r.SensorId<0||!Number.isInteger(r.TableIndex)||r.TableIndex<0)||new Set(rows.map(r=>r.SensorId+':'+r.TableIndex)).size!==rows.length)return empty;
 const notMeasured=r=>['NO DATA','NO SENSOR'].includes(r.DataThere)||r.SensorAvailability==='NO SENSOR'&&r.DataThere==='NO SENSOR';
 const measured=rows.filter(r=>!notMeasured(r));
 if(measured.length!==1)return empty;
 const value=rwisFieldValue(measured[0],now,range);
 return {...value,sensorId:measured[0].SensorId,tableIndex:measured[0].TableIndex,unavailableSiblingCount:rows.length-1};
}
const rwisBlank=now=>({source:RWIS_SOURCE,checkedAt:new Date(now).toISOString(),status:'unavailable',listed:null,stations:[],issues:[],expected:rwisStationById.size});
export function parseDirectRWIS(body,now=Date.now()){
 if(!Array.isArray(body)||!body.length||body.length>200||body.some(g=>!Array.isArray(g)||!g.length||g.length>80))throw Error('Invalid direct RWIS inventory');
 const result={...rwisBlank(now),status:'listed',listed:body.length},seen=new Set();
 for(const group of body){
  const id=group[0]?.EssId,r=rwisStationById.get(id);
  if(!r)continue;
  if(seen.has(id)){result.issues.push('Duplicate station '+id);continue}
  seen.add(id);
  // Fixed ID and name, exact center, consistent coordinates/activation metadata.
  const first=group[0],activation=first.IsActive===true?'active':first.IsActive===false?'inactive':'unknown';
  const lat=first.LatitudeInMicroDegs,lon=first.LongitudeInMicroDegs;
  if(!Number.isInteger(lat)||!Number.isInteger(lon)||lat<38800000||lat>39700000||lon< -120100000||lon> -119600000||
     group.some(x=>x?.EssId!==id||x.CenterId!==2||rwisStationName(x.DeviceDescription)!==r.name||x.LatitudeInMicroDegs!==lat||x.LongitudeInMicroDegs!==lon||x.IsActive!==first.IsActive)){
   result.issues.push('Station identity or metadata mismatch '+id);continue;
  }
  const values={};
  for(const [param,range] of Object.entries(rwisFields)){
   const matching=group.filter(x=>x.Parameter===param);
   values[range[0]]=rwisFieldRows(matching,now,range);
  }
  result.stations.push({id:String(id),...r,activation,fields:values});
 }
 // Entire duplicated station is ambiguous, not the first row winning.
 const dup=new Set(result.issues.filter(x=>x.startsWith('Duplicate station ')).map(x=>x.split(' ').at(-1)));
 result.stations=result.stations.filter(s=>!dup.has(s.id));
 for(const [id] of rwisStationById)if(!result.stations.some(s=>s.id===String(id)))result.issues.push('Reviewed station missing or invalid '+id);
 if(result.issues.length)result.status='partial';
 return result;
}
export async function fetchDirectRWIS(fetchJSON,clock=Date.now){
 try{return parseDirectRWIS(await fetchJSON(RWIS_API),clock())}
 catch{return rwisBlank(clock())}
}
const rwisUsable=s=>Object.values(s.fields).some(f=>f.status==='dated-reading');
function rwisSummarize(stations,route=null){
 return {expected:route?rwisReviewed[route].length:rwisStationById.size,listed:stations.length,recentTimestamped:stations.filter(rwisUsable).length,
  active:stations.filter(s=>s.activation==='active'&&rwisUsable(s)).length,activationUnconfirmed:stations.filter(s=>s.activation!=='active'&&rwisUsable(s)).length,
  agreesWith511:stations.filter(s=>Object.values(s.fields).some(f=>f.agreesWith511===true)).length};
}
function rwisCompareField(f,matches,key,checkedAt){
 // A matching minute and value corroborate distribution, not independent
 // hardware. Different values within the minute do not establish which is
 // correct, nor prove that the two feeds sampled at the exact same second.
 const basis=Date.parse(checkedAt),recent=t=>Number.isFinite(Date.parse(t))&&Date.parse(t)<=basis&&basis-Date.parse(t)<=30*60000;
 if(f.status!=='dated-reading'||!Number.isFinite(f.value)||!recent(f.observedAt))return {status:'direct-unavailable'};
 if(!matches.length)return {status:'primary-not-listed'};
 if(matches.length!==1)return {status:'primary-ambiguous'};
 const p=matches[0];
 if(p.stale!==false||!Number.isFinite(p[key])||!recent(p.observedAt))return {status:'primary-unavailable'};
 const value=p[key],observedAt=p.observedAt,sameMinute=Math.floor(Date.parse(f.observedAt)/60000)===Math.floor(Date.parse(observedAt)/60000);
 return {status:!sameMinute?'different-observation-minute':f.value===value?'matched':'different-value-same-minute',value,observedAt};
}
export function attachDirectRWIS(nevada,direct){
 const existing=[...(nevada.groups||[]),nevada.approach88].filter(Boolean);
 const stations=direct.stations.map(s=>{
  const matches=existing.find(g=>g.route===s.route)?.stations?.filter(row=>row.name===s.name)||[];
  const fields=Object.fromEntries(Object.entries(s.fields).map(([key,f])=>{
   if(!['airF','gustMph'].includes(key))return [key,f];
   const comparison511=rwisCompareField(f,matches,key,direct.checkedAt);
   return [key,{...f,agreesWith511:comparison511.status==='matched',comparison511}];
  }));
  return {...s,fields};
 });
 const make=g=>{
  const rows=stations.filter(s=>s.route===g.route);
  return {...g,directRWIS:{source:direct.source,checkedAt:direct.checkedAt,status:direct.status,coverage:rwisSummarize(rows,g.route),stations:rows}};
 };
 return {...nevada,groups:(nevada.groups||[]).map(make),approach88:nevada.approach88?make(nevada.approach88):nevada.approach88,
  directRWIS:{source:direct.source,checkedAt:direct.checkedAt,status:direct.status,districtListed:direct.listed,issues:direct.issues,coverage:rwisSummarize(stations),groups:Object.fromEntries(rwisRoutes.map(r=>[r,rwisSummarize(stations.filter(s=>s.route===r),r)]))}};
}
// Safe, bounded durable/public receipt; no weather-source result alters road comparisons.
export function rwisReceipt(r){
 if(!r||!['listed','partial','unavailable'].includes(r.status)||!Number.isFinite(Date.parse(r.checkedAt)))return null;
 const counts=o=>Object.fromEntries(['expected','listed','recentTimestamped','active','activationUnconfirmed','agreesWith511'].map(k=>[k,Number.isSafeInteger(o?.[k])&&o[k]>=0&&o[k]<=200?o[k]:null]));
 return {status:r.status,checkedAt:r.checkedAt,districtListed:Number.isSafeInteger(r.districtListed)&&r.districtListed>0&&r.districtListed<=200?r.districtListed:null,
  coverage:counts(r.coverage),groups:Object.fromEntries(rwisRoutes.map(k=>[k,counts(r.groups?.[k])]))};
}
