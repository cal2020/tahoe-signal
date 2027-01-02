import test from 'node:test';
import assert from 'node:assert/strict';
import {compareNevada,nvClock,checkLiveNevadaAgreement} from '../scripts/live-nevada-agreement.mjs';

const now=Date.parse('2026-12-31T14:23:00Z'),at='2026-12-31T13:57:00.000Z',starts='2026-12-31T14:30:00.000Z';
const records=[['I-80',79453],['US-50',79292],['SR-431',79262],['SR-207',79274],['SR-28',79270],['I-580',79455],['SR-88',79546]];
const segments=records.map(([roadway,id])=>({id,area:'Reno',roadway,description:roadway==='SR-88'?'From California border to US-395':'Test segment '+id,stale:false,primaryCondition:'Chains or Snow Tires Required',secondaryConditions:[],lastUpdated:'12/30/26, 5:19 PM'}));
const groups=segments.map(s=>({route:s.roadway,segments:[{id:String(s.id),roadway:s.roadway,segment:s.description,status:s.primaryCondition,secondary:[],observedAt:'2026-12-31T01:19:00.000Z',stale:true}],incidentsAt:new Date(now).toISOString(),incidents:[]}));
const row={id:346963,region:'Reno',state:'Nevada',roadwayName:'SR-431',layerName:'Closures',isFullClosure:true,direction:'Both',locationDescription:'Mt Rose Summit Parking Lot',laneDescription:'All lanes blocked - use other routes',startDate:'12/31/26, 6:30 AM',endDate:null,lastUpdated:'12/31/26, 5:57 AM',recurrenceDescription:'<b>Mon, Tue, Wed, Thu, Fri, Sat, Sun:</b><br/>Active all day<br/><br/>'};
const make=()=>{const a={retrievedAt:new Date(now).toISOString(),groups:structuredClone(groups.slice(0,-1)),approach88:structuredClone(groups.at(-1))};a.groups[2].incidents.push({id:'346963',fullClosure:true,direction:'Both',location:row.locationDescription,lanes:row.laneDescription,observedAt:at,starts,ends:null,scheduled:true,stale:false,source:'https://www.nvroads.com/map#Closures-346963'});return a};
test('independent Nevada listing and scheduled closure match without treating old conditions as current',()=>{
 const app=make(),r=compareNevada(segments,[row],app,now);
 assert.equal(r.status,'nevada-listing-agreement-verified');assert.equal(r.segmentsMatched,7);assert.equal(r.closuresMatched,1);
 assert.equal(Object.values(r.groupCounts).reduce((n,g)=>n+g.current,0),0);
 app.groups[2].incidents=[];const missing=compareNevada(segments,[row],app,now);
 assert.equal(missing.status,'nevada-listing-agreement-incomplete');assert.equal(missing.closures[0].state,'missing-or-duplicate-app-closure');
});
test('clock crossing does not accept a stale pre-start record as current and mismatched status is detected',()=>{
 const app=make(),later=Date.parse(starts);app.retrievedAt=new Date(later).toISOString();app.groups[2].incidents[0].stale=true;
 assert.equal(compareNevada(segments,[row],app,later).closures[0].state,'closure-or-clock-mismatch');
 delete app.groups[2].incidents[0].scheduled;
 assert.equal(compareNevada(segments,[row],app,later).closures[0].state,'matched-source');
 assert.equal(compareNevada(segments,[row],app,later).closures[0].sourceFresh,false);
 app.groups[0].segments[0].status='Dry';
 assert.equal(compareNevada(segments,[row],app,later).segmentDiscrepancies[0].state,'different-listing-or-clock');
 assert.equal(nvClock('11/01/26, 1:30 AM'),null,'ambiguous fallback clock is not guessed');
});
test('out-of-scope closures remain excluded, new road segment identifiers require review and missing pages cannot pass',async()=>{
 const app=make();
 const others=[{...row,id:5,roadwayName:'I-80',locationDescription:'Wadsworth'},{...row,id:6,locationDescription:'Exit 1 off ramp'},{...row,id:7,isFullClosure:false,laneDescription:'1 lane closed'}];
 assert.equal(compareNevada(segments,[row,...others],app,now).status,'nevada-listing-agreement-verified');
 assert.match(compareNevada([...segments,{...segments[0],id:678}], [row],app,now).issues.join(' '),/unclassified official segment 678/);
 const f=async url=>{const p=new URL(url);let data=p.pathname==='/api/nevada-roads'?app:p.pathname.endsWith('/traffic')?{recordsFiltered:1,data:[row]}:{recordsFiltered:8,data:[]};return {ok:true,json:async()=>data}};
 const result=await checkLiveNevadaAgreement({fetcher:f,clock:()=>now});
 assert.equal(result.status,'nevada-listing-agreement-incomplete');assert.match(result.issues.join(' '),/official road-condition list unavailable/);
});

test('failed official source is unknown instead of classifying every app listing as extra; verify whole-list fallback',async()=>{
 const app=make(),seen=[];for(const g of [...app.groups,app.approach88])g.inventoryCoverage={listed:1,listedCurrent:0,retained:0,retainedReported:0};
 const f=async url=>{const p=new URL(url);seen.push(p.hostname);if(p.pathname==='/api/nevada-roads')return {ok:true,json:async()=>app};
 if(p.hostname==='www.nvroads.com')return {ok:false};
 return {ok:true,json:async()=>p.pathname.endsWith('/traffic')?{recordsFiltered:1,data:[row]}:{recordsFiltered:segments.length,data:segments}}};
 const r=await checkLiveNevadaAgreement({fetcher:f,clock:()=>now});
 assert.equal(r.status,'nevada-listing-agreement-verified');assert.equal(r.officialHosts.segments,'prod-nv.ibi511.com');assert.equal(r.officialHosts.samePublisher,true);
 const missing=compareNevada(null,null,app,now);
 assert.equal(missing.status,'nevada-listing-agreement-incomplete');assert.ok(missing.issues.every(i=>!/extra app|extra or unresolved app/.test(i)));
});

test('independent full-closure listing comparison requires the Gold Ranch truck-only contradiction to be disclosed',()=>{
 const app=make(),conflict={...row,id:346983,roadwayName:'I-80',direction:'West',locationDescription:'Gold Ranch Rd',lastUpdated:'12/31/26, 6:15 AM',startDate:'12/31/26, 6:14 AM',description:'All lanes blocked - use other routes. Public Details: I-80 Westbound is closed to all trucks.',comment:'I-80 Westbound is closed to all trucks.'};
 const event={id:'346983',fullClosure:true,direction:'West',location:'Gold Ranch Rd',lanes:conflict.laneDescription,observedAt:'2026-12-31T14:15:00.000Z',starts:'2026-12-31T14:14:00.000Z',ends:null,stale:false,source:'https://www.nvroads.com/map#Closures-346983'};
 app.groups[0].incidents.push(event);
 let result=compareNevada(segments,[row,conflict],app,now);
 assert.equal(result.closures.find(x=>x.id==='346983').state,'closure-or-clock-mismatch');
 Object.assign(event,{vehicleScopeConflict:true,laneConflict:true,passageUnverified:true});
 result=compareNevada(segments,[row,conflict],app,now);
 assert.equal(result.closures.find(x=>x.id==='346983').state,'matched-source');
 assert.equal(result.closures.find(x=>x.id==='346983').vehicleScopeConflict,true);
});

test('the five newly published US-50 sections east of Fallon do not count as Tahoe coverage or weaken unknown-scope review',async()=>{
 const {parseNevadaRoads}=await import('../worker/observations.js');
 const eastern=[
  [79631,'From Sand Mountain to SR-839'],
  [79632,'From SR-839 to SR-121'],
  [79633,'From SR-121 to Mile Marker CH-77'],
  [79634,'From Mile Marker CH-77 to Mile Marker CH-98'],
  [79635,'From Mile Marker CH-98 to Lander County Line']
 ].map(([id,description])=>({id,area:'Reno',roadway:'US-50',description,lastUpdated:'12/31/26, 9:17 AM',primaryCondition:'No Report',secondaryConditions:[]}));
 const app=make(),all=[...segments,...eastern];
 const result=compareNevada(all,[row],app,now);
 assert.equal(result.status,'nevada-listing-agreement-verified');
 assert.equal(result.segmentsTotal,7);
 // Production parser independently admits the Tahoe segment but not any newly
 // published eastern segment (even if it has a real restriction).
 const tahoe={...segments[1],description:'California border to Glenbrook'};
 const data=[tahoe,...eastern.map(s=>({...s,primaryCondition:'Chains Required'}))];
 assert.deepEqual(parseNevadaRoads('US-50',{data,recordsFiltered:data.length},now).map(s=>s.id),[String(tahoe.id)]);
 const reused={...eastern[0],description:'California border to Glenbrook'};
 // Jan 1 read recovered these exact endpoint pairs under fresh IDs.
 const replacements=eastern.map((r,i)=>({...r,id:80007+i}));
 assert.equal(compareNevada([...segments,...replacements],[row],app,now).status,'nevada-listing-agreement-verified');
 assert.deepEqual(parseNevadaRoads('US-50',{data:[tahoe,...replacements],recordsFiltered:6},now).map(s=>s.id),[String(tahoe.id)]);
 const otherRoute={...eastern[0],roadway:'I-80'};
 const unknownPair={...replacements[0],description:'From Sand Mountain to unknown endpoint'};
 for(const changed of [reused,unknownPair,otherRoute])assert.match(compareNevada([...segments,changed],[row],app,now).issues.join(' '),/unclassified official segment/);
});

test('four Dec 31 east-Carson US-50 segments are excluded only for their reviewed exact endpoints and route',async()=>{
 const {parseNevadaRoads}=await import('../worker/observations.js');
 const eastern=[
  [79679,'From Arrowhead Dr to SR-341 (Geiger Grade Rd))'],
  [79680,'From SR-341 (Geiger Grade Rd) to River St (Dayton, Nevada)'],
  [79681,'From River St (Dayton, Nevada) to Flowery Ave (Dayton, Nevada)'],
  [79682,'From I-580 to Arrowhead Dr']
 ].map(([id,description])=>({id,area:'Reno',roadway:'US-50',description,lastUpdated:'12/31/26, 1:41 PM',primaryCondition:'No Report',secondaryConditions:[]}));
 const app=make(),r=compareNevada([...segments,...eastern],[row],app,now);
 assert.equal(r.status,'nevada-listing-agreement-verified');assert.equal(r.segmentsTotal,7);
 const west={...segments[1],description:'California border to Glenbrook'};
 assert.deepEqual(parseNevadaRoads('US-50',{data:[west,...eastern],recordsFiltered:5},now).map(s=>s.id),[String(west.id)]);
 const replacements=eastern.map((r,i)=>({...r,id:[79862,79863,79864,79861][i]}));
 assert.equal(compareNevada([...segments,...replacements],[row],app,now).status,'nevada-listing-agreement-verified');
 assert.deepEqual(parseNevadaRoads('US-50',{data:[west,...replacements],recordsFiltered:5},now).map(s=>s.id),[String(west.id)]);
 for(const changed of [{...eastern[3],description:'From I-580 to Spooner Summit'},{...replacements[1],description:'From SR-341 to unknown endpoint'},{...eastern[0],roadway:'I-80'}])assert.match(compareNevada([...segments,changed],[row],app,now).issues.join(' '),/unclassified official segment/);
});

test('a replacement Nevada 511 ID with a verified exact endpoint pair retains corridor scope, without promoting no-report or unknown pairs',()=>{
 const app=make();
 const pairs=[
 ['I-80','From California border to Mile Marker WA-5 (Boomtown Casino)',79756],
 ['I-580','From US-395 to Eastlake Blvd',79749],
 ['I-80','From McCarran Blvd East (Exit 19) to Mustang (Exit 23)',79750],
 ];
 const rows=pairs.map(([roadway,description,id])=>({...segments[0],roadway,description,id,primaryCondition:'No Report',lastUpdated:'12/31/26, 6:20 AM'}));
 for(const r of rows.slice(0,2)){
  app.groups.find(g=>g.route===r.roadway).segments.push({id:String(r.id),roadway:r.roadway,segment:r.description,status:'No Report',secondary:[],observedAt:'2026-12-31T14:20:00.000Z',stale:false});
 }
 const result=compareNevada([...segments,...rows],[row],app,now);
 assert.equal(result.status,'nevada-listing-agreement-verified');
 assert.equal(result.segmentsMatched,9);
 assert.equal(result.groupCounts['I-80'].current,0);
 const old=rows[0],changed={...old,id:99999};
 const replacement=structuredClone(app);replacement.groups[0].segments.at(-1).id='99999';
 assert.equal(compareNevada([...segments,changed,...rows.slice(1)],[row],replacement,now).status,'nevada-listing-agreement-verified');
 for(const change of [{...rows[2],description:'From Boomtown to unknown exit'},{...rows[2],roadway:'US-50'}]){
  assert.match(compareNevada([...segments,change],[row],make(),now).issues.join(' '),/unclassified official segment/);
 }
});

test('refreshed US-50 and SR-88 western rows are recognized, southern US-395 and eastern US-50 pairs excluded',()=>{
 const app=make();
 const reviewed=[
 ['US-50','From California border to Glenbrook, Nevada',79820],
 ['SR-88','From California border to US-395',79806],
 ['US-395','From N Red Rock Rd to California border',79815],
 ['US-50','From Fallon, Nevada to SR-839',79819],
 ].map(([roadway,description,id])=>({...segments[0],roadway,description,id,primaryCondition:'No Report',lastUpdated:'12/31/26, 6:20 AM'}));
 for (const r of reviewed.slice(0,2)){
  const g=r.roadway==='SR-88'?app.approach88:app.groups.find(g=>g.route===r.roadway);
  g.segments.push({id:String(r.id),roadway:r.roadway,segment:r.description,status:'No Report',secondary:[],observedAt:'2026-12-31T14:20:00.000Z',stale:false});
 }
 const r=compareNevada([...segments,...reviewed],[row],app,now);
 assert.equal(r.status,'nevada-listing-agreement-verified');
 assert.equal(r.segmentsMatched,9);
 assert.match(compareNevada([...segments,{...reviewed[3],description:'From Fallon, Nevada to unknown endpoint'}],[row],make(),now).issues.join(' '),/unclassified official segment/);
});

import {nevadaAuditReader} from '../scripts/nevada-audit-reader.mjs';
test('public audit requests identify list reads and expose failures without logging responses or mixing hosts',async()=>{
 const seen=[];
 const reader=nevadaAuditReader(async(url,{headers})=>{
  const u=new URL(url);seen.push({u,headers});
  if(u.pathname==='/api/nevada-roads')return {ok:false,status:503};
  const offset=JSON.parse(u.searchParams.get('query')).start;
  if(u.hostname==='www.nvroads.com')return {ok:true,json:async()=>({recordsFiltered:2,data:[{DT_RowId:1}]})};
  return {ok:true,json:async()=>({recordsFiltered:1,data:[{DT_RowId:3+offset}]})};
 });
 const result=await reader.official('WeatherStations','');
 assert.deepEqual(result.rows,[{DT_RowId:3}]);
 assert.equal(reader.failures[0].reason,'duplicate-id');
 assert.equal(reader.failures[0].page,2);
 for(const {u,headers} of seen){
  assert.equal(headers.referer,u.origin+'/roadconditions');
  assert.equal(headers['x-requested-with'],'XMLHttpRequest');
  assert.equal(u.searchParams.has('key'),false);
 }
 await reader.read('https://example.org/api/nevada-roads');
 assert.equal(seen.at(-1).headers.referer,undefined);
 assert.equal(reader.failures.at(-1).reason,'http-503');
});

test('source listing count must not include displaced closure records, even when retained for caution',()=>{
 const app=make(),g=app.groups[2],old={...g.segments[0],id:'888888',status:'Closed',missingFromLatest:true,stale:true};
 g.segments.push(old);g.inventoryCoverage={listed:1,listedCurrent:0,retained:1,retainedReported:1};
 let r=compareNevada(segments,[row],app,now);assert.equal(r.status,'nevada-listing-agreement-verified');
 assert.equal(r.inventoryCoverage['SR-431'].retained,1);
 g.inventoryCoverage.listed=2;r=compareNevada(segments,[row],app,now);
 assert.equal(r.status,'nevada-listing-agreement-incomplete');assert.match(r.issues.join(' '),/Latest listing\/retained inventory mismatch SR-431/);
});

test('independent Nevada audit pauses both public-list hosts on access denial and does not confuse missing inventory with zero listings',async()=>{
 for(const status of [401,403,429,451]){
  const seen=[];
  const reader=nevadaAuditReader(async url=>{const u=new URL(url);seen.push(u);return u.hostname==='ridgepop.com'?{ok:true,json:async()=>({app:true})}:{ok:false,status}});
  const result=await reader.official('RoadConditions','Reno');
  assert.equal(result.rows,null);assert.equal(result.host,null);assert.equal(reader.blocked().httpStatus,status);
  assert.equal((await reader.official('WeatherStations','')).rows,null);
  assert.equal(seen.length,1);assert.equal(seen[0].hostname,'www.nvroads.com');
  assert.deepEqual(await reader.read('https://ridgepop.com/api/nevada-roads'),{app:true});
  assert.equal(seen.length,2);assert.equal(reader.failures[0].reason,'http-'+status);
  assert.equal(reader.failures[1].reason,'provider-access-paused');
 }
 const {checkLiveNevadaAgreement}=await import('../scripts/live-nevada-agreement.mjs');
 const result=await checkLiveNevadaAgreement({fetcher:async url=>new URL(url).hostname==='ridgepop.com'?{ok:true,json:async()=>make()}:{ok:false,status:403},clock:()=>now});
 assert.equal(result.status,'nevada-listing-agreement-incomplete');
 assert.equal(result.segmentsTotal,null);assert.equal(result.closuresTotal,null);assert.equal(result.groupCounts['SR-88'].listed,null);
 assert.equal(result.accessBlocked.httpStatus,403);
});

test('independent Nevada gap evidence identifies unknown, expired, future and publisher-stale records without inflating current counts',()=>{
 const source=structuredClone(segments),app=make(),all=[...app.groups,app.approach88];
 const cases=[
  ['Dry','12/31/26, 6:20 AM',false,[]],
  ['Unknown','12/31/26, 6:20 AM',false,['condition-unreported']],
  ['Unavailable','12/31/26, 6:20 AM',false,['condition-unreported']],
  ['No Report','12/31/26, 6:20 AM',false,['condition-unreported']],
  ['Dry','12/31/26, 6:20 AM',true,['publisher-marked-stale']],
  ['Dry','12/31/26, 6:40 AM',false,['future-source-clock']],
  ['Dry','12/31/26, 5:40 AM',false,['expired-source-clock']]
 ];
 cases.forEach(([status,stamp,stale,reasons],i)=>{
  Object.assign(source[i],{primaryCondition:status,lastUpdated:stamp,stale});
  Object.assign(all[i].segments[0],{status,observedAt:nvClock(stamp),stale:reasons.some(r=>r!=='condition-unreported')});
  all[i].inventoryCoverage={listed:1,listedCurrent:reasons.length?0:1,retained:0,retainedReported:0};
 });
 let r=compareNevada(source,[row],app,now);
 assert.equal(r.status,'nevada-listing-agreement-verified');
 assert.equal(Object.values(r.groupCounts).reduce((n,g)=>n+g.current,0),1);
 assert.deepEqual(r.nonCurrentSegments.map(s=>s.gapReasons),cases.slice(1).map(c=>c[3]));
 assert.equal(r.nonCurrentSegments[0].route,'US-50');assert.equal(r.nonCurrentSegments[0].sourceAt,'2026-12-31T14:20:00.000Z');
 all[1].inventoryCoverage.listedCurrent=1;
 assert.equal(compareNevada(source,[row],app,now).inventoryCoverage['US-50'].matched,false);
 source[6].lastUpdated=null;all[6].segments[0].observedAt=null;
 r=compareNevada(source,[row],app,now);
 assert.equal(r.status,'nevada-listing-agreement-incomplete');
 assert.deepEqual(r.nonCurrentSegments.at(-1).gapReasons,['missing-or-ambiguous-source-clock']);
 assert.equal(compareNevada(null,[row],app,now).nonCurrentSegments,null);
});
test('latest segment matching rejects carried-forward identity and changed SR-88 endpoints under an old ID',()=>{
 const app=make();app.approach88.segments[0].missingFromLatest=true;
 assert.equal(compareNevada(segments,[row],app,now).segmentDiscrepancies[0].state,'missing-or-duplicate-app-row');
 const changed=structuredClone(segments);changed[6].description='From California border to unknown endpoint';
 const r=compareNevada(changed,[row],make(),now);
 assert.match(r.issues.join(' '),/unclassified official segment 79546/);
 assert.equal(r.status,'nevada-listing-agreement-incomplete');
});

test('refused independent inventory distinguishes seven unknown comparators from app arithmetic, including retained rows',async()=>{
 const app=make(),all=[...app.groups,app.approach88];for(const g of all)g.inventoryCoverage={listed:1,listedCurrent:0,retained:0,retainedReported:0};
 all[2].segments.push({...all[2].segments[0],id:'old',missingFromLatest:true});all[2].inventoryCoverage.retained=1;all[2].inventoryCoverage.retainedReported=1;
 const fetcher=async url=>new URL(url).hostname==='ridgepop.com'?{ok:true,json:async()=>app}:{ok:false,status:403};
 const unavailable=await checkLiveNevadaAgreement({fetcher,clock:()=>now});
 assert.equal(unavailable.status,'nevada-listing-agreement-incomplete');
 assert.equal(unavailable.segmentsTotal,null);assert.equal(unavailable.closuresTotal,null);
 for(const g of all){
  const i=unavailable.inventoryCoverage[g.route];
  assert.equal(i.listed,null);assert.equal(i.listedCurrent,null);assert.equal(i.matched,null);assert.equal(i.sourceState,'unavailable');
  assert.equal(i.appCounts.listed,1);assert.equal(i.appAccountingMatched,true);
 }
 assert.equal(unavailable.inventoryCoverage['SR-431'].retained,1);
 assert.ok(!unavailable.issues.some(i=>/inventory mismatch/.test(i)));
 assert.ok(unavailable.issues.includes('Independent latest inventory comparison unavailable'));
 all[2].inventoryCoverage.retained=0;
 const incorrect=await checkLiveNevadaAgreement({fetcher,clock:()=>now});
 assert.equal(incorrect.inventoryCoverage['SR-431'].appAccountingMatched,false);
 assert.equal(incorrect.inventoryCoverage['SR-431'].matched,null);
 assert.ok(incorrect.issues.includes('Latest listing/retained inventory mismatch SR-431'));
});

test('a segment with a future source clock even within HTTP clock tolerance is not current',()=>{
 const source=structuredClone(segments),app=make(),all=[...app.groups,app.approach88];
 source[0].lastUpdated='12/31/26, 6:25 AM';source[0].primaryCondition='Dry';
 Object.assign(all[0].segments[0],{status:'Dry',observedAt:nvClock(source[0].lastUpdated),stale:false});
 for(const g of all)g.inventoryCoverage={listed:1,listedCurrent:0,retained:0,retainedReported:0};
 const r=compareNevada(source,[row],app,now);
 assert.equal(r.status,'nevada-listing-agreement-verified');
 assert.equal(r.groupCounts['I-80'].current,0);
 assert.deepEqual(r.nonCurrentSegments.find(s=>s.route==='I-80').gapReasons,['future-source-clock']);
 assert.equal(r.inventoryCoverage['I-80'].appAccountingMatched,true);
 assert.equal(r.inventoryCoverage['I-80'].matched,true);
});

test('independent Nevada comparison cannot pass a partial traffic inventory even when all classified closures match',()=>{
 const app=make();
 app.groups[2].incidentInventoryRejected=1;
 const malformed={...row,id:'unidentified',locationDescription:''};
 const result=compareNevada(segments,[row,malformed],app,now);
 assert.equal(result.closuresMatched,1);
 assert.equal(result.status,'nevada-listing-agreement-incomplete');
 assert.ok(result.issues.some(i=>i.includes('app traffic inventory incomplete SR-431')));
 assert.ok(result.issues.some(i=>i.includes('unclassified official traffic row SR-431')));
});
