import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {page,checkpoints,plain} from './page-harness.mjs';

const now='2027-01-01T22:03:00Z', older='2027-01-01T18:39:00Z';
const source=readFileSync('app.html','utf8');
const nv={route:'SR-431',segments:[
 {id:'one',segment:'Incline Lake to Mt. Rose',status:'Chains Required, All Vehicles except 4-wheel drive with Snow tires',sourceStale:false,observedAt:older},
 {id:'two',segment:'Mt. Rose to Old Mt. Rose Highway',status:'Road Closed',sourceStale:false,observedAt:older},
 {id:'disputed',segment:'Timberline to Thomas Creek',status:'Road Closed',sourceConflict:['Road Closed','Chains Required'],constraintReports:['Road Closed','Chains Required'],observedAt:now},
],
 incidentsAt:now,incidents:[{id:'a',observedAt:older,direction:'Both',location:'Mt Rose Summit Parking Lot',lanes:'All lanes blocked - use other routes',fullClosure:true},
 {id:'b',observedAt:older,direction:'Northbound',location:'Wedge Parkway',lanes:'Shoulder blocked'}],
 signs:{rows:[{place:'SR-431 (Mt. Rose) NB WA2.6',direction:'Northbound',observedAt:now,phases:['CHAINS OR 4WD W/ SNOW TIRES REQ','LARGE TRUCKS PROHIBITED']}]}};

test('road overview keeps current restrictions and stale source clocks but directs duplicate details to the guide and route',async()=>{
 const p=page({now,nevada:{retrievedAt:now,groups:[nv]}});await p.settle();
 p.run('supplementalState.nevada={data:'+JSON.stringify({retrievedAt:now,groups:[nv]})+'};renderRoadScope()');
 const html=p.elements.get('roadScopeGrid').innerHTML;
 assert.match(html,/Full directional report/);
 assert.match(html,/511 sign: CHAINS OR 4WD W\/ SNOW TIRES REQ \/ LARGE TRUCKS PROHIBITED/);
 assert.match(html,/Not recently confirmed/);assert.match(html,/Jan 1, 10:39 AM PT/);
 assert.match(html,/Earlier possible blockage · Both · Mt Rose Summit Parking Lot · Jan 1, 10:39 AM PT · current effect unknown/);
 assert.match(html,/1 other earlier traffic listing in full report/);
 assert.doesNotMatch(html,/Wedge Parkway|Shoulder blocked/);
 assert.match(p.run('nvDisplayLabel('+JSON.stringify(nv)+',false)'),/Wedge Parkway · Shoulder blocked/);
 assert.ok(source.indexOf('id="chainRequirementGuide"')<source.indexOf('id="roadScopeGrid"'));
 assert.match(source,/chip\(info\[r.id\].label\+' · CA',roadStatusLabel\(r\),freshness/);
});

test('older Nevada list is a closed disclosure; route jump opens it and keeps every location and condition',async()=>{
 const p=page({now});await p.settle();
 const html=p.run('(()=>{const root={};renderNevadaGroups('+JSON.stringify({retrievedAt:now,groups:[nv]})+',root);return root.innerHTML})()');
 const start=html.indexOf('<details id="nvListed-SR-431">');assert.ok(start>0);
 assert.match(html.slice(0,start),/Timberline to Thomas Creek/);
 assert.doesNotMatch(html.slice(0,start),/Incline Lake to Mt. Rose/);
 assert.match(html.slice(start),/Older notices still listed by Nevada 511 · 2 · not recently confirmed/);
 assert.match(html.slice(start),/Mt. Rose to Old Mt. Rose Highway.*511 lists: Road Closed/);
 assert.match(html.slice(start),/Incline Lake to Mt. Rose.*Source update Jan 1, 10:39 AM PT/);
 const open=plain(p.run(`(()=>{let listed={open:false},other={open:false},target={focus(){},scrollIntoView(){}};const old=document.querySelector;document.querySelector=s=>s==='#nvDetail-SR-431'?target:s==='#nvListed-SR-431'?listed:s==='#nvSegments-SR-431'?other:old(s);state.view='roads';openNevadaRoad('SR-431');document.querySelector=old;return [listed.open,other.open]})()`));
 assert.deepEqual(open,[true,true]);
});

test('checkpoint layout leaves closures, holds, R-3 and truck turnarounds visible while preserving each detailed ordinary chain record',async()=>{
 const p=page({now});await p.settle();
 const data=checkpoints(now,[
  {route:'I-80',name:'Truckee',direction:'West',status:'RC'},
  {route:'I-80',name:'Donner Summit',direction:'East',status:'HT'},
  {route:'I-80',name:'Colfax',direction:'East',status:'R-3'},
  {route:'I-80',name:'Boca',direction:'East',status:'TTA'},
  {route:'I-80',name:'Rainbow',direction:'East',status:'R-2',description:'Exact source chain wording'},
  {route:'I-80',name:'Kingvale',direction:'West',status:'MAX'},
 ]);
 p.run('renderSupplemental("chains",'+JSON.stringify(data)+',tsq("#chainPoints"))');
 const markup=p.elements.get('chainPoints').innerHTML, start=markup.indexOf('<details id="chainCurrent-I-80">');
 assert.ok(start>0);
 const primary=markup.slice(0,start),details=markup.slice(start,markup.indexOf('</details>',start));
 for(const label of ['Truckee','Donner Summit','Colfax','Boca'])assert.match(primary,new RegExp(label));
 assert.doesNotMatch(primary,/Rainbow|Kingvale/);
 assert.match(details,/1 R-2 · 1 maximum truck chains/);
 assert.match(details,/East<\/span><h4>Rainbow.*Exact source chain wording.*Data record: Jan 1, 2:03 PM PT/);
 assert.match(details,/West<\/span><h4>Kingvale.*MAX · Maximum truck chain requirements/);
});

test('shared California chain rule is readable once and exact directional closures stay in the overview',async()=>{
 const p=page({now});await p.settle();
 p.run(`state.roads=[{id:'80',status:'chains',displayLabel:'R-2 · East · Donner Summit',report:'Chains are required',fetchedAt:'${now}'},{id:'50',status:'chains',displayLabel:'R-2 · West · Echo Summit',report:'Chains are required',fetchedAt:'${now}'},{id:'89',status:'closure',displayLabel:'Closed · Both · Emerald Bay',report:'Closed at Emerald Bay',fetchedAt:'${now}'}];renderRoadScope()`);
 const grid=p.elements.get('roadScopeGrid').innerHTML,guide=p.elements.get('chainRequirementGuide').innerHTML;
 assert.match(grid,/Closed · Both · Emerald Bay/);assert.match(grid,/R-2 · East · Donner Summit/);assert.match(grid,/R-2 · West · Echo Summit/);
 assert.doesNotMatch(grid,/qualifying AWD/);
 assert.match(guide,/<details id="roadScopeChainGuide"><summary>R-2 · Chains except qualifying AWD\/4WD with four snow tires; carry chains<\/summary>/);
 assert.match(guide,/https:\/\/dot\.ca\.gov\//);
});
