import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {fetchNevadaRoads,parseNevadaRoads} from '../worker/observations.js';
import {scopedRoadReport} from '../worker/road-scope.js';

const now='2026-12-26T20:38:07Z';
const active='Traffic is being held from 5 mi south of Truckee to Truckee (Placer Co) - Due to spinouts';
const release='Traffic is no longer being held in both directions from 5 mi south of Truckee to Truckee (Placer Co) at 1232 hrs on 12/26/26';
const clear='No traffic restrictions are reported for this area.';
const point=(status,at='12:36:02',extra={})=>({route:'SR-267',name:'Northstar Rd',direction:'South',status,recordTime:{recordDate:'2026-12-26',recordTime:at},...extra});
async function check(text,points=[],opts={}){
 const roads=['80','50','88','89','267'].map(id=>({id,source:'https://roads.dot.ca.gov/?roadnumber='+id,fetchedAt:now,...scopedRoadReport(id,id==='267'?text:'Chains are required from one checkpoint to another')}));
 const a=page({now,roads});await a.settle();
 a.run('supplementalState.chains='+JSON.stringify({data:{points,retrievedAt:now},...opts})+';renderRoads();drawDecisionViews()');
 return a;
}
const trip=a=>a.run("tripRoadMarkup('267')");
const text=s=>s.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
test('traffic hold leads Today and is urgent in Plan, without reclassifying the stored highway report',async()=>{
 const a=await check(active);
 assert.equal(a.run('overviewRoads()[0].id'),'267');
 assert.match(text(a.elements.get('routeCards').innerHTML),/SR-267 Traffic held.*spinouts/);
 assert.match(a.elements.get('roadStatNote').textContent,/Traffic held: SR-267/);
 assert.match(trip(a),/trip-urgent.*Traffic held.*spinouts/);
 assert.equal(a.run("state.roads.find(r=>r.id==='267').status"),'advisory');
});
test('R-2 checkpoints prevent a conflicting all-clear across Today, Roads, Plan and the resort table',async()=>{
 const a=await check(clear,Array.from({length:5},(_,i)=>point('R-2',undefined,{id:String(i)})));
 assert.match(text(a.run("sixAreaTable('today')")),/Chains except qualifying AWD.*four snow tires/);
 assert.match(trip(a),/R-2 at 5 checkpoints · reports differ/);assert.match(trip(a),/Checkpoint reports \(5\)/);
 assert.equal(a.elements.get('roadStat').textContent,'5');
 a.run("state.roadFilter='restrictions';renderRoads();roadDetail('267')");
 for(const s of [a.elements.get('routeCards').innerHTML,a.elements.get('statusBanner').innerHTML,a.elements.get('roadStatNote').textContent,a.elements.get('allRoads').innerHTML,a.elements.get('roadScopeGrid').innerHTML,trip(a),a.run("sixAreaTable('today')"),a.elements.get('modalBody').innerHTML]){
  assert.match(text(s),/SR-267.*R-2|R-2 at 5 checkpoints/);
  assert.match(text(s),/reports differ/);assert.doesNotMatch(text(s),/No restrictions|No traffic restrictions/i);
 }
 assert.match(trip(a),/quickmap.dot.ca.gov.*Northstar Rd.*12:36 PM PT/);
 assert.equal(a.run("state.roads.find(r=>r.id==='267').status"),'clear');
});
test('a timed hold release supersedes earlier HT and keeps independently updated controls',async()=>{
 const a=await check(release,[point('HT','12:30:00',{name:'Truckee'}),point('R-2')]);
 assert.match(trip(a),/Hold lifted.*R-2/);assert.doesNotMatch(trip(a),/Traffic held|Check hold/);
 const b=await check(release,[point('HT')]);assert.match(trip(b),/Check hold.*reports differ/);
});
test('a fresh point hold or closure identifies the checkpoint and direction without closing the whole highway',async()=>{
 for(const [code,word] of [['HT','Traffic held at'],['RC','Closed at']]){
  const a=await check('Chains are required from Truckee to Kings Beach',[point(code)]);
  assert.equal(a.run('overviewRoads()[0].id'),'267');
  assert.ok(text(trip(a)).includes(word+' South · Northstar Rd'));
  assert.match(trip(a),/trip-urgent/);
 }
});
test('stale, future, failed, wrong-route and cleared points cannot manufacture a current hold',async()=>{
 for(const [points,opts] of [[[point('HT','11:30:00')]],[[point('HT','13:30:00')]],[[point('HT','99:99:99')]],[[point('HT')],{failed:true}],[[point('HT','12:36:02',{route:'SR-89'})]],[[point('R-0')]],[[point('HT')],{data:{retrievedAt:'2026-12-26T19:00:00Z',points:[point('HT')]}}]]){
  const a=await check(release,points,opts);assert.match(trip(a),/Hold lifted/);assert.doesNotMatch(trip(a),/Check hold|Traffic held/);
 }
});
test('a stale highway bulletin cannot erase a current checkpoint or masquerade as clear',async()=>{
 const a=await check(clear,[point('R-2')]);a.run("state.roads.find(r=>r.id==='267').fetchedAt='2026-12-26T19:00:00Z'");
 assert.match(trip(a),/R-2.*highway report unavailable/);assert.doesNotMatch(trip(a),/No restrictions/i);
 a.clock.now+=31*60000;assert.match(trip(a),/Status unknown/);assert.doesNotMatch(trip(a),/\bR-2\b/);
});
test('an earlier hold in the opposite direction survives a directional release',async()=>{
 const a=await check(release.replace('held in both directions from','held northbound from'),[point('HT','12:30:00',{name:'Truckee'})]);
 assert.match(trip(a),/Check hold at South · Truckee · reports differ/);
});
test('chain levels use the stronger report in either direction and truck checks remain truck-specific',async()=>{
 for(const [bulletin,checkpoint] of [['R-1','R-2'],['R-2','R-1']]){
  const a=await check('Chains are required at '+bulletin+' from Truckee to Northstar',[point(checkpoint)]);
  assert.match(trip(a),/R-2 (at 1 checkpoint|in bulletin) · reports differ/);
 }
 const a=await check(clear,[point('MAX')]);
 assert.match(trip(a),/Truck restrictions at checkpoints · reports differ/);
 assert.doesNotMatch(trip(a),/No restrictions|\bR-2\b/);
});
test('both SR-89 closures lead chains even with Bliss first and competing I-80 and SR-267 restrictions',async()=>{
 const sr89=(status,name,direction)=>point(status,undefined,{route:'SR-89',name,direction});
 const a=await check(clear,[point('R-2'),point('HT',undefined,{route:'I-80'}),sr89('R-2','Luther Pass','North'),sr89('RC','Bliss State Park','South'),sr89('RC','Emerald Bay','North')]);
 for(const s of ['routeCards','allRoads','roadScopeGrid','statusBanner','resortCards'].map(id=>a.elements.get(id).innerHTML||a.elements.get(id).textContent).concat(a.run("tripRoadMarkup('89')"))){
  assert.match(text(s),/Closed at South · Bliss State Park \/ North · Emerald Bay · reports differ/);
 }
 assert.match(a.elements.get('roadStatNote').textContent,/Closure reported · reports differ: SR-89/);
 assert.match(text(a.elements.get('routeCards').innerHTML),/SR-267 R-2 at 1 checkpoint · reports differ/);
 assert.match(a.run("tripRoadMarkup('89')"),/R-2.*Luther Pass/);
});
const nv=(route,...statuses)=>({route,segments:statuses.map((status,i)=>({segment:route+' #'+i,observedAt:now,status}))});
const today=a=>['statusBanner','routeCards'].map(id=>text(a.elements.get(id).innerHTML||a.elements.get(id).textContent));
test('Nevada updates recompute the Today banner, count and routes, with no double counting or inferred all-clear',async()=>{
 const a=await check(clear);
 a.feeds.nevada={retrievedAt:now,groups:[nv('I-80','No Report'),nv('US-50','No Report','Chains Required','Chains Required'),nv('SR-431','Closed'),nv('SR-207','Chains Required'),nv('SR-28','Chains Required')]};
 await a.run("loadSupplemental('nevada',true)");
 assert.equal(a.elements.get('roadStat').textContent,'8');
 assert.match(a.elements.get('statusBanner').innerHTML,/8 of 12/);
 for(const s of today(a)){
  for(const name of ['I-80 · NV','US-50 · NV','NV-431','NV-207','NV-28','I-580 · NV'])assert.ok(s.includes(name),name+' missing in '+s);
  assert.match(s,/No road report from 511 · unknown: I-80 · NV|I-80 · NV Unknown · Nevada 511 says/);
  assert.match(s,/Chain notice · 1 unknown: US-50 · NV|US-50 · NV Chain notice · 1 unknown/);
 }
 const note=a.elements.get('roadStatNote').textContent;
 assert.match(note,/Nevada closure report: NV-431/);
 assert.match(note,/Nevada chain reports: US-50 · NV, NV-207, NV-28/);
 assert.match(note,/Incomplete Nevada reports: I-80 · NV, US-50 · NV, I-580 · NV/);
 assert.match(note,/Full directional road reports/);
 assert.doesNotMatch(note,/No road report from 511|Chain notice · 1 unknown/);
 assert.match(a.run("tripRoadMarkup('I-80')"),/Status unknown/);
 assert.match(a.run("tripRoadMarkup('US-50')"),/Chains Required · Some segments unknown/);
 assert.deepEqual(plain(a.run("tripCorridors('rose','main','west')")),['80','267','28','SR-28','SR-431']);
 a.clock.now+=31*60000;a.run('renderRoads()');
 for(const s of today(a)){assert.match(s,/Unknown/);assert.doesNotMatch(s,/Chain notice|Closure notice/)}
 assert.match(a.elements.get('roadStatNote').textContent,/Incomplete Nevada reports:/);
 assert.doesNotMatch(a.elements.get('roadStatNote').textContent,/Nevada chain reports:|Nevada closure report:/);
});
test('failed Nevada refresh and No Report keep conditions unknown on all three Today surfaces',async()=>{
 const a=await check(clear);
 a.feeds.nevada={retrievedAt:now,groups:[nv('I-80','Chains Required'),nv('US-50','No Report'),nv('SR-431','No Report'),nv('SR-207','No Report'),nv('SR-28','No Report')]};
 await a.run("loadSupplemental('nevada',true)");
 assert.equal(a.elements.get('roadStat').textContent,'5');
 a.feeds.nevada=null;await a.run("loadSupplemental('nevada',true)");
 assert.equal(a.elements.get('roadStat').textContent,'4');
 for(const s of today(a)){assert.match(s,/Earlier chain requirement · current unknown: I-80 · NV|I-80 · NV Unknown · Last reported: Chains Required/);assert.match(s,/No road report from 511 · unknown: US-50 · NV, NV-431, NV-207, NV-28|US-50 · NV Unknown · Nevada 511 says/);}
 assert.match(a.elements.get('roadStatNote').textContent,/Earlier chain requirement · current unknown: I-80 · NV/);
 assert.match(a.elements.get('roadStatNote').textContent,/12 of 12 routes have incomplete current coverage/);
 assert.doesNotMatch(a.elements.get('roadStatNote').textContent,/Nevada chain reports:|Nevada closure report:/);
});
test('Nevada 511 SR-28 query accepts only Reno-area SR-28, excluding California, SR-289 and cross streets',async()=>{
 const rows=['From US-50 to Secret Harbor','From Secret Harbor to Memorial Point','From Memorial Point to SR-431','From SR-431 to Crystal Bay'].map((description,id)=>({id,description,area:'Reno',roadway:'SR-28',primaryCondition:'Chains Required'}));
 const unrelated=[{area:'California',roadway:'SR-28'},{area:'Reno',roadway:'SR-289'},{area:'Reno',roadway:'US-50',description:'From SR-28 to Carson City line'}];
 const response=data=>({data,recordsFiltered:data.length});
 const fetched=await fetchNevadaRoads(async url=>JSON.parse(new URL(url).searchParams.get('query')).search.value==='SR-28'?response([...unrelated,...rows]):response([]));
 const segments=fetched.groups.find(g=>g.route==='SR-28').segments;
 assert.deepEqual(segments.map(s=>s.segment),rows.map(r=>r.description));
 assert.throws(()=>parseNevadaRoads('SR-28',response(unrelated)),/No verified Tahoe/);
 const absent=await fetchNevadaRoads(async()=>response(unrelated));
 assert.equal(absent.groups.find(g=>g.route==='SR-28').unavailable,true);
});
test('a failed refresh cannot turn recently observed restrictions into an all-clear',async()=>{
 const a=await check(clear,[point('R-2')],{failed:true});
 assert.match(text(a.elements.get('routeList').innerHTML),/SR-267.*Unknown · checkpoint refresh failed/);
 assert.match(trip(a),/Status unknown/);
});
test('mixed Nevada ages foreground recent named chain notices and separate older ones',async()=>{
 const a=page({now});await a.settle();
 const group={route:'SR-431',incidents:[],incidentsAt:now,segments:[
  {segment:'Older',status:'Chains required',observedAt:'2026-12-26T14:00:00Z',stale:true},
  {segment:'From Timberline Dr to Thomas Creek Rd',status:'Chains required',observedAt:now}
 ]};
 const label=a.run('nvCurrentLabel('+JSON.stringify(group)+',false)');
 assert.match(label,/1 recent restriction report.*12:38 PM.*Older notices.*6:00 AM/);
 const view=failed=>a.run('nvEvidenceMarkup('+JSON.stringify(group)+','+failed+')');
 assert.match(view(false),/Timberline Dr to Thomas Creek Rd.*Chains required.*12:38 PM/);
 assert.doesNotMatch(view(true),/Timberline Dr/);
});
test('D05 an eastbound release retains an omitted westbound hold time and a separate R-2',async()=>{
 const p=page({now});await p.settle();
 const control=(direction,status,stamp,name='Donner')=>point(status,stamp,{route:'I-80',name,direction});
 const observe=points=>{
  p.run("state.roads=[{id:'80',fetchedAt:"+JSON.stringify(now)+",status:'clear',report:'No traffic restrictions'}];supplementalState.chains="+JSON.stringify({data:{points,retrievedAt:now}})+";rememberRoads()");
  return text(p.run("tripRoadMarkup('80')"));
 };
 const east=control('East','HT','12:30:00'),west=control('West','HT','12:30:00'),chain=control('East','R-2','12:36:00','Baxter');
 observe([east,west,chain]);
 const gap=observe([control('East','HT','12:33:00'),chain]);
 assert.match(gap,/West · Donner · last confirmed .*12:30/);
 const rollback=observe([control('East','R-0','12:31:00'),chain]);
 assert.match(rollback,/unverified · HT · East · Donner/);
 assert.doesNotMatch(rollback,/R-0 observed/);
 const released=observe([control('East','R-0','12:35:00'),chain]);
 assert.match(released,/West · Donner · last confirmed .*12:30/);
 assert.match(released,/East · Donner · hold observed .*12:33.*R-0 observed .*12:35.*exact change time unknown/);
 assert.match(released,/R-2 · East · Baxter/);
 assert.doesNotMatch(released,/No restrictions|unverified · HT · East/);
 const recovered=observe([control('East','R-0','12:37:00'),control('West','R-0','12:37:00'),chain]);
 assert.doesNotMatch(recovered,/prior restriction unverified/i);
 assert.match(recovered,/R-2/);
});
test('mountain cards and Plan both retire an expired bulletin',async()=>{
 const a=await check(active);
 a.run("state.roads.find(r=>r.id==='267').fetchedAt=new Date(Date.now()-15*60000).toISOString();supplementalState.chains=null");
 assert.match(text(a.run("sixAreaTable('today')")),/SR-267\s+Unverified/);
 assert.equal(a.run("tripCaCurrent(tripCaRow('267'))"),false);
});

test('a direction inherited from a Caltrans heading cannot release the opposite checkpoint',async()=>{
 const notice='**For Northbound Traffic:\n'+release.replace(' in both directions','');
 const north=point('HT','12:30:00',{name:'Truckee',direction:'North'}),south=point('HT','12:30:00',{name:'Truckee',direction:'South'});
 const a=await check(notice,[north,south]);
 assert.match(trip(a),/Check hold at South · Truckee · reports differ/);
 assert.doesNotMatch(trip(a),/HT · North · Truckee/);
});
test('unknown release direction, equal observation time and place substrings cannot establish a hold release',async()=>{
 for(const [notice,checkpoint] of [
  [release.replace(' in both directions',''),point('HT','12:30:00',{name:'Truckee'})],
  [release,point('HT','12:32:00',{name:'Truckee'})],
  [release.replace('from 5 mi south of Truckee to Truckee (Placer Co)','at East Truckee'),point('HT','12:30:00',{name:'Truckee'})],
  [release.replace('1232 hrs','1239 hrs'),point('HT','12:30:00',{name:'Truckee'})]
 ]){
  const a=await check(notice,[checkpoint]);
  assert.match(trip(a),/Check hold at South · Truckee · reports differ/);
 }
});
test('two dated direction-specific releases resolve their own older holds only',async()=>{
 const notices=['**For Northbound Traffic:',release.replace(' in both directions',''),'**For Southbound Traffic:',release.replace(' in both directions','')].join('\n');
 const a=await check(notices,[point('HT','12:30:00',{name:'Truckee',direction:'North'}),point('HT','12:30:00',{name:'Truckee',direction:'South'}),point('R-2')]);
 assert.match(trip(a),/Hold lifted.*R-2/);
 assert.doesNotMatch(trip(a),/Check hold|Traffic held/);
});

test('a stronger unverified prior hold does not conceal current US-50 chains or their timestamp',async()=>{
 const a=page({now});await a.settle();
 const control=(direction,status,stamp,name,id)=>point(status,stamp,{route:'US-50',name,direction,id});
 const bulletin={id:'50',source:'https://roads.dot.ca.gov/?roadnumber=50',fetchedAt:now,status:'chains',report:'Chains required from Kyburz to Meyers.',evidence:{bulletinPublishedAt:now}};
 const observe=(points)=>{
  a.run('state.roads=['+JSON.stringify(bulletin)+'];supplementalState.chains='+JSON.stringify({data:{points,retrievedAt:now}})+';rememberRoads();renderRoads()');
 };
 const hold=control('West','HT','12:30:00','Meyers','hold-west'),chain={...control('East','R-2','12:36:00','Sand Flat','chain-east'),issueTime:{statusDate:'2026-12-26',statusTime:'12:33:00'}};
 observe([hold,chain]);observe([chain]);
 const row=JSON.parse(a.run("JSON.stringify(tripCaRow('50'))"));
 assert.equal(row.status,'unavailable','passage must remain unverified');
 assert.equal(row.currentRestrictionStatus,'chains');
 assert.match(a.elements.get('roadScopeGrid').innerHTML,/class="scope-chip chains partial-coverage" data-road="50"[^>]*><b>US-50 · CA<\/b><span>R-2 at 1 checkpoint[^<]*prior restriction unverified/);
 assert.equal(a.run("tripCaCurrent(tripCaRow('50'))"),false);
 assert.match(row.displayLabel,/R-2 at 1 checkpoint.*prior restriction unverified/);
 assert.match(row.report,/Current checkpoint · R-2 · East · Sand Flat · observed .*12:36 PM.*status issued .*12:33 PM/);
 assert.match(row.report,/Prior restriction unverified · HT · West · Meyers · last confirmed .*12:30 PM/);
 assert.match(row.report,/Current highway bulletin.*\nChains required from Kyburz to Meyers/);
 a.run("roadDetail('50')");
 for(const markup of [a.elements.get('routeCards').innerHTML,a.elements.get('statusBanner').innerHTML,a.elements.get('modalBody').innerHTML,a.run("tripRoadMarkup('50')"),a.run("sixAreaTable('today')")]){
  assert.match(text(markup),/R-2.*prior restriction unverified/i);
  assert.doesNotMatch(text(markup),/No traffic restrictions/i);
 }
 assert.match(a.run("tripRoadGate(['50'],'heavenly')"),/Unverified coverage: US-50 CA \(R-2.*prior restriction unverified/);
 assert.match(a.elements.get('roadStatNote').textContent,/R-2.*prior restriction unverified/);
 assert.equal(a.elements.get('roadStat').textContent,'1','count the current chain report independently of missing prior coverage');
 // When no fresh restriction is returned, do not retain the known-chain label.
 a.run("state.roads[0].status='clear';state.roads[0].report='No traffic restrictions';supplementalState.chains.data.points=[{...supplementalState.chains.data.points[0],status:'R-0'}]");
 assert.doesNotMatch(a.run("roadStatusLabel(tripCaRow('50'))"),/R-2/);
});

test('partial US-50 listing settles a newer exact-ID chain state but not a separate or rolled-back hold',async()=>{
 const a=page({now});await a.settle();
 const control=(direction,status,record,issue,id,name='Meyers')=>point(status,record,{route:'US-50',name,direction,id,issueTime:{statusDate:'2026-12-26',statusTime:issue}});
 const bulletin={id:'50',source:'https://roads.dot.ca.gov/?roadnumber=50',fetchedAt:now,status:'chains',report:'Chains required from Kyburz to Meyers.',evidence:{bulletinPublishedAt:now}};
 const observe=points=>{
  a.run('state.roads=['+JSON.stringify(bulletin)+'];supplementalState.chains='+JSON.stringify({data:{points,retrievedAt:now}})+';rememberRoads();renderRoads()');
  return JSON.parse(a.run("JSON.stringify(tripCaRow('50'))"));
 };
 const east=control('East','HT','12:30:00','12:20:00','east'),west=control('West','HT','12:30:00','12:20:00','west'),chain=control('East','R-2','12:30:00','12:20:00','chain','Sand Flat');
 observe([east,west,chain]);
 const stale=control('West','MIN','11:00:00','10:00:00','stale','Strawberry');
 const newChain=control('East','R-2','12:36:00','12:31:00','chain','Sand Flat');
 const unrelated=control('West','MIN','12:36:00','12:35:00','other');
 const rollback=control('West','R-2','12:36:00','12:15:00','west');
 let row=observe([east,rollback,newChain,unrelated,stale]);
 assert.match([row.report,...(row.controlNotes||[])].join('\n'),/Prior restriction unverified · HT · West · Meyers/);
 const update=control('West','R-2','12:37:00','12:35:00','west');
 row=observe([update,newChain,unrelated,stale]);
 assert.equal(row.status,'unavailable','the other direction remains unresolved');
 assert.match(row.report,/Prior restriction unverified · HT · East · Meyers/);
 assert.doesNotMatch(row.report,/Prior restriction unverified · HT · West · Meyers|Prior restriction unverified · R-2 · East · Sand Flat/);
 assert.match(row.report,/West · Meyers · hold observed .*12:30 PM.*R-2 observed .*12:37 PM/);
 // Another incomplete poll does not resurrect the already matched hold.
 row=observe([update,newChain,unrelated,stale]);
 assert.doesNotMatch(row.report,/Prior restriction unverified · HT · West · Meyers/);
 assert.match(row.report,/Prior restriction unverified · HT · East · Meyers/);
 // A current clear bulletin with no usable points cannot mask either prior
 // direction behind a generic unavailable-checkpoint label.
 a.run("state.roads[0].status='clear';state.roads[0].report='No traffic restrictions';supplementalState.chains.data.points="+JSON.stringify([stale]));
 const unknown=JSON.parse(a.run("JSON.stringify(tripCaRow('50'))"));
 assert.equal(unknown.status,'unavailable');
 assert.match(unknown.report,/Prior restriction unverified · HT · East/);
 const eastUpdate=control('East','R-2','12:38:00','12:37:00','east');
 row=observe([eastUpdate,update,newChain,unrelated,stale]);
 assert.equal(row.status,'chains');
 assert.equal(row.unverified,true);
 assert.match(row.displayLabel,/other checkpoints unverified/);
 assert.doesNotMatch([row.report,...(row.controlNotes||[])].join('\n'),/Prior restriction unverified · HT/);
 assert.match(a.run("tripRoadGate(['50'],'heavenly')"),/Unverified coverage/);
});
