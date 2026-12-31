import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {stormRadarTileTarget,stormRadarResponse} from '../worker/storm-radar.js';
const now=Date.parse('2026-12-31T19:10:00Z'),minute=60000;
test('public radar relay accepts only recent canonical regional tile indices',async()=>{
 const url='https://signal.example/api/storm-radar-tile?at='+now+'&x=41&y=98';
 assert.match(stormRadarTileTarget(url,now),/mesonet1\.agron\.iastate\.edu.*lcref-202612311910\/8\/41\/98\.png$/);
 for(const invalid of [url+'&lat=38.1234',url.replace('x=41','x=1'),url.replace('y=98','y=0'),url.replace(String(now),String(now-61*minute)),url+'&x=42',url.replace(String(now),String(now+2*minute))])assert.equal(stormRadarTileTarget(invalid,now),null);
 const png=new Uint8Array(33);png.set([137,80,78,71,13,10,26,10],0);png.set([73,72,68,82],12);new DataView(png.buffer).setUint32(16,256);new DataView(png.buffer).setUint32(20,256);
 const r=await stormRadarResponse(new Request(url),null,async target=>{assert.equal(target,stormRadarTileTarget(url,now));return new Response(png,{headers:{'Content-Type':'image/png'}})},now);
 assert.equal(r.status,200);assert.equal(r.headers.get('Content-Type'),'image/png');
 assert.equal((await stormRadarResponse(new Request(url),null,async()=>new Response('<html>error</html>',{headers:{'Content-Type':'image/png'}}),now)).status,502);
 assert.equal((await stormRadarResponse(new Request(url,{method:'POST'}),null,async()=>{throw Error('should not fetch')},now)).status,405);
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
test('radar crossing follows the moving vehicle and does not extrapolate beyond mask or 90 minutes',()=>{
 const p=page({now:new Date(now).toISOString()});
 const r=plain(p.run(`(()=>{
  const at=Date.now(),route=stormRoutes['80'],bounds=stormTileBounds(stormRoutePixel(route,'east',.5)),mask=new Uint8Array(bounds.width*bounds.height);
  const start=stormRoutePixel(route,'east',0),x=Math.round(start.x-bounds.x*256);
  for(let y=0;y<bounds.height;y++)for(let i=Math.max(0,x-45);i<x+45;i++)mask[y*bounds.width+i]=1;
  const radar={at,bounds,mask,motion:{dx:0,dy:0,disagreement:0}};
  const trip={departure:at,arrival:at+220*60000};
  const drive=stormRadarDrive(radar,route,'east',trip),late=stormRadarDrive(radar,route,'east',{departure:at+100*60000,arrival:at+320*60000});
  return {drive,late,far:stormRadarAt(radar,start,at+91*60000),edge:stormRadarAt(radar,{x:0,y:0},at)}
 })()`));
 assert.ok(r.drive.rows.some(row=>row.state==='echo'));assert.ok(r.drive.exit);assert.equal(r.late.rows.length,0);assert.equal(r.far,'unknown');assert.equal(r.edge,'unknown');
});
test('route display presents comparative matrix, separate hazards, and moving-radar controls',()=>{
 const p=page({now:new Date(now).toISOString()});
 p.run(`stormTripState.selected=0;stormTripOutput('',[stormRouteScreen(stormRoutes['80'],[],Date.now(),220,'east')])`);
 const html=p.elements.get('stormRouteResult').innerHTML;
 assert.match(html,/No complete weather comparison/);assert.match(html,/Route weather by departure/);assert.match(html,/Cross the band before snow/);assert.match(html,/Moving radar/);assert.match(html,/Alert coverage incomplete/);assert.match(html,/no background notifications/);
 assert.ok(p.elements.has('stormHorizon'));assert.doesNotMatch(html,/safe to leave|recommended departure/i);
});
