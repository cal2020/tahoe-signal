import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {page} from './page-harness.mjs';

const oldTime='2027-01-01T07:52:00Z',time='2027-01-01T13:53:00Z';
const truck='Is closed to all tractor-semitrailer combinations from Applegate (Placer Co) to the Nevada State Line - Due to traction concerns';
const reopening='Is reopened from Colfax (Placer Co) to the Nevada State line at 2113 hrs on 1/1/27';
const points=Array.from({length:24},(_,i)=>'R-2 · '+(i<12?'East':'West')+' · Checkpoint '+i);
const incident='CHP 270101TK0156 · Jan 1, 2027, 5:12 AM PT · WB · I80 W / Soda Springs Ofr · Trfc Hazard · https://m.chp.ca.gov/incident.aspx?id=270101TK0156';
const previous=['Caltrans QuickMap · Closure reported',truck,'Is closed from Colfax to Truckee',...points,'**For Westbound Traffic:',incident].join('\n');
const next=['Caltrans QuickMap · R-2 at 24 checkpoints',truck+' '+reopening,...points,'Caltrans downstream bulletin · **For Westbound Traffic: Chains are required near Davis',incident,...Array.from({length:8},(_,i)=>'New notice '+i)].join('\n');
const base={id:'e',kind:'change',road:'80',old_status:'closure',new_status:'chains',old_report:previous,report:next,time,previous_time:oldTime,source:'https://quickmap.dot.ca.gov/'};
async function markup(event){
 const app=page({now:'2027-01-02T20:00:00Z'});await app.settle();
 app.run('state.archive={events:['+JSON.stringify(event)+']};compareEvent('+JSON.stringify(event.id)+')');
 return app.elements.get('modalBody').innerHTML;
}
test('archived road comparison leads with every changed notice, dates, uncertainty and source link; full reports remain grouped',async()=>{
 const html=await markup(base);
 assert.match(html,/Observed Jan 1, 2027, 5:53 AM PT/);
 assert.match(html,/Compared with Dec 31, 2026, 11:52 PM PT/);
 assert.match(html,/not confirmed transition times or current passage/);
 const [summary,full]=html.split('<h3>Full reports</h3>');
 assert.match(summary,/Changes in this observation/);
 assert.match(summary,/Source time conflict/);
 assert.match(summary,/Bulletin time conflict · transition unverified · Is reopened/);
 assert.doesNotMatch(summary,/No longer listed[^<]*tractor-semitrailer/);
 for(let i=0;i<8;i++)assert.match(summary,new RegExp('New notice '+i));
 assert.equal((full.match(/<details class="archive-report-panel">/g)||[]).length,2);
 assert.match(full,/Previous report/);assert.match(full,/New report/);
 for(const p of points)assert.equal(full.split(p+'</li>').length-1,2,p);
 assert.equal(full.split(truck+'</li>').length-1,2);
 assert.match(full,/Caltrans downstream bulletin · For Westbound Traffic:<\/strong><div>Chains are required near Davis/);
 assert.match(full,/https:\/\/m\.chp\.ca\.gov\/incident\.aspx\?id=270101TK0156/);
 assert.match(full,/https:\/\/quickmap\.dot\.ca\.gov\//);
});
test('unknown or empty reports are not treated as baseline clearance or a made-up observation date',async()=>{
 const html=await markup({...base,old_report:null,report:null,previous_time:null,old_status:'unavailable',new_status:'unavailable'});
 assert.match(html,/Earlier observation time unavailable/);
 assert.match(html,/No earlier report recorded/);
 assert.match(html,/No report details supplied/);
 assert.doesNotMatch(html,/Initial archived report|Dec 31, 1969|confirmed open/);
});
test('Nevada report preserves original scope and safely escapes report body',async()=>{
 const html=await markup({...base,road:'nv:431',old_report:'Northbound · restriction unverified',report:'Southbound · <script>alert(1)</script> · chain restriction',source:'https://www.nvroads.com/roadconditions'});
 assert.match(html,/Northbound · restriction unverified/);
 assert.match(html,/Southbound · &lt;script&gt;alert\(1\)&lt;\/script&gt; · chain restriction/);
 assert.doesNotMatch(html,/<script>/);
 assert.match(html,/https:\/\/www\.nvroads\.com\/roadconditions/);
});
test('separate resort lift comparison surfaces changed named lift first with full previous and new inventories',async()=>{
 const old={lifts:[{id:'1',name:'Gunbarrel',status:'On-Hold'},{id:'2',name:'Sky',status:'Open'}]},next={lifts:[{id:'1',name:'Gunbarrel',status:'Open'},{id:'2',name:'Sky',status:'Open'}]};
 const html=await markup({...base,road:'resort:heavenly',kind:'lift-change',old_report:JSON.stringify(old),report:JSON.stringify(next),published:time,source:'https://www.skiheavenly.com/'});
 const [summary,full]=html.split('<h3>Full lift inventories</h3>');
 assert.match(summary,/Gunbarrel: On-Hold → Open/);assert.doesNotMatch(summary,/Sky/);
 assert.match(full,/Previous report/);assert.match(full,/New report/);assert.equal((full.match(/2 listed lifts/g)||[]).length,2);
 assert.match(full,/On-Hold/);assert.match(full,/Sky/);
 assert.match(summary,/Missing lifts are not confirmed closed/);
});
test('missing or malformed archived lift inventory does not crash dialog or turn missing entries into zero open',async()=>{
 const html=await markup({...base,road:'resort:heavenly',kind:'lift-change',old_report:'not json',report:'null'});
 assert.match(html,/Comparable named lift listings are unavailable/);
 assert.equal((html.match(/Inventory unavailable/g)||[]).length,2);
 assert.doesNotMatch(html,/0 listed lifts/);
});
test('narrow comparison uses a single flexible column and large native detail controls',()=>{
 const html=readFileSync('app.html','utf8');
 assert.match(html,/\.archive-compare-panels\{grid-template-columns:minmax\(0,1fr\)/);
 assert.match(html,/\.archive-report-panel summary\{cursor:pointer;min-height:44px/);
 assert.match(html,/\.archive-report-list\{[^}]*overflow-wrap:anywhere/);
});
