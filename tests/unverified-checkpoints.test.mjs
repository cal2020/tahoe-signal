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
test('the page and the worker compare road reports with the same code',()=>{
 const cut=(s,to)=>s.slice(s.indexOf('// Caltrans adds, drops and rephrases'),s.indexOf(to)).trim(),html=readFileSync('app.html','utf8'),worker=readFileSync('worker/road-scope.js','utf8');
 const ours=cut(html,'// Reconcile checkpoint observations');assert.ok(ours.length>500);assert.equal(ours,cut(worker,'export function pacificStamp').replace('export function','function'));
});
