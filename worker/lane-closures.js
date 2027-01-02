// Caltrans LCS contains approved future work as well as actually started
// closures. A planned start or end is never proof of a restriction/reopening.
const LCS_HOME='https://cwwp2.dot.ca.gov/lane-closure.html';
const LCS_DISTRICTS=[3,4,10];
const lcsURL=d=>'https://cwwp2.dot.ca.gov/data/d'+d+'/lcs/lcsStatusD'+String(d).padStart(2,'0')+'.json';
const lcsEpoch=x=>typeof x==='number'||typeof x==='string'&&/^\d{9,11}$/.test(x)?Number(x)*1000:NaN;
const lcsBool=x=>x===true||x==='true'?true:x===false||x==='false'?false:null;
const lcsCurrent=(t,now)=>Number.isFinite(t)&&t<=now+120000&&now-t<=12*60000;
const lcsText=x=>typeof x==='string'?x.trim().slice(0,250):'';
const lcsISO=t=>Number.isFinite(t)&&Math.abs(t)<=8640000000000000?new Date(t).toISOString():null;

function lcsEndpoint(loc,prefix){
 const p=loc?.[prefix]||{},get=k=>lcsText(p[prefix+k]);
 return {route:get('Route'),county:get('County'),place:get('NearbyPlace'),name:get('LocationName')||get('FreeFormDescription'),lat:Number(get('Latitude')||NaN),lon:Number(get('Longitude')||NaN)};
}
// County and geographic limits apply to the *reported* highway, not a
// cross-road named in a ramp or connector description. Keep two scopes.
export function laneClosureScope(p){
 const {route,county,lat,lon}=p;
 if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;
 if(route==='I-80'){
  if(['Nevada','Placer'].includes(county)&&lon>=-120.98&&lat>=38.98&&lat<=39.62)return 'mountain';
  if(['Placer','Sacramento','Yolo','Solano'].includes(county)&&lon>=-122.27&&lon<=-120.90&&lat>=38.04&&lat<=39.10)return 'return';
 }
 if(route==='US-50'){
  if(county==='El Dorado'&&lon>=-120.95&&lat>=38.55&&lat<=39.10)return 'mountain';
  if(['Sacramento','El Dorado','Yolo'].includes(county)&&lon>=-121.60&&lon<=-120.90&&lat>=38.48&&lat<=38.85)return 'return';
 }
 if(route==='SR-88'&&['Amador','Alpine'].includes(county)&&lon>=-120.55&&lon<=-119.7&&lat>=38.48&&lat<=38.87)return 'mountain';
 if(route==='SR-89'&&['Alpine','El Dorado','Placer','Nevada'].includes(county)&&lat>=38.70&&lat<=39.40&&lon>=-120.55&&lon<=-119.85)return 'mountain';
 if(route==='SR-267'&&['Placer','Nevada'].includes(county)&&lat>=39.20&&lat<=39.40)return 'mountain';
 if(route==='SR-28'&&['Placer','El Dorado'].includes(county)&&lat>=38.95&&lat<=39.30&&lon>=-120.30)return 'mountain';
 return null;
}
export function parseLaneClosures(raw,district,now=Date.now()){
 if(!Array.isArray(raw?.data)||!raw.data.length)throw Error('No dated district listing');
 const timestamps=raw.data.map(x=>lcsEpoch(x?.lcs?.recordTimestamp?.recordEpoch)).filter(Number.isFinite);
 const issuedAt=timestamps.length?Math.max(...timestamps):NaN;
 const rows=[],seen=new Set();let unknown=0;
 for(const {lcs:r} of raw.data){
  if(!r?.location||!r?.closure)continue;
  const a=lcsEndpoint(r.location,'begin'),b=lcsEndpoint(r.location,'end'),scope=laneClosureScope(a)||laneClosureScope(b);
  if(!scope)continue;
  const c=r.closure,stamp=lcsEpoch(r.recordTimestamp?.recordEpoch),started=lcsBool(c.code1097?.isCode1097),ended=lcsBool(c.code1098?.isCode1098),cancelled=lcsBool(c.code1022?.isCode1022);
  if(ended===true||cancelled===true)continue;
  const start=lcsEpoch(c.closureTimestamp?.closureStartEpoch),end=lcsEpoch(c.closureTimestamp?.closureEndEpoch),indefinite=lcsBool(c.closureTimestamp?.isClosureEndIndefinite)===true;
  const actualStart=lcsEpoch(c.code1097?.code1097Timestamp?.code1097Epoch);
  const mainline=['Mainline','Conventional Hwy'].includes(c.facility)&&c.typeOfClosure==='Full';
  const active=started===true&&ended===false&&cancelled===false&&Number.isFinite(actualStart)&&actualStart<=now+120000;
  const relevantFuture=started===false&&ended===false&&cancelled===false&&Number.isFinite(start)&&start<=now+72*3600000&&(indefinite||end>now);
  if(!active&&!relevantFuture){if(started!==false||ended===null||cancelled===null)unknown++;continue;}
  // Surface street and ferry records on the route's reporting system are
  // not closures of the named highway. Do not suggest them as detours.
  if(['Surface Street','Ferry'].includes(c.facility))continue;
  const current=lcsCurrent(stamp,now),overdue=active&&!indefinite&&(!Number.isFinite(end)||end<=now);
  const status=!current?'stale':overdue?'end-unconfirmed':active?'active':'planned';
  let delay=null;
  if(/^\d{1,3}$/.test(String(c.estimatedDelay)))delay=Number(c.estimatedDelay);
  // Keep current local closures, but only planned full mainline or
  // work with a positive agency delay estimate to avoid flooding the UI.
  if(!active&&!mainline&&!(delay>0))continue;
  const key=lcsText(r.index)||[c.closureID,c.logNumber,start].join('-');if(seen.has(key))continue;seen.add(key);
  rows.push({id:key,road:a.route||b.route,scope,district,direction:lcsText(r.location.travelFlowDirection)||'Direction unknown',
   from:[a.place,a.name].filter(Boolean).join(' · ')||'Start not named',to:[b.place,b.name].filter(Boolean).join(' · ')||'End not named',
   facility:lcsText(c.facility),type:lcsText(c.typeOfClosure),reason:lcsText(c.typeOfWork),
   ...(a.route===b.route&&a.route&&[a.lat,a.lon,b.lat,b.lon].every(Number.isFinite)?{coordinates:[a.lat,a.lon,b.lat,b.lon]}:{}),
   seasonal:/^winter closure$/i.test(c.typeOfWork||''),mainline,status,recordedAt:lcsISO(stamp),startedAt:lcsISO(actualStart),scheduledStart:lcsISO(start),scheduledEnd:indefinite?null:lcsISO(end),indefinite,delay,lanes:lcsText(c.lanesClosed)});
 }
 return {district,source:lcsURL(district),issuedAt:lcsISO(issuedAt),current:lcsCurrent(issuedAt,now),unknown,rows};
}
export async function fetchLaneClosures(read,now=Date.now()){
 const districts=await Promise.all(LCS_DISTRICTS.map(async d=>{
  try{return parseLaneClosures(await read(lcsURL(d)),d,now)}
  catch{return {district:d,source:lcsURL(d),issuedAt:null,current:false,unknown:null,rows:[]}}
 }));
 const rows=districts.flatMap(d=>d.rows).sort((a,b)=>Number(b.mainline)-Number(a.mainline)||Number(a.status==='planned')-Number(b.status==='planned')||a.road.localeCompare(b.road));
 return {source:LCS_HOME,retrievedAt:new Date(now).toISOString(),districts:districts.map(({rows,...d})=>d),rows};
}
