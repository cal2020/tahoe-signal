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
 assert.match(rows(app)[0],/California Lodge Your lodge/);assert.match(rows(app)[0],/Reaches Upper California\. Cut off: the Nevada side, Tamarack and Lower Nevada \(Sky Express is closed\)\./);
 assert.match(app.words(),/Plan B from California Lodge Sky Express is closed, so you cannot reach the Nevada side, Tamarack and Lower Nevada from here\. Switch to Stagecoach Lodge \(no reservation\) or Boulder Lodge \(no reservation\) for the Nevada side and Lower Nevada\./,'The Village is not offered: its gondola is closed too');
 assert.match(rows(app).at(-1),/Heavenly Village Paid Cut off: /,'A lodge that reaches nothing comes last');
});
test('tomorrow never borrows today’s closures: it shows what the lodge depends on',async()=>{
 const app=await at(morning,skyShut);app.press({planDay:'1'});
 assert.match(app.words(),/^Fri, Dec 25 /);assert.match(app.words(),/The lift plan for this day is not out yet/);assert.doesNotMatch(app.words(),/is closed|Cut off|Switch to/);
 assert.match(rows(app)[0],/Depends on Powderbowl Express for every other area, and Sky Express for the Nevada side, Tamarack and Lower Nevada\./);assert.match(app.words(),/If Powderbowl Express closes, you lose every other area\. If Sky Express closes, you lose the Nevada side, Tamarack and Lower Nevada\. Either way, start from Stagecoach Lodge \(no reservation\), Boulder Lodge \(no reservation\) or Heavenly Village \(paid parking\) instead\./);
});
test('at night, when Heavenly lists every lift as closed, tomorrow is still planned from geography',async()=>{
 const live=JSON.parse(readFileSync('tests/fixtures/heavenly-evening.json','utf8')),app=page({now:evening,stored:{'ts-liftBase':'{"heavenly":"ca"}'}});
 app.feeds.lifts=[{id:'heavenly',source:'https://x.test',issuedAt:live.issuedAt,observedAt:live.observedAt,lifts:live.lifts,terrain:{open:0,closed:0,unknown:0,total:live.trails.length,trails:live.trails}}];await app.open('heavenly');
 assert.match(app.words(),/^Fri, Dec 25 /);assert.match(rows(app)[0],/No reservation/);assert.doesNotMatch(app.words(),/is closed|Cut off/);assert.match(app.words(),/If Sky Express closes/);
 app.press({planLevel:'easy'});assert.match(app.words(),/Green or groomed blue runs on the latest trail list: California 15, Nevada 11, Top of Gondola 6\./);app.run("dayPlan.pick='2026-12-28';renderDayPlan()");assert.doesNotMatch(app.words(),/latest trail list/);
});
test('an evening plan posted by the resort counts for tomorrow, not for today or later',async()=>{
 const app=await at(evening,{'*':'Scheduled',2775:'Closed'});assert.match(app.words(),/The resort’s plan as of/);assert.match(rows(app)[0],/Planned: Upper California\. Not planned: the Nevada side, Tamarack and Lower Nevada/);assert.match(app.words(),/From here the resort does not plan to open the Nevada side, Tamarack and Lower Nevada \(Sky Express is closed\)\. Switch to Stagecoach Lodge/);
 app.press({planDay:'0'});assert.match(app.words(),/No ski lift is open right now, as of /);app.run("dayPlan.pick='2026-12-26';renderDayPlan()");assert.match(app.words(),/The lift plan for this day is not out yet/);
});
test('a stale or missing lift report never fills in the plan',async()=>{
 const old=await at(morning,skyShut,undefined,{minutesAgo:180});assert.match(old.words(),/There is no current lift report/);assert.doesNotMatch(old.words(),/Cut off|is closed/);
 const none=page({now:morning,stored:{'ts-liftBase':'{"heavenly":"ca"}'}});await none.open('heavenly');assert.match(none.words(),/Depends on .*Sky Express/);
});
test('runs that suit the group count only where you can ski and get back',async()=>{
 const trail=(id,name,area,difficulty,groomed,status='Open')=>({id,name,area,difficulty,groomed,status}),trails=[trail('a','A','California','Green',true),trail('b','B','California','Blue',true),trail('c','C','California','Blue',false),trail('d','D','California','Black',true),trail('e','E','Nevada','Blue',true),trail('f','F','Nevada','Green',false),trail('g','G','California','Green',true,'Closed')];
 const app=await at(morning,skyShut,undefined,{trails});app.press({planLevel:'easy'});assert.equal(app.storage.get('ts-planLevel'),'"easy"');assert.match(rows(app)[0],/2 green or groomed blue runs open where you can ski and get back\. Some may need a lift there that is not running\. 2 more are out of reach\./,'Sky Express serves some of the California runs');const all=await at(morning,{},undefined,{trails});all.press({planLevel:'easy'});assert.match(rows(all)[0],/4 green or groomed blue runs open where you can ski and get back\./);assert.doesNotMatch(rows(all)[0],/Some may need/);
 app.press({planLevel:'green'});assert.match(rows(app)[0],/1 green run open/);app.press({planLevel:'nonsense'});assert.equal(app.run('dayPlan.level'),'green');
});
test('the forecast for the chosen day is on the card, with alerts for that day only',async()=>{
 const forecast=JSON.parse(readFileSync('tests/fixtures/forecast-evening.json','utf8')),app=page({now:evening,forecast,stored:{'ts-liftBase':'{"heavenly":"ca"}'}});await app.open('heavenly');
 assert.match(app.words(),/^Fri, Dec 25 .*High near \d+°F\. Wind .*mph\. New snow: 1 to 3 inches\. NWS forecast/);assert.match(app.plan(),/NWS forecast<\/a>/);app.run("dayPlan.pick='2027-01-20';renderDayPlan()");assert.doesNotMatch(app.words(),/High near/);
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
test('a lift on hold is called on hold, and a lodge that reaches more is named with what it gets you to',async()=>{
 const app=await at(morning,{2775:'Hold'});assert.match(app.words(),/Plan B from California Lodge Sky Express is on hold, so you cannot reach the Nevada side, Tamarack and Lower Nevada from here\. Switch to Stagecoach Lodge \(no reservation\), Boulder Lodge \(no reservation\) or Heavenly Village \(paid parking\)\./);assert.doesNotMatch(app.words(),/Sky Express is closed/);
 const both=await at(morning,{2774:'Closed',2775:'Closed'});assert.match(both.words(),/Switch to Stagecoach Lodge \(no reservation\), Boulder Lodge \(no reservation\) or Heavenly Village \(paid parking\) for the Nevada side, Tamarack and Lower Nevada\./,'Two closed lifts: the lodge that still works is offered');
 const village=await at(morning,skyShut,{'ts-liftBase':'{"heavenly":"village"}'});assert.match(village.words(),/Gondola is closed, so you cannot get onto the mountain from here\. Switch to Stagecoach Lodge \(no reservation\) or Boulder Lodge \(no reservation\) for the Nevada side and Lower Nevada/);assert.match(rows(village)[1],/Stagecoach Lodge/);
});
test('when every lift is shut or on hold, the card says so and drops the run list and the what-ifs',async()=>{
 const trails=[{id:'a',name:'A',area:'California',difficulty:'Green',groomed:true,status:'Open'}],ten='2026-12-24T18:00:00Z',stored={'ts-liftBase':'{"heavenly":"ca"}'};
 for(const state of ['Hold','Closed','Closed for day']){const app=await at(ten,{'*':state},stored,{trails});assert.match(app.words(),/No ski lift is open right now, as of Dec 24, 9:59 AM PT\. Check with the resort before you drive\./,state);assert.doesNotMatch(app.words(),/latest trail list|Plan B|If .* closes/,state)}
 const early=await at('2026-12-24T14:30:00Z',{'*':'Closed'},stored,{trails});assert.match(early.words(),/Today’s lift plan is not out yet, so this shows what each lodge depends on\./);assert.match(early.words(),/Open runs on the latest trail list: California 1\./);
});
test('a delay today is never read as the plan for tomorrow',async()=>{
 const some={'*':'Hold',2771:'Scheduled',2773:'Scheduled',2774:'Scheduled'},noon=await at('2026-12-24T20:05:00Z',some);noon.press({planDay:'1'});assert.match(noon.words(),/The lift plan for this day is not out yet/);assert.doesNotMatch(noon.words(),/Not planned|on hold/);
 const late=await at('2026-12-25T00:30:00Z',{'*':'Closed for day',2774:'Scheduled'});assert.match(late.words(),/^Fri, Dec 25 .*The lift plan for this day is not out yet/);
});
test('one failed check keeps the last known status for half an hour, and says so',async()=>{
 const app=await at(morning,skyShut);app.run("liftView.reports.heavenly.failedRefresh=true;renderDayPlan()");assert.match(app.words(),/Last known lift status, from Dec 24, 11:47 AM PT\. The latest check failed\./);assert.match(app.words(),/Sky Express is closed/);
 app.clock.now+=31*60000;app.run('renderDayPlan()');assert.match(app.words(),/There is no current lift report/);assert.doesNotMatch(app.words(),/Sky Express is closed/);
});
test('a plan with no way back says so',async()=>{
 const app=await at(evening,{'*':'Scheduled',2775:'Closed'},{'ts-liftBase':'{"heavenly":"village"}'});assert.match(rows(app)[0],/Heavenly Village .*Planned, but with no way back: Upper California\./);
 const live=await at(morning,{2775:'Closed'},{'ts-liftBase':'{"heavenly":"stage"}'});assert.match(rows(live)[0],/One way only: Upper California\./);assert.doesNotMatch(live.words(),/Switch to/);
});
test('a missing forecast or alert feed is said out loud, and an old forecast is dated on the page',async()=>{
 const forecast=()=>JSON.parse(readFileSync('tests/fixtures/forecast-evening.json','utf8')),open=async(data,now=evening)=>{const app=page({now,forecast:data,stored:{'ts-liftBase':'{"heavenly":"ca"}'}});await app.open('heavenly');return app.words()};
 assert.match(await open(null),/The forecast did not load, so check the weather and any storm warnings yourself\./);
 const none=forecast();none.reports.find(r=>r.id==='heavenly').unavailable=true;assert.match(await open(none),/No current forecast for this mountain/);
 const blind=forecast();blind.warnings.groups.find(g=>g.office==='REV').unavailable=true;assert.match(await open(blind),/Storm warnings could not be checked/);const gone=forecast();delete gone.warnings;assert.match(await open(gone),/Storm warnings could not be checked/);
 const fine=await open(forecast());assert.match(fine,/Winter Weather Advisory until Fri 10 AM\./);assert.doesNotMatch(fine,/could not be checked|12 hours old/);assert.match(await open(forecast(),'2026-12-25T14:00:00Z'),/This forecast is more than 12 hours old\./);
 const app=page({now:evening,forecast:forecast()});await app.open('heavenly');app.run("dayPlan.pick='2026-12-26';renderDayPlan()");assert.match(app.words(),/Winter Storm Warning from Sat 4 AM until Sat 10 PM\./);app.run("dayPlan.pick='2027-01-20';renderDayPlan()");assert.match(app.words(),/The forecast does not reach this day yet\./);
});
test('without a lift report the lodge can still be picked on the card',async()=>{
 const app=page({now:evening});await app.open('heavenly');assert.match(app.words(),/Pick your lodge to see a plan B\./);assert.match(app.plan(),/data-access-base="stage"/);app.press({accessBase:'stage'});assert.match(app.words(),/Plan B from Stagecoach Lodge/);assert.doesNotMatch(app.plan(),/data-access-base/);
});
test('Palisades and Alpine name the side they mean',async()=>{
 const app=page({now:evening,stored:{'ts-liftBase':'{"palisades":"alpine"}'}});await app.open('palisades');assert.match(app.words(),/you lose everything on the Palisades side/);assert.doesNotMatch(app.words(),/every other area/);
 await app.open('alpine');assert.match(rows(app)[0],/Alpine Lodge Your lodge/);assert.doesNotMatch(rows(app)[0],/everything/);assert.match(rows(app)[1],/Olympic Valley .*for everything on the Alpine side/);
});
test('the shared plan carries the parking details for your lodge',async()=>{
 const app=page({now:evening,stored:{'ts-liftBase':'{"palisades":"valley"}'}});await app.open('palisades');app.press({planShare:''});await app.settle();for(const part of [/Book at parkpalisadestahoe\.com\./,/Cancel by 9 AM/,/\$100 or more/,/only at Olympic Valley/])assert.match(app.shared[0],part);
});
test('the suitable runs are named, only the ones in reach, and never for "any run"',async()=>{
 const live=JSON.parse(readFileSync('tests/fixtures/heavenly-evening.json','utf8')),app=page({now:evening,stored:{'ts-liftBase':'{"heavenly":"ca"}'}});
 app.feeds.lifts=[{id:'heavenly',source:'https://x.test',issuedAt:live.issuedAt,observedAt:live.observedAt,lifts:live.lifts,terrain:{open:0,closed:0,unknown:0,total:live.trails.length,trails:live.trails}}];await app.open('heavenly');assert.doesNotMatch(app.words(),/Show these runs/);
 app.press({planLevel:'easy'});const shown=app.plan().match(/data-plan-more="runs heavenly">.*?<\/details>/)[0],fits=t=>t.status==='Open'&&(/^green/i.test(t.difficulty)||/^blue$/i.test(t.difficulty)&&t.groomed===true);
 const count=name=>shown.match(new RegExp('<strong>'+name+':</strong> ([^<]*)'))[1].split(', ').length;assert.deepEqual(['California','Nevada','Top of Gondola'].map(count),['California','Nevada','Top of Gondola'].map(a=>new Set(live.trails.filter(t=>t.area===a&&fits(t)).map(t=>t.name.trim())).size));
 const trail=(name,area,difficulty,status='Open')=>({id:name,name,area,difficulty,groomed:true,status}),trails=[trail('Easy Street <b>','California','Green'),trail('Shut Run','California','Green','Closed'),trail('Steep One','California','Black'),trail('Far Away','Nevada','Green')];
 const now=await at(morning,skyShut,undefined,{trails});now.press({planLevel:'green'});assert.match(rows(now)[0],/Show these runs California: Easy Street &lt;b&gt;/);assert.doesNotMatch(rows(now)[0],/Shut Run|Steep One|Far Away/);assert.match(rows(now)[1],/Nevada: Far Away/);
});
