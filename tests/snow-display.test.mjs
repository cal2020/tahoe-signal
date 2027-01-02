import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
import {parseRoseSnow} from '../worker/snow.js';
import {fetchStormBrief} from '../worker/storms.js';

const now='2026-12-28T09:31:00Z',issuedAt='2026-12-28T09:00:00Z';
const start='2026-12-28T12:00:00Z',end='2026-12-29T12:00:00Z';
const words=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const setup=async()=>{const a=page({now});await a.settle();return a};
const snap=(a,reports)=>a.run('snowFocusFailed=false;snowSnapshot={reports:'+JSON.stringify(reports.map(r=>r.previousDay||r.stale?r:{observedAt:new Date(a.clock.now).toISOString(),...r}))+'}');
const brief=(a,reports)=>a.run('wxState.failed=false;wxState.data='+JSON.stringify({retrievedAt:now,reports}));

test('after midnight the last dated readings remain visible across views, including the report window',async()=>{
 const a=await setup();
 snap(a,[{id:'kirkwood',issuedAt:'2026-12-27T13:36:00Z',previousDay:true,stale:true,
  stations:[{name:'Resort stake',overnight:'0',last24:'18',last48:'20',last7:'48',base:'52'}]}]);
 for(const mode of ['today','compare','measured']){
  const table=words(a.run("sixAreaTable('"+mode+"')"));
  assert.match(table,/Last reported · Dec 27.*5:36 AM/);
  assert.match(table,/Resort stake (?:Awaiting update )?Prior 18″/);
 }
 assert.match(words(a.run("sixAreaTable('measured')")),/Prior 18″ Prior 20″ Not published Prior 52″ Prior 48″/);
 assert.equal(a.run("wxMeasured(wxInfo('kirkwood'),'last24')"),'—');
 a.run("state.selectedResort='kirkwood';drawSnowReports(snowSnapshot)");
 assert.match(words(a.elements.get('snowReports').innerHTML),/PRIOR REPORT.*24h Prior 18″/);
 const badge=a.run("geoMap.pastDays=7;geoMarkerShape({kind:'pastSnowfall',displayValue:'48″',known:true,older:true,at:'2026-12-27T13:36:00Z'})");
 assert.match(badge,/Dec 27/);
 assert.doesNotMatch(badge,/7D OLD/);
});

test('a shared storm report and an undated new snow window never populate a local 24h or 7d field',async()=>{
 const a=await setup();
 const rose=parseRoseSnow('<Skirose><Updated_Time>December 27, 2026 4:28 pm</Updated_Time><New_Snow>30-32"</New_Snow><Storm_Total>30-32"</Storm_Total><Base_Depth>48-60"</Base_Depth></Skirose>');
 assert.equal(rose.stations[0].newSnow,'30-32');
 assert.equal(rose.stations[0].last24,null);
 snap(a,[rose,{id:'alpine',issuedAt,stations:[{name:'Alpine Base',last24:'15'}],combinedTotals:{storm:'39'}}]);
 assert.equal(a.run("pastSnowWindows(wxInfo('rose').station)[6].range"),null);
 assert.match(words(a.run("wxMeasured(wxInfo('rose'),'last24',true)")),/Not published/);
 assert.match(words(a.run("wxMeasured(wxInfo('alpine'),'storm',true)")),/Not published/);
 assert.match(words(a.run("wxMeasured(wxInfo('alpine'),'last7',true)")),/Not published/);
 assert.match(words(a.run("sixAreaTable('measured')")),/New snow Prior 30-32″ · period unspecified/);
});

test('independent reported snow remains visible during future, expired or missing alerts; the event match is qualified',async()=>{
 const a=await setup();
 snap(a,[{id:'kirkwood',issuedAt,stations:[{name:'Stake',storm:'44'}]}]);
 brief(a,[{id:'kirkwood',issuedAt,event:{start:'2026-12-28T18:00:00Z',end,startVerified:true},
  next24:{inches:null},complete24:{start,end,inches:4.7}}]);
 const table=words(a.run('wxForecastTable(false)'));
 assert.match(table,/Warning has not started · starts Dec 28.*10:00 AM/);
 assert.match(table,/Next full period 4.7″ Dec 28.*4:00 AM .*Dec 29.*4:00 AM PT/);
 assert.match(table,/44″ Resort report/);assert.doesNotMatch(table,/— Next full period/);
 a.run('wxState.data.reports[0].event.start="2026-12-28T08:00:00Z"');
 assert.match(words(a.run("wxStormReport(wxInfo('kirkwood'))")),/44″ Resort report/);
 a.run('wxState.failed=true');
 assert.match(words(a.run("wxStormReport(wxInfo('kirkwood'))")),/44″ Resort report.*event match unverified/);
 a.run('wxState.failed=false;wxState.data.reports[0].event.end="2026-12-28T09:30:00Z"');
 assert.match(words(a.run("wxStormReport(wxInfo('kirkwood'))")),/44″ Resort report.*event match unverified/);
});

const periods=[
 {startTime:start,endTime:'2026-12-29T00:00:00Z',detailedForecast:'New snow accumulation of less than half an inch possible.'},
 {startTime:'2026-12-29T00:00:00Z',endTime:end,detailedForecast:'New snow accumulation of 3 to 5 inches possible.'}
];
const gridData=url=>url.endsWith('/forecast')?{properties:{periods,updateTime:issuedAt,elevation:{unitCode:'wmoUnit:m',value:2616}}}:{};
test('all six resorts use their own point forecast periods even when quantitative totals are missing',async()=>{
 const a=await setup(),data=await fetchStormBrief(gridData,Date.parse(now));
 assert.equal(new Set(data.reports.map(r=>r.snowRanges.source)).size,6);
 brief(a,data.reports);
 for(const r of data.reports){
  assert.equal(r.snowRanges.source,r.source+'/forecast');
  const view=a.run("wxProjection('"+r.id+"')");
  assert.match(view,/&lt;½ in/);
  assert.match(view,/3–5″/);
  assert.match(view,/8,583 ft/);
  assert.ok(view.includes('href="'+r.pointSource.replaceAll('&','&amp;')+'">Nearby NWS forecast'));
  assert.doesNotMatch(view,/api\.weather\.gov|Compare nearby NWS point forecast/);
  assert.equal(r.complete24.inches,null);
 }
 assert.equal((a.run('wxForecastTable(false)').match(/3–5″/g)||[]).length,6);
 a.clock.now+=16*60000;
 assert.doesNotMatch(a.run('wxForecastTable(true)'),/3–5″/);
});

test('a failed first snow check leaves the selected mountain’s forecast usable',async()=>{
 const a=await setup();
 brief(a,(await fetchStormBrief(gridData,Date.parse(now))).reports.filter(r=>r.id==='kirkwood'));
 a.run("state.view='mountains';state.selectedResort='kirkwood';snowFocusFailed=true;snowSnapshot=null;drawDecisionViews()");
 const report=()=>words(a.elements.get('snowReports').innerHTML);
 assert.match(report(),/3–5″.*Snow widget unavailable/);
 a.run("state.selectedResort='heavenly';drawDecisionViews()");
 assert.match(report(),/Heavenly/);
 assert.doesNotMatch(report(),/3–5″/);
 assert.match(a.run("periodSnow({detailedForecast:'New snow accumulation of between 1.5 and 3 inches possible.'})"),/1.5–3 in/);
});

test('unavailable, stale and overlapping point periods cannot create ranges or suppress a valid grid',async()=>{
 const data=await fetchStormBrief(url=>{
  if(!url.endsWith('/forecast'))return {properties:{updateTime:issuedAt,snowfallAmount:{uom:'wmoUnit:in',values:[{validTime:start+'/PT24H',value:5}]}}};
  if(url.includes('91,62'))throw Error('No narrative');
  if(url.includes('37,80'))return {properties:{periods,updateTime:'2026-12-27T01:00:00Z'}};
  return {properties:{periods:[periods[0],periods[0]],updateTime:issuedAt}};
 },Date.parse(now));
 for(const r of data.reports){
  assert.equal(r.complete24.inches,5);
  assert.equal(r.snowRanges.unavailable,true);
 }
});

test('Dec 28 pre-warning rows retain the published zero, 48h and depth with independent station names',async()=>{
 const a=page({now:'2026-12-28T19:42:00Z'});await a.settle();
 const reports=['kirkwood','alpine','palisades'].map((id,i)=>({id,issuedAt:i?'2026-12-28T17:48:09Z':'2026-12-28T12:39:00Z',stations:[{name:['Resort reporting station','Alpine Base','Palisades Base'][i],last24:'0',last48:i?null:'18',base:['51','43','40'][i]}]}));
 snap(a,reports);
 a.run('wxState.data='+JSON.stringify({retrievedAt:'2026-12-28T19:42:00Z',reports:reports.map(({id})=>({id,event:{startVerified:true,start:'2026-12-28T18:00:00Z',end}}))}));
 for(const mode of ['today','compare','measured']){
  const rows=a.run("sixAreaTable('"+mode+"')").split('<tr>');
  for(const r of reports){
   const row=words(rows.find(t=>t.includes('data-go="resort/'+r.id+'"')));
   assert.ok(row.includes(r.stations[0].name));assert.match(row,/Before warning/);assert.match(row,/Prior 0″/);
   if(mode==='measured'){
    assert.ok(row.includes(r.stations[0].base+'″'));
    assert.match(row,r.id==='kirkwood'?/Prior 18″/:/Prior 0″ Not published/);
   }
  }
 }
});
test('cached range needs verified and identical event boundaries even when period projections remain valid',async()=>{
 const a=await setup(),r=(await fetchStormBrief(gridData,Date.parse(now))).reports[0];
 r.event={start,end,startVerified:false,currentVerified:true,expires:'2026-12-29T18:00:00Z',source:'https://api.weather.gov/alerts/urn:oid:1.2.3.4'};
 r.snowRanges.eventRange={startTime:start,endTime:end,lowInches:10,highInches:20};
 brief(a,[r]);
 const table=()=>words(a.run('wxForecastTable(false)'));
 assert.doesNotMatch(table(),/10–20″/);assert.match(table(),/3–5″/);
 a.run('wxState.data.reports[0].event.startVerified=true');
 assert.match(table(),/10–20″/);
 a.run('wxState.data.reports[0].event.currentVerified=false');assert.doesNotMatch(table(),/10–20″/);assert.match(table(),/3–5″/);
 a.run('wxState.data.reports[0].event.currentVerified=true');
 a.run("wxState.data.reports[0].event.end='2026-12-29T14:00:00Z'");
 assert.doesNotMatch(table(),/10–20″/);
});
test('a secondary lift headline cannot turn Heavenly holds into running lifts, or override Northstar inventory',async()=>{
 const a=await setup();
 const r={lifts:[...Array(11).fill({status:'Open'}),...Array(11).fill({status:'Hold'}),...Array(5).fill({status:'Closed'})],issuedAt,observedAt:now,terrain:{open:95,total:113},publishedSummary:{lifts:{open:22,total:27},matchesOpenPlusHolds:true}};
 a.run('liftView.reports.heavenly='+JSON.stringify(r));
 const html=words(a.run("wxLiftCell('heavenly',liftView.reports.heavenly)"));
 assert.match(html,/11\/27 11 held/);assert.match(html,/Counts differ.*time unknown.*22\/27 lifts.*excluded from the running count/);
 snap(a,[{id:'northstar',writtenSnow:{reportDate:'2026-12-28',operations:{lifts:{open:15,total:20},trails:{open:94,total:100}}}}]);
 const north={lifts:[...Array(13).fill({status:'Open'}),...Array(6).fill({status:'Closed'})],issuedAt,observedAt:now,terrain:{open:91,total:105}};
 assert.match(words(a.run("wxLiftCell('northstar',"+JSON.stringify(north)+")")),/13\/19.*Provisional report.*15\/20 lifts, 94\/100 trails/);
});

test('mid-station service counts for operating lifts without promising access to upper terrain',async()=>{
 const a=await setup();
 const r={lifts:[{id:'990',name:'Treeline Cirque',status:'Open',rawStatus:'Open to Mid-Station Only'},
  {id:'993',name:'Kangaroo',status:'Open',rawStatus:'Windy Conditions'}],issuedAt,observedAt:now};
 a.run('liftView.reports.alpine='+JSON.stringify(r));
 assert.match(words(a.run("wxLiftCell('alpine',liftView.reports.alpine)")),/2\/2.*1 partial/);
 const zones=a.run("accessFrom('alpine','alpine',liftView.reports).zones");
 assert.equal(zones.find(x=>x.node==='sherwood').kind,'unsure');
});

test('alert feed outage retains independently dated 24h and unwindowed new snow without pretending they are storm totals',async()=>{
 const a=await setup();
 snap(a,[{id:'heavenly',issuedAt,stations:[{name:'Resort stake',last24:'17'}]},{id:'rose',issuedAt,stations:[{name:'Resort',newSnow:'26–28'}]}]);
 brief(a,[{id:'heavenly',issuedAt,alertsUnavailable:true},{id:'rose',issuedAt,alertsUnavailable:true}]);
 const heavenly=words(a.run("wxStormReport(wxInfo('heavenly'))")),rose=words(a.run("wxStormReport(wxInfo('rose'))"));
 assert.match(heavenly,/Storm total unavailable Resort stake Resort report.*Separate 24h report.*17″.*NWS alerts unavailable/);
 assert.match(rose,/Storm total unavailable.*New snow · period unspecified.*26–28″.*NWS alerts unavailable/);
});


test('storm scorecard retains each published snowfall window even when storm total exists',async()=>{
 const a=await setup();
 snap(a,[{id:'kirkwood',issuedAt,stations:[{name:'Named stake',elevationFt:8000,storm:'44',last24:'17',last48:'Trace',overnight:'0',sinceLiftsClosed:'<0.5',newSnow:'26–28'}]}]);
 brief(a,[{id:'kirkwood',issuedAt,alertsUnavailable:true}]);
 const html=a.run("wxStormReport(wxInfo('kirkwood'))"),report=words(html);
 assert.match(report,/44″ Resort report.*Named stake 8000 ft measurement station/);
 assert.match(report,/Separate 24h report 17″ Separate 48h report Trace Overnight 0″ Since lifts closed &lt;0.5″ New snow · period unspecified 26–28″/);
 assert.match(report,/NWS alerts unavailable/);
 assert.equal((html.match(/class="wx-snow-window"/g)||[]).length,5);
 assert.doesNotMatch(report,/Since close/);
});
test('storm scorecard keeps disputed, invalid and missing amounts distinct and does not assign unwindowed snow to 24h',async()=>{
 const a=await setup();
 snap(a,[{id:'rose',issuedAt,stations:[{name:'Resort',storm:'53–58',last48:'Disputed',overnight:'invalid',newSnow:'26–28'}]}]);
 brief(a,[{id:'rose',issuedAt,alertsUnavailable:true}]);
 const report=words(a.run("wxStormReport(wxInfo('rose'))"));
 assert.match(report,/53–58″ Resort report.*Separate 24h report Not published Separate 48h report Disputed Overnight Invalid measurement · unverified New snow · period unspecified 26–28″/);
 assert.doesNotMatch(report,/Since lifts closed/);
 a.run("snowSnapshot.reports[0].issuedAt=null");
 const unverified=words(a.run("wxStormReport(wxInfo('rose'))"));
 assert.match(unverified,/Resort storm report unavailable/);
 assert.doesNotMatch(unverified,/53–58″|26–28″/);
});


test('scorecard links the exact official report and exposes other stations with independent snowpack depth',async()=>{
 const a=await setup();
 const source='https://www.palisadestahoe.com/mountain-information/mountain-report';
 snap(a,[{id:'alpine',source,issuedAt,stations:[
  {name:'Alpine Base',elevationFt:6950,last24:'7',base:'48'},
  {name:'Alpine Upper',elevationFt:8500,last24:'16',base:'68',summit:'72'}
 ],combinedTotals:{storm:'39'}},
 {id:'palisades',source,issuedAt,stations:[{name:'Palisades Base',last24:'9',base:'45'}]}]);
 brief(a,[{id:'alpine',issuedAt,alertsUnavailable:true},{id:'palisades',issuedAt,alertsUnavailable:true}]);
 const html=a.run("wxStormReport(wxInfo('alpine'))"), report=words(html);
 assert.match(html,/class="wx-extra-stations"/);
 assert.match(report,/Alpine Base 6950 ft measurement station.*Separate 24h report 7″ Snowpack depth 48″ Snow on the ground, not new snowfall/);
 assert.match(report,/1 other reporting station · snow &amp; depth.*Alpine Upper 8500 ft measurement station.*Separate 24h report 16″ Snowpack depth 68″ Summit depth 72″ Snow on the ground, not new snowfall/);
 assert.match(html,/href="https:\/\/www.palisadestahoe.com\/mountain-information\/mountain-report">Official snow report/);
 assert.doesNotMatch(report,/39″|Palisades Base/);
 const p=words(a.run("wxStormReport(wxInfo('palisades'))"));
 assert.doesNotMatch(p,/Alpine|other reporting station/);
 assert.match(p,/Separate 24h report 9″ Snowpack depth 45″/);
 a.run("snowSnapshot.reports[0].issuedAt=null");
 const unavailable=words(a.run("wxStormReport(wxInfo('alpine'))"));
 assert.doesNotMatch(unavailable,/16″|68″|48″|7″/);
 assert.match(unavailable,/Official snow report/);
});
