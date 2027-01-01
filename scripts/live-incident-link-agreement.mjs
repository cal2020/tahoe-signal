// Independent check: direct public 511 list + public patrol board + app.
// A zero-pair listing proves only the observed sample, not matching skill.
import {pathToFileURL} from 'node:url';
import {nevadaAuditReader} from './nevada-audit-reader.mjs';
import {nvClock} from './live-nevada-agreement.mjs';
import {comparePatrol} from './live-nevada-patrol-agreement.mjs';
const clean=s=>String(s??'').replace(/<[^>]*>/g,' ').replace(/&amp;/gi,'&').replace(/&nbsp;/gi,' ').replace(/\s+/g,' ').trim();
const dir=s=>['N','S','E','W'].find(d=>[d,d+'B',({N:'NORTH',S:'SOUTH',E:'EAST',W:'WEST'})[d],({N:'NORTH',S:'SOUTH',E:'EAST',W:'WEST'})[d]+'BOUND'].includes(clean(s).toUpperCase()));
function name(s){
 const words=clean(s).toUpperCase().split(' ');
 if(words.some(w=>['NEAR','BETWEEN','FROM','TO','MILE','MM','JWO','JEO','JNO','JSO','BEFORE','AFTER','RAMP','CONNECTOR','EXIT'].includes(w))||!(/^[A-Z0-9][A-Z0-9 .'-]{2,99}$/).test(words.join(' '))||!/[A-Z]/.test(words.join(' ')))return null;
 const last=words.at(-1).replace(/\.$/,'');
 words[words.length-1]=({RD:'ROAD',ST:'STREET',BLVD:'BOULEVARD',DR:'DRIVE',AVE:'AVENUE',LN:'LANE',HWY:'HIGHWAY'})[last]||last;
 return words.join(' ').replaceAll('.','');
}
function point(p){
 const [prefix,suffix,...extra]=p.location.split(';').map(clean),[road,place,...cross]=prefix.split('/').map(clean),parts=road.toUpperCase().split(' ');
 if(extra.length||cross.length||!place||parts.length<2||parts.length>3)return null;
 const d=dir(parts.pop()),r=parts.join('').replace(/^IR/i,'I').replace(/^NV/i,'SR').replace(/^(I|SR|US)-?(\d+)$/,'$1-$2');
 if(!d||r!==p.route||suffix&&(!/^[NSEW]B$/i.test(suffix)||dir(suffix)!==d))return null;
 const n=name(place);return n?{d,n}:null;
}
const collision=r=>['accidentBlockingLanes','accident','accidentNoLanesBlocked','crash'].includes(r.type);
const within=(a,b,ms)=>Number.isFinite(Date.parse(a))&&Number.isFinite(Date.parse(b))&&Math.abs(Date.parse(a)-Date.parse(b))<=ms;
// Audit the whole statewide inventory before applying reviewed Tahoe/Reno
// scopes. A search for "Reno" returns an empty 511 table despite actual
// regional records; an empty text search is the authorized complete list.
const outsideUS395=Object.freeze({
 'BIG SPRINGS ROAD':{reason:'Near Topaz Ranch Estates/Holbrook Junction, south of the monitored I-580 shared corridor',sources:['https://douglascountynv.granicus.com/DocumentViewer.php?file=douglascountynv_734a97342e2af6a6f6da52e7fcaa2f35.pdf&view=1#page=185','https://cdnsm5-hosted.civiclive.com/UserFiles/Servers/Server_12493019/File/Visitors/Dept/Public%20Works/Road%20Maintenance/DC%20Roads%20April%2004%202014_201409301117046177.pdf#page=69']},
 'GOLDEN VALLEY ROAD':{reason:'North Valleys north of McCarran Boulevard, outside the monitored I-580 shared corridor',sources:['https://www.dot.nv.gov/home/showpublisheddocument/23513/638846445449600000#page=18']}
});
function officialCollisionScope(r,now){
 if(r.region!=='Reno'||r.state!=='Nevada'||r.showOnMap===false||!collision({type:r.eventSubType})||!['Incidents','Closures','Construction','Roadwork','SpecialEvents','RoadConditions'].includes(r.layerName))return null;
 const end=nvClock(r.endDate),start=nvClock(r.startDate);
 if(end&&Date.parse(end)<=now||start&&Date.parse(start)>now&&r.isFullClosure!==true)return null;
 const route=clean(r.roadwayName).replace(/^NV-/,'SR-'),place=clean(r.locationDescription);
 if(!place)return 'review';
 if(['I-580','SR-431','SR-207','SR-28','SR-88'].includes(route))return route;
 if(route==='I-80'){
  if(/Fernley|Wadsworth|Sparks|Mustang|Lovelock|USA Pkwy/i.test(place))return null;
  if(/California|CA state|Verdi|Gold Ranch|Boomtown|Cabela|Garson|Mogul|Robb|McCarran|Keystone|Virginia St|Wells Ave|West Reno|Downtown Reno|I-580|US-395|4th St|Exit (?:[1-9]|1[0-5])\b|WA-0?(?:[1-9]|1[0-5])\b/i.test(place))return route;
  return 'review';
 }
 if(route==='US-50'){
  if(/Dayton|Fallon|Stagecoach|Silver Springs|Arrowhead|SR-341|US-95|US-50-ALT/i.test(place))return null;
  if(/Tahoe|Stateline|Kingsbury|Zephyr|Glenbrook|Spooner|Cave Rock|Kahle|Carson City|Carson St|SR-28|SR-207|US-395|California border|CC-[1-6]\b/i.test(place))return route;
  return 'review';
 }
 if(route==='US-395'){
  if(Object.hasOwn(outsideUS395,name(place)))return 'reviewed-outside';
  if(/Gardnerville|Minden|Stead|Red Rock|Sun Valley|Sutro|Oddie/i.test(place))return null;
  return /Washoe Valley|Eastlake|Damonte|Bowers Mansion|S\.? Virginia|Mt\.? Rose|Steamboat|Neil Rd|Meadowood|Moana|Plumb|Mill St|Reno Tahoe|Arrowhead|Carson City|Fairview|US-50|I-580/i.test(place)?'I-580':'review';
 }
 if(/^W\.? 4th St$/i.test(route)&&/I-80 Westbound/i.test(place)&&/ramp/i.test(r.laneDescription))return 'I-80';
 return null;
}
const recent=(s,now,m)=>within(s,new Date(now).toISOString(),m*60000)&&Date.parse(s)<=now;
export function compareIncidentLinks(traffic,patrolHTML,app,now=Date.now()){
 const p=comparePatrol(patrolHTML,app,now),issues=[],directMatches=[],reportedLinks=[],expectedLinks=[],g=[...(app.groups||[]),app.approach88].filter(Boolean);
 if(!p.appMatches||!p.sourceFresh)issues.push('patrol source changed, incomplete or stale');
 if(!Array.isArray(traffic))issues.push('traffic list unavailable');
 const expectedCollisionIds=[],reviewedOutside=[],retainedHistorical=[],expectedFresh=new Map(),appCollisions=g.flatMap(group=>(group.incidents||[]).filter(collision).map(i=>({key:group.route+'|'+i.id,row:i})));
 const checked=Date.parse(app.retrievedAt),scopeAt=Number.isFinite(checked)?checked:now;
 for(const row of traffic||[]){
  const route=officialCollisionScope(row,scopeAt),id=String(row.DT_RowId??row.id);
  if(route==='reviewed-outside'){reviewedOutside.push({id,route:row.roadwayName,location:clean(row.locationDescription),...outsideUS395[name(row.locationDescription)],scope:'Named landmark review, not an exact event coordinate'});continue}
  if(route==='review'){issues.push('unclassified official collision '+id);continue}
  if(!route)continue;
  const key=route+'|'+id;expectedCollisionIds.push(key);
  const updated=Date.parse(nvClock(row.lastUpdated)),recurrence=clean(row.recurrenceDescription);
  const fresh=!row.stale&&Number.isFinite(updated)&&updated<=scopeAt+300000&&updated>=scopeAt-30*60000&&(!row.startDate||!!nvClock(row.startDate))&&(!row.endDate||!!nvClock(row.endDate))&&(!recurrence||/^Mon, Tue, Wed, Thu, Fri, Sat, Sun: Active all day$/i.test(recurrence));
  expectedFresh.set(key,fresh);
  const found=appCollisions.filter(x=>x.key===key);
  if(found.length!==1)issues.push('missing or duplicate app collision '+key);
  else if(!!found[0].row.stale===fresh||found[0].row.prior)issues.push('collision freshness classification differs '+key);
 }
 for(const {key,row} of appCollisions)if(!expectedCollisionIds.includes(key)){
  // A prior/stale item absent from a successful live list is historical only.
  // Do not count it as a current list mismatch or evidence of clearance.
  if(row.stale)retainedHistorical.push({key,observedAt:row.observedAt,prior:!!row.prior,state:'not-in-current-list; no clearance inferred'});
  else issues.push('unexpected app collision '+key);
 }

 for(const group of g){
  const latest=group.incidents||[],older=(group.previousIncidents||[]).filter(i=>!latest.some(j=>j.id===i.id)),all=[...latest,...older],calls=p.expected.filter(r=>r.route===group.route);
  if(!Array.isArray(group.incidentLinks))issues.push(group.route+': link inventory missing');
  for(const r of latest.filter(r=>collision(r)&&expectedFresh.has(group.route+'|'+r.id))){
   const matches=(traffic||[]).filter(t=>String(t.DT_RowId??t.id)===r.id&&t.region==='Reno'&&t.state==='Nevada'&&clean(t.roadwayName)===r.roadway&&clean(t.locationDescription)===r.location&&clean(t.direction)===r.direction&&t.eventSubType===r.type&&nvClock(t.startDate)===r.starts&&nvClock(t.lastUpdated)===r.observedAt&&clean(t.laneDescription)===r.lanes);
   directMatches.push({route:group.route,id:r.id,matched:matches.length===1,fresh:expectedFresh.get(group.route+'|'+r.id)});
   if(matches.length!==1)issues.push('511 collision listing mismatch '+r.id);
  }
  const pairs=[];
  for(const r of all.filter(collision))for(const c of calls){
   if(r.route!==group.route||r.roadway!==group.route||r.scheduled||r.ramp||!/^Vehicle Accident(?:-(?:Injury|Property Damage|Fatal))?$/i.test(c.type))continue;
   const q=point(c);
   if(q&&q.d===dir(r.direction)&&q.n===name(r.location)&&within(r.starts,c.callAt,300000))pairs.push({r,c});
  }
  for(const {r,c} of pairs){
   const conflicts=pairs.filter(x=>x.r.id===r.id||x.c.id===c.id);
   if(conflicts.length===1&&!r.stale&&!r.prior&&recent(r.observedAt,now,30)&&recent(group.incidentsAt,now,15)&&p.sourceFresh&&p.appMatches)expectedLinks.push({route:group.route,trafficId:r.id,patrolId:c.id});
  }
  for(const l of group.incidentLinks||[]){
   const i=latest.find(r=>r.id===l.trafficId),c=calls.find(r=>r.id===l.patrolId);
   if(l.kind!=='possible-same-collision'||l.route!==group.route||!i||!c||l.trafficUpdatedAt!==i.observedAt||l.trafficStartedAt!==i.starts||l.patrolCallAt!==c.callAt||l.patrolListingAt!==p.listingAt||l.trafficSource!==i.source||l.patrolSource!=='https://roadhazards.nv.gov/')issues.push('link provenance mismatch '+l.trafficId);
   reportedLinks.push({route:group.route,trafficId:l.trafficId,patrolId:l.patrolId});
  }
 }
 const k=x=>[x.route,x.trafficId,x.patrolId].join('|');
 if(JSON.stringify(expectedLinks.map(k).sort())!==JSON.stringify(reportedLinks.map(k).sort()))issues.push('link inventory differs');
 return {status:issues.length?'incomplete':reportedLinks.length?'sample-links-matched':'sample-no-link-candidates',scope:'Observed current public 511 collision and NHP dispatch listings; not verified incident identity or clearance. Zero candidates is not a positive match test.',checkedAt:new Date(now).toISOString(),patrol:{total:p.total,regional:p.regional,matched:p.matched,sourceFresh:p.sourceFresh,listingAt:p.listingAt,appListingAt:p.appListingAt},officialInventorySize:Array.isArray(traffic)?traffic.length:null,officialCollisionCount:expectedCollisionIds.length,freshOfficialCollisionCount:[...expectedFresh.values()].filter(Boolean).length,reviewedOutside,retainedHistorical,collisionListings:directMatches,expectedLinks,reportedLinks,issues};
}
export async function checkLiveIncidentLinks({origin='https://ridgepop.com',fetcher=fetch}={}){
 const reader=nevadaAuditReader(fetcher),attempts=[];
 for(let n=0;n<2;n++)try{
  const [traffic,h,r]=await Promise.all([reader.official('traffic',''),fetcher('https://roadhazards.nv.gov/',{signal:AbortSignal.timeout(12000)}),fetcher(origin+'/api/nevada-roads',{signal:AbortSignal.timeout(25000),cache:'no-store'})]);
  if(!h.ok||!r.ok)throw Error('HTTP '+h.status+'/'+r.status);
  const result=compareIncidentLinks(traffic.rows,await h.text(),await r.json());attempts.push({...result,trafficHost:traffic.host});
  if(result.status!=='incomplete')break;
 }catch(e){attempts.push({status:'unavailable',error:e.message})}
 return {...attempts.at(-1),attempts,transportFailures:reader.failures};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const r=await checkLiveIncidentLinks();console.log(JSON.stringify(r,null,2));if(!['sample-links-matched','sample-no-link-candidates'].includes(r.status))process.exitCode=1;}
