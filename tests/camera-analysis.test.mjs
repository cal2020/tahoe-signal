import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createCameraAnalysis} from '../scripts/camera-analysis.mjs';
import {cameraDispatchPoint,fetchReturnCameras,returnCameraLocation} from '../worker/camera-source.js';
import {fetchChpIncidents} from '../worker/chp.js';
import worker from '../dist/server/index.js';

const jpeg='https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atkingvalewb/hwy80atkingvalewb.jpg';
const now=Date.parse('2026-12-29T01:04:58Z');
const stamp=age=>new Date(now-age*1000).toUTCString();
const pixels=n=>new Uint8ClampedArray(96*54*4).fill(n);
test('camera readings require an approved image and a recent source file time, independent of directory freshness',()=>{
 const {accepts,inspect}=createCameraAnalysis();
 for(const invalid of [jpeg.replace('d3','d2'),jpeg.replace('https','http'),jpeg.replace('cwwp2','user@cwwp2'),jpeg.replace('.gov/','.gov.example.org/'),jpeg.replace('.jpg','.html')])assert.equal(accepts(invalid),false);
 assert.ok(accepts(jpeg+'?ts_frame=123'));
 assert.match(inspect(jpeg,null,pixels(0),now),/time unavailable/);
 assert.match(inspect(jpeg,stamp(-100),pixels(0),now),/invalid/);
 assert.match(inspect(jpeg,stamp(301),pixels(0),now),/over 5 minutes old/);
 assert.match(inspect(jpeg,stamp(30),null,now),/analysis unavailable/);
 assert.match(inspect(jpeg,stamp(108),pixels(8),now),/Dec 28.*5:03:10 PM PT.*Very dark/);
 assert.match(inspect(jpeg,stamp(180),pixels(8),now),/older than/);
});
test('camera comparisons use only distinct, recent files at the same camera and make no traffic inference',()=>{
 const {inspect}=createCameraAnalysis();
 assert.match(inspect(jpeg,stamp(120),pixels(120),now),/Low image contrast/);
 assert.match(inspect(jpeg,stamp(120),pixels(120),now),/No newer file timestamp/);
 const bright=inspect(jpeg+'?ts_frame=7',stamp(60),pixels(255),now);
 assert.match(bright,/Very bright image.*100% of sampled pixels changed/);
 const same=inspect(jpeg,stamp(0),pixels(255),now);
 assert.match(same,/No large pixel changes/);
 assert.doesNotMatch(bright+same,/traffic|open|closed|clear|ice|snow|lane/i);
 assert.doesNotMatch(inspect(jpeg.replaceAll('kingvalewb','donnersummit'),stamp(0),pixels(120),now),/since/);
 assert.doesNotMatch(inspect(jpeg,stamp(-361),pixels(0),now+361000),/since/);
});
test('decoded Caltrans images are analyzed in memory, released and never sent elsewhere',async()=>{
 const requests=[],released=[],note={};
 const context=vm.createContext({Date,AbortSignal,URL:class extends URL{
  static createObjectURL(){return 'blob:local'}
  static revokeObjectURL(u){released.push(u)}
 },document:{createElement:type=>{assert.equal(type,'canvas');return {getContext:()=>({drawImage(){},getImageData:()=>({data:pixels(9)})})}}},
 fetch:async(url,init)=>{requests.push({url,init});return new Response('frame',{headers:{'Content-Type':'image/jpeg','Last-Modified':new Date().toUTCString()}})}});
 const camera=vm.runInContext('('+createCameraAnalysis.toString()+')()',context);
 const img={dataset:{frame:jpeg},naturalWidth:640,naturalHeight:480,isConnected:true,closest:()=>({querySelector:()=>note}),decode:async()=>{}};
 await camera.sample(img);
 assert.equal(requests.length,1);assert.equal(requests[0].url,jpeg);
 assert.equal(requests[0].init.credentials,'omit');assert.equal(requests[0].init.redirect,'error');
 assert.match(note.textContent,/Very dark image/);assert.deepEqual(released,['blob:local']);
 context.fetch=async()=>{throw Error('camera is unreachable')};
 await camera.sample(img);assert.match(note.textContent,/analysis unavailable/);assert.equal(img.src,jpeg);
});
test('nearby camera selection preserves the incident route and excludes offline, distant and unrelated images',()=>{
 const {nearIncident}=createCameraAnalysis();
 const point=cameraDispatchPoint('<LATLON>"38558869:121379451"</LATLON>');
 assert.deepEqual(point,{lat:38.558869,lon:-121.379451});
 assert.equal(cameraDispatchPoint('<LATLON>"34558869:121379451"</LATLON>'),undefined);
 const c=(route,latitude,inService='true')=>({location:{route,latitude,longitude:point.lon},inService});
 const cameras=[c('US-50',38.61),c('I-80',38.56),c('US-50',38.56,'false'),c('US-50',38.57),c('US-50',38.9)];
 const hits=nearIncident({point,road:'50'},cameras,(a,b)=>69*Math.abs(a.lat-b.lat));
 assert.deepEqual(hits.map(x=>x.c),[cameras[3],cameras[0]]);
 assert.deepEqual(nearIncident({road:'50'},cameras,()=>1),[]);
});
test('dispatch coordinates require matching report ID, route, time and direction and drop duplicate logs',async()=>{
 const id='261228SA0626',time='Dec 28 2026 4:22PM',location='Us50 W / Watt Ave';
 const row='<li><a href="incident.aspx?id='+id+'"><h3>Traffic Hazard</h3><p>East Sac</p><p>'+location+'</p><p>'+time+'</p></a></li>';
 const log='<Log ID = "'+id+'"><LogTime>"'+time+'"</LogTime><Location>"'+location+'"</Location><LATLON>"38558869:121379451"</LATLON></Log>';
 const read=async xml=>(await fetchChpIncidents(async url=>{
  if(url.includes('sa_xml'))return new Response('<State>'+xml+'</State>',{headers:{date:stamp(0)}});
  return new Response('<ul><li><h2>Traffic for Sacramento</h2></li>'+row+'<li></li></ul><a href="#">Back to Top</a>');
 },now,true)).incidents[0];
 assert.deepEqual((await read(log)).point,{lat:38.558869,lon:-121.379451});
 for(const invalid of [log+log,log.replace(' W /',' E /'),log.replace('Us50','I80'),log.replace('4:22PM','4:12PM'),log.replace(id,'261228SA0627')]){
  assert.equal((await read(invalid)).point,undefined);
 }
});
test('return camera inventory covers Sacramento through Vallejo with partial outages reported separately',async()=>{
 const val={route:'I-80',county:'Solano',latitude:38.11,longitude:-122.23};
 const howe={route:'US-50',county:'Sacramento',latitude:38.56,longitude:-121.41};
 assert.ok(returnCameraLocation(val));assert.ok(returnCameraLocation(howe));
 assert.equal(returnCameraLocation({...val,county:'Contra Costa'}),false);
 assert.equal(returnCameraLocation({...howe,route:'I-5'}),false);
 const d=await fetchReturnCameras(async url=>{
  if(url.includes('/d4/'))throw Error();
  return {data:[{cctv:{location:howe,imageData:{static:{currentImageURL:jpeg}}}}]};
 });
 assert.equal(d.cameras.length,1);assert.ok(d.districts.find(d=>d.district===4).unavailable);
});
test('the deployed page embeds browser checks and permits only the required Caltrans camera directories',async()=>{
 const response=await worker.fetch(new Request('https://tahoe.test/'));
 const html=await response.text(),policy=response.headers.get('Content-Security-Policy');
 assert.match(html,/const cameraInterpreter=\(function createCameraAnalysis/);
 assert.match(html,/data-cam-incident/);assert.match(html,/cameraInterpreter\?\.watch/);
 assert.doesNotMatch(html,/__CAMERA_ANALYSIS__/);
 for(const district of [3,4,10])assert.ok(policy.includes('https://cwwp2.dot.ca.gov/data/d'+district+'/cctv/image/'));
});
test('scattered bright red highlights invite a visual check without attributing a cause or a vehicle count',()=>{
 const {inspect}=createCameraAnalysis();
 const p=pixels(110);
 for(const j of [22,23,24,25,2000,2001,2002,2003])p[4*j]=224;
 const cue=inspect(jpeg,stamp(10),p,now);
 assert.match(cue,/Multiple bright red areas/);assert.doesNotMatch(cue,/vehicles|brake lights|blocked|stopped|traffic jam/i);
});

test('a later file timestamp with unchanged sampled pixels explicitly flags possible frozen imagery, not roadway status',()=>{
 const {inspect}=createCameraAnalysis();
 inspect(jpeg,stamp(120),pixels(100),now);
 const later=inspect(jpeg,stamp(60),pixels(100),now);
 assert.match(later,/File updated.*No large pixel changes.*Sampled image unchanged; camera may be frozen/);
 assert.match(later,/Check the source overlay/);
 const next=inspect(jpeg,stamp(0),pixels(101),now);
 assert.match(next,/No large pixel changes/);assert.doesNotMatch(next,/may be frozen/);
 assert.match(inspect(jpeg,stamp(0),pixels(101),now),/No newer file timestamp; image may be frozen/);
 assert.doesNotMatch(later,/road clear|traffic flowing|mph|traction|shutter time/i);
});
