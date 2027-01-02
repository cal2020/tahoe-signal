// Independent message sign reconciliation. A sign is a dated message,
// not confirmation that the entire route is open or closed.
import {nevadaAuditReader} from './nevada-audit-reader.mjs';
import {nvClock} from './live-nevada-agreement.mjs';
import {pathToFileURL} from 'node:url';
const ORIGIN='https://ridgepop.com';
const routes=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const queries88=['SR-88','NV-88','88'];
const westPostings=new Set(['I-80 EB MM13.5 (E of Evans)','I-80 EB MM11.6 (W of Stoker)','I-80 EB MM9.3 (W of McCarran)','I-80 WB MM11.6 (E of McCarran)','I-80 WB MM17.5 (W of McCarran)','I-80 WB MM7.0 (W of Mogul)','I-80 WB MM14.3 (W of I-580)','US-50 EB DO0.6 (near Stateline)','US-50 WB DO1.1 (near Round Hill Village)','US-50 WB CC7.5 (W of US-395)']);
const eastPostings=new Set(['I-80 EB MM16.0 (W of Rock)','I-80 EB MM21.0 (near Lockwood)','I-80 WB MM24.0 (near Mustang)','I-80 WB MM0.7 (near Fernley)']);
const clean=x=>typeof x==='string'?x.replace(/<[^>]*>/g,' ').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim().slice(0,450):'';
const routeRefs=s=>[...s.matchAll(/(?:^|[^a-z0-9])((?:US|SR|NV|I|State Route|Highway|Hwy)[ -]?\d+)(?![a-z0-9])/gi)].map(m=>{const key=m[1].toUpperCase().replace(/[- ]/g,'').replace(/^([A-Z]+)(\d+)$/,'$1-$2');return /^(?:NV|STATEROUTE|HIGHWAY|HWY)-88$/.test(key)?'SR-88':key});
const inScope=(route,place,message,direction,issues)=>{
 if(!['I-80','US-50'].includes(route))return 'scoped';
 if(westPostings.has(place)&&routeRefs(place)[0]===route)return 'scoped';
 if(route==='I-80'&&(/\b(WEST OF RENO|GOLD RANCH|VERDI|DONNER|TRUCKEE|BOOMTOWN|MOGUL|GARSON|CABELA)\b|(?:CA|California)\s*[/–-]\s*(?:NV|Nevada)\s*state line|(?:CA|California|Nevada) state line/i.test(message)||place.startsWith('I-80 WB')&&direction==='Westbound'&&/I-80 CLOSED TO (?:ALL TRAFFIC|ALL VEHICLES|ALL TRUCKS) AT STATE LINE EXIT 1\b/i.test(message)))return 'scoped';
 if(route==='US-50'&&place==='I-580 SB MM1.7 (N of Clearview)'&&direction==='Southbound'&&/\bUS[- ]?50\s+(?:WB|WESTBOUND)\s+CLOSED\b/i.test(message))return 'scoped';
 if(route==='US-50'&&/\b(ECHO SUMMIT|KINGSBURY|STATELINE|SOUTH LAKE TAHOE|SPOONER SUMMIT|GLENBROOK|CAVE ROCK|ZEPHYR|SR-207|SR-28)\b/i.test(message))return 'scoped';
 if(routeRefs(place)[0]!==route){issues.push(route+' geographic scope unverified for sign posted at '+place);return 'unverified'}
 if(!eastPostings.has(place))issues.push(route+' unreviewed geographical sign '+place);
 return 'outside';
};
export function compareNevadaSigns(source,app,now=Date.now()){
 const issues=[],groups={},results=[];
 if(!app||!Array.isArray(app.groups))return {status:'nevada-sign-listing-incomplete',checkedAt:new Date(now).toISOString(),issues:['App list unavailable'],total:null,matched:null,groups:Object.fromEntries(routes.map(route=>[route,{listed:Array.isArray(source?.[route]?.rows)?source[route].rows.length:null,qualifying:null,matched:null,directionConflicts:null}]))};
 const appAt=Date.parse(app.retrievedAt);
 if(!Number.isFinite(appAt)||appAt>now||now-appAt>900000)issues.push('Stale or invalid app receipt');
 for(const route of routes){
  const raw=source?.[route]?.rows,g=(route==='SR-88'?app.approach88:app.groups.find(g=>g.route===route))?.signs;
  const count=groups[route]={listed:Array.isArray(raw)?raw.length:null,qualifying:0,matched:0,directionConflicts:0};
  if(!Array.isArray(raw)||!g||g.unavailable!==false||!Array.isArray(g.rows)){Object.assign(count,{qualifying:null,matched:null,directionConflicts:null});issues.push(route+' list unavailable');continue}
  if(!['www.nvroads.com','prod-nv.ibi511.com'].includes(g.sourceHost)||g.attempts!==(g.recovered?2:1))issues.push(route+' missing/invalid source provenance');
  if(route==='SR-88'){
   const queries=source[route].queries;
   if(!Array.isArray(queries)||!Array.isArray(g.queries)||g.queries.length!==3||queries88.some(q=>{const independent=queries.filter(x=>x.query===q&&Number.isSafeInteger(x.listed)&&x.listed>=0),published=g.queries.filter(x=>x.query===q&&Number.isSafeInteger(x.listed)&&x.listed>=0);return independent.length!==1||published.length!==1||independent[0].listed!==published[0].listed})||g.rows.length>g.queries.reduce((n,q)=>n+(Number.isSafeInteger(q.listed)?q.listed:0),0))issues.push(route+' incomplete or discrepant alias-query inventory');
   count.aliasQueries=queries||null;count.independentlyCheckedStatewide=true;
  }
  const basis=Date.parse(g.checkedAt||app.retrievedAt),expected=new Map(),seen=new Set();
  for(const r of raw){
   const id=String(r.DT_RowId),place=clean(r.name),direction=clean(r.direction)==='Unknown'?'':clean(r.direction),observedAt=nvClock(r.lastUpdated);
   if(!['Washoe','Carson City','Douglas','Storey','Lyon','Reno'].includes(r.area)||r.status!=='Ok'||!observedAt||Date.parse(observedAt)>basis||basis-Date.parse(observedAt)>900000)continue;
   const phases=[r.message,r.message2,r.message3].map(clean).filter(Boolean);
   const hazard=/chain|snow|ice\b|icy|winter|truck|clos|block|hold|delay|wind|flood|crash|prohib|restrict|traction|tire|avalanche|fog|visibility/i;
   // Keep original phases for matching. Explicit navigation-only travel-time
   // phases cannot supply route context for a separate generic caution.
   const advisoryPhases=phases.filter(phase=>!(/^travel times?\b/i.test(phase)&&!hazard.test(phase))),message=advisoryPhases.join(' '),refs=routeRefs(message);
   const roadway=route==='SR-88'&&routeRefs(clean(r.roadwayName))[0]===route?clean(r.roadwayName):null;
   if(!place||!(refs.includes(route)||!refs.length&&(routeRefs(place)[0]===route||roadway))||!hazard.test(message))continue;
   const scope=inScope(route,place,message,direction,issues);if(scope==='outside')continue;
   if(scope==='unverified')count.scopeUnverified=(count.scopeUnverified||0)+1;
   const code=place.match(/\b([NSEW]B)\b/)?.[1],postedDirection={NB:'Northbound',SB:'Southbound',EB:'Eastbound',WB:'Westbound'}[code],directionConflict=Boolean(postedDirection&&['Northbound','Southbound','Eastbound','Westbound'].includes(direction)&&direction!==postedDirection);
   if(expected.has(id))issues.push(route+' duplicate source ID '+id);
   expected.set(id,{id,place,roadway,direction,observedAt,phases,scopeUnverified:scope==='unverified',directionConflict,postedDirection:directionConflict?postedDirection:null});
   if(directionConflict)count.directionConflicts++;
  }
  count.qualifying=expected.size;
  for(const r of g.rows){
   const e=expected.get(r.id),mismatch=[];
   if(seen.has(r.id))mismatch.push('duplicate');
   if(!e)mismatch.push('not in independent scoped inventory');
   else {
    for(const k of ['place','direction','observedAt'])if(e[k]!==r[k])mismatch.push(k);
    if(JSON.stringify(e.phases)!==JSON.stringify(r.phases))mismatch.push('phases');
    if(e.roadway!==(r.roadway||null))mismatch.push('posting roadway');
    if(e.scopeUnverified!==Boolean(r.scopeUnverified))mismatch.push('geographic scope disposition');
    if(e.directionConflict!==Boolean(r.directionConflict)||e.postedDirection!==(r.postedDirection||null))mismatch.push('direction dispute');
   }
   seen.add(r.id);if(!mismatch.length)count.matched++;
   results.push({route,id:r.id,place:r.place,observedAt:r.observedAt,state:mismatch.length?'discrepant':e?.scopeUnverified?'matched-message-scope-unverified':'matched-source',mismatch,...(e?.scopeUnverified||mismatch.length?{appPhases:r.phases,sourcePhases:e?.phases??null,sourcePlace:e?.place??null,sourceDirection:e?.direction??null,scopeUnverified:e?.scopeUnverified??null}:{})});
  }
  for(const e of expected.values())if(!seen.has(e.id))results.push({route,id:e.id,place:e.place,observedAt:e.observedAt,state:'missing-app-row',sourcePhases:e.phases,sourceDirection:e.direction,scopeUnverified:e.scopeUnverified});
  if(count.qualifying!==count.matched||g.rows.length!==expected.size)issues.push(route+' sign list mismatch');
 }
 return {status:!issues.length&&results.every(r=>r.state==='matched-source')?'nevada-sign-listing-agreement-verified':'nevada-sign-listing-incomplete',checkedAt:new Date(now).toISOString(),scope:'Seven Nevada road-group message sign lists, exact eligible messages, receipt clocks, phase order and disputed directions. A matching cross-posted message does not verify geographic scope. NV-88 independently checked against complete statewide directory plus three alias queries; empty signs do not establish clearance.',total:Object.values(groups).every(c=>Number.isSafeInteger(c.qualifying))?Object.values(groups).reduce((s,c)=>s+c.qualifying,0):null,matched:Object.values(groups).some(c=>Number.isSafeInteger(c.matched))?Object.values(groups).reduce((s,c)=>s+(c.matched??0),0):null,groups,issues,results};
}
export async function checkLiveNevadaSignAgreement({fetcher=fetch,origin=ORIGIN,clock=Date.now,session}={}){
 const run=async()=>{
  const {read,official,failures,blocked,publicRequests}=nevadaAuditReader(fetcher,session);
  const core=routes.filter(r=>r!=='SR-88');
  const [app,...lists]=await Promise.all([read(origin+'/api/nevada-roads'),...core.map(route=>official('MessageSigns',route)),...queries88.map(q=>official('MessageSigns',q)),official('MessageSigns','')]);
  const sources=Object.fromEntries(core.map((r,i)=>[r,lists[i]]));
  const full=lists.at(-1),aliases=lists.slice(core.length,core.length+3);
  sources['SR-88']={...full,queries:queries88.map((query,i)=>({query,listed:aliases[i]?.rows?.length??null,host:aliases[i]?.host??null}))};
  const sourceInventoryComplete=Object.fromEntries(routes.map(r=>[r,Array.isArray(sources[r].rows)&&(r!=='SR-88'||aliases.every(a=>Array.isArray(a.rows)))]));
  const comparison=compareNevadaSigns(sources,app,clock());
  if(!Object.values(sourceInventoryComplete).every(Boolean)){
   comparison.total=null;
   for(const r of routes)if(!sourceInventoryComplete[r]&&comparison.groups[r])Object.assign(comparison.groups[r],{listed:null,qualifying:null,matched:null,directionConflicts:null});
   // Partially checked groups cannot contribute to the fully scoped matched count.
   const compared=Object.values(comparison.groups).filter(g=>Number.isSafeInteger(g.matched));comparison.matched=compared.length?compared.reduce((n,g)=>n+g.matched,0):null;
  }
  return {...comparison,sourceInventoryComplete,failures,publicListRequests:publicRequests(),accessBlocked:blocked(),sourceHosts:Object.fromEntries(routes.map(r=>[r,sources[r].host]))};
 };
 const first=await run();
 if(first.status==='nevada-sign-listing-agreement-verified')return first;
 // Moving publisher clocks or transport errors may only be resolved by
 // another complete source/app observation; retain the first failure.
 if(!first.accessBlocked&&!first.failures.some(f=>f.reason==='provider-pause-state-unverified')&&(first.failures.length||first.results?.some(r=>r.mismatch?.includes('observedAt')))){
  const second=await run();return {...second,firstAttempt:first};
 }
 return first;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const r=await checkLiveNevadaSignAgreement();console.log(JSON.stringify(r));if(r.status!=='nevada-sign-listing-agreement-verified')process.exitCode=1;
}
