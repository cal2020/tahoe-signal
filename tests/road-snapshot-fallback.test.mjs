import {datedBulletin} from './caltrans-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {CA_IDS} from '../worker/road-snapshot.js';

const asOf='2026-12-28T22:10:00Z';
const current={recordDate:'2026-12-28',recordTime:'14:08:03'};
const clear='No traffic restrictions are reported for this area.';
const north='North · Emerald Bay';
const south='South · Bliss State Park';
const point=(place,status='R-0',recordTimestamp=current)=>{
 const [direction,locationName]=place.split(' · ');
 return {cc:{index:place,inService:true,recordTimestamp,statusData:{status},
  location:{route:'SR-89',latitude:38.96,longitude:-120.1,direction,locationName}}};
};

// Each case has a fresh worker cache. Exercise the real public read path,
// including the Caltrans and CHP parsers, without contacting either service.
async function fallback(t,{prior='RC · '+north,points=[],bulletin=clear,failedDistrict=false,emptyDistrict=false,stale=false}={}){
 t.mock.timers.enable({apis:['Date'],now:Date.parse(asOf)});
 const {default:site}=await import('../worker/index.js?case='+encodeURIComponent(t.name));
 const roads=CA_IDS.map(road=>road==='89'
  ?{road,status:stale?'closure':'unavailable',report:'Caltrans QuickMap · Prior report\n'+prior,observed:stale?'2026-12-28T21:10:00Z':asOf}
  :{road,status:'clear',report:clear,observed:asOf});
 const centers={TKCC:'Truckee',SACC:'Sacramento',GGCC:'Bay Area',STCC:'Stockton'};
 t.mock.method(globalThis,'fetch',async input=>{
  const url=new URL(input);
  if(url.host==='archive.test')return Response.json({roads});
  if(url.host==='roads.dot.ca.gov')return bulletin===null?new Response(null,{status:503}):new Response(datedBulletin('<p>[IN THE NORTHERN CALIFORNIA AREA]</p><p>'+bulletin+'</p>'));
  if(url.host==='m.chp.ca.gov')return new Response('<h2>Traffic for '+centers[url.searchParams.get('DispatchId')]+'</h2><li></li>Back to Top');
  if(url.pathname.includes('/d3/'))return Response.json({data:points});
  // Complete D10 coverage must include a scoped checkpoint, not a placeholder.
  const d10=point('South · Luther Pass');d10.cc.location={...d10.cc.location,latitude:38.7871,longitude:-119.9428};
  return failedDistrict?new Response(null,{status:503}):Response.json({data:emptyDistrict?[{}]:[d10]});
 });
 const res=await site.fetch(new Request('https://site.test/api/roads'),{BACKGROUND_MONITOR_URL:'https://archive.test',MONITOR_SERVICE_TOKEN:'fixture'});
 assert.equal(res.status,200);
 const body=await res.json();
 assert.ok(body.liveSourceFallback);
 assert.ok(body.roads.every(r=>r.id==='89'||r.status==='clear'&&!r.liveSourceFallback));
 return body.roads.find(r=>r.id==='89');
}

for(const [name,options] of [
 ['chains elsewhere cannot release an omitted closure',{points:[point(south,'R-2')],bulletin:'Chains are required from Bliss State Park to Truckee'}],
 ['the opposite direction cannot clear a hold',{prior:'HT · '+north,points:[point('South · Emerald Bay')]}],
 ['an omitted chain control remains unknown after the archive ages out',{prior:'R-2 · '+north,points:[point(south)],stale:true}],
 ['a stale source cannot clear a closure',{points:[point(north,'R-0',{...current,recordTime:'11:00:00'})]}],
 ['partial districts do not release a prior closure',{points:[point(north)],failedDistrict:true}],
 ['empty scoped districts do not release a prior closure',{points:[point(north)],emptyDistrict:true}],
 ['a bulletin outage cannot release a prior closure',{points:[point(north,'R-2')],bulletin:null}],
 ['a carried restriction requires its own observation',{prior:'RC · '+south+'\nPrior restriction unverified · RC · '+north,points:[point(south)]}]
])test('SR-89 public fallback — '+name,async t=>{
 const result=await fallback(t,options);
 assert.equal(result.status,'unavailable');
 assert.equal(result.fetchedAt,undefined);
 assert.match(result.report,/North · Emerald Bay/);
});

test('SR-89 public fallback allows a fully verified release',async t=>{
 const result=await fallback(t,{points:[point(north)]});
 assert.equal(result.status,'clear');
 assert.ok(result.liveSourceFallback&&result.fetchedAt);
});

test('SR-89 public fallback retains a stronger live closure alongside an unverified hold',async t=>{
 const result=await fallback(t,{prior:'HT · '+north,points:[point(south,'RC')]});
 assert.equal(result.status,'closure');
 assert.ok(result.fetchedAt);
 assert.match(result.report,/RC · South · Bliss State Park/);
 assert.match(result.report,/Prior restriction unverified · HT · North · Emerald Bay/);
});

test('SR-89 public fallback keeps a missing R-3 distinct from a verified R-1 elsewhere',async t=>{
 const result=await fallback(t,{prior:'R-3 · '+north,points:[point(south,'R-1')]});
 assert.equal(result.status,'chains');
 assert.match(result.report,/R-1 · South · Bliss State Park/);
 assert.match(result.report,/Prior restriction unverified · R-3 · North · Emerald Bay/);
});
