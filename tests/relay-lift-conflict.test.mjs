import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';

// Recorded Dec 31 public data: official lift list 12:47 PM, newer 12:49 PM
// public conditions relay. Exact names, status, source and clocks retained.
const now='2026-12-31T20:56:28.056Z',issuedAt='2026-12-31T20:47:53.062Z',
 source='https://lists.merlins.org/archives/kwconditions/2026-December.txt';
const official={id:'kirkwood',source:'https://www.kirkwood.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx',issuedAt,observedAt:'2026-12-31T20:56:20.293Z',lifts:[
 {id:'3191',name:'#5 Solitude',status:'Hold',rawStatus:'OnHold'},
 {id:'3184',name:'#6 Cornice Express',status:'Hold'},
 {id:'3185',name:'#7 TC Express',status:'Closed'}],
 terrain:{open:0,total:110},hours:'9AM- 4PM'};
const post={publishedAt:'2026-12-31T20:49:49.000Z',observedAt:'2026-12-31T20:49:49.847Z',source,categories:['lifts'],text:'Kirkwood Conditions - 12:50 | Lift Update\nChair 5 is now OPEN!'};
const feed={id:'kirkwood',relay:{source,observedAt:'2026-12-31T20:55:49.257Z'},posts:[post]};
async function fixture(r=official,f=feed){
 const a=page({now});await a.settle();a.run('liftView.reports='+JSON.stringify({kirkwood:r})+';state.resortFeeds='+JSON.stringify([f])+';state.resortLoadState="ready";dayPlanSeen={}');return a;
}
test('newer numbered opening is neither a confirmed opening nor a no-lifts-running assertion',async()=>{
 const a=await fixture();
 const report=plain(a.run('displayLiftReport("kirkwood")'));
 assert.deepEqual(report.lifts.map(l=>l.status),['Unknown','Hold','Closed']);
 assert.equal(report.relayLiftConflicts[0].officialStatus,'Hold');
 assert.equal(report.relayLiftConflicts[0].relayStatus,'Open');
 assert.deepEqual(plain(a.run('liftView.reports.kirkwood')),official);
 const html=a.run('wxLiftCell("kirkwood",liftView.reports.kirkwood,true)');
 assert.match(html,/0 listed open/);assert.match(html,/running count unknown/);
 assert.match(html,/#5 Solitude.*Official list Hold.*12:47 PM.*public conditions relay.*Open.*12:49 PM/);
 assert.doesNotMatch(html,/No lifts running/);
 assert.equal(a.run('dayPlanBasis("kirkwood",dayPlanToday()).mode'),'none');
 assert.match(a.run('dayPlanBasis("kirkwood",dayPlanToday()).text'),/running lift count is unverified/i);
 a.run('liftView.selected="kirkwood";renderLiftTerrain();state.selectedResort="kirkwood";renderMountainOperations()');
 for(const name of ['liftSummary','mountainLiveOps']){
  const markup=a.elements.get(name).innerHTML;
  assert.match(markup,/Lift updates differ/);
  assert.doesNotMatch(markup,/No lifts running\./);
 }
 assert.match(a.elements.get('liftList').innerHTML,/Official Hold · 12:47 PM PT; relay Open · 12:49 PM PT/);
 assert.match(a.run('resortReport(resorts.find(r=>r.id==="kirkwood"),0)'),/Lift updates differ/);
});
test('a newer closure contradicts an open list but never changes unrelated chair status or raw data',async()=>{
 const r={...official,lifts:official.lifts.map(l=>l.id==='3191'?{...l,status:'Open'}:l)};
 const f={...feed,posts:[{...post,text:post.text.replace('OPEN!','CLOSED for the day.')}]};
 const a=await fixture(r,f);
 assert.equal(a.run('displayLiftReport("kirkwood").lifts[0].status'),'Unknown');
 assert.equal(a.run('liftView.reports.kirkwood.lifts[0].status'),'Open');
 assert.equal(a.run('displayLiftReport("kirkwood").lifts[1].status'),'Hold');
 assert.match(a.run('wxLiftCell("kirkwood",liftView.reports.kirkwood)'),/relay<\/a> Closed/);
 const later='2026-12-31T20:54:00.000Z';
 a.run('liftView.reports.kirkwood.issuedAt='+JSON.stringify(later));
 assert.equal(a.run('displayLiftReport("kirkwood").lifts[0].status'),'Open');
});
test('no exact, same-day, newer, dated and trusted chair statement means no overlay',async()=>{
 const a=await fixture();
 const invalid=[
 {...post,text:post.text.replace('is now OPEN!','will open at 1PM.')},
 {...post,text:post.text.replace('is now OPEN!','is not OPEN!')},
 {...post,text:post.text.replace('Chair 5','Chair 15')},
 {...post,text:post.text.replace('Kirkwood Conditions','Heavenly Conditions')},
 {...post,publishedAt:'2026-12-31T20:46:00Z'},
 {...post,publishedAt:'2026-12-31T21:06:00Z'},
 {...post,publishedAt:'2026-12-30T20:49:49Z'},
 {...post,source:'https://elsewhere.test/kwconditions/2026-December.txt'},
 {...post,observedAt:undefined},
 {...post,categories:['parking']}
 ];
 for(const p of invalid){
  a.run('state.resortFeeds[0].posts='+JSON.stringify([p]));
  assert.equal(a.run('displayLiftReport("kirkwood").lifts[0].status'),'Hold',JSON.stringify(p));
 }
 a.run('state.resortFeeds[0].posts='+JSON.stringify([post])+';state.resortLoadState="error"');
 assert.equal(a.run('displayLiftReport("kirkwood").lifts[0].status'),'Unknown','failed relay refresh cannot resolve known discrepancy');
 a.clock.now=Date.parse('2027-01-01T18:00:00Z');
 assert.equal(a.run('displayLiftReport("kirkwood").lifts[0].status'),'Hold','prior date cannot be applied today');
});
test('latest matching statement supersedes older relay, but conflicting same-clock statements stay unverified',async()=>{
 const a=await fixture();
 const later={...post,publishedAt:'2026-12-31T20:53:00Z',observedAt:'2026-12-31T20:53:01Z',text:post.text.replace('is now OPEN!','has been placed on a WIND HOLD with NO ETO.')};
 a.run('state.resortFeeds[0].posts='+JSON.stringify([post,later]));
 assert.equal(a.run('displayLiftReport("kirkwood").lifts[0].status'),'Hold');
 a.run('state.resortFeeds[0].posts='+JSON.stringify([post,later,{...later,text:post.text}]));
 assert.equal(a.run('displayLiftReport("kirkwood").lifts[0].status'),'Unknown');
 assert.equal(a.run('displayLiftReport("kirkwood").relayLiftConflicts[0].relayStatus'),'Hold / Open');
});

test('worker and browser use exactly the same named-lift reconciliation',async()=>{
 const {readFileSync}=await import('node:fs');
 const {kirkwoodRelayLiftConflicts}=await import('../worker/relay-lifts.js');
 const app=readFileSync('app.html','utf8');
 assert.ok(app.includes(kirkwoodRelayLiftConflicts.toString()));
 const a=await fixture();
 assert.deepEqual(plain(a.run('displayLiftReport("kirkwood").relayLiftConflicts')),kirkwoodRelayLiftConflicts(official,feed,Date.parse(now)));
});

test('natural hourly receipt preserves raw inventory, archives dated relay contradiction and does not infer a transition',async()=>{
 const {captureResortHour,latestResortHour}=await import('../worker/ski-day.js');
 const {database}=await import('./database.mjs');
 const db=database();let reads=0;
 const load=(at,r,f)=>captureResortHour(db,()=>null,()=>({reports:[r],retrievedAt:at}),Date.parse(at),()=>Date.parse(at),null,null,null,null,null,null,null,null,()=>{reads++;return {resorts:[f]}});
 const previous='2026-12-31T19:56:28.056Z',priorIssue='2026-12-31T19:47:53.062Z';
 const prior={...official,issuedAt:priorIssue,observedAt:previous};
 const previousFeed={...feed,relay:{...feed.relay,observedAt:previous},posts:[]};
 await load(previous,prior,previousFeed);
 const h=await load(now,official,feed),row=h.lifts.find(r=>r.id==='kirkwood');
 assert.equal(row.relayCheck.state,'reported');
 assert.equal(row.inventory[0].status,'Hold');
 assert.equal(row.lifts.open,0,'raw source total retained');
 assert.equal(row.relayLiftConflicts[0].relayStatus,'Open');
 assert.equal(row.relayLiftConflicts[0].officialIssuedAt,issuedAt);
 assert.equal(h.state,'partial');
 assert.equal(h.comparison.rows.find(r=>r.id==='kirkwood').liftComplete,false);
 assert.equal((await load(now,official,feed)).state,'already-recorded');assert.equal(reads,2);
 const saved=await latestResortHour(db);
 assert.deepEqual(saved.lifts.find(r=>r.id==='kirkwood').relayLiftConflicts,row.relayLiftConflicts);
 const a=await fixture();a.run('state.latestHourly='+JSON.stringify(saved));
 const html=a.run('wxHourlyReceipt()');
 assert.match(html,/Lift updates differed · status unverified at this check/);
 assert.match(html,/#5 Solitude.*Official list Hold.*12:47 PM.*public conditions relay.*Open.*12:49 PM/);

 const later='2026-12-31T21:56:28.056Z',laterOfficial={...official,issuedAt:'2026-12-31T21:49:53.062Z',observedAt:later,lifts:official.lifts.map(l=>l.id==='3191'?{...l,status:'Open'}:l)};
 const laterFeed={...feed,relay:{...feed.relay,observedAt:later}};
 const next=await load(later,laterOfficial,laterFeed),updated=next.lifts.find(r=>r.id==='kirkwood'),comparison=next.comparison.rows.find(r=>r.id==='kirkwood');
 assert.equal(updated.inventory[0].status,'Open');assert.equal(updated.relayLiftConflicts,undefined);
 assert.equal(comparison.liftComplete,false,'prior conflict makes transition unconfirmed');
 assert.ok(!comparison.liftChanges.some(x=>x.name==='#5 Solitude'&&x.kind==='reported-change'));
});
