import test from 'node:test';
import assert from 'node:assert/strict';
import {CA_PAVEMENT_ROSTER,nvList,fetchNVEvidence,fetchRoadPavement,createPavementSourceCooldown,parseNVEvents,parseNVWeather,pavementEvidence} from '../worker/road-evidence.js';
import {roadSnapshot,missingRestrictions,coverageOnly} from '../worker/road-snapshot.js';
import {page} from './page-harness.mjs';
import {database} from './database.mjs';

const now=Date.parse('2026-12-29T02:05:00Z');
const pt='12/28/26, 5:49 PM';
// Dec 28 Nevada 511, I-580 northbound near S Virginia. Reduced public fixture.
const crash={DT_RowId:'346000',region:'Reno',state:'Nevada',roadwayName:'I-580',direction:'North',locationDescription:'S Virginia St',laneDescription:'2 Right Lanes Closed',description:'Crash blocking lanes on I-580 Northbound Near S Virginia St. 2 Right Lanes Closed.',eventSubType:'accidentBlockingLanes',layerName:'Incidents',isFullClosure:false,lastUpdated:pt,startDate:'12/28/26, 5:48 PM'};
const road={id:1,area:'Reno',roadway:'I-580',description:'From US-395 to Eastlake Blvd',lastUpdated:'12/22/26, 10:15 AM',primaryCondition:'No Report',stale:false};
const wx={DT_RowId:'182213',region:'Reno',state:'Nevada',source:'NV-ATMS-RWIS',name:'SR-431 Mt Rose Summit',lastUpdated:'12/28/26, 5:57 PM',status:'Ok',airTemperature:'24.8 °F',windGust:'12.8 mph'};
const mock=(RoadConditions=[road],traffic=[crash],WeatherStations=[wx])=>async url=>{
 const data=({RoadConditions,traffic,WeatherStations})[new URL(url).pathname.split('/').at(-1)];
 return {recordsFiltered:data.length,data};
};
test('NV pages include later stations and reject repeated or lost rows',async()=>{
 const pieces=[road,{...road,id:2}];
 const fetch=async url=>({recordsFiltered:2,data:[pieces[JSON.parse(new URL(url).searchParams.get('query')).start]]});
 assert.equal((await nvList(fetch,'RoadConditions')).length,2);
 await assert.rejects(nvList(async()=>({recordsFiltered:2,data:[road]}),'RoadConditions'));
 await assert.rejects(nvList(async()=>({data:[]}), 'traffic'));
});
test('the Reno–Carson crash and station remain separate when 511 reports no road conditions',async t=>{
 t.mock.method(Date,'now',()=>now);
 const nv=await fetchNVEvidence(mock(),null,now),g=nv.groups.find(g=>g.route==='I-580');
 assert.deepEqual(g.counts,{current:0,unreported:1,expired:0});
 assert.equal(nv.coverage.weather.current,1);assert.equal(nv.coverage.incidents.current,1);
 const summary=roadSnapshot([],{},{},nv).roads.find(r=>r.id==='nv:I-580');
 assert.equal(summary.status,'advisory');assert.ok(summary.evidence.incomplete);
 assert.match(summary.report,/North · S Virginia St · 2 Right Lanes Closed/);
 assert.match(summary.report,/Eastlake Blvd · Unknown/);
 const app=page({now:new Date(now).toISOString()});await app.settle();
 app.run('supplementalState.nevada={data:'+JSON.stringify(nv)+'};renderRoads()');
 assert.match(app.elements.get('nevadaRoads').innerHTML,/2 Right Lanes Closed/);
 assert.match(app.run("tripRoadMarkup('I-580')"),/Traffic incident · 1 unknown/);
 assert.match(app.elements.get('nevadaRoads').innerHTML,/24.8°F/);
});
test('incident scope, source dates and lane closure vs mainline closure survive parsing',()=>{
 const list=parseNVEvents([crash,{...crash,roadwayName:'I-80',locationDescription:'Wadsworth'},{...crash,startDate:'12/30/26, 9:00 PM'},
  {...crash,endDate:'12/28/26, 6:04 PM'},{...crash,lastUpdated:null},{...crash,isFullClosure:true,laneDescription:'All Ramps Closed'},{...crash,isFullClosure:true,laneDescription:'All Lanes Closed'}],now);
 assert.equal(list.length,4);assert.equal(list[1].stale,true);assert.ok(!list[2].fullClosure);assert.ok(list[3].fullClosure);
 assert.ok(parseNVEvents([crash],now+900000)[0].stale);
 assert.equal(parseNVWeather([wx,{...wx,name:'I-80 Lovelock'}],now).length,1);
 assert.ok(parseNVWeather([{...wx,status:'Not in Service'}],now)[0].stale);
});
test('NV prior observation is dated history only when a No Report replaces it',async()=>{
 const db=database();
 await fetchNVEvidence(mock([{...road,lastUpdated:pt,primaryCondition:'Chains required'}]),db,now);
 const nv=await fetchNVEvidence(mock(),db,now+60000),g=nv.groups.find(g=>g.route==='I-580');
 assert.equal(g.counts.current,0);assert.equal(g.previous[0].status,'Chains required');assert.equal(g.previous[0].observedAt,'2026-12-29T01:49:00.000Z');
});
const csv='index,recordDate,recordTime,locationName,longitude,latitude,route,inService,essSurfaceStatus.1,essPavementSensorError.1,essSurfaceTemperature.1,essAirTemperature.1\n'+
 '1,2026-12-28,18:03:01,"Hwy 80 at Blue Canyon",-120.70311,39.2834,I-80,true,3,4,0,3\n'+
 '2,2026-12-28,18:03:04,50EB at Riverton Barn,-120.47116,38.77388,US-50,true,4,2,16,47';
const fail=async()=>{throw Error('unavailable')};
test('Dec 28 failed sensors retain air observations only. Dated surface values cannot carry forward as current',async()=>{
 const db=database();
 const data=await fetchRoadPavement(fail,url=>url.includes('/d3/')?csv:fail(),db,now,[]);
 assert.deepEqual(data.coverage,{current:1,total:2,expired:0,failed:1,roadsideWeather:2});
 const [a,b]=data.points;
 assert.equal(a.airF,32.5);assert.deepEqual(a.surfaceF,[]);assert.equal(a.reason,'sensor error');assert.deepEqual(a.conditions,[]);
 assert.deepEqual(b.surfaceF,[34.9]);assert.deepEqual(b.conditions,['Trace moisture']);
 const lost=await fetchRoadPavement(fail,fail,db,now+300000,[]);
 assert.equal(lost.coverage.current,0);assert.equal(lost.points[0].unavailable,true);assert.deepEqual(lost.points[0].conditions,[]);
 assert.equal(lost.points.length,2);assert.equal(lost.points.find(p=>p.previous).previous.observedAt,'2026-12-29T02:03:04.000Z');
 assert.equal(lost.points.every(p=>p.unavailable&&p.observedAt===null),true);
 const old=await fetchRoadPavement(fail,url=>url.includes('/d3/')?csv:fail(),db,now+1800000,[]);
 assert.equal(old.coverage.expired,2);assert.equal(old.coverage.roadsideWeather,0);assert.equal(old.coverage.current,0);
});
test('XML can rescue an expired CSV independently of the observed source time',async()=>{
 const xml='<data><rwis><index>2</index><locationName>50EB at Riverton Barn</locationName><route>US-50</route><latitude>38.77388</latitude><longitude>-120.47116</longitude><inService>true</inService><recordDate>2026-12-28</recordDate><recordTime>18:04:04</recordTime><essPavementSensorEntry><essPavementSensorError>2</essPavementSensorError><essSurfaceStatus>4</essSurfaceStatus><essSurfaceTemperature>16</essSurfaceTemperature></essPavementSensorEntry></rwis></data>';
 const snapshot=await fetchRoadPavement(fail,url=>url.includes('/d10/')?fail():url.endsWith('.xml')?xml:csv.replaceAll('2026-12-28','2026-05-19'),null,now,[]);
 assert.equal(snapshot.coverage.current,1);assert.equal(snapshot.coverage.expired,1);
 const r=snapshot.points.find(p=>!p.stale);assert.match(r.source,/\.xml$/);assert.equal(r.observedAt,'2026-12-29T02:04:04.000Z');
});
test('the Applegate TS screening code remains truck-specific on a passenger route',t=>{
 t.mock.method(Date,'now',()=>now);
 const time=new Date(now).toISOString(),fields={retrievedAt:time,points:[{route:'I-80',id:1,direction:'East',name:'Applegate',status:'TS',recordTime:{recordDate:'2026-12-28',recordTime:'18:04:00'}}]};
 const report=roadSnapshot([{id:'80',fetchedAt:time,status:'clear',report:'No traffic restrictions are reported.'}],fields,{retrievedAt:time,incidents:[],coverage:[{center:'TKCC',status:'ok'},{center:'SACC',status:'ok'}]});
 assert.equal(report.roads[0].status,'advisory');assert.match(report.roads[0].report,/Truck restrictions.*\nTS · East · Applegate/);assert.ok(report.roads[0].evidence.pointsVerified);
});

test('Nevada retries a missing regional road list through route-specific official queries, preserving actual source time',async()=>{
 const row={id:3,area:'Reno',roadway:'SR-207',description:'From US-50 to Daggett Pass',lastUpdated:pt,primaryCondition:'Chains Required'};
 const nv=await fetchNVEvidence(async url=>{
  const u=new URL(url),query=JSON.parse(u.searchParams.get('query')||'{}');
  if(u.pathname.endsWith('/RoadConditions')&&query.search?.value==='Reno')throw Error('regional unavailable');
  const data=query.search?.value==='SR-207'?[row]:[];
  return {data,recordsFiltered:data.length};
 },null,now);
 const g=nv.groups.find(g=>g.route==='SR-207');
 assert.equal(g.retrievalMode,'route-specific list + route-specific 511 production mirror');
 assert.equal(g.segments[0].status,'Chains Required');
 assert.equal(g.segments[0].observedAt,'2026-12-29T01:49:00.000Z');
 assert.equal(nv.groups.find(g=>g.route==='I-80').unavailable,true);
});
test('retry the shorter archive and quarantine same-time source fault conflicts',async()=>{
 const header='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text';
 let attempts=0;
 const data=await fetchRoadPavement(fail,url=>{
  if(url.includes('mesonet')){if(!attempts++)throw Error('timeout');return header+'\nCD043,2026-12-29 02:03:04,40,40.1,Wet,,,,,,'}
  if(!url.includes('/d3/'))throw Error();
  if(url.endsWith('.csv'))return csv;
  return '<data><rwis><index>2</index><locationName>50EB at Riverton Barn</locationName><recordDate>2026-12-28</recordDate><recordTime>18:03:04</recordTime><longitude>-120.47116</longitude><latitude>38.77388</latitude><route>US-50</route><inService>true</inService><essPavementSensorEntry><essPavementSensorError>4</essPavementSensorError><essSurfaceStatus>4</essSurfaceStatus><essSurfaceTemperature>16</essSurfaceTemperature></essPavementSensorEntry></rwis></data>';
 },null,now,[]);
 assert.equal(attempts,2);assert.equal(data.points[1].reason,'source disagreement');
 assert.equal(data.coverage.current,0);assert.equal(data.backup.rows[0].reason,'Caltrans fault');
});
test('direct station fallback reuses the fault filters and keeps verified coverage unchanged',async()=>{
 const {readFileSync}=await import('node:fs');
 const code=readFileSync('worker/road-evidence.js','utf8');
 assert.ok(readFileSync('app.html','utf8').includes(code.slice(code.indexOf('const caStationNames='),code.indexOf('const warningSource=')).replaceAll('export function','function')));
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const csv='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text\nCD043,2026-12-29 02:03:04,40,40.1,Wet,,,,,,';
 p.run("window.sample={points:[{name:'Riverton Barn',reason:'sensor error'}],coverage:{current:0},backup:{unavailable:true,source:'https://invalid.example'}}");
 await p.run("recoverStationArchive(window.sample,async(url,opts)=>{window.called=[url,opts.credentials];return new Response("+JSON.stringify(csv)+")})");
 assert.match(p.run('window.called[0]'),/^https:\/\/mesonet\.agron\.iastate\.edu\/cgi-bin\/request\/rwis\.py\?/);
 assert.equal(p.run('window.called[1]'),'omit');
 assert.equal(p.run('window.sample.backup.rows[0].reason'),'Caltrans fault');assert.equal(p.run('window.sample.coverage.current'),0);
 p.run('window.tahoePublicCopy=true;window.called=null;window.sample.backup=null');
 await p.run("recoverStationArchive(window.sample,()=>{window.called=true})");
 assert.equal(p.run('window.called'),null);
 assert.match(p.run('pavementArchive(window.sample)'),/Download Sierra station CSV/);
});

test('known pavement station inventory survives total outage and a valid empty archive retries',async()=>{
 const header='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text';
 let attempts=0;const data=await fetchRoadPavement(fail,async url=>{
  if(url.includes('mesonet')){attempts++;return header;}
  throw Error('outage');
 },null,now);
 assert.equal(attempts,2);assert.equal(data.coverage.total,12);assert.equal(data.coverage.current,0);
 assert.ok(data.points.every(r=>r.observedAt===null&&r.unavailable&&!r.conditions.length));
 assert.equal(data.backup.unavailable,false);
 assert.equal(data.points.find(r=>r.stationId==='CD027').reason,'direct source unavailable');
});
test('Caltrans FF-delimited text recovers a timestamped station while the other encodings omit it',async()=>{
 const txt=csv.replaceAll('"','').replaceAll(',','\uFFFD');
 const d=await fetchRoadPavement(fail,async url=>{if(url.includes('/d3/')&&url.endsWith('.txt'))return txt;throw Error('outage')},null,now);
 assert.equal(d.coverage.total,12);assert.equal(d.coverage.current,1);
 const r=d.points.find(p=>p.stationId==='CD043');
 assert.equal(r.observedAt,'2026-12-29T02:03:04.000Z');assert.deepEqual(r.surfaceF,[34.9]);assert.match(r.source,/\.txt$/);
});
test('developer API is optional, requires documented fields and detects same-time disagreement without exposing key',async()=>{
 const publicRow={...road,lastUpdated:pt,primaryCondition:'Chains required'};
 const official={'Id':1,'AreaName':'Reno','RoadwayName':'I-580','LocationDescription':road.description,'Overall Status':'Dry','Secondary Conditions':[],LastUpdated:Date.parse('2026-12-29T01:49:00Z')/1000};
 const read=async url=>url.includes('/api/v3/')?[official]:mock([publicRow])(url);
 const d=await fetchNVEvidence(read,database(),now,'TEST-SECRET');
 const g=d.groups.find(g=>g.route==='I-580');
 assert.equal(d.developerApi,'available');assert.equal(g.counts.current,0);assert.equal(g.segments[0].status,'Unknown');
 assert.deepEqual(g.segments[0].sourceConflict,['Chains required','Dry']);assert.doesNotMatch(JSON.stringify(d),/TEST-SECRET/);
 const newer=await fetchNVEvidence(async url=>url.includes('/api/v3/')?[{...official,'Overall Status':'Chains required',LastUpdated:official.LastUpdated+60}]:mock([publicRow])(url),database(),now,'TEST-SECRET');
 assert.equal(newer.groups.find(g=>g.route==='I-580').counts.current,1);
 const failed=await fetchNVEvidence(mock([publicRow]),database(),now,'TEST-SECRET');
 assert.equal(failed.developerApi,'unavailable');assert.equal(failed.groups.find(g=>g.route==='I-580').counts.current,1);
});
test('missing Nevada listing keeps the previous inventory as explicitly unverified, including the source timestamp',async()=>{
 const db=database();await fetchNVEvidence(mock([{...road,lastUpdated:pt,primaryCondition:'Chains required'}]),db,now);
 const d=await fetchNVEvidence(mock([]),db,now+60000);
 const g=d.groups.find(g=>g.route==='I-580');
 assert.equal(g.unavailable,true);assert.equal(g.counts.current,0);assert.equal(g.counts.expired,1);
 assert.equal(g.segments[0].missingFromLatest,true);assert.equal(g.segments[0].observedAt,'2026-12-29T01:49:00.000Z');
});

const madisHeader='STAID,OBDATE,OBTIME,PVDR,SUBPVDR,LAT,D,LON,D,RDT1,D,RDT2,D,RDT3,D,RDT4,D,';
const madisRow=(id='CD043',date='12/29/2026',time='02:01',provider='CADOT',lat='38.7738',lon='-120.4710',kelvin='276.85',qc='V')=>[id,date,time,provider,'',lat,'Z',lon,'Z',kelvin,qc,'-99999','Z','-99999','Z','-99999','Z',''].join(',');
const madisHTML=(...rows)=>'<html><body><PRE>'+[madisHeader,...rows].join('\n')+'</PRE></body></html>';
test('NOAA alternate pavement temperatures require exact provider, station, time, and V quality flag',async()=>{
 const {parseMadisPavement,madisPavementURL}=await import('../worker/road-evidence.js');
 const url=new URL(madisPavementURL());
 assert.deepEqual(url.searchParams.getAll('nvars'),['LAT','LON','RDT1','RDT2','RDT3','RDT4']);
 assert.equal(url.searchParams.get('qctype'),'1');
 const rows=parseMadisPavement(madisHTML(madisRow(),madisRow('CD041','12/29/2026','02:00','CADOT','39.1936','-120.1039','273.149994','Q'),madisRow('CD025','12/29/2026','02:00','OTHER','39.2834','-120.7031'),madisRow('CD027','12/29/2026','02:06','CADOT','39.3391','-120.3478'),madisRow('CD029','12/29/2026','02:00','CADOT','39.3391','-120.3478')),[],now);
 assert.equal(rows.length,2);
 assert.equal(rows[0].reason,'no quality-passing temperature');
 assert.deepEqual(rows[1].probes,[{sensor:1,surfaceF:38.7}]);
 assert.equal(rows[1].observedAt,'2026-12-29T02:01:00.000Z');
 assert.equal(parseMadisPavement(madisHTML(madisRow()),[{key:'rwis:CD043',reason:'sensor error'}],now)[0].probes.length,0);
 assert.equal(parseMadisPavement(madisHTML(madisRow()),[{key:'rwis:CD043',reason:'expired',hardwareFault:true,observedAt:'2026-12-29T01:25:00Z'}],now)[0].probes.length,0);
 assert.equal(parseMadisPavement(madisHTML(madisRow(),madisRow('CD043','12/29/2026','02:01','CADOT','38.7738','-120.4710','275.00')),[],now)[0].reason,'conflicting NOAA rows');
 assert.equal(parseMadisPavement(madisHTML(madisRow('CD043','12/29/2026','01:25')),[],now)[0].reason,'older than 30 minutes');
 assert.throws(()=>parseMadisPavement('<PRE>no observations</PRE>',[],now));
});
test('NOAA temperatures stay outside primary pavement coverage, with explicit UI and failure states',async()=>{
 const data=await fetchRoadPavement(fail,async url=>{if(url.includes('madis-data'))return madisHTML(madisRow());throw Error('outage')},database(),now);
 assert.equal(data.coverage.current,0);
 assert.equal(data.coverage.total,12);
 assert.equal(data.madis.currentTemperatureCount,1);
 assert.ok(data.points.every(p=>p.unavailable&&!p.conditions.length));
 const p=page();p.run('Date.now=()=>'+now+'; window.sample='+JSON.stringify(data));
 const markup=p.run('madisPavementMarkup(window.sample)');
 assert.match(markup,/1 quality-checked, 1 stations returned/);
 assert.match(markup,/38\.7°F/);
 assert.match(markup,/Hardware status unconfirmed/);
 assert.match(markup,/does not confirm ice or traction/);
 p.run('Date.now=()=>'+(now+1800001));
 assert.doesNotMatch(p.run('madisPavementMarkup(window.sample)'),/38\.7°F/);
 const lost=await fetchRoadPavement(fail,fail,null,now);
 assert.equal(lost.madis.unavailable,true);
 assert.equal(lost.madis.currentTemperatureCount,0);
});

const riverton=(time='18:03:04',error='4',date='2026-12-28')=>csv.split('\n')[0]+'\n'+['2',date,time,'50EB at Riverton Barn','-120.47116','38.77388','US-50','true','4',error,'16','47'].join(',');
const iem='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text\nCD043,2026-12-29 02:03:04,40,40.1,Wet,,,,,,';
const rwisRead=(direct,alternate=madisRow())=>async url=>{
 if(url.includes('madis-data'))return madisHTML(alternate);
 if(url.includes('mesonet'))return iem;
 if(url.includes('/d3/')&&url.endsWith('.csv')&&direct)return direct;
 throw Error('outage');
};
test('a known Caltrans fault persists through total outage, older healthy feeds, and same-time conflict until a newer valid reading',async()=>{
 const db=database(),station=d=>d.points.find(r=>r.stationId==='CD043');
 const fault=await fetchRoadPavement(fail,rwisRead(riverton()),db,now);
 assert.equal(station(fault).hardwareState.status,'fault');
 assert.equal(fault.hardwareHistoryAvailable,true);
 assert.equal(fault.madis.currentTemperatureCount,0);
 const lost=await fetchRoadPavement(fail,rwisRead(null),db,now+60000);
 assert.equal(station(lost).observedAt,null);
 assert.equal(station(lost).hardwareState.observedAt,'2026-12-29T02:03:04.000Z');
 assert.equal(lost.coverage.current,0);assert.equal(lost.madis.currentTemperatureCount,0);
 assert.equal(lost.madis.rows[0].hardwareFaultAt,station(lost).hardwareState.observedAt);
 assert.equal(lost.backup.rows[0].samples.length,0);
 for(const t of ['18:02:00','18:03:04']){
  const stale=await fetchRoadPavement(fail,rwisRead(riverton(t,'2')),db,now+120000);
  assert.equal(stale.coverage.current,0);assert.equal(station(stale).hardwareState.status,'fault');
  assert.equal(stale.madis.currentTemperatureCount,0);
 }
 const later=await fetchRoadPavement(fail,rwisRead(riverton('18:06:00','2')),db,now+180000);
 assert.equal(later.coverage.current,1);assert.equal(station(later).hardwareState.status,'healthy');
 assert.equal(later.madis.currentTemperatureCount,1);
 const oldFault=await fetchRoadPavement(fail,rwisRead(riverton('18:03:04','4')),db,now+240000);
 assert.equal(oldFault.coverage.current,0);assert.equal(station(oldFault).hardwareState.status,'healthy');
 assert.equal(oldFault.madis.currentTemperatureCount,0); // never let a direct fault be overridden by NOAA
 const noHistory=await fetchRoadPavement(fail,rwisRead(null),null,now);
 assert.equal(noHistory.hardwareHistoryAvailable,false);
 assert.equal(noHistory.madis.currentTemperatureCount,0);
 assert.equal(noHistory.madis.rows[0].reason,'Caltrans hardware history unavailable');
 assert.equal(noHistory.backup.rows[0].samples.length,0);
});
test('same-clock healthy Caltrans surface contradictions remain disputed across polls, outages, alternate distributors and legacy archives',async()=>{
 // Two valid-format receipts from the same named station and exact issue.
 const first=riverton('18:03:04','2'),second=first.replace(/,16,47$/,',40,47');
 assert.notEqual(first,second);
 for(const legacy of [false,true]){
  const db=database(),read=(input,min)=>fetchRoadPavement(fail,rwisRead(input),db,now+min*60000);
  const station=d=>d.points.find(p=>p.stationId==='CD043');
  const original=await read(first,0);
  assert.equal(original.coverage.current,1);
  assert.deepEqual(station(original).surfaceF,[34.9]);
  if(legacy)await db.prepare("UPDATE evidence_cache SET payload=json_remove(payload,'$.surface') WHERE cache_key=?").bind('pavement:health:rwis:CD043').run();
  const disputed=await read(second,1),p=station(disputed);
  assert.equal(disputed.coverage.current,0);assert.equal(p.reason,'source disagreement');assert.deepEqual(p.conditions,[]);
  assert.equal(p.hardwareState.status,'fault');assert.equal(p.hardwareState.reason,'source disagreement');
  assert.deepEqual(p.hardwareState.priorSurface.surfaceF,[34.9]);
  assert.deepEqual(p.hardwareState.conflictingSurface.surfaceF,[39.2]);
  assert.equal(p.previous,undefined);assert.equal(disputed.madis.currentTemperatureCount,0);
  assert.equal(disputed.backup.rows[0].samples.length,0);
  const persisted=await db.prepare("SELECT payload FROM evidence_cache WHERE cache_key=?").bind('pavement:health:rwis:CD043').first();
  assert.equal(JSON.parse(persisted.payload).reason,'source disagreement');
  for(const [input,m] of [[null,2],[first,3],[second,4]]){
   const again=await read(input,m),row=station(again);
   assert.equal(again.coverage.current,0);assert.equal(again.madis.currentTemperatureCount,0);
   assert.deepEqual(row.hardwareState,p.hardwareState);assert.equal(row.previous,undefined);
  }
  const app=page({now:new Date(now+60000).toISOString()});await app.settle();
  app.run('window.tahoePublicCopy=true;window.sample='+JSON.stringify(disputed));
  await app.run("refreshPavement(async()=>Response.json(window.sample))");
  const markup=app.elements.get('pavementEvidence').innerHTML;
  assert.match(markup,/Surface unknown · source disagreement/);
  assert.match(markup,/Conflicting reports at the same observation time/);
  assert.match(markup,/34\.9°F surface/);assert.match(markup,/39\.2°F surface/);
  assert.doesNotMatch(markup,/Last saved surface reading · historical only/);
  const next=await read(riverton('18:10:00','2'),5);
  assert.equal(next.coverage.current,1);assert.equal(station(next).hardwareState.status,'healthy');
 }
});
test('concurrent different healthy receipts at the same Caltrans timestamp cannot erase the disputed issue',async()=>{
 const db=database(),a=riverton('18:03:04','2'),b=a.replace(/,16,47$/,',40,47');
 await Promise.all([fetchRoadPavement(fail,rwisRead(a),db,now),fetchRoadPavement(fail,rwisRead(b),db,now)]);
 const after=await fetchRoadPavement(fail,rwisRead(a),db,now+60000);
 assert.equal(after.coverage.current,0);
 const h=after.points.find(p=>p.stationId==='CD043').hardwareState;
 assert.equal(h.reason,'source disagreement');
 assert.deepEqual([h.priorSurface.surfaceF[0],h.conflictingSurface.surfaceF[0]].sort((a,b)=>a-b),[34.9,39.2]);
});
test('a fault is retained even beyond observation expiry until a newer direct healthy report, without promoting old conditions',async()=>{
 const db=database();await fetchRoadPavement(fail,rwisRead(riverton()),db,now);
 const late=now+86400000;
 const data=await fetchRoadPavement(fail,rwisRead(null,madisRow('CD043','12/30/2026','02:01')),db,late);
 assert.equal(data.coverage.current,0);assert.equal(data.madis.currentTemperatureCount,0);
 assert.equal(data.points.find(p=>p.stationId==='CD043').hardwareState.status,'fault');
 assert.equal(data.madis.rows[0].hardwareFaultAt,'2026-12-29T02:03:04.000Z');
});
test('pavement refresh failure preserves dated observations but downgrades all current UI condition claims',async()=>{
 const data=await fetchRoadPavement(fail,rwisRead(riverton('18:03:04','2')),database(),now);
 const p=page({now:new Date(now).toISOString()});await p.settle();
 p.run('window.tahoePublicCopy=true;window.sample='+JSON.stringify(data));
 await p.run("refreshPavement(async()=>Response.json(window.sample))");
 assert.match(p.elements.get('pavementEvidence').innerHTML,/1 of 12 known or listed/);
 assert.match(p.elements.get('pavementEvidence').innerHTML,/38\.7°F/);
 await p.run("refreshPavement(async()=>{throw Error('timeout')})");
 assert.equal(p.run('geoMap.pavement.points.length'),12);
 const markup=p.elements.get('pavementEvidence').innerHTML;
 assert.match(markup,/Latest pavement check failed/);assert.match(markup,/0 of 12 known or listed/);
 assert.match(markup,/NOAA pavement temperatures · refresh failed/);
 assert.doesNotMatch(markup,/38\.7°F/);
 assert.match(markup,/id="pavementSurfaceReadings"/);assert.match(markup,/id="pavementMadisReadings"/);
 p.run('renderSourceFreshness()');
 assert.match(p.elements.get('sourceFreshness').innerHTML,/0\/12 pavement stations current/);
});

test('Cabela Drive retains westbound lane scope across Nevada 511 revisions',()=>{
 const now=Date.parse('2026-12-31T05:19Z');
 const row={DT_RowId:'346931',region:'Reno',state:'Nevada',layerName:'Incidents',roadwayName:'I-80',locationDescription:'Cabela Dr',direction:'West',
  startDate:'12/30/26, 8:47 PM',lastUpdated:'12/30/26, 9:10 PM',description:'All lanes blocked',laneDescription:'1 Right lane blocked'};
 const parse=overrides=>parseNVEvents([{...row,...overrides}],now)[0];
 const event=parse({});
 assert.equal(event.direction,'West');assert.equal(event.route,'I-80');assert.equal(event.stale,false);
 assert.equal(event.fullClosure,false);
 assert.equal(parse({laneDescription:'All lanes blocked'}).fullClosure,true);
 assert.equal(parse({laneDescription:'All lanes blocked on ramp'}).fullClosure,false);
 assert.equal(parse({locationDescription:'Sparks'}),undefined);
 assert.equal(parse({endDate:'12/30/26, 9:15 PM'}),undefined);
 assert.equal(parseNVEvents([row],now+1800000)[0].stale,true);
});
test('partial SR-431 coverage still checks the route and reconciles replacement IDs by directed stretch',async()=>{
 const blank={...road,roadway:'SR-431',description:'From Timberline Dr to Thomas Creek Rd'};
 const active={...blank,id:79503,primaryCondition:'Chains Required',lastUpdated:pt};
 const other={...active,id:79502,description:'From Douglas Fir Dr to Timberline Dr'};
 const regional=[blank,other,{...blank,id:3,direction:'East'},{...blank,id:4,description:'From Thomas Creek Rd to Timberline Dr'},{...blank,id:5,secondaryConditions:['Closed']}];
 const read=url=>mock(new URL(url).searchParams.get('query')?.includes('SR-431')?[active]:regional)(url);
 const db=database();
 await fetchNVEvidence(mock([blank]),db,now);
 const data=await fetchNVEvidence(read,db,now);
 const g=data.groups.find(x=>x.route==='SR-431');
 assert.deepEqual(g.counts,{current:2,unreported:3,expired:0});
 assert.deepEqual(g.segments.map(s=>s.id).sort(),['3','4','5','79502','79503']);
 assert.equal(g.segments.find(s=>s.id==='79503').status,'Chains Required');
});
test('legacy SR-431 inventory does not resurrect superseded blank stretches on refresh',async()=>{
 const db=database(),segment='From Thomas Creek Road to S. Virginia St';
 const listed={segment,id:'79217',status:'No Report',observedAt:'2026-12-28T19:36:00Z',secondary:[]};
 const prior=[listed,{...listed,id:'79218',status:'Chains required'}].map(s=>({key:'SR-431:'+s.id,route:'SR-431',listed:s,observedAt:new Date(now-3600000).toISOString()}));
 await db.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES (?,?,?)').bind('nv:inventory',JSON.stringify(prior),prior[0].observedAt).run();
 const fresh={...road,id:79505,description:segment,roadway:'SR-431 (Mt. Rose Hwy)',primaryCondition:'Chains required',lastUpdated:pt};
 const g=(await fetchNVEvidence(mock([fresh]),db,now)).groups.find(g=>g.route==='SR-431');
 assert.deepEqual(g.counts,{current:1,expired:1,unreported:0});
 assert.deepEqual(g.segments.map(s=>s.id),['79505','79218']);
 const expired=(await fetchNVEvidence(mock([fresh]),db,now+3600000)).groups.find(g=>g.route==='SR-431');
 assert.deepEqual(expired.segments.map(s=>s.id),['79505','79218']);
 assert.deepEqual(expired.counts,{current:0,expired:2,unreported:0});
});
test('rapid pavement changes survive mirror rollback, sensor failure and outage without becoming current',async()=>{
 const db=database(),read=(input,min)=>fetchRoadPavement(fail,rwisRead(input),db,now+min*60000);
 const first=riverton('18:02:00','2'),latest=riverton('18:04:00','2');
 await read(first,0);await read(latest,1);
 for(const [input,min] of [[first,2],[riverton('18:06:00','4'),3],[null,4]]){
  const d=await read(input,min),p=d.points.find(r=>r.stationId==='CD043');
  assert.equal(d.coverage.current,0);assert.equal(p.unavailable,true);
  assert.equal(p.previous.observedAt,'2026-12-29T02:04:00.000Z');
  assert.deepEqual(p.previous.surfaceF,[34.9]);
  if(min===2){assert.equal(p.reason,'superseded observation');assert.deepEqual(p.conditions,[])}
 }
 assert.equal((await read(riverton('18:09:00','2'),5)).coverage.current,1);
});
test('a stale district gets one time-bucketed recheck without refreshing observation times or clearing faults',async()=>{
 const sample=(date,error)=>({data:[{rwis:{index:'2',inService:'true',recordTimestamp:{recordDate:date,recordTime:'18:03:04'},location:{locationName:'50EB at Riverton Barn',longitude:'-120.47116',latitude:'38.77388',route:'US-50'},rwisData:{pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essSurfaceStatus:'4',essPavementSensorError:error,essSurfaceTemperature:'16'}}]}}}}]});
 for(const [initial,next,error,expected] of [['2026-05-19','2026-12-28','2',1],['2026-05-19','2026-05-19','2',0],['2026-05-19','2026-12-28','4',0],['2026-12-28','2026-12-28','4',1]]){
  let retries=0;
  const d=await fetchRoadPavement(async url=>{
   if(!url.includes('/d3/'))throw Error();
   if(url.endsWith('?t=202612290205')){retries++;return sample(next,error)}
   return sample(initial,'2');
  },fail,null,now,[]);
  assert.equal(retries,initial==='2026-05-19'?1:0);
  assert.equal(d.coverage.current,expected);
  if(expected)assert.equal(d.points[0].observedAt,'2026-12-29T02:03:04.000Z');
 }
});
test('Nevada lane conflict cannot promote a ramp or one-lane incident to a mainline closure in map or alerts',async t=>{
 t.mock.method(Date,'now',()=>now);
 const row={...crash,description:'All lanes blocked',laneDescription:'1 Right lane blocked',isFullClosure:true};
 const nv=await fetchNVEvidence(mock([road],[row]),null,now);
 const event=nv.groups.find(g=>g.route==='I-580').incidents[0];
 assert.equal(event.sourceDescription,row.description);
 const summary=roadSnapshot([],{},{},nv).roads.find(r=>r.id==='nv:I-580');
 assert.equal(summary.status,'advisory');
 assert.deepEqual(summary.evidence.possibleBlockageIds,[event.id]);assert.equal(event.passageUnverified,true);
 assert.match(summary.report,/Possible full blockage.*verify passage/i);
 const app=page({now:new Date(now).toISOString()});await app.settle();
 for(const text of [summary.report,app.run('nvEventText('+JSON.stringify(event)+')'),app.run('nvEventMarkup('+JSON.stringify(event)+')')]){
  assert.match(text,/1 Right lane blocked/);assert.match(text,/Conflicting lane reports/);assert.doesNotMatch(text,/All lanes blocked/);
 }
 const ramp=parseNVEvents([{...row,locationDescription:'S Virginia St off-ramp',laneDescription:'All lanes blocked'}],now)[0];
 assert.equal(ramp.ramp,true);assert.equal(ramp.fullClosure,false);assert.notEqual(ramp.passageUnverified,true);
 app.run('supplementalState.nevada={data:'+JSON.stringify(nv)+'}');
 const gate=app.run("tripRoadGate(['I-580'],'rose')");
 assert.match(gate,/Passage unverified on I-580 NV.*Possible full blockage.*North.*S Virginia St/);
 assert.equal(app.run("tripPassageBlocked(tripRoadGate(['I-580'],'rose'))"),true);
 assert.match(app.run("tripRoadMarkup('I-580')"),/Possible full blockage.*1 Right lane blocked/s);
 app.run('renderTodayRoads(state.roads.map(roadDisplay))');
 assert.match(app.elements.get('statusBanner').innerHTML,/Possible full blockage/);
 // A resolved or stale conflict never establishes a currently blocked route.
 for(const row of [{...crash,description:'1 Right lane blocked',laneDescription:'1 Right lane blocked'},{...crash,description:'All lanes blocked',laneDescription:'1 Right lane blocked',lastUpdated:'12/28/26, 4:05 PM'}]){
  const next=await fetchNVEvidence(mock([road],[row]),null,now);
  app.run('supplementalState.nevada={data:'+JSON.stringify(next)+'}');
  assert.equal(app.run("tripPassageBlocked(tripRoadGate(['I-580'],'rose'))"),false);
 }
});

test('rapid Nevada revisions survive a rollback, missing listing and conflicting reissue',async()=>{
 const db=database(),dry={...road,primaryCondition:'Dry',lastUpdated:pt},closed={...dry,primaryCondition:'Closed',secondaryConditions:['High winds'],lastUpdated:'12/28/26, 6:04 PM'};
 const get=async(rows,m)=>(await fetchNVEvidence(mock(rows,[]),db,now+m*60000)).groups.find(g=>g.route==='I-580');
 assert.equal((await get([dry],0)).counts.current,1);
 assert.equal((await get([closed],1)).counts.current,1);
 const rollback=await get([dry],2);
 assert.equal(rollback.segments[0].supersededBy,'2026-12-29T02:04:00.000Z');
 assert.equal(rollback.previous[0].status,'Closed');assert.deepEqual(rollback.previous[0].secondary,['High winds']);
 assert.equal(rollback.counts.current,0);
 const missing=await get([],3);
 assert.equal(missing.segments[0].status,'Closed');assert.equal(missing.segments[0].missingFromLatest,true);
 for(const [row,min] of [[{...closed,primaryCondition:'Dry',secondaryConditions:[]},4],[closed,5]]){
  const g=await get([row],min);
  assert.deepEqual(g.counts,{current:0,expired:0,unreported:1});
  assert.deepEqual(g.segments[0].sourceConflict,['Closed','High winds','Dry']);
 }
 const fresh=await get([{...dry,lastUpdated:'12/28/26, 6:10 PM'}],6);
 assert.equal(fresh.counts.current,1);assert.equal(fresh.segments[0].status,'Dry');
});
test('Nevada 511 same-issue incident closure contradictions survive successive polls and missing lists without a false reopening',async t=>{
 let clock=now;t.mock.method(Date,'now',()=>clock);
 const full={...crash,lastUpdated:'12/28/26, 6:02 PM',isFullClosure:true,laneDescription:'All lanes blocked',description:'Road closed. All lanes blocked.'};
 const reopened={...full,isFullClosure:false,laneDescription:'All lanes open',description:'Road reopened. All lanes open.'};
 const db=database(),read=async(rows,min)=>{clock=now+min*60000;return fetchNVEvidence(mock([road],rows),db,clock)};
 const group=d=>d.groups.find(g=>g.route==='I-580'),snapshot=d=>roadSnapshot([],{},{},d).roads.find(r=>r.id==='nv:I-580');
 const first=await read([full],0),prior=snapshot(first);
 assert.equal(prior.status,'closure');assert.equal(first.coverage.incidents.current,1);
 const disputed=await read([reopened],1),row=group(disputed).incidents[0];
 assert.equal(row.stale,true);assert.equal(disputed.coverage.incidents.current,0);
 assert.equal(row.issueConflict.observedAt,'2026-12-29T02:02:00.000Z');
 assert.equal(row.issueConflict.prior.fullClosure,true);assert.equal(row.issueConflict.conflicting.fullClosure,false);
 assert.equal(row.issueConflict.conflicting.description,reopened.description);
 const result=snapshot(disputed);
 assert.equal(result.status,'advisory');assert.equal(result.evidence.incidentCovered,false);
 assert.deepEqual(result.evidence.disputedIncidentIds,[row.id]);assert.deepEqual(result.evidence.incidentIds,[]);
 assert.match(result.report,/Possible full blockage · North · S Virginia St · 511 incident issue disputed or rolled back · verify passage/);
 assert.ok(missingRestrictions(prior,result).some(l=>l.startsWith('NV 511 #346000')));
 const app=page({now:new Date(clock).toISOString()});await app.settle();
 app.run('supplementalState.nevada={data:'+JSON.stringify(disputed)+'};renderRoads()');
 assert.match(app.run("tripRoadGate(['I-580'],'rose')"),/Passage unverified on I-580 NV.*Possible full blockage/);
 assert.equal(app.run("tripPassageBlocked(tripRoadGate(['I-580'],'rose'))"),true);
 const html=app.elements.get('nevadaRoads').innerHTML;
 assert.match(html,/Conflicting reports at the same publisher update/);
 assert.match(html,/Earlier report:.*All lanes blocked/);
 assert.match(html,/Contradictory report:.*All lanes open/);
 const absent=await read([],2),retained=group(absent).previousIncidents[0];
 assert.deepEqual(retained.issueConflict,row.issueConflict);
 assert.match(snapshot(absent).report,/Possible full blockage/);
 const repeat=await read([full],3);
 assert.deepEqual(group(repeat).incidents[0].issueConflict,row.issueConflict);
 assert.equal(repeat.coverage.incidents.current,0);
 const later=await read([{...reopened,lastUpdated:'12/28/26, 6:09 PM'}],4);
 assert.equal(later.coverage.incidents.current,1);assert.equal(snapshot(later).evidence.incidentCovered,true);
 assert.equal(group(later).incidents[0].issueConflict,undefined);
 assert.doesNotMatch(snapshot(later).report,/Possible full blockage/);
});
test('Nevada 511 incident clock rollback retains latest source facts without inventing a new active closure; browser fallback remembers conflicts',async t=>{
 let clock=now;t.mock.method(Date,'now',()=>clock);
 const full={...crash,lastUpdated:'12/28/26, 6:02 PM',isFullClosure:true,laneDescription:'All lanes blocked',description:'Road closed. All lanes blocked.'};
 const older={...full,lastUpdated:'12/28/26, 5:59 PM',isFullClosure:false,laneDescription:'All lanes open',description:'Road reopened. All lanes open.'};
 const db=database(),group=d=>d.groups.find(g=>g.route==='I-580');
 const first=await fetchNVEvidence(mock([road],[full]),db,clock);
 clock+=60000;
 const rolled=await fetchNVEvidence(mock([road],[older]),db,clock),row=group(rolled).incidents[0];
 assert.equal(row.stale,true);assert.equal(row.observedAt,'2026-12-29T02:02:00.000Z');assert.equal(row.issueRollback.returnedAt,'2026-12-29T01:59:00.000Z');
 assert.equal(rolled.coverage.incidents.current,0);
 assert.match(roadSnapshot([],{},{},rolled).roads.find(r=>r.id==='nv:I-580').report,/Possible full blockage/);
 clock+=60000;
 const recovered=await fetchNVEvidence(mock([road],[full]),db,clock);
 assert.equal(recovered.coverage.incidents.current,1);assert.equal(group(recovered).incidents[0].issueRollback,undefined);
 const same={...older,lastUpdated:full.lastUpdated};
 const noArchive=await fetchNVEvidence(mock([road],[same]),null,clock);
 assert.equal(group(noArchive).incidents[0].issueConflict,undefined);
 const app=page({now:new Date(clock).toISOString()});await app.settle();
 app.run('window.next='+JSON.stringify(noArchive)+';window.prior='+JSON.stringify(first)+';retainNvEventContext(window.next,window.prior);supplementalState.nevada={data:window.next}');
 assert.equal(app.run("window.next.groups.find(g=>g.route==='I-580').incidents[0].stale"),true);
 assert.match(app.run("tripRoadGate(['I-580'],'rose')"),/Passage unverified.*Possible full blockage/);
 // A future source publication is not a current incident, even if <=5m ahead.
 assert.equal(parseNVEvents([{...full,lastUpdated:'12/28/26, 6:08 PM'}],now)[0].stale,true);
});

test('a listed wind advisory cannot hide a separate historical chain restriction',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const g={segments:[{status:'High winds',sourceStale:false,stale:true,observedAt:new Date(now-3600000).toISOString()},{status:'Chains required',sourceStale:true,stale:true,observedAt:new Date(now-7200000).toISOString()}]};
 assert.match(p.run('nvCoverageText('+JSON.stringify(g)+',false)'),/1 listed by 511.*1 earlier chain/);
});
test('Roads shows the newer timestamp when a Nevada list regresses',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const html=p.run(`(()=>{const root={};renderNevadaGroups({retrievedAt:new Date().toISOString(),groups:[{route:'I-80',segments:[{segment:'Gold Ranch',status:'Unknown',stale:true,supersededBy:'2026-12-29T02:04:00Z',observedAt:'2026-12-29T01:49:00Z'}]}]},root);return root.innerHTML})()`);
 assert.match(html,/511 returned an older report.*Newer record from .*6:04 PM PT/);
 assert.doesNotMatch(html,/Not reported — current condition unknown/);
});

test('I-580 legacy blank from Mt. Rose to I-80 retires only for a newer matching stretch',async()=>{
 const db=database(),segment='From SR-431 (Mt. Rose Hwy) to I-80';
 const listed={segment,id:'79289',status:'No Report',observedAt:'2026-12-28T19:36:00Z',secondary:[]};
 const prior=[listed,{...listed,id:'2',direction:'South'},{...listed,id:'3',roadway:'US-395'},{...listed,id:'4',status:'Closed'}].map(s=>({key:'I-580:'+s.id,route:'I-580',listed:s,observedAt:new Date(now-3600000).toISOString()}));
 await db.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES (?,?,?)').bind('nv:inventory',JSON.stringify(prior),prior[0].observedAt).run();
 const newer={...road,id:79487,description:segment,primaryCondition:'Chains or Snow Tires Required',lastUpdated:pt};
 const g=(await fetchNVEvidence(mock([newer]),db,now+3600000)).groups.find(g=>g.route==='I-580');
 assert.deepEqual(g.segments.map(s=>s.id).sort(),['2','3','4','79487']);
 assert.deepEqual(g.counts,{current:0,expired:2,unreported:2});
});

test('Nevada map joins only unambiguous event points and expires traffic before road reports',async()=>{
 const listing={...crash,sourceId:'321',source:'ERS'};
 const point={ID:346000,SourceId:'321',Organization:'ERS',RoadwayName:'I-580',DirectionOfTravel:'Northbound',IsFullClosure:false,LastUpdated:Date.parse('2026-12-29T01:49:42Z')/1000,Latitude:39.4,Longitude:-119.76};
 const get=events=>fetchNVEvidence(async url=>{
  if(url.includes('/api/v2/get/event')){if(!events)throw Error('timeout');return events}
  return mock([road],[listing])(url);
 },database(),now,'FAKE-KEY');
 const data=await get([point]),event=data.groups.find(g=>g.route==='I-580').incidents[0];
 assert.equal(event.lat,39.4);assert.equal(event.lon,-119.76);assert.equal(event.fullClosure,false);
 assert.doesNotMatch(JSON.stringify(data),/FAKE-KEY/);
 const app=page({now:new Date(now).toISOString()});await app.settle();
 const summary=d=>app.run('nvTrafficMapSummary({data:'+JSON.stringify(d)+'})');
 assert.equal(summary(data),'1 recent · 1 mapped · 0 list only');
 assert.match(summary({...data,retrievedAt:new Date(now-16*60000).toISOString()}),/unavailable or stale/);
 for(const rows of [null,[point,point],...[{ID:999},{SourceId:'999'},{Organization:'Other'},{RoadwayName:'SR-28'},{DirectionOfTravel:'Southbound'},{IsFullClosure:true},{LastUpdated:point.LastUpdated-60},{Latitude:null},{Longitude:-115}].map(o=>[{...point,...o}])]){
  const d=await get(rows);
  assert.equal(summary(d),'1 recent · 0 mapped · 1 list only');
  assert.equal(d.coverage.incidents.current,1);
 }
});

test('Nevada traffic and RWIS independently recover after the initial parallel poll fails; confirmed empty lists do not retry',async()=>{
 const calls={traffic:0,WeatherStations:0};
 const feed=mock([road],[crash],[wx]);
 const data=await fetchNVEvidence(async url=>{
  const name=new URL(url).pathname.split('/').at(-1);
  if(Object.hasOwn(calls,name)&&++calls[name]===1)throw Error('temporary list outage');
  return feed(url);
 },null,now);
 assert.deepEqual(calls,{traffic:2,WeatherStations:2});
 assert.equal(data.coverage.incidents.recovered,true);
 assert.equal(data.coverage.weather.recovered,true);
 assert.equal(data.coverage.incidents.unavailable,false);
 assert.equal(data.coverage.weather.unavailable,false);
 assert.equal(data.groups.find(g=>g.route==='I-580').incidents.length,1);
 // Preserve the source date of the stale road report despite successful
 // traffic/weather recovery: the layers cannot certify chain restrictions.
 assert.equal(data.groups.find(g=>g.route==='I-580').counts.current,0);
 const emptyCalls={traffic:0,WeatherStations:0};
 const empty=await fetchNVEvidence(async url=>{
  const name=new URL(url).pathname.split('/').at(-1);
  if(Object.hasOwn(emptyCalls,name))emptyCalls[name]++;
  return mock([road],[],[])(url);
 },null,now);
 assert.deepEqual(emptyCalls,{traffic:1,WeatherStations:1});
 assert.equal(empty.coverage.incidents.unavailable,false);
 assert.equal(empty.coverage.incidents.current,0);
});

test('verified public production mirror may supply a newer official segment but cannot refresh an old timestamp',async()=>{
 const old={...road,primaryCondition:'Chains required',lastUpdated:'12/28/26, 2:00 PM'};
 const current={...old,lastUpdated:pt};
 const calls=[];
 const read=alternate=>async url=>{
  const u=new URL(url);calls.push(u.hostname);
  return mock([u.hostname==='prod-nv.ibi511.com'?alternate:old])(url);
 };
 const fresh=await fetchNVEvidence(read(current),null,now);
 const g=fresh.groups.find(r=>r.route==='I-580');
 assert.deepEqual(fresh.coverage.roadMirror,{attempted:true,available:true,sameProvider:true});
 assert.equal(g.counts.current,1);
 assert.equal(g.segments[0].observedAt,'2026-12-29T01:49:00.000Z');
 assert.match(g.retrievalMode,/production mirror/);
 const stale=await fetchNVEvidence(read(old),null,now);
 assert.equal(stale.groups.find(r=>r.route==='I-580').counts.current,0);
 assert.equal(stale.groups.find(r=>r.route==='I-580').counts.expired,1);
 assert.ok(calls.includes('prod-nv.ibi511.com'));
});

test('fresh matching Nevada conflicts keep the travel constraint while disputed counts stay unknown',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 for(const [condition,tone] of [['Chains required','chains'],['Closed','closure']]){
  const row={...road,direction:'South',lastUpdated:pt,primaryCondition:'Dry'};
  const read=async url=>mock([{...row,primaryCondition:new URL(url).hostname==='prod-nv.ibi511.com'?condition:'Dry'}],[],[])(url);
  const nv=await fetchNVEvidence(read,null,now),g=nv.groups.find(g=>g.route==='I-580');
  assert.equal(g.counts.current,0);assert.equal(g.counts.unreported,1);
  const headline=(g,failed=false)=>p.run('nvHeadline('+JSON.stringify(g)+','+failed+')');
  assert.equal(headline(g).tone,tone);
  assert.match(headline(g).label,/511 reports differ.*South · From US-395/);
  assert.doesNotMatch(p.run('nvCurrentLabel('+JSON.stringify(g)+',false)'),/says “No Report”/);
  assert.equal(headline(g,true).tone,'unavailable');
  for(const change of [{missingFromLatest:true},{observedAt:new Date(now-31*60000).toISOString()},{supersededBy:pt}]){
   assert.equal(headline({...g,segments:[{...g.segments[0],...change}]}).tone,'unavailable');
  }
 }
});
test('same named Nevada segments in opposite directions retain independent device change histories',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const sample=(age,west,east)=>{
  const retrievedAt=new Date(now-age*60000).toISOString();
  const segments=['West','East'].map((direction,i)=>({id:'80-'+direction,direction,segment:'From A to B',status:i?east:west,observedAt:retrievedAt}));
  p.run('sampleNevada('+JSON.stringify({retrievedAt,groups:[{route:'I-80',segments}]})+')');
 };
 sample(2,'Dry','Closed');sample(1,'Chains required','Closed');
 assert.match(p.run('JSON.stringify(coverageChanges)'),/West · From A to B: Dry → Chains required/);
 assert.doesNotMatch(p.run('JSON.stringify(coverageChanges)'),/East · From A to B:/);
});
test('a fresh Nevada incident does not complete missing road coverage',()=>{
 const t=new Date().toISOString();
 const group={route:'I-80',segments:[],incidentsAt:t,incidents:[{id:'test',observedAt:t,location:'Reno',direction:'West',lanes:'One lane'}]};
 const snapshot=roadSnapshot([],{points:[]},{incidents:[],coverage:[]},{groups:[group],retrievedAt:t});
 const road=snapshot.roads.find(r=>r.id==='nv:I-80');
 assert.equal(road.status,'advisory');
 assert.equal(road.evidence.restrictionsIncomplete,true);
 assert.equal(road.evidence.incidentCovered,true);
 assert.ok(snapshot.incomplete.includes(road.id));
});
test('an update in the same direction on another Nevada stretch cannot resolve a prior closure',()=>{
 const prior='West · Mogul to Verdi · Road Closed';
 const old={report:'Closure notice\n'+prior};
 const next=report=>missingRestrictions(old,{id:'nv:I-80',report:'Read report\n'+report,evidence:{}});
 assert.deepEqual(next('West · Reno to Mogul · Dry\nEast · Mogul to Verdi · Dry\nWest · Mogul to Verdi · Unknown'),[prior]);
 assert.deepEqual(next('West · Mogul to Verdi · Dry'),[]);
});
test('blank surface reports cannot mask a fault in another format or release alternate temperatures',async()=>{
 for(const time of ['18:03:04','18:04:00']){
  const db=database();
  const blank={data:[{rwis:{index:'2',inService:'true',recordTimestamp:{recordDate:'2026-12-28',recordTime:time},location:{locationName:'50EB at Riverton Barn',longitude:'-120.47116',latitude:'38.77388',route:'US-50'},rwisData:{pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essSurfaceStatus:'',essPavementSensorError:'2'}}]}}}}]};
  const data=await fetchRoadPavement(url=>url.includes('/d3/')?blank:fail(),rwisRead(riverton()),db,now);
  const station=data.points.find(p=>p.stationId==='CD043');
  assert.equal(data.madis.currentTemperatureCount,0);
  assert.equal(station.hardwareState.status,'fault');
  assert.equal(station.hardwareState.observedAt,'2026-12-29T02:03:04.000Z');
  assert.equal(data.backup.rows[0].samples.length,0);
  const recovered=await fetchRoadPavement(fail,rwisRead(riverton('18:05:00','2')),db,now+60000);
  assert.equal(recovered.coverage.current,1);
 }
});
test('conflicting surface measurements survive a later blank in either order and an outage',async()=>{
 for(const blankFirst of [true,false]){
  const db=database();
  const healthy=riverton('18:03:04','2');
  const blank=healthy.replace('18:03:04','18:04:00').replace(',true,4,',',true,,');
  const read=rwisRead(blankFirst?blank:healthy);
  const xml='<data><rwis><index>2</index><locationName>50EB at Riverton Barn</locationName><route>US-50</route><latitude>38.77388</latitude><longitude>-120.47116</longitude><inService>true</inService><recordDate>2026-12-28</recordDate><recordTime>18:03:04</recordTime><essPavementSensorEntry><essPavementSensorError>2</essPavementSensorError><essSurfaceStatus>5</essSurfaceStatus><essSurfaceTemperature>16</essSurfaceTemperature></essPavementSensorEntry></rwis></data>';
  const data=await fetchRoadPavement(fail,url=>{
   if(url.includes('/d3/')&&url.endsWith('.txt'))return (blankFirst?healthy:blank).replaceAll(',','\uFFFD');
   if(url.includes('/d3/')&&url.endsWith('.xml'))return xml;
   return read(url);
  },db,now);
  const station=data.points.find(p=>p.stationId==='CD043');
  assert.equal(station.observedAt,'2026-12-29T02:04:00.000Z');
  assert.equal(station.hardwareState.status,'fault');
  assert.equal(station.hardwareState.observedAt,'2026-12-29T02:03:04.000Z');
  assert.equal(data.madis.currentTemperatureCount,0);
  assert.equal((await fetchRoadPavement(fail,rwisRead(null),db,now+60000)).madis.currentTemperatureCount,0);
 }
});

test('fresh Nevada list retrieval cannot verify stale hazards, conflicting lanes or missing prior incidents',async t=>{
 t.mock.method(Date,'now',()=>now);
 const clear={...road,primaryCondition:'Dry',lastUpdated:pt};
 const stale={...crash,lastUpdated:'12/28/26, 4:49 PM'};
 const inventory=[clear,...['From Eastlake Blvd to US-395-ALT','From US-395-ALT to SR-431 (Mt. Rose Hwy)','From SR-431 (Mt. Rose Hwy) to I-80'].map((description,i)=>({...clear,id:i+2,description}))];
 const read=async rows=>fetchNVEvidence(mock(inventory,rows),null,now);
 const d=await read([stale]),g=d.groups.find(g=>g.route==='I-580');
 const snapshot=n=>roadSnapshot([],{points:[]},{incidents:[],coverage:[]},n);
 const r=snapshot(d).roads.find(r=>r.id==='nv:I-580');
 assert.equal(g.counts.current,4);
 assert.equal(r.evidence.restrictionsIncomplete,false);
 assert.equal(r.evidence.incidentListingChecked,true);
 assert.equal(r.evidence.incidentCovered,false);
 assert.equal(r.evidence.unverifiedIncidents,1);
 assert.ok(snapshot(d).incomplete.includes(r.id));
 assert.doesNotMatch(r.report,/NV 511 #346000/); // stale hazard is not an active incident
 const fresh=await read([crash]),prior=snapshot(fresh).roads.find(r=>r.id==='nv:I-580');
 assert.equal(prior.evidence.incidentCovered,true);
 assert.match(prior.report,/NV 511 #346000/);
 assert.ok(missingRestrictions(prior,r).some(l=>l.startsWith('NV 511 #346000')));
 const conflict=await read([{...crash,description:'All lanes blocked',laneDescription:'1 Right lane blocked'}]);
 assert.equal(snapshot(conflict).roads.find(r=>r.id==='nv:I-580').evidence.incidentCovered,false);
 const app=page({now:new Date(now).toISOString()});await app.settle();
 app.run('supplementalState.nevada={data:'+JSON.stringify(d)+'}');
 assert.match(app.run("tripRoadGate(['I-580'],'rose')"),/Unverified coverage: I-580 NV \(1 traffic listing unverified\)/);
 assert.match(app.run("tripRoadMarkup('I-580')"),/Dry.*1 traffic listing unverified/);
 assert.match(app.run("nvTrafficMapSummary(supplementalState.nevada)"),/No recent updates · 1 unverified listing\b/);
 assert.match(app.run('nvDisplayLabel('+JSON.stringify(g)+',false)'),/1 traffic listing unverified/);
 const empty=await read([]);assert.equal(snapshot(empty).roads.find(r=>r.id==='nv:I-580').evidence.incidentCovered,true);
 const db=database();await fetchNVEvidence(mock([clear],[crash]),db,now);
 const missing=await fetchNVEvidence(mock([clear],[]),db,now+60000);
 const missingRoad=snapshot(missing).roads.find(r=>r.id==='nv:I-580');
 assert.equal(missingRoad.evidence.incidentCovered,false);
 assert.equal(missingRoad.evidence.unverifiedIncidents,1);
 const returned=await fetchNVEvidence(mock([clear],[crash]),db,now+120000);
 assert.equal(snapshot(returned).roads.find(r=>r.id==='nv:I-580').evidence.incidentCovered,true);
});

test('Gold Ranch westbound all-lanes flag contradicting truck-only details stays a restrictive, unverified closure notice',async t=>{
 const time=Date.parse('2026-12-31T15:52Z');t.mock.method(Date,'now',()=>time);
 const row={DT_RowId:'346983',region:'Reno',state:'Nevada',layerName:'Closures',roadwayName:'I-80',direction:'West',locationDescription:'Gold Ranch Rd',eventSubType:'roadClosed',isFullClosure:true,
  laneDescription:'All lanes blocked - use other routes',startDate:'12/31/26, 7:40 AM',lastUpdated:'12/31/26, 7:41 AM',
  description:'Road closed on I-80 Westbound Near Gold Ranch Rd. All lanes blocked - use other routes. Start time: 12/31/2026 7:40 AM. Public Details: I-80 Westbound is closed to all trucks. .',comment:'I-80 Westbound is closed to all trucks.'};
 const event=parseNVEvents([row],time)[0];
 assert.equal(event.fullClosure,true,'retain the official structured constraint');
 assert.equal(event.vehicleOnly,false,'do not clear passenger traffic based on the accompanying comment');
 assert.equal(event.vehicleScopeConflict,true);assert.equal(event.laneConflict,true);assert.equal(event.passageUnverified,true);
 assert.equal(event.description,row.description);
 const data=await fetchNVEvidence(mock([road],[row]),null,time);
 const summary=roadSnapshot([],{},{},data).roads.find(r=>r.id==='nv:I-80');
 assert.equal(summary.status,'closure');
 assert.equal(summary.evidence.incidentCovered,false);
 assert.deepEqual(summary.evidence.possibleBlockageIds,['346983']);
 assert.match(summary.report,/Closure notice · West · Gold Ranch Rd · All lanes blocked.*Lane\/vehicle reports differ.*treat blockage as constraint/);
 assert.match(summary.report,/closed to all trucks/);
 const app=page({now:new Date(time).toISOString()});await app.settle();
 app.run('supplementalState.nevada={data:'+JSON.stringify(data)+'}');
 assert.match(app.run("tripRoadGate(['I-80'])"),/Closure or hold reported.*Lane\/vehicle reports differ/);
 assert.match(app.run('nvEventMarkup('+JSON.stringify(event)+')'),/Conflicting lane\/vehicle reports.*All lanes blocked.*closed to all trucks/s);
 const earlier={...summary,report:summary.report.replace(' · Lane/vehicle reports differ · treat blockage as constraint','')};
 assert.equal(coverageOnly(earlier,summary),true,'do not send a second alert for marking the already-present contradiction');
 assert.equal(app.run('coverageOnly('+JSON.stringify(earlier)+','+JSON.stringify(summary)+')'),true);
 assert.equal(coverageOnly({...earlier,report:earlier.report.replace('all trucks','commercial vehicles')},summary),false,'raw factual revisions are not formatting');
 const resolved=parseNVEvents([{...row,isFullClosure:false,laneDescription:'Closed to all trucks',description:'I-80 Westbound is closed to all trucks.'}],time)[0];
 assert.equal(resolved.fullClosure,false);assert.equal(resolved.vehicleOnly,true);assert.equal(resolved.vehicleScopeConflict,undefined);
 const stale=parseNVEvents([row],time+30*60000)[0];assert.equal(stale.stale,true);
});

test('authorized Nevada developer polls are shared across simultaneous requests and preserve original source/request clocks',async()=>{
 const DB=database();let n=0;
 const publicRow={...road,lastUpdated:pt,primaryCondition:'Chains required'};
 const official={Id:1,AreaName:'Reno',RoadwayName:'I-580',LocationDescription:road.description,'Overall Status':'Chains required','Secondary Conditions':[],LastUpdated:Date.parse('2026-12-29T01:50:00Z')/1000};
 let release;const gate=new Promise(r=>release=r);
 const seen=[];let began;const started=new Promise(r=>began=r);
 const get=async url=>{
  const p=new URL(url);
  if(p.pathname.startsWith('/api/')){
   n++;seen.push(p.pathname);began();await gate;
   return p.pathname.includes('/roadconditions')?[official,{...official,Id:2,RoadwayName:'US-50',LocationDescription:'Fallon to Sand Mountain'},{...official,Id:3,AreaName:'Las Vegas',LocationDescription:'UNSCOPED-ROAD'}]:[];
  }
  return mock([publicRow])(url);
 };
 const first=fetchNVEvidence(get,DB,now,'PRIVATE-KEY');
 await started;
 const simultaneous=await fetchNVEvidence(get,DB,now+1000,'PRIVATE-KEY');
 assert.equal(simultaneous.coverage.developer.state,'shared poll pending');
 assert.equal(simultaneous.developerApi,'unavailable');assert.equal(n,2);
 release();const result=await first;
 assert.deepEqual(seen.sort(),['/api/v2/get/event','/api/v3/get/roadconditions']);
 assert.equal(result.coverage.developer.cached,false);assert.equal(result.coverage.developer.roadRows,1);
 const shared=await fetchNVEvidence(get,DB,now+2000,'PRIVATE-KEY');
 assert.equal(n,2);assert.equal(shared.developerApi,'available');assert.equal(shared.coverage.developer.cached,true);
 assert.equal(shared.coverage.developer.requestedAt,new Date(now).toISOString());
 assert.equal(shared.groups.find(g=>g.route==='I-580').segments[0].observedAt,'2026-12-29T01:50:00.000Z');
 const guard=DB.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key='nv:developer-poll-v1'").get();
 assert.doesNotMatch(guard.payload,/PRIVATE-KEY|Sand Mountain|UNSCOPED-ROAD/);assert.doesNotMatch(JSON.stringify(shared),/PRIVATE-KEY/);
 await fetchNVEvidence(get,DB,now+64999,'PRIVATE-KEY');assert.equal(n,2);
 await fetchNVEvidence(get,DB,now+65000,'PRIVATE-KEY');assert.equal(n,4);
 const app=page({now:new Date(now+2000).toISOString()});await app.settle();
 assert.match(app.run('nvDeveloperSourceNote('+JSON.stringify(shared)+')'),/listing received.*requested.*shared response/);
 assert.match(app.run('nvDeveloperSourceNote({developerApi:"not configured"})'),/NDOT paused new developer key approvals/);
});
test('developer rate guard fails closed without storage and caches a 429/invalid payload without leaking the key',async()=>{
 const DB=database();let n=0;
 const get=async url=>{
  const p=new URL(url);
  if(p.pathname.startsWith('/api/')){
   n++;if(p.pathname.includes('/roadconditions'))throw Error('Source returned 429');
   return {invalid:true,secret:'FAKE-SECRET'};
  }
  return mock([road])(url);
 };
 const noDB=await fetchNVEvidence(get,null,now,'FAKE-SECRET');
 assert.equal(n,0);assert.equal(noDB.coverage.developer.state,'shared rate guard unavailable');
 const unavailableDB={prepare(){throw Error('database unreachable')}};
 const noLease=await fetchNVEvidence(get,unavailableDB,now,'FAKE-SECRET');
 assert.equal(n,0);assert.equal(noLease.coverage.developer.state,'shared rate guard unavailable');
 const first=await fetchNVEvidence(get,DB,now,'FAKE-SECRET');
 assert.equal(n,2);assert.equal(first.developerApi,'unavailable');
 assert.deepEqual(first.coverage.developer.roadFailure,{reason:'transport-failure',transportFailure:'http-status',httpStatus:429});
 assert.deepEqual(first.coverage.developer.eventFailure,{reason:'invalid-response'});
 const second=await fetchNVEvidence(get,DB,now+5000,'FAKE-SECRET');
 assert.equal(n,2);assert.equal(second.coverage.developer.cached,true);
 assert.doesNotMatch(JSON.stringify(second),/FAKE-SECRET/);
 assert.doesNotMatch(DB.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key='nv:developer-poll-v1'").get().payload,/FAKE-SECRET/);
});

test('a duplicate raw RWIS index cannot contaminate another record surface, air or direction',async()=>{
 const {pavementEvidence}=await import('../worker/road-evidence.js');
 const sample=(inService,name,lat,lon,route,dir,status,temp,air)=>({rwis:{
  index:'2',inService,recordTimestamp:{recordDate:'2026-12-28',recordTime:'18:03:04'},
  location:{locationName:name,latitude:lat,longitude:lon,route,direction:dir},
  rwisData:{pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essPavementSensorError:'2',essSurfaceStatus:status,essSurfaceTemperature:temp}}]},
  temperatureData:{essTemperatureSensorTable:[{essTemperatureSensorEntry:{essAirTemperature:air}}]}}}});
 const a=sample('true','50EB at Riverton Barn','38.77388','-120.47116','US-50','East','4','16','47');
 const b=sample('true','Hwy 80 at Blue Canyon','39.2834','-120.70311','I-80','West','3','110','120');
 const c=sample('false','Hwy 80 at Blue Canyon','39.2834','-120.70311','I-80','North','7','-100','-100');
 const values=pavementEvidence({data:[a,b,c]},3,'https://example.test/rwis.json',now);
 assert.equal(values.length,2);assert.deepEqual(values.map(v=>[v.direction,v.conditions,v.surfaceF,v.airF]),[
  ['East',['Trace moisture'],[34.9],40.5],['West',['Dry'],[51.8],53.6]]);
});

test('Nevada replacement IDs keep exact unchanged dated conditions in history rather than count a second physical stretch',async()=>{
 const db=database(),old={...road,id:111,primaryCondition:'Chains required',lastUpdated:pt};
 const fresh={...old,id:222,lastUpdated:'12/28/26, 6:04 PM'};
 await fetchNVEvidence(mock([old]),db,now);
 const g=(await fetchNVEvidence(mock([fresh]),db,now+60000)).groups.find(g=>g.route==='I-580');
 assert.deepEqual(g.counts,{current:1,unreported:0,expired:0});
 assert.deepEqual(g.segments.map(s=>s.id),['222']);
 assert.equal(g.replacedInventory[0].id,'111');
 assert.equal(g.replacedInventory[0].replacedById,'222');
 assert.equal(g.replacedInventory[0].observedAt,'2026-12-29T01:49:00.000Z');
 assert.ok(g.previous.some(x=>x.key==='I-580:111'));
 // A new clock cannot erase a different condition, opposing direction or
 // absent listing. In particular a No Report does not erase a closure.
 for(const changed of [{primaryCondition:'No Report'},{primaryCondition:'Dry'},{direction:'East'},{lastUpdated:pt}]){
  const other=database();await fetchNVEvidence(mock([old]),other,now);
  const result=(await fetchNVEvidence(mock([{...fresh,...changed}]),other,now+60000)).groups.find(g=>g.route==='I-580');
  assert.ok(result.segments.some(s=>s.id==='111'&&s.missingFromLatest),JSON.stringify(changed));
  assert.equal(result.replacedInventory.length,0);
 }
 const unavailable=(await fetchNVEvidence(mock([]),db,now+120000)).groups.find(g=>g.route==='I-580');
 assert.equal(unavailable.counts.current,0);
 assert.ok(unavailable.segments.some(s=>s.id==='222'&&s.missingFromLatest));
});
test('Caltrans pavement repeated Pacific wall hour requires an epoch matching that exact hour in every format',async()=>{
 const {pavementEvidence}=await import('../worker/road-evidence.js');
 const stamp='2026-11-01',time='01:30:00',first=Date.parse('2026-11-01T08:30:00Z'),second=Date.parse('2026-11-01T09:30:00Z'),at=second+60000;
 const record=epoch=>({data:[{rwis:{index:'2',inService:'true',recordTimestamp:{recordDate:stamp,recordTime:time,recordEpoch:epoch},location:{locationName:'50EB at Riverton Barn',route:'US-50',latitude:'38.773832',longitude:'-120.471056'},rwisData:{pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essSurfaceStatus:'4',essPavementSensorError:'2',essSurfaceTemperature:'16'}}]}}}}]});
 const get=(x,fmt='json')=>pavementEvidence(x,3,'https://cwwp2.dot.ca.gov/data/d3/rwis/rwisStatusD03.'+fmt,at)[0];
 assert.equal(get(record(undefined)).observedAt,null);assert.equal(get(record('1770000000')).unavailable,true);
 assert.equal(get(record(String(first/1000))).stale,true);
 assert.equal(get(record(String(second/1000))).observedAt,new Date(second).toISOString());
 assert.equal(get(record(String(second/1000))).unavailable,false);
 const h='index,recordDate,recordTime,recordEpoch,locationName,longitude,latitude,route,inService,essSurfaceStatus.1,essPavementSensorError.1,essSurfaceTemperature.1';
 const r=['2',stamp,time,String(second/1000),'50EB at Riverton Barn','-120.471056','38.773832','US-50','true','4','2','16'];
 for(const [fmt,delim] of [['csv',','],['txt','ÿ']])assert.equal(get(h.replaceAll(',',delim)+'\n'+r.join(delim),fmt).observedAt,new Date(second).toISOString());
 const xml='<data><rwis><index>2</index><recordDate>'+stamp+'</recordDate><recordTime>'+time+'</recordTime><recordEpoch>'+second/1000+'</recordEpoch><locationName>50EB at Riverton Barn</locationName><longitude>-120.471056</longitude><latitude>38.773832</latitude><route>US-50</route><inService>true</inService><essPavementSensorEntry><essSurfaceStatus>4</essSurfaceStatus><essPavementSensorError>2</essPavementSensorError><essSurfaceTemperature>16</essSurfaceTemperature></essPavementSensorEntry></rwis></data>';
 assert.equal(get(xml,'xml').observedAt,new Date(second).toISOString());
});
test('IEM current distributor retries one transient source error but does not retry a well-formed empty list',async()=>{
 for(const failOnce of [true,false]){
  let reads=0;
  const d=await fetchRoadPavement(async url=>{
   if(!url.includes('/api/1/currents.json'))throw Error('direct unavailable');
   reads++;if(failOnce&&reads===1)throw Error('temporary timeout');
   return {data:[]};
  },async()=>{throw Error('source unavailable')},null,now);
  assert.equal(reads,failOnce?2:1);
  assert.equal(d.currentMirror.unavailable,false);
  assert.equal(d.coverage.current,0);
 }
});
test('changed Nevada listing ID keeps unresolved old closure but reports the exact latest listing denominator',async()=>{
 const db=database(),closure={id:111,area:'Reno',roadway:'SR-431',description:'From Sunridge Dr to Douglas Fir Dr',lastUpdated:'12/28/26, 5:49 PM',primaryCondition:'Road Closed',stale:false};
 await fetchNVEvidence(mock([closure],[],[]),db,now);
 const later=now+60*60000,replacement={...closure,id:222,lastUpdated:'12/28/26, 6:10 PM',primaryCondition:'Chains Required',stale:false};
 const nv=await fetchNVEvidence(mock([replacement],[],[]),db,later),g=nv.groups.find(g=>g.route==='SR-431');
 assert.equal(g.segments.length,2);assert.equal(g.segments.find(s=>s.id==='111').missingFromLatest,true);
 assert.deepEqual(g.inventoryCoverage,{listed:1,listedCurrent:0,retained:1,retainedReported:1});
 assert.deepEqual(nv.coverage.roads['SR-431'].inventory,g.inventoryCoverage);
 const a=page({now:new Date(later).toISOString()});await a.settle();
 const listing=a.run('nvListingSummary('+JSON.stringify(g)+',false)'),coverage=a.run('nvCoverageText('+JSON.stringify(g)+',false)');
 assert.match(listing,/1 of 1 segments/);assert.doesNotMatch(listing,/1 of 2 segments/);
 assert.match(listing,/earlier reports no longer listed; current effect unknown/);
 assert.match(coverage,/1 of 1 segments.*1 earlier report\(s\) no longer listed.*chain\/closure.*current effect unknown/);
 assert.notEqual(roadSnapshot([],{},{},nv).roads.find(r=>r.id==='nv:SR-431').status,'clear');
});

test('Nevada route-only mirror recovers a lost corridor without promoting earlier restrictions',async()=>{
 const get=async url=>{
  const u=new URL(url);
  if(!u.pathname.endsWith('/RoadConditions'))return mock([])(url);
  const query=JSON.parse(u.searchParams.get('query'));
  if(query.search.value!=='I-580'||u.hostname!=='prod-nv.ibi511.com')throw Error('missing');
  return mock([{...road,lastUpdated:'12/28/26, 2:00 PM',primaryCondition:'Chains required'}])(url);
 };
 const g=(await fetchNVEvidence(get,null,now)).groups.find(g=>g.route==='I-580');
 assert.match(g.retrievalMode,/route-specific 511 production mirror/);
 assert.equal(g.counts.current,0);assert.equal(g.counts.expired,1);
});

test('a stale or incomplete regional inventory cannot stop a targeted 511 mirror recovery',async t=>{
 t.mock.method(Date,'now',()=>now);
 const spans=['From US-395 to Eastlake Blvd','From Eastlake Blvd to US-395-ALT','From US-395-ALT to SR-431 (Mt. Rose Hwy)','From SR-431 (Mt. Rose Hwy) to I-80'];
 const complete=spans.map((description,id)=>({...road,id,description,primaryCondition:'No restrictions',lastUpdated:pt,direction:'Both'}));
 const load=async (initial,other)=>fetchNVEvidence(async url=>{
  const u=new URL(url),q=JSON.parse(u.searchParams.get('query')||'{}');
  const target=u.hostname==='prod-nv.ibi511.com'&&q.search?.value==='I-580';
  return mock(target?other:initial,[],[])(url);
 },null,now);
 for(const seed of [[{...complete[0],lastUpdated:'12/28/26, 2:00 PM'}],complete.slice(0,3)]){
  const data=await load(seed,complete),g=data.groups.find(g=>g.route==='I-580');
  assert.deepEqual(g.missingStretches,[]);assert.equal(g.counts.current,4);assert.match(g.retrievalMode,/route-specific 511 production mirror/);
  assert.equal(g.segments[0].observedAt,'2026-12-29T01:49:00.000Z');
  const row=roadSnapshot([],{points:[]},{incidents:[]},data).roads.find(r=>r.id==='nv:I-580');
  assert.ok(row.evidence.nvTripCheck.directions.includes('south'));
 }
 const data=await load(complete.slice(0,3),[]),g=data.groups.find(g=>g.route==='I-580');
 assert.deepEqual(g.missingStretches,[spans[3]]);
 const row=roadSnapshot([],{points:[]},{incidents:[]},data).roads.find(r=>r.id==='nv:I-580');
 assert.equal(row.evidence.restrictionsIncomplete,true);assert.deepEqual(row.evidence.nvTripCheck.directions,[]);
 assert.match(page({now:new Date(now).toISOString()}).run('nvMissingStretchDetails('+JSON.stringify(g)+')'),/Mt. Rose Hwy.*I-80/);
});

// R10 controlled reconstruction using the current catalog, not recovered historical observations.
const r10Stretches={
 "I-80": [
  "From California border to Mile Marker WA-5 (Boomtown Casino)",
  "From Mile Marker WA-5 (Boomtown Casino) to Mogul, Nevada (Exit 7)",
  "From Mogul, Nevada (Exit 7) to Robb Dr (Exit 9)",
  "From Robb Dr (Exit 9) to Keystone Ave (Exit 12)",
  "From Keystone Ave (Exit 12) to McCarran Blvd East (Exit 19)"
 ],
 "US-50": [
  "From California border to Glenbrook, Nevada",
  "From Glenbrook, Nevada to SR-28",
  "From SR-28 to Carson City line",
  "From Carson City line to Mile Marker CC-1",
  "From Mile Marker CC-1 to Mile Marker CC-6",
  "From Mile Marker CC-6 to US-395"
 ],
 "SR-431": [
  "From Douglas Fir Dr to Timberline Dr",
  "From Sunridge Dr to Douglas Fir Dr",
  "From Old Mt. Rose Hwy to Sunridge Dr",
  "From Mt. Rose (Mile Marker 10) to Old Mt. Rose Hwy",
  "From Incline Lake Recreation Area to Mt. Rose (Mile Marker 10)",
  "From Wedge Pkwy to US-395-ALT",
  "From Thomas Creek Road to S. Virginia St",
  "From SR-28 to Fairview Blvd",
  "From Fairview Blvd to Diamond Peak",
  "From Diamond Peak to Incline Lake Recreation Area",
  "From Timberline Dr to Thomas Creek Rd"
 ],
 "SR-207": [
  "From US-50 to Dagget Pass Chain-Up Area",
  "From Dagget Pass Chain-Up Area to Mile Marker DO-7",
  "From Mile Marker DO-7 to SR-206"
 ],
 "SR-28": [
  "From US-50 to Secret Harbor Chain Up Area",
  "From Secret Harbor Chain Up Area to Memorial Point Scenic Overlook",
  "From Memorial Point Scenic Overlook to SR-431 (Mt. Rose Hwy)",
  "From SR-431 (Mt. Rose Hwy) to Crystal Bay, Nevada"
 ],
 "I-580": [
  "From Eastlake Blvd to US-395-ALT",
  "From US-395-ALT to SR-431 (Mt. Rose Hwy)",
  "From SR-431 (Mt. Rose Hwy) to I-80",
  "From US-395 to Eastlake Blvd"
 ]
};

test('R10 controlled replay distinguishes absent, expired and usable stations, direction, and Nevada listing versus evidence',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const db=database();
 const stationRows=(catalog,dated,healthy)=>catalog.map((r,i)=>({rwis:{index:String(i+1),inService:'true',recordTimestamp:{recordDate:dated,recordTime:'18:03:04'},location:{route:r.route,locationName:r.stationId==='CD043'?'50EB at Riverton Barn':r.name,direction:r.stationId==='CD043'?'Eastbound':null,latitude:String(r.lat),longitude:String(r.lon)},rwisData:{pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essSurfaceStatus:'4',essPavementSensorError:healthy&&r.stationId==='CD043'?'2':'4',essSurfaceTemperature:'16'}}]}}}}));
 const read=(catalog,date,healthy)=>url=>url.includes('/d3/')&&url.includes('.json')?Promise.resolve({data:stationRows(catalog,date,healthy)}):fail();
 const update=async(catalog,date,healthy)=>fetchRoadPavement(read(catalog,date,healthy),fail,db,now);
 const show=data=>{p.run('geoMap.pavement='+JSON.stringify(data)+';geoMap.pavementFailed=false;renderPavementEvidence()');return p.elements.get('pavementEvidence').innerHTML};
 const ten=await update(CA_PAVEMENT_ROSTER.slice(0,10),'2026-12-28',false);
 assert.deepEqual(ten.directInventory,{listed:10,expected:12,expectedListed:10,unavailableDistricts:[10]});
 assert.equal(ten.coverage.current,0);assert.equal(ten.coverage.total,12);
 assert.match(show(ten),/0 of 12 known or listed.*10 distinct stations returned; 10 of 12 baseline stations listed · 2 baseline stations not returned/);
 const inactive=stationRows(CA_PAVEMENT_ROSTER.slice(10),'2026-12-28',false).map(x=>({...x,rwis:{...x.rwis,inService:'false'}}));
 const withInactive=await fetchRoadPavement(url=>url.includes('/d3/')&&url.includes('.json')?Promise.resolve({data:[...stationRows(CA_PAVEMENT_ROSTER.slice(0,10),'2026-12-28',false),...inactive]}):fail(),fail,db,now);
 assert.equal(withInactive.directInventory.listed,10);
 assert.match(show(withInactive),/in-service corridor records.*reported out of service/);
 const twelve=await update(CA_PAVEMENT_ROSTER,'2026-12-28',true);
 assert.equal(twelve.directInventory.listed,12);assert.equal(twelve.coverage.current,1);
 const surface=show(twelve);
 assert.match(surface,/1 of 12 known or listed/);
 assert.match(surface,/50EB at Riverton Barn[\s\S]*Reported direction: Eastbound · Trace moisture · 34\.9°F surface/);
 assert.match(surface,/does not establish conditions in the opposite direction or across an entire pass/);
 const old=await update(CA_PAVEMENT_ROSTER,'2026-05-19',true);
 assert.equal(old.directInventory.listed,12);assert.equal(old.coverage.current,0);
 assert.match(show(old),/0 of 12 known or listed.*12 distinct stations returned/);
 assert.match(show(old),/historical only/);
 const gone=await fetchRoadPavement(fail,fail,db,now);
 assert.equal(gone.directInventory.listed,0);assert.equal(gone.coverage.total,12);
 assert.deepEqual(gone.directInventory.unavailableDistricts,[3,10]);
 assert.match(show(gone),/0 distinct stations returned.*Source unavailable in district 3, 10/);
 const all=Object.entries(r10Stretches).flatMap(([roadway,segments])=>segments.map(description=>({...road,roadway,description}))).map((r,i)=>({...r,id:i+1000}));
 const subset=all.filter((_,i)=>![2,9,18,27].includes(i));
 assert.equal(subset.length,29);
 const missing=await fetchNVEvidence(mock(subset,[crash],[wx]),database(),now);
 assert.equal(missing.groups.reduce((n,g)=>n+g.inventoryCoverage.listed,0),29);
 assert.equal(missing.groups.reduce((n,g)=>n+g.inventoryCoverage.listedCurrent,0),0);
 assert.equal(missing.groups.reduce((n,g)=>n+g.missingStretches.length,0),4);
 assert.equal(missing.coverage.incidents.current,1);assert.equal(missing.coverage.weather.current,1);
 const full=await fetchNVEvidence(mock(all,[crash],[wx]),database(),now);
 assert.equal(full.groups.reduce((n,g)=>n+g.inventoryCoverage.listed,0),33);
 assert.equal(full.groups.reduce((n,g)=>n+g.inventoryCoverage.listedCurrent,0),0);
 assert.ok(full.groups.every(g=>g.missingStretches.length===0));
 const closureDB=database(),closure={...all.find(r=>r.roadway==='SR-431'),primaryCondition:'Road Closed',lastUpdated:pt};
 await fetchNVEvidence(mock([closure],[],[]),closureDB,now);
 const replacement={...closure,id:9999,lastUpdated:'12/28/26, 6:10 PM',primaryCondition:'Chains Required'};
 const next=await fetchNVEvidence(mock([replacement],[],[]),closureDB,now+3600000);
 const g=next.groups.find(g=>g.route==='SR-431');
 assert.equal(g.inventoryCoverage.listed,1);assert.equal(g.inventoryCoverage.retainedReported,1);
 assert.notEqual(roadSnapshot([],{},{},next).roads.find(r=>r.id==='nv:SR-431').status,'clear');
});

test('one fresh California station cannot suppress the bounded reread for a missing expected station',async()=>{
 const row=(name,route,lat,lon,index,date,time)=>({rwis:{index,inService:'true',recordTimestamp:{recordDate:date,recordTime:time},location:{locationName:name,route,latitude:lat,longitude:lon},rwisData:{pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essSurfaceStatus:'4',essPavementSensorError:'2',essSurfaceTemperature:'16'}}]}}}});
 const blue=row('Hwy 80 at Blue Canyon','I-80','39.2834','-120.70311','1','2026-12-28','18:03:01'),riverton=row('50EB at Riverton Barn','US-50','38.77388','-120.47116','2','2026-12-28','18:03:04');
 let retries=0;
 const d=await fetchRoadPavement(async url=>{if(!url.includes('/d3/'))throw Error('unavailable');if(url.includes('?t=')){retries++;return {data:[blue,riverton]}}return {data:[blue]}},fail,null,now,CA_PAVEMENT_ROSTER.filter(r=>['CD025','CD043'].includes(r.stationId)));
 assert.equal(retries,1);assert.equal(d.coverage.current,2);assert.equal(d.points.find(p=>p.stationId==='CD043').observedAt,'2026-12-29T02:03:04.000Z');
});

test('live Nevada evidence includes the seventh sign group and independently states checked-empty versus missing',async()=>{
 const fetchSigns=async url=>{
  const q=JSON.parse(new URL(url).searchParams.get('query')).search.value;
  return {recordsFiltered:0,data:[]};
 };
 const nv=await fetchNVEvidence(mock(),null,now,null,fetchSigns);
 assert.equal(nv.groups.length,6);
 assert.equal(nv.approach88.route,'SR-88');
 assert.equal(nv.approach88.signs.unavailable,false);
 assert.deepEqual(nv.approach88.signs.queries.map(q=>q.listed),[0,0,0]);
 assert.equal(Object.keys(nv.coverage.signs).length,7);
 assert.equal(nv.coverage.signs['SR-88'].qualifying,0);
 const missing=await fetchNVEvidence(mock(),null,now);
 assert.equal(missing.coverage.signs['SR-88'].unavailable,true);assert.equal(missing.coverage.signs['SR-88'].qualifying,null);
});

test('inactive station listings retain explicit service evidence and same-clock conflict blocks every surface reading',async()=>{
 const r=CA_PAVEMENT_ROSTER.find(p=>p.stationId==='CD043'),at='2026-12-28',source='https://cwwp2.dot.ca.gov/data/d3/rwis/rwisStatusD03.json';
 const raw=(service,time='18:03:04')=>({data:[{rwis:{index:'2',inService:service,recordTimestamp:{recordDate:at,recordTime:time},location:{locationName:'50EB at Riverton Barn',route:r.route,latitude:String(r.lat),longitude:String(r.lon)},rwisData:{pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essSurfaceStatus:'4',essPavementSensorError:'2',essSurfaceTemperature:'16'}}]}}}}]});
 const inactive=pavementEvidence(raw('false'),3,source,now,true)[0];assert.equal(inactive.serviceState,'out-of-service');assert.equal(inactive.unavailable,true);assert.deepEqual(inactive.surfaceF,[]);assert.equal(inactive.airF,null);
 assert.equal(pavementEvidence(raw('false'),3,source,now).length,0);
 const body=raw('false'),h='index,recordDate,recordTime,locationName,longitude,latitude,route,inService,essSurfaceStatus.1,essPavementSensorError.1,essSurfaceTemperature.1';
 const csv=service=>h+'\n2,2026-12-28,18:03:04,50EB at Riverton Barn,'+r.lon+','+r.lat+','+r.route+','+service+',4,2,16';
 async function sweep(active,service,serviceTime='18:03:04'){
  return fetchRoadPavement(async url=>{if(url.includes('/d3/')&&url.includes('.json'))return active?raw('true'):raw(service,serviceTime);throw Error('Unavailable')},async url=>{if(url.includes('/d3/')&&url.endsWith('.csv'))return csv(service);throw Error('Unavailable')},null,now,[r]);
 }
 const absent=await sweep(false,'false');assert.equal(absent.directInventory.expectedListed,0);assert.equal(absent.points[0].serviceState,'out-of-service');assert.equal(absent.coverage.current,0);
 const conflict=await sweep(true,'false');assert.equal(conflict.directInventory.expectedListed,0);assert.equal(conflict.points[0].serviceState,'conflict');assert.equal(conflict.points[0].reason,'source disagreement');assert.equal(conflict.coverage.current,0);assert.deepEqual(conflict.points[0].conditions,[]);assert.deepEqual(conflict.points[0].surfaceF,[]);
 const {parseArchive,parseMadisPavement,currentProbes}=await import('../worker/road-evidence.js');
 const archive='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text\nCD043,2026-12-29 02:00:00,34,35.1,Wet,,,,,,';
 const current={data:[{station:'CD043',network:'CA_RWIS',state:'CA',lat:r.lat,lon:r.lon,utc_valid:'2026-12-29T02:00:00Z',tsf0:35.1,scond0:'Wet'}]};
 for(const points of [absent.points,conflict.points]){
  const history=parseArchive(archive,points,now)[0];assert.ok(history);assert.equal(history.samples.length,0);
  const mirror=currentProbes(current,points,now,[r])[0];assert.ok(mirror);assert.equal(mirror.samples.length,0);
  const noaa=parseMadisPavement(madisHTML(madisRow('CD043','12/29/2026','02:01')),points,now,[r])[0];assert.ok(noaa);assert.equal(noaa.probes.length,0);
 }
 const okay=await sweep(true,'true');assert.equal(okay.coverage.current,1);
});

test('alternate pavement provider denials and throttles stop retries, preserving exact bounded receipts',async()=>{
 for(const status of [401,403,429,451]){
  let currentCalls=0,archiveCalls=0;
  const d=await fetchRoadPavement(async url=>{if(url.includes('/api/1/currents.json')){currentCalls++;throw Error('Source returned '+status)}throw Error('direct unavailable')},async url=>{if(url.includes('/cgi-bin/request/rwis.py')){archiveCalls++;throw Error('HTTP '+status)}if(url.includes('madis-data'))throw Error('HTTP '+status);throw Error('direct unavailable')},null,now);
  assert.equal(currentCalls,1);assert.equal(archiveCalls,1);assert.equal(d.coverage.current,0);
  for(const feed of [d.currentMirror,d.backup,d.madis]){
   assert.equal(feed.unavailable,true);assert.equal(feed.checks.length,1);assert.equal(feed.checks[0].state,'source-unavailable');assert.equal(feed.checks[0].httpStatus,status);
   assert.ok(Number.isFinite(Date.parse(feed.checks[0].checkedAt)));
  }
 }
});
test('alternate pavement transient recovery preserves failed and successful receipts; malformed body stops retry',async()=>{
 const header='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text';
 for(const malformed of [false,true]){
  let currentCalls=0,archiveCalls=0;
  const d=await fetchRoadPavement(async url=>{if(url.includes('/api/1/currents.json')){currentCalls++;if(malformed)return {wrong:[]};if(currentCalls===1)throw Error('Source returned 503');return {data:[]}}throw Error('direct unavailable')},async url=>{if(url.includes('/cgi-bin/request/rwis.py')){archiveCalls++;if(malformed)return '<html>Not a CSV</html>';if(archiveCalls===1)throw Error('Source returned 503');return header}throw Error('direct unavailable')},null,now);
  for(const feed of [d.currentMirror,d.backup]){
   assert.equal(feed.unavailable,malformed);
   assert.deepEqual(feed.checks.map(c=>c.state),malformed?['report-invalid']:['source-unavailable','report-read']);
   if(!malformed){assert.equal(feed.checks[0].httpStatus,503);assert.equal(feed.checks[1].count,0)}
  }
  assert.equal(currentCalls,malformed?1:2);assert.equal(archiveCalls,malformed?1:2);
  assert.equal(d.coverage.current,0);
 }
});
test('IEM refusal pauses both pavement distributions across retries and subsequent sweeps, without pausing MADIS',async()=>{
 const header='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text';
 for(const deniedKind of ['current','archive']){
  let clock=now,recovered=false;const guard=createPavementSourceCooldown(()=>clock),calls={current:0,archive:0,madis:0};
  const read=async kind=>{
   calls[kind]++;
   if(kind==='madis')return madisHTML(madisRow('CD043','12/29/2026','02:01'));
   if(recovered)return kind==='current'?{data:[]}:header;
   const error=Error('Source returned '+(kind===deniedKind?429:503));
   if(kind===deniedKind)error.retryAfter='7200';
   throw error;
  };
  const json=async url=>{if(url.includes('/api/1/currents.json'))return read('current');throw Error('direct unavailable')};
  const txt=async url=>{if(url.includes('/cgi-bin/request/rwis.py'))return read('archive');if(url.includes('madis-data'))return read('madis');throw Error('direct unavailable')};
  const first=await fetchRoadPavement(json,txt,null,clock,CA_PAVEMENT_ROSTER,guard);
  assert.deepEqual(calls,{current:1,archive:1,madis:1});
  const denied=deniedKind==='current'?first.currentMirror:first.backup;
  const other=deniedKind==='current'?first.backup:first.currentMirror;
  assert.equal(denied.checks[0].httpStatus,429);
  assert.equal(denied.checks[0].retryAt,new Date(now+7200000).toISOString());
  assert.deepEqual(other.checks.map(c=>c.httpStatus),[503,429]);
  const suppressed=other.checks[1];
  assert.equal(suppressed.requested,false);
  assert.equal(suppressed.deniedSource,denied.checks[0].url);
  assert.equal(suppressed.checkedAt,denied.checks[0].checkedAt);
  assert.equal(first.madis.unavailable,false);
  clock=now+7199999;
  const second=await fetchRoadPavement(json,txt,null,clock,CA_PAVEMENT_ROSTER,guard);
  assert.deepEqual(calls,{current:1,archive:1,madis:2});
  for(const feed of [second.currentMirror,second.backup]){
   assert.equal(feed.unavailable,true);assert.equal(feed.checks.length,1);
   assert.equal(feed.checks[0].requested,false);
   assert.equal(feed.checks[0].checkedAt,denied.checks[0].checkedAt);
  }
  assert.equal(second.coverage.current,0);
  clock++;recovered=true;
  const after=await fetchRoadPavement(json,txt,null,clock,CA_PAVEMENT_ROSTER,guard);
  assert.equal(calls.current,2);assert.ok(calls.archive>1);assert.equal(calls.madis,3);
  assert.equal(after.currentMirror.unavailable,false);assert.equal(after.backup.unavailable,false);
  assert.equal(after.coverage.current,0);
 }
});
test('NOAA MADIS refusal pauses its own pavement reads without suppressing IEM',async()=>{
 let clock=now;const guard=createPavementSourceCooldown(()=>clock),calls={iem:0,madis:0};
 const header='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text';
 const json=async url=>{if(url.includes('/api/1/currents.json')){calls.iem++;return {data:[]}}throw Error('direct unavailable')};
 const txt=async url=>{if(url.includes('/cgi-bin/request/rwis.py')){calls.iem++;return header}if(url.includes('madis-data')){calls.madis++;throw Error('HTTP 403')}throw Error('direct unavailable')};
 const first=await fetchRoadPavement(json,txt,null,clock,CA_PAVEMENT_ROSTER,guard);
 const iemCalls=calls.iem;clock+=60000;
 const second=await fetchRoadPavement(json,txt,null,clock,CA_PAVEMENT_ROSTER,guard);
 assert.equal(calls.madis,1);assert.ok(calls.iem>iemCalls);
 assert.equal(second.currentMirror.unavailable,false);assert.equal(second.backup.unavailable,false);
 assert.equal(second.madis.unavailable,true);assert.equal(second.madis.checks[0].requested,false);
 assert.equal(second.madis.checks[0].httpStatus,403);
 assert.equal(second.madis.checks[0].checkedAt,first.madis.checks[0].checkedAt);
 assert.equal(second.coverage.current,0);
});
test('browser pavement fallback honors server denial or throttle rather than retrying via another route',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 for(const status of [401,403,429,451]){
  p.run('window.sample={retrievedAt:new Date(Date.now()).toISOString(),points:[],coverage:{current:0},backup:{rows:[],unavailable:true,checks:[{state:"source-unavailable",httpStatus:'+status+'}]},currentMirror:{unavailable:true,rows:[]}};window.calls=0');
  await p.run('recoverStationArchive(window.sample,()=>{window.calls++;return new Response("",{status:200})})');
  await p.run('recoverCurrentMirror(window.sample,()=>{window.calls++;return new Response("",{status:200})})');
  assert.equal(p.run('window.calls'),0);
  assert.match(p.run('pavementArchive(window.sample)'),status===429?/Provider rate limit \(HTTP 429\)/:/Provider access denied/);
 }
 p.run('window.sample={retrievedAt:new Date(Date.now()).toISOString(),points:[],backup:{rows:[],unavailable:true},currentMirror:{unavailable:true,rows:[]}};window.calls=0');
 await p.run('recoverStationArchive(window.sample,()=>{window.calls++;return new Response("",{status:429})})');
 await p.run('recoverCurrentMirror(window.sample,()=>{window.calls++;return new Response("",{status:200})})');
 assert.equal(p.run('window.calls'),1);assert.equal(p.run('window.sample.backup.browserCheck.httpStatus'),429);
 p.run('window.sample={retrievedAt:new Date(Date.now()).toISOString(),points:[],backup:{rows:[],unavailable:true,checks:[{state:"report-invalid"}]},currentMirror:{rows:[],unavailable:true,checks:[{state:"report-invalid"}]}};window.calls=0');
 await p.run('recoverStationArchive(window.sample,()=>{window.calls++;return new Response("",{status:200})})');
 await p.run('recoverCurrentMirror(window.sample,()=>{window.calls++;return new Response("",{status:200})})');
 assert.equal(p.run('window.calls'),0);
 p.run('window.sample={backup:{rows:[],unavailable:false,checks:[{state:"report-read",count:0},{state:"source-unavailable",httpStatus:429}]}}');
 assert.match(p.run('pavementArchive(window.sample)'),/0 stations · Provider rate limit/);
 p.run('window.sample={backup:{rows:[],unavailable:true,checks:[{state:"source-unavailable",httpStatus:429,requested:false,retryAt:"2026-12-29T04:05:00Z"}]},currentMirror:{rows:[],unavailable:true}};window.calls=0');
 await p.run('recoverStationArchive(window.sample,()=>{window.calls++;return new Response("",{status:200})})');
 await p.run('recoverCurrentMirror(window.sample,()=>{window.calls++;return new Response("",{status:200})})');
 assert.equal(p.run('window.calls'),0);
 assert.match(p.run('pavementArchive(window.sample)'),/Prior provider response; this read was not attempted · Retry not before/);
});
test('newer out-of-service declaration does not count an earlier active station as confirmed in service',async()=>{
 const r=CA_PAVEMENT_ROSTER.find(p=>p.stationId==='CD043');
 const record=(service,time)=>({data:[{rwis:{index:'2',inService:service,recordTimestamp:{recordDate:'2026-12-28',recordTime:time},location:{locationName:'50EB at Riverton Barn',route:r.route,latitude:String(r.lat),longitude:String(r.lon)},rwisData:{pavementSensorData:{essPavementSensorTable:[{essPavementSensorEntry:{essSurfaceStatus:'4',essPavementSensorError:'2',essSurfaceTemperature:'16'}}]}}}}]});
 const header='index,recordDate,recordTime,locationName,longitude,latitude,route,inService,essSurfaceStatus.1,essPavementSensorError.1,essSurfaceTemperature.1';
 const csv=header+'\n2,2026-12-28,18:04:00,50EB at Riverton Barn,'+r.lon+','+r.lat+','+r.route+',false,4,2,16';
 const q=await fetchRoadPavement(async url=>{if(url.includes('/d3/')&&url.includes('.json'))return record('true','18:03:04');throw Error('source unavailable')},async url=>{if(url.includes('/d3/')&&url.endsWith('.csv'))return csv;throw Error('source unavailable')},null,now,[r]);
 assert.equal(q.directInventory.expectedListed,0);assert.equal(q.directInventory.listed,0);
 assert.equal(q.points[0].serviceState,'out-of-service');assert.equal(q.coverage.current,0);
});

test('Nevada public listing access denial pauses both same-provider hosts and keeps earlier restrictions historical',async()=>{
 const closure={...road,primaryCondition:'Closed',lastUpdated:pt};
 for(const status of [401,403,429,451]){
  const db=database();
  await fetchNVEvidence(mock([closure],[],[]),db,now);
  const calls=[],other=[];
  const read=async url=>{const u=new URL(url);if(u.pathname.startsWith('/List/GetData/')){calls.push(u);throw Error('Source returned '+status)}other.push(u.hostname);return {features:[]}};
  const d=await fetchNVEvidence(read,db,now+60000);
  assert.equal(calls.length,3);assert.ok(calls.every(u=>u.hostname==='www.nvroads.com'));
  assert.equal(d.coverage.publicLists.requests,3);assert.equal(d.coverage.publicLists.accessBlocked.httpStatus,status);
  assert.equal(d.coverage.publicLists.checks.filter(c=>c.state==='source-unavailable').length,3);
  assert.ok(d.coverage.publicLists.checks.some(c=>c.state==='provider-suppressed'&&c.requests===0&&c.blockedHttpStatus===status));
  assert.equal(d.coverage.roadMirror.attempted,false);assert.equal(d.coverage.incidents.attempts,1);assert.equal(d.coverage.weather.attempts,1);
  assert.ok(other.some(host=>host==='api.weather.gov'));
  const groups=[...d.groups,d.approach88];assert.equal(groups.length,7);
  assert.ok(groups.every(g=>g.publicListAccess.httpStatus===status&&g.counts.current===0&&g.inventoryCoverage.listed===0));
  const g=d.groups.find(g=>g.route==='I-580');assert.equal(g.segments[0].missingFromLatest,true);assert.equal(g.segments[0].stale,true);assert.equal(g.segments[0].status,'Closed');
  const p=page({now:new Date(now+60000).toISOString()});await p.settle();
  const html=p.run('nvEvidenceMarkup('+JSON.stringify(g)+',false)');
  assert.match(html,status===429?/Nevada 511 public list access paused after rate limit \(HTTP 429\)/:/Nevada 511 public list access paused after denial/);
  assert.match(html,/Retry not before/);
  assert.match(html,/Unverified conditions remain unknown/);
 }
});
test('Nevada 511 map markers honor the same public access pause without withholding independent traffic listings',async()=>{
 const {createNVPublicCooldown}=await import('../worker/road-evidence.js');
 for(const denialAt of ['RoadConditions','map']){
  const calls=[],cooldown=createNVPublicCooldown(()=>now,1),feed=mock([road],[crash],[wx]);
  let denied=false;
  const data=await fetchNVEvidence(async url=>{
   const u=new URL(url);
   if(u.hostname==='api.weather.gov')return {features:[]};
   const path=u.pathname;
   assert.equal(denied,false,'no public request may start after the provider refuses access');
   calls.push(path);
   if(denialAt==='RoadConditions'&&path.endsWith('/RoadConditions')&&calls.some(x=>x.endsWith('/traffic'))||denialAt==='map'&&path.includes('/map/mapIcons/')){
    denied=true;throw Error('Source returned 429');
   }
   return feed(url);
  },null,now,null,null,cooldown);
  // Road listings start in parallel first; arrange the denial at a later
  // list read so that the independent already returned traffic is retained.
  assert.equal(denied,true);
  assert.equal(data.coverage.incidents.current,1);
  assert.equal(data.coverage.publicLists.accessBlocked.httpStatus,429);
  const markers=data.coverage.incidents.publicMarkers;
  if(denialAt==='RoadConditions'){
   assert.equal(markers.requested,0);
   assert.equal(markers.layers[0].state,'provider-suppressed');
  }else{
   assert.equal(markers.requested,1);
   assert.equal(markers.layers[0].state,'source-unavailable');
   assert.equal(data.coverage.publicLists.accessBlocked.name,'MapMarkers');
  }
  assert.equal(data.groups.find(g=>g.route==='I-580').incidents[0].publicMarkerStatus,'unavailable');
  assert.ok(data.coverage.publicLists.checks.some(c=>c.state==='provider-suppressed'));
 }
});
test('denial during Nevada pagination does not publish a partial list or retry through the mirror',async()=>{
 let pages=0;const calls=[];
 const d=await fetchNVEvidence(async url=>{
  const u=new URL(url);if(!u.pathname.startsWith('/List/GetData/'))return {features:[]};
  calls.push(u);
  if(u.pathname.endsWith('/RoadConditions')){
   pages++;
   if(pages===1)return {recordsFiltered:2,data:[{...road,primaryCondition:'Dry',lastUpdated:pt}]};
   throw Error('HTTP 429');
  }
  return {recordsFiltered:0,data:[]};
 },null,now);
 assert.equal(pages,2);assert.ok(calls.every(u=>u.hostname==='www.nvroads.com'));
 const read=d.coverage.publicLists.checks.find(c=>c.name==='RoadConditions'&&c.query==='Reno'&&c.host==='www.nvroads.com');
 assert.equal(read.requests,2);assert.equal(read.state,'source-unavailable');assert.equal(read.count,null);assert.equal(read.httpStatus,429);
 assert.equal(d.groups.find(g=>g.route==='I-580').inventoryCoverage.listed,0);
 assert.equal(d.coverage.incidents.unavailable,false);assert.equal(d.coverage.weather.unavailable,false);assert.equal(d.coverage.roadMirror.attempted,false);
});
test('seven-group hourly signs share an access guard and distinguish denied from checked-empty alias results',async()=>{
 const {fetchHourlyRoadSigns}=await import('../worker/road-evidence.js');
 for(const denied of [true,false]){
  const calls=[];
  const groups=await fetchHourlyRoadSigns(async url=>{calls.push(new URL(url));if(denied)throw Error('Source returned 403');return {recordsFiltered:0,data:[]}},()=>now);
  assert.equal(groups.length,7);assert.equal(calls.length,9);assert.ok(calls.every(u=>u.hostname==='www.nvroads.com'));
  assert.ok(groups.every(g=>g.attempts===1&&g.unavailable===denied&&g.queries.every(q=>q.listed===(denied?null:0))));
  assert.ok(groups.every(g=>denied?g.accessBlocked.httpStatus===403:!g.accessBlocked));
  assert.equal(groups.find(g=>g.route==='SR-88').queries.length,3);
 }
});
test('the public list guard also shares denial between on-demand signs and road lists, with authorized independent sources unaffected',async()=>{
 const calls=[],other=[],status=429;
 const read=async url=>{const u=new URL(url);if(u.pathname.startsWith('/List/GetData/')){calls.push(u);throw Error('HTTP '+status)}other.push(u.pathname);return {features:[]}};
 const d=await fetchNVEvidence(read,null,now,null,read);
 assert.equal(calls.length,12);assert.ok(calls.every(u=>u.hostname==='www.nvroads.com'));
 assert.equal(d.coverage.publicLists.requests,12);
 for(const g of [...d.groups,d.approach88]){assert.equal(g.signs.unavailable,true);assert.equal(g.signs.accessBlocked.httpStatus,status)}
 assert.ok(other.some(path=>path.startsWith('/alerts')));
});

test('shared Nevada public access cooldown retains first denial and suppresses later foreground and hourly network requests',async()=>{
 const {createNVPublicCooldown,fetchHourlyRoadSigns,hourlyRoadSigns}=await import('../worker/road-evidence.js');
 let clock=now;
 const cooldown=createNVPublicCooldown(()=>clock);
 const calls=[],other=[];
 const read=async url=>{const u=new URL(url);if(u.pathname.startsWith('/List/GetData/')){calls.push(u);const e=Error('Source returned 429');e.retryAfter='7200';throw e}other.push(u.pathname);return {features:[]}};
 const d=await fetchNVEvidence(read,null,clock,null,read,cooldown);
 assert.equal(calls.length,3);assert.equal(d.coverage.publicLists.requests,3);
 assert.ok(calls.every(u=>u.hostname==='www.nvroads.com'));
 const denial=d.coverage.publicLists.accessBlocked;
 assert.equal(denial.httpStatus,429);assert.equal(denial.checkedAt,new Date(now).toISOString());
 assert.equal(denial.retryAt,new Date(now+7200000).toISOString());
 clock+=60000;
 const follow=await fetchNVEvidence(read,null,clock,null,read,cooldown);
 assert.equal(calls.length,3);assert.equal(follow.coverage.publicLists.requests,0);
 assert.equal(follow.coverage.publicLists.accessBlocked.checkedAt,denial.checkedAt);
 assert.ok(other.filter(path=>path.startsWith('/alerts')).length>=2);
 const hour=await fetchHourlyRoadSigns(read,()=>clock,cooldown);
 assert.equal(calls.length,3);
 assert.ok(hour.every(g=>g.unavailable&&g.attempts===0&&g.accessBlocked.checkedAt===denial.checkedAt));
 const recorded=hourlyRoadSigns(hour,new Date(clock).toISOString());
 assert.ok(recorded.every(g=>g.unavailable&&g.accessBlocked.retryAt===denial.retryAt));
 const app=page({now:new Date(clock).toISOString()});await app.settle();
 const g=follow.groups[0];
 const markup=app.run('nvEvidenceMarkup('+JSON.stringify(g)+',false)');
 assert.match(markup,/access paused after rate limit/);assert.match(markup,/Retry not before/);
 const hourly=app.run('wxHourlyRoadSigns('+JSON.stringify({roadSigns:recorded,checkedAt:new Date(clock).toISOString()})+',true)');
 assert.match(hourly,/Retry not before/);assert.match(hourly,/0\/7 lists checked/);
 clock=Date.parse(denial.retryAt)+1;
 const recovered=await fetchHourlyRoadSigns(async url=>{calls.push(new URL(url));return {recordsFiltered:0,data:[]}},()=>clock,cooldown);
 assert.equal(calls.length,12);assert.ok(recovered.every(g=>!g.unavailable&&!g.accessBlocked));assert.equal(cooldown.blocked(),null);
});
test('Nevada cooldown limits parallel requests and honors longer concurrent provider pauses without rewriting first denial time',async()=>{
 const {createNVPublicCooldown}=await import('../worker/road-evidence.js');
 let clock=now,active=0,max=0;const cooldown=createNVPublicCooldown(()=>clock);
 let release;const gate=new Promise(r=>{release=r});
 const jobs=Array.from({length:12},()=>cooldown.run(async()=>{active++;max=Math.max(max,active);await gate;active--}));
 await Promise.resolve();assert.equal(active,3);release();await Promise.all(jobs);assert.equal(max,3);assert.equal(active,0);
 const first=cooldown.deny({httpStatus:403},'bad');
 assert.equal(first.retryAt,new Date(now+1800000).toISOString());
 clock+=1000;
 const next=cooldown.deny({httpStatus:429},new Date(now+10800000).toUTCString());
 assert.equal(next.checkedAt,new Date(now).toISOString());assert.equal(next.retryAt,new Date(now+10800000).toISOString());
 cooldown.deny({httpStatus:451},'0');
 assert.equal(cooldown.blocked().retryAt,new Date(clock+21600000).toISOString());
 clock=Date.parse(cooldown.blocked().retryAt);assert.equal(cooldown.blocked(),null);
});

test('pavement cards put current observations ahead of unknown stations and source details',async()=>{
 const p=page({now:'2027-01-01T17:00:00Z'});await p.settle();
 const retrievedAt='2027-01-01T16:59:00Z',observedAt='2027-01-01T16:56:00Z';
 const data={retrievedAt,points:[
  {key:'older',name:'Old station',direction:'Westbound',observedAt:'2027-01-01T15:00:00Z',conditions:['Ice'],surfaceF:[25]},
  {key:'current',name:'Current station',direction:'Eastbound',observedAt,conditions:['Wet'],surfaceF:[34.9],airF:33,precipitation:'Rain'},
  {key:'missing',name:'Missing station',direction:'Eastbound',unavailable:true,reason:'sensor error',previous:{observedAt:'2027-01-01T16:00:00Z',conditions:['Snow'],surfaceF:[29]}}
 ],directInventory:{listed:2,expected:3,expectedListed:2,unavailableDistricts:[10]}};
 const render=(d,f=false)=>{p.run('geoMap.pavement='+JSON.stringify(d)+';geoMap.pavementFailed='+f+';geoMap.pavementPending=false;renderPavementEvidence()');return p.elements.get('pavementEvidence').innerHTML};
 const markup=render(data),current=markup.split('<details id="pavementSurfaceReadings">')[0],details=markup.slice(current.length);
 assert.match(current,/<strong>1 \/ 3<\/strong><span>Stations with current usable pavement readings/);
 assert.match(current,/<strong>2 \/ 3<\/strong><span>Stations with unknown surface conditions/);
 assert.match(current,/Current station.*Reported direction: Eastbound · Wet · 34\.9°F surface/);
 assert.match(current,/Roadside weather · Air 33°F · Rain/);
 assert.match(current,/Observation .*8:56/);
 assert.doesNotMatch(current,/Old station|Missing station|25°F|29°F/);
 assert.match(details,/Old station.*Surface unknown · expired/);
 assert.doesNotMatch(details,/25°F/);
 assert.match(details,/Missing station.*Last saved measurement · historical only · Snow · 29°F/);
 assert.match(details,/Station inventory and source coverage.*2 distinct stations returned/);
 const failed=render(data,true),front=failed.split('<details id="pavementSurfaceReadings">')[0];
 assert.match(front,/Latest pavement check failed/);
 assert.match(front,/<strong>0 \/ 3<\/strong>/);
 assert.match(front,/<strong>3 \/ 3<\/strong>/);
 assert.doesNotMatch(failed,/34\.9°F|Air 33°F|Current readings at reported locations/);
 assert.match(failed,/Current station.*Surface unknown · refresh failed/);
});
test('pavement has its own Road surface section and does not turn an empty feed into a clear road',async()=>{
 const p=page({now:'2027-01-01T17:00:00Z'});await p.settle();
 p.run('geoMap.pavement={retrievedAt:"2027-01-01T16:59:00Z",points:[]};geoMap.pavementPending=false;geoMap.pavementFailed=false;renderPavementEvidence()');
 const markup=p.elements.get('pavementEvidence').innerHTML;
 assert.match(markup,/No verified pavement observations available/);
 assert.doesNotMatch(markup,/0 \/ 0|Current readings at reported locations|All listed stations/);
});

test('Nevada road detail separates recent updates, older still-listed restrictions, conflicts and missing records',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const stamp=min=>new Date(now-min*60000).toISOString();
 const groups=[{route:'I-80',segments:[
  {id:'1',segment:'Recent East Point',direction:'East',status:'Closed',observedAt:stamp(2),stale:false,sourceStale:false},
  {id:'2',segment:'Recent West Point',direction:'West',status:'Dry',observedAt:stamp(2),stale:false,sourceStale:false},
  {id:'3',segment:'Last Change Point',direction:'East',status:'Chains Required',observedAt:stamp(80),stale:true,sourceStale:false},
  {id:'4',segment:'Disputed Point',direction:'West',status:'Unknown',observedAt:stamp(3),stale:true,sourceConflict:['Dry','Chains Required'],constraintReports:['Chains Required']},
  {id:'5',segment:'Unreported Point',status:'No Report',observedAt:stamp(2),stale:true},
  {id:'6',segment:'Regressed Point',direction:'East',status:'Unknown',observedAt:stamp(50),stale:true,supersededBy:stamp(1)},
  {id:'7',segment:'Retained Point',direction:'West',status:'Closed',observedAt:stamp(200),stale:true,missingFromLatest:true}
 ],incidents:[],incidentsAt:stamp(0)}];
 const render=(g,failed=false)=>p.run('(()=>{const root={};renderNevadaGroups('+JSON.stringify({retrievedAt:stamp(0),groups:g})+',root,'+failed+');return root.innerHTML})()');
 const markup=render(groups),section=markup.split('<section class="nv-segment-section">')[1].split('<h4 class="nv-segment-heading">Signs, traffic and roadside evidence</h4>')[0];
 const primary=section.split('<details id="nvSegments-I-80">')[0],older=section.slice(primary.length);
 assert.match(primary,/<strong>2<\/strong><span>Recently updated/);
 assert.match(primary,/<strong>1<\/strong><span>Older notices still listed/);
 assert.match(primary,/<strong>3<\/strong><span>Unverified in latest list/);
 assert.match(primary,/Conflicting source listings.*Disputed Point.*Conflicting 511 reports · current condition unknown: Dry \/ Chains Required · Follow chain rules/);
 assert.match(primary,/Recently updated segments.*Recent East Point.*East<\/p><p class="nv-segment-condition">Closed/);
 assert.match(primary,/Recent West Point.*West<\/p><p class="nv-segment-condition">Dry/);
 assert.match(primary,/Older notices still listed by Nevada 511.*Last Change Point.*511 lists: Chains Required · Not recently confirmed/);
 assert.doesNotMatch(primary,/Unreported Point|Regressed Point|Retained Point/);
 assert.match(older,/Unreported Point.*Direction not supplied.*Not reported — current condition unknown/);
 assert.match(older,/Regressed Point.*511 returned an older report. Current status unknown. Newer record from/);
 assert.match(older,/1 earlier report no longer listed · current effect unknown.*Retained Point.*Not in latest list · current status unknown · Earlier: Closed/);
 assert.match(section,/A missing or outdated report does not establish unrestricted travel/);
 assert.equal((markup.match(/<h4>Recent East Point<\/h4>/g)||[]).length,1);
 assert.match(markup,/data-nv-camera-route="I-80"/);assert.match(markup,/data-nv-watch="I-80"/);
 const failed=render(groups,true),f=failed.split('<section class="nv-segment-section">')[1].split('</section>')[0];
 assert.match(f,/<strong>0<\/strong><span>Recently updated/);
 assert.match(f,/<strong>0<\/strong><span>Older notices still listed/);
 assert.match(f,/<strong>6<\/strong><span>Unverified in latest list/);
 assert.doesNotMatch(f,/class="nv-segment nv-segment-recent|class="nv-segment nv-segment-listed/);
 assert.match(f,/Earlier notice · Closed/);
});
test('Nevada list access failures remain prominent while independent signs and traffic evidence stay separate',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const stamp=min=>new Date(now-min*60000).toISOString(),g={route:'SR-431',unavailable:true,segments:[],
  publicListAccess:{httpStatus:429,checkedAt:stamp(0),retryAt:stamp(-15)},incidents:[],incidentsAt:stamp(0)};
 const markup=p.run('(()=>{const root={};renderNevadaGroups('+JSON.stringify({retrievedAt:stamp(0),groups:[g]})+',root);return root.innerHTML})()');
 const section=markup.split('id="nvDetail-SR-431"')[1].split('<section class="nv-segment-section">')[1].split('</section>')[0];
 assert.match(section,/Current segment list unavailable for this road/);
 assert.match(section,/Nevada 511 public list access paused after rate limit \(HTTP 429\).*Retry not before/);
 assert.match(section,/No latest segment listing. Current restrictions are unknown/);
 assert.doesNotMatch(section,/Recently updated segments ·/);
});

test('supplemental NV-88 known extent is verified only by the exact currently listed approach, never a renamed or retained identity',async t=>{
 t.mock.method(Date,'now',()=>now);
 const sr={id:79546,area:'Reno',roadway:'SR-88',description:'From California border to US-395',lastUpdated:pt,primaryCondition:'No Restrictions',direction:'Both',stale:false};
 const DB=database();
 const reported=await fetchNVEvidence(mock([sr],[],[]),DB,now);
 assert.equal(reported.groups.length,6);
 assert.equal(reported.approach88.knownStretches,1);
 assert.deepEqual(reported.approach88.missingStretches,[]);
 assert.equal(reported.approach88.inventoryCoverage.listedCurrent,1);
 assert.deepEqual(reported.coverage.roads['SR-88'].inventory,reported.approach88.inventoryCoverage);assert.equal(reported.coverage.roads['SR-88'].current,1);
 assert.equal(roadSnapshot([],{points:[]},{incidents:[]},reported).coverage.approach88.restrictionsVerified,true);
 const renamed=await fetchNVEvidence(mock([{...sr,id:79547,description:'From California border to US-395 (changed extent)'}],[],[]),null,now);
 assert.deepEqual(renamed.approach88.missingStretches,[sr.description]);
 assert.equal(roadSnapshot([],{points:[]},{incidents:[]},renamed).coverage.approach88.restrictionsVerified,false);
 const absent=await fetchNVEvidence(mock([],[],[]),DB,now+60000);
 assert.deepEqual(absent.approach88.missingStretches,[sr.description]);
 assert.equal(absent.approach88.inventoryCoverage.listed,0);
 assert.equal(absent.approach88.inventoryCoverage.retained,1);
 assert.deepEqual(absent.coverage.roads['SR-88'].inventory,absent.approach88.inventoryCoverage);assert.equal(absent.coverage.roads['SR-88'].inventory.listedCurrent,0);
 assert.equal(roadSnapshot([],{points:[]},{incidents:[]},absent).coverage.approach88.restrictionsVerified,false);
});

test('Caltrans alternate encodings agree on unordered station conditions and temperatures without suppressing genuine differences',async()=>{
 const raw=values=>({data:[{rwis:{index:'2',inService:'true',recordTimestamp:{recordDate:'2026-12-28',recordTime:'18:03:04'},location:{locationName:'50EB at Riverton Barn',route:'US-50',latitude:'38.77388',longitude:'-120.47116'},rwisData:{pavementSensorData:{essPavementSensorTable:values.map(([status,temp])=>({essPavementSensorEntry:{essSurfaceStatus:String(status),essPavementSensorError:'2',essSurfaceTemperature:String(temp)}}))}}}}]});
 const head='index,recordDate,recordTime,locationName,longitude,latitude,route,inService,essSurfaceStatus.1,essPavementSensorError.1,essSurfaceTemperature.1,essSurfaceStatus.2,essPavementSensorError.2,essSurfaceTemperature.2';
 const row=(status)=>head+'\n2,2026-12-28,18:03:04,50EB at Riverton Barn,-120.47116,38.77388,US-50,true,'+status+',2,10,4,2,16';
 const get=status=>fetchRoadPavement(async url=>{if(url.includes('/d3/'))return raw([[4,16],[5,10]]);throw Error('unavailable')},async url=>{if(url.includes('/d3/')&&url.endsWith('.csv'))return row(status);throw Error('unavailable')},null,now,[]);
 let d=await get(5);assert.equal(d.coverage.current,1);assert.deepEqual(new Set(d.points[0].conditions),new Set(['Wet','Trace moisture']));assert.deepEqual(new Set(d.points[0].surfaceF),new Set([33.8,34.9]));
 d=await get(3);assert.equal(d.coverage.current,0);assert.equal(d.points[0].reason,'source disagreement');
});
test('malformed direct CSV/TXT is not a successful partial inventory, and future pavement clocks are withheld',async()=>{
 const {readRwisDelimited}=await import('../worker/rwis-delimited.js');
 const fields=['index','locationName','route'];
 assert.deepEqual(readRwisDelimited('index,locationName,route\r\n1,"Station ""A"", east\nside",I-80\r\n',fields),[{index:'1',locationName:'Station "A", east\nside',route:'I-80'}]);
 for(const bad of ['index,locationName,route\n1,A,I-80\n2,B','index,locationName,route,route\n1,A,I-80,I-80','index,locationName,route\n1,"A"x,I-80'])assert.throws(()=>readRwisDelimited(bad,fields));
 assert.throws(()=>readRwisDelimited('index\ufffdlocationName\ufffdroute\n1\ufffdB',fields,true));
 const d=await fetchRoadPavement(fail,async url=>{if(url.includes('/d3/')&&url.endsWith('.csv'))return csv+'\n2,truncated';throw Error('unavailable')},null,now,[]);
 assert.equal(d.districts[0].unavailable,true);assert.equal(d.districts[0].sources.find(x=>x.url.endsWith('.csv')).available,false);assert.equal(d.coverage.current,0);
 const future=csv.replace('18:03:04','18:08:04'),r=pavementEvidence(future,3,'https://cwwp2.dot.ca.gov/data/d3/rwis/rwisStatusD03.csv',now).find(p=>p.name.includes('Riverton'));
 assert.equal(r.stale,true);assert.equal(r.reason,'future source time');assert.deepEqual(r.surfaceF,[]);
});

test('Caltrans denial pauses both districts before any alternate format or minute request, and preserves host-wide cooldown',async()=>{
 for(const [status,minimum] of [[401,1800000],[403,1800000],[429,3600000],[451,21600000]]){
  let clock=now;const directCalls=[],guard=createPavementSourceCooldown(()=>clock);
  const refuse=async url=>{
   if(!url.includes('cwwp2.dot.ca.gov'))throw Error('other source unavailable');
   directCalls.push(url);
   const error=Error('Source returned '+status);error.retryAfter=status===429?'7200':null;throw error;
  };
  const first=await fetchRoadPavement(refuse,refuse,null,clock,CA_PAVEMENT_ROSTER,guard);
  assert.ok(directCalls.length>=1&&directCalls.length<=4);
  assert.ok(directCalls.every(u=>/\.(?:json|csv)$/.test(u)));
  assert.equal(first.directSourceAccess.httpStatus,status);assert.equal(first.directSourceAccess.checkedAt,new Date(now).toISOString());
  const pause=status===429?7200000:minimum;
  assert.equal(first.directSourceAccess.retryAt,new Date(now+pause).toISOString());
  assert.equal(first.coverage.current,0);assert.equal(first.points.find(p=>p.stationId==='CD027').reason,'direct source unavailable');
  const before=directCalls.length;clock=now+pause-1;
  const second=await fetchRoadPavement(refuse,refuse,null,clock,CA_PAVEMENT_ROSTER,guard);
  assert.equal(directCalls.length,before);assert.deepEqual(second.directSourceAccess,first.directSourceAccess);
  assert.ok(second.districts.flatMap(d=>d.sources).every(s=>s.state==='provider-suppressed'&&s.requestedAt===null));
  clock++;await fetchRoadPavement(refuse,refuse,null,clock,CA_PAVEMENT_ROSTER,guard);assert.ok(directCalls.length>before);
 }
});
test('a known Caltrans denial and a future timestamp have distinct visible explanations',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const data={retrievedAt:new Date(now).toISOString(),directSourceAccess:{httpStatus:403,checkedAt:new Date(now).toISOString(),retryAt:new Date(now+1800000).toISOString()},points:[{name:'Future station',key:'future',observedAt:new Date(now+180000).toISOString(),stale:true,unavailable:true,reason:'future source time'}],directInventory:{listed:1,expected:12,expectedListed:1,unavailableDistricts:[10]}};
 p.run('geoMap.pavement='+JSON.stringify(data)+';geoMap.pavementFailed=false;renderPavementEvidence()');
 const markup=p.elements.get('pavementEvidence').innerHTML;
 assert.match(markup,/Caltrans source access paused \(HTTP 403\)/);assert.match(markup,/No direct follow-up requests before/);assert.match(markup,/source timestamp is in the future/);assert.match(markup,/Inventory incomplete; an unread district cannot establish which stations are absent/);
});

test('future Nevada clocks cannot count as current, enter the observation archive or block the next real report',async t=>{
 t.mock.method(Date,'now',()=>now);
 const db=database(),future={...road,lastUpdated:'12/28/26, 6:08 PM',primaryCondition:'Dry'};
 const first=await fetchNVEvidence(mock([future],[],[]),db,now);
 const f=first.groups.find(g=>g.route==='I-580');
 assert.deepEqual(f.counts,{current:0,expired:1,unreported:0});
 assert.equal(f.inventoryCoverage.listedCurrent,0);
 assert.equal(first.coverage.roads['I-580'].latest,null);
 assert.equal(roadSnapshot([],{},{},first).roads.find(r=>r.id==='nv:I-580').status,'unavailable');
 const next=await fetchNVEvidence(mock([{...future,lastUpdated:pt,primaryCondition:'Chains required'}],[],[]),db,now+60000);
 const n=next.groups.find(g=>g.route==='I-580');
 assert.equal(n.counts.current,1);
 assert.equal(n.segments[0].supersededBy,undefined);
 assert.equal(n.previous.length,0);
 const p=page({now:new Date(now).toISOString()});await p.settle();
 p.run('supplementalState.nevada={data:'+JSON.stringify({...first,coverage:{roads:{'I-580':{current:99}}}})+'}');
 assert.equal(p.run('currentNevadaCount(supplementalState.nevada.data)'),0);
});
test('same ID cannot attach a reissued restriction to an opposing direction or different exact stretch',async t=>{
 t.mock.method(Date,'now',()=>now);
 const closed={...road,id:75,primaryCondition:'Road Closed',direction:'West',lastUpdated:pt};
 const changed={...closed,description:'From Eastlake Blvd to US-395-ALT',direction:'East',primaryCondition:'Dry',lastUpdated:pt};
 const split=async url=>mock([new URL(url).hostname==='prod-nv.ibi511.com'?changed:closed],[],[])(url);
 const nv=await fetchNVEvidence(split,null,now),g=nv.groups.find(g=>g.route==='I-580'),row=g.segments[0];
 assert.deepEqual(g.counts,{current:0,expired:0,unreported:1});
 assert.equal(g.inventoryCoverage.listedCurrent,0);
 assert.equal(row.scopeConflict.length,2);
 assert.deepEqual(row.scopeConflict.map(r=>[r.direction,r.segment,r.conditions[0]]),[['West',closed.description,'Road Closed'],['East',changed.description,'Dry']]);
 assert.equal(row.constraintReports.length,0);
 const p=page({now:new Date(now).toISOString()});await p.settle();
 assert.equal(p.run('nvHeadline('+JSON.stringify(g)+',false).tone'),'unavailable');
 const wording=p.run('nvRowText('+JSON.stringify(row)+')');
 assert.match(wording,/segment or direction differs.*West.*Road Closed.*East.*Dry/);
 assert.match(wording,/5:49 PM PT/);
 assert.doesNotMatch(wording,/Observe closure/);
 // Across successive regional polls, preserve the old location/condition as
 // unverified rather than recasting a westbound closure as eastbound clear.
 const db=database(),before=await fetchNVEvidence(mock([closed],[],[]),db,now);
 const newer={...changed,lastUpdated:'12/28/26, 6:04 PM'};
 const after=await fetchNVEvidence(mock([newer],[],[]),db,now+60000);
 const group=after.groups.find(g=>g.route==='I-580');
 assert.equal(group.counts.current,0);assert.equal(group.segments[0].scopeConflict.length,2);
 const snap=x=>roadSnapshot([],{},{},x).roads.find(r=>r.id==='nv:I-580');
 assert.match(snap(before).report,/West · From US-395 to Eastlake Blvd · Road Closed/);
 assert.ok(missingRestrictions(snap(before),snap(after)).some(line=>/West.*Road Closed/.test(line)));
});
test('same-issue contradictory source-stale flags never create a verified current segment',async()=>{
 const listed={...road,primaryCondition:'Road Closed',lastUpdated:pt};
 const read=async url=>mock([{...listed,stale:new URL(url).hostname==='prod-nv.ibi511.com'}],[],[])(url);
 const result=await fetchNVEvidence(read,database(),now),g=result.groups.find(g=>g.route==='I-580');
 assert.deepEqual(g.counts,{current:0,expired:0,unreported:1});
 assert.equal(g.segments[0].sourceFreshnessConflict,true);
 assert.deepEqual(g.segments[0].constraintReports,['Road Closed']);
 const p=page({now:new Date(now).toISOString()});await p.settle();
 assert.match(p.run('nvRowText('+JSON.stringify(g.segments[0])+')'),/disagree on freshness.*Observe closure/);
});


test('Washoe and Douglas emergency maps are scoped supplemental sources in all Nevada road and trip groups',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const washoe=['I-80','I-580','SR-431','SR-28'],douglas=['US-50','SR-207','SR-28','SR-88'];
 for(const route of new Set([...washoe,...douglas])){
  for(const html of [p.run('nvEmergencyMapMarkup('+JSON.stringify([route])+')'),p.run('nvTripIncidentsMarkup('+JSON.stringify([route])+')')]){
   if(washoe.includes(route)){assert.match(html,/Washoe County emergency closure and hazard map/);assert.match(html,/https:\/\/washoecounty\.gov\/em\/regional-alerts\/index\.php/)}else assert.doesNotMatch(html,/Washoe County emergency closure and hazard map/);
   if(douglas.includes(route)){assert.match(html,/Douglas County emergency closure and hazard map/);assert.match(html,/https:\/\/perimetermap\.com\/douglas/);assert.match(html,/Only updated during active county emergencies/);assert.match(html,/douglascountynv\.gov\/cms\/One\.aspx/)}else assert.doesNotMatch(html,/Douglas County emergency closure and hazard map/);
   assert.match(html,/Supplemental local emergency reports only; not a complete road-condition or chain-control listing/);assert.match(html,/An empty map does not establish road clearance/);
  }
 }
 assert.equal(p.run('nvEmergencyMapMarkup(["not-a-route"])'),'');
 const html=p.run(`(()=>{const root={};renderNevadaGroups({retrievedAt:new Date().toISOString(),groups:[{route:'SR-431',segments:[],unavailable:true},{route:'US-50',segments:[],unavailable:true}]},root);return root.innerHTML})()`);
 assert.match(html,/Washoe County emergency closure and hazard map/);
 assert.match(html,/Douglas County emergency closure and hazard map/);
 assert.match(html,/Current restrictions are unknown/);
 assert.doesNotMatch(html,/Emergency map verified|all roads clear/i);
});

test('a Nevada refusal survives a fresh worker, including hourly signs and map requests, until the persisted deadline',async()=>{
 const {createNVPublicCooldown,fetchHourlyRoadSigns}=await import('../worker/road-evidence.js');
 const db=database(),lists=[],independent=[];let clock=now,accept=false;
 const read=async url=>{
  const u=new URL(url);
  if(u.hostname==='www.nvroads.com'||u.hostname==='prod-nv.ibi511.com'){
   lists.push(u.pathname);
   if(!accept){const error=Error('Source returned 429');error.retryAfter='7200';throw error}
   return {recordsFiltered:0,data:[]};
  }
  independent.push(u.pathname);return {features:[]};
 };
 const first=await fetchNVEvidence(read,db,clock,null,read,createNVPublicCooldown(()=>clock,1));
 assert.equal(first.coverage.publicLists.pauseStorage,'available');
 assert.equal(lists.length,1);
 const denied=first.coverage.publicLists.accessBlocked;
 assert.equal(denied.retryAt,new Date(now+7200000).toISOString());
 clock+=60000;
 const restarted=await fetchNVEvidence(read,db,clock,null,read,createNVPublicCooldown(()=>clock,1));
 const signs=await fetchHourlyRoadSigns(read,()=>clock,createNVPublicCooldown(()=>clock,1),db);
 assert.equal(lists.length,1);assert.equal(restarted.coverage.publicLists.requests,0);
 assert.deepEqual(restarted.coverage.publicLists.accessBlocked,denied);
 assert.ok(signs.every(g=>g.unavailable&&g.attempts===0&&g.accessBlocked.retryAt===denied.retryAt));
 assert.ok(independent.length>=2);
 accept=true;clock=Date.parse(denied.retryAt);
 const after=await fetchHourlyRoadSigns(read,()=>clock,createNVPublicCooldown(()=>clock,1),db);
 assert.equal(lists.length,10);assert.ok(after.every(g=>!g.unavailable&&!g.accessBlocked));
});
test('independently queued Nevada refusals only extend the persisted deadline and retain the first actual refusal clock',async()=>{
 const {createNVPublicCooldown,fetchHourlyRoadSigns}=await import('../worker/road-evidence.js');
 const db=database();let clock=now,entered=0;
 let bothStarted;const started=new Promise(r=>{bothStarted=r});
 let releaseA,releaseB;const gateA=new Promise(r=>{releaseA=r}),gateB=new Promise(r=>{releaseB=r});
 const read=(gate,status,delay)=>async()=>{
  if(++entered===2)bothStarted();
  await gate;
  const e=Error('Source returned '+status);e.retryAfter=delay;throw e;
 };
 const a=fetchHourlyRoadSigns(read(gateA,403,'1800'),()=>clock,createNVPublicCooldown(()=>clock,1),db);
 const b=fetchHourlyRoadSigns(read(gateB,429,'7200'),()=>clock,createNVPublicCooldown(()=>clock,1),db);
 await started;releaseA();await a;clock+=1000;releaseB();await b;
 assert.equal(entered,2);
 const stored=JSON.parse(db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key='source-pause:nevada-511-v1'").get().payload);
 assert.equal(stored.httpStatus,403);assert.equal(stored.checkedAt,new Date(now).toISOString());
 assert.equal(stored.retryAt,new Date(clock+7200000).toISOString());
 const after=await fetchHourlyRoadSigns(()=>{throw Error('must not make a provider request')},()=>clock,createNVPublicCooldown(()=>clock,1),db);
 assert.ok(after.every(g=>g.attempts===0&&g.accessBlocked.retryAt===stored.retryAt));
});
test('fresh pavement worker guards honor durable Caltrans, IEM and MADIS pauses independently',async()=>{
 const db=database();let clock=now,accept=false,denyMADIS=false;
 const calls={direct:0,iem:0,madis:0};
 const header='station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text';
 const refuse=(status,delay)=>{const e=Error('Source returned '+status);e.retryAfter=delay;throw e};
 const json=async url=>{
  if(url.includes('cwwp2.dot.ca.gov')){calls.direct++;if(!accept)refuse(403,'1800');throw Error('direct unavailable')}
  if(url.includes('/api/1/currents.json')){calls.iem++;if(!accept)refuse(429,'7200');return {data:[]}}
  throw Error('unexpected source');
 };
 const txt=async url=>{
  if(url.includes('cwwp2.dot.ca.gov'))return json(url);
  if(url.includes('/cgi-bin/request/rwis.py')){calls.iem++;if(!accept)refuse(429,'7200');return header}
  if(url.includes('madis-data')){calls.madis++;if(denyMADIS)refuse(451,'0');return madisHTML(madisRow('CD043','12/29/2026','02:01'))}
  throw Error('unexpected source');
 };
 const sweep=()=>fetchRoadPavement(json,txt,db,clock,CA_PAVEMENT_ROSTER,createPavementSourceCooldown(()=>clock));
 const first=await sweep();const before={...calls};
 assert.deepEqual(first.pauseStorage,{direct:'available',iem:'available',madis:'available'});
 assert.equal(first.directSourceAccess.httpStatus,403);assert.equal(first.madis.unavailable,false);
 clock+=60000;denyMADIS=true;
 const second=await sweep();
 assert.equal(calls.direct,before.direct);assert.equal(calls.iem,before.iem);assert.equal(calls.madis,before.madis+1);
 assert.deepEqual(second.directSourceAccess,first.directSourceAccess);
 assert.ok(second.currentMirror.checks.every(c=>c.requested===false&&c.httpStatus===429));
 assert.ok(second.backup.checks.every(c=>c.requested===false&&c.httpStatus===429));
 assert.equal(second.madis.checks[0].httpStatus,451);
 clock=now+1800000;accept=true;
 const third=await sweep();
 assert.ok(calls.direct>before.direct);assert.equal(calls.iem,before.iem);assert.equal(calls.madis,before.madis+1);
 assert.equal(third.directSourceAccess,null);assert.equal(third.madis.checks[0].requested,false);
 clock=now+7200000;const fourth=await sweep();
 assert.ok(calls.iem>before.iem);assert.equal(calls.madis,before.madis+1);
 assert.equal(fourth.currentMirror.unavailable,false);assert.equal(fourth.backup.unavailable,false);
 assert.equal(fourth.coverage.current,0);
});
test('storage outage keeps in-memory refusals without claiming persistence',async()=>{
 const {createNVPublicCooldown}=await import('../worker/road-evidence.js');
 const db=database(),unreadable={prepare(){throw Error('DB unavailable')}},guard=createNVPublicCooldown(()=>now,1);let requests=0;
 const read=async url=>{if(new URL(url).pathname.startsWith('/List/GetData/')){requests++;throw Error('HTTP 403')}return {features:[]}};
 const first=await fetchNVEvidence(read,db,now,null,null,guard);
 const second=await fetchNVEvidence(read,unreadable,now,null,null,guard);
 assert.equal(requests,1);
 assert.equal(first.coverage.publicLists.pauseStorage,'available');
 assert.equal(second.coverage.publicLists.pauseStorage,'unverified');
 assert.equal(second.coverage.publicLists.accessBlocked.httpStatus,403);
});

test('unreadable or malformed durable Nevada pause defers every public list and sign without claiming a refusal',async()=>{
 const {createNVPublicCooldown,fetchHourlyRoadSigns,hourlyRoadSigns}=await import('../worker/road-evidence.js');
 const badDB=database(),stamp=new Date(now).toISOString();
 // A correctly shaped timestamp but the wrong host does not prove permission to read.
 badDB.sql.prepare("INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)").run('source-pause:nevada-511-v1',JSON.stringify({httpStatus:403,checkedAt:stamp,retryAt:new Date(now+3600000).toISOString(),host:'other.invalid',name:'traffic',query:''}),stamp);
 for(const db of [{prepare(){throw Error('DB unavailable')}},badDB]){
  let publicCalls=0,independent=0;
  const read=async url=>{if(['www.nvroads.com','prod-nv.ibi511.com'].includes(new URL(url).hostname)){publicCalls++;throw Error('must not read public lists')} independent++;return {features:[]}};
  const guard=()=>createNVPublicCooldown(()=>now,1);
  const result=await fetchNVEvidence(read,db,now,null,read,guard());
  const signs=await fetchHourlyRoadSigns(read,()=>now,guard(),db);
  assert.equal(publicCalls,0);assert.ok(independent>0);
  assert.equal(result.coverage.publicLists.pauseStorage,'unverified');
  assert.equal(result.coverage.publicLists.accessBlocked,null);
  assert.equal(result.coverage.publicLists.requests,0);
  assert.ok(result.coverage.publicLists.checks.every(c=>c.requests===0&&c.state==='provider-pause-unverified'));
  assert.ok(result.groups.every(g=>g.publicListPauseUnverified===true&&!g.publicListAccess));
  assert.ok(signs.every(g=>g.attempts===0&&g.pauseStateUnverified===true&&!g.accessBlocked));
  assert.ok(hourlyRoadSigns(signs,stamp).every(g=>g.pauseStateUnverified===true&&!g.accessBlocked));
 }
});
test('invalid IEM pause inhibits archive and mirror but not separate Caltrans and MADIS; next sweep recovers',async()=>{
 const db=database(),stamp=new Date(now).toISOString();
 db.sql.prepare("INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)").run('source-pause:iem-rwis-v1',JSON.stringify({httpStatus:429,checkedAt:stamp,retryAt:new Date(now+1000).toISOString(),url:'https://mesonet.agron.iastate.edu/api/1/currents.json'}),stamp);
 const counts={direct:0,iem:0,madis:0};
 const json=async u=>{if(u.includes('mesonet')){counts.iem++;return {data:[]}}counts.direct++;throw Error('unavailable')};
 const txt=async u=>{if(u.includes('madis-data')){counts.madis++;return madisHTML(madisRow())}if(u.includes('mesonet')){counts.iem++;return 'station,obtime,tmpf,tfs0,tfs0_text,tfs1,tfs1_text,tfs2,tfs2_text,tfs3,tfs3_text'}return json(u)};
 const run=()=>fetchRoadPavement(json,txt,db,now,CA_PAVEMENT_ROSTER,createPavementSourceCooldown(()=>now));
 const first=await run();
 assert.ok(counts.direct>0);assert.ok(counts.madis>0);assert.equal(counts.iem,0);
 assert.deepEqual(first.pauseStorage,{direct:'available',iem:'unverified',madis:'available'});
 for(const group of [first.backup,first.currentMirror])assert.ok(group.checks.every(c=>c.state==='provider-pause-unverified'&&c.requested===false&&!c.httpStatus));
 db.sql.prepare("DELETE FROM evidence_cache WHERE cache_key=?").run('source-pause:iem-rwis-v1');
 const second=await run();assert.ok(counts.iem>0);assert.equal(second.pauseStorage.iem,'available');
});
test('browser defers independent IEM recovery when shared pause is unknown; explains the state without HTTP denial',async()=>{
 const p=page();
 p.run('window.sample={pauseStorage:{iem:"unverified"},retrievedAt:new Date().toISOString(),backup:{unavailable:true,rows:[],checks:[{state:"provider-pause-unverified",requested:false}]},currentMirror:{unavailable:true,rows:[]}};window.reads=0;window.tahoePublicCopy=false');
 await p.run('recoverStationArchive(window.sample,()=>{window.reads++})');
 await p.run('recoverCurrentMirror(window.sample,()=>{window.reads++})');
 assert.equal(p.run('window.reads'),0);
 assert.match(p.run('alternatePavementStatus(window.sample.backup)'),/pause state could not be verified/);
 assert.match(p.run('nvPublicAccessText(null,true)'),/reads were deferred/);
 assert.doesNotMatch(p.run('nvPublicAccessText(null,true)'),/HTTP/);
});

test('malformed Nevada incident inventory cannot certify a checked-empty route while valid neighboring incidents remain visible',async t=>{
 t.mock.method(Date,'now',()=>now);
 const unknown={...crash,DT_RowId:'346101',roadwayName:'SR-431',locationDescription:'',laneDescription:'All Lanes Closed',isFullClosure:true};
 const badId={...crash,DT_RowId:'bad-identity',roadwayName:'SR-28',locationDescription:'Incline Village'};
 const outside={...crash,DT_RowId:'346102',roadwayName:'I-80',locationDescription:'Wadsworth'};
 const newPlace={...crash,DT_RowId:'346103',roadwayName:'US-50',locationDescription:'Unrecognized milepost'};
 const data=await fetchNVEvidence(mock([road],[crash,unknown,badId,outside,newPlace],[]),null,now);
 const group=id=>data.groups.find(g=>g.route===id);
 assert.equal(data.coverage.incidents.unavailable,false);
 assert.equal(data.coverage.incidents.inventoryComplete,false);
 assert.equal(data.coverage.incidents.inventoryRejected,3);
 assert.equal(data.coverage.incidents.unscopedRejected,0);
 assert.equal(data.coverage.incidents.current,1);
 for(const r of ['SR-431','SR-28','US-50']){assert.equal(group(r).incidentInventoryRejected,1);assert.equal(group(r).incidents.length,0)}
 assert.equal(group('I-80').incidentInventoryRejected,0);
 assert.equal(group('I-580').incidentInventoryRejected,0);
 assert.equal(group('I-580').incidents[0].id,crash.DT_RowId);
 const snap=roadSnapshot([],{}, {},data).roads;
 for(const r of ['SR-431','SR-28','US-50']){
  const evidence=snap.find(x=>x.id==='nv:'+r).evidence;
  assert.equal(evidence.incidentCovered,false);assert.equal(evidence.incidentListingChecked,true);
  assert.equal(evidence.incidentInventoryRejected,1);assert.deepEqual(evidence.incidentIds,[]);
  assert.deepEqual(evidence.nvTripCheck.directions,[]);
 }
 assert.equal(snap.find(x=>x.id==='nv:I-580').evidence.incidentCovered,true);
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const markup=p.run('nvEvidenceMarkup('+JSON.stringify(group('SR-431'))+',false)');
 assert.match(markup,/Traffic coverage incomplete: 1 published row/);
 assert.doesNotMatch(markup,/No recently updated traffic events returned/);
 assert.match(p.run('nvScopeLabel('+JSON.stringify(group('SR-431'))+',false)'),/could not be identified or scoped/);
 assert.match(p.run('nvEvidenceMarkup('+JSON.stringify(group('I-580'))+',false)'),/2 Right Lanes Closed/);
 p.run('supplementalState.nevada={data:'+JSON.stringify(data)+'}');
 assert.match(p.run("nvTripIncidentsMarkup(['SR-431'],true)"),/Traffic coverage incomplete/);
 assert.match(p.run('nvTrafficMapSummary(supplementalState.nevada)'),/3 unclassified traffic rows/);
});
test('missing Nevada event roadway is an unscoped gap across seven groups, not seven new events or a confirmed blockage',async t=>{
 t.mock.method(Date,'now',()=>now);
 const absent={...crash,DT_RowId:'346104',roadwayName:null,isFullClosure:true,laneDescription:'All Lanes Closed'};
 const hidden={...absent,DT_RowId:'346105',showOnMap:false};
 const expired={...absent,DT_RowId:'346106',endDate:'12/28/26, 6:01 PM'};
 const otherState={...absent,DT_RowId:'346107',state:'California'};
 const data=await fetchNVEvidence(mock([road],[absent,hidden,expired,otherState],[]),null,now);
 assert.equal(data.coverage.incidents.inventoryRejected,1);
 assert.equal(data.coverage.incidents.unscopedRejected,1);
 assert.equal(data.coverage.incidents.current,0);
 assert.ok([...data.groups,data.approach88].every(g=>g.incidentInventoryRejected===1&&!g.incidents.length));
 const p=page({now:new Date(now).toISOString()});await p.settle();
 p.run('supplementalState.nevada={data:'+JSON.stringify(data)+'}');
 const map=p.run('nvTrafficMapSummary(supplementalState.nevada)');
 assert.match(map,/1 unclassified traffic row · incomplete/);assert.doesNotMatch(map,/7 unclassified/);
 const snap=roadSnapshot([],{}, {},data);
 assert.ok(snap.roads.filter(r=>r.id.startsWith('nv:')).every(r=>r.evidence.incidentCovered===false&&!r.evidence.incidentIds.length));
 assert.equal(snap.coverage.approach88.incidentsVerified,false);
 const valid=await fetchNVEvidence(mock([road],[],[]),null,now);
 assert.equal(valid.coverage.incidents.inventoryComplete,true);assert.equal(valid.coverage.incidents.inventoryRejected,0);
 assert.ok([...valid.groups,valid.approach88].every(g=>g.incidentInventoryRejected===0));
});

test('months-old provider rollback retains both station clocks and withholds older current mirror on worker and browser',async()=>{
 const {currentProbes}=await import('../worker/road-evidence.js'),db=database(),r=CA_PAVEMENT_ROSTER.find(x=>x.stationId==='CD043');
 await fetchRoadPavement(fail,rwisRead(riverton('18:04:00','2')),db,now+60000);
 const rolled=await fetchRoadPavement(fail,rwisRead(riverton('11:56:03','2','2026-05-19')),db,now+120000),p=rolled.points.find(x=>x.stationId==='CD043');
 assert.equal(rolled.coverage.current,0);assert.equal(p.reason,'superseded observation');assert.equal(p.sourceRollback.returnedAt,p.observedAt);assert.equal(p.sourceRollback.retainedAt,'2026-12-29T02:04:00.000Z');assert.equal(p.previous.observedAt,p.sourceRollback.retainedAt);assert.deepEqual(p.conditions,[]);assert.deepEqual(p.surfaceF,[]);
 const mirror={data:[{station:'CD043',network:'CA_RWIS',state:'CA',lat:r.lat,lon:r.lon,utc_valid:'2026-12-29T02:03:00Z',tsf0:35.1,scond0:'Wet'}]};
 const worker=currentProbes(mirror,rolled.points,now+120000)[0];assert.equal(worker.samples.length,0);assert.match(worker.reason,/newer direct observation/);
 const ui=page({now:new Date(now+120000).toISOString()});await ui.settle();const browser=ui.run('browserCurrentProbes('+JSON.stringify(mirror)+','+JSON.stringify(rolled.points)+','+(now+120000)+')');assert.equal(browser[0].samples.length,0);
 const summary=ui.run('pavementGapSummary('+JSON.stringify(rolled)+')');assert.equal(summary['older observation returned'],1);
 const fresh=await fetchRoadPavement(fail,rwisRead(riverton('18:07:00','2')),db,now+180000);assert.equal(fresh.coverage.current,1);
});

test('pavement rollback canonicalizes duplicate legacy station history and retains latest hardware clock independently',async()=>{
 const db=database(),r=CA_PAVEMENT_ROSTER.find(x=>x.stationId==='CD043');
 const first=await fetchRoadPavement(fail,rwisRead(riverton('18:04:00','2')),db,now+60000),point=first.points.find(x=>x.stationId==='CD043');
 const saved={...point,key:'legacy-riverton',observedAt:'2026-12-28T12:00:00.000Z'};
 const key='pavement:stations',persist=async rows=>db.prepare('UPDATE evidence_cache SET payload=? WHERE cache_key=?').bind(JSON.stringify(rows),key).run();
 await persist([saved,point]);
 const rolled=await fetchRoadPavement(fail,rwisRead(riverton('11:56:03','2','2026-05-19')),db,now+120000),p=rolled.points.find(x=>x.stationId==='CD043');
 assert.equal(p.reason,'superseded observation');assert.equal(p.sourceRollback.retainedAt,point.observedAt);assert.equal(p.previous.observedAt,point.observedAt);assert.equal(rolled.coverage.current,0);
 await persist([saved]);
 const next=await fetchRoadPavement(fail,rwisRead(riverton('18:03:00','2')),db,now+180000),q=next.points.find(x=>x.stationId==='CD043');
 assert.equal(q.reason,'superseded observation');assert.equal(q.sourceRollback.retainedAt,point.observedAt);assert.equal(q.previous.observedAt,saved.observedAt);assert.equal(next.coverage.current,0);
 assert.deepEqual(q.surfaceF,[]);assert.deepEqual(q.conditions,[]);
 const ui=page({now:new Date(now+180000).toISOString()});await ui.settle();
 ui.run('geoMap.pavement='+JSON.stringify(next)+';renderPavementEvidence()');
 assert.match(ui.elements.get('pavementEvidence').innerHTML,/Newer retained direct evidence/);
});
