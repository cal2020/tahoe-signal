import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../app.html',import.meta.url),'utf8');
const start=app.indexOf('const radarExtents=');
const end=app.indexOf('function radarControls()',start);
assert.ok(start>=0&&end>start);
function harness(){
 const elements=new Map(),frames=[],timers=[];
 const tsq=id=>{if(!elements.has(id))elements.set(id,{textContent:'',innerHTML:'',setAttribute(k,v){this[k]=v},getBoundingClientRect(){return {height:100,top:900}}});return elements.get(id)};
 const factory=new Function('esc','tsq','window','radarFrame','radarAdvance','state','clearTimeout','setTimeout',app.slice(start,end)+'\nreturn {radarExtents,radarState,radarTiles,radarMarker,radarToggleExtent,radarOpen};');
 const radar=factory(x=>x,tsq,{scrollY:20,scrollTo(opts){frames.push(opts)}},async()=>{frames.push('frame')},()=>{},{view:'overview'},()=>{},(cb,delay)=>{timers.push(delay);return 1});
 return {...radar,tsq,frames,timers};
}
test('Tahoe and Pacific tile sets use matching map and radar geometry',()=>{
 const r=harness();
 for(const [extent,z] of [['tahoe',8],['pacific',5]]){
  const base=r.radarTiles(null,extent),overlay=r.radarTiles('test-layer',extent);
  assert.equal((base.match(/<img/g)||[]).length,6);
  assert.equal((overlay.match(/<img/g)||[]).length,6);
  assert.ok(base.includes('/tile/'+z+'/'));
  assert.ok(overlay.includes('/test-layer/'+z+'/'));
  assert.deepEqual([...base.matchAll(/style="([^"]+)"/g)].map(x=>x[1]),[...overlay.matchAll(/style="([^"]+)"/g)].map(x=>x[1]));
  for(const marker of r.radarExtents[extent].markers){
   const p=r.radarMarker(...marker,extent).match(/left:([\d.-]+)%;top:([\d.-]+)%/);
   assert.ok(+p[1]>=0&&+p[1]<=100&&+p[2]>=0&&+p[2]<=100,marker[0]+' outside bounds');
  }
 }
 assert.ok(r.radarExtents.pacific.z<r.radarExtents.tahoe.z);
});
test('extent toggle preserves time and playback state and switches back',async()=>{
 const r=harness();
 r.radarState.frames=[{at:100},{at:200}];r.radarState.index=1;r.radarState.playing=true;
 await r.radarToggleExtent();
 assert.equal(r.radarState.extent,'pacific');assert.equal(r.radarState.index,1);assert.equal(r.radarState.playing,true);assert.equal(r.timers.length,1);
 assert.ok(r.tsq('#radarBase').innerHTML.includes('/tile/5/'));assert.match(r.tsq('#radarCoverage').textContent,/Offshore radar coverage is limited/);
 await r.radarToggleExtent();assert.equal(r.radarState.extent,'tahoe');assert.equal(r.radarState.index,1);assert.equal(r.timers.length,2);
 assert.ok(r.tsq('#radarBase').innerHTML.includes('/tile/8/'));
});
test('overview radar shortcut scrolls below sticky header',()=>{
 const r=harness();r.tsq('#radarPanel').hidden=false;r.radarOpen();
 assert.equal(r.frames.at(-1).top,808);
 assert.match(app,/data-action="radar"[^>]*>/);
});
test('outlook summary includes dated labels for snow and both freezing lists',()=>{
 assert.match(app,/function forecastPeriodLabel\(p\)/);
 assert.ok((app.match(/map\(forecastPeriodLabel\)/g)||[]).length>=3);
 const match=app.match(/function forecastPeriodLabel\(p\)\{[^\n]+?\}/);
 assert.ok(match);
 const label=new Function(match[0]+';return forecastPeriodLabel')();
 assert.equal(label({name:'Thursday Night',startTime:'2026-12-25T02:00:00Z'}),'Thursday Night (Dec 24)');
});
