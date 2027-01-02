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
   events.push({id:String(i.id),route,location:i.location.slice(0,400),direction:typeof i.direction==='string'?i.direction.slice(0,80):null,source:i.source,
    observedAt:i.observedAt||null,starts:i.starts||null,ends:i.ends||null,scheduled:i.scheduled===true,stale:i.stale===true||previous,previous,
    disputed:issueDisputed||i.fullClosure!==true||i.passageUnverified===true||i.laneConflict===true||i.vehicleScopeConflict===true});
  }
  // A truncated or malformed inventory never becomes negative evidence.
  if(events.length>100)complete=false;
  groups.push({route,incidentsAt:g?.incidentsAt||null,complete,events:events.slice(0,100)});
 }
 return {source,retrievedAt:feed.retrievedAt||null,groups};
}
