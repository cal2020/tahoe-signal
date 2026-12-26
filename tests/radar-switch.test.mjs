import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
test('switching between Tahoe and Pacific keeps the radar playing, at the same time, where the radar is shown',async()=>{
 const a=page({now:'2026-12-26T22:40:00Z'});await a.settle();a.elements.set('radarLayer',{innerHTML:''});
 a.run("globalThis.timers=0;setTimeout=()=>++timers;radarFrame=async()=>{};radarPaintExtent=()=>{};radarState.frames=[{at:1},{at:2},{at:3}];radarState.index=1");
 for(const [view,resumes] of [['weather',1],['overview',1],['roads',0]]){
  a.run("state.view='"+view+"';radarState.playing=true;timers=0");
  for(const extent of ['pacific','tahoe']){
   a.run('timers=0');await a.run('radarToggleExtent()');
   assert.equal(a.run('radarState.extent'),extent);assert.equal(a.run('radarState.index'),1);assert.equal(a.run('timers'),resumes,view+' '+extent);
  }
 }
 a.run("state.view='weather';radarState.playing=false;timers=0");await a.run('radarToggleExtent()');assert.equal(a.run('timers'),0,'a paused radar stays paused');
});
