// A compact, read-only receipt of the existing Nevada 511 event check.
// Do not infer event-list coverage from restriction rows, cameras or weather.
export function nvClosureArchive(feed){
 const roadNames=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
 const source='https://www.nvroads.com/list/events/traffic';
 if(!feed||!Array.isArray(feed.groups))return null;
 const inventory=feed.coverage?.incidents;
 const groups=[];
 for(const route of roadNames){
  const candidates=[...feed.groups,...(feed.approach88?[feed.approach88]:[])].filter(g=>g?.route===route);
  const g=candidates.length===1?candidates[0]:null;
  let complete=!!g&&inventory?.source===source&&inventory.unavailable===false&&inventory.unscopedRejected===0&&g.incidentInventoryRejected===0&&Array.isArray(g.incidents);
  const current=Array.isArray(g?.incidents)?g.incidents:[],prior=Array.isArray(g?.previousIncidents)?g.previousIncidents:[];
  const events=[];
  for(const [incoming,previous] of [...current.map(i=>[i,false]),...prior.filter(i=>!current.some(c=>c?.id===i?.id&&c?.source===i?.source)).map(i=>[i,true])]){
   if(!incoming){complete=false;continue}
   const facts=[incoming,incoming.issueConflict?.prior,incoming.issueConflict?.conflicting,incoming.issueRollback?.returned].filter(Boolean);
   const possible=facts.filter(f=>(f.fullClosure===true||f.passageUnverified===true)&&f.ramp!==true&&f.vehicleOnly!==true);
   if(!possible.length)continue;
   const issueDisputed=!!(incoming.issueConflict||incoming.issueRollback);
   // The retained older record might itself be a partial restriction while
   // the contradictory same-issue record describes a full closure.
   const i={...incoming,...possible[0],direction:issueDisputed&&facts.some(f=>f.direction!==possible[0].direction)?'Unknown':possible[0].direction};
   if(i.route!==route||!/^\d+$/.test(String(i.id))||typeof i.location!=='string'||!i.location.trim()||
    !/^https:\/\/www\.nvroads\.com\/map#(?:Incidents|Closures|Construction|Roadwork|SpecialEvents|RoadConditions)-\d+$/.test(i.source||'')||!i.source.endsWith('-'+i.id)){complete=false;continue}
   events.push({id:String(i.id),route,...(typeof i.roadway==='string'&&i.roadway.trim()?{roadway:i.roadway.trim().slice(0,100)}:{}),location:i.location.slice(0,400),direction:typeof i.direction==='string'?i.direction.slice(0,80):null,source:i.source,
    observedAt:i.observedAt||null,starts:i.starts||null,ends:i.ends||null,scheduled:i.scheduled===true,stale:i.stale===true||previous,previous,
    disputed:issueDisputed||i.fullClosure!==true||i.passageUnverified===true||i.laneConflict===true||i.vehicleScopeConflict===true});
  }
  // A truncated or malformed inventory never becomes negative evidence.
  if(events.length>100)complete=false;
  groups.push({route,incidentsAt:g?.incidentsAt||null,complete,events:events.slice(0,100)});
 }
 return {source,retrievedAt:feed.retrievedAt||null,groups};
}

const closureSource='https://www.nvroads.com/list/events/traffic';
const closureRoutes=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const clock=(t,now,age)=>typeof t==='string'&&Number.isFinite(Date.parse(t))&&Date.parse(t)<=now&&now-Date.parse(t)<=age;
const direction=v=>{
 const d=String(v||'').trim().toLowerCase();
 if(/^(?:north\s*[/&]\s*south|south\s*[/&]\s*north|east\s*[/&]\s*west|west\s*[/&]\s*east|both directions)$/.test(d))return 'both';
 return ({e:'east',eb:'east',east:'east',eastbound:'east',w:'west',wb:'west',west:'west',westbound:'west',n:'north',nb:'north',north:'north',northbound:'north',s:'south',sb:'south',south:'south',southbound:'south',both:'both'})[d]||null;
};
// An independently verified incident-list comparison is positive evidence
// only. It never proves that restrictions are complete or a road reopened.
export function nvClosureGroup(receipt,route,now){
 if(!closureRoutes.includes(route)||receipt?.source!==closureSource||!clock(receipt.retrievedAt,now,900000)||!Array.isArray(receipt.groups))return null;
 const matches=receipt.groups.filter(g=>g?.route===route),g=matches.length===1?matches[0]:null;
 if(g?.complete!==true||!clock(g.incidentsAt,now,900000)||Date.parse(g.incidentsAt)>Date.parse(receipt.retrievedAt)||!Array.isArray(g.events)||g.events.length>100)return null;
 const valid=i=>i?.route===route&&typeof i.id==='string'&&/^\d+$/.test(i.id)&&typeof i.location==='string'&&!!i.location.trim()&&/^https:\/\/www\.nvroads\.com\/map#(?:Incidents|Closures|Construction|Roadwork|SpecialEvents|RoadConditions)-\d+$/.test(i.source||'')&&i.source.endsWith('-'+i.id);
 if(!g.events.every(valid)||new Set(g.events.map(i=>i.source)).size!==g.events.length||new Set(g.events.map(i=>i.id)).size!==g.events.length)return null;
 const other=receipt.groups.filter(x=>x?.route!==route).flatMap(x=>Array.isArray(x?.events)?x.events:[]);
 if(g.events.some(i=>other.some(o=>o?.source===i.source)))return null;
 return {route,incidentsAt:g.incidentsAt,events:g.events};
}
export function newNvClosureNotices(prior,next,now){
 if(!prior||!next||prior.route!==next.route||!Array.isArray(prior.events)||!Array.isArray(next.events))return [];
 const before=Date.parse(prior.incidentsAt),after=Date.parse(next.incidentsAt);
 if(!clock(prior.incidentsAt,now,900000)||!clock(next.incidentsAt,now,900000)||!(after>before&&after-before<=600000))return [];
 return next.events.filter(i=>{
  const start=Date.parse(i.starts),end=Date.parse(i.ends),issue=Date.parse(i.observedAt);
  return i.scheduled===false&&i.previous===false&&i.stale===false&&i.disputed===false&&direction(i.direction)&&clock(i.observedAt,after,1800000)&&issue>before&&
   (!i.starts||Number.isFinite(start)&&start<=now)&&(!i.ends||Number.isFinite(end)&&end>now)&&(!Number.isFinite(start)||!Number.isFinite(end)||end>start)&&
   !prior.events.some(old=>old.id===i.id||old.source===i.source);
 }).map(i=>({...i,direction:direction(i.direction),checkedAt:next.incidentsAt,previousCheckedAt:prior.incidentsAt}));
}
export function nvClosureNoticeReport(i){
 return 'Official Nevada 511 closure notice · '+(i.roadway&&i.roadway!==i.route?i.roadway.replace(/\s+/g,' ')+' · ':'')+i.location.replace(/\s+/g,' ').trim()+' · '+i.direction+'\nThis is a listed local closure; complete road restrictions and passage are not established.\nVerify the official source before travel.';
}
export function nvClosureNoticeSubject(i){return 'Official 511 local closure notice · '+String(i.report||'').split('\n')[0].replace(/^Official Nevada 511 closure notice · /,'').slice(0,180)}
export function nvClosurePushRoads(s){
 const rows=Array.isArray(s?.roads)?s.roads:[];
 const result=rows.map(r=>({...r,bulletin:s.bulletinSources?.[r.road],...(r.road==='nv:SR-88'?{approach88:s.approach88}:{}),...(r.road.startsWith('nv:')?{nevadaClosures:s.nevadaClosures,nevadaClosureComparisons:s.nevadaClosureComparisons||[]}: {})}));
 for(const route of closureRoutes)if(!rows.some(r=>r.road==='nv:'+route))result.push({road:'nv:'+route,status:'unavailable',nevadaClosures:s?.nevadaClosures,nevadaClosureComparisons:s?.nevadaClosureComparisons||[]});
 return result;
}
