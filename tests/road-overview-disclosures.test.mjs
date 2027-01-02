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

test('Nevada overview separates the current constraint from provenance, lists older segment counts and retains exact detailed restrictions',async()=>{
 const p=page({now});await p.settle();
 const plan={id:'plan',scheduled:true,fullClosure:true,starts:'2027-01-02T02:00:00Z',ends:'2027-01-02T05:00:00Z',observedAt:now,direction:'Both',location:'Summit Parking Lot | Summit Parking Lot'};
 // Realistic mixed records: different clocks and exact segment wording stay
 // in the detailed route report instead of competing with the current plan.
 const mixed={...nv,segments:Array.from({length:11},(_,i)=>({id:'c'+i,segment:'Segment '+i,status:i%2?'Chains Required, All Vehicles except 4-wheel drive with Snow tires':'Chains Required',sourceStale:false,observedAt:new Date(Date.parse(older)+i*60000).toISOString()})).concat({id:'unknown',status:'No Report',segment:'No data'}),
  incidents:[plan,...nv.incidents],signs:nv.signs};
 const summary=plain(p.run('nvScopeSummary('+JSON.stringify(mixed)+',false)'));
 assert.match(summary.headline,/Planned closure · Both · Summit Parking Lot · starts/);assert.doesNotMatch(summary.headline,/Summit Parking Lot \| Summit Parking Lot/);assert.match(summary.headline,/not confirmed active/);
 assert.match(summary.headline,/starts Jan 1, 6:00 PM PT · scheduled end Jan 1, 9:00 PM PT/);
 assert.ok(summary.facts.some(x=>/511 sign: CHAINS OR 4WD W\/ SNOW TIRES REQ \/ LARGE TRUCKS PROHIBITED/.test(x)));
 assert.ok(summary.facts.some(x=>/511 lists 11 chain notices · Not recently confirmed · Jan 1, 10:39 AM PT – Jan 1, 10:49 AM PT/.test(x)));
 assert.ok(summary.facts.some(x=>/1 segment with no report/.test(x)));
 assert.ok(summary.facts.some(x=>/Earlier possible blockage · Both · Mt Rose Summit Parking Lot/.test(x)));
 assert.ok(!summary.facts.some(x=>x.includes('Shoulder blocked')));
 const detailed=p.run('nvDisplayLabel('+JSON.stringify(mixed)+',false)');
 assert.match(detailed,/Chains required except 4WD with snow tires/);
 assert.match(detailed,/Wedge Parkway · Shoulder blocked/);
 assert.ok(summary.headline.length+summary.facts.join('').length<detailed.length);
 const groupData={retrievedAt:now,groups:[mixed,{route:'I-80',segments:[{status:'No Report'}]}]};
 p.run('supplementalState.nevada={data:'+JSON.stringify(groupData)+'};renderRoadScope()');
 const html=p.elements.get('roadScopeGrid').innerHTML;
 assert.ok(html.indexOf('data-nv-detail="SR-431"')<html.indexOf('data-nv-detail="I-80"'));
 assert.match(html,/class="nv-summary-primary">Planned closure/);
 assert.match(html,/class="nv-summary-fact">511 sign:/);
 assert.match(html,/class="nv-summary-source">[^<]+checked Jan 1, 2:03 PM PT/);
 assert.match(html,/Full directional report/);
 assert.match(source,/#roadScopeGrid \.scope-chip \.nv-summary-primary\{font-weight:700/);
});

test('Nevada summary does not turn an unverified sign, cached closure or missing report into an active all-road closure or clearance',async()=>{
 const p=page({now});await p.settle();
 const group={route:'SR-207',segments:[{id:'closed',status:'Road Closed',segment:'Old closure',sourceStale:false,observedAt:older}],incidentsAt:older,previousIncidents:[{id:'old',observedAt:older,direction:'Westbound',location:'Grade',lanes:'All lanes blocked',fullClosure:true}],
 signs:{rows:[{place:'SR-207 NB at summit',direction:'Southbound',postedDirection:'Northbound',directionConflict:true,scopeUnverified:true,observedAt:now,phases:['SR-207 CLOSED AT SUMMIT']}]}};
 const live=plain(p.run('nvScopeSummary('+JSON.stringify(group)+',false)'));
 assert.match(live.headline,/Possible closure sign · geographic scope unverified · Current segment status unknown/);
 assert.ok(live.facts.some(x=>/Direction disputed: sign name Northbound; 511 direction Southbound/.test(x)));
 assert.ok(live.facts.some(x=>/511 lists 1 closure notice · Not recently confirmed/.test(x)));
 assert.ok(live.facts.some(x=>/Earlier possible blockage · Westbound · Grade/.test(x)));
 const cached=plain(p.run('nvScopeSummary('+JSON.stringify(group)+',true)'));
 assert.equal(cached.headline,'Current segment status unknown');
 assert.ok(cached.facts.some(x=>/Earlier or disputed reports: 1 closure notice · current status unverified/.test(x)));
 assert.ok(cached.facts.includes('Current segment feed unavailable'));
 assert.ok(!cached.facts.some(x=>x.includes('511 sign:')));
 assert.ok(!cached.facts.some(x=>x.includes('511 lists')));
 const empty=plain(p.run('nvScopeSummary(undefined,false)'));
 assert.equal(empty.headline,'Current segment status unknown');
});

test('identical co-located Caltrans notices show once without dropping either source ID or collapsing changed direction, clock or control',async()=>{
 const p=page({now});await p.settle();
 const row={route:'US-50',name:"Fred's Place",direction:'East',status:'HT',description:'All traffic is being held at the chain control check point due to incidents or weather related conditions.',lat:38.78058,lon:-120.24378,source:'https://cwwp2.dot.ca.gov/data/d3/cc/ccStatusD03.json',issueTime:{statusDate:'2027-01-01',statusTime:'13:49:28'}};
 const data=checkpoints(now,[{...row,id:'3-ED-50-52-E-170'},{...row,id:'3-ED-50-52-E-170a'},{...row,id:'west',direction:'West'},{...row,id:'other-issue',issueTime:{statusDate:'2027-01-01',statusTime:'13:50:28'}},{...row,id:'truck',status:'MAX'},{...row,id:'another-location',lat:38.78059}]);
 p.run('renderSupplemental("chains",'+JSON.stringify(data)+',tsq("#chainPoints"))');
 const html=p.elements.get('chainPoints').innerHTML;
 assert.match(html,/5 fresh non-clear point reports · 6 source records/);
 assert.match(html,/2 matching official records<\/summary><ul><li>3-ED-50-52-E-170<\/li><li>3-ED-50-52-E-170a<\/li>/);
 assert.equal((html.match(/<h4>Fred&#39;s Place<\/h4>/g)||[]).length,5);
 assert.match(html,/1 maximum truck chains/);
 const groups=plain(p.run('checkpointDisplayGroups('+JSON.stringify(data.points)+')'));
 assert.equal(groups.length,5);assert.equal(groups[0].records.length,2);
 const receipts=plain(p.run('checkpointReceipts('+JSON.stringify(data.points)+',"US-50")'));
 assert.equal(receipts.length,6);assert.ok(receipts.some(r=>r.id==='3-ED-50-52-E-170a'));
});
