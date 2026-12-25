import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {page,heavenly} from './page-harness.mjs';
const morning='2026-12-24T19:48:00Z',evening='2026-12-25T05:31:00Z'; // 11:48 AM and 9:31 PM Pacific on December 24, 2026
// Lift states from Heavenly's own feed on December 24, 2026, one minute after Sky Express closed.
const skyShut={2782:'Closed',2783:'Closed',2784:'Closed',2775:'Closed'};
const rows=app=>app.plan().split('<h4>Plan B')[0].split('op-row').slice(1).map(r=>r.replace(/<[^>]+>/g,' ').replace(/\s+/g,' '));
async function at(now,lifts,stored={'ts-liftBase':'{"heavenly":"ca"}'},options={}){const app=page({now,stored,...options}),t=Date.parse(now);app.feeds.lifts=[heavenly(app.run,lifts,{now:t,...options})];await app.open('heavenly');return app}

test('with Sky closed right now, the plan says what is cut off and which lodge to switch to',async()=>{
 const app=await at(morning,skyShut);assert.match(app.words(),/^Thu, Dec 24 /);assert.match(app.words(),/Lift status now, updated Dec 24, 11:47 AM PT/);
 assert.match(rows(app)[0],/California Lodge Your lodge/);assert.match(rows(app)[0],/Reaches Upper California\. Cut off: Nevada side, Tamarack and Lower Nevada \(Sky Express is closed\)\./);
 assert.match(app.words(),/Plan B from California Lodge Sky Express is closed, so you lose Nevada side, Tamarack and Lower Nevada\. Switch to Stagecoach Lodge \(no reservation\) or Boulder Lodge \(no reservation\)\./,'The Village is not offered: its gondola is closed too');
 assert.match(rows(app).at(-1),/Heavenly Village Paid Cut off: /,'A lodge that reaches nothing comes last');
});
test('tomorrow never borrows today’s closures: it shows what the lodge depends on',async()=>{
 const app=await at(morning,skyShut);app.press({planDay:'1'});
 assert.match(app.words(),/^Fri, Dec 25 /);assert.match(app.words(),/The lift plan for this day is not out yet/);assert.doesNotMatch(app.words(),/is closed|Cut off|Switch to/);
 assert.match(rows(app)[0],/Depends on Powderbowl Express for every other area, and Sky Express for Nevada side, Tamarack and Lower Nevada\./);assert.match(app.words(),/If Powderbowl Express closes, you lose every other area\. If Sky Express closes, you lose Nevada side, Tamarack and Lower Nevada\. Either way, start from Stagecoach Lodge \(no reservation\), Boulder Lodge \(no reservation\) or Heavenly Village \(paid parking\) instead\./);
});
test('at night, when Heavenly lists every lift as closed, tomorrow is still planned from geography',async()=>{
 const live=JSON.parse(readFileSync('tests/fixtures/heavenly-evening.json','utf8')),app=page({now:evening,stored:{'ts-liftBase':'{"heavenly":"ca"}'}});
 app.feeds.lifts=[{id:'heavenly',source:'https://x.test',issuedAt:live.issuedAt,observedAt:live.observedAt,lifts:live.lifts,terrain:{open:0,closed:0,unknown:0,total:live.trails.length,trails:live.trails}}];await app.open('heavenly');
 assert.match(app.words(),/^Fri, Dec 25 /);assert.match(rows(app)[0],/No reservation/);assert.doesNotMatch(app.words(),/is closed|Cut off/);assert.match(app.words(),/If Sky Express closes/);
 app.press({planLevel:'easy'});assert.match(app.words(),/Green or groomed blue runs on the latest trail list: California 15, Nevada 11, Top of Gondola 6\./);app.run("dayPlan.pick='2026-12-28';renderDayPlan()");assert.doesNotMatch(app.words(),/latest trail list/);
});
test('an evening plan posted by the resort counts for tomorrow, not for today or later',async()=>{
 const app=await at(evening,{'*':'Scheduled',2775:'Closed'});assert.match(app.words(),/The resort’s plan as of/);assert.match(rows(app)[0],/Planned: Upper California\. Not planned: Nevada side, Tamarack and Lower Nevada/);assert.match(app.words(),/Sky Express is not planned, so you lose/);
 app.press({planDay:'0'});assert.match(app.words(),/No lift is open right now, so this shows/);app.run("dayPlan.pick='2026-12-26';renderDayPlan()");assert.match(app.words(),/The lift plan for this day is not out yet/);
});
test('a stale or missing lift report never fills in the plan',async()=>{
 const old=await at(morning,skyShut,undefined,{minutesAgo:180});assert.match(old.words(),/There is no current lift report/);assert.doesNotMatch(old.words(),/Cut off|is closed/);
 const none=page({now:morning,stored:{'ts-liftBase':'{"heavenly":"ca"}'}});await none.open('heavenly');assert.match(none.words(),/Depends on .*Sky Express/);
});
test('runs that suit the group count only where you can ski and get back',async()=>{
 const trail=(id,name,area,difficulty,groomed,status='Open')=>({id,name,area,difficulty,groomed,status}),trails=[trail('a','A','California','Green',true),trail('b','B','California','Blue',true),trail('c','C','California','Blue',false),trail('d','D','California','Black',true),trail('e','E','Nevada','Blue',true),trail('f','F','Nevada','Green',false),trail('g','G','California','Green',true,'Closed')];
 const app=await at(morning,skyShut,undefined,{trails});app.press({planLevel:'easy'});assert.equal(app.storage.get('ts-planLevel'),'"easy"');assert.match(rows(app)[0],/2 green or groomed blue runs open where you can ski and get back\. 2 more out of reach\./);
 app.press({planLevel:'green'});assert.match(rows(app)[0],/1 green run open/);app.press({planLevel:'nonsense'});assert.equal(app.run('dayPlan.level'),'green');
});
test('the forecast for the chosen day is on the card, with alerts for that day only',async()=>{
 const forecast=JSON.parse(readFileSync('tests/fixtures/forecast-evening.json','utf8')),app=page({now:evening,forecast,stored:{'ts-liftBase':'{"heavenly":"ca"}'}});await app.open('heavenly');
 assert.match(app.words(),/^Fri, Dec 25 .*High near \d+°F\. Wind /);assert.match(app.plan(),/NWS forecast<\/a>/);app.run("dayPlan.pick='2027-01-20';renderDayPlan()");assert.doesNotMatch(app.words(),/High near/);
});
test('sharing sends the plan as plain text with the source',async()=>{
 const app=await at(morning,skyShut);app.press({planShare:''});await app.settle();const text=app.shared[0];assert.ok(text);assert.doesNotMatch(text,/<|undefined|null|&#39;|&amp;/);
 assert.doesNotMatch(text,/  /);for(const part of [/^Heavenly, Thu, Dec 24 \(1 to 3 in the car\)/,/California Lodge: /,/Plan B: Sky Express is closed/,/skiheavenly\.com/,/tahoe-signal/])assert.match(text,part);
});
test('without a lodge picked, every lodge is compared and a plan B is offered once you pick',async()=>{const app=await at(morning,skyShut,{});assert.equal(rows(app).length,4);assert.match(app.words(),/Pick your lodge above to see a plan B/);app.run("chooseAccessBase('ca')");assert.match(app.words(),/Plan B from California Lodge/)});
test('the roads in are shown as they are now, for today and tomorrow only',async()=>{
 const road=(id,status,report,at=evening)=>({id,status,report,source:'https://roads.dot.ca.gov/',fetchedAt:at}),segment=(status,secondary=[])=>({id:'1',segment:'x',status,secondary});
 const app=page({now:evening,roads:[road('50','chains','Chains are required'),road('80','clear','No traffic restrictions are reported for this area.'),road('89','report','Something else'),road('88','clear','No traffic restrictions',new Date(Date.parse(evening)-3600000).toISOString()),road('267','closure','Is closed at Brockway Summit')],nevada:{groups:[{route:'SR-207',segments:[segment('Snow',['Chains required']),segment('No Report')]},{route:'SR-431',segments:[segment('No Report')]}]}});await app.open('heavenly');
 assert.match(app.words(),/Roads right now: US-50, chain controls\. Kingsbury Grade \(NV-207\), the way up to Stagecoach and Boulder, snow, chains required\. Road reports/);
 await app.open('palisades');assert.match(app.words(),/Roads right now: I-80, no restrictions\. SR-89, a report to read\./);await app.open('northstar');assert.match(app.words(),/SR-267, closure reported\./);await app.open('kirkwood');assert.match(app.words(),/SR-88, not confirmed\./,'An hour old is not now');await app.open('rose');assert.match(app.words(),/Mt\. Rose Highway \(NV-431\), no current report\./);
 app.run("dayPlan.pick='2026-12-27';renderDayPlan()");assert.doesNotMatch(app.words(),/Roads right now/);
});
