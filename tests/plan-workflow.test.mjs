import test from 'node:test';
import assert from 'node:assert/strict';
import {page, plain, mountain} from './page-harness.mjs';

const now='2026-12-26T19:00:00Z';
const set=(app,key,value)=>app.run('tripWorkspaceChange('+JSON.stringify(key)+','+JSON.stringify(value)+')');
const brief=(app,area='heavenly',base='ca')=>app.run("tripBriefMarkup('"+area+"','"+base+"',dayPlanDay())");

test('Plan offers six mountains and names the right ski-area lodge, highway segment, and directions',async()=>{
 const app=page({now});await app.settle();
 const form=app.run("tripPlannerFields('heavenly','ca',dayPlanDay())"),select=form.match(/data-trip-input="area">(.+?)<\/select>/)[1];
 assert.equal((select.match(/<option /g)||[]).length,6);
 for(const [area,lodge,name,route] of [['heavenly','ca','California Lodge','US-50'],['kirkwood','village','Mountain Village','SR-88'],['palisades','valley','Olympic Valley','SR-89'],['alpine','alpine','Alpine Lodge','SR-89'],['northstar','village','The Village','SR-267'],['rose','main','Main Lodge','NV-431']]){
  assert.ok(select.includes('value="'+area+'"'));
  const html=brief(app,area,lodge);
  assert.ok(html.includes('<h2>'+name+'</h2>'));assert.ok(html.includes(route));
  assert.ok(html.includes('data-go="resort/'+area+'"'));assert.match(html,/Directions in Google Maps/);
  assert.match(html,/parking page/);assert.match(html,/data-trip-lifts/);
 }
});
test('Arrival is Pacific time for the selected ski day, including the reservation cutoff minute and carpool rules',async()=>{
 const app=page({now});await app.settle();
 set(app,'date','2026-12-27');set(app,'arrival','11:29');
 assert.match(brief(app),/11:29 AM PT.*Reserve parking.*\$20.*parkheavenly\.com/);
 set(app,'party','4');assert.match(brief(app),/free for 4 or more people, but you still need the reservation/);
 set(app,'arrival','11:30');const late=brief(app);assert.match(late,/No reservation.*11:30 AM PT.*free/);assert.doesNotMatch(late,/You no longer need a reservation today|Book at ParkHeavenly/);
 assert.match(brief(app,'alpine','alpine'),/Reserve first/);set(app,'arrival','13:00');assert.match(brief(app,'alpine','alpine'),/No reservation/);
 assert.equal(set(app,'arrival','24:30'),false);assert.equal(set(app,'arrival','11:90'),false);assert.equal(set(app,'date','2026-02-30'),false);assert.equal(set(app,'date','2026-12-25'),false);
 assert.equal(app.run('dayPlanDay()'),'2026-12-27');
});
test('Plan and Lifts reuse arrival, lodging, skills and car size; clearing arrival restores current time',async()=>{
 const app=page({now});await app.open('heavenly');
 set(app,'area','heavenly');set(app,'base','ca');set(app,'skill','green');set(app,'party','4');set(app,'arrival','12:00');app.run('renderDayPlan()');
 assert.equal(app.run('dayPlan.level'),'green');assert.equal(app.run('accessBase("heavenly")'),'ca');assert.equal(app.run('dayPlan.people'),4);
 assert.match(app.words(),/Arrival 12:00 PM PT.*California Lodge Your lodge No reservation/);
 assert.match(app.run("dayPlanText('heavenly')"),/Arrival 12:00 PM PT/);
 const edit=app.elements.get('dayPlanArrival');edit.handlers.change[0]({target:{value:''}});
 assert.match(brief(app),/Reserve first.*Now · 11:00 AM PT/);
});
test('Plan keeps California and Nevada approaches distinct, labels partial reports and suppresses old clear data',async()=>{
 const app=page({now});await app.settle();
 set(app,'approach','east');
 assert.deepEqual(plain(app.run("tripCorridors('northstar','village','east')")),['I-80','80','267']);
 assert.deepEqual(plain(app.run("tripCorridors('heavenly','stage','east')")),['US-50','SR-207']);
 assert.deepEqual(plain(app.run("tripCorridors('kirkwood','timber','lake')")),['89','88']);
 app.run("supplementalState.nevada={data:{retrievedAt:'2026-12-26T18:58:00Z',groups:[{route:'SR-431',segments:[{status:'No Report',segment:'A'},{status:'Chains Required',observedAt:'2026-12-26T18:58:00Z',segment:'B'},{status:'No restrictions',segment:'C',stale:true}]}]}}");
 const rose=brief(app,'rose','main');
 assert.match(rose,/NV-431.*Chains Required.*Some segments unknown/);assert.match(rose,/No report · unknown/);assert.doesNotMatch(rose,/No restrictions/);
 app.clock.now+=3600000;assert.match(brief(app,'rose','main'),/NV-431.*Status unknown/);
 app.run("state.roads=[{id:'50',status:'clear',fetchedAt:'2026-12-26T18:59:00Z',report:'No restrictions'}]");set(app,'approach','west');
 assert.match(brief(app),/US-50 · CA.*Status unknown/);assert.doesNotMatch(brief(app),/No restrictions/);
});
test('Directions are escaped and clearly separated from the corridor list, and invalid departure timing is flagged',async()=>{
 const app=page({now});await app.settle();
 set(app,'origin','A & B <script>');set(app,'arrival','11:20');set(app,'departure','2026-12-26T12:01');
 const html=brief(app,'heavenly','stage');
 assert.match(html,/A%20%26%20B%20%3Cscript%3E/);assert.doesNotMatch(html,/<script>/);assert.match(html,/Stagecoach%20Lodge%2C%20375%20Quaking%20Aspen%20Lane%2C%20Stateline%2C%20NV%2089449/);assert.match(html,/departure is later than your arrival/);
 set(app,'departure','2026-12-26T09:01');assert.match(brief(app),/9:01 AM PT.*No drive time is calculated/);
 assert.equal(set(app,'departure','2027-02-31T12:11'),false);
});
test('Current lift status has a timestamp and cannot populate a future ski day as open',async()=>{
 const app=page({now});app.feeds.lifts=[mountain(app.run,'heavenly',{2775:'Hold'},{now:Date.parse(now)})];await app.open('heavenly');
 assert.match(brief(app),/Lift status now, updated Dec 26, 10:59 AM PT.*lifts open.*1 on hold/);
 set(app,'date','2026-12-28');const future=brief(app);
 assert.match(future,/lift plan for this day is not out yet/);assert.doesNotMatch(future,/lifts open/);
});
test('Palisades and Alpine retain separate ski and arrival-lodge closures and parking evidence',async()=>{
 const app=page({now:'2026-12-30T23:30:00Z'});await app.settle();
 app.run("downloadedSkiClosures=[{date:'2026-12-31',areas:['palisades'],source:'https://blog.palisadestahoe.com/operations/december-30-operations-update/',text:'Palisades closed',parkingCancelled:true}];downloadedSkiPlans=[{date:'2026-12-31',areas:['alpine'],source:'https://blog.palisadestahoe.com/operations/december-30-operations-update/',text:'Alpine intends limited opening',status:'conditional'}]");
 set(app,'date','2026-12-31');
 const cross=app.run("dayPlanPark('palisades','alpine','2026-12-31')");
 assert.equal(cross.badge,'Selected mountain closed');assert.match(cross.text,/Parking at Alpine Lodge is a separate matter/);assert.doesNotMatch(cross.text,/Village parking reservations/);
 const reverse=app.run("dayPlanPark('alpine','valley','2026-12-31')");
 assert.equal(reverse.badge,'Lodge-side closed');assert.match(reverse.text,/Village parking reservations.*Check your reservation email/);assert.equal(reverse.booking,null);
 assert.match(brief(app,'alpine','valley'),/No confirmed ski access.*Lodge-side closed.*Dated resort notice/s);
 const own=app.run("dayPlanPark('alpine','alpine','2026-12-31')");
 assert.equal(own.badge,'Conditional opening');assert.doesNotMatch(own.text,/Village parking reservations/);
});
test('changing the ski date or automatic evening rollover resets all date-bound estimates and confirmations',async()=>{
 const app=page({now:'2026-12-30T23:55:00Z'});await app.settle();
 set(app,'area','heavenly');set(app,'base','stage');set(app,'arrival','08:45');set(app,'drive','180');set(app,'delay','30');set(app,'park','5');set(app,'ticket','yes');set(app,'lot','yes');set(app,'returnPickup','transit');set(app,'departure','2026-12-30T05:15');
 app.clock.now+=10*60*1000;assert.equal(app.run('dayPlanDay()'),'2026-12-31');
 app.run('syncTripTimingDay(dayPlanDay())');
 assert.ok(Object.values(plain(app.run('tripBudget'))).every(v=>v===''));
 assert.equal(app.run('dayPlan.arrival'),'');assert.equal(app.run('tripChoices.departure'),'');assert.equal(app.run('tripChoices.returnPickup'),'');
 set(app,'drive','200');set(app,'delay','40');set(app,'arrival','09:00');set(app,'date','2027-01-01');
 assert.equal(app.run('tripBudget.drive'),'');assert.equal(app.run('tripBudget.delay'),'');assert.equal(app.run('dayPlan.arrival'),'');
 set(app,'drive','175');set(app,'date','2027-01-01');assert.equal(app.run('tripBudget.drive'),'175');
});

test('2026 Census place recognition suggests conservative regional corridors without sending an address',async()=>{
 const app=page({now});await app.settle();
 assert.equal(app.run('tripCensusPlaces.length'),1760);
 set(app,'origin','100 Example St, Sonoma, CA 95476');
 assert.match(app.run('tripOriginExplanation()'),/Recognized Sonoma, CA · Census place match \(not exact address\).*From the west/);
 assert.deepEqual(plain(app.run("tripCorridors('northstar','village',tripChoices.approach)")),['80','267']);
 assert.match(app.run("tripOriginOptions('sonom')"),/Sonoma, CA/);
 set(app,'origin','Spanish Springs, NV');
 assert.match(app.run('tripOriginExplanation()'),/Recognized Spanish Springs, NV.*Reno \/ Carson/);
 assert.deepEqual(plain(app.run("tripCorridors('heavenly','stage',tripChoices.approach)")),['I-580','US-50','SR-207']);
 set(app,'origin','Tahoma, CA');
 assert.match(app.run('tripOriginExplanation()'),/Recognized Tahoma, CA.*Lake Tahoe/);
 const south=plain(app.run("tripCorridors('heavenly','ca',tripChoices.approach)"));
 for(const id of ['50','89','28','US-50','SR-28'])assert.ok(south.includes(id),id+' missing');
});
test('Census recognition never silently guesses an ambiguous or distant city or inherits a prior approach',async()=>{
 const app=page({now});await app.settle();
 set(app,'origin','Sonoma, CA');assert.equal(app.run('tripChoices.approach'),'west');
 for(const city of ['Grass Valley','Mountain View, CA','Verdi']){
  set(app,'origin',city);assert.equal(app.run('tripChoices.approach'),'');
  assert.match(app.run('tripOriginExplanation()'),/Multiple Census places match/);
 }
 set(app,'origin','Grass Valley, CA');assert.equal(app.run('tripChoices.approach'),'west');
 set(app,'origin','Grass Valley, NV');assert.equal(app.run('tripChoices.approach'),'');assert.match(app.run('tripOriginExplanation()'),/Recognized Grass Valley, NV.*No automatic corridor/);
 set(app,'origin','Los Angeles, CA');assert.equal(app.run('tripChoices.approach'),'');
 assert.match(app.run('tripOriginExplanation()'),/Recognized Los Angeles, CA.*No automatic corridor/);
 assert.deepEqual(plain(app.run("tripCorridors('northstar','village',tripChoices.approach)")),[]);
 set(app,'origin','Bend, OR');assert.match(app.run('tripOriginExplanation()'),/City not recognized/);
});
test('parking accounts for an earlier drive estimate, exact cutoff, missing delay and different ski date',async()=>{
 const app=page({now});await app.settle();
 const read=()=>app.run("tripSelectedParking('heavenly','ca','2026-12-26')");
 set(app,'area','heavenly');set(app,'base','ca');set(app,'arrival','14:00');set(app,'departure','2026-12-26T08:00');set(app,'drive','120');
 assert.equal(read().badge,'No reservation');
 set(app,'delay','0');
 assert.equal(read().badge,'Reserve first');assert.match(read().text,/10:00 AM.*opposite sides/);
 assert.equal(app.run("dayPlanPark('heavenly','ca','2026-12-26').badge"),'Reserve first');
 assert.equal(app.run("dayPlanPark('northstar','village','2026-12-26').badge"),'No reservation');
 set(app,'drive','210');assert.equal(read().badge,'No reservation');
 set(app,'arrival','09:30');assert.equal(read().badge,'Reserve first');
 set(app,'drive','1000');assert.equal(read().badge,'Check arrival date');
});
test('Plan follows location after first visit, invalidates route estimates and protects manual origins',async()=>{
 const app=page({now});await app.settle();
 app.run("tripChoices.checked=true;setLocalFocus(focusArea('south-lake'));tripBudget.drive='200';tripBudget.delay='10'");
 app.run("setLocalFocus({kind:'device',lat:38.1041,lon:-122.2566,accuracy:20,at:new Date().toISOString()})");
 assert.equal(app.run('tripChoices.origin'),'Vallejo');assert.equal(app.run('tripChoices.approach'),'west');
 assert.equal(app.run('tripBudget.drive'),'');assert.equal(app.run('tripBudget.delay'),'');
 set(app,'origin','Reno, NV');app.run("setLocalFocus(focusArea('vallejo'))");
 assert.equal(app.run('tripChoices.origin'),'Reno, NV');assert.match(app.run('tripOriginExplanation()'),/typed starting point.*Vallejo/);
 app.run('syncPlanOrigin(geoMap.focus,true)');assert.equal(app.run('tripChoices.origin'),'Vallejo');
 app.run('setLocalFocus(null)');assert.equal(app.run('tripChoices.origin'),'');assert.equal(app.run('tripChoices.approach'),'');
});
test('Kirkwood Chair 9 cannot serve as parking or establish a ski window',async()=>{
 const app=page({now});await app.settle();
 set(app,'area','kirkwood');set(app,'base','timber');
 for(const place of ['Chair 9 lot','Timber Creek Chair #9','Chair Nine']){
  set(app,'parkingTarget',place);
  const html=brief(app,'kirkwood','timber');
  assert.match(html,/Chair 9 is for drop-off only/);assert.match(html,/Ski-time estimate withheld/);
  assert.match(html,/Village \(eastbound\).*Cornice \(westbound\)/);assert.doesNotMatch(html,/maximum ski window/);
 }
 set(app,'parkingTarget','Chair 90');assert.equal(app.run("tripSelectedParking('kirkwood','timber',dayPlanDay()).badge"),'Check exact lot');
});
test('return traffic is independent, rolls over midnight, resets on edits and respects holds',async()=>{
 const a=page({now});await a.settle();
 const read=()=>a.run("returnDriveNote('2026-12-26','heavenly','ca')");
 set(a,'origin','Vallejo');set(a,'drive','220');set(a,'delay','45');set(a,'returnLeave','22:45');
 assert.match(read(),/Enter return drive/);
 assert.equal(set(a,'returnDrive','0'),false);
 set(a,'returnDrive','90');set(a,'returnDelay','5');
 assert.match(read(),/Dec 27.*12:20 AM.*unverified/);
 a.run("state.roads=[{id:'50',report:'Closed at Meyers',status:'closure',fetchedAt:new Date().toISOString()}]");
 assert.match(read(),/withheld/);
 set(a,'returnLeave','21:00');assert.equal(a.run('tripBudget.returnDrive'),'');
 set(a,'returnDrive','145');set(a,'returnDelay','0');set(a,'origin','Reno');
 assert.equal(a.run('tripBudget.returnLeave'),'');assert.equal(a.run('tripBudget.returnDelay'),'');
});
test('Tahoe City shore choice scopes closures and both map links and invalidates times',async()=>{
 const a=page({now});await a.settle();
 set(a,'origin','Tahoe City');set(a,'area','heavenly');set(a,'base','ca');
 a.run("state.roads=[{id:'89',report:'Closed at Emerald Bay',status:'closure',fetchedAt:new Date().toISOString()}]");
 const roads=()=>a.run("tripCorridors('heavenly','ca','lake').join(',')");
 assert.match(roads(),/89/);assert.match(roads(),/SR-28/);
 set(a,'drive','90');set(a,'returnDrive','95');set(a,'shore','incline');
 assert.equal(roads(),'28,SR-28,US-50,50');assert.equal(a.run("tripBudget.drive+tripBudget.returnDrive"),'');
 for(const reverse of [true,false])assert.match(a.run("tripDirections('heavenly','ca','Tahoe City',"+reverse+")"),/waypoints=Incline%20Village/);
 const read=()=>a.run("returnDriveNote('2026-12-26','heavenly','ca')");
 const fill=()=>{set(a,'returnLeave','17:00');set(a,'returnDrive','95');set(a,'returnDelay','0')};
 fill();assert.match(read(),/6:35 PM.*unverified/);
 set(a,'shore','emerald');assert.equal(roads(),'89,50');fill();assert.match(read(),/withheld.*SR-89/);
 set(a,'origin','Vallejo');assert.equal(a.run('tripChoices.shore'),'');assert.equal(set(a,'shore','incline'),false);
});

test('drive home respects connector cutoff, buffered car arrival, and a changed pickup',async()=>{
 const a=page({now});await a.settle();
 const read=()=>a.run("returnDriveNote('2026-12-26','heavenly','ca')");
 for(const [k,v] of Object.entries({origin:'Tahoe City',area:'heavenly',base:'ca',shore:'incline',returnLeave:'16:00',returnDrive:'80',returnDelay:'0',startBack:'15:10'}))set(a,k,v);
 assert.match(read(),/withheld.*Complete the transfer/);
 for(const [k,v] of Object.entries({transfer:'15',reserve:'5',last:'15:30',toCar:'31'}))set(a,k,v);
 assert.match(read(),/too late for the last ride/);
 set(a,'last','15:45');assert.match(read(),/after your planned departure/);
 set(a,'exit','15:59');assert.match(read(),/after your planned departure/);
 set(a,'toCar','30');assert.match(read(),/after your car deadline/);
 set(a,'exit','16:00');assert.match(read(),/5:20 PM.*unverified/);
 set(a,'base','stage');set(a,'returnLeave','16:00');set(a,'returnDrive','80');set(a,'returnDelay','0');set(a,'returnPickup','transit');
 assert.equal(a.run("tripBudget.returnLeave+tripBudget.returnDrive+tripBudget.returnDelay"),'');
});

test('W04 and W09 choose either shore in both directions, keep the other shore separate, and scope NV routes',async()=>{
 const a=page({now});await a.settle();
 const list=()=>a.run("tripCorridors(tripChoices.area,tripChoices.base,tripChoices.approach).join(',')");
 const gate=()=>a.run("tripRoadGate(tripCorridors(tripChoices.area,tripChoices.base,tripChoices.approach),tripChoices.area)");
 for(const [k,v] of Object.entries({origin:'South Lake Tahoe',area:'northstar',base:'village'}))set(a,k,v);
 assert.equal(a.run("shoreTrip('northstar')"),true);
 a.run("state.roads=[{id:'89',status:'closure',report:'Is closed from Emerald Bay to Bliss State Park',fetchedAt:new Date().toISOString()}]");
 assert.match(a.run("lakeShoreOptions('northstar','village')"),/West Shore via Emerald Bay.*East Shore via Incline Village/);
 set(a,'shore','emerald');assert.equal(list(),'89,50,28,267');assert.match(gate(),/^Closure or hold reported on SR-89 CA/);
 set(a,'shore','incline');assert.equal(list(),'28,SR-28,US-50,50,267');assert.doesNotMatch(gate(),/^Closure or hold reported on SR-89 CA/);
 assert.match(gate(),/US-50 NV/);assert.match(gate(),/SR-28 NV/);
 assert.match(a.run("tripDirections('northstar','village','South Lake Tahoe')"),/waypoints=Incline%20Village/);
 set(a,'origin','Northstar');set(a,'area','heavenly');set(a,'base','ca');assert.equal(a.run('tripChoices.shore'),'');
 assert.equal(a.run("shoreTrip('heavenly')"),true);set(a,'shore','incline');assert.equal(list(),'28,SR-28,US-50,50,267');
 set(a,'base','stage');assert.match(list(),/SR-207/);
 set(a,'area','rose');assert.equal(a.run("shoreTrip('rose')"),false);assert.equal(set(a,'shore','incline'),false);
});
