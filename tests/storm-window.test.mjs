import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {deflateSync} from 'node:zlib';
import {stormRadarTileTarget,stormRadarResponse,validRadarPNG} from '../worker/storm-radar.js';
const now=Date.parse('2026-12-31T19:10:00Z'),minute=60000;
function radarTestPNG(){
 const h=Buffer.alloc(13);h.writeUInt32BE(256);h.writeUInt32BE(256,4);h[8]=8;h[9]=6;
 const chunk=(type,bytes)=>{const p=Buffer.alloc(8);p.writeUInt32BE(bytes.length);p.write(type,4);return Buffer.concat([p,bytes,Buffer.alloc(4)])};
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(Buffer.alloc(1025*256))),chunk('IEND',Buffer.alloc(0))]);
}
test('public radar relay accepts only recent canonical regional tile indices',async()=>{
 const url='https://signal.example/api/storm-radar-tile?at='+now+'&x=41&y=98';
 assert.match(stormRadarTileTarget(url,now),/mesonet1\.agron\.iastate\.edu.*lcref-202612311910\/8\/41\/98\.png$/);
 for(const invalid of [url+'&lat=38.1234',url.replace('x=41','x=1'),url.replace('y=98','y=0'),url.replace(String(now),String(now-61*minute)),url+'&x=42',url.replace(String(now),String(now+2*minute))])assert.equal(stormRadarTileTarget(invalid,now),null);
 const png=radarTestPNG();
 const r=await stormRadarResponse(new Request(url),null,async target=>{assert.equal(target,stormRadarTileTarget(url,now));return new Response(png,{headers:{'Content-Type':'image/png'}})},now);
 assert.equal(r.status,200);assert.equal(r.headers.get('Content-Type'),'image/png');
 assert.equal((await stormRadarResponse(new Request(url),null,async()=>new Response('<html>error</html>',{headers:{'Content-Type':'image/png'}}),now)).status,502);
 assert.equal((await stormRadarResponse(new Request(url,{method:'POST'}),null,async()=>{throw Error('should not fetch')},now)).status,405);
});
test('radar relay bounds exact retry and rejects refusal, malformed and incomplete PNG without retry',async()=>{
 const url='https://signal.example/api/storm-radar-tile?at='+now+'&x=41&y=98',png=radarTestPNG(),calls=[];
 const image=()=>new Response(png,{headers:{'Content-Type':'image/png'}});
 const recovered=await stormRadarResponse(new Request(url),null,async target=>{calls.push(target);return calls.length===1?new Response(null,{status:502}):image()},now);
 assert.equal(recovered.status,200);assert.equal(calls.length,2);assert.equal(new URL(calls[0]).pathname,new URL(calls[1]).pathname);assert.equal(new URL(calls[1]).origin,'https://iem.weather.im');assert.equal(recovered.headers.get('X-Ridgepop-Radar-Endpoint'),'iem-reliability');assert.equal(recovered.headers.get('X-Ridgepop-Radar-Attempts'),'2');assert.equal(recovered.headers.get('X-Ridgepop-Radar-Initial-Status'),'502');
 assert.deepEqual(Buffer.from(await recovered.arrayBuffer()),png);
 for(const code of [401,403,429,404,502,520]){
  let n=0;const r=await stormRadarResponse(new Request(url),null,async()=>{n++;return new Response(null,{status:code})},now);
  assert.equal(r.status,502);assert.equal(n,[502,520].includes(code)?2:1);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.equal(r.headers.get('X-Ridgepop-Radar-Source-Status'),String(code));
 }
 for(const bad of [png.subarray(0,33),png.subarray(0,-12),Buffer.concat([png,Buffer.from([0])])]){let n=0;assert.equal(validRadarPNG(bad),false);const r=await stormRadarResponse(new Request(url),null,async()=>{n++;return new Response(bad,{headers:{'Content-Type':'image/png'}})},now);assert.equal(n,1);assert.equal(r.status,502)}
});
test('radar motion projects a moving band and rejects stale, empty, and inconsistent frames',()=>{
 const p=page({now:new Date(now).toISOString()});
 const result=plain(p.run(`(()=>{
  const w=256,h=256,at=Date.now(),make=(x)=>{
   const m=new Uint8Array(w*h);
   for(let y=66;y<160;y++)for(let i=x;i<x+52;i++)if(y<100||i<x+30||y>140)m[y*w+i]=1;
   return m;
  };
  const frames=[{at:at-20*60000,mask:make(68)},{at:at-10*60000,mask:make(76)},{at,mask:make(84)}];
  const good=stormProject(frames,w,h,{x:110,y:110},at),stale=stormProject(frames,w,h,{x:110,y:110},at+13*60000);
  const empty=stormProject(frames.map(f=>({...f,mask:new Uint8Array(w*h)})),w,h,{x:110,y:110},at);
  const jumping=stormProject([...frames.slice(0,2),{at,mask:make(48)}],w,h,{x:110,y:110},at);
  return {good,stale,empty,jumping}
 })()`));
 assert.ok(result.good);assert.ok(Math.abs(result.good.motion.dx-8)<=1);
 assert.ok(result.good.buckets.some(b=>b.state!=='no-echo'));
 assert.ok(result.good.windows.length>=1);
 assert.equal(result.stale,null);assert.equal(result.empty,null);assert.equal(result.jumping,null);
});
test('uncertain radar near frame edge cannot become a dry break',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=p.run(`(()=>{const w=256,h=256,at=Date.now(),m=new Uint8Array(w*h);for(let y=70;y<150;y++)for(let x=70;x<150;x++)m[y*w+x]=1;return stormProject([0,1,2].map(i=>({at:at-(2-i)*600000,mask:m})),w,h,{x:1,y:1},at)})()`);
 assert.ok(r);assert.equal(r.windows.length,0);assert.ok(r.buckets.every(b=>b.state==='unknown'));
});
test('corridor forecast uses different ETAs in both directions, refuses missing evidence and flags hazards',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
  const now=Date.now(),route=stormRoutes['80'],iso=new Date(now).toISOString(),dep=now+3600000;
  const hours=Array.from({length:9},(_,i)=>({start:now-1800000+i*3600000,end:now-1800000+(i+1)*3600000,precipChance:10,temperatureF:48,gustMph:15,forecast:'Cloudy'}));
  const points=route.names.map(name=>({name,issuedAt:iso,gridIssuedAt:iso,hours,warnings:[],incomplete:false}));
  const east=stormRouteScreen(route,points,dep,240,'east',now),west=stormRouteScreen(route,points,dep,240,'west',now);
  const missing=stormRouteScreen(route,points.slice(1),dep,240,'east',now);
  const hazard=stormRouteScreen(route,points.map(p=>p.name==='Donner Summit'?{...p,hours:p.hours.map(h=>({...h,temperatureF:30}))}:p),dep,240,'east',now);
  const wet=stormRouteScreen(route,points.map(p=>p.name==='Davis'?{...p,hours:p.hours.map(h=>({...h,forecast:'Rain',precipChance:80}))}:p),dep,240,'east',now);
  const warning=stormRouteScreen(route,points.map(p=>p.name==='Auburn'?{...p,warnings:[{start:now,end:now+8*3600000,expires:now+8*3600000,event:'Flood Watch'}]}:p),dep,240,'east',now);
  return {east,west,missing,hazard,wet,warning}
 })()`));
 assert.equal(r.east.state,'lower');assert.equal(r.east.rows[0].name,'Vallejo');assert.equal(r.west.rows[0].name,'Reno');assert.equal(r.east.rows.at(-1).at-r.east.departure,240*minute);
 assert.equal(r.missing.state,'unknown');assert.equal(r.hazard.state,'hazard');assert.equal(r.wet.state,'wet');assert.equal(r.warning.state,'hazard');
});
test('private point and route panels render with honest initial states',()=>{
 const p=page();
 for(const id of ['stormLocalCard','stormLocalUse','stormLocalClear','stormLocalResult','stormRouteCard','stormDuration','stormRouteRun'])assert.ok(p.elements.has(id),id);
 assert.equal(p.run('stormPointState.point'),null);
 assert.equal(p.run('stormRouteScreen(stormRoutes["80"],[],Date.now(),240,"west").state'),'unknown');
 assert.equal(p.run('stormPixel(38.12,-122.22)!==null'),true);
 assert.equal(p.run('stormPixel(0,0)'),null);
});

test('flood watches do not erase low precipitation, and incomplete alerts do not fabricate dry safety',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
  const at=Date.now(),iso=new Date(at).toISOString(),h={start:at,end:at+3600000,precipChance:18,temperatureF:53,gustMph:21,forecast:'Cloudy'};
  const point={issuedAt:iso,gridIssuedAt:iso,hours:[h],warnings:[{start:at,end:at+3600000,expires:at+3600000,event:'Flood Watch'}]};
  return [stormRoutePoint(point,at,at),stormRoutePoint({...point,incomplete:true},at,at),stormRoutePoint({...point,hours:[{...h,forecast:'Snow Showers'}]},at,at),stormRoutePoint({...point,hours:[{...h,forecast:'Rain',snowLevelFt:5000}],roadElevationFt:7239,gridElevationDifferenceFt:0},at,at)]
 })()`));
 assert.equal(r[0].phase,'lower');assert.equal(r[0].state,'hazard');assert.deepEqual(r[0].warnings,['Flood Watch']);
 assert.equal(r[1].alertsKnown,false);assert.equal(r[1].phase,'lower');
 assert.equal(r[2].phase,'snow');assert.equal(r[3].phase,'mixed');
});
test('moving trip can exit forecast rain before the pass but unknown or later wintry zones invalidate the candidate',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
  const at=Date.now(),route=stormRoutes['80'],iso=new Date(at).toISOString();
  const make=(name,phase)=>({name,issuedAt:iso,gridIssuedAt:iso,gridElevationDifferenceFt:0,elevationFt:7239,roadElevationFt:7239,warnings:[],hours:Array.from({length:12},(_,i)=>({start:at+(i-1)*3600000,end:at+i*3600000,temperatureF:name==='Donner Summit'&&i>=6?30:48,forecast:name==='Donner Summit'&&i>=6?'Snow':phase==='rain'?'Rain':'Cloudy',precipChance:phase==='rain'?90:10,gustMph:15,snowLevelFt:name==='Donner Summit'&&i>=6?4500:9000}))});
  const pts=route.names.map((n,i)=>make(n,i<4?'rain':'lower'));
  const before=stormRouteScreen(route,pts,at+15*60000,220,'east',at),after=stormRouteScreen(route,pts,at+3*3600000,220,'east',at),missing=stormRouteScreen(route,pts.filter(x=>x.name!=='Auburn'),at+15*60000,220,'east',at),west=stormRouteScreen(route,pts,at+15*60000,220,'west',at);
  return {before,after,missing,west,rank:stormRank([after,missing,before]).map(x=>x.departure)}
 })()`));
 assert.equal(r.before.crossing.kind,'candidate');assert.equal(r.before.crossing.exit.name,'Sacramento');assert.equal(r.before.crossing.passAhead,true);
 assert.equal(r.before.passTiming.kind,'before');assert.ok(r.before.passTiming.margin>0);
 assert.equal(r.after.passTiming.kind,'overlap');assert.notEqual(r.after.crossing.kind,'candidate');
 assert.equal(r.missing.crossing.kind,'unknown');assert.equal(r.rank.length,2);assert.equal(r.rank[0],r.before.departure);
 assert.equal(r.west.crossing.kind,'not-clear');assert.equal(Object.values(r.before.totals).reduce((a,b)=>a+b,0),220);
});
test('radar crossing follows the moving vehicle and does not extrapolate beyond mask or 120 minutes',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
  const at=Date.now(),route=stormRoutes['80'],bounds=stormTileBounds(stormRoutePixel(route,'east',.5)),mask=new Uint8Array(bounds.width*bounds.height);
  const start=stormRoutePixel(route,'east',0),x=Math.round(start.x-bounds.x*256);
  for(let y=0;y<bounds.height;y++)for(let i=Math.max(0,x-45);i<x+45;i++)mask[y*bounds.width+i]=1;
  const radar={at,bounds,mask,motion:{dx:0,dy:0,disagreement:0}};
  const trip={departure:at,arrival:at+220*60000};
  const drive=stormRadarDrive(radar,route,'east',trip),late=stormRadarDrive(radar,route,'east',{departure:at+125*60000,arrival:at+345*60000});
  return {drive,late,far:stormRadarAt(radar,start,at+121*60000),edge:stormRadarAt(radar,{x:0,y:0},at)}
 })()`));
 assert.ok(r.drive.rows.some(row=>row.state==='echo'));assert.ok(r.drive.exit);assert.equal(r.late.rows.length,0);assert.equal(r.far,'unknown');assert.equal(r.edge,'unknown');
});
test('route display presents comparative matrix, separate hazards, and moving-radar controls',()=>{
 const p=page({now:new Date(now).toISOString()});
 p.run(`stormTripState.selected=0;stormTripOutput('',[stormRouteScreen(stormRoutes['80'],[],Date.now(),220,'east')])`);
 const html=p.elements.get('stormRouteResult').innerHTML;
 assert.match(html,/No complete weather comparison/);assert.match(html,/Route weather by departure/);assert.match(html,/Cross the band before snow/);assert.match(html,/Moving radar/);assert.match(html,/Alert coverage incomplete/);assert.match(html,/Background trip window alerts/);
 assert.ok(p.elements.has('stormHorizon'));assert.doesNotMatch(html,/safe to leave|recommended departure/i);
});
test('four explicit Vallejo journeys terminate at the actual Tahoe shore instead of Reno or Carson City',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
  const issued=new Date(Date.now()).toISOString(),dep=Date.now()+3600000;
  const hours=Array.from({length:9},(_,i)=>({start:Date.now()-1800000+i*3600000,end:Date.now()-1800000+(i+1)*3600000,precipChance:10,temperatureF:48,gustMph:15,daylight:true,forecast:'Cloudy'}));
  return ['north','south','kings'].map(k=>{const route=stormRoutes[k],points=route.names.map(name=>({name,issuedAt:issued,gridIssuedAt:issued,hours,warnings:[],incomplete:false}));
   return {east:stormRouteScreen(route,points,dep,240,'east'),west:stormRouteScreen(route,points,dep,240,'west'),unknown:stormRouteScreen(route,points.slice(0,-1),dep,240,'west'),night:stormRouteScreen(route,points.map(p=>({...p,hours:p.hours.map(h=>({...h,daylight:false}))})),dep,240,'east')};
  });
 })()`));
 for(const [i,name] of ['Tahoe City','South Lake Tahoe','Kings Beach'].entries()){
  const x=r[i];assert.equal(x.east.rows[0].name,'Vallejo');assert.equal(x.east.rows.at(-1).name,name);assert.equal(x.west.rows[0].name,name);assert.equal(x.west.rows.at(-1).name,'Vallejo');assert.equal(x.east.rows.at(-1).at-x.east.departure,240*minute);assert.equal(x.west.state,'lower');assert.equal(x.west.daylight,true);assert.equal(x.unknown.state,'unknown');assert.equal(x.unknown.daylight,null);assert.equal(x.night.daylight,false);
  assert.ok(x.east.rows.some(v=>v.name==='West Sacramento'));assert.ok(!x.east.rows.some(v=>['Reno','Carson City'].includes(v.name)));
 }
});
test('Vallejo–Tahoe directional road evidence does not apply opposing controls or distant southern/eastern closures',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const east='**For Eastbound Traffic:\\nTraffic is being held at Colfax\\n**For Westbound Traffic:\\nChains are required at Gold Run\\n[IN THE SIERRA NEVADA]\\nIs closed from Boca to Floriston\\nIs closed from Truckee to Reno';
 const lines=dir=>plain(p.run('stormJourneyNotices('+JSON.stringify(east.replaceAll('\\n','\n'))+','+JSON.stringify(dir)+',"north")'));
 assert.deepEqual(lines('east').map(r=>r.text),['Traffic is being held at Colfax','Is closed from Truckee to Reno']);
 assert.deepEqual(lines('west').map(r=>r.text),['Chains are required at Gold Run','Is closed from Truckee to Reno']);
 const r=plain(p.run(`stormJourneyNotices("**For Southbound Traffic:\\nTraffic is being held at Olympic Valley\\n**For Northbound Traffic: Chains are required at Tahoe City\\n[IN THE SIERRA]\\nIs closed from Emerald Bay to Bliss State Park",'south','north89')`));
 assert.equal(r.length,1);assert.equal(r[0].direction,'south');
 assert.deepEqual(plain(p.run(`stormJourneyNotices("**For Westbound Traffic: A high wind advisory is in effect from the Sacramento/Yolo Line to the Placer/Nevada Co line\\nIs closed at Auburn",'west','southValley')`)).map(v=>v.text),['A high wind advisory is in effect from the Sacramento/Yolo Line to the Placer/Nevada Co line']);
 const labels=plain(p.run(`['north','south','kings'].map(k=>[stormRoutes[k].legs.map(l=>l[2]),stormRoutes[k].legs.map(l=>l[3])])`));
 assert.deepEqual(labels,[[['east','east','south'],['west','west','north']],[['east','east','east'],['west','west','west']],[['east','east','south'],['west','west','north']]]);
});
test('fresh holds and stale bulletin evidence remain distinct, and no clearance is inferred',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const evidence=plain(p.run(`(()=>{
  const now=new Date(Date.now()).toISOString();state.roads=[{id:'80',status:'chains',report:'**For Eastbound Traffic:\\nTraffic is being held at Colfax\\n**For Westbound Traffic:\\nChains are required at Gold Run',fetchedAt:now,evidence:{bulletinPublishedAt:now,pointsVerified:false}}];
  state.chp={retrievedAt:now,incidents:[{road:'80',area:'Solano',scope:'return',direction:'WB',location:'I80 W / I680 Con'},{road:'80',area:'Auburn',scope:'return',direction:'WB',location:'I80 W / Ophir Rd'}],partial:true};
  const east=stormJourneyEvidence(stormRoutes.north.legs[1],'east'),west=stormJourneyEvidence(stormRoutes.north.legs[1],'west'),south=stormJourneyEvidence(stormRoutes.south.legs[0],'west');
  state.roads[0].fetchedAt='2026-12-27T00:00:00Z';const stale=stormJourneyRoadMarkup(stormRoutes.north,'east');
  return {east,west,south,stale};
 })()`));
 assert.equal(evidence.east.current,true);assert.equal(evidence.east.notices[0].direction,'east');assert.equal(evidence.west.notices[0].direction,'west');
 assert.equal(evidence.south.tickets.length,1);assert.equal(evidence.south.tickets[0].area,'Solano');assert.match(evidence.stale,/Prior \/ unverified/);assert.doesNotMatch(evidence.stale,/confirmed open|safe to travel/i);
});
test('four comparison buttons, separate directions, grouped daylight windows and official lane evidence',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const v=plain(p.run(`(()=>{
  const stamp=new Date(Date.now()).toISOString();state.roads=[{id:'80',status:'chains',report:'**For Eastbound Traffic:\\nTraffic is being held at Colfax',fetchedAt:stamp,evidence:{bulletinPublishedAt:stamp,pointsVerified:false}}];
  laneView.data={retrievedAt:stamp,districts:[{current:true,issuedAt:stamp}],rows:[
   {road:'I-80',scope:'return',direction:'West',from:'Citrus Heights · Route 80',to:'Antelope Weigh Station',status:'active',mainline:false,delay:5,recordedAt:stamp},
   {road:'US-50',scope:'mountain',direction:'East / West',from:'Echo Summit',to:'Meyers',status:'active',mainline:true,delay:20,recordedAt:stamp}
  ],travelTimes:{checkedAt:stamp,rows:[
   {road:'I-80',scope:'return',direction:'West',from:'Fairfield',to:'Vallejo',state:'reported',minutes:16,issuedAt:stamp,recordedAt:stamp},
   {road:'I-80',scope:'return',direction:'East',from:'Vallejo',to:'Fairfield',state:'stale',minutes:99,issuedAt:'2019-12-16T00:00:00Z',recordedAt:'2019-12-16T00:00:00Z'}
  ]}};
  tsq('#stormRouteCard').open=true;tsq('#stormRoute').value='north';tsq('#stormDirection').value='east';drawStormDirectionRoads();
  const picks=tsq('#stormJourneys').innerHTML,northWest=stormJourneyRoadMarkup(stormRoutes.north,'west'),southWest=stormJourneyRoadMarkup(stormRoutes.south,'west'),southEast=stormJourneyRoadMarkup(stormRoutes.south,'east');
  const t=Date.now()+3600000,route=stormRoutes.north,hours=Array.from({length:12},(_,i)=>({start:Date.now()-1800000+i*3600000,end:Date.now()-1800000+(i+1)*3600000,precipChance:10,temperatureF:48,gustMph:15,daylight:true,forecast:'Cloudy'})),points=route.names.map(name=>({name,issuedAt:stamp,gridIssuedAt:stamp,hours,warnings:[],incomplete:false})),rows=[0,30,60,150].map(n=>stormRouteScreen(route,points,t+n*60000,60,'east'));
  tsq('#stormHorizon').value='72';stormTripOutput('',rows);
  return {picks,northWest,southWest,southEast,windows:stormWindowGroups(rows).map(x=>x.length),forecast:tsq('#stormRouteResult').innerHTML};
 })()`));
 assert.equal((v.picks.match(/data-storm-journey=/g)||[]).length,4);assert.match(v.picks,/Vallejo to Tahoe City/);assert.match(v.picks,/Tahoe City to Vallejo/);assert.match(v.picks,/Vallejo to South Lake Tahoe/);assert.match(v.picks,/South Lake Tahoe to Vallejo/);
 assert.match(v.northWest,/Agency estimated delay 5 min/);assert.match(v.northWest,/Fairfield.*Vallejo.*16 min/);assert.doesNotMatch(v.southWest,/Antelope Weigh Station/);assert.match(v.southWest,/Agency estimated delay 20 min/);assert.match(v.southEast,/Agency estimated delay 20 min/);assert.doesNotMatch(v.southEast,/99 min/);
 assert.deepEqual(v.windows,[3,1]);assert.match(v.forecast,/Weather-only daylight departure windows/);assert.match(v.forecast,/not road clearance/i);assert.match(v.forecast,/Moving radar/);assert.match(v.forecast,/Route weather by departure/);
});
test('new journeys preserve the concurrent moving-radar route geometry and select the named mountain pass',()=>{
 const p=page({now:new Date(now).toISOString()});
 const result=plain(p.run(`Object.fromEntries(['north','south','kings','80','50'].map(k=>{
  const r=stormRoutes[k],pass=r.pass==='80'?'Donner Summit':'Echo Summit';
  return [k,{names:r.names.length,coords:r.coords.length,fractions:r.fractions.length,pass,passIndex:r.names.indexOf(pass),east:stormRoutePixel(r,'east',1),west:stormRoutePixel(r,'west',0),end:stormPixel(...r.coords.at(-1))}];
 }))`));
 for(const v of Object.values(result)){assert.equal(v.names,v.coords);assert.equal(v.names,v.fractions);assert.ok(v.passIndex>=0);assert.deepEqual(v.east,v.end);assert.deepEqual(v.west,v.end)}
 assert.equal(result.north.passIndex,9);assert.equal(result.south.passIndex,8);
});


test('grid-only conflict retains independent hourly forecast, but withholds raw QPF and daylight ranking',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const r=plain(p.run(`(()=>{
  const now=Date.now(),stamp=new Date(now).toISOString(),row={issuedAt:stamp,gridIssuedAt:stamp,archiveConstraint:{hourly:null,grid:'disputed'},incomplete:false,warnings:[],hours:[{start:now-60000,end:now+3540000,precipChance:15,temperatureF:45,forecast:'Cloudy',daylight:true,gustMph:15,snowLevelFt:9000,precipAmountIn:0}]};
  return {grid:stormRoutePoint(row,now,now),hourly:stormRoutePoint({...row,archiveConstraint:{hourly:'older-issue',grid:null},archiveIssue:{issuedAt:stamp},unavailable:true},now,now)};
 })()`));
 assert.equal(r.grid.phase,'lower');assert.equal(r.grid.state,'unknown');assert.equal(r.grid.hour.daylight,true);
 assert.equal(r.grid.hour.gustMph,null);assert.equal(r.grid.hour.snowLevelFt,null);assert.equal(r.grid.hour.precipAmountIn,null);
 assert.match(r.grid.reason,/Same-issue grid values differ/);
 assert.equal(r.hourly.state,'unknown');assert.equal(r.hourly.phase,'unknown');assert.match(r.hourly.reason,/Older hourly forecast returned.*newer issue/);
});

test('all selectable start and destination pairs support both directions and retain only ordered, known checkpoints',()=>{
 const p=page({now:new Date(now).toISOString()});
 const result=plain(p.run(`(()=>{
  const names=stormEndpointNames,fail=[];
  for(const start of names)for(const end of names){
   const a=stormPairRoute(start,end);
   if(start===end){if(a!==null)fail.push('same '+start);continue}
   if(!a){fail.push('missing '+start+' to '+end);continue}
   const {route:r,direction:d}=a,ordered=d==='east'?r.names:[...r.names].reverse();
   if(ordered[0]!==start||ordered.at(-1)!==end||new Set(ordered).size!==ordered.length||r.coords.length!==ordered.length||r.fractions.length!==ordered.length||r.fractions[0]!==0||r.fractions.at(-1)!==1||r.fractions.some((n,i)=>i>0&&n<=r.fractions[i-1]))fail.push(start+' to '+end);
   if(r.pair&&r.legs.some(l=>!['east','west','north','south'].includes(l[2])||!l[4]?.from||!l[4]?.to))fail.push('direction '+start+' to '+end);
  }
  const local=stormPairRoute('Reno','Carson City'),reverse=stormPairRoute('Carson City','Reno'),shore=stormPairRoute('Kings Beach','Incline Village'),short=stormRouteScreen(local.route,[],Date.now(),5,local.direction);
  return {count:names.length,fail,local,reverse,shore,short:short.passTiming,road:stormJourneyRoadMarkup(local.route,local.direction)};
 })()`));
 assert.ok(result.count>=20);assert.deepEqual(result.fail,[]);
 assert.deepEqual(result.local.route.names,['Reno','South Reno','Washoe Valley','Carson City']);
 assert.deepEqual(result.reverse.route.names,['Carson City','Washoe Valley','South Reno','Reno']);
 assert.equal(result.local.route.legs[0][2],'south');assert.equal(result.reverse.route.legs[0][2],'north');
 assert.deepEqual(result.shore.route.names,['Kings Beach','Crystal Bay','Incline Village']);
 assert.deepEqual(result.shore.route.legs.map(l=>l[0]),['28','nv']);
 assert.equal(result.short.kind,'not-applicable');assert.match(result.road,/I-580.*Reno → Carson City/);assert.match(result.road,/Passage unverified/i);
});

test('trip summaries retain dated 511 restrictions and filter the affected direction independently of sign placement',()=>{
 const p=page({now:new Date(now).toISOString()});
 const data=plain(p.run(`(()=>{
  const stamp=new Date(Date.now()).toISOString(),old=new Date(Date.now()-45*60000).toISOString();
  const group={route:'I-580',segments:[{segment:'Washoe Valley',direction:'SB',status:'Chains Required',observedAt:old,sourceStale:false}],signs:{rows:[{place:'I-580 at Washoe',direction:'South',phases:['I-580 N/B CLOSED'],observedAt:stamp}]}};
  supplementalState.nevada={data:{retrievedAt:stamp,groups:[group]}};
  const render=(a,b)=>{const x=stormPairRoute(a,b);return stormJourneyRoadMarkup(x.route,x.direction).split('</summary>')[0]};
  const south=render('Reno','Carson City'),north=render('Carson City','Reno');
  supplementalState.nevada.failed=true;
  return {south,north,failed:render('Reno','Carson City'),west:stormJourneyNotices('EB traffic held at Truckee','west','mountain'),both:stormExplicitDirections('WB and E/B')};
 })()`));
 assert.match(data.south,/511 lists Chains Required.*Last changed.*Not recently confirmed.*Passage unverified/);
 assert.doesNotMatch(data.south,/N\/B CLOSED/);
 assert.match(data.north,/N\/B CLOSED.*Passage unverified/);
 assert.doesNotMatch(data.north,/Chains Required/);
 assert.doesNotMatch(data.failed,/511 lists/);
 assert.match(data.failed,/Passage unverified/);
 assert.deepEqual(data.west,[]);assert.deepEqual(data.both,['west','east']);
});

test('missing 511 segments do not hide independent, direction-matched events or sign warnings',()=>{
 const p=page({now:new Date(now).toISOString()});
 const data=plain(p.run(`(()=>{
  const stamp=new Date(Date.now()).toISOString(),later=new Date(Date.now()+3600000).toISOString();
  const group={route:'I-580',unavailable:true,segments:[],incidentsAt:stamp,
   incidents:[{id:'x',direction:'SB',fullClosure:true,observedAt:stamp,location:'Washoe Valley',lanes:'All lanes closed'}],
   signs:{rows:[{place:'I-580 at Washoe',direction:'North',phases:['I-580 S/B CLOSED'],observedAt:stamp}]}};
  supplementalState.nevada={data:{retrievedAt:stamp,groups:[group]}};
  const render=(a='Reno',b='Carson City')=>{const x=stormPairRoute(a,b);return stormJourneyRoadMarkup(x.route,x.direction)};
  const south=render(),north=render('Carson City','Reno');
  supplementalState.nevada.failed=true;
  const failed=render();supplementalState.nevada.failed=false;
  group.incidentsAt=new Date(Date.now()-16*60000).toISOString();
  const signOnly=render();
  group.incidentsAt=stamp;group.signs.unavailable=true;
  group.incidents[0].scheduled=true;group.incidents[0].starts=later;
  const planned=render();
  group.incidents[0].starts=stamp;
  return {south,north,failed,signOnly,planned,elapsed:render()};
 })()`));
 assert.match(data.south,/Closure notice.*Washoe Valley.*All lanes closed.*S\/B CLOSED.*Passage unverified/);
 assert.match(data.south,/No verified segment listing/);
 assert.doesNotMatch(data.north,/All lanes closed|S\/B CLOSED/);
 assert.match(data.failed,/Earlier closure listing.*Current impact unknown.*All lanes closed/);assert.doesNotMatch(data.failed,/Closure notice|S\/B CLOSED/);
 assert.match(data.signOnly,/S\/B CLOSED/);assert.match(data.signOnly,/Earlier closure listing.*Current impact unknown.*All lanes closed/);assert.doesNotMatch(data.signOnly,/Closure notice/);
 assert.match(data.planned.split('</summary>')[0],/Planned closure.*not confirmed active/);
 assert.match(data.elapsed,/Scheduled closure start passed.*current passage unverified/);
 assert.doesNotMatch(data.elapsed,/Closure notice/);
});

test('QuickMap preserves both-direction checkpoints and separates notices lacking a direction from confirmed controls',()=>{
 const p=page({now:new Date(now).toISOString()});
 const data=plain(p.run(`(()=>{
  const stamp=new Date(Date.now()).toISOString(),route=stormRoutes.north;
  const point=(name,direction,status)=>({name,direction,status,route:'I-80',recordTime:{recordDate:'2026-12-31',recordTime:'11:09:00'}});
  const feed={retrievedAt:stamp,points:[point('Truckee','Both','RC'),point('Donner Summit','East','R-2'),point('Gold Run',null,'HT'),point('Kingvale','West','R-1')]};
  supplementalState.chains={data:feed};
  state.roads=[{id:'80',status:'closure',report:'Caltrans QuickMap · Closed',fetchedAt:stamp,evidence:{bulletinPublishedAt:stamp,pointsVerified:true}}];
  const render=d=>({html:stormJourneyRoadMarkup(route,d),headline:stormJourneyHeadline(route,d),e:stormJourneyEvidence(route.legs[1],d)});
  const east=render('east'),west=render('west');
  feed.points=[point('Gold Run',null,'HT'),point('Donner Summit','East','R-0')];const unknown=render('east');
  supplementalState.chains.failed=true;const prior=render('east');
  supplementalState.chains.failed=false;feed.points=[point('Donner Summit',null,'R-0')];
  return {east,west,unknown,prior,missing:render('east')};
 })()`));
 for(const result of [data.east,data.west]){
  assert.match(result.headline,/Closure \/ hold notice/);
  assert.match(result.html,/Both directions · RC · Truckee/);
  assert.match(result.html,/Direction not stated · HT · Gold Run/);
 }
 assert.doesNotMatch(data.east.html,/Kingvale/);assert.doesNotMatch(data.west.html,/Donner Summit ·|R-2 · Donner Summit/);
 assert.equal(data.unknown.e.checked.length,0);assert.equal(data.unknown.e.pointsUnknown,true);
 assert.match(data.unknown.headline,/Possible closure \/ hold · direction unverified/);
 assert.match(data.prior.html,/Prior checkpoint · Direction not stated · HT · Gold Run.*current status unknown/);
 assert.doesNotMatch(data.prior.headline,/closure|hold/i);
 assert.equal(data.missing.e.pointsUnknown,true);
});

test('Reno and Carson City presets scope Nevada evidence to the same direction as the selected journey',()=>{
 const p=page({now:new Date(now).toISOString()});
 const journeys=plain(p.run(`(()=>{
  const stamp=new Date(Date.now()).toISOString();
  return ['80','50'].map(key=>{
   const route=stormRoutes[key];
   supplementalState.nevada={data:{retrievedAt:stamp,groups:[{
    route:route.nv,segments:[{direction:'WB',segment:'West checkpoint',status:'Chains Required',observedAt:stamp}],
    incidentsAt:stamp,incidents:[{id:'east',direction:'EB',fullClosure:true,location:'East checkpoint',lanes:'All lanes blocked',observedAt:stamp}],
    signs:{rows:[{place:route.nv+' sign',direction:'West',phases:[route.nv+' E/B CLOSED'],observedAt:stamp}]}
   }]}};
   return {east:stormJourneyRoadMarkup(route,'east'),west:stormJourneyRoadMarkup(route,'west')};
  });
 })()`));
 assert.match(journeys[0].east,/Truckee → Reno.*Eastbound/);assert.match(journeys[0].west,/Reno → Truckee.*Westbound/);
 assert.match(journeys[1].east,/South Lake Tahoe → Carson City.*Eastbound/);assert.match(journeys[1].west,/Carson City → South Lake Tahoe.*Westbound/);
 for(const [i,{east,west}] of journeys.entries()){
  if(i===0)assert.match(east,/Closure notice.*East checkpoint.*E\/B CLOSED/);
  else {assert.match(east,/E\/B CLOSED.*Possible blockage · location unverified/);assert.match(east,/Location relative to leg unverified · Closure notice · Eastbound · East checkpoint/)}
  assert.doesNotMatch(east,/West checkpoint|Chains Required/);
  assert.match(west,/West checkpoint · Chains Required/);assert.doesNotMatch(west,/East checkpoint|E\/B CLOSED/);
 }
});

test('local radar prediction and verification abstain on unknown indexed cells',()=>{
 const p=page({now:new Date(now).toISOString()});
 const result=plain(p.run(`(()=>{
  const w=256,h=256,at=Date.now(),make=(x)=>{const m=new Uint8Array(w*h);for(let y=70;y<150;y++)for(let i=x;i<x+50;i++)m[y*w+i]=1;return m};
  const frames=[{at:at-1200000,mask:make(68)},{at:at-600000,mask:make(76)},{at,mask:make(84)}];
  for(const f of frames)for(let y=184;y<221;y++)for(let x=120;x<157;x++)f.mask[y*w+x]=2;
  const receipt=stormProject(frames,w,h,{x:140,y:200},at);
  const missing=stormProject(frames.map(f=>({...f,mask:new Uint8Array(w*h).fill(2)})),w,h,{x:140,y:200},at);
  const skill={pending:[{lead:15,issued:at-900000,target:at,state:'no-echo'}],stats:{}};
  stormLocalSkillUpdate(skill,frames,w,h,{x:140,y:200});
  return {receipt,missing,stats:skill.stats};
 })()`));
 assert.equal(result.missing,null);assert.ok(result.receipt);assert.equal(result.receipt.buckets[0].state,'unknown');assert.equal(result.stats[15].abstained,1);assert.equal(result.stats[15].matched,0);
});

test('route radar never interprets missing pixels as echo, below-threshold or a sustained exit',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
  const at=Date.now(),route=stormRoutes['80'],bounds=stormTileBounds(stormRoutePixel(route,'east',.5)),mask=new Uint8Array(bounds.width*bounds.height);
  const start=stormRoutePixel(route,'east',0),end=stormRoutePixel(route,'east',.5),x=Math.round(start.x-bounds.x*256);
  const radar={at,bounds,mask,motion:{dx:0,dy:0,disagreement:0}},trip={departure:at,arrival:at+220*60000};
  const low=stormRadarAt(radar,start,at);
  for(let y=0;y<bounds.height;y++)for(let i=Math.max(0,x-45);i<x+45;i++)mask[y*bounds.width+i]=1;
  const echo=stormRadarAt(radar,start,at),good=stormRadarDrive(radar,route,'east',trip);
  const ox=Math.round(end.x-bounds.x*256),oy=Math.round(end.y-bounds.y*256);
  mask[oy*bounds.width+ox]=2;
  const missingPixel=stormRadarAt(radar,end,at);
  for(let y=0;y<bounds.height;y++)for(let i=x+45;i<bounds.width;i++)mask[y*bounds.width+i]=2;
  const bad=stormRadarDrive(radar,route,'east',trip),reverse=stormRadarDrive(radar,route,'west',trip);
  return {low,echo,good,missingPixel,bad,reverse}
 })()`));
 assert.equal(r.low,'no-echo');assert.equal(r.echo,'echo');assert.ok(r.good.exit);
 assert.equal(r.missingPixel,'unknown');assert.equal(r.bad.exit,null);assert.equal(r.reverse.exit,null);
 assert.ok(r.bad.rows.some(row=>row.state==='unknown'));
});

test('client raw radar fallback never mixes source masks or falls back after refusal or invalid receipt',async()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(await p.run(`(async()=>{
 const at=Math.floor((Date.now()-480000)/120000)*120000,bounds={x:40,y:97,width:768,height:768},calls=[];
 stormReadRaster=async(t,b,source)=>{calls.push(source);if(source==='raw'&&t===at)throw Object.assign(Error('temporary'),{transient:true});return {at:t,source,mask:new Uint8Array(1),unknown:0}};
 const recovered=await stormReadFrameSet(at,bounds),first=calls.slice();
 calls.length=0;stormReadRaster=async(t,b,source)=>{calls.push(source);if(t===at)throw Error('refused');return {at:t,source}};
 const denied=await stormReadFrameSet(at,bounds);return {recovered:{source:recovered.source,rawReceived:recovered.rawReceived,sources:recovered.frames.map(f=>f.source)},first,denied:{source:denied.source,length:denied.frames.length},calls}
 })()`));
 assert.equal(r.recovered.source,'indexed');assert.equal(r.recovered.rawReceived,2);assert.deepEqual(r.recovered.sources,['indexed','indexed','indexed']);assert.deepEqual(r.first,['raw','raw','raw','indexed','indexed','indexed']);assert.deepEqual(r.calls,['raw','raw','raw']);assert.deepEqual(r.denied,{source:'raw',length:2});
});

test('exact endpoint pairs exclude proven out-of-leg evidence but retain crossing, unresolved and directional restrictions',async()=>{
 const p=page({now:new Date(now).toISOString()});await p.settle();
 const data=plain(p.run(`(()=>{
  const stamp=new Date(Date.now()).toISOString();
  const point=(name,direction,status)=>({name,direction,status,route:'I-80',recordTime:{recordDate:'2026-12-31',recordTime:'11:09:00'}});
  supplementalState.chains={data:{retrievedAt:stamp,points:[point('DLI (Donner Lake Interchange)','East','HT'),point('Applegate','East','R-2'),point('Boca','East','R-2'),point('Floriston On-ramp','West','RC'),point('Unmapped checkpoint','East','RC'),point('Truckee','Both','R-1')]}};
  state.roads=[{id:'80',status:'closure',report:'Is closed from Auburn to Colfax - Due to snow\\nIs closed from Colfax (Placer Co) to the Nevada State Line at 1332 hrs on 12/31/26 - Due to spinouts\\n**For Eastbound Traffic:\\nTraffic is being held at Applegate\\nTraffic is being held at Boca\\nIs closed from 5 mi east of Baxter to the Nevada State Line',fetchedAt:stamp,evidence:{bulletinPublishedAt:stamp,pointsVerified:true}}];
  state.chp={retrievedAt:stamp,incidents:[{road:'80',direction:'E',location:'Applegate',area:'Truckee'},{road:'80',direction:'E',location:'Boca',area:'Truckee'},{road:'80',direction:'E',location:'Unnamed Rd',area:'Auburn'}]};
  const row=(from,to,direction='East')=>({road:'I-80',scope:'mountain',from,to,direction,status:'active',mainline:true,recordedAt:stamp,issuedAt:stamp,state:'reported',minutes:20});
  laneView.data={retrievedAt:stamp,districts:[{current:true,issuedAt:stamp}],rows:[row('Auburn','Colfax'),row('Colfax','Boca'),row('Truckee','Floriston','West'),row('Unnamed Rd','Unmapped Rd')],travelTimes:{checkedAt:stamp,rows:[row('Auburn','Colfax'),row('Truckee','Boca')]}};
  const get=(a,b)=>{const {route,direction}=stormPairRoute(a,b);return {e:stormJourneyEvidence(route.legs[0],direction),html:stormJourneyRoadMarkup(route,direction),headline:stormJourneyHeadline(route,direction)}};
  const east=get('Truckee','Reno'),west=get('Reno','Truckee');
  state.roads[0].report='Is closed from Auburn to Colfax\\n**For Eastbound Traffic:\\nTraffic is being held at Applegate';
  supplementalState.chains.data.points=[point('DLI (Donner Lake Interchange)','East','HT'),point('Unmapped checkpoint','East','RC')];
  laneView.data.rows=[];state.chp.incidents=[];
  const unresolved=get('Truckee','Reno');
  return {east,west,unresolved};
 })()`));
 assert.deepEqual(data.east.e.checked.map(p=>p.name),['Boca','Truckee']);
 assert.deepEqual(data.east.e.unlocated.map(p=>p.name),['Unmapped checkpoint']);
 assert.equal(data.east.e.notices.some(n=>n.text.includes('Colfax (Placer Co)')&&n.legScope==='within'),true);
 assert.equal(data.east.e.notices.some(n=>n.text.includes('5 mi east')&&n.legScope==='unknown'),true);
 assert.doesNotMatch(data.east.html,/Applegate|DLI \(Donner Lake Interchange\)|from Auburn to Colfax|Floriston On-ramp/);
 assert.match(data.east.html,/Location relative to leg unverified · Eastbound · RC · Unmapped checkpoint/);
 assert.equal(data.east.e.tickets.length,2);assert.equal(data.east.e.tickets[1].legScope,'unknown');
 assert.equal(data.east.e.closures.length,2);assert.equal(data.east.e.travel.length,1);
 assert.match(data.west.html,/Westbound · RC · Floriston/);assert.doesNotMatch(data.west.html,/Eastbound · R-2 · Boca|Unmapped checkpoint/);
 assert.match(data.unresolved.headline,/Possible closure \/ hold · location unverified/);
 assert.doesNotMatch(data.unresolved.headline,/^Closure \/ hold notice/);
 assert.match(data.unresolved.headline,/Coverage incomplete/);
});

test('road evidence is ordered from actual departure to arrival including Nevada connectors',()=>{
 const p=page({now:new Date(now).toISOString()});
 const data=plain(p.run(`(()=>{
 const names=(r,d)=>[...stormJourneyRoadMarkup(r,d).matchAll(/<summary><strong>(.*?)<\\/strong>/g)].map(m=>m[1]);
 const pair=(a,b)=>{const v=stormPairRoute(a,b);return names(v.route,v.direction)};
 return {north:names(stormRoutes.north,'west'),south:names(stormRoutes.south,'west'),reno:names(stormRoutes['80'],'west'),carson:names(stormRoutes['50'],'east'),pair:pair('Reno','Tahoe City'),reverse:pair('Tahoe City','Reno')};
 })()`));
 assert.match(data.north[0],/SR-89/);assert.match(data.north.at(-1),/Vallejo/);
 assert.match(data.south[0],/US-50 · Placerville–Echo Summit/);assert.match(data.south.at(-1),/Vallejo/);
 assert.match(data.reno[0],/Reno → Truckee/);assert.match(data.reno.at(-1),/Vallejo/);
 assert.match(data.carson.at(-1),/South Lake Tahoe → Carson City/);
 assert.match(data.pair[0],/Reno → Truckee/);assert.match(data.pair.at(-1),/Truckee → Tahoe City/);
 assert.match(data.reverse[0],/Tahoe City → Truckee/);assert.match(data.reverse.at(-1),/Truckee → Reno/);
});

test('Nevada trips retain direction-scoped earlier closure and conflicting vehicle reports without confirming current blockage',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
 const stamp=new Date(Date.now()).toISOString(),old=new Date(Date.now()-8*3600000).toISOString();
 const event={id:'346983',location:'Gold Ranch Rd',direction:'West',fullClosure:true,vehicleScopeConflict:true,laneConflict:true,passageUnverified:true,lanes:'All lanes blocked',description:'Road closed to all trucks; all lanes blocked.',observedAt:old,stale:true,source:'https://www.nvroads.com/map#Closure-346983'};
 const g={route:'I-80',segments:[],incidentsAt:stamp,incidents:[event],previousIncidents:[]};
 supplementalState.nevada={data:{retrievedAt:stamp,groups:[g]}};
 const render=(a,b)=>{const x=stormPairRoute(a,b);return stormJourneyRoadMarkup(x.route,x.direction)};
 const west=render('Reno','Truckee'),east=render('Truckee','Reno');
 g.incidents=[];g.previousIncidents=[event];
 const absent=render('Reno','Truckee');
 g.previousIncidents=[];g.incidents=[{...event,observedAt:stamp,stale:false}];
 const current=render('Reno','Truckee');
 return {west,east,absent,current};
 })()`));
 for(const html of [r.west,r.absent]){
  assert.match(html,/Earlier closure listing · Westbound · Gold Ranch Rd.*vehicle\/lane scope disputed · Current impact unknown/);
  assert.match(html,/Conflicting lane\/vehicle reports: treat the more restrictive blockage as the travel constraint/);
  assert.match(html,/https:\/\/www.nvroads.com\/map#Closure-346983/);
  assert.doesNotMatch(html,/Closure notice/);
 }
 assert.doesNotMatch(r.east,/Gold Ranch Rd/);
 assert.match(r.current,/Closure notice.*Gold Ranch Rd.*Lane\/vehicle reports differ/);
 assert.doesNotMatch(r.current,/Earlier closure listing/);
});

test('Nevada selected US-50 and SR-28 stretches use official named bounds and retain uncertain town boundaries',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
 const stamp=new Date(Date.now()).toISOString();
 const row=(segment,status='Road Closed')=>({segment,status,observedAt:stamp,sourceStale:false});
 const h={route:'US-50',segments:[row('From California border to Glenbrook, Nevada'),row('From Glenbrook, Nevada to SR-28'),row('From SR-28 to Carson City line','Chains Required'),row('From Carson City line to Mile Marker CC-1')],incidentsAt:stamp,incidents:[]};
 const s={route:'SR-28',segments:[row('From US-50 to Secret Harbor Chain Up Area'),row('From Secret Harbor Chain Up Area to Memorial Point Scenic Overlook'),row('From Memorial Point Scenic Overlook to SR-431 (Mt. Rose Hwy)','Chains Required'),row('From SR-431 (Mt. Rose Hwy) to Crystal Bay, Nevada')],incidentsAt:stamp,incidents:[]};
 supplementalState.nevada={data:{retrievedAt:stamp,groups:[h,s]}};
 const render=(a,b)=>{const x=stormPairRoute(a,b);return stormJourneyRoadMarkup(x.route,x.direction)};
 return {west:render('Spooner Junction','South Lake Tahoe'),east:render('Spooner Junction','Carson City'),north:render('Crystal Bay','Incline Village'),reverse:render('Incline Village','Crystal Bay')};
 })()`));
 assert.doesNotMatch(r.east,/From California border to Glenbrook/);
 assert.match(r.east,/Location relative to leg unverified · Direction not stated · From Glenbrook, Nevada to SR-28/);
 assert.match(r.east,/Possible blockage · location unverified/);
 assert.doesNotMatch(r.west,/From Carson City line to Mile Marker CC-1/);
 assert.match(r.west,/From California border to Glenbrook, Nevada/);
 for(const html of [r.north,r.reverse]){
  assert.doesNotMatch(html,/From US-50 to Secret Harbor Chain Up Area/);
  assert.match(html,/Location relative to leg unverified · Direction not stated · From Memorial Point Scenic Overlook/);
  assert.match(html,/Passage unverified/);
 }
});

test('W04 Mt. Rose road-weather route has actual chosen endpoints, directional road notices, exact user-entered timing and no inferred clearance',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
  const issued=new Date(Date.now()).toISOString(),departure=Date.now()+3600000;
  const stamp=new Date(Date.now()).toISOString();
  const hours=Array.from({length:9},(_,i)=>({start:Date.now()-1800000+i*3600000,end:Date.now()-1800000+(i+1)*3600000,precipChance:10,temperatureF:48,gustMph:15,daylight:true,forecast:'Cloudy'}));
  const f=stormPairRoute('Reno','Mt. Rose ski area'),b=stormPairRoute('Mt. Rose ski area','Reno'),west=stormPairRoute('Incline Village','Mt. Rose ski area');
  const rows=f.route.names.map(name=>({name,issuedAt:issued,gridIssuedAt:issued,hours,warnings:[],incomplete:false}));
  const screen=stormRouteScreen(f.route,rows,departure,55,f.direction);
  const missing=stormRouteScreen(f.route,rows.slice(0,-1),departure,55,f.direction);
  supplementalState.nevada={data:{retrievedAt:stamp,groups:[{route:'SR-431',segments:[
   {segment:'From Mt. Rose (Mile Marker 10) to Old Mt. Rose Hwy',direction:'West',status:'Road Closed',observedAt:stamp},
   {segment:'From Sunridge Dr to Douglas Fir Dr',direction:'East',status:'Chains Required',observedAt:stamp}],incidents:[]}]}};
  return {f,b,west,screen,missing,forward:stormJourneyRoadMarkup(f.route,f.direction),back:stormJourneyRoadMarkup(b.route,b.direction)};
 })()`));
 assert.deepEqual(r.f.route.names,['Reno','South Reno','SR-431 Bulls Eye','Mt. Rose ski area']);
 assert.deepEqual(r.b.route.names,[...r.f.route.names].reverse());
 assert.deepEqual(r.f.route.legs.map(l=>[l[4].nv,l[2]]),[['I-580','south'],['SR-431','west']]);
 assert.deepEqual(r.b.route.legs.map(l=>[l[4].nv,l[2]]),[['SR-431','east'],['I-580','north']]);
 assert.deepEqual(r.west.route.names,['Incline Village','Mt. Rose Highway summit','Mt. Rose ski area']);
 assert.deepEqual(r.west.route.groups,['lake','rose']);
 assert.equal(r.screen.rows[0].at,r.screen.departure);
 assert.equal(r.screen.rows.at(-1).at-r.screen.departure,55*minute);
 assert.equal(r.screen.state,'lower');assert.equal(r.missing.state,'unknown');
 assert.equal(r.screen.passTiming.kind,'not-applicable'); // No Donner or Echo crossing.
 assert.match(r.forward,/Possible blockage · location unverified/);
 assert.match(r.forward,/Location relative to leg unverified/);
 assert.doesNotMatch(r.forward,/Sunridge Dr to Douglas Fir Dr/);
 assert.match(r.back,/Sunridge Dr to Douglas Fir Dr/);
 assert.doesNotMatch(r.back,/Mt\. Rose \(Mile Marker 10\) to Old Mt\. Rose Hwy/);
 assert.match(r.forward,/Passage unverified/);assert.match(r.back,/Passage unverified/);
 assert.match(r.forward,/data-nv-camera-route="SR-431"/);assert.match(r.back,/data-nv-camera-route="I-580"/);
});

test('W04 multi-summit trip timing lists every highway summit in travel order and refuses a missing or overlapping later pass',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
  const at=Date.now(),issued=new Date(at).toISOString(),forward=stormPairRoute('Colfax','Mt. Rose ski area'),reverse=stormPairRoute('Mt. Rose ski area','Colfax');
  const make=(name,snowAt=null,delta=0)=>({name,issuedAt:issued,gridIssuedAt:issued,roadElevationFt:8911,gridElevationDifferenceFt:delta,elevationFt:8911+delta,warnings:[],hours:Array.from({length:36},(_,i)=>({start:at+(i-1)*3600000,end:at+i*3600000,temperatureF:snowAt!==null&&i>=snowAt?28:48,forecast:snowAt!==null&&i>=snowAt?'Snow':'Cloudy',precipChance:10,gustMph:15,snowLevelFt:10000,daylight:true}))});
  const all=forward.route.names.map(n=>make(n)),overlap=all.map(p=>p.name==='Mt. Rose Highway summit'?make(p.name,3):p),bad=all.map(p=>p.name==='Mt. Rose Highway summit'?make(p.name,null,301):p);
  const missing=all.map(p=>p.name==='Mt. Rose Highway summit'?{...p,roadElevationFt:null,gridElevationDifferenceFt:null}:p);
  const compare=(sel,points)=>stormRouteScreen(sel.route,points,at+15*60000,240,sel.direction,at);
  const safe=compare(forward,all),back=compare(reverse,all),late=compare(forward,overlap),unknown=compare(forward,bad),unverified=compare(forward,missing);
  const pure=stormPairRoute('Incline Village','Mt. Rose ski area'),pureResult=compare(pure,bad);
  stormPairMode=true;tsq('#stormOrigin').value='Colfax';tsq('#stormDestination').value='Mt. Rose ski area';stormTripState.selected=0;stormTripOutput('',[unknown]);const mixedHtml=tsq('#stormRouteResult').innerHTML;
  tsq('#stormOrigin').value='Incline Village';stormTripOutput('',[pureResult]);const nvHtml=tsq('#stormRouteResult').innerHTML;
  return {safe,back,late,unknown,unverified,pureResult,mixedHtml,nvHtml,eligible:stormWindowEligible(safe,6),eligibleUnknown:stormWindowEligible(unverified,6)};
 })()`));
 assert.deepEqual(r.safe.passTimings.map(t=>t.name),['Donner Summit','Mt. Rose Highway summit']);
 assert.deepEqual(r.back.passTimings.map(t=>t.name),['Mt. Rose Highway summit','Donner Summit']);
 assert.equal(r.safe.passTiming.kind,'no-onset');assert.equal(r.eligible,true);
 assert.equal(r.late.passTiming.kind,'overlap');assert.equal(r.late.passTiming.name,'Mt. Rose Highway summit');
 assert.equal(r.unknown.passTiming.kind,'unknown');assert.match(r.unknown.passTiming.reason,/301 ft above.*300 ft/);
 assert.equal(r.unverified.passTiming.kind,'unknown');assert.equal(r.eligibleUnknown,false);
 assert.equal(r.pureResult.passTimings[0].name,'Mt. Rose Highway summit');
 assert.match(r.mixedHtml,/Donner Summit · ETA .*Mt\. Rose Highway summit · ETA /s);
 assert.match(r.mixedHtml,/No matching current Caltrans segment time available.*Nevada segment durations are not verified/);
 assert.match(r.nvHtml,/No verified Nevada segment duration/);
 assert.doesNotMatch(r.nvHtml,/No matching current Caltrans segment time available/);
});

test('W08/W12 named route, swap, estimate and horizon persist across refresh but stale results and in-page watches never restore',()=>{
 const a=page({now:new Date(now).toISOString()});
 const fire=(p,id,type)=>p.elements.get(id).handlers[type].forEach(fn=>fn());
 a.elements.get('stormOrigin').value='Mt. Rose ski area';fire(a,'stormOrigin','change');
 a.elements.get('stormDestination').value='Reno';fire(a,'stormDestination','change');
 a.elements.get('stormDuration').value='55';fire(a,'stormDuration','input');
 a.elements.get('stormHorizon').value='12';fire(a,'stormHorizon','change');
 a.run("stormTripState.results=[{test:'stale result'}];stormTripState.watch=true;stormTripState.radar={test:'stale radar'}");
 const stored=Object.fromEntries(a.storage),prefs=JSON.parse(stored['ts-stormTripSelection-v1']);
 assert.deepEqual(prefs,{origin:'Mt. Rose ski area',destination:'Reno',duration:55,horizon:12,durationConfirmed:true});
 const b=page({now:new Date(now+5*minute).toISOString(),stored});
 assert.equal(b.elements.get('stormOrigin').value,'Mt. Rose ski area');assert.equal(b.elements.get('stormDestination').value,'Reno');
 assert.equal(b.elements.get('stormDuration').value,'55');assert.equal(b.elements.get('stormHorizon').value,'12');
 assert.deepEqual(plain(b.run('stormSelection().route.names')),['Mt. Rose ski area','SR-431 Bulls Eye','South Reno','Reno']);
 assert.match(b.elements.get('stormRouteResult').textContent,/Saved route and estimate restored.*Compare departures for current data/);
 assert.equal(b.run('stormTripState.results'),null);assert.equal(b.run('stormTripState.watch'),false);assert.equal(b.run('stormTripState.radar'),null);
 fire(b,'stormSwap','click');const c=page({now:new Date(now+6*minute).toISOString(),stored:Object.fromEntries(b.storage)});
 assert.deepEqual(plain(c.run('stormSelection().route.names')),['Reno','South Reno','SR-431 Bulls Eye','Mt. Rose ski area']);
 assert.equal(c.elements.get('stormDuration').value,'55');
 assert.equal(c.run('stormDurationConfirmed()'),false);
 assert.match(c.elements.get('stormRouteResult').textContent,/Confirm the previous estimate/);
 assert.equal(c.elements.get('stormDurationConfirm').hidden,false);
 fire(c,'stormDurationConfirm','click');assert.equal(c.run('stormDurationConfirmed()'),true);
 c.elements.get('stormDuration').value='';fire(c,'stormDuration','input');
 const d=page({stored:Object.fromEntries(c.storage)});assert.equal(d.elements.get('stormDuration').value,'');
 assert.match(d.elements.get('stormRouteResult').textContent,/Enter a drive estimate/);
});

test('route restore validates preferences and rejects malformed, unsupported or unrecognized inputs without stale output',()=>{
 for(const bad of [{origin:'Unknown place',destination:'Reno',horizon:6,duration:40},{origin:'Reno',destination:'Mt. Rose ski area',horizon:99,duration:55},{origin:'Reno',destination:'Mt. Rose ski area',horizon:6,duration:721},{origin:'Reno',destination:'Mt. Rose ski area',horizon:6,duration:'55'},null]){
  const p=page({stored:{'ts-stormTripSelection-v1':JSON.stringify(bad)}});
  assert.equal(p.elements.get('stormOrigin').value,'Vallejo');assert.equal(p.elements.get('stormDestination').value,'Tahoe City');assert.equal(p.run('stormTripState.results'),null);
 }
 const equal=page({stored:{'ts-stormTripSelection-v1':JSON.stringify({origin:'Reno',destination:'Reno',duration:55,horizon:6})}});
 assert.equal(equal.run('stormSelection().route'),null);assert.match(equal.elements.get('stormRouteResult').textContent,/choose different start and destination/);
});

test('W04/W09 pass timing distinguishes current, completed, recurrent and distant modeled wintry periods without certifying road conditions',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
  const at=Date.now(),hour=3600000,sel=stormPairRoute('Incline Village','Mt. Rose ski area'),issued=new Date(at).toISOString(),summit='Mt. Rose Highway summit';
  const make=name=>({name,issuedAt:issued,gridIssuedAt:issued,roadElevationFt:name===summit?8911:null,gridElevationDifferenceFt:name===summit?-200:null,elevationFt:8711,warnings:[],hours:Array.from({length:73},(_,i)=>{const snow=name===summit&&(i<=1||i===9||i===51);return {start:at-hour/2+i*hour,end:at-hour/2+(i+1)*hour,temperatureF:snow?28:48,forecast:snow?'Snow':'Cloudy',precipChance:10,gustMph:15,snowLevelFt:10000,daylight:true}})});
  const pts=sel.route.names.map(make),screen=(departure,data=pts)=>stormRouteScreen(sel.route,data,departure,40,sel.direction,at);
  const current=screen(at),later=screen(at+3*hour),again=screen(at+8.5*hour),far=screen(at+49*hour),farSnow=screen(at+50.5*hour),farAfter=screen(at+52*hour);
  const gap=screen(at+3*hour,pts.map(p=>p.name===summit?{...p,hours:p.hours.filter((h,i)=>i!==2)}:p));
  stormPairMode=true;tsq('#stormOrigin').value='Incline Village';tsq('#stormDestination').value='Mt. Rose ski area';stormTripState.selected=0;
  stormTripOutput('',[current]);const nowHtml=tsq('#stormRouteResult').innerHTML;stormTripOutput('',[later]);const afterHtml=tsq('#stormRouteResult').innerHTML;
  return {current,later,again,far,farSnow,farAfter,gap,nowHtml,afterHtml,eligibleLater:stormWindowEligible(later,6),eligibleFar:stormWindowEligible(far,72),eligibleGap:stormWindowEligible(gap,6)};
 })()`));
 assert.equal(r.current.passTiming.kind,'overlap');assert.equal(r.current.passTiming.onset,null);assert.equal(r.current.passTiming.margin,null);assert.equal(r.current.passTiming.currentWintryAt,now);
 assert.equal(r.later.passTiming.kind,'after-wintry');assert.equal(r.later.passTiming.priorWintryEnd,now+90*minute);assert.equal(r.later.passTiming.nextOnset,now+510*minute);
 assert.equal(r.again.passTiming.kind,'overlap');assert.equal(r.again.passTiming.onset,now+510*minute);assert.equal(r.again.passTiming.currentWintryAt,null);
 assert.equal(r.far.passTiming.kind,'after-wintry');assert.equal(r.far.passTiming.priorWintryEnd,now+570*minute);assert.equal(r.far.passTiming.nextOnset,now+3030*minute);
 assert.equal(r.farSnow.passTiming.kind,'overlap');assert.equal(r.farSnow.passTiming.onset,now+3030*minute);
 assert.equal(r.farAfter.passTiming.kind,'after-wintry');assert.equal(r.farAfter.passTiming.priorWintryEnd,now+3090*minute);assert.ok(r.farAfter.passTiming.through>now+52*3600000);
 assert.equal(r.gap.passTiming.kind,'unknown');assert.equal(r.eligibleLater,true);assert.equal(r.eligibleFar,true);assert.equal(r.eligibleGap,false);
 assert.match(r.nowHtml,/Wintry precipitation already modeled at .*earlier onset unknown/);assert.doesNotMatch(r.nowHtml,/First modeled wintry hour/i);
 assert.match(r.afterHtml,/Pass ETA follows modeled wintry period/);assert.match(r.afterHtml,/Modeled wintry period ended .*Roadway condition unverified/);
});


test('selected trip summary presents dated Pacific departure and arrival, unknown phase and pass timing before optional full comparison',()=>{
 const p=page({now:'2027-01-01T07:30:00Z'});
 const got=plain(p.run(`(()=>{
  stormPairMode=true;tsq('#stormOrigin').value='Vallejo';tsq('#stormDestination').value='Truckee';tsq('#stormHorizon').value='6';
  const {route,direction}=stormSelection(),depart=Date.now();
  const results=[stormRouteScreen(route,[],depart,120,direction,depart),stormRouteScreen(route,[],depart+30*stormMinute,120,direction,depart)];
  stormTripState.selected=0; stormTripOutput('',results);
  const root=tsq('#stormRouteResult'),first=root.innerHTML;
  const matrix={scrollLeft:123},selector={scrollLeft:45};
  root.querySelector=s=>s==='#stormTripMatrixDetails'?{open:true}:s==='.storm-matrix-scroll'?matrix:s==='.storm-selector'?selector:null;
  stormTripState.selected=1;stormTripOutput('',results);
  return {first,second:root.innerHTML,matrixScroll:matrix.scrollLeft,selectorScroll:selector.scrollLeft};
 })()`));
 assert.match(got.first,/Dec 31, 11:30 PM PT/);
 assert.match(got.first,/Jan 1, 1:30 AM PT/);
 assert.match(got.first,/Entered drive estimate<\/small><strong>120 min/);
 assert.match(got.first,/120 min<\/strong><small>Unknown forecast phase/);
 assert.match(got.first,/No complete weather comparison/);
 assert.match(got.first,/Alert coverage incomplete/);
 assert.match(got.first,/id="stormTripMatrixDetails" class="storm-matrix-detail">/);
 const order=['class="storm-selected-panel"','Cross the band before snow','Weather along the selected trip','id="stormTripMatrixDetails"','Moving radar'];
 for(let i=1;i<order.length;i++)assert.ok(got.first.indexOf(order[i-1])>=0 && got.first.indexOf(order[i-1])<got.first.indexOf(order[i]));
 assert.match(got.second,/Jan 1, 12:00 AM PT/);assert.match(got.second,/Jan 1, 2:00 AM PT/);
 assert.match(got.second,/id="stormTripMatrixDetails" class="storm-matrix-detail" open>/);
 assert.equal(got.matrixScroll,123);assert.equal(got.selectorScroll,45);
 assert.doesNotMatch(got.first,/safe to leave|recommended departure/i);
});

test('W04/W09 default and legacy duration cannot authorize a comparison or a background watch; confirmation is direction-specific',async()=>{
 const p=page({now:new Date(now).toISOString()});
 const fire=(id,type)=>p.elements.get(id).handlers[type].forEach(fn=>fn());
 assert.equal(p.elements.get('stormDuration').value,'');
 assert.equal(p.run('stormDurationConfirmed()'),false);
 assert.equal(p.elements.get('stormDurationConfirm').hidden,true);
 await p.run('stormTripCheck()');
 assert.match(p.elements.get('stormRouteResult').textContent,/enter a whole-minute drive estimate/);
 const old={origin:'Vallejo',destination:'Tahoe City',duration:220,horizon:6};
 const q=page({stored:{'ts-stormTripSelection-v1':JSON.stringify(old)}});
 assert.equal(q.elements.get('stormDuration').value,'220');
 assert.equal(q.run('stormDurationConfirmed()'),false);
 assert.equal(q.elements.get('stormDurationConfirm').hidden,false);
 await q.run('stormTripCheck()');
 assert.match(q.elements.get('stormRouteResult').textContent,/Confirm the drive estimate/);
 await q.run('stormEnableBackground()');
 assert.equal(q.run('stormSavedWatches().length'),0);
 q.elements.get('stormDurationConfirm').handlers.click.forEach(fn=>fn());
 assert.equal(q.run('stormDurationConfirmed()'),true);
 q.elements.get('stormHorizon').value='12';q.elements.get('stormHorizon').handlers.change.forEach(fn=>fn());
 assert.equal(q.run('stormDurationConfirmed()'),true);
 q.elements.get('stormSwap').handlers.click.forEach(fn=>fn());
 assert.equal(q.elements.get('stormDuration').value,'220');
 assert.equal(q.run('stormDurationConfirmed()'),false);
 await q.run('stormTripCheck()');
 assert.match(q.elements.get('stormRouteResult').textContent,/Confirm the drive estimate/);
 await q.run('stormEnableBackground()');
 assert.equal(q.run('stormSavedWatches().length'),0);
 p.elements.get('stormDuration').value='220.5';fire('stormDuration','input');
 assert.equal(p.run('stormDurationConfirmed()'),false);
 p.elements.get('stormDuration').value='65';fire('stormDuration','input');
 assert.equal(p.run('stormDurationConfirmed()'),true);
 assert.equal(p.elements.get('stormDurationConfirm').hidden,true);
});

test('W04/W09 phase labels conserve rounded total and retain travel order at tied westbound ETAs',()=>{
 const p=page({now:new Date(now).toISOString()});
 const result=plain(p.run(`(()=>{
  const observed={totals:{lower:61.5,rain:115,wet:0,mixed:0,snow:43.5,unknown:0}};
  const best={totals:{lower:205.5,rain:0,wet:0,mixed:0,snow:14.5,unknown:0}};
  const trip=stormRouteScreen(stormRoutes.south,[],Date.now(),5,'west');
  return {observed:stormDisplayMinutes(observed),best:stormDisplayMinutes(best),bars:stormTripBars(observed),trip,reverse:[...stormRoutes.south.names].reverse()};
 })()`));
 assert.deepEqual(result.observed,{lower:61,rain:115,wet:0,mixed:0,snow:44,unknown:0});
 assert.deepEqual(result.best,{lower:205,rain:0,wet:0,mixed:0,snow:15,unknown:0});
 assert.equal(Object.values(result.observed).reduce((a,b)=>a+b,0),220);
 assert.equal(Object.values(result.best).reduce((a,b)=>a+b,0),220);
 assert.match(result.bars,/Lower precip 61 min, Rain 115 min, Snow \/ ice 44 min/);
 assert.deepEqual(result.trip.rows.map(r=>r.name),result.reverse);
 assert.equal(new Set(result.trip.rows.map(r=>r.at)).size<result.trip.rows.length,true);
 assert.equal(Object.values(result.trip.totals).reduce((a,b)=>a+b,0),5);
});
