import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {parseRoseSnow,parseVailSnow,fetchSnowReports} from '../worker/snow.js';
import {pushSnapshot,pushChange} from '../worker/push.js';

const now='2026-12-28T09:31:00Z',prior='2026-12-27T14:44:00Z';
const text=s=>s.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const area=(html,id)=>text(html.split('<tbody>')[1].split('</tr>').find(r=>r.includes('data-go="resort/'+id+'"')));
async function setup(reports,at=now){
 const a=page({now:at});await a.settle();
 a.run('snowFocusFailed=false;snowSnapshot='+JSON.stringify({reports:reports.map(r=>r.unavailable?r:{observedAt:at,...r})}));
 return a;
}
test('overnight after midnight PT, the last report remains visible without implying current snowfall',async()=>{
 const a=await setup([{id:'heavenly',issuedAt:prior,stations:[{name:'Reporting stake',overnight:null,last24:'0',last48:7,base:'48–60'}]}]);
 for(const mode of ['today','compare','measured']){
  const row=area(a.run("sixAreaTable('"+mode+"')"),'heavenly');
  assert.match(row,/Last reported · Dec 27, 6:44 AM/);
  assert.match(row,/Prior 0″/);
  if(mode==='measured')assert.match(row,/Not published Prior 0″ Prior 7″ Not published Prior 48–60″/);
 }
 assert.equal(a.run("wxMeasured(wxInfo('heavenly'),'last24')"),'—');
 a.run("snowSnapshot.reports[0].issuedAt='2026-12-28T07:59:00Z'");
 assert.match(area(a.run('sixAreaTable()'),'heavenly'),/Last reported · Dec 27, 11:59 PM/);
 a.run("snowSnapshot.reports[0].issuedAt='"+now+"'");
 const updated=area(a.run("sixAreaTable('measured')"),'heavenly');
 assert.match(updated,/Not published 0″ 7″ Not published 48–60″/);
 assert.doesNotMatch(updated,/Prior/);
 a.run('snowFocusFailed=true');
 assert.match(area(a.run('sixAreaTable()'),'heavenly'),/Prior 0″/);
});
test('a missing station, missing amount and real zero remain distinct for shared resort feeds',async()=>{
 const a=await setup([{id:'alpine',unavailable:true,stations:[]},{id:'palisades',issuedAt:now,stations:[{name:'Palisades Base',sinceLiftsClosed:0,last24:null}],combinedTotals:{storm:42}}]);
 const table=a.run("sixAreaTable('measured')");
 assert.match(area(table,'alpine'),/Unavailable/);
 assert.match(area(table,'palisades'),/0″ Since close Not published/);
 assert.doesNotMatch(text(table),/42″/);
});
test('an older seven-day map marker uses its Pacific report date, not the duration as its age',async()=>{
 const a=await setup([{id:'kirkwood',issuedAt:'2026-12-28T07:00:00Z',stations:[{name:'Resort',last7:48}]}]);
 a.run("geoMap.pastDays=7;geoMap.snowDays=0;window.pin=buildGeoRecords().find(r=>r.area==='kirkwood')");
 assert.match(a.run('window.pin.label'),/48″ · Past 7 days · prior report dated Dec 27, 11:00 PM PT/);
 assert.match(text(a.run('geoMarkerShape(window.pin,1)')),/48″ Dec 27/);
 a.run('geoMap.pastDays=5');
 assert.equal(a.run("buildGeoRecords().find(r=>r.area==='kirkwood').known"),false);
});
test('outside-hours wording requires a reliable schedule, a fresh report and zero open or held lifts',async()=>{
 const a=await setup([]),r={issuedAt:now,observedAt:now,hours:'9AM - 4PM',lifts:[{status:'Closed'},{status:'Scheduled'}]};
 const lift=patch=>text(a.run("wxLiftCell('heavenly',"+JSON.stringify({...r,...patch})+")"));
 assert.match(lift({}),/0\/2 Outside operating hours/);
 assert.match(lift({hours:null,lifts:[{status:'Scheduled',openTime:'8:30 AM',closeTime:'4:00 PM'}]}),/Outside operating hours/);
 for(const patch of [{hours:null},{hours:'9 - 4'},{hours:'1 AM - 3 AM'},{failedRefresh:true},{lifts:[{status:'Open'}]},{lifts:[{status:'Hold'}]}])assert.doesNotMatch(lift(patch),/Outside operating hours/);
});
test('Rose XML leaves the rolling 24h field empty, including true zero, and keeps published ranges',t=>{
 t.mock.method(Date,'now',()=>Date.parse('2026-12-28T17:30:00Z'));
 for(const [value,expected] of [['-',null],['0','0'],['3-5"','3-5']]){
  const xml='<Skirose><Updated_Time>December 28, 2026 6:47 AM PST</Updated_Time><New_Snow>'+value+'</New_Snow><Storm_Total>30–32"</Storm_Total><Base_Depth>48-60"</Base_Depth></Skirose>';
  const s=parseRoseSnow(xml).stations[0];
  assert.equal(s.newSnow,expected);assert.equal(s.last24,null);
  assert.equal(s.storm,'30–32');assert.equal(s.base,'48-60');
 }
});
test('new and cached Rose reports keep unspecified snowfall off the past-24h map and watches identify the window',async()=>{
 const w={kind:'snow',area:'rose'};
 for(const station of [{last24:'5'},{newSnow:'5',last24:null}]){
  const r={id:'rose',issuedAt:now,observedAt:now,stations:[{name:'Resort',...station,storm:'30–32',base:'48–60'}]};
  const a=await setup([r]);
  const row=area(a.run("sixAreaTable('measured')"),'rose');
  assert.match(row,/New snow 5″ · period unspecified Not published Not published Not published 30–32″ 48–60″/);
  assert.match(text(a.run("wxEvidence(wxInfo('rose'),'Mt. Rose')")),/New snow \(period unspecified\) 5″/);
  a.run('geoMap.pastDays=1;geoMap.snowDays=0');
  assert.equal(a.run("buildGeoRecords().find(r=>r.area==='rose').known"),false);
  const snapshot=pushSnapshot(w,{snow:{reports:[r]}},Date.parse(now));
  assert.deepEqual(snapshot,{__issue:new Date(now).toISOString(),'Resort New snow (period unspecified)':'5″','Resort Storm snow':'30–32″'});
  const previous={...snapshot,__issue:new Date(Date.parse(now)-60000).toISOString(),'Resort New snow (period unspecified)':'1″'};
  assert.match(pushChange(w,previous,snapshot).body,/New snow \(period unspecified\)/);
  a.run("extraWatches=[{kind:'snow',area:'rose'}];watchCompare=(w,x)=>window.changed=x;processSnowWatches(snowSnapshot)");
  assert.deepEqual(plain(a.run('window.changed')),snapshot);
 }
});
test('forecast identifies future warning, earlier resort total, next complete grid day and Days 3–7 separately',async()=>{
 const a=await setup([{id:'rose',issuedAt:prior,stations:[{name:'Resort',storm:'30–32'}]}]);
 const w={start:'2026-12-28T18:00:00Z',end:'2026-12-29T12:00:00Z'};
 const grid={id:'rose',issuedAt:now,gridElevationFt:9416,event:{...w,startVerified:true},remaining:{...w,inches:4.7},next24:{start:now,end:'2026-12-29T09:31:00Z',inches:null},complete24:{start:'2026-12-28T12:00:00Z',end:w.end,inches:5},nextStorm:{start:'2026-12-30T12:00:00Z',end:'2027-01-04T12:00:00Z',inches:62}};
 a.run('wxState.failed=false;wxState.data='+JSON.stringify({retrievedAt:now,reports:[grid]}));
 const row=()=>area(a.run('wxForecastTable(false)'),'rose');
 assert.match(row(),/Warning has not started · starts Dec 28, 10:00 AM PT · separate resort report/);assert.match(row(),/Prior 30–32″ Resort report/);
 assert.match(area(a.run("sixAreaTable('measured')"),'rose'),/Prior 30–32″/);
 assert.match(row(),/4.7″ From warning start Dec 28, 10:00 AM – Dec 29, 4:00 AM PT/);
 assert.match(row(),/Exact 24h unavailable Dec 28, 1:31 AM – Dec 29, 1:31 AM PT Next full period 5″ Dec 28, 4:00 AM – Dec 29, 4:00 AM PT/);
 assert.match(row(),/62″ Dec 30, 4:00 AM – Jan 4, 4:00 AM PT/);
 a.run('wxState.data.reports[0].next24.inches=0');
 assert.match(row(),/0″ From check time/);assert.doesNotMatch(row(),/Next full period/);
});
const written='<h2>December 28, 2026</h2><p>Snowfall in the past 12 hours: 0 inches</p><p>Snowfall in the past 24 hours: 0 inches</p><p>Snowfall in the past 7 days: 28 inches</p>';
test('Northstar compares a dated written report and a prior widget without asserting a same-window conflict',async t=>{
 t.mock.method(Date,'now',()=>Date.parse('2026-12-28T17:30:00Z'));
 const report=parseVailSnow(written+'\nFR.snowReportSettings = {"HideSnowReport":false,"Show12Hr":true,"TwelveHrSnowfallLabel":"Overnight Snowfall","Show24Hr":true,"Show48Hr":true,"Show7Day":true,"BaseDepth":true,"ShowTotalSeasonSnowfall":true};\nFR.snowReportData = {"TwentyFourHourSnowfall":{"Inches":"20"},"LastUpdatedText":"Updated December 27, 2026 at 6:56 AM PST"};','northstar');
 const a=await setup([report],'2026-12-28T17:30:00Z');
 const row=area(a.run("sixAreaTable('measured')"),'northstar');
 assert.match(row,/Written report · Dec 28 · time unknown 12h 0″ · 24h 0″ · 7d 28″/);
 assert.match(row,/Different report dates · 24h written 0″ vs widget 20″/);
 assert.doesNotMatch(row,/Reports conflict/);
 report.writtenSnow.differences[0].reason='conflict';
 a.run('snowSnapshot.reports[0]='+JSON.stringify(report));
 assert.match(area(a.run("sixAreaTable('measured')"),'northstar'),/Reports conflict/);
});
test('Northstar retains its dated written report if the numerical widget fails',async t=>{
 t.mock.method(Date,'now',()=>Date.parse('2026-12-28T17:30:00Z'));
 const data=await fetchSnowReports(async url=>{if(url.includes('northstar'))return written;throw Error('offline')});
 const a=await setup(data.reports,'2026-12-28T17:30:00Z');
 const row=area(a.run("sixAreaTable('measured')"),'northstar');
 assert.match(row,/Snow widget unavailable Written report · Dec 28/);
 assert.match(row,/24h 0″ · 7d 28″/);
 assert.match(text(a.run("wxEvidence(wxInfo('northstar'),'Northstar')")),/Written report only/);
});
test('a fresh written report and an archived widget retain independent timestamps on a failed refresh',async()=>{
 const a=await setup([{id:'northstar',issuedAt:prior,stations:[{name:'Summit',last24:'20'}]}],'2026-12-28T17:30:00Z');
 const next={id:'northstar',unavailable:true,stations:[],writtenSnow:{reportDate:'2026-12-28',issuedAt:null,last24:'0',differences:[]}};
 await a.run("fetch=async()=>Response.json({reports:["+JSON.stringify(next)+"]});loadSnowReports(true)");
 const row=area(a.run("sixAreaTable('measured')"),'northstar');
 assert.match(row,/Last reported · Dec 27, 6:44 AM/);
 assert.match(row,/Written report · Dec 28 · time unknown 24h 0″/);
 assert.match(row,/Different report dates · 24h written 0″ vs widget 20″/);
 assert.match(row,/Prior 20″/);
});


test('Northstar date-only written forecasts stay separate from missing measurements and explicitly retain prior targets',async()=>{
 const r={id:'northstar',source:'https://www.northstarcalifornia.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',unavailable:true,stations:[],forecast:{widget:null,writtenCheck:{status:'calendar-snowfall',checkedAt:'2026-12-31T11:50Z'},narrative:{issuedAt:null,reportDate:'2026-12-30',scope:'calendar-targets',station:null,amounts:[{targetDate:'2026-12-30',period:'Overnight',snow:'10–14'},{targetDate:'2026-12-31',period:'Daytime',snow:'7–11'},{targetDate:'2027-01-01',period:'Overnight',snow:'1–2'}]}}};
 const a=await setup([r],'2026-12-31T11:50Z');
 const markup=a.run("resortForecastMarkup(snowSnapshot.reports[0])");
 assert.match(text(markup),/forecast publication time and elevation unknown.*day\/night clock boundaries not published/);
 assert.match(text(markup),/Dec 30, 2026 · Overnight · prior target date 10–14″.*Dec 31, 2026 · Daytime 7–11″.*Jan 1, 2027 · Overnight 1–2″/);
 assert.doesNotMatch(text(markup),/Published Dec|Published Jan|Published —/);
 const row=area(a.run("sixAreaTable('measured')"),'northstar');assert.doesNotMatch(row,/7–11″|10–14″/);
});


test('same-source older snow response cannot replace a newer saved report or notify a snow watch',async()=>{
 const {archiveSnowHour,withSnowHistory,compareResortHours}=await import('../worker/ski-day.js');
 const {database}=await import('./database.mjs');
 const at='2026-12-31T14:25:00Z',priorAt='2026-12-31T13:08:00Z',newIssue='2026-12-31T12:50:00Z',oldIssue='2026-12-31T11:43:00Z';
 const source='https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx';
 const newer={id:'heavenly',source,issuedAt:newIssue,observedAt:priorAt,stations:[{name:'Resort station',last24:'14'}]};
 const older={id:'heavenly',source,issuedAt:oldIssue,observedAt:at,stations:[{name:'Resort station',last24:'0'}]};
 const db=database();
 await archiveSnowHour(db,{retrievedAt:priorAt,reports:[newer]},Date.parse(priorAt));
 const feed={retrievedAt:at,reports:[older]},checked=await withSnowHistory(db,feed,Date.parse(at)),r=checked.reports[0];
 assert.equal(r.issuedAt,oldIssue);assert.equal(r.stale,true);assert.equal(r.olderResponseAt,oldIssue);assert.equal(r.newerReport.issuedAt,newIssue);
 assert.equal(pushSnapshot({kind:'snow',area:'heavenly'},{snow:checked},Date.parse(at)),null);
 const a=await setup([],at);
 const retained=plain(a.run('retainPriorSnow('+JSON.stringify(r)+',[])'));
 assert.equal(retained.issuedAt,newIssue);assert.equal(retained.observedAt,priorAt);assert.equal(retained.stations[0].last24,'14');assert.equal(retained.stale,true);assert.equal(retained.olderResponseAt,oldIssue);
 a.run('snowSnapshot='+JSON.stringify({reports:[retained]}));
 const row=area(a.run("sixAreaTable('measured')"),'heavenly');
 assert.match(row,/Last reported · Dec 31, 4:50 AM/);assert.match(row,/Prior 14″/);assert.match(row,/Feed returned an older report.*Dec 31.*3:43 AM/);
 assert.doesNotMatch(row,/Prior 0″/);
 const direct=plain(a.run('retainPriorSnow('+JSON.stringify(older)+',['+JSON.stringify(newer)+'])'));
 assert.equal(direct.issuedAt,newIssue);assert.equal(direct.stale,true);
 const alternate={...older,source:'https://example.org/alternate-official-report'};
 assert.equal((await withSnowHistory(db,{reports:[alternate]},Date.parse(at))).reports[0].newerReport,undefined);
 assert.equal(plain(a.run('retainPriorSnow('+JSON.stringify(alternate)+',['+JSON.stringify(newer)+'])')).issuedAt,oldIssue);
 const recovered={...newer,issuedAt:at,observedAt:at};
 const fresh=plain(a.run('retainPriorSnow('+JSON.stringify(recovered)+',['+JSON.stringify(retained)+'])'));
 assert.equal(fresh.olderResponseAt,undefined);assert.equal(fresh.stale,undefined);
 const comparison=compareResortHours({slot:'2026-12-31T14:00:00Z',checkedAt:at,lifts:[]},[older],{slot:'2026-12-31T13:00:00Z',checkedAt:priorAt,lifts:[]},[newer]);
 const c=comparison.rows.find(x=>x.id==='heavenly');assert.equal(c.snowComplete,false);assert.equal(c.snowChanges.length,0);assert.equal(c.snowRollback.returnedAt,oldIssue);assert.equal(comparison.state,'partial');
});

test('Storm forecast station detail displays independent overnight and since-close windows and published elevation/depth',async()=>{
 const a=await setup([{id:'kirkwood',issuedAt:now,stations:[{name:'Upper station',elevationFt:8500,overnight:'4',sinceLiftsClosed:'7',last24:'9',base:'44',summit:'61'}]}]);
 const row=text(a.run("wxEvidence(wxInfo('kirkwood'),'Kirkwood')"));
 assert.match(row,/Upper station 8500 ft Overnight 4″ Since lifts closed 7″ 24h 9″/);
 assert.match(row,/Snowpack depth 44″ Summit depth 61″/);
 const summary=area(a.run("sixAreaTable('measured')"),'kirkwood');assert.match(summary,/Upper station 8500 ft/);
});

test('resort conditions preserve actual zero, base wind provenance and report issue without inventing a weather observation time or unit',async()=>{
 const r={id:'rose',issuedAt:now,source:'https://skirose.com/feed/snow-report-xml',stations:[{name:'Official resort snow report',newSnow:'5'}],current:{temperature:0,weather:'Snowing Heavily',wind:0,windDirection:'SW'}};
 const a=await setup([r]);const weather=()=>text(a.run("wxEvidence(wxInfo('rose'),'Mt. Rose')"));
 assert.match(weather(),/Resort-reported conditions 0°F · Snowing Heavily · Base wind 0 SW \(unit not published\)/);
 assert.match(weather(),/Report issued Dec 28, 1:31 AM PT · Separate weather observation time and temperature station not published/);
 a.run("navigate('resort/rose');drawSnowReports(snowSnapshot)");assert.match(text(a.elements.get('snowReports').innerHTML),/Base wind 0 SW \(unit not published\)/);
 a.run('snowSnapshot.reports[0].issuedAt='+JSON.stringify(prior));assert.match(weather(),/Previous or unverified resort conditions.*Report issued Dec 27, 6:44 AM PT/);
 a.run('snowSnapshot.reports[0].current={temperature:"TBD",wind:"5 mph",weather:"",windDirection:"SW"}');assert.match(weather(),/Temperature not reported · Weather not reported · Base wind 5 mph SW/);assert.doesNotMatch(weather(),/TBD°F|mph SW \(unit not published\)/);
});
