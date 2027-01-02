import test from 'node:test';import assert from 'node:assert/strict';import {parseVailSnow,parsePalisadesSnow,parseRoseSnow} from '../worker/snow.js';
test('official Epic snow numbers retain true zero, unknown and timestamp',()=>{const p=parseVailSnow('FR.snowReportSettings = {"UseSummitSnowReadings":true,"HideSnowReport":false,"Show12Hr":true,"TwelveHrSnowfallLabel":"Overnight Snowfall","Show24Hr":true,"Show48Hr":true,"Show7Day":true,"BaseDepth":true,"ShowTotalSeasonSnowfall":true};\nFR.snowReportData = {"TwentyFourHourSnowfall":{"Inches":"0"},"BaseDepth":{"Inches":"29"},"LastUpdatedText":"Updated December 18, 2026 at 6:43 AM PST"};','northstar');assert.equal(p.stations[0].last24,'0');assert.equal(p.stations[0].base,'29');assert.equal(p.stations[0].last48,null);assert.equal(p.issuedAt,'2026-12-18T14:43:00.000Z')});
test('Palisades and Alpine measurements stay separate at each elevation',()=>{const data={Resorts:[{Name:'Palisades Tahoe',SnowReport:{LastUpdate:'2026-12-20T19:02:33-0800',BaseArea:{Name:'Palisades Base, el. 6200',Last24HoursIn:'1',BaseIn:'19'},Station4:{Name:'Alpine Base, el. 6950',Last24HoursIn:'2',BaseIn:'22'}}}]};const a=parsePalisadesSnow(data);assert.equal(a[0].stations[0].last24,'1');assert.equal(a[1].stations[0].last24,'2');assert.equal(a[1].stations[0].base,'22')});
test('Mt Rose XML distinguishes unknown snowfall from true zero and captures published lift and parking',()=>{const p=parseRoseSnow('<Skirose><Updated_Time>December 20, 2026 5:14 pm</Updated_Time><Snow_Total><New_Snow>-</New_Snow><Base_Depth>32-44"</Base_Depth><Storm_Total>0</Storm_Total></Snow_Total><Lift_Status><Northwest_Express>SCHED 9:00 AM</Northwest_Express></Lift_Status><Parking><Main_Lot_Parking>Open</Main_Lot_Parking></Parking></Skirose>');assert.equal(p.issuedAt,'2026-12-21T01:14:00.000Z');assert.equal(p.stations[0].last24,null);assert.equal(p.stations[0].storm,'0');assert.equal(p.stations[0].base,'32-44');assert.deepEqual(p.lifts,[{name:'Northwest Express',status:'SCHED 9:00 AM'}]);assert.equal(p.parking[0].status,'Open')});
test('parking address alone does not count as current access-road information',async()=>{
 const {readFileSync}=await import('node:fs'),vm=await import('node:vm');
 const html=readFileSync('app.html','utf8'),f=html.split('\n').find(l=>l.startsWith('function categoryReport'));
 const c=vm.createContext({esc:String,dateTime:String,Date});vm.runInContext(html.slice(html.indexOf('function resortAccessRelevant('),html.indexOf('function categoryReport('))+'\n'+f,c);
 c.feed={latestAccess:{text:'Parking reservations at 175 Hwy 50. Lot is open.'}};
 assert.match(vm.runInContext("categoryReport(feed,'access')",c),/resort-road access is unknown/);
 c.feed={latestAccess:{text:'Parking is open. Chain controls required on Highway 50.'}};
 assert.match(vm.runInContext("categoryReport(feed,'access')",c),/Chain controls required/);
});
test('resort published forecast and narrative do not replace stale official snowfall',async()=>{
 const {parseVailForecast}=await import('../worker/snow.js');
 const html='<div class="c78 resort_commentary__body"><h2>Sunday, December 20<sup>th</sup> at 3:30 PM</h2><p>Expect overnight 5 to 9 inches of snow.</p><p>Monday: Expect another 1 to 3 inches.</p></div>\nFR.forecasts = [{"CurrentUpdated":null,"LastCached":"0001-01-01T00:00:00","ForecastData":[{"Date":"2026-12-21T08:00:00Z","SnowFallDayStandard":"4-8","SnowFallNightStandard":"0"}]}];\nFR.locations = [{"ElevationStandard":"8536"}];';
 const f=parseVailForecast(html,new Date('2026-12-21T13:00:00Z'));
 assert.equal(f.widget.days[0].snowDay,'4-8');assert.equal(f.widget.issuedAt,null);assert.equal(f.widget.elevation,'8536');
 assert.equal(f.narrative.issuedAt,'2026-12-20T23:30:00.000Z');assert.deepEqual(f.narrative.amounts,[{period:'Overnight',snow:'5–9',targetDate:'2026-12-20'},{period:'Monday',snow:'1–3',targetDate:'2026-12-21'}]);
});
test('independent official narrative survives a missing numeric widget',async()=>{
 const {fetchSnowReports}=await import('../worker/snow.js');
 const html='<div class="resort_commentary__body"><h2>Wednesday, December 30 at 3:30 PM</h2><p>Expect overnight 5 to 9 inches of snow.</p></div>';
 const feed=await fetchSnowReports(async url=>{if(url.includes('skiheavenly.com'))return html;throw Error('unavailable')});
 const h=feed.reports.find(r=>r.id==='heavenly');
 assert.equal(h.unavailable,true);assert.equal(h.stations.length,0);assert.equal(h.forecast.narrative.amounts[0].snow,'5–9');
});

test('missing Alpine stake does not erase Olympic Valley snow and vice versa',()=>{for(const id of ['palisades','alpine']){const data={Resorts:[{Name:'Palisades Tahoe',SnowReport:{LastUpdate:'2026-12-20T19:02:33-0800',Station:{Name:(id==='alpine'?'Alpine':'Palisades')+' Base',Last24HoursIn:'7'}}}]};const reports=parsePalisadesSnow(data);assert.equal(reports.find(r=>r.id===id).stations[0].last24,'7');assert.equal(reports.find(r=>r.id!==id).unavailable,true)}});

test('Mt Rose written page and XML are independently dated, preserve the unspecified snow window and surface source disputes',async t=>{
 // The actual production history window is 48h. Test the dated source
 // disagreement within that window, not relative to the CI runner's date.
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-31T03:06:00Z')});
 const {parseRosePageSnow,fetchSnowReports}=await import('../worker/snow.js');
 const {withSnowHistory}=await import('../worker/ski-day.js'),{database}=await import('./database.mjs'),{page}=await import('./page-harness.mjs');
 const card=(storm,date='December 30, 2026 7:04 pm')=>'<div class="weather-card summary-stat">'+[['TBD','New Snow'],[storm,'Storm Total'],['48-60&quot;','Base Depth'],['125-150&quot;','Season Total']].map(([v,k])=>'<div><h2 class="stat">'+v+'</h2><p class="subtitle">'+k+'</p></div>').join('')+'</div><div class="weather-updated">Updated: '+date+'</div>';
 const xml='<Skirose><Updated_Time>December 30, 2026 7:04 pm</Updated_Time><New_Snow>TBD</New_Snow><Storm_Total>30-32</Storm_Total><Base_Depth>48-60</Base_Depth><Season_Total>125-150</Season_Total></Skirose>';
 const r=parseRosePageSnow(card('TBD'));
 assert.equal(r.issuedAt,'2026-12-31T03:04:00.000Z');assert.equal(r.stations[0].storm,null);assert.equal(r.stations[0].last24,null);
 assert.throws(()=>parseRosePageSnow(card('30-32')+card('40-42')));
 const get=async (page,feed=xml)=>fetchSnowReports(async url=>{
  if(url==='https://skirose.com/snow-report/'&&page)return page;
  if(url.includes('snow-report-xml')&&feed)return feed;
  throw Error('unavailable');
 });
 let d=await get(card('32-34')),rose=d.reports.find(r=>r.id==='rose');
 assert.equal(rose.source,'https://skirose.com/feed/snow-report-xml');assert.equal(rose.sameStampRevisions[0].stations[0].storm,'32-34');
 const db=database();d=await withSnowHistory(db,d);rose=d.reports.find(r=>r.id==='rose');
 assert.equal(rose.sameStampRevisions[0].alternateSource,true);
 assert.equal(rose.officialSnowSources.length,2);
 const app=page({now:d.retrievedAt});await app.settle();app.run('snowSnapshot='+JSON.stringify(d)+';snowFocusFailed=false');
 assert.match(app.run('writtenSnowMarkup('+JSON.stringify(rose)+')'),/alternate official 32[-–]34″ vs selected report 30[-–]32″.*Official resort snow page/s);
 assert.match(app.run('snowRevisionFacts('+JSON.stringify(rose)+')')[0].field,/storm/);
 const duplicate={...rose,sameStampRevisions:[...rose.sameStampRevisions,{...rose.sameStampRevisions[0],alternateSource:false,source:rose.source}]};
 assert.equal(app.run('snowRevisionFacts('+JSON.stringify(duplicate)+')').filter(d=>d.field==='storm').length,1);
 const fallback=(await get(card('32-34'),null)).reports.find(r=>r.id==='rose');
 assert.equal(fallback.source,'https://skirose.com/snow-report/');assert.equal(fallback.stations[0].storm,'32-34');assert.equal(fallback.stations[0].last24,null);
 const newer=(await get(card('TBD','December 30, 2026 7:05 pm'))).reports.find(r=>r.id==='rose');
 assert.equal(newer.stations[0].storm,null);assert.equal(newer.previousReport.stations[0].storm,'30-32');
});

test('written forecast check identifies stale target date, empty and missing commentary without inventing issue times or snowfall',async()=>{
 const {parseVailForecast}=await import('../worker/snow.js'),now=new Date('2026-12-31T09:00:00Z');
 const target='<div class="resort_commentary__body"><div><p>Forecast for tomorrow--Heavenly Sunday 12/27/2026</p><p>Plenty of new snow! Sunny and light winds.</p></div></div>';
 const report=parseVailForecast(target,now);
 assert.equal(report.narrative,null);
 assert.deepEqual(report.writtenCheck,{checkedAt:now.toISOString(),status:'target-date',targetDate:'2026-12-27',previousPeriod:true});
 assert.equal(parseVailForecast('<div class="resort_commentary__body"></div>',now).writtenCheck.status,'empty');
 assert.equal(parseVailForecast('<p>Expect 20 to 30 inches tonight</p>',now).writtenCheck.status,'section-unverified');
 assert.equal(parseVailForecast('<div class="resort_commentary__body"><p>December 30, 2026 Snowfall in the past 24 hours: 23 inches.</p></div>',now).writtenCheck.status,'no-dated-snowfall');
 const nested='<div class="resort_commentary__body"><div><p><strong>Wednesday, December 30 at 3:30 PM</strong></p></div><p>Expect overnight 5 to 9 inches.</p></div>';
 assert.equal(parseVailForecast(nested,now).narrative.issuedAt,'2026-12-30T23:30:00.000Z');
 assert.equal(parseVailForecast(nested,now).narrative.amounts[0].snow,'5–9');
 const {page}=await import('./page-harness.mjs'),a=page({now:now.toISOString()});await a.settle();
 const old={id:'heavenly',source:'https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',issuedAt:'2026-12-30T14:50:00Z',stations:[{name:'Resort reporting station',last24:'14'}]};
 const latest={id:'heavenly',source:old.source,unavailable:true,forecast:report,stations:[]};
 const joined=a.run('retainPriorSnow('+JSON.stringify(latest)+',['+JSON.stringify(old)+'])');
 assert.equal(joined.forecast.writtenCheck.targetDate,'2026-12-27');
 assert.match(a.run('resortForecastMarkup('+JSON.stringify(joined)+')'),/Forecast for Dec 27.*publication time unknown.*Previous period; not a current forecast/);
 assert.doesNotMatch(a.run('resortForecastMarkup('+JSON.stringify(joined)+')'),/Published Dec 27/);
});


test('Vail editorial forecast captures suffix targets and shared inch units without inventing issue date',async()=>{
 const {parseVailForecast}=await import('../worker/snow.js'),now=new Date('2026-12-21T13:00:00Z');
 const wrap=(heading,paragraph)=>'<div class="resort_commentary__body"><h2>'+heading+'</h2><p>'+paragraph+'</p></div>';
 const text='Expect 5–9 inches overnight and another 1–3 Monday.';
 const parsed=parseVailForecast(wrap('Sunday, December 20 at 3:30 PM',text),now);
 assert.deepEqual(parsed.narrative.amounts,[{period:'Overnight',snow:'5–9',targetDate:'2026-12-20'},{period:'Monday',snow:'1–3',targetDate:'2026-12-21'}]);
 assert.equal(parseVailForecast(wrap('Monday, December 20 at 3:30 PM',text),now).narrative,null);
 assert.equal(parseVailForecast(wrap('Monday, December 21 at 3:30 PM',text),now).narrative,null);
 assert.equal(parseVailForecast(wrap('Sunday, December 20 at 3:30 PM','We measured 5–9 inches overnight.'),now).narrative,null);
 const windy=parseVailForecast(wrap('Sunday, December 20 at 3:30 PM','Expect 5–9 inches overnight and another 1–3 mph Monday.'),now);
 assert.equal(windy.narrative.amounts.length,1);
 const multi=parseVailForecast(wrap('Sunday, December 20 at 3:30 PM','Monday: Expect 2–4 inches overnight.'),now);
 assert.deepEqual(multi.narrative.amounts,[{period:'Monday overnight',snow:'2–4',targetDate:'2026-12-21'}]);
 assert.equal(parseVailForecast(wrap('Sunday, December 20 at 3:30 PM','Expect 1–2 inches overnight.</p><h2>Saturday, December 19 at 3:30 PM</h2><p>Expect 5–6 inches overnight.'),now).narrative,null);
 const rollover=parseVailForecast(wrap('Thursday, December 31 at 3:30 PM','Friday: Expect 1 to 3 inches.'),new Date('2027-01-01T15:00:00Z'));
 assert.equal(rollover.narrative.issuedAt,'2026-12-31T23:30:00.000Z');assert.equal(rollover.narrative.amounts[0].targetDate,'2027-01-01');
});

test('Vail widget calendar targets, update, cache and retrieval clocks stay independent',async()=>{
 const {parseVailForecast}=await import('../worker/snow.js'),now=new Date('2026-12-31T12:00:00Z');
 const widget={CurrentUpdated:'2026-12-31T02:00:00-08:00',LastCached:'2026-12-31T10:04:00Z',ForecastData:['2026-12-31','2027-01-01T00:00:00','2027-01-02T08:00:00Z','2027-02-30','2027-01-03T12:00:00'].map(Date=>({Date,SnowFallDayStandard:'5-9',SnowFallNightStandard:'0'}))};
 const data=parseVailForecast('FR.forecasts = '+JSON.stringify([widget])+';',now).widget;
 assert.deepEqual(data.days.map(d=>d.targetDate),['2026-12-31','2027-01-01','2027-01-02']);
 assert.equal(data.issuedAt,null);assert.equal(data.sourceUpdatedAt,'2026-12-31T10:00:00.000Z');assert.equal(data.sourceCachedAt,'2026-12-31T10:04:00.000Z');assert.equal(data.observedAt,now.toISOString());
 widget.CurrentUpdated='2026-12-31T02:00:00';assert.equal(parseVailForecast('FR.forecasts = '+JSON.stringify([widget])+';',now).widget.sourceUpdatedAt,null);
 const {page}=await import('./page-harness.mjs'),a=page({now:now.toISOString()});await a.settle();
 const html=a.run('resortForecastMarkup('+JSON.stringify({forecast:{widget:data}})+')');
 assert.match(html,/Widget forecast issuance time unverified.*Source updated Dec 31.*Source cached Dec 31/);
 assert.match(html,/Thu, Dec 31.*Fri, Jan 1.*Sat, Jan 2/);assert.doesNotMatch(html,/Wed, Dec 30/);
});

test('source snow issue clocks require a real date and an unambiguous local clock; invalid ranges stay unknown',async()=>{
 const {snowTime,parseVailSnow,parseRoseSnow}=await import('../worker/snow.js');
 assert.equal(snowTime('Updated December 31, 2026 at 6:25 AM PST'),'2026-12-31T14:25:00.000Z');
 assert.equal(snowTime('2026-12-30T07:14:16-0800'),'2026-12-30T15:14:16.000Z');
 assert.equal(snowTime('December 30, 2026 7:04 pm'),'2026-12-31T03:04:00.000Z');
 assert.equal(snowTime('March 8, 2026 3:15 AM'),'2026-03-08T10:15:00.000Z');
 assert.equal(snowTime('March 8, 2026 2:15 AM'),null);
 assert.equal(snowTime('November 1, 2026 1:15 AM'),null);
 assert.equal(snowTime('November 1, 2026 1:15 AM PST'),'2026-11-01T09:15:00.000Z');
 assert.equal(snowTime('November 1, 2026 1:15 AM PDT'),'2026-11-01T08:15:00.000Z');
 assert.equal(snowTime('February 30, 2026 6:00 AM'),null);
 assert.equal(snowTime('December 31, 2026'),null);
 assert.equal(snowTime('2026-12-31T24:00:00Z'),null);
 const html='FR.snowReportSettings = {"HideSnowReport":false,"Show12Hr":true,"TwelveHrSnowfallLabel":"Overnight Snowfall","Show24Hr":true,"Show48Hr":true,"Show7Day":true,"BaseDepth":true,"ShowTotalSeasonSnowfall":true};\nFR.snowReportData = {"TwentyFourHourSnowfall":{"Inches":"12-4"},"OvernightSnowfall":{"Inches":"0"},"LastUpdatedText":"Updated December 31, 2026 at 5:23 AM PST"};';
 assert.equal(parseVailSnow(html,'kirkwood').stations[0].last24,null);
 assert.equal(parseVailSnow(html,'kirkwood').stations[0].overnight,'0');
 const r=parseRoseSnow('<Skirose><Updated_Time>December 30, 2026 7:04 pm</Updated_Time><Storm_Total>32–30</Storm_Total><Base_Depth>48-60</Base_Depth></Skirose>');
 assert.equal(r.stations[0].storm,null);assert.equal(r.stations[0].base,'48-60');
});

test('explicitly hidden report is not exposed as a measured current zero and preserves separate forecast check',async()=>{
 const {fetchSnowReports}=await import('../worker/snow.js');
 const hidden='FR.snowReportSettings = {"HideSnowReport":true};\nFR.snowReportData = {"LastUpdatedText":"Updated December 31, 2026 at 5:23 AM PST","TwentyFourHourSnowfall":{"Inches":"0"}};';
 assert.throws(()=>parseVailSnow(hidden,'kirkwood'),/hidden/);
 const r=await fetchSnowReports(async url=>{if(url.includes('kirkwood.com'))return hidden;throw Error('unavailable')});
 const k=r.reports.find(x=>x.id==='kirkwood');assert.equal(k.unavailable,true);assert.deepEqual(k.stations,[]);assert.ok(k.forecast.writtenCheck);
});
test('leading decimal and inch mark remain valid measured numbers; unbounded numeric placeholders do not',()=>{
 const r=parseVailSnow('FR.snowReportSettings = {"HideSnowReport":false,"Show12Hr":true,"TwelveHrSnowfallLabel":"Overnight Snowfall","Show24Hr":true,"Show48Hr":true,"Show7Day":true,"BaseDepth":true,"ShowTotalSeasonSnowfall":true};\nFR.snowReportData = {"LastUpdatedText":"Updated December 31, 2026 at 5:23 AM PST","OvernightSnowfall":{"Inches":".5″"},"TwentyFourHourSnowfall":{"Inches":".5–.75"},"FortyEightHourSnowfall":{"Inches":"<0.5"}};','kirkwood');
 assert.equal(r.stations[0].overnight,'0.5');assert.equal(r.stations[0].last24,'0.5–0.75');assert.equal(r.stations[0].last48,'<0.5');
});

test('Mt. Rose alternate page fetch retries transport only, reports dated-check failure explicitly and prevents complete hourly snow coverage',async()=>{
 const {fetchSnowReports}=await import('../worker/snow.js'),{captureResortHour}=await import('../worker/ski-day.js'),{database}=await import('./database.mjs'),{page}=await import('./page-harness.mjs');
 const now=Date.now(),date=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',month:'long',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true}).format(new Date(now)).replace(' at ',' ').replace(/, (?=\d{1,2}:)/,' ');
 const xml='<Skirose><Updated_Time>'+date+'</Updated_Time><New_Snow>26-28</New_Snow><Storm_Total>53-58</Storm_Total><Base_Depth>64-80</Base_Depth><Season_Total>125-150</Season_Total></Skirose>';
 const html='<div class="weather-card summary-stat">'+[['26-28','New Snow'],['53-58','Storm Total'],['64-80','Base Depth'],['125-150','Season Total']].map(([v,k])=>'<div><h2 class="stat">'+v+'</h2><p class="subtitle">'+k+'</p></div>').join('')+'</div><div class="weather-updated">Updated: '+date+'</div>';
 let attempts=0;
 const source=mode=>fetchSnowReports(async url=>{
  if(url==='https://skirose.com/feed/snow-report-xml')return xml;
  if(url==='https://skirose.com/snow-report/'){
   attempts++;
   if(mode==='invalid')return '<html>No dated report</html>';
   if(mode==='403')throw Error('Source returned 403');
   if(attempts===1||mode==='failed')throw new DOMException('Connection did not complete','TimeoutError');
   return html;
  }
  throw Error('not included in fixture');
 });
 const recovered=await source('recover'),r=recovered.reports.at(-1);
 assert.equal(attempts,2);assert.equal(r.officialSnowSources[1].attempts,2);assert.equal(r.officialSnowSources[1].unavailable,false);
 assert.ok(r.officialSnowSources[1].checkedAt&&r.officialSnowSources[1].observedAt);
 attempts=0;const invalid=await source('invalid');assert.equal(attempts,1);assert.equal(invalid.reports.at(-1).officialSnowSources[1].reason,'dated-report-unverified');
 attempts=0;const denied=await source('403');assert.equal(attempts,1);assert.equal(denied.reports.at(-1).officialSnowSources[1].httpStatus,403);
 attempts=0;const failed=await source('failed'),latest=failed.reports.at(-1);
 assert.equal(attempts,2);assert.equal(latest.stations[0].newSnow,'26-28');assert.equal(latest.stations[0].last24,null);
 assert.equal(latest.officialSnowSources[1].reason,'source-unavailable');assert.equal(latest.officialSnowSources[1].transportFailure,'timeout');
 assert.ok(latest.officialSnowSources[1].checkedAt);assert.equal(latest.officialSnowSources[1].issuedAt,null);
 const checked=Date.parse(failed.retrievedAt),slot=Math.floor(checked/3600000)*3600000+7*60000;
 const h=await captureResortHour(database(),()=>failed,()=>null,slot,()=>checked),rose=h.snow.at(-1);
 assert.equal(rose.state,'reported');assert.equal(rose.alternateSnowIncomplete,true);assert.equal(rose.officialSnowChecks[1].state,'unavailable');assert.equal(rose.officialSnowChecks[1].transportFailure,'timeout');assert.equal(rose.officialSnowChecks[1].attempts,2);
 const ui=page({now:failed.retrievedAt});await ui.settle();
 ui.run('state.latestError=false;state.latestHourly='+JSON.stringify(h));
 assert.match(ui.run('wxHourlyReceipt()'),/snow 0\/6.*Alternate official snow check incomplete.*Resort snow page.*unavailable.*Timed out.*2 attempts.*checked/s);
 assert.match(ui.run('writtenSnowMarkup('+JSON.stringify(latest)+')'),/Official resort snow page.*Unavailable.*checked/s);
});

test('equivalent Mt. Rose XML and web snow values agree despite field order and formatting',async()=>{
 const {fetchSnowReports}=await import('../worker/snow.js');
 const xml='<Skirose><Updated_Time>December 31, 2026 11:42 am</Updated_Time><New_Snow>26-28</New_Snow><Storm_Total>53-58</Storm_Total><Base_Depth>64-80</Base_Depth><Season_Total>178-208</Season_Total></Skirose>';
 const html='<div class="weather-card summary-stat">'+[['26.0–28.0','New Snow'],['53 – 58','Storm Total'],['64-80','Base Depth'],['178-208','Season Total']].map(([v,k])=>'<div><h2 class="stat">'+v+'</h2><p class="subtitle">'+k+'</p></div>').join('')+'</div><div class="weather-updated">Updated: December 31, 2026 11:42 am</div>';
 const r=(await fetchSnowReports(async url=>{if(url.includes('snow-report-xml'))return xml;if(url==='https://skirose.com/snow-report/')return html;throw Error('unavailable')})).reports.find(r=>r.id==='rose');
 assert.equal(r.officialSnowSources.length,2);assert.equal(r.sameStampRevisions,undefined);
 assert.equal(r.officialSnowSources[1].stations[0].newSnow,'26.0–28.0','keep raw published representation');
});
