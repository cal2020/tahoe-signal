import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {pushSnapshot,pushChange} from '../worker/push.js';
import {operationWatchStatus,operationLimitedService} from '../worker/operation-watch-status.js';
import {createOperationForegroundMemory,reconcileOperationHistory} from '../worker/ski-day.js';

const now='2026-12-31T20:56:28Z',clock=Date.parse(now);
const source='https://skirose.com/feed/snow-report-xml';
const watches=[{kind:'lifts',area:'rose',point:'summit',name:'Synthetic Summit chair'},{kind:'terrain',area:'rose',point:'Chutes gates',name:'Synthetic Chutes gates'}];
const phases=[
 ['Hold','Wind hold','Next update 1:30 PM PT · synthetic fixture'],
 ['Unknown','Avalanche mitigation','Next report 1:45 PM PT · synthetic fixture'],
 ['Unknown','Limited opening','Only selected gates · synthetic fixture'],
 ['Closed','Closed','Synthetic closure']
];
const report=(i,issue=i)=>{const [status,rawStatus,note]=phases[i];return {id:'rose',source,issuedAt:new Date(clock-45*60000+issue*5*60000).toISOString(),observedAt:now,lifts:[{id:'summit',name:'Synthetic Summit chair',status,rawStatus,note},{id:'base',name:'Synthetic Base chair',status:'Open'}],zones:[{name:'Chutes gates',status,rawStatus,note}],terrain:null};};
const snap=(w,r)=>pushSnapshot(w,{'lift-terrain':{reports:[r],retrievedAt:now}},clock);
test('W07 exact named lift and gate watch follows newer hold, mitigation, limited opening and closure without claiming release',async()=>{
 const p=page({now});await p.settle();
 p.run('extraWatches='+JSON.stringify(watches)+';watchBaselines={};watchInbox=[];liftView.selected="rose";liftView.query=""');
 let old=[];
 for(let i=0;i<4;i++){
  const r=report(i),next=watches.map(w=>snap(w,r));assert.ok(next.every(Boolean));
  p.run('liftView.reports.rose='+JSON.stringify(r)+';processLiftWatches([liftView.reports.rose])');
  for(let j=0;j<2;j++){
   const key=p.run('extraKey(extraWatches['+j+'])'),local=plain(p.run('watchBaselines['+JSON.stringify(key)+']'));
   assert.deepEqual(local,plain(next[j]));
   if(i){
    const change=pushChange(watches[j],old[j],next[j],clock);
    assert.ok(change);assert.match(change.body,/Synthetic Summit chair|Chutes gates/);
    assert.match(change.body,/Hold → Reported avalanche mitigation|Reported avalanche mitigation .* → Reported limited opening|Reported limited opening .* → Closed/);
    assert.doesNotMatch(change.body,/→ Open(?:$|[ ;(])/);
   }
  }
  assert.equal(p.run('watchInbox.length'),i*2);
  p.run('liftView.mode="terrain";renderLiftList()');
  const markup=p.elements.get('liftList').innerHTML;
  assert.match(markup,/Chutes gates/);assert.match(markup,/data-watch-point="Chutes gates"/);
  assert.match(markup,/Official operations source/);
  assert.match(markup,/Patrol clearance and resort opening cannot be predicted from backcountry advisories/);
  if(i<2)assert.match(markup,/not a confirmed opening/);
  if(i===2)assert.match(markup,/Reported limited opening \(extent unverified\)/);
  old=next;
 }
 const saved=plain(p.run('watchBaselines'));
 p.run('processLiftWatches('+JSON.stringify([report(0,3)])+');processLiftWatches('+JSON.stringify([report(0)])+')');
 assert.equal(p.run('watchInbox.length'),6);assert.deepEqual(plain(p.run('watchBaselines')),saved);
 assert.equal(pushChange(watches[0],old[0],snap(watches[0],report(0,3)),clock),null);
});
test('W07 same-issue conflicting qualified wording is quarantined for the chair and gate, with unrelated chair intact',()=>{
 const a=report(1),b=report(2,1),memory=createOperationForegroundMemory();
 const prior=memory({reports:[a]},[],clock);
 assert.equal(prior.state,'isolate-local');
 const out=reconcileOperationHistory({reports:[b]},[prior.receipt],clock).reports[0];
 assert.equal(out.operationDispute.lifts,true);assert.equal(out.operationDispute.zoneDisputed,true);
 assert.equal(out.lifts[0].sourceConflict,true);assert.equal(out.zones[0].sourceConflict,true);
 assert.equal(out.lifts[1].status,'Open');
 for(const w of watches)assert.equal(snap(w,out),null);
 const retained=memory({reports:[b]},[prior.receipt],clock);
 const again=reconcileOperationHistory({reports:[a]},[retained.receipt],clock).reports[0];
 assert.equal(again.lifts[0].sourceConflict,true);assert.equal(again.zones[0].sourceConflict,true);
});
test('W07 unknown labels, source disputes, old receipts and partial service cannot establish full operation or route reach',async()=>{
 const p=page({now});await p.settle();
 for(const rawStatus of ['constructor','prototype','Unknown','Open maybe','Avalanche advisory','Patrol will open at noon','No avalanche mitigation','Closed due to avalanche']){
  const l={status:'Unknown',rawStatus};assert.equal(operationWatchStatus(l),null);
  assert.equal(p.run('operationWatchStatus('+JSON.stringify(l)+')'),null);
 }
 const partial={id:'summit',name:'Synthetic Summit chair',status:'Open',rawStatus:'Open to Mid-Station Only'};
 for(const rawStatus of ['Open to Mid-Station Only','Open to mid','Open · Foot passengers only','Open for pedestrians','Download-only','Scenic only','Sightseeing only','Partial service','Limited service','No skiing']){
  const limited={...partial,rawStatus};assert.equal(operationLimitedService(limited),true,rawStatus);
  assert.equal(p.run('operationWatchStatus('+JSON.stringify(limited)+')'),operationWatchStatus(limited));
 }
 assert.equal(operationLimitedService(partial),true);
 assert.equal(operationWatchStatus(partial),'Open · limited service (full access unverified)');
 assert.equal(p.run('operationWatchStatus('+JSON.stringify(partial)+')'),operationWatchStatus(partial));
 const r=report(2);
 for(const flag of [{stale:true},{failedRefresh:true},{olderResponseAt:r.issuedAt}]){
  assert.equal(snap(watches[0],{...r,...flag}),null);
  const ui=p.run('namedOperationUpdate("rose",'+JSON.stringify({...r,...flag})+','+JSON.stringify(r.lifts[0])+')');
  assert.match(ui,/current state unverified/);assert.match(ui,/Alternate laps unverified/);
 }
 const disputed={...r,lifts:r.lifts.map((l,i)=>i===0?{...l,sourceConflict:true}:l)};
 assert.equal(snap(watches[0],disputed),null);
 const unknown={...r,lifts:[{...r.lifts[0],rawStatus:'constructor'}]};
 assert.equal(snap(watches[0],unknown),null);
 // A qualified Open response can count the chair as running, but its
 // full route and destination cannot be treated as reachable.
 const area='heavenly',base='ca',map=p.run('accessMap("heavenly")'),rows=Object.keys(map.names).filter(id=>map.links.some(x=>x[2]===id)).map(id=>({id,name:map.names[id],status:'Closed'}));
 rows.find(l=>l.id==='2771').status='Open';rows.find(l=>l.id==='2771').rawStatus='Open to Mid-Station Only';
 const reports={heavenly:{id:area,lifts:rows,terrain:{trails:[]}}};
 for(const variant of [{rawStatus:'Open to Mid-Station Only'},{rawStatus:'Open · Foot passengers only'},{rawStatus:'Download-only'},{rawStatus:'Open',sourceConflict:true},{rawStatus:'Open',relayLiftConflict:{}}]){
  Object.assign(rows.find(l=>l.id==='2771'),{sourceConflict:false,relayLiftConflict:null,...variant});
  assert.equal(p.run('planReachFrom("heavenly",'+JSON.stringify(reports)+',0).points("ca").has("lakeview")'),false,JSON.stringify(variant));
  assert.equal(p.run('accessFrom("heavenly","ca",'+JSON.stringify(reports)+').anyOpen'),false,JSON.stringify(variant));
 }
});
