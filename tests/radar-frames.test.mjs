import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
async function radar(){
 const a=page({now:'2026-12-26T22:40:00Z'});await a.settle();
 a.elements.set('radarLayer',{innerHTML:'',shown:null,replaceChildren(...x){this.shown=x}});
 for(const id of ['radarSeek','radarFrameTime','radarExtentName','radarBase','radarMarkers','radarCoverage'])a.elements.set(id,{value:'',textContent:'',innerHTML:''});
 a.elements.set('radarMode',{value:'past'});a.elements.set('radarExtentToggle',{textContent:'',setAttribute(){}});
 // Images answer as each test says; waits are recorded, never served.
 a.run(`globalThis.good=true;globalThis.waits=[];globalThis.asked=[];setTimeout=(f,ms)=>waits.push(ms);
  Image=class{set src(v){this.url=v;asked.push(v)}get src(){return this.url||''}};
  document.createElement=()=>({innerHTML:'',children:['picture'],querySelectorAll(){return Array.from({length:6},()=>({style:{},naturalWidth:good?256:0,complete:true,addEventListener(){}}))}});
  radarState.frames=[0,1,2,3,4,5].map(i=>({at:Date.parse('2026-12-26T20:00:00Z')+i*1800000,layer:'frame-'+i}));radarState.index=0`);
 return {...a,stamp:()=>a.elements.get('radarFrameTime').textContent,layer:a.elements.get('radarLayer')};
}
test('slow radar images get twenty seconds',async()=>{const a=await radar();await a.run('radarFrame()');assert.deepEqual([...new Set(a.run('waits.join()').split(','))],['20000'])});
test('while playing, the next frames are fetched early, current frame first, each once',async()=>{
 const a=await radar();await a.run('radarFrame()');assert.equal(a.run('asked.length'),0,'a still picture fetches nothing extra');
 a.run('radarState.playing=true');await a.run('radarFrame()');
 assert.deepEqual([...new Set(a.run('asked.join()').match(/frame-\d/g))],['frame-0','frame-1','frame-2','frame-3']);
 a.run('radarState.index=1');await a.run('radarFrame()');assert.equal(a.run('asked.length'),30,'only frame 4 is new');
});
test('a frame that does not load leaves the last picture up under its own time',async()=>{
 const a=await radar();await a.run('radarFrame()');const shown=a.layer.shown,first=a.stamp();assert.match(first,/12:00 PM/);
 a.layer.shown='kept';a.run('good=false;radarState.index=1');await a.run('radarFrame()');
 assert.equal(a.layer.shown,'kept');assert.ok(a.stamp().startsWith(first));assert.match(a.stamp(),/still shown because .*12:30 PM.* did not load/);
 a.run('good=true;radarState.index=2');await a.run('radarFrame()');assert.deepEqual(a.layer.shown,shown);assert.match(a.stamp(),/1:00 PM/);assert.doesNotMatch(a.stamp(),/still shown/);
});
test('after switching the map area, an old time is never put on an empty map',async()=>{
 const a=await radar();await a.run('radarFrame()');a.run('good=false');await a.run('radarToggleExtent()');
 assert.match(a.stamp(),/No imagery loaded/);assert.doesNotMatch(a.stamp(),/still shown/);
});
