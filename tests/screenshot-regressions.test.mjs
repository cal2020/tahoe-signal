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
