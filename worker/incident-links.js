// An incident-report relation is not a merged incident. It can supplement
// provenance but must never change lane status, clearance or safety policy.
// Use only exact, direction-specific junction names and source call/start
// times. Do not join by road proximity, a shared city, refresh time or counts.
const collisionTypes=new Set(['accidentBlockingLanes','accident','accidentNoLanesBlocked','crash']);
const patrolCollision=/^Vehicle Accident(?:-(?:Injury|Property Damage|Fatal))?$/i;
const directionCode=s=>({n:'N',nb:'N',north:'N',northbound:'N',s:'S',sb:'S',south:'S',southbound:'S',e:'E',eb:'E',east:'E',eastbound:'E',w:'W',wb:'W',west:'W',westbound:'W'})[String(s||'').toLowerCase()];
const freshAt=(s,now,mins)=>Number.isFinite(Date.parse(s))&&Date.parse(s)<=now&&now-Date.parse(s)<=mins*60000;
function junction(s){
 // An explicitly named point only; refuse stretches, mile markers, arbitrary
 // directions, lane suffixes and prose qualifiers rather than guessing names.
 const v=String(s||'').trim().toUpperCase().replace(/\s+/g,' ');
 if(v.length<3||v.length>100||/\b(?:NEAR|BETWEEN|FROM|TO|MILE|MM|JWO|JEO|JNO|JSO|BEFORE|AFTER|RAMP|CONNECTOR|EXIT)\b/.test(v)||!/^[A-Z0-9][A-Z0-9 .'-]*$/.test(v)||!/[A-Z]/.test(v))return null;
 return v.replace(/\bRD\.?$/,'ROAD').replace(/\bST\.?$/,'STREET').replace(/\bBLVD\.?$/,'BOULEVARD').replace(/\bDR\.?$/,'DRIVE').replace(/\bAVE\.?$/,'AVENUE').replace(/\bLN\.?$/,'LANE').replace(/\bHWY\.?$/,'HIGHWAY').replace(/\./g,'');
}
function patrolJunction(p){
 // Preserve the raw dispatch location elsewhere. Recognize only a primary
 // highway plus explicit direction and a named junction following a slash.
 const m=String(p.location||'').match(/^(IR|I|US|SR|NV)[ -]?(\d+)\s+(N|S|E|W|NB|SB|EB|WB|NORTHBOUND|SOUTHBOUND|EASTBOUND|WESTBOUND)\s*\/\s*([^;]+?)(?:\s*;\s*(NB|SB|EB|WB))?$/i);
 if(!m)return null;
 const route=(m[1].toUpperCase()==='IR'?'I':m[1].toUpperCase()==='NV'?'SR':m[1].toUpperCase())+'-'+m[2],direction=directionCode(m[3]);
 if(route!==p.route||m[5]&&direction!==directionCode(m[5]))return null;
 const point=junction(m[4]);return point&&direction?{direction,point}:null;
}
function nvCollisionCandidate(i,p){
 if(i.route!==p.route||!collisionTypes.has(i.type)||!patrolCollision.test(p.type)||i.ramp||i.scheduled||i.roadway!==i.route)return false;
 const where=patrolJunction(p),start=Date.parse(i.starts),call=Date.parse(p.callAt);
 return !!where&&where.direction===directionCode(i.direction)&&where.point===junction(i.location)&&Number.isFinite(start)&&Number.isFinite(call)&&Math.abs(start-call)<=5*60000;
}
export function relateNevadaIncidents(g,now=Date.now()){
 const p=g.patrol;
 if(p?.status!=='current'||!freshAt(p.listingAt,now,10)||!freshAt(g.incidentsAt,now,15))return [];
 // Include older candidates in the ambiguity check. They cannot generate a
 // link on their own, but a second matching collision must not be swallowed.
 const incidents=[...(g.incidents||[]),...(g.previousIncidents||[]).filter(i=>!(g.incidents||[]).some(x=>x.id===i.id))];
 const pairs=[];
 for(const i of incidents)for(const row of p.rows||[])if(nvCollisionCandidate(i,row))pairs.push({i,row});
 return pairs.filter(({i,row})=>!i.stale&&!i.prior&&freshAt(i.observedAt,now,30)&&
  pairs.filter(x=>x.i.id===i.id).length===1&&pairs.filter(x=>x.row.id===row.id).length===1)
 .map(({i,row})=>({kind:'possible-same-collision',trafficId:i.id,patrolId:row.id,route:g.route,trafficStartedAt:i.starts,trafficUpdatedAt:i.observedAt,patrolCallAt:row.callAt,patrolListingAt:p.listingAt,
  basis:'Exact primary route, explicit direction, normalized named junction and call/start within five minutes; unique in both listings',trafficSource:i.source,patrolSource:p.source,
  ...(i.publicMarkerStatus==='matched'&&i.publicMarkerSource==='https://www.nvroads.com/map/mapIcons/Incidents'&&freshAt(i.publicMarkerCheckedAt,now,15)?{
   marker:{source:i.publicMarkerSource,id:i.id,checkedAt:i.publicMarkerCheckedAt,scope:'Same-publisher 511 map marker; no incident observation timestamp or independent collision report'}
  }:{}),
  ...(i.pointSource==='Nevada 511 event'?{samePublisherLocation:'Nevada 511 developer event point (not an independent incident report)'}:{})}));
}
