import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {parseVailSnow,parsePalisadesSnow,parseRoseSnow} from '../worker/snow.js';
const now='2026-12-31T15:30:00.000Z', issue='2026-12-31T14:00:00.000Z', end='2026-12-31T14:00:00.000Z', start24='2026-12-30T14:00:00.000Z', start48='2026-12-29T14:00:00.000Z', close='2026-12-31T00:00:00.000Z';
const source='https://example.test/official-stake',method='Manual measured new snowfall';
const window=(station,key,amount,start,extra={})=>({start,end,issuedAt:issue,source,stationKey:JSON.stringify([station.name,station.elevationFt??null,station.locationsNote??null]),quantity:'new-snowfall',unit:'in',evidence:'explicit-publisher-window',method,amount,...(key==='sinceLiftsClosed'?{closureAt:start}:{}),...extra});
function report(id,values,windows=true){
 const station={name:'Base stake',elevationFt:7000,...values};
 if(windows)station.measurementWindows=Object.fromEntries(Object.entries(values).filter(([k])=>['sinceLiftsClosed','last24','last48'].includes(k)).map(([k,v])=>[k,window(station,k,v,k==='last24'?start24:k==='last48'?start48:close)]));
 return {id,source,issuedAt:issue,observedAt:now,stations:[station]};
}
const words=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const install=(p,reports)=>p.run('snowFocusFailed=false;snowSnapshot={reports:'+JSON.stringify(reports)+'}');
test('S01 original two 12-inch totals keep independent amounts, exact post-close 2 vs 10 yields 8-inch gap only with matching qualified cutoffs',async()=>{
 const p=page({now});await p.settle();const a=report('alpine',{last24:12,sinceLiftsClosed:2}),b=report('palisades',{last24:12,sinceLiftsClosed:10});install(p,[a,b]);
 const markup=p.run("snowTimingComparison([['alpine','Mountain A'],['palisades','Mountain B']])"),t=words(markup);
 assert.match(t,/Mountain A Base stake 12″ 2″/);assert.match(t,/Mountain B Base stake 12″ 10″/);assert.match(t,/Mountain B received 8″ more since closing than Mountain A · same measured period/);assert.match(t,/2\/2 cutoff-qualified/);assert.match(t,/Dec 30, 4:00 PM PT.*Dec 31, 6:00 AM PT/);
 assert.match(p.run("sixAreaTable('compare')"),/Palisades[^<]* received 8″ more since closing than Alpine Meadows/);
 for(const mutate of [
  r=>delete r.stations[0].measurementWindows,
  r=>delete r.stations[0].measurementWindows.sinceLiftsClosed.closureAt,
  r=>r.stations[0].measurementWindows.sinceLiftsClosed.method='different method',
  r=>r.stations[0].measurementWindows.sinceLiftsClosed.end='2026-12-31T13:00:00.000Z',
  r=>r.stations[0].measurementWindows.sinceLiftsClosed.amount=1,
  r=>r.stations[0].measurementWindows.sinceLiftsClosed.stationKey='different-stake',
  r=>r.stations[0].measurementWindows.sinceLiftsClosed.source='https://other.test/',
  r=>{r.stations[0].sinceLiftsClosed=null;delete r.stations[0].measurementWindows.sinceLiftsClosed},
  r=>r.previousDay=true
 ]){
  const changed=structuredClone(b);mutate(changed);install(p,[a,changed]);const html=words(p.run("snowTimingComparison([['alpine','Mountain A'],['palisades','Mountain B']])"));assert.doesNotMatch(html,/received 8″ more/);assert.match(html,/No comparable after-close ranking/);assert.match(html,/Mountain A Base stake 12″ 2″/);assert.match(html,/Mountain B Base stake (?:Prior )?12″/);
 }
 const unknown=report('palisades',{last24:12},false);install(p,[a,unknown]);
 assert.match(words(p.run("snowTimingComparison([['alpine','Mountain A'],['palisades','Mountain B']])")),/Mountain B Base stake 12″ Not published/);
});
test('S02 original nested 8/14 rolling reports remain separate; 6 disjoint only from exact compatible windows; later rolling 3 does not imply melt',async()=>{
 const p=page({now});await p.settle();const r=report('alpine',{last24:8,last48:14});install(p,[r]);
 let t=words(p.run("sixAreaTable('measured')"));assert.match(t,/8″ 14″/);assert.match(t,/6″ Calculated from nested 48h and 24h totals/);assert.doesNotMatch(t,/22″/);assert.match(t,/falling rolling total is not evidence of melt/);
 const derived=plain(p.run("snowDisjoint24(wxInfo('alpine'))"));assert.equal(derived.amount,6);assert.equal(derived.start,start48);assert.equal(derived.end,start24);
 for(const mutate of [
  r=>delete r.stations[0].measurementWindows,
  r=>r.stations[0].measurementWindows.last48.end='2026-12-31T13:00:00.000Z',
  r=>r.stations[0].measurementWindows.last48.method='Different method',
  r=>r.stations[0].measurementWindows.last48.stationKey='other',
  r=>r.stations[0].measurementWindows.last48.amount=20,
  r=>r.stations[0].measurementWindows.last48.issuedAt='2026-12-31T13:00:00.000Z',
  r=>r.stations[0].measurementWindows.last48.unit='cm',
  r=>r.stations[0].last48=5,
  r=>r.stations[0].last24='Trace',
  r=>r.stations[0].measurementErrors=['last24'],
  r=>r.sameStampRevisions=[{issuedAt:issue,stations:[{name:'Base stake',elevationFt:7000,last24:3,last48:14}]}]
 ]){
  const bad=structuredClone(r);mutate(bad);install(p,[bad]);assert.equal(p.run("snowDisjoint24(wxInfo('alpine'))"),null);assert.match(words(p.run("sixAreaTable('measured')")),/Not calculated · matched windows\/method not verified/);
 }
 const later=report('alpine',{last24:3,last48:14},false);later.issuedAt='2026-12-31T15:00:00.000Z';install(p,[later]);t=words(p.run("sixAreaTable('measured')"));assert.match(t,/3″ 14″/);assert.doesNotMatch(t,/11″|22″|5″ less|snow melted/);assert.match(t,/falling rolling total is not evidence of melt/);
 p.run("state.selectedResort='alpine';drawSnowReports(snowSnapshot)");assert.match(words(p.elements.get('snowReports').innerHTML),/Earlier 24h not calculated · common cutoff and method not verified/);
});
test('current publisher adapters never substitute a report clock for a measurement cutoff or lift close',()=>{
 const v=parseVailSnow('FR.snowReportSettings = {"HideSnowReport":false,"Show12Hr":true,"TwelveHrSnowfallLabel":"Overnight Snowfall","Show24Hr":true,"Show48Hr":true,"Show7Day":true,"BaseDepth":true,"ShowTotalSeasonSnowfall":true};\nFR.snowReportData = '+JSON.stringify({LastUpdatedText:'December 31, 2026 6:00 AM',OvernightSnowfall:{Inches:'2'},TwentyFourHourSnowfall:{Inches:'8'},FortyEightHourSnowfall:{Inches:'14'}})+';','heavenly');assert.equal(v.stations[0].measurementWindows,undefined);
 const p=parsePalisadesSnow({Resorts:[{Name:'Palisades Tahoe',SnowReport:{LastUpdate:issue,Alpine:{Name:'Alpine Base',SinceLiftsClosedIn:10,Last24HoursIn:12}}}]}).find(x=>x.id==='alpine');assert.equal(p.stations[0].measurementWindows,undefined);
 const r=parseRoseSnow('<Skirose><Updated_Time>December 31, 2026 6:00 AM</Updated_Time><New_Snow>8</New_Snow></Skirose>');assert.equal(r.stations[0].measurementWindows,undefined);assert.equal(r.stations[0].last24,null);
});
