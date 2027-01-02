import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {page,checkpoints} from './page-harness.mjs';
import {scopedRoadReport} from '../worker/road-scope.js';
const now='2026-12-26T20:38:07Z',clear='No traffic restrictions are reported for this area.';
const text=s=>String(s).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
const road=(id,report,at=now)=>({id,source:'https://roads.dot.ca.gov/?roadnumber='+id,fetchedAt:at,...scopedRoadReport(id,report)});
async function shown(chains,report=clear){
 const a=page({now,roads:['80','50','88','89','267'].map(id=>road(id,id==='267'?report:clear))});await a.settle();
 a.run('supplementalState.chains='+(chains===undefined?'undefined':JSON.stringify(chains))+';renderRoads();drawDecisionViews()');return a;
}
const label=(a,id='267')=>a.run("roadStatusLabel(roadDisplay(state.roads.find(r=>r.id==='"+id+"')))");
const surfaces=a=>[...['statusBanner','roadStatNote','routeCards','routeList','allRoads','roadScopeGrid'].map(id=>a.elements.get(id).innerHTML||a.elements.get(id).textContent),a.run("tripRoadMarkup('267')")].map(text);
const good=checkpoints(now),old=checkpoints('2026-12-26T19:50:00Z');
test('fresh checkpoints without controls keep the all-clear',async()=>{const a=await shown({data:good});assert.equal(label(a),'No restrictions');assert.equal(label(a,'88'),'No restrictions')});
test('a clear bulletin alone is never an all-clear when checkpoints are missing, old, or unreadable',async()=>{
 const without=route=>({...good,points:good.points.filter(p=>p.route!==route)});
 for(const [name,chains] of [['never loaded',{failed:true}],['old records in a new download',{data:{...old,retrievedAt:now}}],['old download',{data:{...good,retrievedAt:'2026-12-26T20:00:00Z'}}],['no record time',{data:{...good,points:good.points.map(p=>({...p,recordTime:null}))}}],
  ['no points for the route',{data:without('SR-267')}],['no points at all',{data:{...good,points:[]}}],['an unknown code',{data:{...good,points:[...good.points,{...good.points[0],route:'SR-267',status:'X-9'}]}}],['one old restriction',{data:{...good,points:[...good.points,{...old.points[0],route:'SR-267',status:'R-2'}]}}]]){
  const a=await shown(chains);assert.equal(label(a),'Checkpoints not verified',name);
  for(const s of surfaces(a)){assert.match(s,/SR-267/,name);assert.match(s,/[Cc]heckpoints not verified/,name)}
  assert.doesNotMatch(text(a.run("tripRoadMarkup('267')")),/No restrictions|No traffic restrictions/,name);
 }
});
test('a missing district only affects the highways it covers',async()=>{
 const down=d=>({data:{...good,districts:good.districts.map(x=>x.district===d?{district:d,unavailable:true}:x)}});
 const three=await shown(down(3));for(const id of ['80','50','88','89','267'])assert.equal(label(three,id),'Checkpoints not verified',id);
 const ten=await shown(down(10));for(const id of ['88','89'])assert.equal(label(ten,id),'Checkpoints not verified',id);for(const id of ['80','50','267'])assert.equal(label(ten,id),'No restrictions',id);
});
test('before the first checkpoint read the road says it is checking',async()=>{const a=await shown(undefined);assert.equal(label(a),'Checking…');assert.equal(label(await shown({pending:{}})),'Checking…')});
test('missing checkpoints never hide or soften a restriction in the bulletin',async()=>{
 assert.equal(label(await shown({failed:true},'Is closed from Truckee to Kings Beach')),'Closure reported');
 assert.equal(label(await shown({failed:true},'Chains are required from Truckee to Kings Beach')),'Chain controls');
});
test('Nevada: a word like "No" only cancels the words next to it',()=>{
 const a=page({now}),tone=(...s)=>a.run('nvHeadline('+JSON.stringify({segments:s.map(status=>({segment:'x',observedAt:now,status}))})+',false).tone');
 for(const s of ['Road Closed - No detour','Closed to all traffic','Closed, no access','Closure in effect, no estimated reopening','Road Closed without notice','Reopened, then closed at Mt. Rose summit','Road Closed. Restrictions lifted at Incline'])assert.equal(tone(s),'closure',s);
 for(const s of ['Chains Required, no trailers','Chains Required, All Vehicles except 4-wheel drive with Snow tires','Chains or Snow Tires Required','No parking. Chains required'])assert.equal(tone(s),'chains',s);
 for(const s of ['No closures','No road closures','No chains required','Chains not required','Chain controls lifted','Closure lifted','Closure has been removed','Reopened','Chains are no longer required','Without chain controls'])assert.equal(tone(s),'report',s);
 assert.equal(tone('No Report'),'unavailable');assert.equal(tone('No closures','Road Closed - No detour'),'closure');
});
test('an on-screen watch stays quiet when Caltrans only rewords a start time, and history still records it',async()=>{
 const base='Westbound traffic is reduced to 1 lane at the Jct of SR 20 (Nevada Co)',at=' at 1019 hrs on 12/26/26',first='2026-12-26T20:30:00Z';
 const run=async(before,after)=>{const a=page({now,chains:good,roads:['80','50','88','89','267'].map(id=>road(id,id==='80'?after:clear)),stored:{'ts-rules':JSON.stringify([{road:'80',kind:'any'}]),'ts-snapshot':JSON.stringify([road('80',before,first)])}});a.run('globalThis.sent=[];watchEmit=t=>sent.push(t)');await a.run('refresh()');await a.settle();return {sent:JSON.parse(a.run('JSON.stringify(sent)')),noted:a.run("state.history.filter(e=>e.id==='80'&&!e.initial).length")}};
 assert.deepEqual(await run(base,base+at),{sent:[],noted:1});
 for(const after of [base.replace('1 lane','2 lanes'),base+' - Due to snow',base+' at 1300 hrs on 12/26/26'])assert.equal((await run(base,after)).sent.length,1,after);
});
test('an archived duplicate named range is not another on-screen road alert',async()=>{
 const notice='Chains are required from Truckee to Gold Run',changed='Chains are required from Truckee to Nyack',first='2026-12-26T20:30:00Z';
 const run=async(after)=>{
  const before={...road('80',notice,first),report:notice+'\n'+notice};
  const a=page({now,chains:good,roads:['80','50','88','89','267'].map(id=>road(id,id==='80'?after:clear)),stored:{'ts-rules':JSON.stringify([{road:'80',kind:'any'}]),'ts-snapshot':JSON.stringify([before])}});
  a.run('globalThis.sent=[];watchEmit=t=>sent.push(t)');await a.run('refresh()');await a.settle();
  return {sent:JSON.parse(a.run('JSON.stringify(sent)')),noted:a.run("state.history.filter(e=>e.id==='80'&&!e.initial).length")};
 };
 assert.deepEqual(await run(notice),{sent:[],noted:1});
 assert.equal((await run(changed)).sent.length,1);
});
test('the page and the worker compare road reports with the same code',()=>{
 const cut=(s,to)=>s.slice(s.indexOf('// Caltrans adds, drops and rephrases'),s.indexOf(to)).trim(),html=readFileSync('app.html','utf8'),worker=readFileSync('worker/road-scope.js','utf8');
 const ours=cut(html,'// Reconcile checkpoint observations');assert.ok(ours.length>500);assert.equal(ours,cut(worker,'export function pacificStamp').replace('export function','function'));
});

test('checkpoint detail separates fresh directional listings, older controls, and bulletin-only restrictions without claiming clearance',async()=>{
 const p=page({now,roads:['80','50','88','89','267','28'].map(id=>road(id,id==='88'?'Chains are required from Dew Drop to Kirkwood':clear))});await p.settle();
 const data=checkpoints(now,[
  {id:'current-east',route:'I-80',name:'Donner Summit',direction:'East',status:'R-2',description:'Passenger chain control',issueTime:{statusDate:'2026-12-26',statusTime:'12:35:00'}},
  {id:'closure',route:'I-80',name:'Colfax',direction:'West',status:'ROAD CLOSED',description:'Closed at point',issueTime:{statusDate:'2026-12-26',statusTime:'12:37:00'}},
  {id:'older',route:'I-80',name:'Truckee',direction:'East',status:'HT',recordTime:{recordDate:'2026-12-26',recordTime:'11:00:00'}},
  {id:'truck',route:'US-50',name:'Echo Summit',direction:'West',status:'TS'},
  {id:'clock',route:'SR-267',name:'Brockway Summit',direction:'North',status:'R-1',recordTime:{recordDate:'2026-12-26',recordTime:'12:33:00'},issueTime:{statusDate:'2026-12-26',statusTime:'12:36:00'}},
  {id:'unknown',route:'SR-28',name:'Kings Beach',status:'X-9'},
  {id:'excluded',route:'SR-89',name:'Hobart Mills',direction:'North',status:'R-3'},
  {id:'included',route:'SR-89',name:'Prosser Dam Road',direction:'South',status:'R-1M'},
  {id:'cleared',route:'I-80',name:'Floriston',direction:'West',status:'R-0'}
 ]);
 data.districts[1]={district:10,unavailable:true};
 const render=(data,failed=false)=>{p.run('renderSupplemental("chains",'+JSON.stringify(data)+',tsq("#chainPoints"),'+failed+')');return p.elements.get('chainPoints').innerHTML};
 const markup=render(data),i80=markup.split('data-refresh-anchor="ca-points-I-80"')[1].split('data-refresh-anchor="ca-points-US-50"')[0],fresh=i80.split('<details id="chainPrior-I-80">')[0],prior=i80.slice(fresh.length);
 assert.match(markup,/District 10: unavailable/);
 assert.match(markup,/not a continuous road report/);assert.match(markup,/later highway bulletin may differ/);
 assert.match(fresh,/2 fresh non-clear point reports/);assert.match(fresh,/1 unverified listing/);
 assert.match(fresh,/West<\/span><h4>Colfax<\/h4><p class="chain-point-status">RC · Road closed/);
 assert.ok(fresh.indexOf('Colfax')<fresh.indexOf('Donner Summit'));
 assert.match(fresh,/East<\/span><h4>Donner Summit<\/h4><p class="chain-point-status">R-2/);
 assert.match(fresh,/Passenger chain control/);assert.match(fresh,/Data record: Dec 26, 12:38 PM PT/);
 assert.match(fresh,/Status changed: Dec 26, 12:35 PM PT/);assert.doesNotMatch(fresh,/Truckee|Floriston/);
 assert.match(prior,/Truckee.*Current status unverified · last listed HT · Traffic held/);
 assert.match(markup,/TS · All trucks must stop for chain screening/);
 assert.match(markup,/Status changed: Dec 26, 12:36 PM PT · conflicts with data record; transition unverified/);
 assert.match(markup,/Direction not supplied.*Kings Beach.*Current status unverified · last listed X-9/);
 assert.match(markup,/Prosser Dam Road.*R-1M/);assert.doesNotMatch(markup,/Hobart Mills/);
 assert.match(markup,/No non-clear point supplied. This does not verify an unrestricted highway/);
 assert.match(markup,/The Caltrans corridor report lists chain controls here/);
 const stale=render(data,true);
 assert.match(stale,/Refresh failed · previous observations only/);assert.match(stale,/Current response unverified/);
 assert.doesNotMatch(stale,/class="chain-point chain-point-fresh/);
 assert.match(stale,/Colfax.*Current status unverified · last listed RC · Road closed/);
});
