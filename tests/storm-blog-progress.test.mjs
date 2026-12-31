import test from 'node:test';
import assert from 'node:assert/strict';
import {palisadesWeatherRSS,palisadesOperationsForecastRSS,stormSources} from '../worker/storms.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2026-12-31T06:00:00Z');
const item=(category,slug,issue,body)=>`<item><title>Update</title><link>https://blog.palisadestahoe.com/${category}/${slug}/</link><pubDate>${issue}</pubDate><content:encoded><![CDATA[${body}]]></content:encoded></item>`;
// Compact source-shaped fixture: Dec 30 weather and Dec 28 operations posts.
const weatherBody='The storm dropped another 19 inches on the upper mountain and 16 inches near the base in the past 24 hours as of 6 AM Wednesday morning. That brings the storm total to 23 inches and counting. If the Friday storm doesn’t completely miss us, we could see additional snowfall of around 30–40 inches near the base after we change back to snow on Wednesday, 40–50 inches near mid-mountain, and 50–60 inches up top by Saturday morning. With 23 inches so far, that would put the storm totals around 73–83 inches.';
const weather=item('weather','wet-wednesday-morning-closed','Wed, 30 Dec 2026 16:45:58 GMT',weatherBody);
const ops=item('operations','december-28-operations-update','Mon, 28 Dec 2026 20:15:00 GMT','Potential Snowfall Totals (Tuesday–Friday): Base: 4.5–6 feet Mid-Mountain: 6.5–8 feet Upper Mountain: 8–9.5 feet');
const latestOps=item('operations','december-30-operations-update','Wed, 30 Dec 2026 23:05:28 GMT','Mountain operations update.');
test('retain earlier resort estimate, dated measured 24h and conditional remaining/cumulative forecast independently',async()=>{
 const data=await stormSources(async()=>null,async url=>url.includes('/weather/')?weather:latestOps+ops,now);
 const post=data.palisadesWeather,earlier=data.palisadesEarlierForecast;
 assert.equal(post.issuedAt,'2026-12-30T16:45:58.000Z');
 assert.deepEqual(post.measured,{observedAt:'2026-12-30T14:00:00.000Z',windowStart:'2026-12-29T14:00:00.000Z',upper24:19,base24:16,storm:23,source:post.source,scope:'Resort weather blog; individual area and stake unspecified'});
 assert.deepEqual(earlier.tiers,[[54,72],[78,96],[96,114]]);assert.equal(earlier.window,'Tuesday–Friday');
 assert.deepEqual(post.projection.tiers,[[30,40],[40,50],[50,60]]);assert.equal(post.projection.kind,'additional');
 assert.deepEqual([post.conditionalTotal.low,post.conditionalTotal.high],[73,83]);
 const a=page({now:new Date(now).toISOString()});await a.settle();a.run('wxState.data='+JSON.stringify({...data,retrievedAt:new Date(now).toISOString()})+';wxState.failed=false');
 const html=a.run('wxSeparateSources()');
 for(const x of ['Earlier resort storm estimate','54–72″','78–96″','96–114″','Measured in 24h','Base 16″','Upper 19″','23″','6:00 AM','Additional snow forecast','50–60″','Revised conditional storm total','73–83″','not individual Alpine or Olympic Valley measurements'])assert.ok(html.includes(x),x);
 assert.ok(html.includes(earlier.source));assert.ok(html.includes(post.source));
 assert.doesNotMatch(a.run("sixAreaTable('measured')"),/73–83″|96–114″/);
});
test('reject mismatched weekday, future measurement, unaligned totals, reversed ranges and spoofed source',()=>{
 const read=body=>palisadesWeatherRSS(item('weather','example','Wed, 30 Dec 2026 16:45:58 GMT',body),now);
 assert.equal(read(weatherBody.replace('Wednesday morning','Tuesday morning')).measured,undefined);
 assert.equal(read(weatherBody.replace('6 AM','10 AM')).measured,undefined);
 assert.equal(read(weatherBody.replace('73–83','73–84')).conditionalTotal,undefined);
 assert.equal(read(weatherBody.replace('With 23 inches','With 24 inches')).conditionalTotal,undefined);
 assert.equal(palisadesOperationsForecastRSS(ops.replace('8–9.5','9.5–8'),now),null);
 assert.equal(palisadesOperationsForecastRSS(ops.replace('blog.palisadestahoe.com','example.com'),now),null);
 assert.equal(palisadesOperationsForecastRSS(ops,now+8*86400000),null);
 const original=palisadesOperationsForecastRSS(ops+latestOps,now);assert.equal(original.window,'Tuesday–Friday');
});

test('Dec 31 shared blog preserves measured elevation range and separates the two subsequent forecast periods',async()=>{
 const body='An additional 14-26 inches fell from the base up to the upper mountain in the past 24 hours as of 6 AM Thursday morning. Lower amounts at the base, with the rain mixing in Wednesday morning. That brings the upper mountain 3-day storm total to just over 4 feet (49 inches) so far, with 2 days to go with this storm. By Saturday morning, we could see an additional 1-2 feet of snow near the base, and 2-3 feet on the mountain. The next storm will drag a front and small AR through the Sierra. New totals by Monday morning could be around 8-13 inches at the base, 11-16 inches near mid-mountain, and 14-19 inches up top.';
 const read=text=>palisadesWeatherRSS(item('weather','over-4-feet-2-days-to-go','Thu, 31 Dec 2026 16:42:02 GMT',text),Date.parse('2026-12-31T17:00:00Z'));
 const r=read(body);assert.equal(r.measured,undefined);assert.equal(r.projection,null);
 assert.deepEqual(r.measuredRange.range24,[14,26]);assert.equal(r.measuredRange.upperStorm,49);assert.equal(r.measuredRange.stormDays,3);assert.equal(r.measuredRange.observedAt,'2026-12-31T14:00:00.000Z');
 assert.deepEqual(r.publishedForecasts,[{kind:'additional',through:'Saturday morning',groups:[{label:'Near base',inches:[12,24]},{label:'Mountain (elevation unspecified)',inches:[24,36]}]},{kind:'next-storm',through:'Monday morning',groups:[{label:'Base',inches:[8,13]},{label:'Mid',inches:[11,16]},{label:'Upper',inches:[14,19]}]}]);
 assert.equal(read(body.replace('Thursday morning','Wednesday morning')).measuredRange,undefined);
 assert.equal(read(body.replace('14-26','27-26')).measuredRange,undefined);
 assert.equal(read(body.replace('1-2 feet','3-2 feet')).publishedForecasts.length,1);
 const a=page({now:'2026-12-31T17:00:00Z'});await a.settle();a.run('wxState.data='+JSON.stringify({palisadesWeather:r,retrievedAt:'2026-12-31T17:00:00Z'})+';wxState.failed=false');
 const html=a.run('wxSeparateSources()');for(const x of ['14–26″','49″','24–36″','Next storm forecast','14–19″','not individual Alpine or Olympic Valley measurements','individual stakes unspecified'])assert.ok(html.includes(x),x);
 assert.doesNotMatch(a.run("sixAreaTable('measured')"),/49″|24–36″/);
});

test('hourly evidence checks both official shared narratives and latest local storm bulletins, separately from stakes, retains correction after outage',async()=>{
 const {fetchHourlyStormNarratives}=await import('../worker/storms.js'),{captureResortHour,latestResortHour}=await import('../worker/ski-day.js'),{database}=await import('./database.mjs');
 const db=database(),base=Date.parse('2026-12-30T17:07:00Z');
 let calls=[];
 const run=(i,content=weather,failed=false)=>{
  const at=base+i*3600000;
  return captureResortHour(db,()=>null,()=>null,at,()=>at,null,null,null,null,()=>fetchHourlyStormNarratives(url=>{
   calls.push(url);if(url.includes('/STO/'))throw Error('no source');
   return {productCode:'LSR',issuingOffice:'KREV',issuanceTime:'2026-12-30T15:58Z',productText:'0758 AM PST\n0658 AM     Snow             Mt. Rose Ski Base        39.32N 119.89W\n12/30/2026  M27.0 inch       Washoe             NV   Public\n\n            Mt Rose ski resort measured 27 to 30 inches in the past 24 hours.\n&&\n$$'};
  },url=>{calls.push(url);if(failed)throw Error('offline');return url.includes('/weather/')?content:ops+latestOps.replace('23:05:28','16:05:28');},at,()=>at));
 };
 const first=await run(0);assert.equal(calls.length,4);
 assert.deepEqual(first.narratives.map(r=>[r.id,r.state]),[['palisades-weather','reported'],['palisades-operations','reported'],['lsr-rev','reported'],['lsr-sto','unavailable']]);
 assert.equal(first.narratives[0].report.measured.storm,23);
 assert.equal(first.narratives[1].report.originalForecast.tiers[2][1],114);
 assert.equal(first.narratives[1].issuedAt,'2026-12-30T16:05:28.000Z');
 assert.equal(first.narratives[1].report.originalForecast.issuedAt,'2026-12-28T20:15:00.000Z');
 assert.equal(first.narratives[2].report.observations[0].inches,27);
 assert.equal(first.snow.every(r=>r.state==='missing'),true);
 assert.equal((await run(0)).state,'already-recorded');assert.equal(calls.length,4);
 const second=await run(1);assert.equal(second.narrativeComparison[0].state,'same-values');
 const gap=await run(2,weather,true);assert.equal(gap.narrativeComparison[0].state,'unverified');
 const corrected=await run(3,weather.replace('storm total to 23 inches','storm total to 24 inches'));
 assert.equal(corrected.narrativeComparison[0].state,'disputed');assert.equal(corrected.narrativeComparison[0].previousReport.measured.storm,23);
 assert.equal(corrected.narratives[0].report.measured.storm,24);
 assert.deepEqual(await latestResortHour(db),corrected);
 const html=page({now:corrected.checkedAt});await html.settle();html.run('state.latestError=false;state.latestHourly='+JSON.stringify(corrected));
 const receipt=html.run('wxHourlyReceipt()');for(const text of ['Written storm reports','Palisades latest operations blog','Earlier estimate','same-issue discrepancy','Earlier conflicting report','NWS Sacramento latest local storm bulletin','unavailable','not individual ski-stake measurements'])assert.ok(receipt.includes(text),text);
 assert.doesNotMatch(html.run("sixAreaTable('measured')"),/114″|24″/);
});

test('hourly corroboration displays published station amount, window and bulletin clocks, not resort totals',async()=>{
 const now='2026-12-31T20:08:00Z',issuedAt='2026-12-31T17:23:00Z',observedAt='2026-12-31T17:09:00Z',source='https://api.weather.gov/products/ea2b1607-4995-486b-96a6-46dc0f58c43d';
 const a=page({now});await a.settle();
 const report={office:'REV',source,issuedAt,observations:[
  {place:'1 E Soda Springs',elevationFt:6865,provider:'Co-Op Observer',observedAt,inches:19.5,estimated:false},
  {place:'Local mountain',provider:'Trained Spotter',stationId:'TEST',elevationFt:7400,observedAt,range:{low:27,high:30},periodHours:24,estimated:true},
  {place:'Unknown clock',inches:null,periodHours:24}
 ],windDamage:[]};
 const h={checkedAt:now,snow:[],lifts:[],narratives:[{id:'lsr-rev',source,checkedAt:now,issuedAt,state:'reported',report}],cssl:{
  checkedAt:now,publishedAt:'2026-12-31T16:25:00Z',measuredAt:'2026-12-31T16:00:00Z',measurements:{last24:19.5,last48:39,last7:76.8,swe24:2.8},
  windows:{last24:'2026-12-30T16:00:00Z',last48:'2026-12-29T16:00:00Z',last7:'2026-12-24T16:00:00Z'}
 }};
 a.run('state.latestError=false;state.latestHourly='+JSON.stringify(h));
 const markup=a.run('wxHourlyReceipt()');
 assert.match(markup,/1\/4 dated sources checked/);
 const empty=structuredClone(h);empty.narratives.push({id:'lsr-sto',checkedAt:now,issuedAt,state:'no-scoped-observations',report:{office:'STO',issuedAt,observations:[]}});
 a.run('state.latestHourly='+JSON.stringify(empty));assert.match(a.run('wxHourlyReceipt()'),/2\/4 dated sources checked/);assert.match(a.run('wxHourlyReceipt()'),/no nearby observations in latest bulletin/);
 for(const expected of ['Official Soda Springs lab report','24h snowfall · 19.5″','48h snowfall · 39″','7-day snowfall · 76.8″','Dec 30 8 AM – Dec 31 8 AM PT','Measured Dec 31, 8:00 AM PT','Published Dec 31, 8:25 AM PT','1 E Soda Springs','19.5″ measured','6865 ft','27–30″ estimate','24h · Dec 30','period unspecified','Amount unverified','Source bulletin',source,'not a resort stake','Resort totals are separate'])assert.ok(markup.includes(expected),expected);
 assert.doesNotMatch(a.run("sixAreaTable('measured')"),/19\.5″|76\.8″|27–30″/);
 const disputed=structuredClone(h);disputed.cssl.disputed=true;disputed.narrativeComparison=[{id:'lsr-rev',state:'disputed',previousCheckedAt:now,previousReport:report}];
 a.run('state.latestHourly='+JSON.stringify(disputed));
 const alternate=a.run('wxHourlyReceipt()');
 assert.match(alternate,/Disputed report · published 19\.5″/);assert.match(alternate,/Disputed · published 19\.5″/);assert.match(alternate,/Earlier conflicting report/);
 a.run('state.latestError=true');assert.match(a.run('wxHourlyReceipt()'),/Prior · Observed/);
 assert.doesNotMatch(a.run('wxLocalObservationDetails({unavailable:true,observations:[{place:"ignored",inches:99}]})'),/99″/);
});
