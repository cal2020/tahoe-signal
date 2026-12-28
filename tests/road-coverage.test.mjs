import test from 'node:test';
import assert from 'node:assert/strict';
import {page,checkpoints} from './page-harness.mjs';
import {fetchChainPoints} from '../worker/observations.js';

const now='2026-12-28T09:36:00Z';
const clear='No traffic restrictions are reported for this area.';
const words=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const state=async data=>{
 const roads=['80','50','88','89','267'].map(id=>({id,status:'clear',report:clear,fetchedAt:now}));
 const app=page({now,roads});await app.settle();
 app.run('supplementalState.chains={data:'+JSON.stringify(data)+'};renderRoads();drawDecisionViews()');
 return app;
};
test('an unavailable district cannot hide an active closure reported by another district',async()=>{
 const data=checkpoints(now,[{route:'SR-89',status:'RC',direction:'North',name:'Emerald Bay'}]);
 data.districts[1].unavailable=true;
 const app=await state(data);
 for(const row of [app.elements.get('statusBanner').innerHTML,app.elements.get('routeList').innerHTML,app.run("tripRoadMarkup('89')")])
  assert.match(words(row),/Closed at North · Emerald Bay · reports differ/);
 app.run("supplementalState.chains.failed=true");
 assert.doesNotMatch(app.run("tripRoadMarkup('89')"),/No restrictions/);
 app.run("Object.assign(state.roads.find(r=>r.id==='89'),{status:'chains',report:'Chains required'})");
 assert.match(words(app.run("tripRoadMarkup('89')")),/Chain controls · prior closure or hold unverified/);
});
test('Caltrans CA-28 supplement is distinct from Nevada in the Mt. Rose plan, routes, and road board',async()=>{
 const entry={inService:'true',index:7,location:{route:'SR-28',locationName:'Kings Beach',latitude:39.24,longitude:-120.02,direction:'East'},
  statusData:{status:'R-2'},recordTimestamp:{recordDate:'2026-12-28',recordTime:'01:33:02'}};
 const data=await fetchChainPoints(async url=>({data:[{cc:url.includes('/d3/')?entry:{...entry,inService:'false'}}]}));
 data.retrievedAt=now;
 assert.equal(data.points.length,1);
 const app=await state(data);
 for(const row of ['statusBanner','routeCards','roadScopeGrid','resortCards'])
  assert.match(words(app.elements.get(row).innerHTML),/SR-28 · CA.*\bR-2\b/);
 assert.match(words(app.run("tripRoadMarkup('CA-28')")),/R-2 · East · Kings Beach/);
 assert.doesNotMatch(words(app.run("tripRoadMarkup('SR-28')")),/\bR-2\b/);
 app.clock.now+=31*60000;
 assert.match(words(app.run("tripRoadMarkup('CA-28')")),/Checkpoints unknown/);
 assert.doesNotMatch(app.run("tripRoadMarkup('CA-28')"),/\bR-2\b|No restrictions/);
});
