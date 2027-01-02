// These functions also run inline in the standalone browser page. The parity
// test compares their source to keep display and background decisions identical.
function mapFreshTimestamp(o){
 const d=o?.recordDate,t=o?.recordTime;if(!/^\d{4}-\d{2}-\d{2}$/.test(d||'')||!/^\d{2}:\d{2}:\d{2}$/.test(t||''))return null;
 const utc=Date.parse(d+'T'+t+'Z');if(!Number.isFinite(utc))return null;for(const offset of [7,8]){const at=utc+offset*3600000;const f=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});const v=Object.fromEntries(f.formatToParts(at).map(x=>[x.type,x.value]));if(v.year+'-'+v.month+'-'+v.day===d&&v.hour+':'+v.minute+':'+v.second===t&&at<=Date.now()+300000)return new Date(at).toISOString()}return null;
}
function mapFresh(at,max){const value=Date.parse(at);return Number.isFinite(value)&&value<=Date.now()+300000&&Date.now()-value<=max*60000}
// A completed restriction/release cannot be dated after the bulletin that
// reported it (or its observation for older archives). Keep the exact wording
// as evidence, but never interpret that clock as a confirmed transition.
const bulletinClockPrefix='Bulletin time conflict · transition unverified · ';
const bulletinClockFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function bulletinClockCandidates(hour,month,day,year){
 const h=Number(hour.slice(0,-2)),m=Number(hour.slice(-2)),y=Number(year.length===2?'20'+year:year),mo=Number(month),d=Number(day);
 if(h>23||m>59||mo<1||mo>12||d<1||d>31||y<2000||y>2199)return [];
 const wall=Date.UTC(y,mo-1,d,h,m);
 return [7,8].map(offset=>wall+offset*3600000).filter(at=>{
  const v=Object.fromEntries(bulletinClockFormatter.formatToParts(at).map(x=>[x.type,Number(x.value)]));
  return v.year===y&&v.month===mo&&v.day===d&&v.hour===h&&v.minute===m;
 });
}
// The publisher sometimes puts successive notices on adjacent HTML lines,
// and earlier captures joined them into one string. A capitalized standalone
// predicate after a complete notice starts a new assertion. Keep wrapped
// predicates with their subject and keep planned reopening prose intact.
function splitCaltransNoticeLines(report){
 return String(report||'').split('\n').flatMap(line=>{
  if(line.length>1500||line.includes(bulletinClockPrefix)||/^(?:CHP |NV 511 |Prior |Caltrans QuickMap · )/.test(line))return [line];
  const parts=[];let start=0;
  for(const m of line.matchAll(/\s+(?=(?:Is (?:reopened|closed)|Remains closed)\s+(?:from|at|to|between|northbound|southbound|eastbound|westbound|in both directions)\b)/g)){
   const prefix=line.slice(start,m.index);
   if(!/\b(?:is|are|remains?)\s+(?:closed|reopened|being held|required|reduced)|\bclosed (?:from|at|to|between)\b/i.test(prefix))continue;
   parts.push(prefix.trimEnd());start=m.index+m[0].length;
  }
  parts.push(line.slice(start));return parts;
 });
}
function flagBulletinClocks(report,...references){
 const valid=references.map(x=>typeof x==='number'?x:Date.parse(x)).filter(Number.isFinite);
 const reference=valid.length?Math.min(...valid):null;
 let conflict=false;
 const text=splitCaltransNoticeLines(report).map(line=>{
  if(line.includes(bulletinClockPrefix)){conflict=true;return line}
  if(reference===null||/^(?:CHP |NV 511 |Prior incident |Caltrans QuickMap · )/.test(line))return line;
  for(const match of line.matchAll(/\b(?:at|as of|since|effective(?: at| as of)?)\s+(\d{3,4})\s*hrs?\s+on\s+(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/gi)){
   const before=line.slice(0,match.index).split(/;\s*|\s+-\s+/).at(-1);
   if(!/\b(?:reopened|re-opened|no longer|lifted|released|cleared|(?:is|are|remains?)\s+(?:open|closed)|closed (?:from|at|to|between)|required|being held|reduced to)\b/i.test(before)||/\b(?:expected|estimated|scheduled|anticipated|will|to be|until(?! further notice)|till)\b/i.test(before))continue;
   const times=bulletinClockCandidates(match[1],match[2],match[3],match[4]);
   if(!times.length||times.some(at=>at>reference)){conflict=true;return line.replace(/^(\*\*For (?:Eastbound|Westbound|Northbound|Southbound) Traffic:\s*)?/i,(_,heading)=>(heading||'')+bulletinClockPrefix)}
  }
  return line;
 }).join('\n');
 return {report:text,conflict};
}
const roadRecordTimes=new WeakMap();
function checkpointTime(point){
 const stamp=point.recordTime;
 if(!stamp||typeof stamp!=='object')return null;
 if(!roadRecordTimes.has(stamp))roadRecordTimes.set(stamp,mapFreshTimestamp(stamp));
 return roadRecordTimes.get(stamp);
}
function checkpointPlace(p){return [p.direction,p.name].filter(Boolean).join(' · ')||'Checkpoint'}
// Caltrans locates both Hobart Mills checkpoints at Nevada County SR-89
// postmile 5, north of the Tahoe/Truckee corridor. Prosser Dam Road at
// postmile R0.85 is the Truckee approach and remains in scope.
function checkpointInRoadScope(route,name){
 return route!=='SR-89'||!/^Hobart Mills(?:\s*-\s*ECC only)?$/i.test(String(name||'').trim());
}
function scopeExcludedControl(id,line){
 if(id!=='89')return false;
 const match=String(line||'').replace(/^Prior restriction unverified · /,'').match(/^(?:RC|ROAD CLOSED|HT|R-[123]|R-1M|MIN|MAX|TTSD|TS|TH|TTA|TTS|ESC|VM|W) · (?:North|South) · (.+)$/i);
 return !!match&&!checkpointInRoadScope('SR-89',match[1]);
}
// Caltrans districts whose checkpoints cover each highway.
const checkpointDistricts={'80':[3],'50':[3],'88':[3,10],'89':[3,10],'267':[3],'28':[3]};
function checkpointCode(value){const code=String(value||'').trim().toUpperCase();return code==='ROAD CLOSED'?'RC':code==='R-1 MODIFIED'?'R-1M':code;}
const knownCheckpoint=/^(?:R-[0-3]|R-1M|HT|RC|MIN|MAX|TTSD|TS|TH|TTA|TTS|ESC|VM|W)$/;
// The source can publish independent passenger, commercial and other
// controls at the same direction/place. Match releases by checkpoint ID.
function checkpointReceipts(points,route){
 return (points||[]).filter(p=>p.route===route&&checkpointInRoadScope(route,p.name)&&knownCheckpoint.test(checkpointCode(p.status))&&mapFresh(checkpointTime(p),30)).map(p=>{
  const at=checkpointTime(p),issueAt=mapFreshTimestamp({recordDate:p.issueTime?.statusDate,recordTime:p.issueTime?.statusTime});
  return {id:p.id||null,line:checkpointCode(p.status)+' · '+checkpointPlace(p),at,...(issueAt&&issueAt<=at?{issueAt}:{})};
 });
}
function checkpointLineResolved(line,prior,current,checkedPlaces){
 const saved=(prior||[]).filter(p=>p.line===line);
 if(saved.length)return saved.every(p=>{
  if(!p.id)return false;
  const latest=(current||[]).find(q=>q.id===p.id&&q.line.slice(q.line.indexOf(' · ')+3)===line.slice(line.indexOf(' · ')+3));
  if(!latest)return false;
  if(latest.line===p.line)return latest.at>=p.at&&(!p.issueAt||!latest.issueAt||latest.issueAt>=p.issueAt);
  // A new fetch of a backdated or contradictory status does not supersede
  // a restriction that the same official record confirmed later.
  return latest.at>p.at&&(!p.issueAt||!!latest.issueAt)&&(!latest.issueAt||latest.issueAt>p.at);
 });
 const place=line.slice(line.indexOf(' · ')+3);
 // Older archives contain only direction/place. Never use an unrelated
 // R-0 from one of several co-located markers to clear such a restriction.
 return (checkedPlaces||[]).filter(p=>p===place).length===1;
}
function retainCheckpointReceipts(prior,current){
 const next=new Map((current||[]).filter(p=>p.id&&p.line&&!p.line.startsWith('R-0 · ')).map(p=>[p.id+'|'+p.line,p]));
 for(const p of prior||[]){
  if(!p.id||!p.line||p.line.startsWith('R-0 · '))continue;
  if(!checkpointLineResolved(p.line,[p],current,[]))next.set(p.id+'|'+p.line,p);
 }
 return [...next.values()];
}
function checkpointsVerified(id,feed,route){
 const data=feed?.data;if(!Array.isArray(data?.points)||!mapFresh(data.retrievedAt,30))return false;
 if((data.districts||[]).some(d=>(d.unavailable||d.partial)&&checkpointDistricts[id].includes(d.district)))return false;
 const points=data.points.filter(p=>p?.route===route&&checkpointInRoadScope(route,p.name));
 return points.length>0&&points.every(p=>knownCheckpoint.test(checkpointCode(p.status))&&mapFresh(checkpointTime(p),30));
}
function reconcileCheckpointStatus(r,feed,route,closureLabel,showTime){
 if(!r||r.displayReady)return r;
 const clock=flagBulletinClocks(r.report,r.publishedAt,r.evidence?.bulletinPublishedAt,r.fetchedAt);
 if(clock.conflict)r={...r,report:clock.report,clockConflict:true,status:r.status==='clear'?'report':r.status};
 const current=!r.failedRefresh&&!r.stale&&!['unavailable','loading'].includes(r.status)&&mapFresh(r.fetchedAt,30);
 const base=current||r.status==='loading'?r:{...r,status:'unavailable',report:'Current highway report unavailable. Verify with Caltrans.'};
 const points=feed?.data?.points?.filter(p=>checkpointInRoadScope(p?.route,p?.name)).map(p=>({...p,status:checkpointCode(p.status)}));
 const released=String(base.report||'').split('\n').some(line=>!line.includes(bulletinClockPrefix)&&/traffic is no longer being held/i.test(line));
 const hold=base.status==='hold'||/traffic is being held/i.test(base.report);
 if(base.status==='clear'&&(!feed||feed.pending&&!feed.failed&&!feed.data))return {...base,status:'loading',report:'Checking Caltrans checkpoints…'};
 const matches=mapFresh(feed?.data?.retrievedAt,30)&&Array.isArray(points)?
  points.filter(p=>p?.route===route&&p.status!=='R-0'&&knownCheckpoint.test(p.status)&&mapFresh(checkpointTime(p),30)):[];
 const unknownCodes=(points||[]).filter(p=>p?.route===route&&!knownCheckpoint.test(p.status)&&mapFresh(checkpointTime(p),30)).map(p=>p.status||'unreported');
 // A dated release can settle only an older HT at a named endpoint in the
 // explicitly covered direction. Caltrans direction headings have the same
 // authority as inline directions. A missing direction, simultaneous HT, or
 // a place-name substring does not establish passage; retain the hold.
 const holdPlace=value=>String(value||'').replace(/\s*\([^)]*\b(?:Co|County)\.?\)\s*$/i,'').trim().replace(/\s+/g,' ').toLowerCase();
 const releases=[];let directionHeading='';
 for(const raw of String(base.report||'').split('\n')){
  if(raw.includes(bulletinClockPrefix))continue;
  if(/^\s*\[/.test(raw)){directionHeading='';continue}
  const heading=raw.match(/^\s*\*\*For (north|south|east|west)bound Traffic:\s*/i);
  if(heading)directionHeading=heading[1].toLowerCase();
  const line=heading?raw.slice(heading[0].length):raw;
  const release=line.match(/\btraffic is no longer being held\b(.*?)\s+at (\d{2})(\d{2}) hrs on (\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/i);
  if(!release)continue;
  const prefix=line.slice(0,release.index).trim();
  if(prefix&&!/^(?:all\s*)?(?:(?:north|south|east|west)bound)?$/i.test(prefix))continue;
  const directionText=prefix+' '+release[1];
  const directions=[...new Set([...directionText.matchAll(/\b(north|south|east|west)bound\b/gi)].map(m=>m[1].toLowerCase()))];
  const all=/\bboth directions\b/i.test(directionText)||/\ball traffic is no longer being held\b/i.test(line);
  if(directions.length>1||directionHeading&&directions.length&&directions[0]!==directionHeading)continue;
  const direction=directionHeading||directions[0]||(all?'both':'');
  if(!direction)continue;
  const location=release[1].replace(/\b(?:(?:in\s+)?both directions|northbound|southbound|eastbound|westbound)\b/gi,'').trim();
  const range=location.match(/^from\s+(.+?)\s+to\s+(.+)$/i)||location.match(/^between\s+(.+?)\s+and\s+(.+)$/i);
  const point=location.match(/^at\s+(.+)$/i);
  const places=(range?[range[1],range[2]]:point?[point[1]]:[]).map(holdPlace).filter(Boolean);
  const ended=mapFreshTimestamp({recordDate:[release[6].padStart(4,'20'),release[4].padStart(2,'0'),release[5].padStart(2,'0')].join('-'),recordTime:release[2]+':'+release[3]+':00'});
  if(places.length&&ended&&Date.parse(ended)<=Date.now())releases.push({direction,places,ended});
 }
 if(feed?.failed&&matches.length&&base.status==='clear')return {...base,status:'unavailable',displayLabel:'Unknown · checkpoint refresh failed',report:'The last checkpoint report included restrictions. Verify with Caltrans.'};
 if(feed?.failed&&matches.some(p=>p.status==='RC'||p.status==='HT')&&base.status!=='closure'){
  const status=hold?'hold':base.status;
  const label=hold?'Traffic held':released?'Hold lifted in bulletin':status==='chains'?'Chain controls':'Check bulletin';
  return {...base,status,displayReady:true,displayLabel:label+' · prior closure or hold unverified',report:base.report+'\nCheckpoint refresh failed. Check QuickMap before travel.'};
 }
 // The bulletin can miss controls that checkpoints show, so alone it is no all-clear.
 if(base.status==='clear'&&!matches.length&&!checkpointsVerified(r.id,feed,route))return {...base,status:'report',displayReady:true,displayLabel:'Checkpoints not verified',report:'The highway bulletin lists no restrictions, but current Caltrans checkpoint data is missing. Chain controls may be active. Check QuickMap.'+(unknownCodes.length?' Unverified checkpoint codes: '+[...new Set(unknownCodes)].join(', ')+'.':'')};
 const active=feed?.failed?[]:matches.filter(p=>{
  if(p.status!=='HT')return true;
  const direction=String(p.direction||'').toLowerCase(),place=holdPlace(p.name);
  return !releases.some(r=>place&&r.places.includes(place)&&Date.parse(checkpointTime(p))<Date.parse(r.ended)&&(r.direction==='both'||direction===r.direction||direction===r.direction+'bound'||direction===r.direction[0]+'b'));
 });
 const stops=active.filter(p=>p.status==='HT'),closed=active.filter(p=>p.status==='RC');
 const controls=active.filter(p=>/^R-[123]$/.test(p.status)).sort((a,b)=>b.status.localeCompare(a.status));
 const trucks=active.filter(p=>['MIN','MAX','TTSD','TS','TH','TTA','TTS','R-1M'].includes(p.status));
 const other=active.filter(p=>!closed.includes(p)&&!stops.includes(p)&&!controls.includes(p)&&!trucks.includes(p));
 const facts=[...closed,...stops,...controls,...trucks,...other],first=facts[0];
 const level=controls[0]?.status,printed=Math.max(0,...Array.from(String(base.report).matchAll(/\bR-?([123])\b/gi),m=>Number(m[1])));
 const levelDiff=!!(level&&printed&&Number(level[2])!==printed);
 const status=base.status==='closure'||closed.length?'closure':hold||stops.length?'hold':level||base.status==='chains'?'chains':trucks.length||other.length?'advisory':base.status;
 const stronger=status!==base.status&&!(status==='hold'&&hold);
 const releasedPoints=base.status==='chains'&&(r.id==='28'||points?.some(p=>p.route===route&&p.name&&String(base.report).toLowerCase().includes(p.name.toLowerCase())))&&!controls.length&&!first&&checkpointsVerified(r.id,feed,route)&&points.filter(p=>p.route===route).every(p=>p.status==='R-0');
 const conflict=!!(releasedPoints||first&&current&&(levelDiff||stronger||base.status==='clear'));
 const places=points=>[...new Set(points.map(checkpointPlace))].sort((a,b)=>b.localeCompare(a)).join(' / ');
 let label='';
 if(closed.length)label='Closed at '+places(closed);
 else if(base.status==='closure')label=closureLabel(base);
 else if(stops.length)label=(released||base.clockConflict&&/traffic is no longer being held/i.test(base.report)?'Check hold at ':'Traffic held at ')+places(stops);
 else if(hold)label='Traffic held';
 else if(released)label='Hold lifted';
 if(status==='chains'&&level){
  const count=controls.filter(p=>p.status===level).length;
  label+=(label?' · ':'')+(printed>Number(level[2])?'R-'+printed+' in bulletin':level+' at '+count+' checkpoint'+(count===1?'':'s'));
 }
 if(status==='advisory'&&trucks.length)label='Truck restrictions at checkpoints';
 if(other.length||unknownCodes.length)label+=(label?' · ':'')+'Check checkpoint codes: '+[...new Set([...other.map(p=>p.status),...unknownCodes])].join(', ')+(unknownCodes.length?' (unverified meaning)':'');
 if(releasedPoints)label='Chains in bulletin · checkpoints R-0';
 if(conflict)label+=' · reports differ';
 if(base.clockConflict)label=(label?label+' · ':'')+'Bulletin time conflict · transition unverified';
 if(!label&&!first)return base;
 const pointTime=first?checkpointTime(first):null;
 const stamp=current?base.fetchedAt:pointTime;
 const pointNote=first?'Caltrans QuickMap · '+(first.status==='HT'?'Hold':first.status==='RC'?'Closure':level||first.status||'Unknown code')+' · '+checkpointPlace(first)+(facts.length>1?' · '+(facts.length-1)+' more points':'')+' · '+showTime(pointTime):'';
 return {...base,status,displayReady:true,displayLabel:label,pointNote,points:facts,conflict,corridorStatus:base.status,corridorAt:base.fetchedAt,fetchedAt:stamp,pointOnly:!current&&!!first};
}
// "No" only cancels the words next to it: "Road Closed - No detour" is still a closure.
const nvEnded='\\b[^.;,]{0,30}\\b(?:lifted|removed|ended|cancell?ed|not required|no longer|not in effect)\\b';
const nvStands=(text,word)=>{const left=String(text).replace(new RegExp('\\b(?:no|not|without|no longer)\\s+(?:[a-z]+\\s+){0,2}?(?:'+word+')\\b','gi'),' ').replace(new RegExp('\\b(?:'+word+')'+nvEnded,'gi'),' ');return new RegExp('\\b(?:'+word+')\\b','i').test(left)};
const nvClosed=text=>nvStands(text,'closed|closures?'),nvChains=text=>nvStands(text,'chains?');
function nvStaleAt(r,now){const at=Date.parse(r?.observedAt);return !r||!!r.stale||r.sourceStale===true||!Number.isFinite(at)||at>now||now-at>30*60000}
function nvStale(r){return nvStaleAt(r,Date.now())}
function nvUnknown(r){return !r.status||/^\s*(?:no report|unknown|unavailable)\s*$/i.test(r.status)}
// Only qualified individual reports count as current; a fresh list does not repair an omitted, disputed or superseded row.
function nvSegmentCurrentAt(r,now){return !!r&&!r.sourceConflict&&!r.scopeConflict&&!r.missingFromLatest&&!r.supersededBy&&!nvStaleAt(r,now)&&!nvUnknown(r)}
function nvSegmentCurrent(r){return nvSegmentCurrentAt(r,Date.now())}
// A later download is not a newer incident publication. Preserve exact
// source-scoped facts, and never allow an older or contradictory issue to
// establish a current change, clearance, or new map point.
function nvEventFacts(i){
 return {roadway:i.roadway||'',direction:i.direction||'',location:i.location||'',type:i.type||'',description:i.sourceDescription||i.description||'',lanes:i.lanes||'',
  fullClosure:!!i.fullClosure,passageUnverified:!!i.passageUnverified,vehicleOnly:!!i.vehicleOnly,ramp:!!i.ramp,laneConflict:!!i.laneConflict,vehicleScopeConflict:!!i.vehicleScopeConflict,vehicleDetails:i.vehicleDetails||'',starts:i.starts||null,ends:i.ends||null,source:i.source||''};
}
function reconcileNVTrafficIssue(old,next,now=Date.now()){
 if(!old||!next||old.id!==next.id||old.route!==next.route)return next;
 const a=Date.parse(old.observedAt),b=Date.parse(next.observedAt);
 if(!Number.isFinite(a)||!Number.isFinite(b)||a>now||b>now||b>a||now-a>86400000)return next;
 const prior=nvEventFacts(old),incoming=nvEventFacts(next);
 const conflict=old.issueConflict||(a===b&&JSON.stringify(prior)!==JSON.stringify(incoming)?{observedAt:old.observedAt,prior,conflicting:incoming}:null);
 if(a===b&&!conflict)return next;
 const result={...old,stale:true};
 for(const k of ['key','prior','lat','lon','pointSource','pointRetrievedAt','publicMarkerStatus','publicMarkerSource','publicMarkerCheckedAt','issueRollback'])delete result[k];
 if(conflict)result.issueConflict=conflict;
 if(b<a)result.issueRollback={returnedAt:next.observedAt,returned:incoming};
 return result;
}
function nvEventIssueCaution(group,failed){
 if(failed)return null;
 const now=Date.now();
 for(const i of [...(group?.incidents||[]),...(group?.previousIncidents||[])]){
  if(!(i.issueConflict||i.issueRollback)||!mapFresh(i.observedAt,30)||Date.parse(i.observedAt)>now)continue;
  const facts=[i.issueConflict?.prior||nvEventFacts(i),i.issueConflict?.conflicting,i.issueRollback?.returned].filter(Boolean);
  const candidate=facts.find(f=>(f.fullClosure||f.passageUnverified)&&!(f.starts&&Date.parse(f.starts)>now)&&!(f.ends&&Date.parse(f.ends)<=now))||
   facts.find(f=>f.fullClosure&&Date.parse(f.starts)>now&&Date.parse(f.starts)-now<=72*3600000&&!(f.ends&&Date.parse(f.ends)<=now));
  if(candidate)return {id:i.id,fact:candidate,planned:!!candidate.starts&&Date.parse(candidate.starts)>now};
 }
 return null;
}
function nvActiveEvents(group,failed){
 if(failed||!mapFresh(group?.incidentsAt,15)||!Array.isArray(group?.incidents))return [];
 return group.incidents.filter(i=>!i.scheduled&&!i.stale&&mapFresh(i.observedAt,30)&&(!i.starts||Date.parse(i.starts)<=Date.now())&&(!i.ends||Date.parse(i.ends)>Date.now()));
}
// Never promote a cached pre-start notice to a current event just because
// the clock crosses its start. A source refresh must check the start again.
function nvPlannedEvents(group,failed){
 if(failed||!mapFresh(group?.incidentsAt,15)||!Array.isArray(group?.incidents))return [];
 return group.incidents.filter(i=>i.scheduled&&i.fullClosure&&!i.issueConflict&&!i.issueRollback&&Date.parse(i.starts)>Date.now()&&(!i.ends||Date.parse(i.ends)>Date.now()));
}
function nvPlanTime(at){
 return new Date(at).toLocaleString('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' PT';
}
function nvPlanLabel(i,unverified=false){
 const elapsed=Date.parse(i.starts)<=Date.now();
 return (elapsed?'Scheduled closure start passed':'Planned closure')+' · '+[i.direction,i.location].filter(Boolean).join(' · ')+' · '+(elapsed?'scheduled start ':'starts ')+nvPlanTime(i.starts)+(i.ends?' · scheduled end '+nvPlanTime(i.ends):' · no end listed')+(unverified||i.stale||!mapFresh(i.observedAt,30)?' · listing not recently confirmed':'')+(elapsed?' · current passage unverified':' · not confirmed active');
}
function nvUnverifiedPlans(group,failed){
 const active=new Set([...nvActiveEvents(group,failed),...nvPlannedEvents(group,failed)].map(i=>i.id));
 const seen=new Set();
 return [...(group?.incidents||[]),...(group?.previousIncidents||[])].filter(i=>{
  if(active.has(i.id)||seen.has(i.id)||!(i.scheduled||i.scheduledStart)||!i.fullClosure||!mapFresh(i.observedAt,1440)||!Number.isFinite(Date.parse(i.starts))||i.ends&&Date.parse(i.ends)<=Date.now())return false;
  seen.add(i.id);return true;
 });
}
// A fresh list retrieval does not verify older individual incident records,
// conflicting lane information, or a previously observed incident omitted
// without a confirmed release. These are coverage gaps, not new closures.
function nvIncidentCoverage(group,failed){
 const available=!failed&&mapFresh(group?.incidentsAt,15)&&Array.isArray(group?.incidents);
 const confirmed=new Set(nvActiveEvents(group,failed).filter(i=>!i.laneConflict).map(i=>i.id));
 const unresolved=new Set(),planned=new Set(nvPlannedEvents(group,failed).map(i=>i.id));
 for(const i of [...(group?.incidents||[]),...(group?.previousIncidents||[])]){
  if((i.issueConflict||i.issueRollback)&&mapFresh(i.observedAt,1440)){unresolved.add(i.id);continue;}
  if(confirmed.has(i.id)||planned.has(i.id)&&!i.stale&&mapFresh(i.observedAt,30)||!i.scheduled&&i.starts&&Date.parse(i.starts)>Date.now()||i.ends&&Date.parse(i.ends)<=Date.now())continue;
  unresolved.add(i.id);
 }
 const inventoryRejected=Number.isSafeInteger(group?.incidentInventoryRejected)&&group.incidentInventoryRejected>0?group.incidentInventoryRejected:0;
 return {available,unverified:unresolved.size,inventoryRejected,complete:available&&!unresolved.size&&!inventoryRejected};
}
function nvConstraint(r){
 if(!r.sourceConflict||r.scopeConflict||r.missingFromLatest||r.supersededBy||!mapFresh(r.observedAt,30)||Date.parse(r.observedAt)>Date.now())return '';
 const reports=r.constraintReports||[];
 return reports.some(nvClosed)?'Observe closure':reports.some(nvChains)?'Follow chain rules':'';
}
function nvHeadline(group,failed){
 const events=nvActiveEvents(group,failed),segments=failed||group?.unavailable?[]:group?.segments||[];
 const current=segments.filter(nvSegmentCurrent),missing=segments.length-current.length;
 const retained=segments.filter(r=>r.missingFromLatest).length;
 const reports=current.flatMap(r=>[r.status,...(r.secondary||[])]),partial=missing?((missing>retained?' · '+(missing-retained)+' unknown':'')+(retained?' · '+retained+' earlier reports unverified':'')):!segments.length?' · restrictions unknown':'';
 const conflict=segments.find(r=>nvConstraint(r)==='Observe closure')||segments.find(r=>nvConstraint(r));
 const caution=conflict?' · 511 reports differ · '+nvConstraint(conflict)+' · '+[conflict.direction,conflict.segment].filter(Boolean).join(' · '):'';
 const conflictClosure=events.find(i=>i.vehicleScopeConflict&&i.fullClosure);
 if(conflictClosure)return {label:'Closure notice · '+[conflictClosure.direction,conflictClosure.location,conflictClosure.lanes].filter(Boolean).join(' · ')+' · Lane/vehicle reports differ · treat blockage as constraint'+caution+partial,tone:'closure',attention:true,passageUnverified:true};
 const blockage=events.find(i=>i.fullClosure&&i.location&&i.lanes);
 if(blockage)return {label:'Closure notice · '+blockage.direction+' · '+blockage.location+' · '+blockage.lanes+caution+partial,tone:'closure',attention:true};
 if(events.some(i=>i.fullClosure)||reports.some(nvClosed)||conflict&&nvConstraint(conflict)==='Observe closure')return {label:'Closure notice'+caution+partial,tone:'closure',attention:true};
 const vehicle=events.some(i=>i.vehicleOnly)?' · Check vehicle limits':'';
 // Do not call a conflicting partial-lane report a confirmed highway
 // closure. Still treat the possibility of a full blockage as a travel
 // constraint until an official update resolves the lane discrepancy.
 const uncertain=events.find(i=>i.passageUnverified);
 if(uncertain){
  const chain=reports.some(nvChains)||!!conflict;
  return {label:'Possible full blockage · '+[uncertain.direction,uncertain.location].filter(Boolean).join(' · ')+' · lane reports differ · verify passage'+(chain?' · Chain notice'+caution:'')+partial+vehicle,tone:chain?'chains':'advisory',attention:true,passageUnverified:true};
 }
 const issue=nvEventIssueCaution(group,failed);
 if(issue){
  const chain=reports.some(nvChains)||!!conflict;
  const label=(issue.planned?'Disputed planned closure':'Possible full blockage')+' · '+[issue.fact.direction,issue.fact.location].filter(Boolean).join(' · ')+(issue.planned?' · scheduled start '+nvPlanTime(issue.fact.starts):'')+' · 511 incident issue disputed or rolled back · verify passage';
  return {label:label+(chain?' · Chain notice'+caution:'')+partial+vehicle,tone:chain?'chains':'advisory',attention:true,passageUnverified:true,...(issue.planned?{plannedBlockage:true}:{})};
 }
 const plans=nvPlannedEvents(group,failed),plan=plans.sort((a,b)=>Date.parse(a.starts)-Date.parse(b.starts))[0]||nvUnverifiedPlans(group,failed)[0];
 if(plan){
  const chain=reports.some(nvChains)||!!conflict;
  return {label:nvPlanLabel(plan,!plans.includes(plan))+(chain?' · Chain notice'+caution:'')+partial+vehicle,tone:chain?'chains':'advisory',attention:true,plannedBlockage:true};
 }
 const lane=events.find(i=>i.location&&i.lanes&&!i.ramp)||events.find(i=>i.location&&i.direction&&!i.ramp);
 const detail=lane?' · '+lane.direction+' · '+lane.location+(lane.lanes?' · '+lane.lanes:/partially blocking/i.test(lane.description)?' · partial blockage':''):'';
 if(reports.some(nvChains)||conflict)return {label:'Chain notice'+caution+(events.length?' · incident'+detail:'')+partial+vehicle,tone:'chains',attention:true};
 if(events.length)return {label:'Traffic incident'+partial+detail+vehicle,tone:'advisory',attention:true};
 if(!reports.length)return {label:'Unknown',tone:'unavailable',attention:true};
 return {label:'Read report'+partial,tone:'report',attention:!!missing||!reports.every(t=>/^(?:dry|clear|normal)$/i.test(t))||group?.incidentsAt!==undefined&&!nvIncidentCoverage(group,failed).complete};
}
export {reconcileCheckpointStatus,splitCaltransNoticeLines,nvActiveEvents,nvPlannedEvents,nvUnverifiedPlans,nvPlanLabel,nvIncidentCoverage,nvHeadline,nvUnknown,nvStale,nvSegmentCurrent,nvSegmentCurrentAt,checkpointTime,checkpointPlace,mapFresh,checkpointsVerified,checkpointInRoadScope,scopeExcludedControl,checkpointReceipts,checkpointLineResolved,retainCheckpointReceipts,flagBulletinClocks,bulletinClockPrefix,reconcileNVTrafficIssue,nvEventIssueCaution};
