import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
import {createCameraAnalysis} from '../scripts/camera-analysis.mjs';
const now=Date.parse('2026-12-31T22:50:00Z'),stamp=age=>new Date(now-age*60000).toISOString();
test('D06 controlled replay: current wet pavement, stale freezing reading, missing station, unchanged newer camera file',async()=>{
 const data={retrievedAt:stamp(0),points:[
  {name:'US-50 Eastbound at Riverton Barn',route:'US-50',direction:'Eastbound',key:'fresh',observedAt:stamp(3),conditions:['Wet'],surfaceF:[35.1],airF:34,stale:false,unavailable:false},
  {name:'I-80 Westbound at Donner Summit',route:'I-80',direction:'Westbound',key:'expired',observedAt:stamp(40),conditions:['Snow/Ice Warning'],surfaceF:[30.2],stale:true,unavailable:true,reason:'expired',previous:{observedAt:stamp(40),conditions:['Snow/Ice Warning'],surfaceF:[30.2],stale:false,unavailable:false}},
  {name:'US-50 Echo Summit',route:'US-50',key:'missing',observedAt:null,conditions:[],surfaceF:[],stale:true,unavailable:true,reason:'expected station not listed'}
 ]};
 const p=page({now:stamp(0)});await p.settle();
 p.run('geoMap.pavement='+JSON.stringify(data)+';geoMap.pavementFailed=false;renderPavementEvidence()');
 const markup=p.elements.get('pavementEvidence').innerHTML;
 assert.match(markup,/1 of 3 known or listed stations report usable pavement conditions/);
 assert.match(markup,/Riverton Barn[\s\S]*Wet · 35\.1°F surface · Air 34°F · Dec 31, 2:47 PM PT/);
 assert.match(markup,/Donner Summit[\s\S]*Surface unknown · expired[\s\S]*Last saved measurement · historical only · Snow\/Ice Warning · 30\.2°F surface/);
 assert.match(markup,/Echo Summit[\s\S]*Surface unknown · expected station not listed/);
 assert.match(markup,/Air temperature alone cannot confirm ice/);
 const {inspect}=createCameraAnalysis(),camera='https://cwwp2.dot.ca.gov/data/d3/cctv/image/hwy80atkingvalewb/hwy80atkingvalewb.jpg',pixels=new Uint8ClampedArray(96*54*4).fill(120);
 inspect(camera,stamp(2),pixels,now);
 const cue=inspect(camera,stamp(1),pixels,now);
 assert.match(cue,/File updated Dec 31, 2:49:00 PM PT.*camera may be frozen/);
 assert.doesNotMatch(cue,/traction|mph|clear road|traffic flowing|shutter time/i);
 assert.doesNotMatch(markup,/safe to drive|corridor clear|mph/);
});
