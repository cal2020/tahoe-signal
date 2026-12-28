import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
import {parseRoseSnow} from '../worker/snow.js';
import {fetchStormBrief} from '../worker/storms.js';

const now='2026-12-28T09:31:00Z',issuedAt='2026-12-28T09:00:00Z';
const start='2026-12-28T12:00:00Z',end='2026-12-29T12:00:00Z';
const words=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const setup=async()=>{const a=page({now});await a.settle();return a};
const snap=(a,reports)=>a.run('snowFocusFailed=false;snowSnapshot={reports:'+JSON.stringify(reports)+'}');
const brief=(a,reports)=>a.run('wxState.failed=false;wxState.data='+JSON.stringify({retrievedAt:now,reports}));

test('after midnight the last dated readings remain visible across views, including the report window',async()=>{
 const a=await setup();
 snap(a,[{id:'kirkwood',issuedAt:'2026-12-27T13:36:00Z',previousDay:true,stale:true,
  stations:[{name:'Resort stake',overnight:'0',last24:'18',last48:'20',last7:'48',base:'52'}]}]);
 for(const mode of ['today','compare','measured']){
  const table=words(a.run("sixAreaTable('"+mode+"')"));
  assert.match(table,/Prior · Dec 27.*5:36 AM/);
  assert.match(table,/Resort stake 18″|Resort stake Awaiting update 18″/);
 }
 assert.match(words(a.run("sixAreaTable('measured')")),/18″ 20″ Not reported 52″ 48″/);
 assert.equal(a.run("wxMeasured(wxInfo('kirkwood'),'last24')"),'—');
 a.run("state.selectedResort='kirkwood';drawSnowReports(snowSnapshot)");
 assert.match(words(a.elements.get('snowReports').innerHTML),/PRIOR REPORT.*24h 18″/);
 const badge=a.run("geoMap.pastDays=7;geoMarkerShape({kind:'pastSnowfall',displayValue:'48″',known:true,older:true})");
 assert.match(badge,/7D PRIOR/);
 assert.doesNotMatch(badge,/7D OLD/);
});

test('a shared storm report and an undated new snow window never populate a local 24h or 7d field',async()=>{
 const a=await setup();
 const rose=parseRoseSnow('<Skirose><Updated_Time>December 27, 2026 4:28 pm</Updated_Time><New_Snow>30-32"</New_Snow><Storm_Total>30-32"</Storm_Total><Base_Depth>48-60"</Base_Depth></Skirose>');
 assert.equal(rose.stations[0].newSnow,'30-32');
 assert.equal(rose.stations[0].last24,null);
 snap(a,[rose,{id:'alpine',issuedAt,stations:[{name:'Alpine Base',last24:'15'}],combinedTotals:{storm:'39'}}]);
 assert.equal(a.run("pastSnowWindows(wxInfo('rose').station)[6].range"),null);
 assert.match(words(a.run("wxReported(wxInfo('rose'),'last24')")),/Not reported/);
 assert.match(words(a.run("wxReported(wxInfo('alpine'),'storm')")),/39″ Shared/);
 assert.match(words(a.run("wxReported(wxInfo('alpine'),'last7')")),/Not reported/);
 assert.match(words(a.run("sixAreaTable('measured')")),/New snow 30-32″ · window unspecified/);
});

test('a future alert excludes the previous storm and shows the next complete 24h without a leading dash',async()=>{
 const a=await setup();
 snap(a,[{id:'kirkwood',issuedAt,stations:[{name:'Stake',storm:'44'}]}]);
 brief(a,[{id:'kirkwood',issuedAt,event:{start:'2026-12-28T18:00:00Z',end,startVerified:true},
  next24:{inches:null},complete24:{start,end,inches:4.7}}]);
 const table=words(a.run('wxForecastTable(false)'));
 assert.match(table,/Window starts Dec 28.*10:00 AM/);
 assert.match(table,/Next full period 4.7″ Dec 28.*4:00 AM .*Dec 29.*4:00 AM PT/);
 assert.doesNotMatch(table,/44″|— Next full period/);
 a.run('wxState.data.reports[0].event.start="2026-12-28T08:00:00Z"');
 assert.match(words(a.run("wxStormReading(wxInfo('kirkwood'))")),/44″ Resort storm total/);
 a.run('wxState.failed=true');
 assert.doesNotMatch(a.run("wxStormReading(wxInfo('kirkwood'))"),/44″/);
 a.run('wxState.failed=false;wxState.data.reports[0].event.end="2026-12-28T09:30:00Z"');
 assert.doesNotMatch(a.run("wxStormReading(wxInfo('kirkwood'))"),/44″/);
});

const periods=[
 {startTime:start,endTime:'2026-12-29T00:00:00Z',detailedForecast:'New snow accumulation of less than half an inch possible.'},
 {startTime:'2026-12-29T00:00:00Z',endTime:end,detailedForecast:'New snow accumulation of 3 to 5 inches possible.'}
];
const gridData=url=>url.endsWith('/forecast')?{properties:{periods,updateTime:issuedAt,elevation:{unitCode:'wmoUnit:m',value:2616}}}:{};
test('all six resorts use their own point forecast periods even when quantitative totals are missing',async()=>{
 const a=await setup(),data=await fetchStormBrief(gridData,Date.parse(now));
 assert.equal(new Set(data.reports.map(r=>r.pointSnow.source)).size,6);
 brief(a,data.reports);
 for(const r of data.reports){
  assert.equal(r.pointSnow.source,r.source+'/forecast');
  const view=a.run("wxProjection('"+r.id+"')");
  assert.match(view,/&lt;½ in/);
  assert.match(view,/3–5 in/);
  assert.match(view,/8,583 ft/);
  assert.equal(r.complete24.inches,null);
 }
 assert.equal((a.run('wxForecastTable(false)').match(/3–5 in/g)||[]).length,6);
 a.clock.now+=16*60000;
 assert.doesNotMatch(a.run('wxForecastTable(true)'),/3–5 in/);
});

test('a failed first snow check leaves the selected mountain’s forecast usable',async()=>{
 const a=await setup();
 brief(a,[{id:'kirkwood',pointSnow:{periods,issuedAt}}]);
 a.run("state.view='mountains';state.selectedResort='kirkwood';snowFocusFailed=true;snowSnapshot=null;drawDecisionViews()");
 const report=()=>words(a.elements.get('snowReports').innerHTML);
 assert.match(report(),/Official snow report unavailable.*3–5 in/);
 a.run("state.selectedResort='heavenly';drawDecisionViews()");
 assert.match(report(),/Heavenly/);
 assert.doesNotMatch(report(),/3–5 in/);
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
  assert.equal(r.pointSnow.unavailable,true);
 }
});
