import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {captureStormForecastSkill,stormSkillForecastRows,matchStormGauge,readStormForecastSkill} from '../worker/storm-accuracy.js';
import {stormRoadsVerified,stormWindowEligible,normalizeStormTripWatch,stormTripSnapshot,stormTripChange,stormRoutes,stormRouteScreen,stormTripTiming,stormPairRoute,stormWatchRoute,stormClosureContext,stormClosureScreen} from '../worker/storm-trip-monitor.js';
import {page,plain} from './page-harness.mjs';
import {parseTravelTimes} from '../worker/travel-times.js';
const now=Date.parse('2026-12-31T20:00:00Z'),hour=3600000,stamp=t=>new Date(t).toISOString();
const verifiedLaneFeed=(t=now,rows=[])=>({retrievedAt:stamp(t),districts:[3,4,10].map(district=>({district,current:true,issuedAt:stamp(t),unknown:0})),rows});
const point=(t=now)=>({name:'Vacaville',lat:38.3566,lon:-121.9877,elevationFt:100,issuedAt:stamp(t-10000),gridIssuedAt:stamp(t-10000),hours:Array.from({length:72},(_,n)=>({start:t+n*hour,end:t+(n+1)*hour,precipChance:50,precipAmountIn:.1}))});
const gauge=(t,amount,options={})=>({geometry:{coordinates:[-121.9877,38.3566]},properties:{station:'https://api.weather.gov/stations/KVCB',timestamp:stamp(t),elevation:{unitCode:'wmoUnit:ft',value:100},precipitationLastHour:{unitCode:'wmoUnit:mm',value:amount,qualityControl:'V'},...options}});
test('prospective forecast skill freezes pre-valid predictions and retains usable gauge evidence without scoring unproven intervals',async()=>{
 const db=database(),p=point();const first=stormSkillForecastRows(p,now);assert.equal(first.length,6);
 await captureStormForecastSkill(db,p,async()=>{throw Error('no read expected')},now);
 await captureStormForecastSkill(db,{...p,hours:p.hours.map(h=>({...h,precipChance:99}))},async()=>({features:[]}),now+1000);
 const pred=db.sql.prepare("SELECT * FROM storm_forecast_skill WHERE station='KVCB' AND lead=1 AND valid_start=?").get(now+hour);
 assert.equal(pred.pop,.5);assert.ok(pred.captured<pred.valid_start);
 await captureStormForecastSkill(db,{...p,unavailable:true},async url=>{assert.match(url,/stations\/KVCB\/observations/);return {features:[gauge(now+2*hour,2.54)]}},now+2*hour+11*60000);
 const report=await readStormForecastSkill(db,now+2*hour+11*60000),lead=report.leads.find(r=>r.lead===1);
 assert.equal(report.state,'observations-unqualified');assert.equal(lead.matched,1);assert.equal(lead.approximateMatched,1);assert.equal(lead.exactMatched,0);assert.equal(lead.brier,null);assert.equal(lead.mae,null);assert.equal(report.calibration.length,0);assert.equal(report.matchedRecords[0].scoreEligible,false);
});
test('gauge matcher rejects missing, wrong station/height/time, non-QC and contradictory readings; confirmed zero is valid',()=>{
 const p={station:'KVCB',lat:38.3566,lon:-121.9877,elevation:100,valid_end:now};
 assert.equal(matchStormGauge([gauge(now,null)],p),null);
 assert.equal(matchStormGauge([gauge(now,2,{station:'https://api.weather.gov/stations/KABC'})],p),null);
 assert.equal(matchStormGauge([gauge(now,2,{elevation:{unitCode:'wmoUnit:ft',value:900}})],p),null);
 assert.equal(matchStormGauge([gauge(now+11*60000,2)],p),null);
 assert.equal(matchStormGauge([gauge(now,2,{precipitationLastHour:{unitCode:'wmoUnit:mm',value:2,qualityControl:'X'}})],p),null);
 assert.equal(matchStormGauge([gauge(now,2),gauge(now,4)],p),null);
 assert.equal(matchStormGauge([gauge(now,0)],p).amount,0);
});
test('same-issued forecast conflict withdraws historical probability and missing observation does not become dry',async()=>{
 const db=database(),p=point();await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
 await captureStormForecastSkill(db,{...p,comparison:{hourlyConflict:true}},async()=>({features:[]}),now+hour);
 const a=await readStormForecastSkill(db,now+hour);assert.equal(a.leads[0].disputed,1);assert.equal(a.leads[0].matched,0);assert.equal(a.leads[0].brier,null);
});
const route=stormRoutes.north;
const forecast=(at,rain=false)=>route.names.map(name=>({name,issuedAt:stamp(at-10000),gridIssuedAt:stamp(at-10000),gridElevationDifferenceFt:0,roadElevationFt:name==='Donner Summit'?7239:null,elevationFt:1000,warnings:[],hours:Array.from({length:36},(_,i)=>({start:at-hour+i*hour,end:at+i*hour,forecast:rain?'Rain':'Cloudy',temperatureF:50,precipChance:rain?80:10,gustMph:10,snowLevelFt:10000,daylight:true}))}));
const roadRow=road=>({road,status:road.startsWith('return:')?'report':'clear',report:'No restrictions',observed:stamp(now),bulletin:{checkedAt:stamp(now),publishedAt:stamp(now),tripCheck:{directions:['east','west','north','south'],oldestPoint:stamp(now),chpAt:stamp(now)}}});
const roads=['return:80','80','89'].map(roadRow);
test('server trip matches browser model; improved windows require verified road and forecast coverage',()=>{
 const w=normalizeStormTripWatch({route:'north',direction:'east',duration:220,horizon:6,expires:now+6*hour},now);
 const points=forecast(now,true),old=stormTripSnapshot(w,{'storm-trip':{points,laneClosures:verifiedLaneFeed(now)},roads},now),next=stormTripSnapshot(w,{'storm-trip':{points:forecast(now),laneClosures:verifiedLaneFeed(now)},roads},now);
 assert.equal(old.eligible,true);assert.equal(next.eligible,true);assert.ok(old.wet-next.wet>=15);assert.match(stormTripChange(w,old,next,now).body,/Forecast window improved/);
 assert.equal(stormTripChange(w,old,{...next,roadsVerified:false},now),null);
 assert.equal(stormTripSnapshot(w,{'storm-trip':{points:points.slice(1)},roads},now),null);
 assert.equal(stormTripChange(w,old,next,w.expires),null);
 assert.equal(normalizeStormTripWatch({...w,expires:now-1},now),null);
 const p=page({now:stamp(now)}),backend=stormRouteScreen(route,points,now+hour,220,'east',now),front=plain(p.run('stormRouteScreen(stormRoutes.north,'+JSON.stringify(points)+','+(now+hour)+',220,"east",Date.now())'));
 assert.deepEqual(plain(backend),front);
});
test('official Caltrans parsed directional segment refines only its exact route edges and leaves total unchanged',()=>{
 const model=route,endpoint=(p,name,coord,road,county,dir)=>({[p+'District']:'3',[p+'LocationName']:name,[p+'Latitude']:String(coord[0]),[p+'Longitude']:String(coord[1]),[p+'Direction']:dir,[p+'County']:county,[p+'Route']:road});
 const raw=(a,b,road,county,dir='East',m=model)=>({data:[{tt:{index:'official-segment',recordTimestamp:{recordEpoch:String(now/1000)},location:{trafficFlowDirection:dir,begin:endpoint('begin',m.names[a],m.coords[a],road,county,dir),end:endpoint('end',m.names[b],m.coords[b],road,county,dir)},traveltime:{traveltimeTimestamp:{traveltimeEpoch:String(now/1000)},calculatedTraveltime:'40'}}}]});
 const feed=parseTravelTimes(raw(7,8,'I-80','Placer'),now,now),t=feed.rows[0];
 assert.equal(t.road,'I-80');assert.equal(t.state,'reported');
 const r=stormTripTiming(model,feed,'east',220,now),opposite=stormTripTiming(model,feed,'west',220,now);
 assert.equal(r.used.length,1);assert.ok(Math.abs((r.route.fractions[8]-r.route.fractions[7])*220-40)<.001);assert.equal(r.route.fractions.at(-1),1);assert.equal(opposite.used.length,0);
 const p=page({now:stamp(now)}),front=(f,d='east')=>plain(p.run('stormTripTiming(stormRoutes.north,'+JSON.stringify(f)+','+JSON.stringify(d)+',220,Date.now())'));
 assert.deepEqual(plain(r),front(feed));
 const west=parseTravelTimes(raw(8,7,'I-80','Placer','West'),now,now);
 assert.equal(stormTripTiming(model,west,'west',220,now).used.length,1);assert.deepEqual(plain(stormTripTiming(model,west,'west',220,now)),front(west,'west'));
 for(const bad of [{...feed,checkedAt:stamp(now-hour)},{...feed,rows:[{...t,issuedAt:stamp(now-hour)}]},{...feed,rows:[{...t,road:'80'}]},{...feed,rows:[{...t,state:'disputed'}]},{...feed,rows:[{...t,road:'US-50'}]},{...feed,rows:[{...t,coordinates:[...model.coords[9],...model.coords[11]]}]}]){
  assert.equal(stormTripTiming(model,bad,'east',220,now).used.length,0);assert.equal(front(bad).used.length,0);
 }
 // For a south preset, an I-80 duration may not extend through the US-50
 // connector even when both roads are present in the overall itinerary.
 const south=stormRoutes.south,cross={...feed,rows:[{...t,coordinates:[...south.coords[4],...south.coords[6]]}]};
 assert.equal(stormTripTiming(south,cross,'east',220,now).used.length,0);
 const fifty=parseTravelTimes(raw(6,7,'US-50','El Dorado','East',south),now,now),fiftyResult=stormTripTiming(south,fifty,'east',220,now);
 assert.equal(fifty.rows[0].road,'US-50');assert.equal(fiftyResult.used.length,1);
 assert.deepEqual(plain(fiftyResult),plain(p.run('stormTripTiming(stormRoutes.south,'+JSON.stringify(fifty)+',"east",220,Date.now())')));
 const paired=stormPairRoute('Truckee','Vallejo').route;
 assert.equal(stormTripTiming(paired,west,'east',220,now).used.length,1);
});
test('local radar verification records false dry only from a matched later echo; unknown is abstention',()=>{
 const p=page({now:stamp(now)});const r=plain(p.run(`(()=>{const s={pending:[{issued:Date.now()-15*60000,target:Date.now(),lead:15,state:'no-echo'},{issued:Date.now()-30*60000,target:Date.now(),lead:30,state:'mixed'}],stats:{},lastIssue:null};const mask=new Uint8Array(256*256).fill(1);stormLocalSkillUpdate(s,[{at:Date.now(),mask}],256,256,{x:120,y:120});return s.stats})()`));
 assert.equal(r[15].falseDry,1);assert.equal(r[15].matched,1);assert.equal(r[30].abstained,1);assert.equal(r[30].matched,0);
});

test('public radar decoder accepts bounded RGBA and rejects unknown formats',async()=>{
 const {publicRadarDecodePNG}=await import('../worker/storm-radar-monitor.js');
 const {deflateSync}=await import('node:zlib');
 const raw=Buffer.alloc(1025*256);raw[4]=255;
 const chunk=(type,data)=>{const head=Buffer.alloc(8);head.writeUInt32BE(data.length);head.write(type,4);return Buffer.concat([head,data,Buffer.alloc(4)])};
 const h=Buffer.alloc(13);h.writeUInt32BE(256);h.writeUInt32BE(256,4);h[8]=8;h[9]=6;
 const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
 const r=await publicRadarDecodePNG(png);assert.equal(r.mask[0],1);assert.equal(r.mask[1],0);assert.equal(r.transparent,true);
 await assert.rejects(publicRadarDecodePNG(png.subarray(0,30)));
 const malformed=Buffer.from(png);malformed[25]=2;await assert.rejects(publicRadarDecodePNG(malformed));
});
test('public rain watch rejects old imagery, expired watches and overlapping repeat windows',async()=>{
 const {normalizeRainWatch,rainWatchSnapshot,rainWatchChange}=await import('../worker/storm-radar-monitor.js');
 const w=normalizeRainWatch({kind:'rain-break',area:'vallejo',expires:now+hour,lat:38.1234},now);
 assert.equal(w.lat,undefined);
 const f={'rain-break':{at:now-60000,windows:[{start:now+600000,end:now+1800000,minutes:20}]}};
 const a=rainWatchSnapshot(w,f,now);assert.ok(a.window);assert.match(rainWatchChange(w,null,a,now).body,/not your exact address/);
 assert.equal(rainWatchChange(w,a,a,now),null);
 assert.equal(rainWatchSnapshot(w,{'rain-break':{...f['rain-break'],at:now-13*60000}},now),null);
 assert.equal(rainWatchSnapshot(w,f,now+hour),null);
 assert.throws(()=>normalizeRainWatch({...w,area:'private'},now));
});
test('server and browser share every supported directed endpoint pair; arbitrary addresses cannot become watches',()=>{
 const p=page({now:stamp(now)});
 const front=plain(p.run('stormEndpointNames.flatMap(a=>stormEndpointNames.filter(b=>a!==b).map(b=>[a,b,stormPairRoute(a,b)]))'));
 assert.equal(front.length,37*36);
 for(const [a,b,selection] of front){
  assert.deepEqual(selection,plain(stormPairRoute(a,b)));
  if(!selection.route.pair)continue;
  const w=normalizeStormTripWatch({route:'pair:'+a+'|'+b,direction:'east',duration:30,horizon:6,expires:now+6*hour},now);
  assert.deepEqual(plain(stormWatchRoute(w.route,w.direction)),selection.route);
 }
 assert.throws(()=>normalizeStormTripWatch({route:'pair:Private address|Reno',direction:'east',duration:30,horizon:6,expires:now+hour},now),/Invalid/);
});
test('pair watch does not notify with a missing Nevada road record',()=>{
 const route=stormPairRoute('Reno','Carson City').route;
 const w=normalizeStormTripWatch({route:'pair:Reno|Carson City',direction:'east',duration:45,horizon:6,expires:now+6*hour},now);
 const points=route.names.map(name=>({...forecast(now)[0],name}));
 const next=stormTripSnapshot(w,{'storm-trip':{points,laneClosures:verifiedLaneFeed(now)},roads:[]},now);
 assert.notEqual(next,null);assert.equal(next.roadsVerified,false);
 assert.equal(stormTripChange(w,{eligible:false},next,now),null);
});

test('due gauge verification runs without a new forecast and retries unavailable sources fairly',async()=>{
 const {verifyDueStormForecastSkill}=await import('../worker/storm-accuracy.js');
 const db=database();await captureStormForecastSkill(db,point(),async()=>({features:[]}),now);
 const later=now+2*hour+11*60000;
 const a=await verifyDueStormForecastSkill(db,async()=>{throw Error('offline')},later);
 assert.equal(a.state,'source-unavailable');assert.equal(a.due,1);
 assert.equal((await verifyDueStormForecastSkill(db,async()=>{throw Error('too early')},later+60000)).state,'not-due');
 const b=await verifyDueStormForecastSkill(db,async()=>({features:[gauge(now+2*hour,2.54)]}),later+13*60000);
 assert.equal(b.state,'matched');assert.equal(b.matched,1);
 const d=await readStormForecastSkill(db,later+13*60000);assert.equal(d.state,'observations-unqualified');assert.equal(d.stationChecks[0].state,'matched');assert.equal(d.leads[0].pending,0);
 assert.equal(matchStormGauge([{...gauge(now,2.54),geometry:{coordinates:[]}}],{station:'KVCB',valid_end:now,lat:38.3566,lon:-121.9877,elevation:100}),null);
});
test('public radar capture uses bounded live-source shape and archives abstention rather than dry guesses',async()=>{
 const {capturePublicRadarTiles:capturePublicRadar,readPublicRadarSkill}=await import('../worker/storm-radar-monitor.js'),{deflateSync}=await import('node:zlib');
 const raw=Buffer.alloc(1025*256),chunk=(type,data)=>{const head=Buffer.alloc(8);head.writeUInt32BE(data.length);head.write(type,4);return Buffer.concat([head,data,Buffer.alloc(4)])};
 const h=Buffer.alloc(13);h.writeUInt32BE(256);h.writeUInt32BE(256,4);h[8]=8;h[9]=6;
 const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
 const db=database(),fetcher=async(url,options)=>{assert.equal(options.redirect,'manual');assert.match(url,/mesonet1\.agron\.iastate\.edu/);return new Response(png,{headers:{'Content-Type':'image/png'}})};
 const result=await capturePublicRadar(db,async()=>({meta:{end_valid:stamp(now)}}),now+60000,fetcher);
 assert.equal(result.state,'abstained');assert.equal(result.windows.length,0);
 const rows=await readPublicRadarSkill(db,now);assert.equal(rows.length,5);assert.ok(rows.every(r=>r.abstained===1&&r.matched===0&&r.pending===0&&r.captured===r.matched+r.pending+r.abstained+r.missing));
 const fail=await capturePublicRadar(db,async()=>({meta:{end_valid:stamp(now)}}),now+60000,async()=>new Response('',{status:302}));assert.equal(fail.state,'tiles-unavailable');
});

test('radar health distinguishes an unavailable source from a no-motion forecast',async()=>{
 const {capturePublicRadarTiles:capturePublicRadar,readPublicRadarHealth}=await import('../worker/storm-radar-monitor.js');
 const db=database();assert.equal((await readPublicRadarHealth(db)).state,'not-yet-checked');
 await capturePublicRadar(db,async()=>{throw Error('offline')},now);
 assert.deepEqual({...await readPublicRadarHealth(db)},{checked:now,state:'metadata-unavailable',frame:null});
});

test('both watch modes require every leg including valley on all presets and filter weather hazards',()=>{
 const p=page({now:stamp(now)});
 assert.equal(p.run('stormRoadsVerified.toString()'),stormRoadsVerified.toString());
 assert.equal(p.run('stormWindowEligible.toString()'),stormWindowEligible.toString());
 const ok={state:'lower',totals:{snow:0,mixed:0},passTiming:{kind:'no-onset'},daylight:true};
 assert.equal(stormWindowEligible(ok,6),true);
 for(const hazard of [{alertsUnknown:1},{warningCount:1},{hazardCount:1},{passTiming:{kind:'unknown'}},{totals:{mixed:12}}])assert.equal(stormWindowEligible({...ok,...hazard},6),false);
 for(const direction of ['east','west'])for(const [key,ids] of Object.entries({north:['return:80','80','89'],kings:['return:80','80','267'],south:['return:80','return:50','50']})){
  const route=stormRoutes[key],rows=ids.map(roadRow);
  assert.ok(stormRoadsVerified(route,direction,rows,now));
  for(const id of ids){
   assert.equal(stormRoadsVerified(route,direction,rows.filter(r=>r.road!==id),now),false);
   for(const fault of [{status:'closure',report:'Closed at Fairfield'},{bulletin:undefined},{observed:stamp(now-hour)},{bulletin:{...roadRow(id).bulletin,publishedAt:stamp(now-hour)}}]){
    assert.equal(stormRoadsVerified(route,direction,rows.map(r=>r.road===id?{...r,...fault}:r),now),false);
   }
  }
 }
 const valley=stormPairRoute('Fairfield','Davis').route;
 assert.ok(stormRoadsVerified(valley,'east',[roadRow('return:80'),{...roadRow('80'),status:'closure'}],now));
 const badRoads=roads.map(r=>r.road==='return:80'?{...r,status:'closure',report:'Westbound traffic is closed at Fairfield'}:r);
 const w={route:'north',direction:'west',duration:180,horizon:6,expires:now+6*hour};
 const snap=stormTripSnapshot(w,{'storm-trip':{points:forecast(now),laneClosures:verifiedLaneFeed(now)},roads:badRoads},now);
 assert.equal(snap.eligible,true);assert.equal(snap.roadsVerified,false);
 assert.equal(stormTripChange(w,{eligible:false},snap,now),null);
});
test('directional CHP evidence survives monitor storage independently of WB-only notification text',async t=>{
 t.mock.timers.enable({apis:['Date'],now});
 const {scopedReturnReport}=await import('../worker/road-scope.js'),{roadSnapshot}=await import('../worker/road-snapshot.js'),{runMonitor,roadSnapshots}=await import('../worker/monitor.js');
 const DB=database(),iso=stamp(now),clear='No traffic restrictions are reported for this area.';
 const regional=['[IN THE SAN FRANCISCO BAY AREA - SOLANO CO]',clear,'[IN THE NORTHERN CALIFORNIA AREA & SIERRA NEVADA]',clear,'[BUSINESS 80 CAPITAL CITY FREEWAY]',clear].join('\n');
 const report=scopedReturnReport('80',regional);
 assert.equal(report.allRegionsChecked,true);
 assert.equal(scopedReturnReport('80',regional.replace(clear,'Is closed at Fairfield')).allRegionsChecked,undefined);
 assert.equal(scopedReturnReport('80',regional.slice(regional.indexOf('[BUSINESS'))).allRegionsChecked,undefined);
 assert.equal(scopedReturnReport('50','[IN THE SACRAMENTO VALLEY & THE LAKE TAHOE BASIN]\n'+clear).allRegionsChecked,true);
 const partial={retrievedAt:iso,incidents:[{id:'e',road:'80',scope:'return',direction:'EB'}],coverage:['SACC','GGCC'].map(center=>({center,status:'ok'}))};
 const snapshot=chp=>roadSnapshot([{id:'80',fetchedAt:iso,publishedAt:iso,status:'clear',report:clear,returnReport:report,source:'https://roads.dot.ca.gov/'}],{points:[],retrievedAt:iso},chp,{groups:[],retrievedAt:iso});
 await runMonitor({DB},async()=>snapshot(partial));
 const archive=await roadSnapshots({DB}),rows=archive.roads.map(r=>({...r,bulletin:archive.bulletinSources[r.road]}));
 const east=stormPairRoute('Fairfield','Davis').route,west=stormPairRoute('Davis','Fairfield').route;
 assert.equal(stormRoadsVerified(east,'east',rows,now),false);
 assert.equal(stormRoadsVerified(west,'east',rows,now),true);
 for(const changes of [{incidents:[{road:'80',scope:'return',direction:'unknown'}]},{coverage:[]}]){
  assert.deepEqual(snapshot({...partial,...changes}).roads.find(r=>r.id==='return:80').evidence.tripCheck.directions,[]);
 }
});

test('verification receipts distinguish future and due records, expose only public matched observations and withdraw QPF-only conflicts',async()=>{
 const db=database(),p=point();
 assert.equal((await readStormForecastSkill(null,now)).state,'unavailable');
 await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
 let r=await readStormForecastSkill(db,now);
 assert.equal(r.verification.captured,6);assert.equal(r.verification.due,0);assert.equal(r.verification.notYetDue,6);
 assert.equal(r.verification.nextEligibleAt,now+2*hour+600000);assert.equal(r.pendingExamples[0].eligible_at,r.verification.nextEligibleAt);
 const later=now+2*hour+600000;
 r=await readStormForecastSkill(db,later);assert.equal(r.verification.due,1);assert.equal(r.matchedRecords.length,0);
 await captureStormForecastSkill(db,{...p,unavailable:true},async()=>({features:[gauge(now+2*hour,0)]}),later);
 r=await readStormForecastSkill(db,later);assert.equal(r.verification.due,0);assert.equal(r.matchedRecords.length,1);
 assert.equal(r.matchedRecords[0].actual,0);assert.equal(r.matchedRecords[0].station,'KVCB');assert.ok(r.matchedRecords[0].captured<r.matchedRecords[0].valid_start);
 const only=database(),q={...p,hours:p.hours.map(h=>({...h,precipChance:null}))};
 await captureStormForecastSkill(only,q,async()=>({features:[]}),now);
 await captureStormForecastSkill(only,{...q,unavailable:true},async()=>({features:[gauge(now+2*hour,2.54)]}),later);
 assert.equal((await readStormForecastSkill(only,later)).matchedRecords.length,1);
 await captureStormForecastSkill(only,{...q,unavailable:true,comparison:{gridConflict:true}},async()=>({features:[]}),later+60000);
 r=await readStormForecastSkill(only,later+60000);assert.equal(r.matchedRecords.length,0);assert.equal(r.leads[0].disputed,1);assert.equal(r.leads[0].matched,0);
});

test('oldest pending receipts retain frozen issue, amount, probability and fixed point; one per public station',async()=>{
 const db=database(),p=point();
 await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
 const other={...point(),name:'Davis',lat:38.5315,lon:-121.7864,elevationFt:69};
 await captureStormForecastSkill(db,other,async()=>({features:[]}),now);
 await captureStormForecastSkill(db,{...p,issuedAt:stamp(now+500),gridIssuedAt:stamp(now+500),hours:p.hours.map(h=>({...h,precipChance:99,precipAmountIn:9}))},async()=>({features:[]}),now+1000);
 const r=await readStormForecastSkill(db,now+2*hour+600000),v=r.pendingExamples.find(x=>x.station==='KVCB');
 assert.equal(r.pendingExamples.length,2);assert.deepEqual(r.pendingExamples.map(x=>x.station),['KEDU','KVCB']);
 assert.deepEqual(Object.fromEntries(Object.entries(v)),{station:'KVCB',point:'Vacaville',valid_start:now+hour,valid_end:now+2*hour,lead:1,issued:now-10000,grid_issued:now-10000,captured:now,pop:.5,qpf:.1,lat:p.lat,lon:p.lon,elevation:p.elevationFt,eligible_at:now+2*hour+600000});
 // A private/unknown point at the same airport may never be published.
 db.sql.prepare("INSERT INTO storm_forecast_skill SELECT station,'Private place',valid_start+1,valid_end+1,lead,issued,grid_issued,captured,pop,qpf,lat,lon,elevation,actual,actual_at,match_km,match_ft,state FROM storm_forecast_skill WHERE station='KVCB' AND lead=1 LIMIT 1").run();
 const again=await readStormForecastSkill(db,now+2*hour+600000);
 assert.equal(again.verification.captured,r.verification.captured);assert.ok(!JSON.stringify(again).includes('Private place'));
});

test('gauge matcher rejects malformed frozen forecast location and validity rather than qualifying NaN distances',()=>{
 const p={station:'KVCB',lat:38.3566,lon:-121.9877,elevation:100,valid_end:now};
 for(const changes of [{lat:undefined},{lon:NaN},{elevation:null},{lat:91},{lon:-181},{valid_end:undefined},{station:'bogus'}])assert.equal(matchStormGauge([gauge(now,0)],{...p,...changes}),null);
 for(const changes of [{lat:91},{lon:-181},{elevationFt:NaN}])assert.deepEqual(stormSkillForecastRows({...point(),...changes},now),[]);
 assert.equal(matchStormGauge([gauge(now,0)],p).amount,0);
});

test('backlog probes older usable hours even when more than 96 newer pending rows have no measurement',async()=>{
 const db=database(),p=point(),{verifyDueStormForecastSkill}=await import('../worker/storm-accuracy.js');
 await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
 const insert=db.sql.prepare('INSERT OR IGNORE INTO storm_forecast_skill(station,point,valid_start,valid_end,lead,issued,grid_issued,captured,pop,qpf,lat,lon,elevation) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
 const later=now+30*hour;
 for(let i=3;i<=29;i++)for(const lead of [1,3,6,12,24,48])insert.run('KVCB','Vacaville',now+(i-1)*hour,now+i*hour,lead,now-10000,now-10000,now,.5,.1,p.lat,p.lon,p.elevationFt);
 const r=await verifyDueStormForecastSkill(db,async url=>{
  assert.equal(new URL(url).searchParams.get('start'),stamp(now+2*hour-600000));
  return {features:[gauge(now+2*hour,0)]};
 },later);
 assert.ok(r.due>96);assert.equal(r.matched,1);
 const v=await readStormForecastSkill(db,later);assert.equal(v.matchedRecords[0].valid_end,now+2*hour);assert.equal(v.matchedRecords[0].actual,0);
});

test('paged gauge results are matched only after complete same-station pages, never from truncated or off-host evidence',async()=>{
 const {verifyDueStormForecastSkill}=await import('../worker/storm-accuracy.js'),later=now+2*hour+600000,wait=13*60000;
 const db=database();await captureStormForecastSkill(db,point(),async()=>({features:[]}),now);
 let reads=0;
 const bad=await verifyDueStormForecastSkill(db,async()=>{reads++;return {features:[gauge(now+2*hour,0)],pagination:{next:'https://untrusted.example/stations/KVCB/observations'}}},later);
 assert.equal(bad.state,'source-incomplete');assert.equal(reads,1);assert.equal(bad.matched,0);
 reads=0;
 const conflict=await verifyDueStormForecastSkill(db,async()=>++reads===1?{features:[gauge(now+2*hour,0)],pagination:{next:'https://api.weather.gov/stations/KVCB/observations?cursor=page2'}}:{features:[gauge(now+2*hour,2.54)]},later+wait);
 assert.equal(reads,2);assert.equal(conflict.matched,0);assert.equal(conflict.state,'no-usable-observation');
 reads=0;
 const complete=await verifyDueStormForecastSkill(db,async()=>++reads===1?{features:[],pagination:{next:'https://api.weather.gov/stations/KVCB/observations?cursor=page2'}}:{features:[gauge(now+2*hour,0)]},later+2*wait);
 assert.equal(complete.matched,1);assert.equal((await readStormForecastSkill(db,later+2*wait)).matchedRecords[0].actual,0);
});

test('pending receipt UI shows frozen inputs, unknown values, due status and exact official gauge window',async()=>{
 const db=database();await captureStormForecastSkill(db,point(),async()=>({features:[]}),now);
 const at=now+2*hour+600000,r=await readStormForecastSkill(db,at);
 const browser=page({now:stamp(at)});
 // The page harness uses a fake response; no actual forecast evaluation is implied.
 browser.run('fetch=async()=>Response.json('+JSON.stringify(r)+')');
 await browser.run('stormLoadAccuracy()');
 const html=browser.elements.get('stormAccuracyResult').innerHTML;
 assert.match(html,/Oldest pending forecast per public station/);assert.match(html,/Due; awaiting usable observation/);
 assert.match(html,/rain probability 50%/);assert.match(html,/forecast amount 0\.100 in/);assert.match(html,/Public point 38\.3566, -121\.9877 · 100 ft/);assert.match(html,/api\.weather\.gov\/stations\/KVCB\/observations\?start=/);
 assert.doesNotMatch(html,/Recent verified forecast–observation pairs/);
});

test('catch-up writes are bounded and remaining real measurements are retried without double counting',async()=>{
 const db=database(),p=point(),{verifyDueStormForecastSkill}=await import('../worker/storm-accuracy.js'),later=now+30*hour;
 await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
 const insert=db.sql.prepare('INSERT OR IGNORE INTO storm_forecast_skill(station,point,valid_start,valid_end,lead,issued,grid_issued,captured,pop,qpf,lat,lon,elevation) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
 for(let i=3;i<=12;i++)for(const lead of [1,3,6,12,24,48])insert.run('KVCB','Vacaville',now+(i-1)*hour,now+i*hour,lead,now-10000,now-10000,now,.5,.1,p.lat,p.lon,p.elevationFt);
 const features=Array.from({length:11},(_,i)=>gauge(now+(i+2)*hour,2.54));
 const bounded=async url=>{const p=new URL(url).searchParams;return {features:features.filter(f=>Date.parse(f.properties.timestamp)>=Date.parse(p.get('start'))&&Date.parse(f.properties.timestamp)<=Date.parse(p.get('end')))}};
 const first=await verifyDueStormForecastSkill(db,bounded,later);
 assert.equal(first.matched,24);
 const second=await verifyDueStormForecastSkill(db,bounded,later+13*60000);
 assert.equal(second.matched,24);assert.ok(second.due<first.due);
 const report=await readStormForecastSkill(db,later+13*60000);
 assert.equal(report.leads.reduce((n,x)=>n+x.matched,0),48);
 assert.equal(report.matchedRecords.length,20);assert.equal(report.stationChecks[0].matched,24);
});

test('public radar processes at most one four-tile frame at a time and never uses a partial mosaic',async()=>{
 const {capturePublicRadarTiles:capturePublicRadar}=await import('../worker/storm-radar-monitor.js'),{deflateSync}=await import('node:zlib');
 const raw=Buffer.alloc(1025*256);const chunk=(type,data)=>{const head=Buffer.alloc(8);head.writeUInt32BE(data.length);head.write(type,4);return Buffer.concat([head,data,Buffer.alloc(4)])};
 const h=Buffer.alloc(13);h.writeUInt32BE(256);h.writeUInt32BE(256,4);h[8]=8;h[9]=6;
 const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
 const capture=async fail=>{
  let active=0,max=0;const frames=[],urls=[];const db=database();
  const result=await capturePublicRadar(db,async()=>({meta:{end_valid:stamp(now-120000)}}),now,async url=>{
   frames.push(url.match(/lcref-(\d+)/)[1]);urls.push(url);const index=frames.length;max=Math.max(max,++active);
   await new Promise(r=>setTimeout(r,index%4+1));active--;
   if(fail==='denied'&&index===1||fail==='retry-denied'&&index===5)return new Response(null,{status:429});
   if(fail&&index===1||['multiple','retry-denied'].includes(fail)&&index===2||fail==='permanent'&&new URL(url).pathname===new URL(urls[0]).pathname)return new Response(null,{status:502});
   return new Response(png,{headers:{'Content-Type':'image/png'}});
  });
  const {readPublicRadarHealth}=await import('../worker/storm-radar-monitor.js');
  return {result,max,active,frames,urls,health:await readPublicRadarHealth(db)};
 };
 const all=await capture(false);assert.equal(all.max,4);assert.equal(all.frames.length,12);assert.equal(all.result.state,'abstained');
 for(let i=0;i<12;i+=4)assert.equal(new Set(all.frames.slice(i,i+4)).size,1);
 const recovered=await capture(true);assert.equal(recovered.result.state,'abstained');assert.equal(recovered.frames.length,13);assert.equal(new URL(recovered.urls[0]).pathname,new URL(recovered.urls[4]).pathname);assert.equal(new URL(recovered.urls[4]).origin,'https://iem.weather.im');assert.equal(recovered.health.tileCheck.frames[0].tiles[0].sourceEndpoint,'iem-reliability');assert.equal(recovered.health.tileCheck.completeFrames,3);assert.equal(recovered.health.tileCheck.frames[0].tiles[0].recovered,true);
 const bad=await capture('permanent');assert.equal(bad.result.state,'tiles-unavailable');assert.equal(bad.frames.length,5);assert.equal(bad.active,0);assert.deepEqual(bad.result.windows,[]);assert.equal(bad.health.tileCheck.completeFrames,0);assert.equal(bad.health.tileCheck.frames[0].tiles[0].httpStatus,502);assert.equal(bad.health.tileCheck.frames[0].tiles[0].recovered,false);
 const denied=await capture('denied');assert.equal(denied.frames.length,4);assert.equal(denied.health.tileCheck.frames[0].tiles[0].httpStatus,429);assert.equal(denied.result.state,'tiles-unavailable');
 const multiple=await capture('multiple');assert.equal(multiple.frames.length,14);assert.equal(multiple.health.tileCheck.completeFrames,3);assert.equal(multiple.health.tileCheck.retryBudget,3);assert.equal(multiple.health.tileCheck.frames[0].tiles.filter(t=>t.recovered).length,2);
 const retryDenied=await capture('retry-denied');assert.equal(retryDenied.frames.length,5);assert.equal(retryDenied.health.tileCheck.completeFrames,0);assert.equal(retryDenied.result.state,'tiles-unavailable');
});

test('a revised NWS amount withdraws the frozen primary match and exposes both amounts, not a replaced score',async()=>{
 const db=database(),p=point(),at=now+2*hour,due=at+600000;
 await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
 await captureStormForecastSkill(db,{...p,unavailable:true},async()=>({features:[gauge(at,0)]}),due);
 const old=await readStormForecastSkill(db,due);assert.equal(old.leads[0].matched,1);
 await captureStormForecastSkill(db,{...p,unavailable:true},async()=>({features:[gauge(at,2.54)]}),due+60000);
 const r=await readStormForecastSkill(db,due+60000),dispute=r.disputedObservations[0];
 assert.equal(r.leads[0].matched,0);assert.equal(r.leads[0].disputed,1);assert.equal(r.leads[0].brier,null);assert.equal(r.calibration.length,0);assert.equal(r.stationRows[0].last_observation,null);
 assert.equal(dispute.original_amount,0);assert.equal(dispute.primary_amount,.1);assert.equal(dispute.primary_at,at);assert.equal(dispute.observationReceipt.original.amount,0);assert.equal(dispute.observationReceipt.original.at,at);
 const browser=page({now:stamp(due+60000)});browser.run('fetch=async()=>Response.json('+JSON.stringify(r)+')');await browser.run('stormLoadAccuracy()');
 assert.match(browser.elements.get('stormAccuracyResult').innerHTML,/NWS 0\.000 in withdrawn: Later NWS amount differs from the original match · later 0\.100 in/);
});

test('primary rechecks distinguish changed clock, tied conflicting observations, explicit rejection, and missing evidence',async()=>{
 const at=now+2*hour,due=at+600000,p=point();
 for(const [features,reason] of [
  [[gauge(at+60000,0)],'different observation time'],
  [[gauge(at,0),gauge(at,2.54)],'Equally close'],
  [[gauge(at,0,{precipitationLastHour:{unitCode:'wmoUnit:mm',value:0,qualityControl:'X'}})],'rejected or unusable'],
  [[],null],[[gauge(at,null,{precipitationLastHour:{unitCode:'wmoUnit:mm',value:null,qualityControl:'Z'}})],null],[[gauge(at,0)],null]
 ]){
  const db=database();await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
  await captureStormForecastSkill(db,{...p,unavailable:true},async()=>({features:[gauge(at,0)]}),due);
  await captureStormForecastSkill(db,{...p,unavailable:true},async()=>({features}),due+60000);
  const r=await readStormForecastSkill(db,due+60000);assert.equal(r.leads[0].matched,reason?0:1);
  if(reason)assert.ok(r.disputedObservations[0].observationReceipt.reason.includes(reason));
 }
});
test('incomplete observation recheck cannot withdraw a valid earlier primary match',async()=>{
 const db=database(),p=point(),at=now+2*hour,due=at+600000;
 await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
 await captureStormForecastSkill(db,{...p,unavailable:true},async()=>({features:[gauge(at,0)]}),due);
 await captureStormForecastSkill(db,{...p,unavailable:true},async()=>({features:[gauge(at,2.54)],pagination:{next:'https://untrusted.example/'}}),due+60000);
 const r=await readStormForecastSkill(db,due+60000);assert.equal(r.leads[0].matched,1);assert.equal(r.disputedObservations.length,0);
});


test('temporary broad NWS outage permits one exact newest scored-window recheck; quality correction withdraws its frozen score only',async()=>{
 const db=database(),p=point(),at=now+2*hour,due=at+600000;
 await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
 await captureStormForecastSkill(db,{...p,unavailable:true},async()=>({features:[gauge(at,0)]}),due);
 const reads=[],later=now+5*hour;
 const captured=await captureStormForecastSkill(db,{...p,unavailable:true},async url=>{
  const q=new URL(url).searchParams,start=Date.parse(q.get('start')),end=Date.parse(q.get('end'));reads.push([start,end]);
  if(reads.length===1){assert.ok(end-start>20*60000);throw new DOMException('temporary timeout','TimeoutError')}
  assert.deepEqual([start,end],[at-600000,at+600000]);
  return {features:[gauge(at,0,{rawMessage:'KVCB 312200Z RMK AO2 P0000 $'})]};
 },later);
 assert.equal(reads.length,2);assert.equal(captured.verificationState,'source-unavailable');assert.equal(captured.focusedRecheck.complete,true);assert.equal(captured.primaryDisputed,1);assert.equal(captured.matched,0);
 const report=await readStormForecastSkill(db,later);assert.equal(report.leads.find(r=>r.lead===1).matched,0);assert.equal(report.leads.find(r=>r.lead===1).disputed,1);assert.equal(report.leads.find(r=>r.lead===3).pending,1);
 const receipt=report.disputedObservations[0].observationReceipt;assert.match(receipt.reason,/Trace or maintenance/);assert.equal(receipt.original.amount,0);assert.equal(receipt.primaryPages.length,1);assert.equal(Date.parse(new URL(receipt.primaryPages[0].url).searchParams.get('start')),at-600000);
});
test('explicit NWS access denial does not trigger a focused reread or erase a previously matched score',async()=>{
 for(const status of [401,403,429,451]){
  const db=database(),p=point(),at=now+2*hour,due=at+600000;
  await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
  await captureStormForecastSkill(db,{...p,unavailable:true},async()=>({features:[gauge(at,0)]}),due);
  let reads=0;const r=await captureStormForecastSkill(db,{...p,unavailable:true},async()=>{reads++;throw Error('Source returned '+status)},now+5*hour);
  assert.equal(reads,1);assert.equal(r.focusedRecheck,undefined);assert.equal(r.verificationState,'source-unavailable');
  assert.equal((await readStormForecastSkill(db,now+5*hour)).leads.find(x=>x.lead===1).matched,1);
 }
});

test('W04 Mt. Rose watch needs both exact directions and every forecast point; a missing SR-431 receipt cannot trigger an improvement',()=>{
 const w=normalizeStormTripWatch({route:'pair:Reno|Mt. Rose ski area',direction:'east',duration:55,horizon:6,expires:now+6*hour},now);
 const route=stormWatchRoute(w.route,w.direction);
 const points=route.names.map(name=>({...forecast(now)[0],name}));
 assert.equal(stormTripSnapshot(w,{'storm-trip':{points:points.slice(0,-1)},roads:[]},now),null);
 const direct=road=>({road,observed:stamp(now),status:'report',nvTripCheck:{incidentsAt:stamp(now),oldestPoint:stamp(now),directions:['south','north','east','west']}});
 const snapshot=stormTripSnapshot(w,{'storm-trip':{points,laneClosures:verifiedLaneFeed(now)},roads:[direct('nv:I-580')]},now);
 assert.ok(snapshot);assert.equal(snapshot.roadsVerified,false);
 assert.equal(stormRoadsVerified(route,w.direction,[direct('nv:I-580'),{...direct('nv:SR-431'),nvTripCheck:{incidentsAt:stamp(now),oldestPoint:stamp(now),directions:['east']}}],now),false);
 assert.equal(stormRoadsVerified(route,w.direction,[direct('nv:I-580'),direct('nv:SR-431')],now),true); // controlled complete-report fixture only
});

test('background multi-summit comparison exactly mirrors browser and a missing later summit cannot qualify for improved trip watch',()=>{
 const sel=stormPairRoute('Colfax','Mt. Rose ski area'),back=stormPairRoute('Mt. Rose ski area','Colfax');
 const template=forecast(now)[0],make=name=>({...template,name,roadElevationFt:8911,gridElevationDifferenceFt:0,elevationFt:8911});
 const pts=sel.route.names.map(make),p=page({now:stamp(now)});
 for(const route of [sel.route,back.route])for(const data of [pts,pts.map(x=>x.name==='Mt. Rose Highway summit'?{...x,roadElevationFt:null,gridElevationDifferenceFt:null}:x)]){
  const result=stormRouteScreen(route,data,now+hour,240,'east',now);
  assert.deepEqual(plain(p.run('stormRouteScreen('+JSON.stringify(route)+','+JSON.stringify(data)+','+(now+hour)+',240,"east",Date.now())')),plain(result));
  assert.equal(stormWindowEligible(result,6),data.every(x=>x.roadElevationFt!==null));
 }
});

test('W04/W09 worker and browser agree throughout repeated wintry periods; later low weather exposure is not verified roadway passage',()=>{
 const sel=stormPairRoute('Incline Village','Mt. Rose ski area'),summit='Mt. Rose Highway summit',p=page({now:stamp(now)});
 const points=sel.route.names.map(name=>({...forecast(now)[0],name,roadElevationFt:name===summit?8911:null,gridElevationDifferenceFt:name===summit?-200:null,elevationFt:8711,hours:Array.from({length:73},(_,i)=>{
  const snow=name===summit&&(i<=1||i===9||i===51);
  return {start:now-hour/2+i*hour,end:now-hour/2+(i+1)*hour,temperatureF:snow?28:48,forecast:snow?'Snow':'Cloudy',precipChance:10,gustMph:15,snowLevelFt:10000,daylight:true};
 })}));
 for(const [delay,kind,eligible] of [[0,'overlap',false],[3,'after-wintry',true],[8.5,'overlap',false],[49,'after-wintry',true],[50.5,'overlap',false],[52,'after-wintry',true]]){
  const departure=now+delay*hour,result=stormRouteScreen(sel.route,points,departure,40,sel.direction,now);
  assert.equal(result.passTiming.kind,kind);assert.equal(stormWindowEligible(result,72),eligible);
  assert.deepEqual(plain(p.run('stormRouteScreen('+JSON.stringify(sel.route)+','+JSON.stringify(points)+','+departure+',40,'+JSON.stringify(sel.direction)+',Date.now())')),plain(result));
 }
 const incomplete=points.map(x=>x.name===summit?{...x,hours:x.hours.filter((h,i)=>i!==2)}:x);
 const missing=stormRouteScreen(sel.route,incomplete,now+3*hour,40,sel.direction,now);
 assert.equal(missing.passTiming.kind,'unknown');assert.equal(stormWindowEligible(missing,6),false);
 assert.deepEqual(plain(p.run('stormRouteScreen('+JSON.stringify(sel.route)+','+JSON.stringify(incomplete)+','+(now+3*hour)+',40,'+JSON.stringify(sel.direction)+',Date.now())')),plain(missing));
 assert.equal(stormRoadsVerified(sel.route,sel.direction,[],now),false);
});


test('scheduled matched-only check reconciles later trace and preserves station cooldown without another forecast',async()=>{
 const {verifyDueStormForecastSkill}=await import('../worker/storm-accuracy.js');
 const db=database(),p=point(),at=now+2*hour,due=at+600000,later=due+13*60000;
 await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
 const initial=await verifyDueStormForecastSkill(db,async()=>({features:[gauge(at,0)]}),due);assert.equal(initial.matched,1);
 let reads=0;const trace=async()=>{reads++;return {features:[gauge(at,0,{rawMessage:'KVCB 312200Z RMK AO2 P0000'})]}};
 assert.equal((await verifyDueStormForecastSkill(db,trace,due+60000)).state,'not-due');assert.equal(reads,0);
 const fixed=await verifyDueStormForecastSkill(db,trace,later,async()=>{throw Error('matched-only pass must not query alternate')});
 assert.equal(fixed.due,0);assert.equal(fixed.matched,0);assert.equal(fixed.primaryDisputed,1);assert.equal(fixed.state,'prior-observation-disputed');assert.equal(reads,1);
 const report=await readStormForecastSkill(db,later);assert.equal(report.leads[0].matched,0);assert.equal(report.leads[0].disputed,1);assert.equal(report.leads[0].brier,null);assert.equal(report.disputedObservations[0].original_amount,0);assert.match(report.disputedObservations[0].observationReceipt.reason,/Trace/);
 assert.equal(report.stationChecks[0].checked,later);assert.equal(report.stationChecks[0].state,'prior-observation-disputed');assert.equal((await verifyDueStormForecastSkill(db,trace,later+60000)).state,'not-due');assert.equal(reads,1);
});

test('matched-only completed check records a clock and does not requery in the station cooldown',async()=>{
 const {verifyDueStormForecastSkill}=await import('../worker/storm-accuracy.js');const db=database(),at=now+2*hour,due=at+600000,later=due+13*60000;
 await captureStormForecastSkill(db,point(),async()=>({features:[]}),now);await verifyDueStormForecastSkill(db,async()=>({features:[gauge(at,0)]}),due);
 let calls=0;const read=async()=>{calls++;return {features:[]}};
 const a=await verifyDueStormForecastSkill(db,read,later);assert.equal(a.state,'prior-observation-check-complete');assert.equal(a.matched,0);assert.equal(a.primaryDisputed,0);
 assert.equal((await verifyDueStormForecastSkill(db,read,later+60000)).state,'not-due');assert.equal(calls,1);
 const report=await readStormForecastSkill(db,later);assert.equal(report.leads[0].matched,1);assert.equal(report.stationChecks[0].checked,later);
});

test('equally close distinct NWS observation clocks cannot be selected by source row order, even when amounts agree',async()=>{
 const {directStormGaugeDispute,compareAlternateStormGaugePrimary}=await import('../worker/storm-accuracy.js');
 const p={station:'KVCB',valid_end:now,actual_at:now-60000,actual:0,lat:38.3566,lon:-121.9877,elevation:100};
 const observations=[gauge(now-60000,0),gauge(now+60000,0)];
 for(const rows of [observations,[...observations].reverse()]){
  assert.equal(matchStormGauge(rows,p),null);
  assert.match(directStormGaugeDispute(rows,p).reason,/observation time/);
  assert.equal(compareAlternateStormGaugePrimary(rows,p,{archive:{raw:'fixture'}}).state,'disputed');
 }
 assert.equal(matchStormGauge([observations[0],observations[0]],p).at,p.actual_at);
});

const plannedClosure=(overrides={})=>({id:'donner-fixture',road:'I-80',direction:'East',district:3,mainline:true,status:'planned',from:'Donner Summit',to:'Donner Summit',coordinates:[39.339,-120.3477,39.339,-120.3477],recordedAt:stamp(now),scheduledStart:stamp(now+2*hour),scheduledEnd:stamp(now+8*hour),indefinite:false,...overrides});
test('W04/W09/D03: departure comparison screens directional full-closure timing with matching modeled reference point and conservative margin; browser and worker agree',()=>{
 const route=stormRoutes.north,depart=now+30*60000,closure=plannedClosure(),feed=verifiedLaneFeed(now,[closure]),p=page({now:stamp(now)});
 const ctx=stormClosureContext(route,'east',feed,now);
 assert.equal(ctx.complete,true);assert.equal(ctx.matches.length,1);assert.equal(ctx.matches[0].mapped,true);assert.deepEqual(ctx.matches[0].range,[.79,.79]);
 const before=stormClosureScreen(ctx,depart,90),late=stormClosureScreen(ctx,depart,130);
 assert.equal(before.items[0].state,'before');assert.equal(before.withhold,false);
 assert.equal(late.items[0].state,'intersects');assert.equal(late.withhold,true);
 const points=forecast(now),result=stormRouteScreen(route,points,depart,130,'east',now,ctx);
 assert.equal(result.closureScreen.state,'conflict');assert.equal(stormWindowEligible(result,6),false);
 const context=plain(p.run('stormClosureContext(stormRoutes.north,"east",'+JSON.stringify(feed)+',Date.now())'));
 assert.deepEqual(context,plain(ctx));
 const front=plain(p.run('stormRouteScreen(stormRoutes.north,'+JSON.stringify(points)+','+depart+',130,"east",Date.now(),'+JSON.stringify(ctx)+')'));
 assert.deepEqual(front,plain(result));
 p.run('stormTripState.selected=0;stormTripOutput("",['+JSON.stringify(result)+'])');
 const html=p.elements.get('stormRouteResult').innerHTML;
 assert.match(html,/Published full-closure conflict.*Donner Summit.*Possible overlap with scheduled closure/s);
 assert.match(html,/before the relevant junction/);
 assert.doesNotMatch(html,/Lowest modeled precipitation exposure/);
 assert.equal(stormClosureContext(route,'west',feed,now).matches.length,0);
 assert.equal(stormClosureContext(route,'west',verifiedLaneFeed(now,[plannedClosure({direction:'East / West'})]),now).matches.length,1);
});
test('D01: a documented SR-89 Emerald Bay closure is not applied to Truckee–Olympic Valley; uncertain position is not clearance',()=>{
 const row=plannedClosure({id:'emerald',road:'SR-89',direction:'South',from:'Emerald Bay',to:'Emerald Bay',coordinates:[38.9541,-120.1104,38.9541,-120.1104]}),feed=verifiedLaneFeed(now,[row]);
 const north=stormPairRoute('Truckee','Olympic Valley'),south=stormPairRoute('Tahoe City','South Lake Tahoe');
 assert.equal(stormClosureContext(north.route,north.direction,feed,now).matches.length,0);
 const affected=stormClosureContext(south.route,south.direction,feed,now);
 assert.equal(affected.matches.length,1);assert.equal(affected.matches[0].mapped,true);
 const unknown=stormClosureContext(north.route,north.direction,verifiedLaneFeed(now,[{...row,coordinates:null}]),now);
 assert.equal(unknown.matches.length,1);assert.equal(unknown.matches[0].mapped,false);
 const active=stormClosureContext(north.route,north.direction,verifiedLaneFeed(now,[{...row,coordinates:null,status:'active'}]),now);
 assert.equal(stormClosureScreen(active,now+hour,30).withhold,true);
});
test('published estimated end, stale or incomplete district, and unverified direction cannot qualify as a screened departure',()=>{
 const route=stormRoutes.north,check=(f,at=now+3*hour)=>stormClosureScreen(stormClosureContext(route,'east',f,now),at,100);
 assert.equal(check(verifiedLaneFeed(now,[plannedClosure({scheduledEnd:stamp(now+2.5*hour)})])).items[0].state,'after-estimated-end');
 assert.equal(check(verifiedLaneFeed(now,[plannedClosure({scheduledEnd:stamp(now+2.5*hour)})])).withhold,true);
 assert.equal(check(verifiedLaneFeed(now,[plannedClosure({status:'active'})])).items[0].state,'active');
 assert.equal(check(verifiedLaneFeed(now,[plannedClosure({recordedAt:stamp(now-30*60000)})])).items[0].state,'unverified');
 const partial=verifiedLaneFeed();partial.districts[1].unknown=1;assert.equal(check(partial).withhold,true);
 assert.equal(check(null).withhold,true);
 const direction=check(verifiedLaneFeed(now,[plannedClosure({direction:'N/A',status:'active'})]));
 assert.equal(direction.items[0].mapped,false);assert.equal(direction.withhold,true);
});
test('background improvement is withheld when planned full-closure timing conflicts or California listings are missing',()=>{
 const w=normalizeStormTripWatch({route:'north',direction:'east',duration:220,horizon:6,expires:now+6*hour},now),points=forecast(now);
 const good=stormTripSnapshot(w,{'storm-trip':{points,laneClosures:verifiedLaneFeed()},roads},now);
 assert.equal(good.eligible,true);assert.equal(good.roadsVerified,true);
 const closure=plannedClosure({scheduledStart:stamp(now+60000),scheduledEnd:stamp(now+16*hour)});
 for(const laneClosures of [undefined,verifiedLaneFeed(now,[closure])]){
  const next=stormTripSnapshot(w,{'storm-trip':{points,laneClosures},roads},now);
  assert.equal(next.eligible,false);assert.equal(stormTripChange(w,{eligible:false},next,now),null);
 }
});

test('early, late and exactly timed routine reports do not prove the forecast accumulation interval',async()=>{
 for(const offset of [-7,0,7]){
  const db=database(),p=point(),end=now+2*hour,at=end+offset*60000;
  await captureStormForecastSkill(db,p,async()=>({features:[]}),now);
  await captureStormForecastSkill(db,{...p,unavailable:true},async()=>({features:[gauge(at,offset<0?0:2.54,{rawMessage:'KVCB routine observation',id:'original-report'})]}),end+30*60000);
  const r=await readStormForecastSkill(db,end+30*60000),m=r.matchedRecords[0],l=r.leads.find(x=>x.lead===1);
  assert.equal(r.exactMatched,0);assert.equal(r.approximateMatched,1);assert.equal(l.exactMatched,0);assert.equal(l.approximateMatched,1);assert.equal(l.pop_n,0);assert.equal(l.qpf_n,0);
  assert.equal(l.brier,null);assert.equal(l.mae,null);assert.equal(l.bias,null);assert.deepEqual(r.calibration,[]);
  assert.equal(m.reportOffsetMs,offset*60000);assert.equal(m.accumulationStart,null);assert.equal(m.accumulationEnd,null);assert.equal(m.scoreEligible,false);
  assert.equal(m.observationReceipt.observation.timestamp,stamp(at));assert.equal(m.observationReceipt.observation.quantity.value,offset<0?0:2.54);
  assert.equal(m.observationReceipt.checkedAt,stamp(end+30*60000));assert.equal(m.observationReceipt.intervalEvidence,'unverified');
  // A pre-fix legacy association had no direct receipt. Retain the actual
  // amount and report time, but never promote the sample to an exact score.
  db.sql.prepare('DELETE FROM storm_gauge_receipt').run();
  const legacy=await readStormForecastSkill(db,end+30*60000);
  assert.equal(legacy.matchedRecords[0].actual,m.actual);assert.equal(legacy.matchedRecords[0].actual_at,at);
  assert.equal(legacy.matchedRecords[0].scoreEligible,false);assert.equal(legacy.matchedRecords[0].observationReceipt,null);
  assert.equal(legacy.leads[0].pop_n,0);assert.equal(legacy.exactMatched,0);
 }
});
