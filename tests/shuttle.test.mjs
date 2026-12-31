import test from 'node:test';
import assert from 'node:assert/strict';
import {parseKingsburyTimetable,fetchShuttleTimetable,HEAVENLY_SHUTTLE_SOURCE,parseMountaineerSchedule,fetchMountaineerSchedule,MOUNTAINEER_SCHEDULE_SOURCE} from '../worker/shuttle.js';
import {page} from './page-harness.mjs';
const now='2026-12-30T18:00:00Z';
const table=(rows)=>'<table><thead><tr>'+['Transit Center','Boulder Lodge','Stagecoach Lodge','Boulder Lodge (Return)'].map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
const rows=[
 ['6:40','6:55','7:05','7:10'],['7:45','8:00','8:30','8:35'],['9:00','9:15','9:50','9:55'],['10:20','10:35','11:10','11:15'],
 ['11:40','11:55','12:30','12:35'],['1:00','1:15','1:50','1:55'],['2:20','2:35','3:10','3:15'],['3:40','3:55','4:30','4:35'],['5:00','5:15','5:30','5:35']
];
test('official daytime clock rolls through noon, preserves separate directional stops',async()=>{
 const result=await fetchShuttleTimetable(async url=>{assert.equal(url,HEAVENLY_SHUTTLE_SOURCE);return table(rows)},Date.parse(now));
 assert.equal(result.dateConfirmed,false);assert.equal(result.liveServiceConfirmed,false);assert.equal(result.clockInferred,true);
 assert.deepEqual(result.rows[4],[700,715,750,755]);assert.deepEqual(result.rows.at(-1),[1020,1035,1050,1055]);
});
test('malformed, ambiguous, duplicated or unavailable timetable is unknown',async()=>{
 for(const html of ['<p>not available</p>',table(rows)+table(rows),table([rows[0],['7:05','7:20','7:45']]),table([rows[0],['1:05','1:20','1:45','1:50']]),table([['6:40 PM','6:55','7:05','7:10'],rows[1]])])assert.equal(parseKingsburyTimetable(html),null);
 assert.equal((await fetchShuttleTimetable(async()=>{throw Error('outage')},Date.parse(now))).unavailable,true);
});
test('direction-specific published time comparisons; closure and stale data withhold recommendation',async()=>{
 const p=page({now});await p.settle();
 const result=await fetchShuttleTimetable(async()=>table(rows),Date.parse(now));
 p.run('shuttleRead.data='+JSON.stringify(result));
 p.run("tripBudget.startBack='16:30';tripBudget.transfer='15';tripBudget.reserve='5'");
 const render=(base='stage',mode='live',blocked=false,day='dayPlanToday()')=>p.run("kingsburyReturn('"+base+"',"+day+",{mode:'"+mode+"'},"+blocked+")");
 assert.match(render(),/Boulder Lodge → Stagecoach Lodge/);
 assert.match(render(),/Stateline Transit Center → Stagecoach Lodge/);
 assert.match(render(),/Choose your pickup first/);
 assert.doesNotMatch(render(),/Next printed departure/);
 p.run("tripChoices.returnPickup='lodge'");
 assert.match(render(),/Last printed departure: 5:15 PM PT/);
 assert.match(render(),/Next printed departure 5:15 PM PT; Stagecoach Lodge listed at 5:30 PM PT/);
 assert.match(render('boulder'),/Stagecoach Lodge → Boulder Lodge/);
 assert.match(render('boulder'),/Next printed departure 5:30 PM PT; Boulder Lodge listed at 5:35 PM PT/);
 assert.match(render('stage','shut'),/Do not rely on this shuttle/);
 assert.doesNotMatch(render('stage','shut'),/Next printed departure/);
 assert.doesNotMatch(render('stage','live',true),/Next printed departure/);
 assert.doesNotMatch(render('stage','live',false,"'2026-12-31'"),/Next printed departure/);
 p.run("tripBudget.startBack='16:55'");assert.match(render(),/at or after the last printed departure/);
 p.run("tripBudget.startBack='16:30';tripBudget.reserve=''");assert.match(render(),/enter Start transfer/);
 p.clock.now+=31*60000;assert.match(render(),/unavailable or older/);assert.doesNotMatch(render(),/Last printed departure/);
});

test('deployed Worker bundle serves the timetable endpoint, not just the imported parser',async()=>{
 const {execFileSync}=await import('node:child_process');
 execFileSync(process.execPath,['build.mjs']);
 const {default:worker}=await import('../dist/server/index.js?shuttle-bundle');
 const before=globalThis.fetch;
 try{
  globalThis.fetch=async url=>{assert.equal(String(url),HEAVENLY_SHUTTLE_SOURCE);return new Response(table(rows))};
  const response=await worker.fetch(new Request('https://site.test/api/shuttle-timetable'),{});
  assert.equal(response.status,200);
  const data=await response.json();
  assert.equal(data.kind,'printed-timetable');assert.equal(data.dateConfirmed,false);
  assert.deepEqual(data.rows.at(-1),[1020,1035,1050,1055]);
 }finally{globalThis.fetch=before}
});

// Minimal representation of the official page's rendered 2026–27 columns.
// Values are published schedule facts, not inferred trip or service status.
const mountaineerFixture=`<h5>Winter 2026-27 Operating Schedule</h5><p>DECEMBER 5, 2026 - APRIL 18, 2027</p>
<h4>Olympic Valley</h4><h4>Alpine Meadows</h4><h4>Between the two valleys</h4>
<h6>Daily 7am-11pm</h6><p>Also: New Year&#39;s Eve 11pm-2am</p>
<h6>Thurs-Monday 7am-11pm</h6><p>Also: Tues &amp; Wednesday 7am-11pm: Dec 22-23, 2026 Dec 29-30, 2026 Feb 16-17, 2027 New Year&#39;s Eve 11pm-2am</p>
<h6>Daily 5pm-11pm</h6><p>Also: New Year&#39;s Eve 11pm-2am</p><p>Use the Base to Base Gondola daily 9am-4pm.</p>
<h6>IMPORTANT NOTE!</h6><p>Mountaineer's Operating Schedule is subject to change without notice.</p>`;
test('Mountaineer cross-valley published hours are distinct from within-valley service, and New Year closes next day',async()=>{
 const value=await fetchMountaineerSchedule(async url=>{assert.equal(url,MOUNTAINEER_SCHEDULE_SOURCE);return mountaineerFixture},Date.parse(now));
 assert.equal(value.kind,'published-service-window');assert.equal(value.liveServiceConfirmed,false);assert.equal(value.rideConfirmed,false);
 assert.deepEqual([value.seasonStart,value.seasonEnd,value.opens,value.closes],['2026-12-05','2027-04-18',1020,1380]);
 assert.deepEqual(value.exception,{date:'2026-12-31',closes:1560});
});
test('Mountaineer altered column sequence, invalid season, ambiguous duplicate or missing source notice yields no window',async()=>{
 for(const html of [
  mountaineerFixture.replace('<h4>Alpine Meadows</h4><h4>Between the two valleys</h4>','<h4>Between the two valleys</h4><h4>Alpine Meadows</h4>'),
  mountaineerFixture.replace('APRIL 18','APRIL 31'),mountaineerFixture.replace('2026-27','2026-28'),
  mountaineerFixture.replace('Daily 5pm-11pm','Daily 11pm-5pm'),
  mountaineerFixture.replace('Daily 5pm-11pm','Daily 5pm-10pm'),
  mountaineerFixture.replace('Operating Schedule is subject to change without notice','Other information'),
  mountaineerFixture+mountaineerFixture,'<p>not available</p>'
 ])assert.equal(parseMountaineerSchedule(html),null);
 assert.equal((await fetchMountaineerSchedule(async()=>{throw Error('outage')},Date.parse(now))).unavailable,true);
});
test('Mountaineer UI checks direction and window; no live ride promise or closed-day comparison',async()=>{
 const p=page({now});await p.settle();
 const data=await fetchMountaineerSchedule(async()=>mountaineerFixture,Date.parse(now));
 p.run('mountaineerRead.data='+JSON.stringify(data));
 p.run("tripBudget.startBack='16:00';tripBudget.transfer='15';tripBudget.reserve='15'");
 const render=(base='alpine',mode='live',blocked=false,day="dayPlanToday()",conditional=false)=>p.run("mountaineerReturn('"+base+"',"+day+",{mode:'"+mode+"',conditional:"+conditional+"},"+blocked+")");
 assert.match(render(),/Mountaineer stop · east side of the Village near CoffeeBar → Alpine Lodge/);
 assert.match(render('valley'),/Alpine Lodge · breezeway → Olympic Valley/);
 assert.match(render(),/15 minutes before pickup, or 30\+ minutes during busy periods/);
 assert.match(render(),/Published cross-valley window: 5:00 PM PT – 11:00 PM PT/);
 assert.match(render(),/before this cross-valley service window/);
 assert.match(render('alpine','conditional',false,"'2026-12-31'"),/5:00 PM PT – 2:00 AM PT next day.*New Year’s Eve/);
 assert.doesNotMatch(render('alpine','conditional',false,"'2026-12-31'"),/falls within/);
 p.run("tripBudget.startBack='17:15'");assert.match(render(),/falls within the published window, but no vehicle or seat is confirmed/);
 assert.doesNotMatch(render('alpine','shut'),/falls within/);
 assert.doesNotMatch(render('alpine','live',true),/falls within/);
 assert.doesNotMatch(render('alpine','live',false,"dayPlanToday()",true),/falls within/);
 p.run("tripBudget.startBack='22:45'");assert.match(render(),/at or after the published closing time/);
 assert.match(render('valley','live',false,"'2027-04-19'"),/No published seasonal window/);
 p.run("tripBudget.reserve=''");assert.match(render(),/Enter Start transfer/);
 p.clock.now+=31*60000;assert.match(render(),/unavailable or older/);assert.doesNotMatch(render(),/Published cross-valley window/);
});
test('built Worker serves official Mountaineer service-window API',async()=>{
 const {execFileSync}=await import('node:child_process');
 execFileSync(process.execPath,['build.mjs']);
 const {default:worker}=await import('../dist/server/index.js?mountaineer-bundle');
 const before=globalThis.fetch;
 try{
  globalThis.fetch=async url=>{assert.equal(String(url),MOUNTAINEER_SCHEDULE_SOURCE);return new Response(mountaineerFixture)};
  const response=await worker.fetch(new Request('https://site.test/api/mountaineer-schedule'),{});
  assert.equal(response.status,200);
  const data=await response.json();assert.equal(data.kind,'published-service-window');assert.equal(data.opens,1020);assert.equal(data.liveServiceConfirmed,false);
 }finally{globalThis.fetch=before}
});

test('explicit Kingsbury transit-center pickup uses its own last departure and directional arrival',async()=>{
 const p=page({now});await p.settle();
 const result=await fetchShuttleTimetable(async()=>table(rows),Date.parse(now));p.run('shuttleRead.data='+JSON.stringify(result));
 p.run("tripChoices.area='heavenly';tripChoices.base='stage';tripWorkspaceChange('returnPickup','transit');tripBudget.startBack='16:30';tripBudget.transfer='15';tripBudget.reserve='5'");
 const render=()=>p.run("kingsburyReturn(tripChoices.base,dayPlanToday(),{mode:'live'},false)");
 assert.match(render(),/Stateline Transit Center → Stagecoach Lodge<\/strong> · Last printed departure: 5:00 PM PT/);
 assert.match(render(),/Next printed departure 5:00 PM PT; Stagecoach Lodge listed at 5:30 PM PT/);
 assert.match(render(),/Does not list arrival back at Stateline Transit Center/);
 p.run("tripBudget.startBack='16:45'");assert.match(render(),/Stateline Transit Center is at or after the last printed departure/);
 p.run("tripBudget.last='17:00';tripBudget.exit='18:00';tripWorkspaceChange('returnPickup','lodge')");
 assert.equal(p.run('tripBudget.startBack'),'');assert.equal(p.run('tripBudget.last'),'');assert.equal(p.run('tripBudget.exit'),'');
 assert.doesNotMatch(render(),/Next printed departure/);assert.match(render(),/For Boulder Lodge, enter Start transfer/);
 p.run("tripWorkspaceChange('base','boulder');tripWorkspaceChange('returnPickup','transit');tripBudget.startBack='16:30';tripBudget.transfer='15';tripBudget.reserve='5'");
 assert.match(render(),/Next printed departure 5:00 PM PT; Boulder Lodge listed at 5:15 PM PT/);
});

test('custom parking destination cannot inherit lodge shuttle assurance and timing',async()=>{
 const p=page({now});await p.settle();
 const result=await fetchShuttleTimetable(async()=>table(rows),Date.parse(now));p.run('shuttleRead.data='+JSON.stringify(result));
 p.run("tripChoices.area='heavenly';tripChoices.base='stage';tripWorkspaceChange('parkingTarget','Private lot <example>');tripChoices.returnPickup='transit';tripBudget.startBack='16:30';tripBudget.transfer='15';tripBudget.reserve='5'");
 const markup=p.run("parkedReturn('heavenly','stage',dayPlanToday(),{mode:'live'})");
 assert.match(markup,/Return to your entered lot: Private lot &lt;example&gt;/);
 assert.match(markup,/not verified as a stop/);assert.doesNotMatch(markup,/Next printed departure/);
 assert.doesNotMatch(markup,/data-trip-input="returnPickup"/);
 p.run("tripChoices.area='palisades';tripChoices.base='alpine';tripChoices.parkingTarget='Alternate lot'");
 p.run('mountaineerRead.data='+JSON.stringify(await fetchMountaineerSchedule(async()=>mountaineerFixture,Date.parse(now))));
 assert.match(p.run("parkedReturn('palisades','alpine',dayPlanToday(),{mode:'live'})"),/Return to your entered lot: Alternate lot/);
 assert.doesNotMatch(p.run("parkedReturn('palisades','alpine',dayPlanToday(),{mode:'live'})"),/falls within the published window/);
});

test('switching ski date discards date-specific return timing and pickup; unchanged date retains confirmations',async()=>{
 const p=page({now});await p.settle();
 p.run("tripChoices.area='heavenly';tripChoices.base='stage';tripWorkspaceChange('date','2026-12-30');tripWorkspaceChange('returnPickup','transit');tripBudget.startBack='16:30';tripBudget.last='17:00';tripBudget.exit='18:00';tripBudget.ticket='yes';tripBudget.lot='yes';tripChoices.departure='2026-12-30T09:00'");
 p.run("tripWorkspaceChange('date','2026-12-30')");assert.equal(p.run('tripBudget.lot'),'yes');assert.equal(p.run('tripChoices.returnPickup'),'transit');
 p.run("tripWorkspaceChange('date','2026-12-31')");
 for(const key of ['startBack','last','exit','ticket','lot'])assert.equal(p.run('tripBudget.'+key),'');
 assert.equal(p.run('tripChoices.returnPickup'),'');assert.equal(p.run('tripChoices.departure'),'');
});

test('last Kingsbury pickup includes remaining time and ignores a transfer start that passed',async()=>{
 const p=page({now});await p.settle();
 const data=await fetchShuttleTimetable(async()=>table(rows),Date.parse(now));
 p.run('shuttleRead.data='+JSON.stringify(data));
 p.run("tripChoices.returnPickup='transit';Object.assign(tripBudget,{startBack:'16:30',transfer:'15',reserve:'5'})");
 const render=()=>p.run("kingsburyReturn('stage',dayPlanToday(),{mode:'live'},false)");
 assert.match(render(),/10 min after your buffered arrival.*Last printed trip/);
 p.run("tripBudget.exit='17:30'");
 assert.match(render(),/at or after your car deadline/);
 p.run("tripBudget.exit='18:00';tripBudget.toCar='15'");
 assert.match(render(),/shorter than the printed wait and ride/);
 p.run("tripBudget.startBack='09:55'");
 assert.match(render(),/transfer start has passed/);
 assert.doesNotMatch(render(),/Next printed departure/);
});

test('printed return constraints override both the ski window and the saved trip comparison',async()=>{
 const p=page({now});await p.settle();
 p.run('shuttleRead.data='+JSON.stringify(await fetchShuttleTimetable(async()=>table(rows),Date.parse(now))));
 p.run("Object.assign(tripChoices,{area:'heavenly',base:'stage',returnPickup:'transit'});dayPlan.arrival='10:00';Object.assign(tripBudget,{park:'0',walk:'0',queue:'0',first:'09:00',startBack:'16:30',transfer:'15',reserve:'5',last:'17:00',exit:'17:30',toCar:'40'})");
 const panel=()=>p.run("decisionPanel('heavenly','stage',dayPlanToday(),[],{badge:'Open'},{},{mode:'live'},{lifts:[]})");
 assert.match(panel(),/data-pin-trip="[^"]*Ski-time estimate withheld.*car deadline/);
 assert.doesNotMatch(panel(),/maximum ski window/);
 p.run("tripBudget.exit='18:00';tripBudget.toCar='45';tripBudget.stopWalk='5'");
 assert.match(panel(),/maximum ski window/);
 for(const change of ["tripBudget.toCar='15'","tripBudget.startBack='16:45'","shuttleRead.failed=true"]){
  p.run(change);assert.doesNotMatch(panel(),/maximum ski window/);
 }
});
test('an explicit departure never inherits a target arrival or previous drive after editing',async()=>{
 const p=page({now});await p.settle();
 p.run("dayPlan.arrival='10:00';Object.assign(tripBudget,{park:'0',walk:'0',queue:'0',first:'09:00',transfer:'15',reserve:'5',last:'17:00',exit:'17:30',toCar:'40'});tripWorkspaceChange('departure','2026-12-30T06:30')");
 const budget=()=>p.run("skiBudget(dayPlanToday(),[])");
 assert.match(budget(),/Enter drive time/);assert.doesNotMatch(budget(),/maximum ski window|Estimated first ride/);
 p.run("Object.assign(tripBudget,{drive:'180',delay:'0',cross:'130',lot:'yes'})");
 assert.match(budget(),/maximum ski window/);
 p.run("tripWorkspaceChange('departure','2026-12-30T07:00')");
 for(const key of ['drive','delay','cross','lot'])assert.equal(p.run('tripBudget.'+key),'');
 assert.doesNotMatch(budget(),/maximum ski window|Estimated lot arrival/);
});
test('Castle Peak closing minute and unknown holiday service cannot support a ski window',async()=>{
 const p=page({now:'2027-01-04T18:00:00Z'});await p.settle();
 p.run("Object.assign(tripChoices,{area:'northstar',base:'village',parkingTarget:castlePeakTarget});dayPlan.arrival='10:00';Object.assign(tripBudget,{park:'0',walk:'0',queue:'0',first:'09:00',startBack:'17:40',transfer:'15',reserve:'5',last:'19:00',exit:'20:00',toCar:'40'})");
 const render=day=>p.run("decisionPanel('northstar','village','"+day+"',[],{badge:'Open'},{},{mode:'live'},{lifts:[]})");
 assert.match(render('2027-01-04'),/Ski-time estimate withheld.*Castle Peak shuttle cutoff/);
 assert.doesNotMatch(render('2027-01-04'),/maximum ski window/);
 p.run("tripBudget.startBack='17:39'");
 assert.match(render('2027-01-04'),/maximum ski window/);
 assert.doesNotMatch(render('2026-12-30'),/maximum ski window/);
});
test('A Kingsbury stop arrival must leave enough walk time to the car, including in the saved estimate',async()=>{
 const p=page({now});await p.settle();
 p.run('shuttleRead.data='+JSON.stringify(await fetchShuttleTimetable(async()=>table(rows),Date.parse(now))));
 p.run("Object.assign(tripChoices,{area:'heavenly',base:'stage',returnPickup:'transit'});dayPlan.arrival='10:00';Object.assign(tripBudget,{park:'0',walk:'0',queue:'0',first:'09:00',startBack:'16:30',transfer:'15',reserve:'5',last:'17:00',exit:'17:40',toCar:'40'})");
 const panel=()=>p.run("decisionPanel('heavenly','stage',dayPlanToday(),[],{badge:'Open'},{},{mode:'live'},{lifts:[]})");
 assert.match(panel(),/Enter the walk from the shuttle stop/);
 assert.doesNotMatch(panel(),/maximum ski window/);
 assert.equal(p.run("tripWorkspaceChange('stopWalk','181')"),false);
 p.run("tripWorkspaceChange('stopWalk','5')");
 assert.match(panel(),/Allow at least 45 min/);
 assert.doesNotMatch(panel(),/maximum ski window/);
 p.run("tripBudget.toCar='45'");
 assert.match(panel(),/Printed arrival plus your walk: 5:35 PM PT/);
 assert.match(panel(),/maximum ski window/);
 p.run("tripBudget.exit='17:34'");
 assert.match(panel(),/data-pin-trip="[^"]*walk from the shuttle stop puts you past/);
 assert.doesNotMatch(panel(),/maximum ski window/);
 p.run("tripWorkspaceChange('returnPickup','lodge')");
 assert.equal(p.run('tripBudget.stopWalk'),'');
});
test('U07 date rollover is disclosed and offline trip calculations wait for refreshed evidence',async()=>{
 const p=page({now:'2026-12-30T18:00:00Z'});await p.settle();
 p.run("dayPlan.pick='2026-12-29';tripChoices.timingDay=dayPlan.pick;tripBudget.last='15:00';syncTripTimingDay(dayPlanDay())");
 assert.match(p.run('priorDateNotice(dayPlanDay())'),/2026-12-29 has passed.*2026-12-30/);
 assert.equal(p.run('tripBudget.last'),'');
 p.run("dayPlan.pick='2026-12-31';noteOffline()");
 assert.equal(p.run('priorDateNotice(dayPlanDay())'),'');
 assert.equal(p.run('dayPlanDay()'),'2026-12-31');
 assert.match(p.run("decisionPanel('heavenly','stage',dayPlanDay(),[],{badge:'Open'},{},{mode:'live'},{lifts:[]})"),/estimate withheld.*connection/);
});
