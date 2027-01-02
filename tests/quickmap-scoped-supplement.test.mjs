import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchChpIncidents,reconcileChpHistory,parseQuickMapIncidents,scopedQuickMapCandidates} from '../worker/chp.js';
import {roadSnapshot} from '../worker/road-snapshot.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2027-01-01T17:00:00Z'),at=new Date(now).toISOString();
const qm='https://quickmap.dot.ca.gov/data/chp-only.kml',xml='https://media.chp.ca.gov/sa_xml/sa.xml';
const ticket=(id,location,coords,time='Jan 1 2027 8:55AM')=>({id,location,coords,time});
const a=ticket('270101TK0011','I80 E / Donner Summit','-120.3477,39.339,0');
const b=ticket('270101GG0012','I80 W / Fairfield','-122.04,38.2494,0');
const c=ticket('270101ST0013','SR88 W / Kirkwood','-120.065,38.685,0');
const outside=ticket('270101GG0014','I80 W / Fairfield','-122.3,38.01,0');
const other=ticket('270101SA0015','I80 W / Sacramento','-121.4944,38.5816,0');
const wrong=ticket('270101SA0016','US50 W / Fairfield','-122.04,38.2494,0');
const unscoped=ticket('270101TK0017','EB JWO DONNER SUMMIT','-120.3477,39.339,0');
const wrongDir=ticket('270101TK0018','I80 / Donner Summit','-120.3477,39.339,0');
const stale=ticket('261230TK0019','I80 E / Donner Summit','-120.3477,39.339,0','Dec 30 2026 8:55AM');
const marker=x=>'<Placemark><description><![CDATA[<div>CHP Incident '+x.id+'</div><h2 class="iw-title">1182-Trfc Collision-No Inj</h2><p class="iw-text">'+x.time+'<br>'+x.location+'</p><p>DO NOT EXPOSE DISPATCH NOTES</p>]]></description><styleUrl>#full-closure</styleUrl><Point><coordinates>'+x.coords+'</coordinates></Point></Placemark>';
const kml=rows=>'<kml><Document><name>CHP Incidents</name>'+rows.map(marker).join('')+'</Document></kml>';
const centers={TKCC:'Truckee',SACC:'Sacramento',GGCC:'Bay Area',STCC:'Stockton'};
const header={Date:new Date(now).toUTCString()};
const checked={checkedAt:at,state:'complete',timeState:'checked',sourceUrl:qm};
async function read(rows,{outage=true,prior=[],clock=now}={}){
 const f=await fetchChpIncidents(async url=>{
  const headers={Date:new Date(clock).toUTCString()};
  if(url===qm)return new Response(kml(rows),{headers});
  if(outage)throw new DOMException('fixture timeout','TimeoutError');
  if(url===xml)return new Response('<State>'+Object.keys(centers).map(c=>'<Dispatch ID="'+c+'"></Dispatch>').join('')+'</State>',{headers});
  const center=new URL(url).searchParams.get('DispatchId');
  return new Response('<ul><li><h2>Traffic for '+centers[center]+'</h2></li><li></li></ul><a href="#">Back to Top</a>',{headers});
 },clock,true,true,{reconcileSources:true});
 return reconcileChpHistory(f,prior,clock);
}
test('only exactly named, direction and point scoped unmatched QuickMap headers survive an otherwise unavailable CHP receipt',async()=>{
 const r=await read([a,b,c,outside,other,wrong,unscoped,wrongDir,stale]);
 assert.equal(r.snapshot.unavailable,true);
 assert.deepEqual(r.snapshot.incidents,[]);
 assert.deepEqual(r.history,[]);
 assert.deepEqual(r.snapshot.quickMapCandidates.map(i=>[i.id,i.scope,i.direction]).sort(),[[a.id,'mountain','EB'],[b.id,'return','WB'],[c.id,'mountain','WB'],[other.id,'return','WB']].sort());
 assert.equal(r.snapshot.coverage.find(c=>c.center==='TKCC').quickMapOnlyCount,1);
 assert.doesNotMatch(JSON.stringify(r.snapshot),/DO NOT EXPOSE|full-closure|markerPoint|coordinates|270101GG0014|270101SA0016|270101TK0017|270101TK0018|261230TK0019/);
 assert.equal(r.snapshot.quickMapInventory,undefined);
 const p=page({now:at});await p.settle();p.run('renderChp('+JSON.stringify(r.snapshot)+')');
 const mountain=p.elements.get('mountainIncidents').innerHTML;
 assert.match(mountain,/Additional QuickMap reports.*Lane impact, clearance and completeness are unknown/is);
 assert.match(mountain,/Donner Summit/);assert.match(mountain,/Kirkwood/);
 const supplement=mountain.match(/<section[^>]*aria-label="Additional QuickMap reports"[\s\S]*?<\/section>/)?.[0];assert.ok(supplement);
 assert.doesNotMatch(supplement,/Fairfield|Sacramento|Mainline closure/);assert.doesNotMatch(mountain,/No matching incidents/);
 const trip=p.elements.get('returnIncidents').innerHTML;
 assert.match(trip,/Fairfield/);assert.match(trip,/Sacramento/);
});
test('known tickets are not duplicated; corroboration, malformed or stale clocks cannot fill an unknown route',()=>{
 const map=parseQuickMapIncidents(kml([a,b,c]),now).rows;
 for(const check of [{...checked,state:'stale'},{...checked,timeState:'unverified'},{...checked,checkedAt:new Date(now-16*60000).toISOString()}])
  assert.deepEqual(scopedQuickMapCandidates(map,check,[],new Map(),new Set(),now),[]);
 const candidates=scopedQuickMapCandidates(map,checked,[a],new Map([[b.id,[{}]]]),new Set([c.id]),now);
 assert.deepEqual(candidates,[]);
 const dup=parseQuickMapIncidents(kml([a,a,b]),now);assert.equal(dup.status,'partial');
 assert.deepEqual(scopedQuickMapCandidates(dup.rows,{...checked,state:'partial'},[],new Map(),new Set(),now).map(i=>i.id),[b.id]);
 const bad=parseQuickMapIncidents(kml([a]).replace('</Placemark>','<Point><coordinates>bad</coordinates></Point></Placemark>'),now);
 assert.deepEqual(scopedQuickMapCandidates(bad.rows,checked,[],new Map(),new Set(),now),[]);
});
test('a map-only candidate is not a road alert, source agreement or verified reopening; retain it as separate coverage evidence',async()=>{
 const {snapshot}=await read([a,b],{outage:false});
 assert.equal(snapshot.partial,true);
 assert.equal(snapshot.coverage.find(c=>c.center==='TKCC').status,'partial');
 assert.equal(snapshot.coverage.find(c=>c.center==='GGCC').status,'partial');
 assert.deepEqual(snapshot.incidents,[]);
 const clock=Date.now;let road;try{Date.now=()=>now;road=roadSnapshot([{id:'80',status:'clear',report:'No traffic restrictions are reported for this area.',source:'https://roads.dot.ca.gov/',fetchedAt:at}],{retrievedAt:at,points:[],districts:[]},snapshot);}finally{Date.now=clock;}
 assert.ok(road.incomplete.includes('80'));
 assert.equal(road.coverage.chpQuickMapCandidates.length,2);
 assert.doesNotMatch(road.roads[0].report,/270101TK0011|270101GG0012/);
 const initial={...a,center:'TKCC',road:'80',scope:'mountain',direction:'EB',reportedAt:new Date(now-300000).toISOString(),lastSeenAt:new Date(now-60000).toISOString(),type:'1182-Trfc Collision-No Inj'};
 const prior=await read([a],{prior:[initial]});
 assert.equal(prior.snapshot.quickMapCandidates.length,0);
 assert.equal(prior.snapshot.priorIncidents.length,1);
 assert.equal(prior.snapshot.priorIncidents[0].quickMapPresence,'still-listed');
});

test('limiting the public map supplement does not hide a center coverage gap',async()=>{
 const rows=Array.from({length:51},(_,i)=>({...b,id:'270101GG'+String(i+1).padStart(4,'0')}));
 const {snapshot}=await read([...rows,a],{outage:false});
 assert.equal(snapshot.quickMapCandidateCount,52);
 assert.equal(snapshot.quickMapCandidates.length,50);
 assert.ok(snapshot.quickMapCandidates.every(i=>i.center==='GGCC'));
 assert.equal(snapshot.coverage.find(c=>c.center==='TKCC').quickMapOnlyCount,1);
 assert.equal(snapshot.coverage.find(c=>c.center==='TKCC').status,'partial');
 const p=page({now:at});await p.settle();p.run('renderChp('+JSON.stringify(snapshot)+')');
 assert.match(p.elements.get('mountainIncidents').innerHTML,/Additional listings are not shown here/);
});

test('journey evidence includes only directional and geographically relevant map-only receipts, not verified blockage',async()=>{
 const {snapshot}=await read([a,b,c,other]);
 const p=page({now:at});await p.settle();
 p.run('renderChp('+JSON.stringify(snapshot)+')');
 const get=(from,to)=>p.run(`(()=>{const x=stormPairRoute(${JSON.stringify(from)},${JSON.stringify(to)});return stormJourneyRoadMarkup(x.route,x.direction)})()`);
 const outbound=get('Vallejo','Tahoe City'),back=get('Tahoe City','Vallejo');
 assert.match(outbound,/Additional QuickMap reports.*I80 E \/ Donner Summit/s);
 assert.doesNotMatch(outbound,/I80 W \/ Fairfield|I80 W \/ Sacramento|SR88 W \/ Kirkwood/);
 assert.match(back,/Additional QuickMap reports.*I80 W \/ Fairfield/s);
 assert.match(back,/I80 W \/ Sacramento/);
 assert.doesNotMatch(back,/I80 E \/ Donner Summit|SR88 W \/ Kirkwood/);
 assert.match(outbound,/QuickMap listing · dispatch unconfirmed/);
 assert.match(outbound,/Lane impact, clearance and completeness are unknown/);
 assert.doesNotMatch(outbound,/Reported blockage on this reference leg|Active full highway closure listed/);
 const near=get('Colfax','Truckee'),otherSegment=get('Vallejo','Fairfield');
 assert.match(near,/I80 E \/ Donner Summit/);
 assert.doesNotMatch(otherSegment,/Donner Summit|I80 W \/ Fairfield/);
 p.run('state.chp.quickMapCheck.checkedAt='+JSON.stringify(new Date(now-16*60000).toISOString()));
 assert.doesNotMatch(get('Vallejo','Tahoe City'),/Additional QuickMap reports/);
});
