import test from 'node:test';
import assert from 'node:assert/strict';
import {page,checkpoints} from './page-harness.mjs';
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
 const evidence=a.run("wxEvidence(wxInfo('northstar'),'Northstar')");
 assert.match(evidence,/<div>24h <strong class="wx-flag">Disputed<\/strong>.*earlier 26″ vs latest 23″/);
 assert.doesNotMatch(evidence,/<div>24h <span class="wx-value">23″/);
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

test('Vallejo GPS confirmation separates location from Tahoe weather and allows choosing a named origin privately',async()=>{
 const calls=[],a=page({now:'2026-12-30T21:50:00Z',device:{geolocation:{getCurrentPosition(yes,no,options){calls.push({yes,no,options})}}}});await a.settle();
 a.run("setLocalFocus(focusArea('south-lake'))");
 a.elements.get('localUsePosition').onclick();
 assert.match(a.elements.get('locationReceiptTitle').textContent,/Requesting/);
 assert.equal(calls[0].options.enableHighAccuracy,true);
 calls[0].yes({coords:{latitude:38.104,longitude:-122.256,accuracy:30},timestamp:a.clock.now});
 assert.equal(a.elements.get('globalFocusLabel').textContent,'Near Vallejo');
 assert.match(a.elements.get('locationReceiptTitle').textContent,/Location updated · 1:50:00 PM PT/);
 assert.match(a.elements.get('locationReceiptDescription').textContent,/Outside the Tahoe resort map.*Corridor forecasts include Vallejo.*resort reports remain Tahoe-specific/);
 assert.equal(a.elements.get('globalLocationReceipt').hidden,false);
 assert.deepEqual(JSON.parse(a.storage.get('tahoeFocusArea')),{id:'vallejo',fromDevice:true});
 assert.equal(a.run('focusRouteIds().length'),0);
 a.run("useTripOrigin('Vallejo, CA')");
 assert.equal(a.run('tripChoices.approach'),'west');
 assert.match(a.run('tripOriginExplanation()'),/Recognized Vallejo/);
 a.run("useTripOrigin('Reno, NV')");assert.equal(a.run('tripChoices.approach'),'east');
 a.run("useTripOrigin('Unrecognized address')");assert.match(a.run('tripOriginExplanation()'),/City not recognized.*Choose an approach/);assert.equal(a.run('tripChoices.approach'),'');
});
test('recent road updates retain removed notices with no false clearance and visible linked incident details',async()=>{
 const a=page({now});await a.settle();
 const line='CHP 261230GG0746 · Dec 30, 7:00 AM PT · WB · I80 W / Vista · 1125-Traffic Hazard · https://m.chp.ca.gov/incident.aspx?id=261230GG0746';
 const e={road:'80',kind:'change',id:'update',old_status:'advisory',new_status:'advisory',time:now,old_report:'Chains required\n'+line,report:'Chains required'};
 a.run('state.latestServerEvents=[normaliseEvent('+JSON.stringify(e)+')]');
 const html=a.run('wxRecent()');
 assert.match(html,/Road updates/);assert.match(html,/No longer listed \(not confirmation of clearance\)/);assert.match(html,/CHP source/);
 assert.doesNotMatch(html,/more report lines|See change/);
});
test('map records use red only at source-reported closure coordinates, amber chain controls and actual CHP coordinates',async()=>{
 const a=page({now});await a.settle();
 const recordTime={recordDate:'2026-12-30',recordTime:'07:55:00'};
 a.run('supplementalState.chains={data:{retrievedAt:'+JSON.stringify(now)+',points:'+JSON.stringify([{route:'SR-89',name:'Bliss',status:'RC',lat:38.98,lon:-120.1,recordTime},{route:'I-80',name:'Donner',status:'R-2',lat:39.32,lon:-120.3,recordTime}])+'}};state.chp='+JSON.stringify({retrievedAt:now,incidents:[{id:'261230GG0746',road:'80',type:'Traffic Hazard',direction:'WB',location:'Donner',reportedAt:now,point:{lat:39.32,lon:-120.3}},{id:'nomap',road:'80',type:'Traffic Hazard',direction:'WB',location:'Unknown',reportedAt:now}]}) );
 const all=JSON.parse(a.run('JSON.stringify(buildGeoRecords())'));
 assert.equal(all.find(x=>x.closure).color,'#b84135');
 assert.equal(all.find(x=>x.kind==='chains'&&!x.closure).color,'#ad6a16');
 assert.equal(all.filter(x=>x.kind==='traffic').length,1);
});

test('A same-day explicitly dated resort-wide closure in the conditions relay blocks Plan and Today, not mere road closure or prior dates',async()=>{
 const a=page({now:'2026-12-30T22:05:00Z'});await a.settle();
 const post={source:'https://lists.merlins.org/archives/kwconditions/2026-December.txt',publishedAt:'2026-12-30T17:05:48.000Z',text:'{" Carson Pass (Red Lake) remain CLOSED w/ NO ETO.":""," slight chance of thunderstorms. SW winds 45-65mph w/ gusts to 105mph.\nHWY 88 Carson Spur (2 miles WEST of KW) ":"","Kirkwood Conditions - 9:05 | CLOSED FOR THE DAY (12/30)n24hr Snow Total: 20"nUPHILL access remains CLOSED.\nForecast @ 8,000\': Snow showers ":""}',categories:['access']};
 const display=a.run('relayDisplay('+JSON.stringify(post.text)+')');
 assert.match(display,/^Kirkwood Conditions - 9:05 \| CLOSED FOR THE DAY \(12\/30\)\n24hr Snow Total: 20"\nUPHILL access remains CLOSED/);
 assert.match(display,/Carson Pass \(Red Lake\) remain CLOSED/);
 assert.doesNotMatch(display,/":""/);
 a.run('state.resortFeeds=[{id:"kirkwood",posts:['+JSON.stringify(post)+'],latestAccess:'+JSON.stringify(post)+'}];renderSkiSummary();drawDecisionViews()');
 assert.equal(a.run("todaySkiClosure('kirkwood').relayed"),true);
 assert.match(a.run("closureBanner('kirkwood')"),/Relayed closure report/);
 assert.equal(a.run("dayPlanPark('kirkwood','village','2026-12-30').badge"),'Skiing closed');
 assert.match(words(a.run("dayPlanBasis('kirkwood','2026-12-30').text")),/CLOSED FOR THE DAY/);
 assert.match(words(row(a.run('sixAreaTable()'),'kirkwood')),/Closed today.*Closed to skiing/);
 assert.equal(a.run("skiClosure('kirkwood','2026-12-31')"),null);
 a.run('state.resortFeeds[0].posts=[];state.resortFeeds[0].latestAccess.text="Kirkwood Conditions - 9:05 | HWY 88 CLOSED FOR THE DAY (12/30)"');
 assert.equal(a.run("todaySkiClosure('kirkwood')"),null);
});
test('same-stamp Heavenly 4 to 0 is disputed, not a measured zero, and not used in past-snow bounds',async()=>{
 const stamp='2026-12-30T14:43:00Z',a=page({now:'2026-12-30T20:58:09Z'});await a.settle();
 const prior={id:'heavenly',issuedAt:stamp,stations:[{name:'Resort reporting station',last24:'4',overnight:'4',last48:'6',last7:'14'}]};
 const latest={...prior,observedAt:'2026-12-30T20:58:09Z',stations:[{...prior.stations[0],last24:'0',overnight:'0'}]};
 a.run('snowSnapshot={reports:[retainPriorSnow('+JSON.stringify(latest)+',['+JSON.stringify(prior)+'])]};snowFocusFailed=false');
 const t=words(row(a.run('sixAreaTable()'),'heavenly'));
 assert.match(t,/Disputed.*earlier 4″ vs latest 0″.*neither confirmed/);
 assert.equal(a.run('snowStations(snowSnapshot.reports[0])[0].last24'),'Disputed');
 assert.equal(a.run('pastSnowWindows(snowStations(snowSnapshot.reports[0])[0])[0].kind'),'disputed');
 assert.equal(a.run('pastSnowWindows(snowStations(snowSnapshot.reports[0])[0])[2].kind'),'missing');
 assert.equal(a.run('pastSnowWindows(snowStations(snowSnapshot.reports[0])[0])[1].display'),'6″');
 const old=a.run('snowSnapshot.reports[0]');
 const reset={...latest,issuedAt:'2026-12-30T20:00:00Z'};
 a.run('snowSnapshot={reports:[retainPriorSnow('+JSON.stringify(reset)+',['+JSON.stringify(old)+'])]}');
 assert.equal(a.run('snowStations(snowSnapshot.reports[0])[0].last24'),'0');
});
test('failed widget retains latest independent narrative rather than silently showing old forecast',async()=>{
 const a=page({now:'2026-12-30T20:58:09Z'});await a.settle();
 const old={id:'heavenly',issuedAt:'2026-12-29T14:43:00Z',stations:[{name:'Resort reporting station',last24:'4'}],forecast:{narrative:{issuedAt:'2026-12-29T18:00:00Z',amounts:[{period:'Overnight',snow:'1–3'}]}}};
 const latest={id:'heavenly',unavailable:true,stations:[],forecast:{narrative:{issuedAt:'2026-12-30T18:00:00Z',amounts:[{period:'Overnight',snow:'5–9'}]}}};
 a.run('snowSnapshot={reports:[retainPriorSnow('+JSON.stringify(latest)+',['+JSON.stringify(old)+'])]};snowFocusFailed=false');
 assert.equal(a.run('snowSnapshot.reports[0].forecast.narrative.amounts[0].snow'),'5–9');
 assert.equal(a.run('snowSnapshot.reports[0].stale'),true);
 assert.match(words(a.run('resortForecastMarkup(snowSnapshot.reports[0])')),/Overnight 5–9″/);
});
test('storm watch coalesces unchanged intermittent CHP listing events, but preserves real road changes',async()=>{
 const a=page({now:'2026-12-31T06:23:00Z'});await a.settle();
 const line='CHP 261230TK0022 · Dec 30, 2026, 5:07 AM PT · EB · US50 E / SLY PARK RD OFR · SIG Alert · https://m.chp.ca.gov/incident.aspx?id=261230TK0022';
 const gap='CHP coverage incomplete. Check QuickMap.',base='Closed at Meyers';
 const states=[{road:'50',id:'new',time:'2026-12-31T06:21:50Z',old_status:'closure',new_status:'closure',old_report:base+'\n'+gap,report:base+'\n'+line},{road:'50',id:'lost',time:'2026-12-31T06:20:52Z',old_status:'closure',new_status:'closure',old_report:base+'\n'+line,report:base+'\n'+gap},{road:'50',id:'hold',time:'2026-12-31T06:19:00Z',old_status:'hold',new_status:'closure',old_report:'Traffic held',report:base}].map(r=>({...r,kind:'change'}));
 a.run('state.latestServerEvents='+JSON.stringify(states)+'.map(normaliseEvent)');
 const html=a.run('wxRecent()');
 assert.equal(html.match(/id=261230TK0022/g)?.length,1);
 assert.match(html,/data-compare="new"/);assert.doesNotMatch(html,/data-compare="lost"/);assert.match(html,/data-compare="hold"/);
});


test('Northstar dated heading versus undated prose remains visible without a current widget',async()=>{
 const a=page({now});await a.settle();
 const w={reportDate:'2026-12-30',issuedAt:null,last24:'23',differences:[],narrative:{last24:'3',issuedAt:null}};
 for(const r of [{id:'northstar',unavailable:true,stations:[],writtenSnow:w},{id:'northstar',issuedAt:null,stations:[{name:'Summit',last24:'23'}],writtenSnow:w},{id:'northstar',issuedAt:prior,stations:[{name:'Summit',last24:'23'}],writtenSnow:w}]){
  a.run('snowSnapshot={reports:['+JSON.stringify(r)+']};snowFocusFailed=false');
  for(const mode of ['today','compare','measured']){
   const html=row(a.run('sixAreaTable('+JSON.stringify(mode)+')'),'northstar');
   assert.match(html,/<td data-label="24h(?: snow)?">[^]*?Snow reports differ · Dec 30 written 23″ vs undated prose 3″ · matching time\/station unverified/);
   assert.doesNotMatch(html,/same report time; neither confirmed/);
  }
 }
});


test('dedicated mountain snow panel does not promote disputed or unverified measured totals',async()=>{
 const a=page({now});await a.settle();
 const s={id:'heavenly',issuedAt:now,observedAt:now,stations:[{name:'Resort reporting station',last24:'0',overnight:'0',last48:'7',base:'42'}],sameStampRevisions:[{issuedAt:now,stations:[{name:'Resort reporting station',last24:'4',overnight:'4',last48:'7',base:'42'}]}]};
 a.run('state.selectedResort="heavenly";snowSnapshot={reports:['+JSON.stringify(s)+']};drawSnowReports(snowSnapshot)');
 const h=a.elements.get('snowReports').innerHTML;
 assert.match(h,/<div>24h <strong class="wx-flag">Disputed.*?earlier 4″ vs latest 0″/);
 assert.match(h,/<div>Overnight <strong class="wx-flag">Disputed.*?earlier 4″ vs latest 0″/);
 assert.match(h,/<div>48h <span class="wx-value">7″/);
 assert.doesNotMatch(h,/<div>24h <span class="wx-value">0″/);
 a.run('snowSnapshot.reports[0].issuedAt=null;drawSnowReports(snowSnapshot)');
 const uncertain=a.elements.get('snowReports').innerHTML;
 assert.match(uncertain,/Source update time unverified/);assert.match(uncertain,/<div>24h <small class="wx-older">Time unverified/);
 assert.doesNotMatch(uncertain,/<div>48h <span class="wx-value">7″/);
});
test('exact overnight and since-close fields compare their own windows, and station identity includes elevation',async()=>{
 const a=page({now});await a.settle();
 const r={id:'alpine',issuedAt:now,observedAt:now,stations:[{name:'Base',elevationFt:6500,overnight:'4',sinceLiftsClosed:'7'},{name:'Base',elevationFt:7000,overnight:'8',sinceLiftsClosed:'9'}],sameStampRevisions:[{issuedAt:now,stations:[{name:'Base',elevationFt:6500,overnight:'3',sinceLiftsClosed:'7'},{name:'Base',elevationFt:7000,overnight:'8',sinceLiftsClosed:'9'}]}]};
 a.run('state.selectedResort="alpine";snowFocusFailed=false;snowSnapshot={reports:['+JSON.stringify(r)+']};drawSnowReports(snowSnapshot)');
 const html=a.elements.get('snowReports').innerHTML;
 assert.match(html,/<div>Overnight <strong class="wx-flag">Disputed.*?earlier 3″ vs latest 4″/);
 assert.match(html,/<div>Since lifts closed <span class="wx-value">7″/);
 assert.match(html,/<div>Overnight <span class="wx-value">8″/);
 assert.match(html,/<div>Since lifts closed <span class="wx-value">9″/);
 assert.match(row(a.run("sixAreaTable('measured')"),'alpine'),/<td data-label="Overnight \/ 12h"><strong class="wx-flag">Disputed.*?earlier 3″ vs latest 4″.*?Overnight<\/small><span class="wx-value">7″<\/span><small class="">Since lifts closed/);
});

test('the archived Heavenly 7 AM escaped relay is readable with its original inch quote and wind range',async()=>{
 const a=page({now:'2026-12-31T15:06:00Z'});await a.settle();
 const raw=String.raw`{\"HeavenlyConditions - 7:00 AM | MTN UPDATE: Good morning, Heavenly! Overnight we received 17\" of fresh snow! Weather at 9000: L24 H28, SW Winds 25-45 MPH, Gusts 53-70 MPH, heavy snow.\":\"\"}`;
 const cleaned=a.run('relayDisplay('+JSON.stringify(raw)+')');assert.equal(cleaned,'Heavenly Conditions - 7:00 AM | MTN UPDATE: Good morning, Heavenly! Overnight we received 17" of fresh snow! Weather at 9000: L24 H28, SW Winds 25-45 MPH, Gusts 53-70 MPH, heavy snow.');
 assert.equal(a.run('relayDisplay('+JSON.stringify(cleaned)+')'),cleaned);
});

test('Dec 31 live dashboard map excludes cached out-of-scope checkpoints; current truck-only record and unverified code have distinct labels',async()=>{
 const a=page({now});await a.settle();
 const pair=[
  {route:'SR-89',name:'Hobart Mills',direction:'North',status:'R-2',lat:39.397970,lon:-120.187730},
  {route:'SR-89',name:'Prosser Dam Road - Truckee',direction:'North',status:'R-2',lat:39.35,lon:-120.18},
  {route:'I-80',name:'Gold Ranch',direction:'West',status:'TTA',lat:39.52,lon:-120.02},
  {route:'I-80',name:'Truckee',direction:'East',status:'FUTURE-CODE',lat:39.33,lon:-120.18}
 ];
 const feed=checkpoints(now,pair);
 a.run('supplementalState.chains={data:'+JSON.stringify(feed)+'};renderSupplemental("chains",supplementalState.chains.data,tsq("#chainPoints"));renderSourceFreshness()');
 const records=JSON.parse(a.run('JSON.stringify(buildGeoRecords())')).filter(r=>r.kind==='chains');
 assert.ok(!records.some(p=>p.name.includes('Hobart Mills')));
 assert.match(a.elements.get('chainPoints').innerHTML,/Prosser Dam Road/);
 assert.doesNotMatch(a.elements.get('chainPoints').innerHTML,/Hobart Mills/);
 assert.match(a.elements.get('sourceFreshness').innerHTML,/2\/3 checkpoints current/);
 const truck=records.find(p=>p.name.includes('Gold Ranch')),unknown=records.find(p=>p.name.includes('Truckee')&&p.name.includes('I-80'));
 assert.equal(truck.vehicleOnly,true);assert.equal(truck.closure,false);assert.match(truck.label,/All truck–trailer combinations turned back · West/);
 assert.equal(unknown.known,false);assert.match(unknown.label,/Current status unknown/);
 a.run('supplementalState.chains.data.retrievedAt="2026-12-30T00:00:00Z"');
 assert.ok(JSON.parse(a.run('JSON.stringify(buildGeoRecords())')).filter(r=>r.kind==='chains').every(r=>!r.known));
});
test('Dec 31 truck code changes in recent archive are readable without asserting a general reopening',async()=>{
 const a=page({now});await a.settle();
 const e={road:'80',kind:'change',id:'truck-update',old_status:'chains',new_status:'chains',time:now,old_report:'TTSD · East · Applegate',report:'TTA · East · Applegate'};
 a.run('state.latestServerEvents=[normaliseEvent('+JSON.stringify(e)+')]');
 const html=a.run('wxRecent()');
 assert.match(html,/All truck–trailer combinations turned back · East · Applegate/);
 assert.match(html,/No longer listed \(not confirmation of clearance\) · Single-axle trucks towing doubles turned back · East · Applegate/);
 assert.doesNotMatch(html,/>TTA · /);
});

test('nearby direction-specific chain, hold and closure reports cannot hide one another in a checkpoint cluster',async()=>{
 const a=page({now});await a.settle();
 const feed=checkpoints(now,[
  {route:'US-50',name:'Meyers',direction:'West',status:'MAX',lat:38.84954,lon:-120.02548},
  {route:'US-50',name:'Meyers',direction:'West',status:'HT',lat:38.84954,lon:-120.02548},
  {route:'US-50',name:'Meyers',direction:'East',status:'R-2',lat:38.84954,lon:-120.02548},
  {route:'SR-89',name:'Meyers',direction:'South',status:'RC',lat:38.853,lon:-120.02548}
 ]);
 a.run('supplementalState.chains={data:'+JSON.stringify(feed)+'};window.pins=buildGeoRecords().filter(r=>r.kind==="chains").map((r,i)=>({...r,i,...geoXY(r.lat,r.lon)}));window.clusters=clusterGeoRoadPoints(window.pins)');
 const cs=JSON.parse(a.run('JSON.stringify(window.clusters)'));assert.equal(cs.length,1);
 assert.equal(cs[0].name,'Nearby checkpoint reports');assert.equal(cs[0].closure,true);
 assert.match(cs[0].label,/Includes current road closure · 4 current.*location and direction/);
 assert.deepEqual(cs[0].items.map(r=>r.code),['RC','HT','R-2','MAX']);
 assert.deepEqual([cs[0].x,cs[0].y],[cs[0].items[0].x,cs[0].items[0].y]);
 assert.ok(cs[0].items.some(r=>r.label.includes('Traffic held at this point · West')));
 assert.ok(cs[0].items.some(r=>r.label==='R-2 · East'));
 a.run('window.stale=clusterGeoRoadPoints(window.pins.map(r=>r.code==="RC"?{...r,known:false,color:"#586b70"}:r))');
 const stale=JSON.parse(a.run('JSON.stringify(window.stale)'))[0];assert.equal(stale.held,true);assert.equal(stale.closure,false);assert.match(stale.label,/Includes current traffic hold · 3 current · 1 older or unknown/);
 a.run('window.unknown=clusterGeoRoadPoints(window.pins.map(r=>({...r,known:false,color:"#586b70"})))');
 assert.match(a.run('window.unknown[0].label'),/No current checkpoint confirmed · 4 older or unknown/);
});

test('same-location Gold Ranch truck turnaround stays separately visible beside passenger chain controls',async()=>{
 const a=page({now});await a.settle();
 const feed=checkpoints(now,[
  {route:'I-80',name:'CA / NV Stateline - Gold Ranch',direction:'West',status:'R-2',lat:39.496752,lon:-119.997897},
  {route:'I-80',name:'CA / NV Stateline - Gold Ranch',direction:'West',status:'MAX',lat:39.496752,lon:-119.997897},
  {route:'I-80',name:'CA / NV Stateline - Gold Ranch',direction:'West',status:'TTA',lat:39.496752,lon:-119.997897}
 ]);
 a.run('supplementalState.chains={data:'+JSON.stringify(feed)+'};window.pins=buildGeoRecords().filter(r=>r.kind==="chains").map((r,i)=>({...r,i,...geoXY(r.lat,r.lon)}));window.clusters=clusterGeoRoadPoints(window.pins)');
 const cs=JSON.parse(a.run('JSON.stringify(window.clusters)'));assert.equal(cs.length,1);assert.match(cs[0].label,/Includes current R-2 · 3 current · vehicle limits also reported/);
 assert.equal(cs[0].closure,false);assert.equal(cs[0].held,false);
 assert.ok(cs[0].items.some(r=>r.label.includes('All truck–trailer combinations turned back · West')));
});
