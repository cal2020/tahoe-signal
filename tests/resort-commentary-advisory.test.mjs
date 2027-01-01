import test from 'node:test';
import assert from 'node:assert/strict';
import {parseVailForecast,fetchSnowReports} from '../worker/snow.js';
import {compareResortAdvisory} from '../worker/resort-commentary-advisory.js';
import {captureResortHour,latestResortHour} from '../worker/ski-day.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
const source='https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx';
const clock='2027-01-01T08:18:00.000Z';
const wrap=(heading='Thursday, 12/31 | 4:30 PM',wind='25–45',gust='53–70',access=true)=>'<div class="resort_commentary__body"><p><strong>'+heading+'</strong></p><p>Mother Nature delivered the goods! Heavy snowfall is expected to continue throughout the day, along with strong winds of '+wind+' mph and gusts reaching '+gust+' mph. Our mountain teams are working hard to dig out lifts and prepare the mountain for a safe day of skiing and riding. Guests should anticipate delays and challenging travel conditions. '+(access?"At this time, all roads leading to Heavenly’s base areas require chains or 4WD w/ snow tires.":'')+'</p></div>';
const parsed=(html=wrap(),at=clock)=>parseVailForecast(html,new Date(at),'heavenly');
test('direct Dec 31 Heavenly source shape captures a dated forecast and access note without inventing snowfall, road status or wind observation',()=>{
 const r=parsed();assert.equal(r.narrative,null);assert.equal(r.writtenCheck.status,'no-dated-snowfall');
 assert.deepEqual(r.advisory,{issuedAt:'2027-01-01T00:30:00.000Z',checkedAt:clock,scope:'resort-commentary',previousDay:true,forecastWind:{windMph:[25,45],gustMph:[53,70]},heavySnowExpected:true,delaysExpected:true,liftPreparation:true,baseAccessAdvisory:true});
 for(const html of [wrap('Wednesday, 12/31 | 4:30 PM'),wrap('Thursday, 12/31 | 4:30 PM').replace('resort_commentary__body','external'),'<script>'+wrap()+'</script>','<!--'+wrap()+'-->'])assert.equal(parsed(html).advisory,undefined);
 assert.equal(parsed(wrap(undefined,'45–25')).advisory.forecastWind,undefined);
 assert.equal(parsed(wrap().replace('Heavy snowfall is expected','No heavy snowfall is expected')).advisory.forecastWind,undefined);
 assert.equal(parsed(wrap().replace('require chains or 4WD','do not require chains or 4WD')).advisory.baseAccessAdvisory,undefined);
 assert.equal(parseVailForecast(wrap(),new Date(clock),'kirkwood').advisory,undefined);
});
test('resort advisory survives a failed numeric snow widget, but is never a station value',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse(clock)});
 const d=await fetchSnowReports(async url=>{if(url===source)return wrap();throw Error('unavailable')});
 const h=d.reports.find(x=>x.id==='heavenly');
 assert.equal(h.unavailable,true);assert.deepEqual(h.stations,[]);assert.equal(h.forecast.advisory.forecastWind.gustMph[1],70);
});
const first={slot:'2027-01-01T07:00:00Z',checkedAt:'2027-01-01T07:08:00Z',lifts:[]};
const next={slot:'2027-01-01T08:00:00Z',checkedAt:'2027-01-01T08:08:00Z',lifts:[]};
const row=(receipt,heading,wind,access=true)=>{
 const forecast=parsed(wrap(heading,wind,'53–70',access),receipt.checkedAt);
 return {id:'heavenly',source,issuedAt:'2026-12-31T14:48:00Z',observedAt:receipt.checkedAt,stations:[{name:'Stake',last24:'38'}],forecast,resortAdvisory:forecast.advisory,writtenCheck:forecast.writtenCheck};
};
const a=row(first,'Thursday, 12/31 | 4:30 PM','25–45');
const b=row(next,'Thursday, 12/31 | 5:30 PM','30–45',false);
test('compare publication-specific material forecast and advice changes, without inferring road reopening from absent prose',()=>{
 const c=compareResortAdvisory('heavenly',b,a,next,first,true);
 assert.equal(c.state,'published-note-differs');
 assert.deepEqual(c.changes.map(x=>[x.field,x.kind]),[['forecastWind','different-published-claim'],['baseAccessAdvisory','no-longer-stated']]);
 assert.equal(c.changes[1].to,null);
 assert.equal(compareResortAdvisory('heavenly',row(next,'Thursday, 12/31 | 4:30 PM','30–45'),a,next,first,true).state,'same-issue-dispute');
 assert.equal(compareResortAdvisory('heavenly',{...b,source:'https://example.com'},a,next,first,true).state,'current-note-unverified');
 assert.equal(compareResortAdvisory('heavenly',{...b,resortAdvisory:{...b.resortAdvisory,checkedAt:first.checkedAt}},a,next,first,true).state,'current-note-unverified');
 assert.equal(compareResortAdvisory('heavenly',a,null,next,first,true).state,'current-note-unverified');
});
test('hourly receipt and rendered note distinguish stale editorial forecast and official highway constraints',async()=>{
 const db=database(),load=r=>({reports:[r],retrievedAt:r.observedAt});
 await captureResortHour(db,()=>load(a),()=>null,Date.parse(first.checkedAt),()=>Date.parse(first.checkedAt));
 await captureResortHour(db,()=>load(b),()=>null,Date.parse(next.checkedAt),()=>Date.parse(next.checkedAt));
 const result=await latestResortHour(db,true),h=result.snow.find(r=>r.id==='heavenly');
 assert.equal(h.resortAdvisory.forecastWind.windMph[0],30);
 assert.equal(result.comparison.rows.find(r=>r.id==='heavenly').resortAdvisoryComparison.state,'published-note-differs');
 assert.equal(result.comparison.changes,0);
 const p=page({now:next.checkedAt});await p.settle();
 const html=p.run('wxHourlyResortAdvisory('+JSON.stringify(result)+',true)');
 assert.match(html,/Prior advisory/);assert.match(html,/30–45 mph · gusts 53–70 mph/);assert.match(html,/not a cancellation or clearance/);
 assert.match(html,/not measured wind/);assert.doesNotMatch(html,/R-2|R-3|road reopened/i);
 const original=p.run('resortForecastMarkup('+JSON.stringify(a)+')');
 assert.match(original,/Caltrans QuickMap/);assert.match(original,/Nevada 511/);assert.match(original,/not an official checkpoint/);assert.match(original,/no named-lift opening confirmed/);
});
test('browser retains new advisory independently of failed widget and does not call prior advisory current',async()=>{
 const p=page({now:next.checkedAt});await p.settle();
 const failed={id:'heavenly',source,unavailable:true,stations:[],forecast:b.forecast};
 const r=p.run('retainPriorSnow('+JSON.stringify(failed)+',['+JSON.stringify(a)+'])');
 assert.equal(r.forecast.advisory.forecastWind.windMph[0],30);assert.equal(r.forecastStale,true);
 const down={...failed,forecast:{writtenCheck:{status:'source-unavailable',checkedAt:next.checkedAt}}};
 const old=p.run('retainPriorSnow('+JSON.stringify(down)+',['+JSON.stringify(a)+'])');
 assert.equal(old.forecast.advisoryStale,true);
 const html=p.run('resortForecastMarkup('+JSON.stringify(old)+')');assert.match(html,/Prior advisory/);
});

test('same-publication advisory differences persist after repeat and an intervening missing hour without another change',()=>{
 const variant=row(next,'Thursday, 12/31 | 4:30 PM','30–45',false);
 const disputed=compareResortAdvisory('heavenly',variant,a,next,first,true);
 const prior={...next,comparison:{rows:[{id:'heavenly',resortAdvisoryComparison:disputed}]}};
 const later={slot:'2027-01-01T09:00:00Z',checkedAt:'2027-01-01T09:08:00Z',lifts:[]};
 const repeated=row(later,'Thursday, 12/31 | 4:30 PM','30–45',false);
 const repeat=compareResortAdvisory('heavenly',repeated,variant,later,prior,true);
 assert.equal(repeat.state,'same-issue-dispute');assert.equal(repeat.changes.length,0);
 assert.equal(repeat.retainedDispute.changes[0].field,'forecastWind');
 const afterGap=compareResortAdvisory('heavenly',repeated,null,later,next,false,[prior]);
 assert.equal(afterGap.state,'same-issue-dispute');assert.ok(afterGap.retainedDispute);
});
