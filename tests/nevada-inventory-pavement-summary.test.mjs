import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';

const now='2027-01-02T14:00:00Z',stamp=minutes=>new Date(Date.parse(now)+minutes*60000).toISOString();
const routes=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const segment=(route,id,overrides={})=>({id:route+'-'+id,segment:route+' named segment '+id,direction:'East',status:'Dry',observedAt:stamp(-2),sourceStale:false,...overrides});
const groups=routes.map((route,i)=>({route,segments:[segment(route,1,{observedAt:stamp(i===6?-2:-70)}),segment(route,2,{missingFromLatest:true})],incidentsAt:stamp(-2),incidents:[],stations:[],weatherCoverage:{unavailable:false}}));
const data={retrievedAt:stamp(0),groups:groups.slice(0,-1),approach88:groups.at(-1),coverage:{incidents:{unavailable:false},weather:{unavailable:false}}};
const evaluate=(p,input,failed=false)=>plain(p.run('nvInventorySummary('+JSON.stringify(input)+','+failed+')'));
test('All seven Nevada groups count latest-listed records separately from retained history on Roads and Sources',()=>{
 const p=page({now}),r=evaluate(p,data);
 assert.equal(r.listedGroups,7);assert.equal(r.listed,7);assert.equal(r.retained,7);assert.equal(r.verified,1);assert.deepEqual(r.missingRoutes,routes.slice(0,-1));
 p.run('supplementalState.nevada={data:'+JSON.stringify(data)+'}; state.roadFilter="all"; renderSourceFreshness(); renderNevadaGroups(supplementalState.nevada.data,tsq("#nevadaRoads"))');
 for(const id of ['sourceFreshness','nevadaRoads']){
  const h=p.elements.get(id).innerHTML;
  assert.match(h,/7\/7 groups with segment listings/);assert.match(h,/1\/7 latest-listed segment records recently updated/);assert.match(h,/7 earlier records retained separately/);
 }
 assert.match(p.elements.get('nevadaRoads').innerHTML,/id="nvDetail-SR-88"/);
 const mapSource=p.run('renderGeoMap.toString()');assert.match(mapSource,/nvInventoryGroups\(nv.data,true\)/);
 assert.match(p.run('renderLocalFocus.toString()'),/SR-88/);
});
test('Missing, duplicate, misplaced or ambiguous Nevada approach records never qualify; stale and failed receipts retain only context',()=>{
 const p=page({now});
 for(const modified of [{...data,approach88:null},{...data,groups:[...data.groups,data.approach88]},{...data,approach88:{...data.approach88,route:'SR-28'}}]){
  const r=evaluate(p,modified);assert.ok(r.listedGroups<7);assert.ok(r.missingRoutes.includes('SR-88'));assert.equal(r.verified,0);
  const mapGroups=plain(p.run('nvInventoryGroups('+JSON.stringify(modified)+',true)'));assert.equal(mapGroups.length,7);assert.equal(mapGroups.at(-1).unavailable,true);
 }
 const duplicate={...data,approach88:{...data.approach88,segments:[...data.approach88.segments,data.approach88.segments[0],segment('SR-88',3)]}};
 const dup=evaluate(p,duplicate);assert.equal(dup.listedGroups,7);assert.equal(dup.listed,8);assert.equal(dup.verified,1);assert.ok(dup.missingRoutes.includes('SR-88'));
 const approach=dup.groups.at(-1);assert.equal(approach.inventoryAmbiguous,true);assert.ok(approach.segments[0].scopeConflict);assert.equal(approach.segments.length,3);
 for(const [input,failed] of [[{...data,retrievedAt:stamp(-31)},false],[data,true]]){
  const r=evaluate(p,input,failed);assert.equal(r.verified,0);assert.equal(r.listed,7);assert.deepEqual(r.missingRoutes,routes);
  assert.match(p.run('nvInventoryText('+JSON.stringify(input)+','+failed+')'),/last-known segment listings/);
 }
 const missing={...data,approach88:null};assert.match(p.run('nvTrafficMapSummary({data:'+JSON.stringify(missing)+'})'),/unavailable or stale/);
 p.run('wasOffline=true');assert.equal(evaluate(p,data).verified,0);
});
test('California pavement summary separates expired, missing and fault readings without inferring a current fault from an old observation',()=>{
 const p=page({now});
 const base={name:'Synthetic station',observedAt:stamp(-2),conditions:[],unavailable:true};
 const points=[{...base,id:'a',reason:'sensor error'},{...base,id:'b',reason:'sensor error',observedAt:stamp(-31)},{...base,id:'c',reason:'expected station not listed',observedAt:null},{...base,id:'d',reason:'direct source unavailable',observedAt:null},{...base,id:'e',reason:'source disagreement'},{...base,id:'f',conditions:['Wet'],unavailable:false}];
 const input={retrievedAt:now,points};
 const result=plain(p.run('pavementGapSummary('+JSON.stringify(input)+')'));
 assert.deepEqual(result,{'sensor fault or unresolved earlier fault':1,'expired observation':1,'station not listed':1,'direct source unavailable':1,'disputed reading':1});
 p.run('geoMap.pavement='+JSON.stringify(input)+';geoMap.pavementFailed=false;geoMap.pavementPending=null;geoMap.pavementNeedsRefresh=false;renderPavementEvidence()');
 assert.match(p.elements.get('pavementEvidence').innerHTML,/Why surface readings are unavailable: 1 sensor fault or unresolved earlier fault · 1 expired observation · 1 station not listed/);
 assert.equal(p.run('pavementGapSummary('+JSON.stringify(input)+',true)'),null);
 assert.equal(p.run('pavementGapSummary('+JSON.stringify({...input,pauseStorage:{direct:'unverified'}})+')'),null);
 p.run('wasOffline=true');assert.equal(p.run('pavementGapSummary('+JSON.stringify(input)+')'),null);
});
