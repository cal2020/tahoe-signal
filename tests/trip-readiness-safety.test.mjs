import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
const now='2026-12-30T18:00:00Z';
const old='2026-12-30T17:10:00Z';
const point=(route,name,status='RC')=>({route,name,status,direction:'North',recordTime:{recordDate:'2026-12-30',recordTime:'09:58:00'}});
const report=(id,extra={})=>({id,status:'clear',report:'No traffic restrictions are reported for this area.',source:'https://roads.dot.ca.gov/?roadnumber='+id,fetchedAt:now,...extra});
async function app(){const a=page({now});await a.settle();return a;}
function evidence(a,rows,points){a.run('state.roads='+JSON.stringify(rows)+';supplementalState.chains='+JSON.stringify({data:{retrievedAt:now,points}}));}
test('fresh closure or hold checkpoints survive a failed stale bulletin in the Plan readiness gate and saved comparison',async()=>{
 const a=await app();
 for(const code of ['RC','HT']){
  evidence(a,[report('267',{fetchedAt:old,failedRefresh:true,stale:true})],[point('SR-267','Northstar Rd',code)]);
  assert.equal(a.run("roadDisplay(state.roads[0]).pointOnly"),true);
  assert.match(a.run("tripRoadMarkup('267')"),/Northstar Rd/);
  const gate=a.run("tripRoadGate(['267'],'northstar')");
  assert.match(gate,/^Closure or hold reported on SR-267 CA/);
  assert.match(gate,/Unverified coverage: SR-267 CA \(highway bulletin unavailable\)/);
  assert.match(a.run("decisionSummary('northstar','village','2026-12-30',['267'],{badge:'Check'}, {text:'Weather'}, {text:'Basis',mode:'planned'},null,'Check')"),/SR-267 CA .*Northstar Rd.*highway bulletin unavailable/);
 }
});
test('checkpoint-only chains are surfaced but a stale failed bulletin is never declared clear',async()=>{
 const a=await app();evidence(a,[report('267',{fetchedAt:old,failedRefresh:true,stale:true})],[point('SR-267','Northstar Rd','R-2')]);
 assert.match(a.run("tripRoadGate(['267'],'northstar')"),/Restrictions or advisories: SR-267 CA.*Unverified coverage: SR-267 CA/s);
 a.run('supplementalState.chains.failed=true');
 assert.match(a.run("tripRoadGate(['267'],'northstar')"),/Unverified coverage: SR-267 CA/);
 assert.doesNotMatch(a.run("tripRoadGate(['267'],'northstar')"),/No closure flagged/);
});
test('a mixed north and south SR-89 closure is urgent; purely southern closure is separated from the northern approach',async()=>{
 const a=await app();a.run("useTripOrigin('Vallejo')");
 evidence(a,[report('89')],[point('SR-89','Emerald Bay'),point('SR-89','Olympic Valley')]);
 assert.match(a.run("tripRoadGate(['89'],'palisades')"),/^Closure or hold reported/);
 evidence(a,[report('89')],[point('SR-89','Emerald Bay'),point('SR-89','Bliss State Park')]);
 assert.match(a.run("tripRoadGate(['89'],'palisades')"),/Restrictions or advisories: SR-89 CA \(check exact location\)/);
 evidence(a,[report('89',{status:'closure',report:'Is closed from Emerald Bay to Bliss Park (El Dorado Co) - Due to snow\nIs closed at Olympic Valley - Due to snow'})],[point('SR-89','Emerald Bay')]);
 assert.match(a.run("tripRoadGate(['89'],'palisades')"),/^Closure or hold reported/);
 a.run("useTripOrigin('South Lake Tahoe')");
 evidence(a,[report('89')],[point('SR-89','Emerald Bay')]);
 assert.match(a.run("tripRoadGate(['89'],'palisades')"),/^Closure or hold reported/);
});
test('recognized cross-lake and east-to-California trips include both shore and destination corridors, not a computed route',async()=>{
 const a=await app();a.run("useTripOrigin('South Lake Tahoe')");
 const routes=plain(a.run("tripCorridors('northstar','village',tripChoices.approach)"));
 for(const id of ['50','89','28','US-50','SR-28','267'])assert.ok(routes.includes(id),id+' missing');
 assert.equal(a.run("tripNorth89Only('northstar')"),false);
 a.run("useTripOrigin('Incline Village')");const back=plain(a.run("tripCorridors('kirkwood','timber',tripChoices.approach)"));
 for(const id of ['50','89','28','US-50','SR-28','88'])assert.ok(back.includes(id),id+' missing');
 a.run("useTripOrigin('Reno')");assert.deepEqual(plain(a.run("tripCorridors('heavenly','ca','east')")),['I-580','US-50','50']);
 a.run("useTripOrigin('Tahoe City')");assert.deepEqual(plain(a.run("tripCorridors('northstar','village','lake')")),['89','28','267']);
});
test('a selected Nevada-only approach does not populate unrelated California incidents',async()=>{
 const a=await app();a.run("tripChoices.area='heavenly';tripChoices.base='stage';useTripOrigin('Reno');renderChp("+JSON.stringify({retrievedAt:now,incidents:[{id:'261230SA1',type:'Traffic Hazard',road:'80',direction:'EB',location:'Donner',reportedAt:now}],coverage:['TKCC','SACC','GGCC','STCC'].map(center=>({center,status:'ok'}))})+")");
 const html=a.elements.get('returnIncidents').innerHTML;
 assert.match(html,/No California corridors in the selected approach/);assert.match(html,/Nevada traffic events/);
 assert.doesNotMatch(html,/Donner|No matching incidents in the available reports/);
});

test('Plan shows a fresh independently reported closure when the bulletin row is entirely absent',async()=>{
 const a=await app();evidence(a,[],[point('SR-267','Northstar Rd')]);
 assert.match(a.run("tripRoadGate(['267'],'northstar')"),/^Closure or hold reported.*Unverified coverage/s);
 assert.match(a.run("tripRoadMarkup('267')"),/Closed at North · Northstar Rd.*Checkpoint observed/s);
 a.run('supplementalState.chains.failed=true');
 assert.match(a.run("tripRoadGate(['267'],'northstar')"),/^Unverified coverage/);
});
test('the printed Emerald Bay-to-Bliss closure and separate vehicle exception do not hide a different closure',async()=>{
 const a=await app();a.run("useTripOrigin('Vallejo')");
 const source='Caltrans QuickMap · Closed at South · Bliss State Park / North · Emerald Bay\nRC · North · Emerald Bay\nRC · South · Bliss State Park\nIs closed from Emerald Bay to Bliss Park (El Dorado Co) - Due to snow - Motorists are advised to use an alternate route\nIs closed northbound to all tractor-semitrailer combinations at Sierraville (Sierra Co) - Due to snow';
 evidence(a,[report('89',{status:'closure',report:source})],[point('SR-89','Emerald Bay'),point('SR-89','Bliss State Park')]);
 assert.doesNotMatch(a.run("tripRoadGate(['89'],'palisades')"),/^Closure or hold reported/);
 assert.match(a.run("tripRoadGate(['89'],'palisades')"),/check vehicle limits and exceptions/);
});
test('a road with multiple advisory reasons occurs once without losing either reason',async()=>{
 const a=await app();a.run("useTripOrigin('Vallejo')");
 const source='Caltrans QuickMap · Closed at South · Bliss State Park / North · Emerald Bay\nRC · North · Emerald Bay\nRC · South · Bliss State Park\nIs closed from Emerald Bay to Bliss Park (El Dorado Co) - Due to snow\nIs closed northbound to all tractor-semitrailer combinations at Sierraville (Sierra Co) - Due to snow';
 evidence(a,[report('89',{status:'closure',report:source}),report('80',{status:'chains',report:'Chains required except trucks with special authorization'})],[point('SR-89','Emerald Bay'),point('SR-89','Bliss State Park')]);
 const gate=a.run("tripRoadGate(['80','89'],'palisades')");
 const advisories=gate.split('Unverified coverage:')[0];
 assert.equal((advisories.match(/I-80 CA/g)||[]).length,1);
 assert.equal((advisories.match(/SR-89 CA/g)||[]).length,1);
 assert.match(gate,/SR-89 CA \(check vehicle limits and exceptions; check exact location\)/);
 assert.doesNotMatch(gate,/No closure flagged/);
});
test('a fresh saved checkpoint snapshot cannot certify the separate highway bulletin',async()=>{
 const a=await app();
 const integrated=report('267',{status:'chains',report:'Caltrans QuickMap · R-2 at 1 checkpoint\nR-2 · North · Northstar Rd\nCurrent highway report unavailable. Verify with Caltrans.'});
 evidence(a,[integrated],[point('SR-267','Northstar Rd','R-2')]);
 assert.match(a.run("tripRoadGate(['267'],'northstar')"),/Unverified coverage: SR-267 CA \(highway bulletin unavailable\)/);
 assert.match(a.run("roadStatusLabel(tripCaRow('267'))"),/R-2.*highway bulletin unavailable/);
 a.run('renderSourceFreshness()');
 assert.match(a.elements.get('sourceFreshness').innerHTML,/Highway bulletin unavailable/);
 evidence(a,[report('267',{status:'chains',report:'Chains required.'})],[point('SR-267','Northstar Rd','R-2')]);
 assert.doesNotMatch(a.run("tripRoadGate(['267'],'northstar')"),/highway bulletin unavailable/);
});

test('resort approach tables separate known southern SR-89 closure without implying northern access',async()=>{
 const a=await app();
 const source='Caltrans QuickMap · Closed at South · Bliss State Park / North · Emerald Bay\nRC · North · Emerald Bay\nRC · South · Bliss State Park\nIs closed from Emerald Bay to Bliss Park (El Dorado Co) - Due to snow - Motorists are advised to use an alternate route';
 evidence(a,[report('89',{status:'closure',report:source})],[point('SR-89','Emerald Bay'),point('SR-89','Bliss State Park'),point('SR-89','Olympic Valley','R-2')]);
 for(const mode of ['today','compare']){
  const html=a.run("sixAreaTable('"+mode+"')");
  for(const id of ['alpine','palisades']){
   const row=html.split('<tr>').find(r=>r.includes('data-go="resort/'+id+'"'));
   assert.match(row,/Truckee approach · R-2 at 1 checkpoint · Full SR-89 bulletin/);
   assert.match(row,/Emerald Bay.*reported closure or hold is south of this approach; northern access not confirmed/);
  }
 }
 assert.match(a.run("tripRoadMarkup('89',true)"),/reported closure or hold is south of this approach; northern access not confirmed/);
 evidence(a,[report('89',{status:'closure',report:source})],[point('SR-89','Emerald Bay'),point('SR-89','Olympic Valley')]);
 const row=a.run("sixAreaTable('compare')").split('<tr>').find(r=>r.includes('data-go="resort/alpine"'));
 assert.match(row,/Olympic Valley/);assert.doesNotMatch(row,/reported closure or hold is south/);
});

test('resort approach rows keep California and Nevada routes distinct and preserve signs when segment coverage is missing',async()=>{
 const a=await app();
 const sign=(place,phases)=>({place,phases,direction:'Eastbound',observedAt:now});
 const group=(route,signs)=>({route,unavailable:true,segments:[],incidentsAt:now,incidents:[],signs:{rows:signs}});
 const nv={retrievedAt:now,groups:[group('US-50',[sign('US-50 EB Stateline',['CHAINS OR 4WD WITH SNOW TIRES','REQUIRED ON US-50'])]),group('SR-207',[]),group('SR-431',[sign('SR-431 NB Mt Rose',['LARGE TRUCKS PROHIBITED'])]),group('SR-28',[])],approach88:group('SR-88',[sign('SR-88 EB CA Border',['SR-88 CLOSED'])])};
 evidence(a,[report('50'),report('88'),report('28')],[point('US-50','Echo Summit','HT'),point('SR-88','Carson Spur','RC')]);
 a.run('supplementalState.nevada={data:'+JSON.stringify(nv)+'}');
 const row=(mode,id)=>a.run('sixAreaTable('+JSON.stringify(mode)+')').split('<tr>').find(r=>r.includes('data-go="resort/'+id+'"'));
 const access=(mode,id)=>row(mode,id).match(/<ul class="wx-access-list"[^>]*>([\s\S]*?)<\/ul>/)?.[1]||'';
 for(const mode of ['today','compare']){
  const heavenly=access(mode,'heavenly');
  assert.equal((heavenly.match(/<li>/g)||[]).length,3);
  assert.match(heavenly,/data-road="50">US-50 · CA<\/button><div class="wx-access-text">[^<]*Traffic held at[^<]*Echo Summit/);
  assert.match(heavenly,/data-resort-nv-route="US-50">US-50 · NV<\/button><div class="wx-access-text">[^<]*511 sign:[^<]*REQUIRED ON US-50[^<]*Current restriction coverage incomplete/);
  assert.match(heavenly,/data-resort-nv-route="SR-207">NV-207<\/button><div class="wx-access-text">[^<]*Current segment status unknown[^<]*Current restriction coverage incomplete/);
  const kirkwood=access(mode,'kirkwood');
  assert.equal((kirkwood.match(/<li>/g)||[]).length,2);
  assert.match(kirkwood,/data-road="88">SR-88 · CA<\/button><div class="wx-access-text">[^<]*Closed at[^<]*Carson Spur/);
  assert.match(kirkwood,/data-resort-nv-route="SR-88">NV-88<\/button><div class="wx-access-text">[^<]*Possible closure[^<]*SR-88 CLOSED[^<]*Current restriction coverage incomplete/);
  assert.match(access(mode,'rose'),/data-resort-nv-route="SR-431">NV-431<\/button><div class="wx-access-text">[^<]*LARGE TRUCKS PROHIBITED[^<]*Current restriction coverage incomplete/);
  assert.doesNotMatch(access(mode,'rose'),/Possible closure/);
 }
 a.clock.now+=31*60000;
 assert.doesNotMatch(access('today','heavenly'),/511 sign:|REQUIRED ON US-50/);
 assert.match(access('today','heavenly'),/Current restriction coverage incomplete/);
 a.run('supplementalState.nevada={failed:true}');
 assert.match(access('today','kirkwood'),/NV-88<\/button><div class="wx-access-text">Unverified · Current restriction coverage incomplete/);
});
