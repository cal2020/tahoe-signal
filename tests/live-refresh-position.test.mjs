import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
const now='2026-12-30T18:00:00Z';

test('live report updates keep semantic focus, both disclosure states and the visible report position',async()=>{
 const p=page({now});await p.settle();
 const out=plain(p.run(`(()=>{
  window.scrollY=500;window.scrollX=0;window.innerHeight=800;
  let offsets=[],focusCalls=[],writes=0;
  window.scrollTo=opts=>{offsets.push(opts);window.scrollY=opts.top};
  const root={getBoundingClientRect:()=>({top:-400,bottom:1200,width:500,height:1600}),contains:n=>oldNodes.includes(n),querySelectorAll(sel){return sel==='details'?this.details:sel.startsWith('button')?this.buttons:this.anchors}};
  const make=(tag,key,top,text,open)=>({tagName:tag,dataset:{refreshAnchor:key},parentElement:root,textContent:text,open,getBoundingClientRect:()=>({top:top-window.scrollY,bottom:top+40-window.scrollY,height:40}),focus:opts=>focusCalls.push([key,opts])});
  const d1=make('DETAILS','older',620,'0 older',true),d2=make('DETAILS','current',760,'1 current',false),b1=make('BUTTON','watch',635,'Watch 1'),b2=make('BUTTON','other',800,'Other');
  const oldNodes=[d1,d2,b1,b2];root.details=[d1,d2];root.buttons=[b1,b2];root.anchors=[d1,d2];document.activeElement=b1;
  const after1=make('DETAILS','older',820,'2 older',false),after2=make('DETAILS','current',960,'3 current',true),afterB1=make('BUTTON','watch',835,'Watch 2'),afterB2=make('BUTTON','other',1000,'Other');
  Object.defineProperty(root,'innerHTML',{set(){writes++;root.details=[after2,after1];root.buttons=[afterB2,afterB1];root.anchors=[after2,after1]}});
  replaceLiveMarkup(root,'changed');replaceLiveMarkup(root,'changed');
  return {offsets,focusCalls,writes,open:[after1.open,after2.open]}
 })()`));
 assert.equal(out.writes,1);assert.deepEqual(out.open,[true,false]);assert.deepEqual(out.focusCalls,[['watch',{preventScroll:true}]]);assert.equal(out.offsets[0].top,700);
});

test('passive refresh does not modify a focused date field and does not write unchanged values',async()=>{
 const p=page({now});await p.settle();
 const out=plain(p.run(`(()=>{
  const writes=[];const field={dataset:{tripInput:'date'},get min(){return '2026-12-29'},set min(v){writes.push(['min',v])},get value(){return '2026-12-31'},set value(v){writes.push(['value',v])}};
  document.activeElement=field;syncTripField(field,{date:'2026-12-30'},'heavenly','ca');const focused=writes.slice();
  document.activeElement=null;syncTripField(field,{date:'2026-12-31'},'heavenly','ca');return {focused,writes}
 })()`));
 assert.deepEqual(out.focused,[]);assert.deepEqual(out.writes,[['min','2026-12-30']]);
});

test('road summaries retain the exact code and count while spelling out qualifying chain requirements',async()=>{
 const p=page({now});await p.settle();
 assert.match(p.run("plainChainLabel('R-2 at 24 checkpoints · reports differ')"),/R-2 at 24 checkpoints · reports differ.*Chains except qualifying AWD\/4WD with four snow tires; carry chains/);
 assert.match(p.run("plainChainLabel('R-3 at 2 checkpoints')"),/Chains on all vehicles/);
 assert.equal(p.run("plainChainLabel('Unknown')"),'Unknown');
});

test('Northstar Castle Peak has explicit Saturday/Sunday and non-peak weekday hours, but no peak weekday promise',async()=>{
 const p=page({now});await p.settle();
 const view=(day,basis='live',blocked=false)=>p.run("northstarLotReturn('village','"+day+"',{mode:'"+basis+"'},"+blocked+")");
 assert.match(view('2026-12-31'),/cutoff is not confirmed.*peak weekdays/);
 assert.match(view('2027-01-04'),/6:00 PM PT.*non-peak weekday/);
 assert.match(view('2027-01-02'),/10:00 PM PT.*Saturday\/Sunday/);
 assert.match(view('2027-04-10'),/cutoff is not confirmed/);
 assert.match(view('2027-07-04'),/cutoff is not confirmed/);
 assert.match(view('2027-01-02'),/no rides within Northstar/i);
 p.run("tripChoices.area='northstar';tripChoices.base='village';tripWorkspaceChange('parkingTarget',castlePeakTarget)");
 assert.equal(p.run("tripParkingDestination('northstar','village').target"),'Castle Peak Lots, 200 Northstar Dr, Truckee, CA 96161');
 assert.match(p.run("tripSelectedParking('northstar','village','2027-01-04').text"),/free with no reservation.*availability is not confirmed/i);
 assert.match(view('2027-01-02','shut'),/Timing comparison withheld/);
 p.run("tripWorkspaceChange('parkingTarget','Other lot')");
 assert.doesNotMatch(p.run("tripSelectedParking('northstar','village','2027-01-04').text"),/Castle Peak lots are listed as free/);
});

test('Nevada segment reports are short by default and choosing a route explicitly opens its segment list',async()=>{
 const p=page({now});await p.settle();
 const markup=p.run(`(()=>{const root={};renderNevadaGroups({retrievedAt:'${now}',groups:[{route:'I-80',segments:[{segment:'State line to Reno',status:'No Report'}]}]},root);return root.innerHTML})()`);
 assert.match(markup,/Segment reports · 1 listed/);
 const visible=markup.split('<details id="nvSegments-I-80">')[0],expanded=markup.slice(visible.length);
 assert.match(visible,/<strong>0<\/strong><span>Recently updated/);
 assert.match(visible,/<strong>1<\/strong><span>Unverified in latest list/);
 assert.doesNotMatch(visible,/State line to Reno/);
 assert.match(expanded,/^<details id="nvSegments-I-80"><summary>Other segment reports · 1 unverified/);
 assert.match(expanded,/State line to Reno.*Not reported — current condition unknown/);
 assert.match(markup,/Back to road summaries/);
 const out=plain(p.run(`(()=>{
  let calls=[],segments={open:false}; const target={focus:o=>calls.push(['focus',o]),scrollIntoView:o=>calls.push(['scroll',o])};const query=document.querySelector;
  document.querySelector=s=>s==='#nvDetail-I-80'?target:s==='#nvSegments-I-80'?segments:query(s);
  state.view='roads';openNevadaRoad('I-80');document.querySelector=query;
  return {opened:segments.open,calls}
 })()`));
 assert.equal(out.opened,true);assert.deepEqual(out.calls,[['focus',{preventScroll:true}],['scroll',{block:'start'}]]);
});


test('refreshing hidden content in a collapsed disclosure never adjusts the visible viewport',async()=>{
 const p=page({now});await p.settle();
 const out=plain(p.run(`(()=>{
  window.scrollY=500;window.scrollX=0;window.innerHeight=800;
  let calls=0; window.scrollTo=()=>calls++;
  const parent={tagName:'DETAILS',open:false,querySelector:()=>({contains:()=>false})};
  const root={parentElement:parent,getBoundingClientRect:()=>({top:-400,bottom:-200,width:500,height:200}),querySelectorAll:()=>[]};
  let bounds=-200;root.getBoundingClientRect=()=>({top:-400,bottom:bounds,width:500,height:bounds+400});
  Object.defineProperty(root,'innerHTML',{set(){bounds=-300}});
  replaceLiveMarkup(root,'updated hidden forecast');
  return {calls,scrollY:window.scrollY,bounds};
 })()`));
 assert.deepEqual(out,{calls:0,scrollY:500,bounds:-300});
});

test('Nevada details count only latest listed segment identities and isolate retained risk',async()=>{
 const p=page({now});await p.settle();
 const groups=[{route:'SR-431',segments:[{id:'2',segment:'Current official segment',status:'Chains Required'},{id:'1',segment:'Retained closure',status:'Road Closed',missingFromLatest:true,stale:true}]}];
 const markup=p.run('(()=>{const root={};renderNevadaGroups('+JSON.stringify({retrievedAt:now,groups})+',root);return root.innerHTML})()');
 assert.match(markup,/Segment reports · 1 listed · 1 earlier, not listed/);
 assert.match(markup,/Current official segment[\s\S]*1 earlier report no longer listed · current effect unknown[\s\S]*Retained closure/);
 assert.doesNotMatch(markup,/Segment reports · 2 listed/);
});
