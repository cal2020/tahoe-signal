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
