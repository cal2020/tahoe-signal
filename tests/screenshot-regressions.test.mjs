import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
const prior='2026-12-29T19:10:00Z',now='2026-12-30T15:55:00Z';
const sample={issuedAt:prior,observedAt:prior,lifts:{open:7,total:13,percent:54},trails:{open:13,total:109,percent:12},held:0};
const report=id=>({id,issuedAt:prior,observedAt:prior,lifts:[{id:'1',name:'Chair',status:'Open'}],terrain:{open:13,total:109,unknown:0,trails:[]},skiDay:{date:'2026-12-29',inDay:false,shown:sample,high:sample}});
const row=(html,id)=>html.match(new RegExp('<tr><th scope="row"><button data-go="resort/'+id+'">[\\s\\S]*?</tr>'))?.[0];
const words=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
test('Today and comparison show dated official closure first, even with prior open feeds; nonclosed resorts retain dated percentages',async()=>{
 const a=page({now});await a.settle();
 a.run('Object.assign(liftView,{attempted:true,selected:"alpine",reports:'+JSON.stringify(Object.fromEntries(['alpine','palisades','rose','northstar'].map(id=>[id,report(id)])))+'});renderLiftTerrain();drawDecisionViews()');
 for(const mode of ['today','compare','measured']){
  const html=a.run('sixAreaTable('+JSON.stringify(mode)+')');
  for(const id of ['alpine','palisades','rose']){
   const t=words(row(html,id));
   assert.match(t,/Closed today.*Previous operating-day observation.*7\/13 lifts · 54%.*Dec 29.*Closed to skiing.*13\/109 trails · 12%.*Dec 29/);
   assert.doesNotMatch(t,/Latest · 1 running/);
  }
  const other=words(row(html,'northstar'));assert.match(other,/7\/13 lifts · 54% Daytime high · Dec 29.*13\/109 trails · 12% At daytime lift high · Dec 29/);
 }
 const selected=a.elements.get('liftSummary').innerHTML;
 assert.match(words(selected),/^Closed today.*Historical feed observation.*54%.*12%/);
 assert.doesNotMatch(selected,/Listed lifts open/);
 assert.equal(a.elements.get('liftList').innerHTML,'');
 assert.match(a.elements.get('todaySkiDay').innerHTML,/Closed today/);
 assert.equal(a.run("todaySkiClosure('northstar')"),null);
 a.clock.now=Date.parse('2026-12-31T15:55:00Z');
 assert.equal(a.run("todaySkiClosure('alpine')"),null);
});
test('a newly downloaded closure redraws the primary table even when lift data arrived first',async()=>{
 const a=page({now:'2026-12-31T15:55:00Z'});await a.settle();
 a.run('liftView.reports.alpine='+JSON.stringify(report('alpine'))+';drawDecisionViews()');
 assert.doesNotMatch(words(row(a.elements.get('resortCards').innerHTML,'alpine')),/Closed today/);
 await a.run("fetch=async()=>Response.json({closures:[{date:'2026-12-31',areas:['alpine'],source:'https://blog.palisadestahoe.com/operations/december-31-operations-update/',text:'Closed for skiing today'}]});loadOperationsNews(true)");
 assert.match(words(row(a.elements.get('resortCards').innerHTML,'alpine')),/Closed today/);
});
test('CHP incident evidence is readable, linked, and never nests a link in a route button',async()=>{
 const a=page({now});await a.settle();
 const url='https://m.chp.ca.gov/incident.aspx?id=261228GG0746';
 const line='CHP 261228GG0746 · Dec 28, 10:27 AM PT · WB · I80 W / Cordelia Cvef Ofr · 1183-Trfc Collision-Unkn Inj · '+url;
 const r={id:'80',status:'advisory',report:line,fetchedAt:now};
 for(const fn of ['formatRoadReport','roadCardReport','routeTile']){
  const html=a.run(fn+'('+JSON.stringify(fn==='formatRoadReport'?line:r)+')');
  assert.match(words(html),/Traffic Collision-Injury status unknown · Westbound · I80 W \/ Cordelia Cvef off-ramp · Dec 28/);
  assert.match(html,/href="https:\/\/m\.chp\.ca\.gov\/incident\.aspx\?id=261228GG0746"/);
  assert.doesNotMatch(words(html),/https:\/\/|261228GG0746/);
  if(fn==='routeTile')assert.ok(html.indexOf('</button>')<html.indexOf('<a '));
 }
 const malicious=a.run('chpIncidentView('+JSON.stringify(line.replace(url,'https://evil.test/?x=<script>'))+')');
 assert.doesNotMatch(malicious,/<a |<script>/);
});
test('Northstar conflicting 24h numbers are visibly flagged in the affected table cell, with dated evidence and no guessed winner',async()=>{
 const a=page({now});await a.settle();
 const snow={id:'northstar',issuedAt:prior,stations:[{name:'Summit',last24:'20'}],writtenSnow:{reportDate:'2026-12-30',issuedAt:null,last24:'0',differences:[{field:'last24',written:'0',widget:'20',widgetStation:'Summit',widgetIssuedAt:prior,reason:'different-date'}]}};
 a.run('snowSnapshot={reports:['+JSON.stringify(snow)+']};snowFocusFailed=false');
 for(const mode of ['today','compare','measured']){
  const html=row(a.run('sixAreaTable('+JSON.stringify(mode)+')'),'northstar');
  assert.match(html,/<td data-label="24h(?: snow)?">[\s\S]*?⚠ Snow reports differ[\s\S]*?written 0″ vs widget 20″/);
  assert.match(words(html),/Different report dates.*Widget issued Dec 29/);
  assert.doesNotMatch(words(html),/Reports conflict/);
 }
});

test('daytime zero running lifts and contradictory terrain inventory are not displayed as verified skiable terrain',async()=>{
 const noon='2026-12-30T20:54:00Z',a=page({now:noon});await a.settle();
 const h={id:'heavenly',issuedAt:noon,observedAt:noon,lifts:Array.from({length:27},(_,i)=>({id:String(i),status:'Closed',name:'Lift '+i})),terrain:{open:97,total:113,unknown:0,trails:[]},skiDay:{date:'2026-12-30',inDay:true,shown:{issuedAt:noon,lifts:{open:0,total:27,percent:0},trails:{open:97,total:113,percent:86}}}};
 a.run('Object.assign(liftView,{selected:"heavenly",reports:{heavenly:'+JSON.stringify(h)+'},overall:{date:"2026-12-30",inDay:true,lifts:{open:0,total:97,percent:0,resorts:5},trails:{open:97,total:624,percent:16,resorts:5}}});renderLiftTerrain();drawDecisionViews()');
 const text=words(a.elements.get('todaySkiDay').innerHTML);
 assert.match(text,/0% lifts recorded open.*Not verified lift-served terrain.*97\/624 trails listed open \(16%\).*Heavenly still lists trails open/);
 assert.match(words(row(a.run('sixAreaTable()'),'heavenly')),/0\/27 No lifts running.*Full-day closure not confirmed.*Access unverified.*97\/113 trails listed open.*No running lifts reported/);
 assert.match(words(a.elements.get('liftSummary').innerHTML),/No lifts running.*Full-day resort closure is not confirmed/);
 a.run('liftView.overall.lifts.open=3;liftView.overall.lifts.percent=3;renderSkiSummary()');
 assert.match(words(a.elements.get('todaySkiDay').innerHTML),/Some resorts report no running lifts/);
});
test('Northstar shows separate source publication and retrieval timestamps plus deduplicated revision in affected cell',async()=>{
 const noon='2026-12-30T20:58:09Z',issued='2026-12-30T14:12:00Z',a=page({now:noon});await a.settle();
 const old={issuedAt:issued,stations:[{name:'Summit',last24:'26'}]},r={id:'northstar',issuedAt:issued,observedAt:noon,stations:[{name:'Summit',last24:'23'}],sameStampRevisions:[old,old]};
 a.run('snowSnapshot={reports:['+JSON.stringify(r)+']};snowFocusFailed=false');
 const html=row(a.run('sixAreaTable()'),'northstar'),t=words(html);
 assert.match(t,/Snow report · Dec 30(?: at|,) 6:12 AM.*Source report over 4h old.*Source checked Dec 30(?: at|,) 12:58 PM/);
 assert.match(html,/<td data-label="24h snow">[\s\S]*?Snow reports differ[\s\S]*?earlier 26″ vs latest 23″/);
 assert.equal((t.match(/Same report timestamp discrepancy/g)||[]).length,1);
 assert.match(a.run('sixAreaTable()'),/Refresh mountain reports/);
});
test('a successful GPS update has persistent visible feedback even when coordinates do not change',async()=>{
 const calls=[],a=page({now:'2026-12-30T20:54:00Z',device:{geolocation:{getCurrentPosition(yes,no,options){calls.push({yes,no,options})}}}});await a.settle();
 const position=()=>({coords:{latitude:38.9416,longitude:-119.9772,accuracy:22},timestamp:a.clock.now});
 const button=a.elements.get('localUsePosition'),hint=a.elements.get('globalFocusHint');
 button.onclick();assert.match(hint.textContent,/Locating/);assert.equal(calls[0].options.maximumAge,0);calls[0].yes(position());
 assert.match(a.elements.get('globalFocusLabel').textContent,/Near South Lake Tahoe/);assert.match(hint.textContent,/Updated 12:54:00 PM PT/);
 assert.match(a.elements.get('toast').textContent,/Location updated/);
 a.clock.now+=2000;button.onclick();calls[1].yes(position());assert.match(hint.textContent,/Updated 12:54:02 PM PT/);
 button.onclick();calls[2].yes({coords:{latitude:40,longitude:-100,accuracy:20},timestamp:a.clock.now});
 assert.equal(a.elements.get('globalFocusLabel').textContent,'Outside Tahoe');assert.match(a.elements.get('toast').textContent,/outside Tahoe coverage/i);
});
