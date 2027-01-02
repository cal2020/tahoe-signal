import {rwisReceipt} from './nevada-rwis.js';
import {patrolReceipt} from './nevada-patrol.js';
import {splitCaltransNoticeLines,flagBulletinClocks,bulletinClockPrefix,reconcileCheckpointStatus,nvActiveEvents,nvPlannedEvents,nvUnverifiedPlans,nvPlanLabel,nvIncidentCoverage,nvHeadline,nvUnknown,nvStale,nvSegmentCurrent,checkpointTime,checkpointPlace,mapFresh,checkpointsVerified,checkpointInRoadScope,scopeExcludedControl,checkpointReceipts,checkpointLineResolved} from './road-policy.js';
import {pacificStamp} from './road-scope.js';
import {nevadaObservation} from './observations.js';

export const CA_IDS=['80','50','88','89','267','28'];
export const CORRIDOR_NAMES={'80':'I-80','50':'US-50','88':'SR-88','89':'SR-89','267':'SR-267','28':'SR-28',
 'nv:I-80':'I-80 · NV','nv:US-50':'US-50 · NV','nv:SR-431':'NV-431','nv:SR-207':'NV-207','nv:SR-28':'NV-28','nv:I-580':'I-580 / US-395 · NV','nv:SR-88':'NV-88 · CA border to US-395',
 'return:80':'I-80 · Valley to Vallejo (CHP)','return:50':'US-50 · Valley to Sacramento (CHP)'};
const quickMap='https://quickmap.dot.ca.gov/';
const chpHome='https://m.chp.ca.gov/';
export const restrictionRank={closure:4,hold:3,chains:2,advisory:1,report:0,clear:0};
export const priorRestriction='Prior restriction unverified · ';
const controlRow=/^(?:RC|ROAD CLOSED|HT|R-[123]|R-1M|MIN|MAX|TTSD|TS|TH|TTA|TTS|ESC|VM|W) · (.+)$/;
// Preserve the place and direction across polls, including a prior omission
// recorded alongside a newer restriction. Only a reading there can resolve it.
export function missingRestrictions(old,road){
 const e=road.evidence;
 if(!old?.report||!road.report||!e)return [];
 const previous=old.report.split('\n').map(s=>s.startsWith(priorRestriction)?s.slice(priorRestriction.length):s);
 const current=road.report.split('\n');
 if(road.id.startsWith('nv:')){
  // Archive rows can begin with an optional travel direction. Never let
  // an update elsewhere in that direction resolve a missing stretch.
  const splitRow=line=>{
   const parts=line.split(' · ');
   const directed=parts.length>=3&&/^(?:(?:north|south|east|west)(?:bound)?|[NSEW]B|both(?: directions)?|unknown)$/i.test(parts[0]);
   return [parts.splice(0,directed?2:1).join(' · '),...parts];
  };
  const known=new Set(current.slice(1).filter(s=>!s.endsWith(' · Unknown')).map(s=>splitRow(s)[0]));
  return previous.slice(1).filter(s=>{
   const [place,...details]=splitRow(s);
   if(place.startsWith('NV 511 #'))return e.incidentCovered===false&&!known.has(place);
   if(place.startsWith('NV 511 planned #'))return e.incidentCovered===false&&!known.has(place)&&!known.has(place.replace('planned ',''));
   return !known.has(place)&&/\b(?:closed|closures?|chains?)\b/i.test(details.join(' '));
  });
 }
 return [...new Set(previous)].filter(s=>{
  const point=s.match(controlRow);
  return point&&!scopeExcludedControl(road.id,s)&&(!current.includes(s)||old.checkpointReceipts?.some(p=>p.line===s))&&!checkpointLineResolved(s,old.checkpointReceipts,e.checkpointReceipts,e.checkedPlaces);
 });
}
export const priorIncident='Prior incident unverified · ';
const chpGap='CHP coverage incomplete. Check QuickMap.';
const clearWithGap='No chain or closure restriction reported. '+chpGap;
const chpOnlyGap='Incomplete CHP coverage. Lane status and clearance unknown.';
const chpOnlyReady='CHP incident list only. Lane status and clearance unknown.';
// A missing dispatch list cannot establish that an incident disappeared.
// Retain only absent IDs from the affected centers, never a second copy
// of an incident for which we just obtained a fresh listing.
export function withChpCoverage(old,road){
 const e=road?.evidence;
 if(!old?.report||!road?.report||e?.chpCovered!==false)return road;
 const incidentID=line=>line.match(/^CHP ([A-Za-z0-9]+) · /)?.[1];
 const current=new Set(road.report.split('\n').map(incidentID).filter(Boolean));
 const missing=new Map();
 const olderIDs=new Set(old.report.split('\n').map(line=>incidentID(line.replace(/^Prior incident unverified · /,''))).filter(Boolean));
 const newIncident=[...current].some(id=>!olderIDs.has(id));
 for(const raw of old.report.split('\n')){
  const line=raw.startsWith(priorIncident)?raw.slice(priorIncident.length):raw;
  const id=incidentID(line);
  if(!id||current.has(id))continue;
  const center=id.match(/^\d{6}([A-Z]{2})\d+$/)?.[1];
  // A TK ticket may be published by Sacramento dispatch. A healthy
  // Truckee feed alone cannot settle that previously listed ticket.
  if(newIncident&&center&&e.chpMissing?.length&&!e.chpMissing.includes(center+'CC')&&!e.unverifiedIncidentIds?.includes(id))continue;
  missing.set(id,priorIncident+line);
 }
 if(!missing.size)return road;
 return {...road,report:[road.report,...[...missing.values()].sort()].join('\n')};
}
// Compare the independent road facts and CHP listings. Loss or return of
// source coverage alone must not become a traffic or reopening alert.
export function coverageOnly(old,road){
 if(!old?.report||!road?.report)return false;
 // A scope correction is not a physical reopening. Ignore only the
 // removed, explicitly identified remote checkpoint(s), and only when
 // road status and every other notice still match. Derived chain counts
 // can change with the scoped checkpoint set.
 const id=road.id||road.road;
 const oldRows=old.report.split('\n').map(chpNoticeWithoutCaveat),newRows=road.report.split('\n').map(chpNoticeWithoutCaveat);
 // An uncertainty label alone is not a physical incident change.
 if(old.status===road.status&&old.report!==road.report&&JSON.stringify(oldRows)===JSON.stringify(newRows))return true;
 // A correction to the source-clock label alone is not another road event.
 const rawClockReport=report=>splitCaltransNoticeLines(report.split('\n').map(line=>line.replaceAll(bulletinClockPrefix,'').replace(/^(Caltrans QuickMap · .+?) · Bulletin time conflict · transition unverified$/,'$1')).join('\n')).join('\n');
 if(old.status===road.status&&(old.report.includes(bulletinClockPrefix)||road.report.includes(bulletinClockPrefix))&&rawClockReport(old.report)===rawClockReport(road.report))return true;

 // When a pre-existing raw 511 event already contained both conflicting
 // fields, the explicit vehicle-scope warning is a display clarification,
 // not a second report or physical closure. Every raw fact must still match.
 if(id?.startsWith('nv:')&&old.status===road.status&&newRows[0]?.includes(' · Lane/vehicle reports differ · treat blockage as constraint')&&
    JSON.stringify(oldRows)===JSON.stringify(newRows.map((line,i)=>i===0?line.replace(' · Lane/vehicle reports differ · treat blockage as constraint',''):line)))return true;

 // The clock passing a planned start, or loss/return of source freshness,
 // does not prove a closure took effect or ended. Suppress repeated alerts
 // for exactly the same schedule; a changed start/end or actual closure
 // keeps a distinct fingerprint.
 if(id?.startsWith('nv:')&&old.status===road.status&&oldRows.some(s=>s.startsWith('NV 511 planned #'))&&newRows.some(s=>s.startsWith('NV 511 planned #'))){
  const canonical=rows=>rows.map((s,i)=>i===0||s.startsWith('NV 511 planned #')?s.replace(/Scheduled closure start passed/g,'Planned closure').replace(/ · scheduled start /g,' · starts ').replace(/ · listing not recently confirmed| · not confirmed active| · current passage unverified/g,''):s).sort();
  if(JSON.stringify(canonical(oldRows))===JSON.stringify(canonical(newRows)))return true;
 }
 if(old.status===road.status&&oldRows.some(line=>scopeExcludedControl(id,line))&&!newRows.some(line=>scopeExcludedControl(id,line))){
  const canon=rows=>rows.filter(line=>!scopeExcludedControl(id,line)).map((line,i)=>i===0||line.startsWith('Caltrans QuickMap · ')?line.replace(/(R-[123] at )\d+ checkpoints?/g,'$1[scoped checkpoints]'):line).sort();
  if(JSON.stringify(canon(oldRows))===JSON.stringify(canon(newRows)))return true;
 }
 const reports=[oldRows.join('\n'),newRows.join('\n')];
 const restrictionGap=reports.some(s=>s.includes(priorRestriction));
 const incidentGap=reports.some(s=>s.includes(priorIncident)||s.includes(chpGap)||s.includes(chpOnlyGap));
 if(!restrictionGap&&!incidentGap)return false;
 const nv=(road.id||road.road||'').startsWith('nv:');
 const canonical=r=>{
  const lines=r.report.split('\n').map(chpNoticeWithoutCaveat);
  if(incidentGap&&r.status==='clear')return ['report','No chain or closure restriction reported.'];
  const facts=lines.filter((line,i)=>{
   if(restrictionGap&&(nv?i===0||line.endsWith(' · Unknown'):line.startsWith('Caltrans QuickMap · ')))return false;
   return !incidentGap||![chpGap,chpOnlyGap,chpOnlyReady,'Lane impact and clearance unconfirmed.'].includes(line);
  }).map(line=>line===clearWithGap?'No chain or closure restriction reported.':
   line.startsWith(priorRestriction)?line.slice(priorRestriction.length):
   line.startsWith(priorIncident)?line.slice(priorIncident.length):line).sort();
  const chpOnly=incidentGap&&r.status==='advisory'&&facts.some(line=>line.startsWith('CHP '))&&facts.includes('No chain or closure restriction reported.');
  return [chpOnly?'report':r.status,...new Set(facts)];
 };
 return JSON.stringify(canonical(old))===JSON.stringify(canonical(road));
}
const chpCaveat={'scope-unverified':' (reported location; road scope and impact unverified)','disputed':' (source details differ; impact unverified)'};
const chpNoticeWithoutCaveat=line=>{
 if(!/^(?:Prior incident unverified · )?CHP [A-Za-z0-9]+ · /.test(line))return line;
 for(const suffix of Object.values(chpCaveat)){
  const end=line.lastIndexOf(' · https://m.chp.ca.gov/incident.aspx?id=');
  if(end>=0&&line.slice(0,end).endsWith(suffix))return line.slice(0,end-suffix.length)+line.slice(end);
 }
 return line;
};
const chpNotices=rows=>rows.map(i=>'CHP '+i.id+' · '+pacificStamp(i.reportedAt)+' · '+(i.direction==='unknown'?'direction unknown':i.direction)+' · '+i.location+' · '+i.type+(chpCaveat[i.sourceAgreement]||'')+' · '+i.sourceUrl).sort();
function priorChpRows(chp,road,scope){
 return (chp?.priorIncidents||[]).filter(i=>i.unverified&&i.road===road&&i.scope===scope&&(scope!=='return'||i.direction!=='EB')&&mapFresh(i.lastSeenAt,1440));
}
function priorChpIds(chp,road,scope){return priorChpRows(chp,road,scope).map(i=>i.id)}
const priorStates=['quickmap-still-listed','quickmap-disputed','quickmap-unverified','dispatch-ticket-scope-unverified','dispatch-center-unverified','awaiting-new-dispatch-receipt','awaiting-second-dispatch-check'];
function priorChpDiagnostics(chp,road,scope){
 const counts={};for(const row of priorChpRows(chp,road,scope)){
  const state=priorStates.includes(row.reconciliationState)?row.reconciliationState:'unclassified';
  counts[state]=(counts[state]||0)+1;
 }return counts;
}
function missingCenters(chp,centers){
 const fresh=mapFresh(chp?.retrievedAt,15)&&Array.isArray(chp?.incidents);
 return centers.filter(center=>!fresh||!chp.coverage?.some(c=>c.center===center&&c.status==='ok'));
}
// Keep timestamps in the observation receipt. The stable report text is also
// the event fingerprint, so a new retrieval alone must never trigger an alert.
function californiaSnapshot(bulletin,feed,chp){
 const {id}=bulletin,route=CORRIDOR_NAMES[id];
 const match=reconcileCheckpointStatus(bulletin,feed,route,()=>'Closure reported',pacificStamp);
 const facts=match.points||[],verified=checkpointsVerified(id,feed,route);
 const incidents=mapFresh(chp?.retrievedAt,15)?chp.incidents.filter(i=>i.road===id&&i.scope==='mountain'):[];
 const chpMissing=missingCenters(chp,id==='88'?['STCC','TKCC']:['TKCC','SACC']),unverifiedIncidentIds=priorChpIds(chp,id,'mountain'),covered=!chpMissing.length&&!unverifiedIncidentIds.length;
 const lines=chpNotices(incidents);
 const observedPoints=match.conflict&&!facts.length?feed.data.points.filter(p=>p.route===route&&checkpointInRoadScope(route,p.name)):facts;
 const pointTimes=Object.fromEntries(observedPoints.map(p=>[p.id||checkpointPlace(p),checkpointTime(p)]));
 const current=!bulletin.failedRefresh&&!bulletin.stale&&!['unavailable','loading'].includes(bulletin.status)&&mapFresh(bulletin.fetchedAt,30);
 const checkedPlaces=verified?feed.data.points.filter(p=>p.route===route&&checkpointInRoadScope(route,p.name)).map(checkpointPlace):[];
 const evidence={bulletinAt:current?(bulletin.publishedAt||bulletin.fetchedAt):null,bulletinPublishedAt:current?(bulletin.publishedAt||null):null,bulletinAsOf:bulletin.sourceTime||null,bulletinSource:bulletin.source||null,bulletinPrimarySource:bulletin.primarySource||null,bulletinSourceFormat:bulletin.sourceFormat||null,pointsVerified:verified,checkedPlaces,pointTimes,checkpointReceipts:mapFresh(feed.data?.retrievedAt,30)?checkpointReceipts(feed.data.points,route):[],
  chpCovered:covered,chpMissing,unverifiedIncidentIds,chpReconciliation:priorChpDiagnostics(chp,id,'mountain'),incidentIds:incidents.map(i=>i.id),conflict:!!match.conflict||!!match.clockConflict,...(match.clockConflict?{incomplete:true,bulletinClockConflict:true}:{})};
 // A fresh query alone does not establish coverage in either direction.
 if(verified&&covered&&current&&match.status==='clear'&&!match.conflict&&!match.clockConflict&&!incidents.length){
  const checks=evidence.checkpointReceipts;
  const directions=['east','west','north','south'].filter(dir=>checks.some(p=>{
   const travel=p.line.split(' · ')[1]?.toLowerCase();
   return p.line.startsWith('R-0 · ')&&[dir,dir+'bound',dir[0]+'b','both','both directions'].includes(travel);
  }));
  evidence.tripCheck={directions,chpAt:chp.retrievedAt,oldestPoint:checks.map(p=>p.at).sort()[0]};
 }
 let status=match.status,source=bulletin.source,text=match.report;
 if(facts.length||match.conflict){
  // Limit each restriction to its named place and direction. Preserve other
  // restrictions in the bulletin, including a stricter bulletin after R-0.
  const places=[...new Set(facts.map(p=>p.status+' · '+checkpointPlace(p)))].sort();
  if(facts.length)source=quickMap;
  text=['Caltrans QuickMap · '+match.displayLabel,...places,bulletin.status==='clear'?'Bulletin omitted these controls.':text].join('\n');
 }
 if(lines.length){
  if(['clear','report','unavailable'].includes(status))status='advisory';
  if(bulletin.status==='clear'&&!facts.length)text=verified?'No chain or closure restriction reported.':'Checkpoints unverified.';
  text=[...lines,'Lane impact and clearance unconfirmed.',text].join('\n');
 }else if(!covered&&status==='clear'){
  status='report';text=clearWithGap;
 }
 if(!covered&&text!==clearWithGap)text+='\n'+chpGap;
 const observed=match.fetchedAt|| (lines.length?chp.retrievedAt:null);
 return {id,report:text,status,source,sourceTime:bulletin.sourceTime||null,...(bulletin.returnReport?{returnReport:{...bulletin.returnReport,fetchedAt:bulletin.fetchedAt,bulletinPublishedAt:bulletin.publishedAt||null,bulletinSource:bulletin.source,bulletinPrimarySource:bulletin.primarySource||null,bulletinSourceFormat:bulletin.sourceFormat||null}}:{}),...(observed?{fetchedAt:observed}:{}),evidence};
}
function nevadaSnapshot(group,at){
 const now=Date.now(),segments=(group.segments||[]).map(row=>nevadaObservation(row,now));
 const {route,source}=group,id='nv:'+route,headline=nvHeadline({...group,segments},!mapFresh(at,30));
 const restrictionsIncomplete=!!group.missingStretches?.length||!!group.unavailable||!mapFresh(at,30)||!segments.length||segments.some(s=>!nvSegmentCurrent(s));
 const rows=segments.map(s=>{
  const unknown=headline.tone==='unavailable'||group.unavailable||!mapFresh(at,30)||!nvSegmentCurrent(s);
  return [s.direction,s.segment].filter(Boolean).join(' · ')+' · '+(unknown?'Unknown':[s.status,...(s.secondary||[]).slice().sort()].join(' · '));
 });
 const events=nvActiveEvents(group,!mapFresh(at,30));
 const disputedIncidentIds=[...new Set([...(group.incidents||[]),...(group.previousIncidents||[])].filter(i=>(i.issueConflict||i.issueRollback)&&mapFresh(i.observedAt,1440)).map(i=>i.id))];
 const plans=nvPlannedEvents(group,!mapFresh(at,30)),unverifiedPlans=nvUnverifiedPlans(group,!mapFresh(at,30));
 const notices=events.map(i=>['NV 511 #'+i.id,i.roadway,i.direction,i.location,i.lanes,i.description,i.source].filter(Boolean).join(' · ')).sort();
 notices.push(...[...plans,...unverifiedPlans].map(i=>['NV 511 planned #'+i.id,nvPlanLabel(i,unverifiedPlans.includes(i)),i.source].join(' · ')).sort());
 const incidentCoverage=nvIncidentCoverage(group,!mapFresh(at,30));
 const incidentCovered=group.incidentsAt===undefined?undefined:incidentCoverage.complete;
 // This receipt is only for weather alerts. An old report, dry surface or
 // unspecified travel direction cannot establish current restriction coverage.
 const allKnown=group.knownStretches>0&&group.missingStretches?.length===0;
 const explicit=s=>/^(?:no (?:traffic )?restrictions(?: are reported)?\.?)$/i.test(s.status)&&!(s.secondary||[]).length;
 const permitted=allKnown&&!restrictionsIncomplete&&incidentCovered&&headline.tone==='report'&&
  segments.every(explicit)&&!group.signs?.rows?.length&&!group.regionalAlerts?.length;
 const directions=permitted?['east','west','north','south'].filter(dir=>{
  const scoped=segments.filter(s=>[dir,dir+'bound',dir[0]+'b','both','both directions'].includes(s.direction?.toLowerCase()));
  return new Set(scoped.map(s=>s.segment)).size===new Set(segments.map(s=>s.segment)).size;
 }):[];
 const nvTripCheck={directions,incidentsAt:group.incidentsAt||null,oldestPoint:segments.map(s=>s.observedAt).sort()[0]||null};
 return {id,source:events.length||plans.length||unverifiedPlans.length||disputedIncidentIds.length?'https://www.nvroads.com/list/events/traffic':source,status:headline.tone,report:[headline.label,...notices,...rows.sort()].join('\n'),fetchedAt:at,
  evidence:{nvTripCheck,segments:segments.map(s=>[s.id,s.observedAt]),incidentCovered,incidentListingChecked:incidentCoverage.available,unverifiedIncidents:incidentCoverage.unverified,incidentInventoryRejected:incidentCoverage.inventoryRejected,disputedIncidentIds,restrictionsIncomplete,plannedClosureIds:plans.map(i=>i.id),plannedClosureTimes:Object.fromEntries([...plans,...unverifiedPlans].map(i=>[i.id,{starts:i.starts,ends:i.ends,observedAt:i.observedAt}])),possibleBlockageIds:events.filter(i=>i.passageUnverified).map(i=>i.id),incidentIds:events.map(i=>i.id),incidentTimes:Object.fromEntries(events.map(i=>[i.id,i.observedAt])),incomplete:incidentCovered===false||restrictionsIncomplete}};
}
export function roadSnapshot(bulletins,checkpoints,chp,nevada=null){
 const roads=bulletins.map(r=>californiaSnapshot(r,{data:checkpoints},chp));
 if(nevada){
  for(const group of nevada.groups)if(group.route!=='SR-88')roads.push(nevadaSnapshot(group,nevada.retrievedAt));
  // Downstream CHP reports have separate subscription keys. They cannot
  // become a resort restriction, or be sent to an existing mountain watch.
  for(const road of ['80','50']){
   const chpMissing=missingCenters(chp,road==='80'?['SACC','GGCC']:['SACC']),unverifiedIncidentIds=priorChpIds(chp,road,'return'),ready=!chpMissing.length&&!unverifiedIncidentIds.length;
   const incidents=mapFresh(chp?.retrievedAt,15)?chp.incidents.filter(i=>i.scope==='return'&&i.road===road&&i.direction!=='EB'):[];
   const bulletin=bulletins.find(b=>b.id===road),downstream=!bulletin?.failedRefresh&&!bulletin?.stale&&mapFresh(bulletin?.fetchedAt,10)?bulletin.returnReport:null;
   const clock=downstream?flagBulletinClocks(downstream.report,bulletin.publishedAt,bulletin.fetchedAt):null,byway=clock?.conflict?{...downstream,report:clock.report,clockConflict:true,allRegionsChecked:false,status:downstream.status==='clear'?'report':downstream.status}:downstream;
   const report=[...(byway?['Caltrans downstream bulletin · '+byway.report]:[]),...chpNotices(incidents),ready?chpOnlyReady:chpOnlyGap].join('\n');
   const status=byway&&restrictionRank[byway.status]>restrictionRank.advisory?byway.status:incidents.length||byway?.status==='advisory'?'advisory':ready?'report':'unavailable';
   // Archive eastbound listings independently of the legacy westbound
   // notification fingerprint. Same source poll, no added subscription or
   // event delivery. Keep omitted tickets prior-only until CHP reconciliation.
   const eastbound=mapFresh(chp?.retrievedAt,15)?chp.incidents.filter(i=>i.scope==='return'&&i.road===road&&i.direction==='EB'):[];
   const eastPrior=(chp?.priorIncidents||[]).filter(i=>i.unverified&&i.scope==='return'&&i.road===road&&i.direction==='EB'&&mapFresh(i.lastSeenAt,1440));
   const eastboundChp={checkedAt:chp?.retrievedAt||null,complete:mapFresh(chp?.retrievedAt,15)&&!chpMissing.length&&!eastPrior.length&&eastbound.length<=30,
    rows:chpNotices(eastbound).slice(0,30),prior:chpNotices(eastPrior).slice(0,30),truncated:eastbound.length>30||eastPrior.length>30};
   // The legacy return subscription only contains westbound CHP tickets.
   // Keep independent, direction-specific checks for the departure model.
   const blockers=[...(chp?.incidents||[]),...(chp?.priorIncidents||[]).filter(i=>i.unverified)].filter(i=>i.scope==='return'&&i.road===road);
   const directions=byway?.allRegionsChecked&&byway.status==='clear'&&!chpMissing.length?
    ['east','west'].filter(dir=>blockers.every(i=>i.direction===(dir==='east'?'WB':'EB'))):[];
   const tripCheck={directions,chpAt:chp?.retrievedAt||null};
   roads.push({id:'return:'+road,source:byway?bulletin.source:chpHome,status,fetchedAt:byway?bulletin.fetchedAt:chp.retrievedAt,report,evidence:{tripCheck,eastboundChp,chpCovered:ready,chpMissing,unverifiedIncidentIds,chpReconciliation:priorChpDiagnostics(chp,road,'return'),incidentIds:incidents.map(i=>i.id),bulletinAt:!bulletin||bulletin.failedRefresh||bulletin.stale||!mapFresh(bulletin.fetchedAt,10)?null:(bulletin.publishedAt||bulletin.fetchedAt),bulletinPublishedAt:byway?(bulletin.publishedAt||null):null,bulletinSource:bulletin?.source||null,bulletinPrimarySource:bulletin?.primarySource||null,bulletinSourceFormat:bulletin?.sourceFormat||null,incomplete:!ready||!!byway?.clockConflict||!byway&&bulletin?.returnReport!==undefined,...(byway?.clockConflict?{bulletinClockConflict:true,conflict:true}:{})}});
  }
 }
 // Nevada SR-88 is its own subscription and archive key, never part of
 // California SR-88 or an entry copied from the six primary area groups.
 const approachGroup=nevada?.approach88?.route==='SR-88'&&!nevada?.groups?.some(g=>g.route==='SR-88')?nevada.approach88:null;
 const approach=approachGroup?nevadaSnapshot(approachGroup,nevada.retrievedAt):null;
 const approach88=approach?{checkedAt:approach.fetchedAt,status:approach.status,report:approach.report,
  segments:approach.evidence.segments.map(([id,at])=>{const row=nevada.approach88.segments.find(s=>s.id===id);return [id,at,[row?.direction,row?.segment].filter(Boolean).join(' · ')]}),incidentTimes:approach.evidence.incidentTimes,incidentsAt:nevada.approach88.incidentsAt||null,
  restrictionsVerified:!approach.evidence.restrictionsIncomplete&&approachGroup.knownStretches>0&&Array.isArray(approachGroup.missingStretches)&&approachGroup.missingStretches.length===0&&approach.evidence.segments.every(([id])=>typeof id==='string'&&id.trim())&&new Set(approach.evidence.segments.map(([id])=>id)).size===approach.evidence.segments.length,incidentsVerified:approach.evidence.incidentCovered===true,nvTripCheck:approach.evidence.nvTripCheck}:null;
 if(approach)roads.push(approach88.restrictionsVerified&&approach88.incidentsVerified?approach:{...approach,status:'unavailable',evidence:{...approach.evidence,incomplete:true}});
 const coverage={approach88,nevadaPatrol:patrolReceipt(nevada?.patrol),nevadaDirectRWIS:rwisReceipt(nevada?.directRWIS),checkpointsAt:checkpoints.retrievedAt,checkpointDistricts:checkpoints.districts||[],chpAt:chp.retrievedAt,centers:chp.coverage,chpDispatchCheck:chp.dispatchCheck||null,chpQuickMapCheck:chp.quickMapCheck||null,chpQuickMapCandidates:(chp.quickMapCandidates||[]).filter(i=>i.kind==='republished-map-only'&&i.checkedAt===chp.quickMapCheck?.checkedAt&&mapFresh(i.checkedAt,15)),chpQuickMapCandidateCount:mapFresh(chp.quickMapCheck?.checkedAt,15)&&Number.isSafeInteger(chp.quickMapCandidateCount)?chp.quickMapCandidateCount:null,nevadaAt:nevada?.retrievedAt,nevadaEvidence:nevada?.coverage,
  byRoad:Object.fromEntries(roads.map(r=>[r.id,r.evidence]))};
 const incomplete=roads.filter(r=>r.evidence.incomplete||r.evidence.pointsVerified===false||r.evidence.chpCovered===false||!r.fetchedAt||r.status==='unavailable'||r.evidence.bulletinAt===null).map(r=>r.id);
 return {roads,retrievedAt:new Date().toISOString(),coverage,incomplete};
}
