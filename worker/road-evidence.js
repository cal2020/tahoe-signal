import {readRwisDelimited} from './rwis-delimited.js';
import {sourceTransportFailure} from './source-check.js';
import {avalancheScopeConflict} from './nws-alert-scope.js';
// Independent evidence layers. A weather station, traffic event or receipt time
// must never fill in a missing road restriction or pavement observation.
import {parseNevadaRoads,nevadaObservation,parsePavement} from './observations.js';
import {nvSegmentCurrentAt,reconcileNVTrafficIssue} from './road-policy.js';
const nvRoadSite='https://www.nvroads.com/roadconditions';
const nvEventSite='https://www.nvroads.com/list/events/traffic';
const nvWeatherSite='https://www.nvroads.com/list/weatherstations';
const evidenceRoutes=['I-80','US-50','SR-431','SR-207','SR-28','I-580'];
const signRoutes=[...evidenceRoutes,'SR-88'];
const signQueries=route=>route==='SR-88'?['SR-88','NV-88','88']:[route];
// Exact public 511 stretch names in the Dec 31 inventory. A match checks
// listing coverage only. Renamed, missing or retained stretches stay unverified.
const nvKnownStretches={
 "I-580": [
  "From Eastlake Blvd to US-395-ALT",
  "From SR-431 (Mt. Rose Hwy) to I-80",
  "From US-395 to Eastlake Blvd",
  "From US-395-ALT to SR-431 (Mt. Rose Hwy)"
 ],
 "I-80": [
  "From California border to Mile Marker WA-5 (Boomtown Casino)",
  "From Keystone Ave (Exit 12) to McCarran Blvd East (Exit 19)",
  "From Mile Marker WA-5 (Boomtown Casino) to Mogul, Nevada (Exit 7)",
  "From Mogul, Nevada (Exit 7) to Robb Dr (Exit 9)",
  "From Robb Dr (Exit 9) to Keystone Ave (Exit 12)"
 ],
 "SR-88": [
  "From California border to US-395"
 ],
 "SR-207": [
  "From Dagget Pass Chain-Up Area to Mile Marker DO-7",
  "From Mile Marker DO-7 to SR-206",
  "From US-50 to Dagget Pass Chain-Up Area"
 ],
 "SR-28": [
  "From Memorial Point Scenic Overlook to SR-431 (Mt. Rose Hwy)",
  "From SR-431 (Mt. Rose Hwy) to Crystal Bay, Nevada",
  "From Secret Harbor Chain Up Area to Memorial Point Scenic Overlook",
  "From US-50 to Secret Harbor Chain Up Area"
 ],
 "SR-431": [
  "From Diamond Peak to Incline Lake Recreation Area",
  "From Douglas Fir Dr to Timberline Dr",
  "From Fairview Blvd to Diamond Peak",
  "From Incline Lake Recreation Area to Mt. Rose (Mile Marker 10)",
  "From Mt. Rose (Mile Marker 10) to Old Mt. Rose Hwy",
  "From Old Mt. Rose Hwy to Sunridge Dr",
  "From SR-28 to Fairview Blvd",
  "From Sunridge Dr to Douglas Fir Dr",
  "From Thomas Creek Road to S. Virginia St",
  "From Timberline Dr to Thomas Creek Rd",
  "From Wedge Pkwy to US-395-ALT"
 ],
 "US-50": [
  "From California border to Glenbrook, Nevada",
  "From Carson City line to Mile Marker CC-1",
  "From Glenbrook, Nevada to SR-28",
  "From Mile Marker CC-1 to Mile Marker CC-6",
  "From Mile Marker CC-6 to US-395",
  "From SR-28 to Carson City line"
 ]
};
function nvMissingStretches(route,segments){
 const names=new Set(segments.filter(s=>!s.missingFromLatest).map(s=>s.segment));
 return (nvKnownStretches[route]||[]).filter(s=>!names.has(s));
}
const evidenceDate=value=>nevadaObservation({lastUpdated:value}).observedAt;
const evidenceValid=(at,now,minutes=30)=>Number.isFinite(Date.parse(at))&&Date.parse(at)<=now+300000&&now-Date.parse(at)<=minutes*60000;
const evidenceText=value=>typeof value==='string'?value.replace(/<[^>]*>/g,' ').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim().slice(0,450):'';

// The public list API caps each page at 100. The Reno dispatch region is wider
// than the trip area, so the route filters apply after collecting both pages.
export async function nvList(fetchJSON,name,searchValue,mirror=false){
 if(!['traffic','RoadConditions','WeatherStations','MessageSigns'].includes(name))throw Error('Unsupported Nevada list');
 const rows=[],seen=new Set();let total;
 for(let page=0;page<4;page++){
  const query={columns:[],order:[],start:rows.length,length:100,search:{value:searchValue??(name==='RoadConditions'?'Reno':'')}};
  const url=new URL('https://'+(mirror?'prod-nv.ibi511.com':'www.nvroads.com')+'/List/GetData/'+name);
  url.searchParams.set('query',JSON.stringify(query));url.searchParams.set('lang','en');
  const result=await fetchJSON(url.href);
  if(!Number.isInteger(result?.recordsFiltered)||!Array.isArray(result.data)||result.recordsFiltered<0||result.recordsFiltered>400||total!=null&&total!==result.recordsFiltered)throw Error('Invalid or changed Nevada page');
  total=result.recordsFiltered;
  for(const row of result.data){
   const id=row?.DT_RowId??row?.id,key=(row?.layerName||name)+':'+id;
   if(id==null||seen.has(key))throw Error('Unstable Nevada list');
   rows.push(row);seen.add(key);
  }
  if(rows.length===total)return rows;
  if(!result.data.length||rows.length>total)break;
 }
 throw Error('Partial Nevada list');
}

// The two public 511 list hosts are the same provider. An explicit access
// denial or rate limit pauses further public list queries for this sweep,
// including pagination and alternate-host requests. Already initiated reads
// can complete; unrelated official feeds and the authorized API are separate.
// Bound concurrent public list requests across foreground/background reads
// within the same worker isolate. A denial is a provider receipt, not data.
// Subsequent sweeps preserve the original denial clock and perform no
// public-list requests until the pause ends. Official independent sources
// and the separately authorized developer API never enter this controller.
const sourcePauseMinimum=status=>status===451?6*3600000:status===429?3600000:30*60000;
export function createNVPublicCooldown(clock=Date.now,parallel=3){
 let receipt=null,active=0;const waiting=[];
 const blocked=()=>receipt&&clock()<Date.parse(receipt.retryAt)?receipt:null;
 const deny=(failure,retryAfter)=>{
  const previous=blocked();
  const at=clock(),minimum=sourcePauseMinimum(failure.httpStatus);
  // Retry-After may be delta-seconds or a standard HTTP date. Respect any
  // valid later time; malformed or earlier values never shorten the pause.
  const value=typeof retryAfter==='string'?retryAfter.trim():'',requested=/^\d+$/.test(value)?at+Number(value)*1000:Date.parse(value);
  const retry=Math.max(at+minimum,Number.isFinite(requested)&&requested<=8640000000000000?requested:0);
  if(previous){if(retry>Date.parse(previous.retryAt))previous.retryAt=new Date(retry).toISOString();return previous}
  receipt={...failure,checkedAt:new Date(at).toISOString(),retryAt:new Date(retry).toISOString()};
  return receipt;
 };
 const run=async task=>{
  if(active>=parallel)await new Promise(resolve=>waiting.push(resolve));
  else active++;
  try{return await task()}finally{const next=waiting.shift();if(next)next();else active--}
 };
 return {clock,blocked,deny,run};
}
// Keep a provider's refusal across Worker restarts and overlapping isolates.
// A read from storage is not a new source observation. Independent providers
// have independent fixed keys. Never shorten an existing active pause.
function validStoredSourcePause(value,row,key,now){
 if(!value||typeof value!=='object'||![401,403,429,451].includes(value.httpStatus))return false;
 const checked=Date.parse(value.checkedAt),retry=Date.parse(value.retryAt);
 if(!Number.isFinite(checked)||!Number.isFinite(retry)||checked>now||retry<checked+sourcePauseMinimum(value.httpStatus)||new Date(checked).toISOString()!==value.checkedAt||new Date(retry).toISOString()!==value.retryAt||row.observed!==value.checkedAt)return false;
 if(key===nvPauseKey)return ['www.nvroads.com','prod-nv.ibi511.com'].includes(value.host)&&['traffic','RoadConditions','WeatherStations','MessageSigns','MapMarkers'].includes(value.name)&&typeof value.query==='string'&&value.query.length<=100;
 if(key===pavementPauseKeys.direct)return value.host==='cwwp2.dot.ca.gov'&&[3,10].includes(value.district);
 try{
  const u=new URL(value.url);
  if(u.protocol!=='https:'||u.username||u.password||u.hash)return false;
  if(key===pavementPauseKeys.iem)return u.hostname==='mesonet.agron.iastate.edu'&&['/api/1/currents.json','/cgi-bin/request/rwis.py'].includes(u.pathname);
  if(key===pavementPauseKeys.madis)return u.hostname==='madis-data.ncep.noaa.gov'&&u.pathname==='/madisPublic/cgi-bin/madisXmlPublicDir';
 }catch{}
 return false;
}
async function persistentSourceCooldown(guard,db,key){
 if(!db)return guard;
 let stored=null,storage='unverified';
 const blocked=()=>{
  const local=guard.blocked(),remote=stored&&guard.clock()<Date.parse(stored.retryAt)?stored:null;
  if(!local)return remote;
  if(!remote)return local;
  return Date.parse(remote.retryAt)>=Date.parse(local.retryAt)?remote:local;
 };
 const refresh=async()=>{
  try{
   const row=await db.prepare('SELECT payload, observed FROM evidence_cache WHERE cache_key=?').bind(key).first();
   const value=row?JSON.parse(row.payload):null;
   if(row&&!validStoredSourcePause(value,row,key,guard.clock()))throw Error('Invalid stored source pause');
   // On a failed read, retain any earlier known pause rather than opening
   // the gate. Expired stored receipts do not prohibit a new request.
   if(!stored||guard.clock()>=Date.parse(stored.retryAt)||value&&Date.parse(value.retryAt)>Date.parse(stored.retryAt))stored=value;
   storage='available';
  }catch{storage='unverified'}
 };
 await refresh();
 return {
  clock:guard.clock,blocked,storage:()=>storage,
  // Recheck readable durable state before each queued request. An unreadable
  // pause is not a blank ledger and does not grant permission to retry. A
  // later sweep may recover storage, but do not spin on a failed read here.
  run:task=>guard.run(async()=>{if(!blocked()&&storage==='available')await refresh();return task()}),
  deny:async (failure,retryAfter)=>{
   const receipt={...guard.deny(failure,retryAfter)};
   // Retain the first active refusal and atomically extend only its deadline.
   // The WHERE guard also prevents out-of-order writes shortening a pause.
   try{
    await db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
     ON CONFLICT(cache_key) DO UPDATE SET
       payload=CASE WHEN json_valid(evidence_cache.payload) AND json_extract(evidence_cache.payload,'$.retryAt')>excluded.observed
         THEN json_set(evidence_cache.payload,'$.retryAt',json_extract(excluded.payload,'$.retryAt'))
         ELSE excluded.payload END,
       observed=CASE WHEN json_valid(evidence_cache.payload) AND json_extract(evidence_cache.payload,'$.retryAt')>excluded.observed
         THEN evidence_cache.observed ELSE excluded.observed END
     WHERE CASE WHEN json_valid(evidence_cache.payload) THEN COALESCE(json_extract(evidence_cache.payload,'$.retryAt'),'')<json_extract(excluded.payload,'$.retryAt') ELSE 1 END`)
     .bind(key,JSON.stringify(receipt),receipt.checkedAt).run();
    await refresh();
   }catch{storage='unverified'}
   return blocked()||receipt;
  }
 };
}
const nvPauseKey='source-pause:nevada-511-v1';
const pavementPauseKeys={direct:'source-pause:caltrans-rwis-v1',iem:'source-pause:iem-rwis-v1',madis:'source-pause:noaa-madis-rwis-v1'};
function nvPublicListGuard(clock=Date.now,cooldown=null){
 const checks=[];let accessBlocked=null;
 const receipt=()=>cooldown?.blocked()||accessBlocked||null;
 const pauseUnverified=()=>cooldown?.storage?.()==='unverified';
 const run=task=>cooldown?cooldown.run(task):task();
 const stamp=()=>new Date(clock()).toISOString();
 async function list(fetchJSON,name,searchValue,mirror=false){
  const host=mirror?'prod-nv.ibi511.com':'www.nvroads.com',query=searchValue??(name==='RoadConditions'?'Reno':'');
  const check={name,query,host,requestedAt:null,checkedAt:null,requests:0,state:'pending',count:null};
  checks.push(check);let failure=null,suppressed=null;
  const ensureAccess=()=>{
   if(receipt()){suppressed={state:'provider-suppressed',blockedHttpStatus:receipt().httpStatus};throw Error('Public 511 list access paused')}
   if(pauseUnverified()){suppressed={state:'provider-pause-unverified'};throw Error('Public 511 pause state unverified')}
  };
  try{
   ensureAccess();
   const rows=await nvList(url=>run(async()=>{
    ensureAccess();
    if(!check.requestedAt)check.requestedAt=stamp();
    check.requests++;
    try{return await fetchJSON(url)}catch(error){
     if(error?.name==='SyntaxError')failure={state:'report-invalid'};
     else{
      failure={state:'source-unavailable',...sourceTransportFailure(error)};
      if([401,403,429,451].includes(failure.httpStatus)){
       const denied={httpStatus:failure.httpStatus,host,name,query,checkedAt:stamp()};if(cooldown)accessBlocked=await cooldown.deny(denied,error?.retryAfter);else if(!accessBlocked)accessBlocked=denied;
      }
     }
     throw error;
    }
   }),name,searchValue,mirror);
   Object.assign(check,{state:'listed',count:rows.length,checkedAt:stamp()});
   return {rows,check};
  }catch{
   Object.assign(check,suppressed||failure||{state:'report-invalid'},{checkedAt:stamp()});
   return {rows:null,check};
  }
 }
 // The map marker route is the same public provider, not an independent
 // alternate lane-status source. Respect an existing refusal and share its
 // concurrency budget; any new refusal also stops later list/map requests.
 async function map(fetchJSON,url,layer){
  return run(async()=>{
   const denied=receipt();if(denied)return {state:'provider-suppressed',requested:false,checkedAt:stamp(),blockedHttpStatus:denied.httpStatus};
   if(pauseUnverified())return {state:'provider-pause-unverified',requested:false,checkedAt:stamp()};
   const requestedAt=stamp();
   try{const raw=await fetchJSON(url);return {state:'read',requested:true,requestedAt,checkedAt:stamp(),raw}}
   catch(error){
    const failure=sourceTransportFailure(error);
    if([401,403,429,451].includes(failure.httpStatus)){
     const denied={httpStatus:failure.httpStatus,host:'www.nvroads.com',name:'MapMarkers',query:layer,checkedAt:stamp()};
     if(cooldown)accessBlocked=await cooldown.deny(denied,error?.retryAfter);else if(!accessBlocked)accessBlocked=denied;
    }
    return {state:'source-unavailable',requested:true,requestedAt,checkedAt:stamp(),...failure};
   }
  });
 }
 return {list,map,checks,blocked:receipt,pauseUnverified,clock};
}
function evidenceSegments(route,rows,now){
 const byId=new Map();
 for(const row of rows){const id=String(row.id??row.DT_RowId);byId.set(id,byId.has(id)?null:row)}
 return scopedNVRows(route,rows,now).map(s=>{
  const row=byId.get(s.id);
  if(!row)throw Error('Ambiguous Nevada road segment identity');
  const direction=evidenceText(row.direction||row.travelDirection||'');
  return {...s,roadway:row.roadway,...(direction?{direction}:{})};
 });
}
function scopedNVRows(route,rows,now){
 if(route!=='I-580'&&route!=='SR-88')return parseNevadaRoads(route,{data:rows,recordsFiltered:rows.length},now);
 // Nevada lists the shared I-580 / US-395 freeway under I-580 only.
 // Do not add the parallel US-395-ALT or US-395 north of I-80 or south of Carson.
 const shared=route==='SR-88'?rows.filter(r=>r.area==='Reno'&&r.roadway===route&&/California border to US-395/i.test(r.description)):rows.filter(r=>r.area==='Reno'&&['I-580','US-395'].includes(r.roadway)&&
   /Eastlake Blvd|SR-431|Washoe Valley|Bowers Mansion|Pleasant Valley|Damonte Ranch|Mt\.? Rose/i.test(r.description)&&
   !/Red Rock|Gardnerville|Minden|Sunridge|Stephanie Way/i.test(r.description));
 return shared.map(r=>nevadaObservation({id:String(r.id??r.DT_RowId),segment:evidenceText(r.description),status:evidenceText(r.primaryCondition)||'No Report',lastUpdated:r.lastUpdated,sourceStale:typeof r.stale==='boolean'?r.stale:null,stale:!!r.stale,secondary:Array.isArray(r.secondaryConditions)?r.secondaryConditions.map(evidenceText):[]},now));
}

function nvEventRoute(row,place){
 const route=String(row.roadwayName||'').replace(/^NV-/,'SR-');
 if(row.region!=='Reno'||row.state!=='Nevada'||!place)return null;
 if(['SR-28','SR-431','SR-207','SR-88'].includes(route))return route;
 if(route==='I-580')return route;
 // No lane on a connector or ramp can imply a mainline closure.
 if(route==='US-395'&&/Washoe Valley|Eastlake|Damonte|Bowers Mansion|S\.? Virginia|Mt\.? Rose|Steamboat|Neil Rd|Meadowood|Moana|Plumb|Mill St|Reno Tahoe|Arrowhead|Carson City|Fairview|US-50|I-580/i.test(place)&&!/Gardnerville|Minden|Stead|Red Rock|Sun Valley|Sutro|Oddie/i.test(place))return 'I-580';
 if(route==='I-80'&&/\b(California|CA state|Verdi|Gold Ranch|Boomtown|Cabela(?:['’]?s)?\b|Garson|Mogul|Robb|McCarran|Keystone|Virginia St|Wells Ave|West Reno|Downtown Reno|I-580|US-395|4th St|Exit (?:[1-9]|1[0-5])\b|WA-0?(?:[1-9]|1[0-5])\b)/i.test(place)&&!/Fernley|Wadsworth|Sparks|Mustang|Lovelock|USA Pkwy/i.test(place))return 'I-80';
 if(route==='US-50'&&/Tahoe|Stateline|Kingsbury|Zephyr|Glenbrook|Spooner|Cave Rock|Kahle|Carson City|Carson St|SR-28|SR-207|US-395|California border|CC-[1-6]\b/i.test(place)&&!/Dayton|Fallon|Stagecoach|Silver Springs|Arrowhead|SR-341|US-95|US-50-ALT/i.test(place))return 'US-50';
 if(/^W\.? 4th St$/i.test(route)&&/I-80 Westbound/i.test(place)&&/ramp/i.test(row.laneDescription))return 'I-80';
 return null;
}
// A well-formed page can still contain a regional row we cannot place or
// identify. Keep the valid events, but do not certify an empty/complete list
// for any corridor that could contain that omitted row.
function nvTrafficInventory(rows,now){
 const routes=[...evidenceRoutes,'SR-88'],byRoute=Object.fromEntries(routes.map(r=>[r,0]));
 let rejected=0,unscoped=0;
 for(const row of rows||[]){
  const region=evidenceText(row.region),state=evidenceText(row.state);
  if(row.showOnMap===false||region&&region.toLowerCase()!=='reno'||state&&state.toLowerCase()!=='nevada')continue;
  const end=evidenceDate(row.endDate);if(end&&Date.parse(end)<=now)continue;
  const rawRoadway=evidenceText(row.roadwayName).replace(/^NV-/,'SR-'),roadway=/^(?:unknown|not reported|n\/a)$/i.test(rawRoadway)?'':rawRoadway,place=evidenceText(row.locationDescription);
  const route=nvEventRoute({...row,region:'Reno',state:'Nevada'},place);
  const candidate=route||(['I-80','US-50','I-580','SR-431','SR-207','SR-28','SR-88'].includes(roadway)?roadway:roadway==='US-395'?'I-580':null);
  if(roadway&&!candidate)continue;
  // On the longer state routes, known out-of-corridor geography is a real
  // exclusion; an unfamiliar or absent landmark is not.
  if(!route&&(roadway==='I-80'&&/Fernley|Wadsworth|Sparks|Mustang|Lovelock|USA Pkwy/i.test(place)||
   roadway==='US-50'&&/Dayton|Fallon|Stagecoach|Silver Springs|Arrowhead|SR-341|US-95|US-50-ALT/i.test(place)||
   roadway==='US-395'&&/Gardnerville|Minden|Stead|Red Rock|Sun Valley|Sutro|Oddie/i.test(place)))continue;
  const id=String(row.DT_RowId??row.id);
  if(route&&row.region==='Reno'&&row.state==='Nevada'&&/^\d+$/.test(id)&&['Incidents','Closures','Construction','Roadwork','SpecialEvents','RoadConditions'].includes(row.layerName))continue;
  rejected++;
  if(candidate)byRoute[candidate]++;
  else{unscoped++;for(const r of routes)byRoute[r]++}
 }
 return {rejected,unscoped,byRoute};
}
export function parseNVEvents(rows,now=Date.now()){
 const result=[];
 for(const row of rows){
  const location=evidenceText(row.locationDescription),route=nvEventRoute(row,location),id=String(row.DT_RowId??row.id);
  if(!route||!/^\d+$/.test(id)||!['Incidents','Closures','Construction','Roadwork','SpecialEvents','RoadConditions'].includes(row.layerName)||row.showOnMap===false)continue;
  const starts=evidenceDate(row.startDate),ends=evidenceDate(row.endDate),observedAt=evidenceDate(row.lastUpdated);
  if(ends&&Date.parse(ends)<=now)continue;
  const scheduled=!!starts&&Date.parse(starts)>now;
  const description=evidenceText(String(row.description||'').split(/<div|<br/i)[0]),lanes=evidenceText(row.laneDescription);
  const ramp=/\b(?:ramps?|connectors?|offramps?|onramps?)\b/i.test([location,lanes,description].join(' '));
  // Prefer the structured lane update over older free text in the description.
  const scope=lanes||description;
  const allLanes=/\ball (?:\d+ )?(?:travel )?lanes (?:are )?(?:closed|blocked)\b/i;
  const all=allLanes.test(scope);
  const laneDisagreement=!!lanes&&allLanes.test(description)!==all&&/\blanes?\b/i.test(description)&&/\b(?:blocked|closed|open|reopened)\b/i.test(description);
  const partial=/\b(?:\d+|one|left|right|center)\b[^.]*\blanes? (?:closed|blocked)\b/i.test(lanes);
  // An open shoulder does not reopen the mainline. Conversely a shoulder
  // closure or explicit vehicle-only ban is not a closure for every driver.
  const restricted=/\b(?:closed|blocked) (?:only )?to (?:all )?(?:high[- ]profile vehicles?|(?:commercial )?trucks?|commercial vehicles?|tractor[- ]semi[- ]?trailers?|vehicles? (?:over \d[\d,]*(?:\.\d+)?|towing|with trailers)|trailers?|rvs?)\b/i;
  const vehicleOnly=restricted.test(description||scope)&&(!lanes||restricted.test(lanes))&&
   (description.match(/\b(?:closed|blocked|closure|impassable)\b/gi)||[]).length<=1&&!/\b(?:all traffic|all vehicles(?! (?:over \d|towing|with trailers))|passenger cars?|except|no through traffic)\b/i.test(scope+' '+description)&&!all;
  const released=/\b(?:reopened|cleared|(?:road|highway|all lanes) (?:is |are |now )?open)\b/i.test(scope);
  const fullClosure=!ramp&&!vehicleOnly&&!released&&(all||row.isFullClosure===true&&!partial&&!/\bshoulder\b/i.test(scope));
  // 511 can publish an all-lanes closure flag and contradictory vehicle-only
  // public details in the *same* record (Gold Ranch WB, Dec 31 7:41 PT).
  // Do not reinterpret the all-lane field as clearance for passenger cars.
  const publicDetails=description.match(/\bPublic Details:\s*(.+)$/i)?.[1]||'';
  const comment=evidenceText(row.comment);
  const vehicleDetails=[publicDetails,comment].find(t=>restricted.test(t)&&!allLanes.test(t)&&!/\b(?:all traffic|passenger cars?|all vehicles(?! (?:over \d|towing|with trailers)))\b/i.test(t));
  const vehicleScopeConflict=!!(fullClosure&&vehicleDetails);
  const laneConflict=laneDisagreement||vehicleScopeConflict;

  // A future full mainline closure is a travel planning notice, not
  // current road status. Retain only the next 72 hours.
  if(scheduled&&(!fullClosure||Date.parse(starts)-now>72*3600000))continue;
  // One current 511 event can contain a structured partial-lane count and
  // contradictory text about every lane. The count is not proof of a full
  // closure, but neither field independently establishes passage.
  const passageUnverified=vehicleScopeConflict||laneDisagreement&&!ramp&&!vehicleOnly&&!fullClosure&&allLanes.test(description)&&
   !/\b(?:not|no longer|previously|earlier)\s+all\s+(?:\d+\s+)?(?:travel\s+)?lanes\b/i.test(description);
  // The publisher's explicit every-day, all-day schedule introduces no
  // additional inactive interval. Any other recurrence is unverified.
  const recurrence=evidenceText(row.recurrenceDescription);
  const allDay=/^Mon, Tue, Wed, Thu, Fri, Sat, Sun:\s*Active all day$/i.test(recurrence);
  const stale=!!row.stale||!evidenceValid(observedAt,now)||Date.parse(observedAt)>now||!!row.startDate&&!starts||!!row.endDate&&!ends||!!recurrence&&!allDay;
  const lat=Number(row.latitude??row.lat),lon=Number(row.longitude??row.lon);
  const point=Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=38.3&&lat<=39.7&&lon>=-120.2&&lon<=-119.5?{lat,lon}:{};
  result.push({id,route,...point,roadway:evidenceText(row.roadwayName),direction:evidenceText(row.direction)||'Unknown',location,
   type:evidenceText(row.eventSubType||row.type),description:vehicleScopeConflict?description+(description.toLowerCase().includes(vehicleDetails.toLowerCase())?'':' · Official comment: '+vehicleDetails):laneConflict?'Conflicting lane reports. '+(passageUnverified?'Possible full blockage; passage unverified. ':'')+'Verify with Nevada 511.':description,
   ...(laneConflict?{sourceDescription:description,laneConflict:true}:{}),...(vehicleScopeConflict?{vehicleScopeConflict:true,vehicleDetails}:{}),...(passageUnverified?{passageUnverified:true}:{}),lanes,fullClosure,vehicleOnly,ramp,observedAt,starts,ends,stale,...(scheduled?{scheduled:true}:{}),...(fullClosure&&starts&&row.eventSubType==='avalancheControl'?{scheduledStart:true}:{}),
   source:'https://www.nvroads.com/map#'+row.layerName+'-'+id});
 }
 return result.sort((a,b)=>a.id.localeCompare(b.id));
}

export function parseNVWeather(rows,now=Date.now()){
 const result=[];
 for(const row of rows){
  if(row.region!=='Reno'||row.state!=='Nevada'||row.source!=='NV-ATMS-RWIS')continue;
  const name=evidenceText(row.name),road=name.split(' ')[0].replace(/^SR28$/,'SR-28');
  // SR-88 is a separate approach group, but explicitly named Nevada stations
  // belong to its weather inventory just like the six core road groups.
  const route=/^US-395\/US-50$|^US-395 Airport Rd$/i.test(name)?'I-580':/^(?:SR|NV)[ -]?88\s+\S/i.test(name)?'SR-88':road;
  if(!signRoutes.includes(route)||route==='SR-88'&&!/^(?:SR|NV)[ -]?88\s+\S/i.test(name)||route==='I-80'&&!/Verdi|Gold Ranch|Boomtown|Cabela(?:['’]?s)?\b|Garson|Mogul|Robb|Keystone|West Reno/i.test(name)||
    route==='US-50'&&!/Spooner|Glenbrook|Cave Rock|Zephyr Cove|Kahle|Tahoe/i.test(name))continue;
  const observedAt=evidenceDate(row.lastUpdated);
  const air=/^(-?\d+(?:\.\d+)?)\s*°F$/.exec(row.airTemperature||''),gust=/^(\d+(?:\.\d+)?)\s*mph$/.exec(row.windGust||'');
  const airF=air&&+air[1]>=-80&&+air[1]<=130?+air[1]:null,gustMph=gust&&+gust[1]<=220?+gust[1]:null;
  const precipitation=/^(?:unknown|n\/a|not reported|none available)$/i.test(row.precipitation)?null:evidenceText(row.precipitation)||null;
  const sourceStatus=evidenceText(row.status)||'Not reported';
  const reason=row.stale?'source marked stale':sourceStatus!=='Ok'?'station status '+sourceStatus:!evidenceValid(observedAt,now)||Date.parse(observedAt)>now?'observation date missing, expired or future':airF==null&&gustMph==null&&!precipitation?'no usable weather fields':null;
  // The public list has an optional raw surfaceTemperature number, but no
  // authenticated unit, probe health or surface-condition semantics. Do not
  // expose a temperature or use it as traction/road clearance.
  const surfaceFieldUnverified=typeof row.surfaceTemperature==='number'&&Number.isFinite(row.surfaceTemperature)||typeof row.surfaceTemperature==='string'&&/^-?\d+(?:\.\d+)?$/.test(row.surfaceTemperature);
  result.push({id:String(row.DT_RowId),route,name,airF,gustMph,precipitation,observedAt,stale:!!reason,reason,sourceStatus,surfaceFieldUnverified,source:nvWeatherSite});
 }
 return result;
}

// Bounded shared cache for dated context only. A saved value never becomes a
// fresh observation during a source outage. No database is required to fetch.
async function previousEvidence(db,key,values,now,roster){
 let prior=[];
 if(!db)return {available:false,prior:[]};
 try{
  const stored=await db.prepare('SELECT payload, observed FROM evidence_cache WHERE cache_key=?').bind(key).first();
  prior=(stored?JSON.parse(stored.payload):[]).filter(p=>p&&typeof p.key==='string'&&evidenceValid(p.observedAt,now,7*1440));
  // Legacy location keys and current station IDs refer to the same exact
  // Caltrans instrument. Write and read its latest record only once.
  if(key==='pavement:stations'&&roster){
   const canonical=new Map();
   for(const p of prior.map(p=>stationIdentity(p,roster))){
    const old=canonical.get(p.key);
    if(!old||Date.parse(p.observedAt)>Date.parse(old.observedAt))canonical.set(p.key,p);
   }
   prior=[...canonical.values()];
  }
  const best=new Map(prior.map(p=>[p.key,p]));let newer=false,changedListing=false;
  for(let p of values)if(evidenceValid(p.observedAt,now)&&(!best.has(p.key)||Date.parse(best.get(p.key).observedAt)<Date.parse(p.observedAt)||key==='nv:traffic'&&best.get(p.key).observedAt===p.observedAt)){
   if(key==='nv:traffic'){
    const old=best.get(p.key);
    if(Date.parse(p.observedAt)>now)continue;
    if(old?.observedAt===p.observedAt){
     const reconciled=reconcileNVTrafficIssue(old,p,now);
     if(!reconciled.issueConflict||old.issueConflict)continue;
     p={...reconciled,key:p.key};
    }else if(p.stale)continue;
   }
   if(key==='nv:inventory'){
    const old=best.get(p.key)?.listed,row=p.listed;
    const a=Date.parse(old?.observedAt),b=Date.parse(row.observedAt);
    // A future clock cannot establish the latest archived observation, even for a new ID.
    if(Number.isFinite(b)&&b>now)continue;
    // A new poll is not a new source observation. Preserve the latest
    // dated listing across rollbacks, including an intervening outage.
    if(old&&evidenceValid(old.observedAt,now,7*1440)){
     if(!Number.isFinite(b)||b<a||b>now)continue;
     if(nvScopeMismatch(old,row)||a===b&&(old.sourceConflict||row.sourceConflict||nvStatusKey(old)!==nvStatusKey(row)||old.sourceStale!==row.sourceStale&&(old.sourceStale===true||row.sourceStale===true))){
      p.listed={...row,...nvDispute(old,row,now)};
     }
    }
    if(!old||old.observedAt!==p.listed.observedAt||nvStatusKey(old)!==nvStatusKey(p.listed)||JSON.stringify(old.sourceConflict)!==JSON.stringify(p.listed.sourceConflict)||JSON.stringify(old.constraintReports)!==JSON.stringify(p.listed.constraintReports)||JSON.stringify(old.scopeConflict)!==JSON.stringify(p.listed.scopeConflict)||old.sourceFreshnessConflict!==p.listed.sourceFreshnessConflict||nvScopeMismatch(old,p.listed))changedListing=true;
   }
   best.set(p.key,p);newer=true;
  }
  // A station update is already keyed by observation time. A ten-minute
  // inventory throttle here can lose the last measurement before a fault.
  if(newer&&(!stored||changedListing||['pavement:stations','nv:segments','nv:traffic'].includes(key)||now-Date.parse(stored.observed)>=600000)){
   await db.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES (?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed WHERE evidence_cache.observed<excluded.observed')
    .bind(key,JSON.stringify([...best.values()].slice(-150)),new Date(now).toISOString()).run();
  }
  return {available:true,prior};
 }catch{return {available:false,prior}}
}

// Known active Sierra Caltrans stations in IEM's CA_RWIS metadata. This is a
// minimum inventory, not a claim that the station is reporting or in service.
const stationCatalog='https://mesonet.agron.iastate.edu/geojson/network/CA_RWIS.geojson';
export const CA_PAVEMENT_ROSTER=[
 ['CD025','Blue Canyon','I-80',39.2834,-120.7031],
 ['CD026','Cisco Grove','I-80',39.3092,-120.5444],
 ['CD027','Donner Summit','I-80',39.3391,-120.3478],
 ['CD028','Donner Lake','I-80',39.3319,-120.2877],
 ['CD029','Echo Summit','US-50',38.8132,-120.0299],
 ['CD030','Brockway Summit','SR-267',39.2608,-120.0719],
 ['CD031','Truckee Bypass','SR-267',39.3343,-120.1633],
 ['CD033','Truckee Scales','I-80',39.3622,-120.1301],
 ['CD034','Floriston','I-80',39.3956,-120.0239],
 ['CD040','Rampart','SR-89',39.1653,-120.1776],
 ['CD041','Dollar Point','SR-28',39.1936,-120.1039],
 ['CD043','Riverton Barn','US-50',38.7738,-120.4710]
].map(([stationId,name,route,lat,lon])=>({stationId,name,route,lat,lon,district:3,key:'rwis:'+stationId,inventorySource:stationCatalog}));
function stationIdentity(p,roster){
 const normalize=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]/g,'');
 const name=normalize(p.name),known=roster.find(r=>r.district===p.district&&r.route===p.route&&
  name.includes(normalize(r.name))&&Math.abs(r.lat-p.lat)<.006&&Math.abs(r.lon-p.lon)<.006);
 return known?{...p,key:known.key,stationId:known.stationId,inventorySource:stationCatalog}:p;
}
// Keep the latest affirmative direct hardware decision for each known station.
 // A blank, expired or older publication cannot undo a known fault. Store only
 // the bounded roster, with the source observation time, not retrieval time.
const hardwarePrefix='pavement:health:';
const surfaceReceipt=p=>({conditions:[...new Set(p.conditions||[])].sort(),surfaceF:[...new Set(p.surfaceF||[])].sort((a,b)=>a-b)});
const healthCandidate=(p,now)=>{
 if(!p||p.stale||!evidenceValid(p.observedAt,now)||Date.parse(p.observedAt)>now)return null;
 const status=['sensor error','source disagreement'].includes(p.reason)?'fault':!p.unavailable&&p.conditions?.length?'healthy':null;
 return status?{status,observedAt:p.observedAt,source:p.source,reason:p.reason||'valid surface sensor report',...(status==='healthy'?{surface:surfaceReceipt(p)}:{})}:null;
};
// Two apparently healthy readings at the same instrument clock can still
// contradict each other. A later poll is not a new observation; keep both
// surface receipts and make the issue sticky until a newer healthy issue.
function reconcileHealth(old,next){
 if(!old||Date.parse(next.observedAt)>Date.parse(old.observedAt))return next;
 if(next.observedAt!==old.observedAt||old.status==='fault')return old;
 if(next.status==='fault')return next;
 if(!old.surface&&next.surface)return next;
 if(old.surface&&next.surface&&JSON.stringify(old.surface)!==JSON.stringify(next.surface)){
  return {status:'fault',observedAt:old.observedAt,source:next.source,reason:'source disagreement',priorSurface:{source:old.source,...old.surface},conflictingSurface:{source:next.source,...next.surface}};
 }
 return old;
}
async function pavementHardwareHistory(db,points,now,roster){
 const values=new Map(),allowed=new Set(roster.map(r=>r.key)),candidates=new Map();
 for(const p of points)if(allowed.has(p.key)){
  const next=healthCandidate(p,now);if(next)candidates.set(p.key,reconcileHealth(candidates.get(p.key),next));
 }
 const merge=(key,next)=>{if(allowed.has(key)&&next&&['fault','healthy'].includes(next.status)&&Number.isFinite(Date.parse(next.observedAt))&&Date.parse(next.observedAt)<=now)values.set(key,reconcileHealth(values.get(key),next))};
 const read=async()=>{
  const rows=await db.prepare("SELECT cache_key,payload,observed FROM evidence_cache WHERE (cache_key>=? AND cache_key<?) OR cache_key='pavement:stations'").bind(hardwarePrefix,'pavement:health;').all();
  if(!Array.isArray(rows?.results))throw Error('No hardware history');
  for(const r of rows.results){
   const next=JSON.parse(r.payload);
   // Older releases archived the surface facts separately from health.
   // Recover them only from the exact stored station observation.
   if(r.cache_key==='pavement:stations'){
    if(!Array.isArray(next))throw Error('Invalid pavement station history');
    for(const row of next){const p=stationIdentity(row,roster),h=healthCandidate(p,now);if(h?.status==='healthy')merge(p.key,h)}
   }else if(next?.observedAt===r.observed)merge(r.cache_key.slice(hardwarePrefix.length),next);
  }
 };
 let available=false;
 if(db&&allowed.size)try{
  await read();
  const changes=[...candidates].map(([key,next])=>[key,reconcileHealth(values.get(key),next)]).filter(([key,next])=>next!==values.get(key));
  if(changes.length){
   const writes=changes.map(([key,next])=>db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
    ON CONFLICT(cache_key) DO UPDATE SET payload=CASE
     WHEN evidence_cache.observed=excluded.observed
      AND json_extract(evidence_cache.payload,'$.status')='healthy' AND json_extract(excluded.payload,'$.status')='healthy'
      AND json_extract(evidence_cache.payload,'$.surface') IS NOT NULL
      AND json_extract(evidence_cache.payload,'$.surface')!=json_extract(excluded.payload,'$.surface')
     THEN json_object('status','fault','observedAt',excluded.observed,'source',json_extract(excluded.payload,'$.source'),'reason','source disagreement',
      'priorSurface',json_set(json_extract(evidence_cache.payload,'$.surface'),'$.source',json_extract(evidence_cache.payload,'$.source')),
      'conflictingSurface',json_set(json_extract(excluded.payload,'$.surface'),'$.source',json_extract(excluded.payload,'$.source')))
     ELSE excluded.payload END,observed=excluded.observed
    WHERE evidence_cache.observed<excluded.observed OR
    (evidence_cache.observed=excluded.observed AND json_extract(evidence_cache.payload,'$.status')='healthy' AND (
     json_extract(excluded.payload,'$.status')='fault' OR
     (json_extract(excluded.payload,'$.status')='healthy' AND json_extract(excluded.payload,'$.surface') IS NOT NULL AND
      (json_extract(evidence_cache.payload,'$.surface') IS NULL OR json_extract(evidence_cache.payload,'$.surface')!=json_extract(excluded.payload,'$.surface')))
    ))`)
    .bind(hardwarePrefix+key,JSON.stringify(next),next.observedAt));
   if(db.batch)await db.batch(writes);else for(const w of writes)await w.run();
   await read();
  }
  available=true;
 }catch{}
 for(const [key,next] of candidates)merge(key,next);
 return {available,values};
}
function markPavementRollback(p,retainedAt){
 const returned=Date.parse(p.observedAt),retained=Date.parse(retainedAt);
 if(p.serviceState||!Number.isFinite(returned)||!Number.isFinite(retained)||retained<=returned||p.unavailable&&!['expired','superseded observation'].includes(p.reason))return;
 p.stale=true;p.unavailable=true;p.conditions=[];p.surfaceF=[];p.airF=null;p.precipitation=null;p.reason='superseded observation';
 if(!(Date.parse(p.sourceRollback?.retainedAt)>=retained))p.sourceRollback={returnedAt:p.observedAt,retainedAt};
}
function applyPavementHardwareHistory(points,history,now,roster){
 const allowed=new Set(roster.map(r=>r.key));
 for(const p of points)if(allowed.has(p.key)){
  const known=history.values.get(p.key);
  if(known)p.hardwareState=known;
  const direct=healthCandidate(p,now);
  // On a history outage do not let an alternate source compensate for absent
  // direct hardware evidence. Never label a remembered fault as a new sample.
  p.hardwareContinuityUnknown=!history.available&&!direct;
  if(!p.serviceState&&known?.status==='fault'&&(!direct||direct.status!=='fault'||known.observedAt!==direct.observedAt)){
   p.conditions=[];p.surfaceF=[];p.unavailable=true;p.reason=known.reason==='source disagreement'&&known.observedAt===p.observedAt?'source disagreement':'last known Caltrans hardware fault or disagreement';
  }else if(known?.status==='healthy')markPavementRollback(p,known.observedAt);
 }
}
// NOAA MADIS republishes observations from the same Caltrans instruments.
 // RDT1–4 use Kelvin. Require V (passed levels 1–3); never interpret RDSTA
 // or infer traction from a temperature. Primary hardware evidence wins.
export const MADIS_PAVEMENT_SOURCE='https://madis-data.ncep.noaa.gov/public/sfcdump.shtml';
export const MADIS_PAVEMENT_QC='https://madis.ncep.noaa.gov/madis_sfc_qc.shtml';
export function madisPavementURL(){
 const u=new URL('https://madis-data.ncep.noaa.gov/madisPublic/cgi-bin/madisXmlPublicDir');
 for(const [k,v] of Object.entries({rdr:'',time:'0',minbck:'-59',minfwd:'0',recwin:'3',timefilter:'0',dfltrsel:'1',latll:'38.6',lonll:'-120.8',latur:'39.6',lonur:'-119.7',stasel:'0',pvdrsel:'0',varsel:'1'}))u.searchParams.set(k,v);
 for(const k of ['LAT','LON','RDT1','RDT2','RDT3','RDT4'])u.searchParams.append('nvars',k);
 for(const [k,v] of Object.entries({qctype:'1',qcsel:'0',xml:'5',csvmiss:'0'}))u.searchParams.set(k,v);
 return u.href;
}
export function parseMadisPavement(text,points,now,roster=CA_PAVEMENT_ROSTER){
 const blocks=[...String(text).matchAll(/<PRE>([\s\S]*?)<\/PRE>/gi)];
 if(blocks.length!==1||blocks[0][1].length>400000)throw Error('Unexpected MADIS response');
 const lines=blocks[0][1].trim().split(/\r?\n/);
 const fields=line=>line.split(',').map(s=>s.trim());
 const header=fields(lines.shift());
 if(header.join(',')!=='STAID,OBDATE,OBTIME,PVDR,SUBPVDR,LAT,D,LON,D,RDT1,D,RDT2,D,RDT3,D,RDT4,D,')throw Error('Unexpected MADIS temperature fields');
 const latest=new Map();
 for(const line of lines){
  const row=fields(line),[id,date,time,provider]=row,station=roster.find(r=>r.stationId===id);
  if(row.length!==header.length||provider!=='CADOT'||!station||row.at(-1)!=='')continue;
  const d=date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/),t=time.match(/^(\d{2}):(\d{2})$/);
  if(!d||!t)continue;
  const iso=d[3]+'-'+d[1]+'-'+d[2]+'T'+t[1]+':'+t[2]+':00.000Z',ms=Date.parse(iso);
  if(!Number.isFinite(ms)||new Date(ms).toISOString()!==iso||ms>now||now-ms>3600000)continue;
  const lat=Number(row[5]),lon=Number(row[7]);
  if(!row[5]||!row[7]||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat-station.lat)>.006||Math.abs(lon-station.lon)>.006)continue;
  const primary=points.find(p=>p.key===station.key);
  const fault=primary&&(['sensor error','source disagreement'].includes(primary.reason)||primary.hardwareState?.status==='fault'||primary.hardwareFault&&evidenceValid(primary.observedAt,now,60));
  const historyUnknown=primary?.hardwareContinuityUnknown;
  const probes=[];
  for(let i=9;i<17;i+=2){
   if(row[i+1]!=='V'||!/^\d+(?:\.\d+)?$/.test(row[i]))continue;
   const f=(Number(row[i])-273.15)*1.8+32;
   if(f< -76||f>176)continue;
   probes.push({sensor:(i-9)/2+1,surfaceF:Math.round(f*10)/10});
  }
  const prev=latest.get(id);
  if(prev?.ms>ms)continue;
  const conflict=prev?.ms===ms&&(prev.conflict||JSON.stringify(prev.probes)!==JSON.stringify(probes));
  latest.set(id,{id,name:station.name,ms,observedAt:iso,probes,conflict,...(fault&&primary.hardwareState?.status==='fault'?{hardwareFaultAt:primary.hardwareState.observedAt}:{}),reason:primary?.serviceState?'Caltrans station service unavailable or disputed':fault?'Caltrans sensor fault or disagreement':historyUnknown?'Caltrans hardware history unavailable':conflict?'conflicting NOAA rows':now-ms>1800000?'older than 30 minutes':!probes.length?'no quality-passing temperature':'temperature only; hardware status not confirmed'});
 }
 return [...latest.values()].sort((a,b)=>a.id.localeCompare(b.id)).map(({ms,conflict,probes,...r})=>({...r,probes:r.reason==='temperature only; hardware status not confirmed'?probes:[]}));
}
// A second distributor of Caltrans RWIS readings, not a second sensor.
// IEM can omit the hardware error bit. Do not use it to override Caltrans.
const caStationNames={CD025:'Blue Canyon',CD026:'Cisco Grove',CD027:'Donner Summit',CD028:'Donner Lake',CD029:'Echo Summit',CD030:'Brockway Summit',CD031:'Truckee Bypass',CD033:'Truckee Scales',CD034:'Floriston',CD040:'Rampart',CD041:'Dollar Point',CD043:'Riverton Barn'};
export function archiveURL(now){
 const u=new URL('https://mesonet.agron.iastate.edu/cgi-bin/request/rwis.py');
 const minute=Math.floor(now/60000)*60000,iso=t=>new Date(t).toISOString().slice(0,16)+'Z';
 for(const [k,v] of Object.entries({network:'CA_RWIS',stations:Object.keys(caStationNames).join(','),sts:iso(minute-3*3600000),ets:iso(minute),tz:'UTC',src:'atmos',delim:'comma',what:'txt'}))u.searchParams.set(k,v);
 for(const k of ['tmpf','tfs0','tfs0_text','tfs1','tfs1_text','tfs2','tfs2_text','tfs3','tfs3_text'])u.searchParams.append('vars',k);
 return u.href;
}
export function parseArchive(text,points,now){
 const lines=text.trim().split(/\r?\n/);
 if(lines.shift()!=='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text')throw Error('Unexpected IEM response');
 const latest=new Map();
 for(const line of lines){
  const row=line.split(','),[id,t]=row;
  if(row.length!==11||!Object.hasOwn(caStationNames,id)||!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(t))continue;
  const ms=Date.parse(t.replace(' ','T')+'Z');
  if(!Number.isFinite(ms)||new Date(ms).toISOString()!==t.replace(' ','T')+'.000Z'||ms>now||ms<now-10800000||latest.get(id)?.ms>ms)continue;
  const name=caStationNames[id],primary=points.find(p=>p.stationId===id||p.key==='rwis:'+id)||
   points.find(p=>!p.stationId&&!String(p.key||'').startsWith('rwis:')&&typeof p.name==='string'&&p.name.includes(name));
  const samples=[];
  for(let i=3;i<11;i+=2){
   const f=Number(row[i]),condition=row[i+1];
   if(!/^-?\d+(\.\d+)?$/.test(row[i])||f< -76||f>176||!/^(Dry|Wet|Moist|Snow\/Ice Watch|Ice Watch|Ice Warning|Snow\/Ice Warning|Frost|Chemical Wet)$/i.test(condition))continue;
   // Failed probes often return exactly zero C, converted to 31.999989 F.
   if(Math.abs(f-32)<0.001)continue;
   samples.push({surfaceF:Math.round(f*10)/10,condition});
  }
  const duplicate=latest.get(id);
  if(duplicate?.ms===ms&&JSON.stringify(duplicate.samples)!==JSON.stringify(samples))samples.length=0;
  const reason=primary?.serviceState?'Caltrans station service unavailable or disputed':primary&&(['sensor error','source disagreement'].includes(primary.reason)||primary.hardwareState?.status==='fault')?'Caltrans fault':primary?.hardwareContinuityUnknown?'Caltrans hardware history unavailable':!samples.length?'value missing, ambiguous or invalid':now-ms>1800000?'older than 30 minutes':'quality flag unavailable';
  latest.set(id,{id,name,ms,observedAt:new Date(ms).toISOString(),reason,...(primary?.hardwareState?.status==='fault'?{hardwareFaultAt:primary.hardwareState.observedAt}:{}),samples:['Caltrans fault','Caltrans hardware history unavailable','Caltrans station service unavailable or disputed'].includes(reason)?[]:samples});
 }
 return [...latest.values()].sort((a,b)=>a.id.localeCompare(b.id));
}
const warningSource='https://api.weather.gov/alerts/active?area=NV';
export function roadWarnings(feed,route,now){
 const zones=route==='SR-28'?['NVZ002']:['I-80','I-580','SR-88'].includes(route)?['NVZ003']:['NVZ002','NVZ003'];
 if(!Array.isArray(feed?.features)||feed.pagination?.next)return null;
 return feed.features.flatMap(({properties:p})=>{
  const zone=zones.filter(z=>p?.geocode?.UGC?.includes(z));
  if(!zone.length||p.status!=='Actual'||p.messageType==='Cancel'||!(Date.parse(p.sent)<=now&&Date.parse(p.expires)>now)||p.ends&&Date.parse(p.ends)<=now)return [];
  return [{event:evidenceText(p.event),area:zone.map(z=>z==='NVZ002'?'Tahoe':'Reno / Carson').join(' and '),sent:p.sent,onset:p.onset,end:p.ends,expires:p.expires,scopeConflict:avalancheScopeConflict(p),source:/^https:\/\/api\.weather\.gov\/alerts\/[\w.:-]+$/.test(p.id)?p.id:warningSource}];
 });
}

// Nevada 511's documented, key-protected road-condition API. It is another
// publication of the same provider, not independent confirmation. Never expose
// the credential or the request URL to the public API.
export function parseNVDeveloper(raw){
 if(!Array.isArray(raw)||raw.length>5000)throw Error('Invalid Nevada developer response');
 const seen=new Set(),rows=[];
 for(const r of raw){
  if(!Number.isSafeInteger(r?.Id)||seen.has(r.Id)||typeof r.AreaName!=='string'||typeof r.RoadwayName!=='string'||typeof r.LocationDescription!=='string'||typeof r['Overall Status']!=='string'||!Array.isArray(r['Secondary Conditions'])||!r['Secondary Conditions'].every(v=>typeof v==='string'))throw Error('Invalid Nevada developer row');
  seen.add(r.Id);
  const timestamp=Number.isSafeInteger(r.LastUpdated)&&r.LastUpdated>0&&r.LastUpdated<4102444800?new Date(r.LastUpdated*1000).toISOString():null;
  rows.push({id:r.Id,area:r.AreaName,roadway:r.RoadwayName,description:r.LocationDescription,primaryCondition:r['Overall Status'],secondaryConditions:r['Secondary Conditions'],lastUpdated:timestamp});
 }
 return rows;
}
const nvMissing=r=>!r||/^(?:no report|unknown|unavailable)$/i.test(r.status||'Unknown');
const nvStatusKey=r=>[r.status,...(r.secondary||[])].map(x=>evidenceText(x).toLowerCase()).sort().join('|');
const nvScopeRoad=r=>r.roadway==='SR-431 (Mt. Rose Hwy)'?'SR-431':r.roadway||'';
const nvScopeDirection=r=>String(r.direction||'').trim().toLowerCase().replace(/bound$/,'').replace(/^([nsew])b$/,(_,d)=>({n:'north',s:'south',e:'east',w:'west'}[d])).replace(/^both directions$/,'both');
// Unknown direction is not a contradictory direction. It is also not proof of
// the explicit direction of another source. A named ID must not move a fact
// between distinct roadways, endpoints or opposing direction on a reissue.
function nvScopeMismatch(a,b){
 const ar=nvScopeRoad(a),br=nvScopeRoad(b),ad=nvScopeDirection(a),bd=nvScopeDirection(b);
 return !!(ar&&br&&ar!==br||a.segment!==b.segment||ad&&bd&&ad!==bd);
}
const nvScopeRecord=r=>({roadway:r.roadway||null,direction:r.direction||null,segment:r.segment||null,observedAt:r.observedAt||null,conditions:r.sourceConflict||[r.status,...r.secondary||[]]});
function nvDispute(a,b,now){
 const raw=r=>r.sourceConflict||[r.status,...r.secondary||[]];
 const same=!nvScopeMismatch(a,b)&&nvScopeRoad(a)===nvScopeRoad(b)&&nvScopeDirection(a)===nvScopeDirection(b);
 const scope=nvScopeMismatch(a,b)||a.scopeConflict||b.scopeConflict;
 const freshness=a.sourceFreshnessConflict||b.sourceFreshnessConflict||Date.parse(a.observedAt)===Date.parse(b.observedAt)&&a.sourceStale!==b.sourceStale&&(a.sourceStale===true||b.sourceStale===true)&&!a.sourceConflict&&!b.sourceConflict;
 const usable=r=>r.scopeConflict||Date.parse(r.observedAt)>now||!evidenceValid(r.observedAt,now)?[]:r.sourceConflict?r.constraintReports||[]:nvSegmentCurrentAt(r,now)?raw(r):[];
 return {status:'Unknown',secondary:[],stale:true,sourceStale:true,
  sourceConflict:[...new Set([...raw(a),...raw(b)])],
  constraintReports:same&&!scope?[...new Set([...usable(a),...usable(b)])]:[],...(freshness?{sourceFreshnessConflict:true}:{}),
  ...(scope?{scopeConflict:[...new Map([...(a.scopeConflict||[nvScopeRecord(a)]),...(b.scopeConflict||[nvScopeRecord(b)])].map(r=>[JSON.stringify(r),r])).values()].slice(0,8)}:{})};
}
function mergeNVSegments(segments,extra,now){
 const merged=new Map(segments.map(s=>[s.id,s]));
 for(const s of extra){
  const old=merged.get(s.id),a=Date.parse(old?.observedAt),b=Date.parse(s.observedAt);
  if(!old){merged.set(s.id,s);continue}
  if(nvScopeMismatch(old,s)){
   const newest=Number.isFinite(b)&&(!Number.isFinite(a)||b>a)?s:old;
   merged.set(s.id,{...newest,...nvDispute(old,s,now)});
  }else if(Number.isFinite(a)&&a===b&&(old.sourceConflict||s.sourceConflict||nvStatusKey(old)!==nvStatusKey(s))){
   merged.set(s.id,{...old,...nvDispute(old,s,now)});
  }else if(Number.isFinite(a)&&a===b&&old.sourceStale!==s.sourceStale&&(old.sourceStale===true||s.sourceStale===true)){
   // A conflicting explicit source-stale flag at the same issue is not
   // repaired by a mirror transport. The listing is held as unverified.
   merged.set(s.id,{...old,...nvDispute(old,s,now)});
  }else if(Number.isFinite(b)&&(!Number.isFinite(a)||b>a)){
   merged.set(s.id,s);
  }else if(!Number.isFinite(a)&&!Number.isFinite(b)&&nvMissing(old)&&!nvMissing(s)){
   // Undated descriptions remain unverified.
   merged.set(s.id,{...s,stale:true});
  }
 }
 return [...merged.values()];
}
const nvCounts=(segments,now)=>segments.reduce((counts,s)=>{
 if(nvMissing(s))counts.unreported++;
 else if(nvSegmentCurrentAt(s,now))counts.current++;
 else counts.expired++;
 return counts;
},{current:0,unreported:0,expired:0});
// A developer event can locate an existing public listing, never create or
// renew it. List timestamps have minute precision and API times use seconds.
function locateNVEvents(incidents,traffic,events){
 if(!Array.isArray(events)||events.length>5000)return null;
 const index=rows=>{
  const unique=new Map();
  for(const row of rows){
   const id=String(row?.ID??row?.DT_RowId??row?.id);
   unique.set(id,unique.has(id)?null:row);
  }
  return unique;
 };
 const listings=index(traffic||[]),points=index(events);
 const direction=s=>String(s||'').toLowerCase().replace(/bound$/,'');
 let matched=0;
 for(const i of incidents){
  if(i.stale||i.laneConflict||Number.isFinite(i.lat))continue;
  const p=points.get(i.id),r=listings.get(i.id);
  if(!p||!r||!Number.isSafeInteger(p.ID)||!r.sourceId||p.SourceId!==String(r.sourceId)||!r.source||p.Organization!==r.source)continue;
  if(p.RoadwayName!==r.roadwayName||!r.direction||direction(p.DirectionOfTravel)!==direction(r.direction)||p.IsFullClosure!==r.isFullClosure)continue;
  if(!Number.isSafeInteger(p.LastUpdated)||Math.floor(p.LastUpdated/60)!==Math.floor(Date.parse(i.observedAt)/60000))continue;
  const {Latitude:lat,Longitude:lon}=p;
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<38.3||lat>39.7||lon< -120.2||lon> -119.5)continue;
  Object.assign(i,{lat,lon,pointSource:'Nevada 511 event'});matched++;
 }
 return matched;
}
// Public map layer markers are published separately from the 511 text list.
// ID and layer must agree; the map does not publish an observation clock.
// A marker never creates or refreshes an incident or asserts its extent.
const nvPublicLayers=['Incidents','Closures','Construction','SpecialEvents'];
export async function locateNVPublicMarkers(incidents,traffic,fetchJSON,clock=()=>Date.now(),guard=null){
 const candidates=incidents.filter(i=>nvPublicLayers.some(layer=>i.source==='https://www.nvroads.com/map#'+layer+'-'+i.id));
 const report={source:'https://www.nvroads.com/map',scope:'Same-provider public map marker; not incident observation time or closure extent',requested:0,matched:0,unmatched:0,conflicts:0,layers:[]};
 const unique=new Map();for(const r of traffic||[]){const id=String(r.DT_RowId??r.id),key=r.layerName+':'+id;unique.set(key,unique.has(key)?null:r)}
 await Promise.all(nvPublicLayers.map(async layer=>{
  const layerCandidates=candidates.filter(i=>i.source==='https://www.nvroads.com/map#'+layer+'-'+i.id);
  if(!layerCandidates.length)return;
  const source='https://www.nvroads.com/map/mapIcons/'+layer;const receipt={layer,source,checkedAt:null,status:'unavailable',listed:null,matched:0};
  const mark=(i,status)=>{i.publicMarkerStatus=status;if(status==='conflict'){report.conflicts++;delete i.lat;delete i.lon;delete i.pointSource;delete i.pointRetrievedAt}else if(status!=='matched')report.unmatched++};
  try{
   let raw;
   if(guard){
    const result=await guard.map(fetchJSON,source,layer);
    if(result.requested)report.requested++;
    const {raw:body,...check}=result;Object.assign(receipt,check);
    if(result.state!=='read'){for(const i of layerCandidates)mark(i,'unavailable');report.layers.push(receipt);return}
    raw=body;
   }else{report.requested++;raw=await fetchJSON(source);receipt.checkedAt=new Date(clock()).toISOString();}
   if(!Array.isArray(raw?.item2)||raw.item2.length>5000)throw Error('Invalid public map inventory');
   const byId=new Map();for(const r of raw.item2){if(typeof r?.itemId!=='string'||!/^\d+$/.test(r.itemId))throw Error('Invalid marker ID');byId.set(r.itemId,byId.has(r.itemId)?null:r)}
   receipt.status='listed';receipt.listed=raw.item2.length;
   for(const i of layerCandidates){
    const listing=unique.get(layer+':'+i.id),point=byId.get(i.id);
    if(!listing||listing.region!=='Reno'||listing.state!=='Nevada'||listing.showOnMap===false||nvEventRoute(listing,evidenceText(listing.locationDescription))!==i.route){mark(i,'conflict');continue}
    if(!point){mark(i,byId.has(i.id)?'conflict':'not-listed');continue}
    const loc=point.location;
    if(!Array.isArray(loc)||loc.length!==2||!loc.every(Number.isFinite)||loc[0]<38.3||loc[0]>39.7||loc[1]<-120.2||loc[1]>-119.5){mark(i,'invalid-point');continue}
    const [lat,lon]=loc;
    if(Number.isFinite(i.lat)&&Number.isFinite(i.lon)&&Math.hypot(i.lat-lat,(i.lon-lon)*Math.cos(lat*Math.PI/180))>.01){mark(i,'conflict');continue}
    // Use the public marker coordinate only when text/developer coords are absent.
    if(!Number.isFinite(i.lat)||!Number.isFinite(i.lon))Object.assign(i,{lat,lon,pointSource:'Nevada 511 public map marker',pointRetrievedAt:receipt.checkedAt});
    i.publicMarkerStatus='matched';i.publicMarkerSource=source;i.publicMarkerCheckedAt=receipt.checkedAt;receipt.matched++;report.matched++;
   }
  }catch{receipt.checkedAt=new Date(clock()).toISOString();for(const i of layerCandidates)mark(i,'unavailable')}
  report.layers.push(receipt);
 }));report.layers.sort((a,b)=>a.layer.localeCompare(b.layer));return report;
}
// A single authorized developer credential is shared by all visitors and the
// scheduled worker. Nevada 511 allows ten calls per 60 seconds. Use an atomic
// shared lease: one two-request poll at most every 65 seconds, even across
// Worker isolates. Public data is still available when the lease/DB fails.
// Store only scoped, normalized public facts, never a credential/request URL.
const nvDeveloperCacheKey='nv:developer-poll-v1';
const nvDeveloperInterval=65000;
function scopedDeveloperRows(raw,key,now){
 const parsed=parseNVDeveloper(raw);
 const scopedIds=new Set();
 for(const route of [...evidenceRoutes,'SR-88']){
  // The route parser rejects an empty geographical subset; that is not a
  // malformed statewide response. Other supported routes can still contribute.
  try{for(const r of evidenceSegments(route,parsed,now))scopedIds.add(String(r.id))}
  catch(error){if(error?.message!=='No verified Tahoe access segments')throw error}
 }
 const redact=v=>evidenceText(v).replaceAll(key,'[redacted]');
 return parsed.filter(r=>scopedIds.has(String(r.id))).map(r=>({...r,area:redact(r.area),roadway:redact(r.roadway),description:redact(r.description),primaryCondition:redact(r.primaryCondition),secondaryConditions:r.secondaryConditions.map(redact)}));
}
function scopedDeveloperPoints(raw,key){
 if(!Array.isArray(raw)||raw.length>5000)return null;
 const counts=new Map();
 for(const r of raw)counts.set(String(r?.ID),1+(counts.get(String(r?.ID))||0));
 return raw.filter(r=>Number.isSafeInteger(r?.ID)&&counts.get(String(r.ID))===1&&Number.isFinite(r.Latitude)&&Number.isFinite(r.Longitude)&&r.Latitude>=38.3&&r.Latitude<=39.7&&r.Longitude>=-120.2&&r.Longitude<=-119.5&&Number.isSafeInteger(r.LastUpdated)&&typeof r.IsFullClosure==='boolean'&&['SourceId','Organization','RoadwayName','DirectionOfTravel'].every(k=>typeof r[k]==='string'&&!r[k].includes(key)&&r[k].length<=450)).map(({ID,SourceId,Organization,RoadwayName,DirectionOfTravel,IsFullClosure,LastUpdated,Latitude,Longitude})=>({ID,SourceId,Organization,RoadwayName,DirectionOfTravel,IsFullClosure,LastUpdated,Latitude,Longitude}));
}
async function readNVDeveloper(fetchJSON,db,now,key){
 const empty=(state,requestedAt=null)=>({state,requestedAt,cached:false,rows:null,events:null,roadFailure:null,eventFailure:null});
 if(!key)return empty('not configured');
 if(typeof key!=='string'||!key.trim()||!db)return empty('shared rate guard unavailable');
 const stamp=new Date(now).toISOString();
 const read=()=>db.prepare('SELECT payload,observed FROM evidence_cache WHERE cache_key=?').bind(nvDeveloperCacheKey).first();
 const recent=stored=>Number.isFinite(Date.parse(stored?.observed))&&Date.parse(stored.observed)>now-nvDeveloperInterval;
 const cached=stored=>{
  if(!recent(stored))return empty('shared rate guard unavailable');
  if(Date.parse(stored.observed)>now+5000)return empty('shared rate guard unavailable');
  try{
   const report=JSON.parse(stored.payload);
   if(report.state==='pending')return empty('shared poll pending',stored.observed);
   if(report.state!=='complete'||report.requestedAt!==stored.observed||!Object.hasOwn(report,'rows')||!Object.hasOwn(report,'events'))return empty('shared rate guard unavailable');
   return {...report,cached:true};
  }catch{return empty('shared rate guard unavailable')}
 };
 try{
  const old=await read();
  if(recent(old))return cached(old);
  // This guarded upsert is the cross-isolate authority; the initial read is
  // only an optimization. A losing request cannot initiate provider calls.
  const claim=await db.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)
   ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed
   WHERE evidence_cache.observed<=?`).bind(nvDeveloperCacheKey,JSON.stringify({state:'pending'}),stamp,new Date(now-nvDeveloperInterval).toISOString()).run();
  if(claim?.meta?.changes!==1)return cached(await read());
 }catch{return empty('shared rate guard unavailable')}
 const get=async(path,parse)=>{
  let raw;
  try{
   const url=new URL('https://www.nvroads.com'+path);url.searchParams.set('key',key);url.searchParams.set('format','json');
   raw=await fetchJSON(url.href);
  }catch(error){return {rows:null,failure:{reason:'transport-failure',...sourceTransportFailure(error)}}}
  try{const rows=parse(raw,key,now);return {rows,failure:rows===null?{reason:'invalid-response'}:null}}
  catch{return {rows:null,failure:{reason:'invalid-response'}}}
 };
 const [roads,points]=await Promise.all([get('/api/v3/get/roadconditions',scopedDeveloperRows),get('/api/v2/get/event',scopedDeveloperPoints)]);
 const report={state:'complete',requestedAt:stamp,cached:false,rows:roads.rows,events:points.rows,roadFailure:roads.failure,eventFailure:points.failure};
 try{await db.prepare('UPDATE evidence_cache SET payload=? WHERE cache_key=? AND observed=?').bind(JSON.stringify(report),nvDeveloperCacheKey,stamp).run()}catch{}
 return report;
}
// Signs can describe an intersecting road. Keep every phase and the posting
// location together. Never use a sign to clear or refresh a segment.
function scopedSign(route,place,text,direction){
 // Generic local advice applies only to the posted location. A sign farther
 // east may explicitly describe a westbound state-line restriction; keep
 // that message, not the weather on the unrelated eastern stretch.
 if(route==='I-80'){
  // Exit 1 on westbound I-80 is the west state-line approach.
  // A reviewed explicit closure posted east of Reno must not be dropped
  // just because the location is Fernley. Both posting and source direction
  // must agree before using this specific endpoint alias.
  const westExitOne=/^I-80 WB\b/i.test(place)&&/^Westbound$/i.test(direction)&&/\bI[- ]?80\s+CLOSED TO (?:ALL TRAFFIC|ALL VEHICLES|ALL TRUCKS) AT STATE LINE EXIT 1\b/i.test(text);
  const namedWest=westExitOne||/Gold Ranch|(?:CA|California)\s*[/–-]\s*(?:NV|Nevada)\s*state line|(?:CA|California|Nevada) state line|west of Reno|Verdi|Boomtown|Donner|Truckee|Mogul|Garson|Cabela/i.test(text);
  const postedWest=!/Fernley|Lockwood|Mustang|(?:W|E) of Rock|Sparks|Patrick|USA Parkway|Pyramid/i.test(place)&&/Verdi|Gold Ranch|Boomtown|Cabela|Garson|Mogul|Robb|Keystone|Virginia St|Wells Ave|McCarran|Stoker|Evans|I-580|Downtown Reno|West Reno|state line/i.test(place);
  return namedWest||(/^I-80\b/i.test(place)&&postedWest)?'scoped':!/^I-80\b/i.test(place)?'unverified':'outside';
 }
 if(route==='US-50'){
  // Reviewed Carson City approach: a sign on I-580 can explicitly warn
  // about the westbound US-50 connection. Do not infer an exact closure
  // location from the sign's physical posting or its southbound direction.
  const clearviewClosure=/^I-580 SB MM1\.7 \(N of Clearview\)$/i.test(place)&&/^Southbound$/i.test(direction)&&/\bUS[- ]?50\s+(?:WB|WESTBOUND)\s+CLOSED\b/i.test(text);
  const namedWest=clearviewClosure||/Echo Summit|Kingsbury|Stateline|South Lake Tahoe|Spooner Summit|Glenbrook|Cave Rock|Zephyr|SR-207|SR-28/i.test(text);
  const postedWest=/^US-50\b/i.test(place)&&!/Dayton|Silver Springs|Fallon|Stagecoach|Mound House|east of Carson/i.test(place)&&/Stateline|Tahoe|Round Hill|Kingsbury|Spooner|Glenbrook|Cave Rock|Zephyr|Carson|W of US-395|US-395.*west|SR-207|SR-28|Kahle/i.test(place);
  return namedWest||postedWest?'scoped':!/^US-50\b/i.test(place)?'unverified':'outside';
 }
 return 'scoped';
}
export function nvSigns(route,body,now){
 if(!signRoutes.includes(route)||!Array.isArray(body?.data)||body.recordsFiltered!==body.data.length||body.data.length>400)throw Error('Incomplete sign list');
 const seen=new Set(),rows=[];
 for(const r of body.data){
  const id=String(r?.DT_RowId??'');
  if(!/^\d+$/.test(id)||seen.has(id))throw Error('Invalid sign inventory');
  seen.add(id);
  if(!['Washoe','Carson City','Douglas','Storey','Lyon','Reno'].includes(r.area)||!/^ok$/i.test(r.status))continue;
  const observedAt=evidenceDate(r.lastUpdated);
  if(!evidenceValid(observedAt,now,15)||Date.parse(observedAt)>now)continue;
  const place=evidenceText(r.name),direction=evidenceText(r.direction);
  const phases=[r.message,r.message2,r.message3].map(evidenceText).filter(Boolean);
  const warning=/chain|snow|ice\b|icy|winter|truck|clos|block|hold|delay|wind|flood|crash|prohib|restrict|traction|tire|avalanche|fog|visibility/i;
  // A standalone travel-time phase is not the route assignment of a
  // separate warning. Preserve all displayed phases, but do not attach a
  // generic I-580 winter warning to I-80 merely because another phase lists
  // the travel time to I-80. A phase with warning wording is never discarded.
  const text=phases.filter(phase=>!(/^TRAVEL TIMES?\b/i.test(phase)&&!warning.test(phase))).join(' ');
  const routePattern=route==='SR-88'?'(?:SR|NV|State Route|Highway|Hwy)[- ]?88':route.replace('-','[- ]?');
  const target=new RegExp('(?:^|[^A-Z0-9])'+routePattern+'(?![A-Z0-9])','i');
  // A nearby crossroad in a posting location is not the road on which
  // a message applies. If the phases name a highway, use those references.
  const named=/(?:^|[^A-Z0-9])(?:I|US|SR|NV|State Route|Highway|Hwy)[- ]?\d+(?![A-Z0-9])/i.test(text);
  const roadway=route==='SR-88'&&new RegExp('^'+routePattern+'(?![A-Z0-9])','i').test(evidenceText(r.roadwayName))?evidenceText(r.roadwayName):'';
  const posted=new RegExp('^'+routePattern+'(?![A-Z0-9])','i').test(place)||!!roadway;
  const scope=scopedSign(route,place,text,direction);
  if(!place||!(target.test(text)||!named&&posted)||scope==='outside'||!warning.test(text))continue;
  const postedCode=/^(?:I|US|SR|NV)[- ]?\d+(?:\s+\([^)]*\))?\s+([NSEW]B)\b/i.exec(place)?.[1]?.toUpperCase();
  const publishedDirection=direction==='Unknown'?'':direction,postedDirection={NB:'Northbound',SB:'Southbound',EB:'Eastbound',WB:'Westbound'}[postedCode];
  const directionConflict=!!postedDirection&&/^(?:Northbound|Southbound|Eastbound|Westbound)$/i.test(publishedDirection)&&postedDirection.toLowerCase()!==publishedDirection.toLowerCase();
  rows.push({id,place,...(roadway?{roadway}:{}),...(scope==='unverified'?{scopeUnverified:true}:{}),direction:publishedDirection,...(directionConflict?{directionConflict:true,postedDirection}:{}),phases,observedAt});
 }
 return rows;
}
export async function signEvidence(route,fetchJSON,now,clock=null,guard=nvPublicListGuard(clock||Date.now)){
 const source='https://www.nvroads.com/messagesigns';
 const stamp=()=>({checkedAt:new Date(clock?clock():now).toISOString()});
 const queries=signQueries(route),checks=[];let attempts=0;
 for(const mirror of [false,true])try{
  // NV-88 is also named SR-88 and the numeric search catches alternate
  // spellings. A partial query is not a checked empty list. Retry the
  // complete query set on the same agency's mirror, never mix partial sets.
  const results=await Promise.all(queries.map(q=>guard.list(fetchJSON,'MessageSigns',q,mirror))),checked=clock?clock():now;
  checks.push(...results.map(r=>r.check));
  if(results.some(r=>r.check.requests>0))attempts++;
  if(results.some(r=>r.rows===null))throw Error('Incomplete sign list');
  const lists=results.map(r=>r.rows);
  const merged=new Map();
  for(const data of lists){
   const ids=new Set();
   for(const r of data){
   const key=String(r.DT_RowId),prior=merged.get(key);
   if(!/^\d+$/.test(key)||ids.has(key))throw Error('Invalid sign inventory');ids.add(key);
   if(prior){
    const a=Date.parse(evidenceDate(prior.lastUpdated)),b=Date.parse(evidenceDate(r.lastUpdated));
    const shape=v=>JSON.stringify([v.area,v.name,v.roadwayName,v.direction,v.status,v.message,v.message2,v.message3]);
    if(!Number.isFinite(a)||!Number.isFinite(b)||a===b&&shape(prior)!==shape(r))throw Error('Disputed sign query overlap');
    if(b<a)continue;
   }
   merged.set(key,r);
   }
  }
  const data=[...merged.values()],rows=nvSigns(route,{data,recordsFiltered:data.length},checked);
  return {source,rows,unavailable:false,sourceHost:mirror?'prod-nv.ibi511.com':'www.nvroads.com',attempts,recovered:mirror,...(mirror?{mirrorHost:'prod-nv.ibi511.com'}:{}),checkedAt:new Date(checked).toISOString(),queries:queries.map((query,k)=>({query,listed:lists[k].length})),checks};
 }catch{if(guard.blocked()||guard.pauseUnverified?.())break}
 return {source,rows:[],unavailable:true,attempts,...stamp(),queries:queries.map(query=>({query,listed:null})),checks,...(guard.blocked()?{accessBlocked:guard.blocked()}:guard.pauseUnverified?.()?{pauseStateUnverified:true}:{})};
}

// Hourly signs are independent dated message evidence, not segment status.
// The scheduled resort receipt calls this once for its immutable hour.
export async function fetchHourlyRoadSigns(fetchJSON,clock=Date.now,cooldown=null,db=null){
 const control=db?await persistentSourceCooldown(cooldown||createNVPublicCooldown(clock),db,nvPauseKey):cooldown;
 const guard=nvPublicListGuard(clock,control);
 return Promise.all(signRoutes.map(async route=>({route,...await signEvidence(route,fetchJSON,clock(),clock,guard)})));
}
const signSource='https://www.nvroads.com/messagesigns';
const signShape=v=>JSON.stringify([v.place,v.roadway||null,v.direction,v.phases]);
function checkedSignGroup(g,checkedAt){
 const t=Date.parse(g?.checkedAt),end=Date.parse(checkedAt);
 if(g?.source!==signSource||g.unavailable!==false||!Number.isFinite(t)||!Number.isFinite(end)||t>end||end-t>600000||!Array.isArray(g.rows)||g.rows.length>100)return false;
 if(g.route==='SR-88'&&(!Array.isArray(g.queries)||g.queries.length!==3||signQueries(g.route).some(q=>g.queries.filter(x=>x?.query===q&&Number.isSafeInteger(x.listed)&&x.listed>=0).length!==1)||g.rows.length>g.queries.reduce((n,q)=>n+q.listed,0)))return false;
 const ids=new Set();
 for(const r of g.rows){
  const observed=Date.parse(r.observedAt);
  if(!/^\d+$/.test(r.id)||ids.has(r.id)||!r.place||!Array.isArray(r.phases)||!r.phases.length||!Number.isFinite(observed)||observed>t||t-observed>900000)return false;
  ids.add(r.id);
 }
 return true;
}
export function hourlyRoadSigns(groups,checkedAt){
 const lists=signRoutes.map(route=>{
  const matches=Array.isArray(groups)?groups.filter(g=>g?.route===route):[];
  const g=matches.length===1?matches[0]:null;
  const blocked=g?.accessBlocked,denied=Date.parse(blocked?.checkedAt),retry=Date.parse(blocked?.retryAt);
  const access=[401,403,429,451].includes(blocked?.httpStatus)&&Number.isFinite(denied)&&denied<=Date.parse(checkedAt)?{httpStatus:blocked.httpStatus,checkedAt:new Date(denied).toISOString(),...(Number.isFinite(retry)&&retry>denied?{retryAt:new Date(retry).toISOString()}:{})}:null;
  return checkedSignGroup(g,checkedAt)?{...g,sameClockConflictIds:[]}:{route,source:signSource,checkedAt:g?.checkedAt&&Number.isFinite(Date.parse(g.checkedAt))?g.checkedAt:checkedAt,unavailable:true,rows:[],...(access?{accessBlocked:access}:g?.pauseStateUnverified===true?{pauseStateUnverified:true}:{})};
 });
 const seen=new Map(),conflicts=new Set();
 for(const g of lists)for(const v of g.rows){
  const k=v.id+'|'+new Date(v.observedAt).toISOString(),shape=signShape(v);
  if(seen.has(k)&&seen.get(k)!==shape)conflicts.add(k);
  seen.set(k,shape);
 }
 for(const g of lists)if(!g.unavailable)g.sameClockConflictIds=g.rows.filter(v=>conflicts.has(v.id+'|'+new Date(v.observedAt).toISOString())).map(v=>v.id);
 return lists;
}
export function compareHourlyRoadSigns(current,prior,checkedAt,previousCheckedAt){
 const before=hourlyRoadSigns(prior,previousCheckedAt);
 const after=hourlyRoadSigns(current,checkedAt);
 return after.map(g=>{
  const p=before.find(v=>v.route===g.route);
  const row={route:g.route,state:'unverified',changes:[],previousCheckedAt:p?.checkedAt||null};
  if(g.unavailable||p.unavailable||Date.parse(g.checkedAt)<=Date.parse(p.checkedAt))return row;
  row.state=g.sameClockConflictIds?.length||p.sameClockConflictIds?.length?'disputed':[...g.rows,...p.rows].some(v=>v.scopeUnverified===true)?'unverified':'compared';
  for(const v of g.rows){
   const old=p.rows.find(r=>r.id===v.id);
   if(!old)row.changes.push({kind:'new-listing',current:v});
   else if(Date.parse(v.observedAt)<Date.parse(old.observedAt)||Date.parse(v.observedAt)===Date.parse(old.observedAt)&&signShape(v)!==signShape(old)){
    row.state='disputed';row.changes.push({kind:'disputed',previous:old,current:v});
   }else if(signShape(v)!==signShape(old))row.changes.push({kind:'changed-message',previous:old,current:v});
  }
  for(const v of p.rows)if(!g.rows.some(r=>r.id===v.id))row.changes.push({kind:'no-longer-listed',previous:v});
  return row;
 });
}
export async function fetchNVEvidence(fetchJSON,db=null,now=Date.now(),developerKey=null,signReader=null,cooldown=null){
 const control=db?await persistentSourceCooldown(cooldown||createNVPublicCooldown(()=>now),db,nvPauseKey):cooldown;
 const guard=nvPublicListGuard(control?.clock||Date.now,control);
 const signs=signReader?Promise.all(signRoutes.map(async route=>({route,...await signEvidence(route,signReader,now,null,guard)}))):null;
 const get=async (name,mirror=false)=>(await guard.list(fetchJSON,name,undefined,mirror)).rows;
 const [rows,firstTraffic,firstWeather,warnings,developer]=await Promise.all([...['RoadConditions','traffic','WeatherStations'].map(name=>get(name)),Promise.resolve().then(()=>fetchJSON(warningSource)).catch(()=>null),readNVDeveloper(fetchJSON,db,now,developerKey)]);
 const {rows:developerRows,events}=developer;
 // After the first concurrent source wave has completed, retry only a failed
 // independent statewide list once. A partial/changed page is not a valid
 // empty list. Do not launch another request for a verified empty response.
 // Road-condition fallbacks below keep their own original provider dates.
 // The public Nevada 511 production mirror publishes the same agency
 // data, not an independent observation. Probe it if the primary list
 // failed or cannot establish any current condition in one of our groups.
 const mirrorNeeded=[...evidenceRoutes,'SR-88'].some(route=>{
  try{const segments=evidenceSegments(route,rows,now);return !segments.length||nvMissingStretches(route,segments).length>0||segments.some(s=>!nvSegmentCurrentAt(s,now))}catch{return true}
 });
 const [traffic,weather,mirrorRows]=await Promise.all([
  firstTraffic===null?get('traffic',true):Promise.resolve(firstTraffic),
  firstWeather===null?get('WeatherStations',true):Promise.resolve(firstWeather),
  mirrorNeeded?get('RoadConditions',true):Promise.resolve(null)
 ]);
 const trafficInventory=nvTrafficInventory(traffic,now);
 let incidents=parseNVEvents(traffic||[],now);
 const stations=parseNVWeather(weather||[],now);
 // Compare the exact publisher issue before attaching current point evidence.
 // The bounded history keeps a conflict sticky; older clocks cannot replace it.
 const trafficHistory=await previousEvidence(db,'nv:traffic',incidents.map(i=>({...i,key:i.route+':'+i.id})),now);
 const lastIncident=new Map(trafficHistory.prior.map(i=>[i.key,i]));
 incidents=incidents.map(i=>reconcileNVTrafficIssue(lastIncident.get(i.route+':'+i.id),i,now));
 const usableForMarkers=incidents.filter(i=>!i.issueConflict&&!i.issueRollback);
 const matchedPoints=locateNVEvents(usableForMarkers,traffic,events);
 const publicMarkersPending=locateNVPublicMarkers(usableForMarkers,traffic,fetchJSON,guard.clock||Date.now,guard);
 const retrievedAt=new Date(now).toISOString();
 const groupFor=async route=>{
  let segments=[],retrievalMode='regional list';
  try{segments=evidenceSegments(route,rows,now)}catch{}
  if(mirrorRows)try{
   const alternate=evidenceSegments(route,mirrorRows,now);
   if(alternate.length){retrievalMode=segments.length?'regional + 511 production mirror':'511 production mirror';segments=mergeNVSegments(segments,alternate,now)}
  }catch{}
  // If the multi-route list fails or leaves any segment unverified, query that
  // corridor independently. The same official scope and timestamps apply.
  if(!segments.length||nvMissingStretches(route,segments).length>0||segments.some(s=>!nvSegmentCurrentAt(s,now))){
   for(const mirror of [false,true]){
    try{
     const {rows:routeRows}=await guard.list(fetchJSON,'RoadConditions',route,mirror);
     if(routeRows===null)continue;
     const extra=evidenceSegments(route,routeRows,now);
     const mode=mirror?'route-specific 511 production mirror':'route-specific list';
     if(extra.length){
      retrievalMode=segments.length?retrievalMode+' + '+mode:mode;
      segments=mergeNVSegments(segments,extra,now);
     }
     // A complete primary result needs no retry. A missing corridor
     // can still be recovered even when the regional lists were incomplete.
     if(segments.length&&!nvMissingStretches(route,segments).length&&segments.every(s=>nvSegmentCurrentAt(s,now)))break;
    }catch{}
   }
  }

  if(developerRows)try{
   const extra=evidenceSegments(route,developerRows,now);
   if(extra.length){segments=mergeNVSegments(segments,extra,now);retrievalMode+=' + developer API'}
  }catch{}
  const unavailable=!segments.length;
  const routeStations=stations.filter(s=>s.route===route);
  const weatherCoverage={unavailable:weather===null,current:routeStations.filter(s=>!s.stale).length,total:routeStations.length,unverifiedSurfaceFields:routeStations.filter(s=>s.surfaceFieldUnverified).length,source:nvWeatherSite};
  const counts=nvCounts(segments,now);
  return {route,retrievalMode,regionalAlerts:roadWarnings(warnings,route,now),source:nvRoadSite,segments,counts,unavailable,incidents:incidents.filter(i=>i.route===route),incidentsAt:traffic?retrievedAt:null,incidentInventoryRejected:trafficInventory.byRoute[route],stations:routeStations,weatherCoverage};
 };
 const [groups,approach88,publicMarkers]=await Promise.all([Promise.all(evidenceRoutes.map(groupFor)),groupFor('SR-88'),publicMarkersPending]);
 if(signs)for(const {route,...report} of await signs){const g=route==='SR-88'?approach88:groups.find(g=>g.route===route);if(g)g.signs=report;}
 // A missing listing is not a clearance. Maintain its identity and previous
 // source timestamp separately from the time it appeared in our inventory.
 const allGroups=[...groups,approach88];
 if(guard.blocked())for(const g of allGroups)g.publicListAccess=guard.blocked();
 else if(guard.pauseUnverified())for(const g of allGroups)g.publicListPauseUnverified=true;
 const attempted=(name,query,mirror)=>guard.checks.filter(c=>c.name===name&&c.query===query&&c.requests>0&&(mirror===undefined||c.host===(mirror?'prod-nv.ibi511.com':'www.nvroads.com'))).length;
 const inventory=await previousEvidence(db,'nv:inventory',allGroups.flatMap(g=>g.segments.map(s=>({key:g.route+':'+s.id,route:g.route,listed:s,observedAt:retrievedAt}))),now);
 const lastById=new Map(inventory.prior.map(p=>[p.key,p.listed]));
 for(const g of allGroups)for(const row of g.segments){
  const old=lastById.get(g.route+':'+row.id);
  if(!old||!evidenceValid(old.observedAt,now,7*1440))continue;
  const a=Date.parse(old.observedAt),b=Date.parse(row.observedAt);
  const rolledBack=b<a,conflict=nvScopeMismatch(old,row)||a===b&&(old.sourceConflict||row.sourceConflict||nvStatusKey(old)!==nvStatusKey(row)||old.sourceStale!==row.sourceStale&&(old.sourceStale===true||row.sourceStale===true));
  if(!rolledBack&&!conflict)continue;
  if(rolledBack)row.supersededBy=old.observedAt;
  if(conflict)Object.assign(row,nvDispute(old,row,now));
  Object.assign(row,{status:'Unknown',secondary:[],stale:true,sourceStale:true});
 }
 for(const g of allGroups)for(const prior of inventory.prior.filter(p=>p.route===g.route&&!g.segments.some(s=>s.id===p.listed?.id))){
  const old=prior.listed;if(!old)continue;
  g.segments.push({...old,stale:true,sourceStale:true,missingFromLatest:true,lastListedAt:prior.observedAt});
 }
 // 511 can replace a blank listing under a new ID. Keep the raw inventory
 // for history, but count that exact directed stretch once in the public view.
 for(const g of allGroups){
  // Pre-upgrade inventory stored only the route group. Match the exact
  // Mt. Rose Highway alias within SR-431, never parallel roads or directions.
  const scope=s=>{
   let road=s.roadway;
   if(g.route==='SR-431'&&(!road||road==='SR-431 (Mt. Rose Hwy)'))road=g.route;
   // This legacy Reno listing predates roadway metadata. The I-580 group
   // also includes US-395, so never infer an alias across the whole group.
   if(!road&&s.missingFromLatest&&g.route==='I-580'&&s.segment==='From SR-431 (Mt. Rose Hwy) to I-80')road=g.route;
   return JSON.stringify([road,s.direction||'',s.segment]);
  };
  // Expiry changes confidence, not which directed stretches exist.
  const latestListed=new Map();
  for(const s of g.segments)if(!s.missingFromLatest&&!s.sourceConflict&&!s.scopeConflict&&!s.supersededBy&&Date.parse(s.observedAt)<=now&&evidenceValid(s.observedAt,now,7*1440)&&!nvMissing(s)&&s.roadway&&/^From .+ to .+$/i.test(s.segment)){
   const key=scope(s);
   latestListed.set(key,Math.max(latestListed.get(key)||0,Date.parse(s.observedAt)));
  }
  // Publisher refreshes can also replace IDs of unchanged, nonblank
  // conditions. Keep displaced records as history, not additional physical
  // segments. Only exact roadway, direction, endpoint and condition matches
  // with a strictly newer dated listing can be collapsed. A changed or
  // missing condition, conflicting report or rollback cannot erase a hazard.
  const sameFacts=new Map();
  const identity=s=>JSON.stringify([s.roadway,s.direction||'',s.segment,nvStatusKey(s)]);
  for(const s of g.segments)if(!s.missingFromLatest&&s.roadway&&!s.sourceConflict&&!s.scopeConflict&&!s.supersededBy&&Date.parse(s.observedAt)<=now&&evidenceValid(s.observedAt,now,7*1440)&&/^From .+ to .+$/i.test(s.segment)){
   const key=identity(s),old=sameFacts.get(key);
   if(!old||Date.parse(old.observedAt)<Date.parse(s.observedAt))sameFacts.set(key,s);
  }
  g.replacedInventory=[];
  g.segments=g.segments.filter(s=>{
   const replacement=s.missingFromLatest&&s.roadway&&!s.sourceConflict&&!s.supersededBy?sameFacts.get(identity(s)):null;
   if(replacement&&Date.parse(replacement.observedAt)>Date.parse(s.observedAt)){
    g.replacedInventory.push({...s,replacedById:replacement.id,replacedByObservedAt:replacement.observedAt});
    return false;
   }
   if(!/^no report$/i.test(s.status)||s.secondary?.length||s.sourceConflict||!(latestListed.get(scope(s))>Date.parse(s.observedAt)))return true;
   return false;
  });
  // Displaced historical IDs may still be unresolved hazards, but are not
  // part of the latest publisher listing or its coverage denominator. Keep
  // them in the safety policy inputs and expose the two counts separately.
  const listed=g.segments.filter(s=>!s.missingFromLatest),retained=g.segments.filter(s=>s.missingFromLatest);
  if(nvKnownStretches[g.route]){
   g.knownStretches=nvKnownStretches[g.route].length;
   g.missingStretches=nvMissingStretches(g.route,listed);
  }
  g.counts=nvCounts(g.segments,now);
  g.inventoryCoverage={listed:listed.length,listedCurrent:listed.filter(s=>nvSegmentCurrentAt(s,now)).length,retained:retained.length,retainedReported:retained.filter(s=>!nvMissing(s)).length};
 }
 // A current or upcoming source-dated event may create a historical reference.
 // Missing/failed lists cannot prove clearance. Prior events never enter the
 // current list or trigger a fresh closure, including after a successful empty list.
 for(const g of allGroups){
  const listed=new Set(g.incidents.map(i=>i.id));
  g.previousIncidents=trafficHistory.prior.filter(i=>i.route===g.route&&!listed.has(i.id)&&evidenceValid(i.observedAt,now,1440)).map(i=>({...i,stale:true,prior:true}));
 }
 const values=allGroups.flatMap(g=>g.segments.filter(s=>nvSegmentCurrentAt(s,now)).map(s=>({key:g.route+':'+s.id,route:g.route,segment:s.segment,direction:s.direction,status:s.status,secondary:s.secondary,observedAt:s.observedAt})));
 const history=await previousEvidence(db,'nv:segments',values,now);
 for(const g of allGroups)g.previous=history.prior.filter(p=>p.route===g.route&&!values.some(v=>v.key===p.key));
 return {groups,approach88,retrievedAt,source:nvRoadSite,historyAvailable:history.available&&inventory.available,trafficHistoryAvailable:trafficHistory.available,developerApi:!developerKey?'not configured':developerRows?'available':'unavailable',coverage:{
  developer:{state:developer.state,requestedAt:developer.requestedAt,cached:developer.cached,roadRows:developerRows?.length??null,eventPoints:events?.length??null,roadFailure:developer.roadFailure,eventFailure:developer.eventFailure,rateGuard:!developerKey?'not configured':developer.state==='shared rate guard unavailable'?'unavailable':'shared lease'},
  roadMirror:{attempted:attempted('RoadConditions','Reno',true)>0,available:mirrorRows!==null,sameProvider:true},
  publicLists:{accessBlocked:guard.blocked(),pauseStorage:control?.storage?.()||'memory-only',requests:guard.checks.reduce((n,c)=>n+c.requests,0),checks:guard.checks},
  signs:Object.fromEntries(allGroups.map(g=>[g.route,{unavailable:g.signs?.unavailable!==false,checkedAt:g.signs?.checkedAt||null,qualifying:g.signs?.unavailable===false?g.signs.rows.length:null,queries:g.signs?.queries||[]}])),
  roads:Object.fromEntries(allGroups.map(g=>[g.route,{...g.counts,inventory:g.inventoryCoverage,missingStretches:g.missingStretches,unavailable:g.unavailable,latest:g.segments.filter(s=>s.observedAt&&Date.parse(s.observedAt)<=now&&!s.missingFromLatest&&!s.sourceConflict&&!s.scopeConflict&&!s.supersededBy&&!nvMissing(s)).map(s=>s.observedAt).sort().at(-1)||null}])),
  incidents:{source:nvEventSite,matchedPoints,publicMarkers,attempts:attempted('traffic',''),recovered:firstTraffic===null&&traffic!==null,unavailable:!traffic,inventoryRejected:trafficInventory.rejected,unscopedRejected:trafficInventory.unscoped,inventoryComplete:!!traffic&&!trafficInventory.rejected,current:incidents.filter(i=>!i.stale&&!i.scheduled).length,planned:incidents.filter(i=>i.scheduled).length,unverified:incidents.filter(i=>i.stale).length},
  weather:{source:nvWeatherSite,attempts:attempted('WeatherStations',''),recovered:firstWeather===null&&weather!==null,unavailable:!weather,current:stations.filter(s=>!s.stale).length,total:stations.length,unverifiedSurfaceFields:stations.filter(s=>s.surfaceFieldUnverified).length}
 }};
}

// Read the raw NTCIP fields from either encoding. Use the same strict status
// decoder as the map. Tenths of °C, never substitute air for surface readings.
function evidenceCSV(text,delimited=false){
 const data=readRwisDelimited(text,['index','recordDate','recordTime','locationName','longitude','latitude','route','inService','essSurfaceStatus.1','essPavementSensorError.1'],delimited).map(v=>{
  const sensors=Array.from({length:8},(_,i)=>({essPavementSensorEntry:{essSurfaceStatus:v['essSurfaceStatus.'+(i+1)],essSurfaceTemperature:v['essSurfaceTemperature.'+(i+1)],essPavementSensorError:v['essPavementSensorError.'+(i+1)]}}));
  return {rwis:{index:v.index,inService:v.inService,recordTimestamp:{recordDate:v.recordDate,recordTime:v.recordTime,recordEpoch:v.recordEpoch},location:{route:v.route,locationName:v.locationName,latitude:v.latitude,longitude:v.longitude,direction:v.direction},rwisData:{humidityPrecipData:{essPrecipSituation:v.essPrecipSituation},pavementSensorData:{essPavementSensorTable:sensors},temperatureData:{essTemperatureSensorTable:[{essTemperatureSensorEntry:{essAirTemperature:v['essAirTemperature.1']}}]}}}};
 });
 return {data};
}
// When both main encodings lag, the public XML feed may have a newer sample.
// Only accept the expected simple RWIS fields. No external entities or markup.
function evidenceXML(text){
 if(!/^\s*(?:<\?xml[^>]+>\s*)?<data>/i.test(text)||!/<\/data>\s*$/i.test(text))throw Error('Invalid RWIS XML');
 const value=(block,key)=>block.match(new RegExp('<'+key+'>([^<]*)</'+key+'>'))?.[1]?.trim();
 const fields=(block,keys)=>Object.fromEntries(keys.map(key=>[key,value(block,key)]));
 const data=Array.from(text.matchAll(/<rwis>([\s\S]*?)<\/rwis>/g),([,block])=>{
  const probes=Array.from(block.matchAll(/<essPavementSensorEntry>([\s\S]*?)<\/essPavementSensorEntry>/g),([,part])=>({
   essPavementSensorEntry:fields(part,['essSurfaceStatus','essSurfaceTemperature','essPavementSensorError'])
  }));
  return {rwis:{...fields(block,['index','inService']),recordTimestamp:fields(block,['recordDate','recordTime','recordEpoch']),
   location:fields(block,['route','direction','latitude','longitude','locationName']),
   rwisData:{humidityPrecipData:fields(block,['essPrecipSituation']),pavementSensorData:{essPavementSensorTable:probes},
    temperatureData:{essTemperatureSensorTable:[{essTemperatureSensorEntry:fields(block,['essAirTemperature'])}]}}}};
 });
 return {data};
}
function pavementF(t){
 if(!/^-?\d+$/.test(String(t))||Number(t)<-600||Number(t)>800)return null;
 return Math.round((Number(t)*0.18+32)*10)/10;
}
export function pavementEvidence(body,district,source,now=Date.now(),includeInactive=false){
 if(typeof body==='string')body=source.endsWith('.xml')?evidenceXML(body):evidenceCSV(body,source.endsWith('.txt'));
 // Keep each interpreted record paired to its own raw sensor row. A
 // duplicate index or a later out-of-service row must not replace the raw
 // sensors belonging to another observation at the same station.
 if(!Array.isArray(body?.data)||!body.data.length)throw Error('Invalid RWIS data');
 return body.data.flatMap(item=>parsePavement({data:[item]},now,includeInactive).map(p=>{
  const r=item.rwis,raw=r.rwisData||{};
  if(p.serviceState)return {...p,district,source,direction:r.location.direction||null,airF:null,surfaceF:[],reason:p.serviceState==='out-of-service'?'station reported out of service':'station service status unverified',hardwareFault:false,key:[district,p.route,p.name,p.lat,p.lon].join(':')};
  const sensors=(raw.pavementSensorData?.essPavementSensorTable||[]).map(x=>x.essPavementSensorEntry).filter(x=>x&&String(x.essPavementSensorError)==='2');
  const surfaceF=p.unavailable?[]:[...new Set(sensors.filter(s=>/^([3-9]|1[0-4])$/.test(s.essSurfaceStatus)).map(s=>pavementF(s.essSurfaceTemperature)).filter(Number.isFinite))];
  const airF=p.stale?null:pavementF(raw.temperatureData?.essTemperatureSensorTable?.[0]?.essTemperatureSensorEntry?.essAirTemperature);
  const reason=!p.observedAt?'invalid time':Date.parse(p.observedAt)>now?'future source time':p.stale?'expired':!sensors.length?'sensor error':p.unavailable?'no surface status':null;
  return {...p,district,source,direction:r.location.direction||null,airF,surfaceF,reason,hardwareFault:!sensors.length,key:[district,p.route,p.name,p.lat,p.lon].join(':')};
 }));
}
// The IEM current station feed exposes surface probes independently of
// air and subsurface temperatures. It has no per-probe quality flag.
const currentIEM='https://mesonet.agron.iastate.edu/api/1/currents.json?network=CA_RWIS';
export function currentProbes(body,points,now,roster=CA_PAVEMENT_ROSTER){
 if(!Array.isArray(body?.data))throw Error('Invalid current observations');
 const rows=['station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text'];
 for(const x of body.data){
  const r=roster.find(r=>r.stationId===x?.station);
  if(!r||x.network!=='CA_RWIS'||x.state!=='CA'||!Number.isFinite(x.lat)||!Number.isFinite(x.lon)||
     Math.abs(r.lat-x.lat)>.006||Math.abs(r.lon-x.lon)>.006||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(x.utc_valid))continue;
  const fields=[r.stationId,x.utc_valid.slice(0,-1).replace('T',' '),''];
  for(let i=0;i<4;i++){
   const f=x['tsf'+i],c=x['scond'+i];
   fields.push(Number.isFinite(f)?f:'',typeof c==='string'&&/^[a-z /]+$/i.test(c)?c:'');
  }
  rows.push(fields.join(','));
 }
 return parseArchive(rows.join('\n'),points,now).map(x=>{
  const r=roster.find(r=>r.stationId===x.id),p=points.find(p=>p.key===r.key);
  const newer=p&&[p.observedAt,p.previous?.observedAt,p.hardwareState?.observedAt].some(at=>Date.parse(at)>=x.ms);
  const blocked=p&&(p.serviceState||p.hardwareContinuityUnknown||p.hardwareState?.status==='fault'||['sensor error','source disagreement'].includes(p.reason)||newer);
  return {...x,route:r.route,...(blocked?{reason:p.serviceState?'Caltrans station service unavailable or disputed':'direct fault, unknown hardware or newer direct observation',samples:[]}:{} )};
 });
}
// One bounded read sequence per alternate feed. A source denial or throttle
// is not a transient outage; never retry it via another query or browser.
const alternatePavementRetryable=check=>check.state==='source-unavailable'&&(
 [408,500,502,503,504,520].includes(check.httpStatus)||
 ['timeout','network-error'].includes(check.transportFailure));
async function alternatePavementRead(url,read,parse,guard){
 return guard.run(async()=>{
  // A denial belongs to the provider, not the query. Both IEM formats
  // must honor it; a skipped read retains the original denial clock and
  // URL instead of claiming a new HTTP response from this URL.
  const prior=guard.blocked();
  if(prior)return {check:{url,checkedAt:prior.checkedAt,state:'source-unavailable',transportFailure:'http-status',httpStatus:prior.httpStatus,requested:false,deniedSource:prior.url,retryAt:prior.retryAt}};
  const stamp=()=>new Date(guard.clock()).toISOString();
  if(guard.storage?.()==='unverified')return {check:{url,checkedAt:stamp(),state:'provider-pause-unverified',requested:false}};
  let raw;
  try{raw=await read(url)}catch(error){
   const failure=error?.name==='SyntaxError'?{state:'report-invalid'}:{state:'source-unavailable',...sourceTransportFailure(error)};
   const check={url,checkedAt:stamp(),...failure};
   if([401,403,429,451].includes(failure.httpStatus)){
    const receipt=await guard.deny({httpStatus:failure.httpStatus,url},error?.retryAfter);
    check.retryAt=receipt.retryAt;
   }
   return {check};
  }
  const checkedAt=stamp();
  try{
   const rows=parse(raw);
   return {raw,rows,check:{url,checkedAt,state:'report-read',count:rows.length}};
  }catch{return {check:{url,checkedAt,state:'report-invalid'}}}
 });
}
// Same official Caltrans publisher for both district listings and every format.
// Bound all in-flight requests and honor a denial across separate app reads.
export function createPavementSourceCooldown(clock=Date.now){
 return Object.assign(createNVPublicCooldown(clock,6),{
  iem:createNVPublicCooldown(clock,2),
  madis:createNVPublicCooldown(clock,1)
 });
}
export async function fetchRoadPavement(fetchJSON,fetchText,db=null,now=Date.now(),roster=CA_PAVEMENT_ROSTER,cooldown=null){
 const memory=cooldown||createPavementSourceCooldown(()=>now);
 // IEM archive/current JSON share a pause; Caltrans and NOAA MADIS use
 // independent fixed provider keys. Hydrate before launching any reads.
 const [directGuard,iemGuard,madisGuard]=await Promise.all([
  persistentSourceCooldown(memory,db,pavementPauseKeys.direct),
  persistentSourceCooldown(memory.iem||createNVPublicCooldown(memory.clock,2),db,pavementPauseKeys.iem),
  persistentSourceCooldown(memory.madis||createNVPublicCooldown(memory.clock,1),db,pavementPauseKeys.madis)
 ]);
 const sourceURL=archiveURL(now);
 const currentRead=roster.length?(async()=>{
  const read=()=>alternatePavementRead(currentIEM,fetchJSON,raw=>{if(!Array.isArray(raw?.data))throw Error('Invalid current observations');return raw.data},iemGuard);
  let result=await read();const checks=[result.check];
  if(alternatePavementRetryable(result.check)){result=await read();checks.push(result.check)}
  return {result,checks};
 })():Promise.resolve({checks:[]});
 const archive=(async()=>{
  let valid=null;const checks=[];
  for(const minutes of [180,60]){
   const url=new URL(sourceURL);
   if(minutes===60)url.searchParams.set('sts',new Date(now-3600000).toISOString().slice(0,16)+'Z');
   const result=await alternatePavementRead(url.href,fetchText,raw=>parseArchive(raw,[],now),iemGuard);
   checks.push(result.check);
   if(result.check.state==='report-read'){valid={url:url.href,raw:result.raw};if(result.rows.length)break}
   else if(!alternatePavementRetryable(result.check))break;
  }
  return {valid,checks};
 })();
 const madisRaw=roster.length?alternatePavementRead(madisPavementURL(),fetchText,raw=>parseMadisPavement(raw,[],now,roster),madisGuard):Promise.resolve(null);
 // Complete the initial documented JSON/CSV reads for both districts before
 // deciding whether to read another representation of the same publisher.
 // Nothing starts after an observed denial; requests already in flight may
 // finish, and a valid observation from those requests retains its own clock.
 const primary=await Promise.all([3,10].map(async district=>{
  const source='https://cwwp2.dot.ca.gov/data/d'+district+'/rwis/rwisStatusD'+String(district).padStart(2,'0')+'.json';
  const read=url=>directGuard.run(async()=>{
   const at=()=>new Date(directGuard.clock()).toISOString();
   const failed={url,unavailable:true,points:[],services:[]};
   if(directGuard.blocked())return {...failed,state:'provider-suppressed',requestedAt:null,checkedAt:at(),httpStatus:directGuard.blocked().httpStatus};
   if(directGuard.storage?.()==='unverified')return {...failed,state:'provider-pause-unverified',requestedAt:null,checkedAt:at()};
   const requestedAt=at();let body;
   try{body=await (new URL(url).pathname.endsWith('.json')?fetchJSON:fetchText)(url)}
   catch(error){
    const failure=sourceTransportFailure(error);
    if([401,403,429,451].includes(failure.httpStatus))await directGuard.deny({host:'cwwp2.dot.ca.gov',district,httpStatus:failure.httpStatus},error?.retryAfter);
    return {...failed,requestedAt,checkedAt:at(),...(error?.name==='SyntaxError'?{state:'report-invalid'}:{state:'source-unavailable',...failure})};
   }
   try{
    const rows=pavementEvidence(body,district,url,now,true);
    return {url,requestedAt,checkedAt:at(),state:'listing-read',points:rows.filter(p=>!p.serviceState),services:rows.filter(p=>p.serviceState)};
   }catch{return {...failed,requestedAt,checkedAt:at(),state:'report-invalid'}}
  });
  const early=await Promise.all([source,source.replace('.json','.csv')].map(read));
  return {district,source,early,read};
 }));
 const districts=await Promise.all(primary.map(async ({district,source,early,read})=>{
  const needsFallback=early.some(a=>a.unavailable||a.points.some(p=>p.unavailable||p.stale))||
   roster.some(r=>r.district===district&&!early.some(a=>a.points.some(p=>stationIdentity(p,roster).key===r.key)));
  const fallback=needsFallback?['.xml','.txt'].map(extension=>source.replace('.json',extension)):[];
  // The documented formats share the same instruments. A bounded minute
  // representation is used only for an incomplete non-denied exact listing.
  if(!early.some(a=>a.points.some(p=>!p.stale))||roster.some(r=>r.district===district&&!early.some(a=>a.points.some(p=>!p.stale&&!p.unavailable&&stationIdentity(p,roster).key===r.key)))){
   fallback.push(source+'?t='+new Date(now).toISOString().slice(0,16).replace(/[-T:]/g,''));
  }
  const attempts=[...early,...(directGuard.blocked()||directGuard.storage?.()==='unverified'?[]:await Promise.all(fallback.map(read)))];
  const merged=new Map(),healthReports=[];
  // Compare all reports for one timestamp before a newer row can replace it.
  const reports=attempts.flatMap(a=>a.points).map(p=>stationIdentity(p,roster))
   .sort((a,b)=>(Date.parse(a.observedAt)||0)-(Date.parse(b.observedAt)||0));
  for(const p of reports){
   // Blank surface rows can supersede the displayed observation, but cannot
   // erase direct evidence of a sensor fault from a different format.
   healthReports.push(p);
   const existing=merged.get(p.key);
   if(existing?.reason==='source disagreement'){
    if(existing.observedAt===p.observedAt)continue;
    healthReports.push(existing);
   }
   if(existing&&existing.observedAt&&existing.observedAt===p.observedAt&&existing.unavailable!==p.unavailable&&[existing.reason,p.reason].includes('sensor error')){
    merged.set(p.key,{...existing,conditions:[],surfaceF:[],unavailable:true,reason:'source disagreement'});continue;
   }
   if(!existing||!existing.observedAt||Date.parse(p.observedAt)>Date.parse(existing.observedAt)||p.observedAt===existing.observedAt&&existing.unavailable&&!p.unavailable)merged.set(p.key,p);
   else if(existing.observedAt===p.observedAt&&!existing.unavailable&&!p.unavailable&&JSON.stringify([existing.conditions.slice().sort(),existing.surfaceF.slice().sort((a,b)=>a-b)])!==JSON.stringify([p.conditions.slice().sort(),p.surfaceF.slice().sort((a,b)=>a-b)])){
    merged.set(p.key,{...existing,conditions:[],surfaceF:[],unavailable:true,reason:'source disagreement'});
   }
  }
  // Inactive records remain separate from the in-service inventory. A
  // same-clock or undated contrary service declaration blocks the surface
  // reading; a newer inactive declaration supersedes an older active one.
  const serviceReports=new Map();
  for(const p of attempts.flatMap(a=>a.services||[]).map(p=>stationIdentity(p,roster))){
   const old=serviceReports.get(p.key),at=Date.parse(p.observedAt),previous=Date.parse(old?.observedAt);
   if(!old||!Number.isFinite(at)&&Number.isFinite(previous)||Number.isFinite(at)&&Number.isFinite(previous)&&at>previous)serviceReports.set(p.key,p);
   else if(at===previous&&p.serviceState!==old.serviceState)serviceReports.set(p.key,{...old,serviceState:'unverified',reason:'station service status unverified'});
  }
  for(const [key,service] of serviceReports){
   const active=merged.get(key);if(!active)continue;
   const a=Date.parse(active.observedAt),s=Date.parse(service.observedAt);
   if(Number.isFinite(a)&&Number.isFinite(s)&&s<a)continue;
   if(Number.isFinite(s)&&(!Number.isFinite(a)||s>a))merged.set(key,service);
   else merged.set(key,{...active,serviceState:'conflict',serviceObservedAt:service.observedAt,serviceSource:service.source,reason:'source disagreement',unavailable:true,conditions:[],surfaceF:[],airF:null,precipitation:null});
  }
  return {district,source,healthReports,serviceReports:[...serviceReports.values()],unavailable:attempts.every(a=>a.unavailable),sources:attempts.map(a=>({url:a.url,available:!a.unavailable,count:a.points.length,recentObservations:a.points.filter(p=>!p.stale).length,serviceRecords:(a.services||[]).length,state:a.state,requestedAt:a.requestedAt,checkedAt:a.checkedAt,...(a.httpStatus?{httpStatus:a.httpStatus}:{}),...(a.transportFailure?{transportFailure:a.transportFailure}:{})})),points:[...merged.values()]};
 }));
 const points=districts.flatMap(d=>d.points);
 const hardware=await pavementHardwareHistory(db,districts.flatMap(d=>[...d.healthReports,...d.points]),now,roster);
 const byKey=new Map(points.map(p=>[p.key,p]));
 // Count distinct in-service corridor stations in the direct provider responses before adding
 // missing baseline or historical rows. Multiple formats are not multiple stations.
 const inService=points.filter(p=>!p.serviceState),inServiceKeys=new Set(inService.map(p=>p.key));
 const directInventory={listed:inServiceKeys.size,expected:roster.length,expectedListed:roster.filter(r=>inServiceKeys.has(r.key)).length,unavailableDistricts:districts.filter(d=>d.unavailable).map(d=>d.district)};
 const inventory=await previousEvidence(db,'pavement:inventory',inService.map(p=>({key:p.key,id:p.id,route:p.route,name:p.name,lat:p.lat,lon:p.lon,district:p.district,source:p.source,observedAt:new Date(now).toISOString()})),now);
 for(const service of districts.flatMap(d=>d.serviceReports))if(!byKey.has(service.key)){points.push(service);byKey.set(service.key,service)}
 for(const old of inventory.prior.map(p=>stationIdentity(p,roster)))if(!byKey.has(old.key)){
  const missing={...old,conditions:[],airF:null,precipitation:null,surfaceF:[],observedAt:null,lastListedAt:old.observedAt,reason:'station missing from latest lists',unavailable:true,stale:true};
  points.push(missing);byKey.set(old.key,missing);
 }
 for(const r of roster)if(!byKey.has(r.key)){
  const missing={...r,id:r.stationId,source:null,conditions:[],airF:null,precipitation:null,surfaceF:[],observedAt:null,reason:districts.find(d=>d.district===r.district)?.unavailable?'direct source unavailable':'expected station not listed',unavailable:true,stale:true};
  points.push(missing);byKey.set(r.key,missing);
 }
 applyPavementHardwareHistory(points,hardware,now,roster);
 const history=await previousEvidence(db,'pavement:stations',points.filter(p=>!p.unavailable&&!p.stale),now,roster);
 // A pre-roster archive can contain an old location key and the newer
 // canonical station ID for the same instrument. Pick the newest exact
 // identity first: never let archive iteration order set the rollback clock.
 const latestPrior=new Map();
 for(const old of history.prior.map(p=>stationIdentity(p,roster))){
  const existing=latestPrior.get(old.key);
  if(!existing||Date.parse(old.observedAt)>Date.parse(existing.observedAt))latestPrior.set(old.key,old);
 }
 for(const old of latestPrior.values()){
  const p=byKey.get(old.key);
  if(p)markPavementRollback(p,old.observedAt);
  if(p?.unavailable&&!(p.reason==='source disagreement'&&old.observedAt===p.observedAt)&&!(p.hardwareState?.reason==='source disagreement'&&p.hardwareState.observedAt===old.observedAt))p.previous=old;
  else if(!p)points.push({...old,conditions:[],airF:null,precipitation:null,surfaceF:[],observedAt:null,reason:'station missing',unavailable:true,stale:true,previous:old});
 }
 const usable=points.filter(p=>!p.unavailable&&!p.stale);
 const archived=await archive;
 let backup={source:sourceURL,rows:[],unavailable:true,checks:archived.checks};
 try{if(archived.valid)backup={...backup,source:archived.valid.url,rows:parseArchive(archived.valid.raw,points,now),unavailable:false}}catch{}
 const madisRead=await madisRaw;
 let madis={source:MADIS_PAVEMENT_SOURCE,qualitySource:MADIS_PAVEMENT_QC,unavailable:true,rows:[],currentTemperatureCount:0,checks:madisRead?[madisRead.check]:[]};
 try{
  if(madisRead?.check.state==='report-read'){
   const rows=parseMadisPavement(madisRead.raw,points,now,roster);
   madis={...madis,unavailable:false,rows,currentTemperatureCount:rows.filter(r=>r.probes.length).length};
  }
 }catch{}
 const current=await currentRead;
 let currentMirror={source:currentIEM,unavailable:true,rows:[],checks:current.checks};
 try{if(current.result?.check.state==='report-read')currentMirror={...currentMirror,unavailable:false,rows:currentProbes(current.result.raw,points,now,roster)}}catch{}
 return {backup,madis,currentMirror,pauseStorage:{direct:directGuard.storage?.()||'memory-only',iem:iemGuard.storage?.()||'memory-only',madis:madisGuard.storage?.()||'memory-only'},directSourceAccess:directGuard.blocked()?{...directGuard.blocked()}:null,districts:districts.map(({points,healthReports,serviceReports,...d})=>({...d,count:points.length,serviceRecords:serviceReports.length})),points,directInventory,historyAvailable:history.available,hardwareHistoryAvailable:hardware.available,
  coverage:{current:usable.length,total:points.length,expired:points.filter(p=>p.stale).length,failed:points.filter(p=>p.unavailable&&!p.stale).length,roadsideWeather:points.filter(p=>!p.stale&&(p.airF!=null||p.precipitation)).length},
  retrievedAt:new Date(now).toISOString()};
}
