import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchStormBrief,stormWindows} from '../worker/storms.js';
import worker from '../worker/index.js';
import {page} from './page-harness.mjs';

const base=Date.parse('2026-12-26T12:00:00Z'),hour=3600000;
const at=h=>new Date(base+hour*h).toISOString();
const values=Array.from({length:32},(_,i)=>({validTime:at(i*6)+'/PT6H',value:25.4}));
const grid=(v=values)=>({updateTime:at(0),elevation:{unitCode:'wmoUnit:m',value:2802.0264},snowfallAmount:{uom:'wmoUnit:mm',values:v}});
const event={start:at(0),end:at(18),startVerified:true};

test('warning totals preserve elapsed windows and separate from-now, full-bucket and later amounts',()=>{
 const r=stormWindows(grid(),event,base+7*hour);
 assert.equal(r.full.inches,3);
 assert.equal(r.remaining.inches,null);
 assert.deepEqual(r.remainingComplete,{start:at(12),end:at(18),inches:1});
 assert.equal(r.next24.start,at(7));assert.equal(r.next24.end,at(31));assert.equal(r.next24.inches,null);
 assert.deepEqual(r.next24.coverage,{windowHours:24,coveredHours:18,missingHours:6,knownInches:3,gaps:[{start:at(7),end:at(12)},{start:at(30),end:at(31)}]});
 assert.deepEqual(r.complete24,{start:at(12),end:at(36),inches:4});
 assert.deepEqual(r.days2to7,{start:at(36),end:at(180),inches:24});
 assert.deepEqual(r.nextStorm,{start:at(60),end:at(180),inches:20});
 assert.equal(r.intervals.length,32);
 assert.equal(r.gridElevationFt,9193);
 assert.equal(stormWindows(grid(),event,base).next24.inches,4);
 assert.equal(stormWindows(grid(),event,base+6*hour).remaining.inches,2);
});
test('trim only partially covered warning edges; gaps and missing early forecasts stay unknown',()=>{
 const e={start:at(2),end:at(22)};
 const r=stormWindows(grid(),e,base+hour);
 assert.equal(r.full.inches,null);
 assert.deepEqual(r.fullComplete,{start:at(6),end:at(18),inches:2});
 assert.deepEqual(r.remainingComplete,r.fullComplete);
 assert.equal(stormWindows(grid(values.slice(2)),e,base).fullComplete.inches,null);
 assert.equal(stormWindows(grid(),{start:at(1),end:at(4)},base).fullComplete,null);
 assert.equal(stormWindows(grid(),null,base).full,null);
 assert.equal(stormWindows(grid(),{...event,startVerified:false},base).full,null);
 assert.equal(stormWindows(grid(),{...event,end:at(6)},base+7*hour).remaining,null);
});
test('grid gaps, overlap, nulls, stale and unsupported units cannot turn into measured or forecast zeros',()=>{
 for(const properties of [
  grid(values.filter((_,i)=>i!==1)),grid([...values,{...values[0],value:50.8}]),
  grid([{validTime:at(-1)+'/PT2H',value:15},...values]),
  grid([{...values[0],value:null},...values.slice(1)]),
  grid([{...values[0],value:-1},...values.slice(1)]),
  {...grid(),updateTime:at(-13)}, {...grid(),updateTime:at(1)},
  {...grid(),snowfallAmount:{uom:'mm/hr',values}},null
 ]){
  const result=stormWindows(properties,event,base);
  assert.equal(result.full.inches,null);assert.equal(result.complete24.inches,null);
 }
 const zeros=grid(values.map(v=>({...v,value:0})));
 assert.equal(stormWindows(zeros,event,base).full.inches,0);
 const r=stormWindows(grid([...values,{...values[1],value:50.8}]),event,base);
 assert.ok(r.intervals.filter(row=>row.start===at(6)).every(row=>row.inches===null));
 assert.equal(r.nextStorm.inches,20);
});
test('partial data cannot mask later complete storm, totals use raw amounts before rounding',()=>{
 const rows=values.slice(8).map(v=>({...v,value:1.3}));
 const r=stormWindows(grid(rows),event,base);
 assert.equal(r.complete24.inches,null);
 assert.equal(r.days2to7.inches,null);
 assert.equal(r.nextStorm.inches,1);
});

const active={status:'Actual',event:'Winter Storm Warning',sent:at(3),onset:at(3),ends:at(18),expires:at(12),messageType:'Update',
 parameters:{VTEC:['/O.CON.KREV.WS.W.0007.000000T0000Z-261227T0600Z/']}};
const original={...active,sent:at(-6),onset:at(0),ends:at(24),messageType:'Alert',
 parameters:{VTEC:['/O.NEW.KREV.WS.W.0007.261226T1200Z-261227T1200Z/']}};
const alerts=(...features)=>({features:features.map(properties=>({properties}))});
// Fixture with the Dec 29–Jan 2 warning windows and one inch per six-hour bucket.
function splitWarnings(url){
 if(!url.includes('/alerts/active?'))return sample(url);
 const west=/point=(?:38\.665|39\.15|39\.181),/.test(url);
 const warning={status:'Actual',event:'Blizzard Warning',sent:at(3),messageType:'Alert',
  onset:at(west?72:78),ends:at(168),expires:at(70)};
 const advisory={...warning,event:'Winter Weather Advisory',onset:at(west?6:12),ends:at(72)};
 return west?alerts(advisory,warning):alerts(warning,advisory);
}
test('shared blizzard comparison isolates identical hours without replacing any local advisory, warning or remaining estimate',async()=>{
 const b=await fetchStormBrief(splitWarnings,base+7*hour),w=b.sharedWarning;
 assert.equal(w.event,'Blizzard Warning');
 assert.equal(w.start,at(78));assert.equal(w.end,at(168));assert.equal(w.partial,true);
 assert.equal(w.rows.length,6);
 assert.ok(w.rows.every(row=>row.inches===15));
 assert.equal(w.rows.find(r=>r.id==='kirkwood').start,at(72));
 assert.equal(w.rows.find(r=>r.id==='heavenly').start,at(78));
 assert.equal(b.reports[0].event.event,'Winter Weather Advisory');
 assert.equal(b.reports[0].full.inches,11);
 assert.equal(b.reports[0].remainingComplete.inches,10);
 assert.equal(b.reports[1].event.event,'Blizzard Warning');
 assert.equal(b.reports[1].remaining.inches,15);
 const a=page({now:at(7)});await a.settle();
 a.run('wxState.failed=false;wxState.data='+JSON.stringify(b));
 const html=a.run('wxForecastTable(false)');
 assert.match(html,/Blizzard Warning · Partial forecast/);
 assert.match(html,/After this alert/);
 assert.match(html,/Dec 29, 10:00 AM – Jan 2, 4:00 AM PT/);
 assert.match(html,/Dec 29, 4:00 AM – Jan 2, 4:00 AM PT/);
 assert.match(html,/Do not add these estimates/);
 assert.equal((a.run('wxSharedWarning()').match(/15″/g)||[]).length,6);
 assert.doesNotMatch(a.run('wxForecastTable(true)'),/Blizzard Warning · Partial forecast/);
 a.run('wxState.data.sharedWarning.expires=wxState.data.retrievedAt');
 assert.equal(a.run('wxSharedWarning()'),'');
});
test('unverified onsets, disjoint warnings and duplicated bulletins cannot create a shared period',async()=>{
 const b=await fetchStormBrief(url=>{
  if(!url.includes('/alerts/active?'))return sample(url);
  const warning=splitWarnings(url).features.find(f=>f.properties.event==='Blizzard Warning').properties;
  if(url.includes('point=38.665,'))return alerts(warning,warning);
  if(url.includes('point=38.923,'))return alerts({...warning,onset:at(168),ends:at(180)});
  if(url.includes('point=39.15,'))return alerts({...warning,...active,event:warning.event,ends:at(168)});
  return alerts({...warning,effective:warning.onset,onset:null});
 },base+7*hour);
 assert.equal(b.sharedWarning,null);
});
test('shared estimates preserve zero, suppress stale, partial or missing coverage and exclude unverified points',async()=>{
 const b=await fetchStormBrief(url=>{
  if(url.includes('point=39.31,'))return alerts({...active,ends:at(168),event:'Blizzard Warning'});
  if(url.endsWith('91,62'))return {properties:grid(values.filter((_,i)=>i!==15))};
  if(url.endsWith('37,80'))return {properties:{...grid(),updateTime:at(-13)}};
  if(url.endsWith('31,95'))return {properties:grid(values.map(v=>({...v,value:0})))};
  if(url.endsWith('89,85'))return {properties:grid([{validTime:at(72)+'/PT12H',value:25.4},...values.slice(14)])};
  return splitWarnings(url);
 },base+7*hour);
 assert.deepEqual(Object.fromEntries(b.sharedWarning.rows.map(r=>[r.id,r.inches])),
  {kirkwood:null,heavenly:null,northstar:0,alpine:null,palisades:15});
});
function sample(url){
 if(url.includes('/products/')){
  const office=url.includes('/REV/')?'REV':url.includes('/MTR/')?'MTR':'STO';
  return {issuingOffice:'K'+office,productCode:'AFD',issuanceTime:at(2),productText:'.KEY MESSAGES...\n* Heavy snow\n  in the Sierra.\n\n&&\n.DISCUSSION...\nSnow Probabilities:\n* 50-70% of 4+ feet in the Tahoe Basin\n* 80+% of 4+ feet for the passes.\n\n.AVIATION...\nOther details.'};
 }
 if(url.includes('/alerts/active?'))return alerts({...active,event:'High Wind Warning'}, {...active,status:'Test'},{...active,expires:at(4)},active);
 if(url.includes('/alerts?'))return alerts({...original,parameters:{VTEC:['/O.NEW.KREV.WS.W.0006.261226T1200Z-261227T0600Z/']},onset:at(-36)},original);
 if(url.includes('/gridpoints/'))return {properties:grid()};
 throw Error(url);
}
test('all six separate grids, direct point-matched alerts and all three NWS discussions',async()=>{
 const r=await fetchStormBrief(sample,base+7*hour);
 assert.deepEqual(r.reports.map(row=>row.id),['kirkwood','heavenly','northstar','alpine','palisades','rose']);
 assert.equal(r.reports[3].source,'https://api.weather.gov/gridpoints/STO/89,85');
 assert.equal(r.reports[4].source,'https://api.weather.gov/gridpoints/STO/88,87');
 assert.equal(r.reports[1].alertsSource,'https://api.weather.gov/alerts/active?point=38.923,-119.897');
 for(const row of r.reports){
  assert.equal(row.alerts.length,2);
  assert.equal(row.event.id,'KREV.WS.W.0007');
  assert.equal(row.event.start,at(0));assert.equal(row.event.end,at(18));
  assert.equal(row.event.originalEnd,at(24));assert.equal(row.event.sent,at(3));
  assert.equal(row.full.inches,3);assert.equal(row.remainingComplete.inches,1);
 }
 assert.deepEqual(r.discussions.map(x=>x.office),['REV','STO','MTR']);
 for(const item of r.discussions){
  assert.equal(item.summary,'Heavy snow in the Sierra.');
  assert.match(item.outlook,/50-70%.*Tahoe Basin.*80\+%/);
  assert.equal(item.issuedAt,at(2));assert.equal(item.stale,false);
  assert.ok(item.source.includes('issuedby='+item.office));
 }
});
test('unavailable feeds stay separate, updated onset is not substituted for a missing earlier warning',async()=>{
 const r=await fetchStormBrief(url=>{
  if(url.endsWith('37,80')||url.includes('/alerts?')||url.includes('/STO/latest')||url.includes('point=39.15,'))throw Error('Unavailable');
  if(url.includes('point=39.31,'))return alerts({...active,ends:null});
  return sample(url);
 },base+7*hour);
 assert.equal(r.reports[1].unavailable,true);
 assert.equal(r.reports[1].alerts.length,2);
 assert.equal(r.reports[3].alertsUnavailable,true);
 assert.equal(r.reports[3].event,null);
 assert.equal(r.reports[3].complete24.inches,4);
 assert.equal(r.reports[5].event,null);
 assert.equal(r.reports[0].event.startVerified,false);
 assert.equal(r.reports[0].full,null);
 assert.equal(r.reports[0].remainingComplete.inches,1);
 assert.equal(r.discussions[0].unavailable,false);
 assert.equal(r.discussions[1].unavailable,true);
});
test('GET route is public and read-only, alternatives route to existing views',async t=>{
 t.mock.method(globalThis,'fetch',async url=>Response.json(sample(url)));
 const call=(path,method='GET')=>worker.fetch(new Request('https://example.org'+path,{method}));
 assert.equal((await call('/api/storm-brief','POST')).status,405);
 assert.equal((await call('/api/storm-brief/private')).status,404);
 const res=await call('/api/storm-brief');
 assert.equal(res.status,200);assert.equal(res.headers.get('Cache-Control'),'no-store'); // dated fixture is not a current live grid
 const currentFetch=globalThis.fetch;
 t.mock.method(globalThis,'fetch',async url=>{
  const response=await currentFetch(url),body=await response.json();
  if(body.properties?.snowfallAmount)body.properties.updateTime=new Date(Date.now()-60000).toISOString();
  return Response.json(body);
 });
 const current=await call('/api/storm-brief');assert.equal(current.status,200);assert.match(current.headers.get('Cache-Control'),/public, max-age=120/);
 const currentData=await current.json();assert.equal(currentData.avalancheCenter.listing,'unverified','independent source unavailable does not invalidate direct NWS cache');
 const activeFetch=globalThis.fetch;
 t.mock.method(globalThis,'fetch',async url=>{
  if(url!=='https://api.avalanche.org/v2/public/products/map-layer/SAC')return activeFetch(url);
  return Response.json({type:'FeatureCollection',features:[{type:'Feature',id:2458,geometry:{type:'Polygon',coordinates:[[[-121,38],[-119,38],[-119,40],[-121,40],[-121,38]]]},properties:{center_id:'SAC',center:'Sierra Avalanche Center',name:'Central Sierra Nevada',timezone:'America/Los_Angeles',danger_level:4,danger:'high',start_date:new Date(Date.now()-60000).toISOString(),end_date:new Date(Date.now()+60000).toISOString(),warning:{product:null}}}]});
 });
 const ending=await call('/api/storm-brief');assert.equal(ending.status,200);assert.equal(ending.headers.get('Cache-Control'),'no-store','active regional rating expires before the ordinary NWS cache duration');
 assert.equal((await ending.json()).avalancheCenter.rating.state,'current');

 const data=await res.json();assert.equal(data.reports.length,6);assert.equal(data.discussions.length,3);
 for(const [link,dest] of [['/weather','weather'],['/storms','weather'],['/today','overview'],['/plan','plan'],['/more','more']]){
  assert.equal((await call(link)).headers.get('Location'),'https://example.org/#'+dest);
 }
});
test('a newly issued update never inherits the previous discussion under a current timestamp',async()=>{
 const r=await fetchStormBrief(url=>{
  if(url.includes('/products/'))return {...sample(url),productText:'.UPDATE...\n'+('Fog in the valley. '.repeat(100))+'Heavy Sierra snow through tonight.\n&&\n.PREV DISCUSSION [135 PM]...\n.KEY MESSAGES...\nDry and mild today.\nSnow Probabilities:\n* 50% for the Tahoe Basin\n'};
  return sample(url);
 },base+7*hour);
 for(const d of r.discussions){
  assert.equal(d.summary,d.office==='MTR'?'Fog in the valley. '.repeat(6).trim():'Heavy Sierra snow through tonight.');
  assert.equal(d.outlook,'');
 }
});

test('storm and daily grids agree on identical retransmissions, gaps and revised amounts',()=>{
 const rows=[12.7,25.4,0,38.1].map((value,i)=>({...values[i],value}));
 const read=items=>stormWindows(grid(items),{...event,end:at(24)},base);
 const duplicate=read([...rows,rows[1]].reverse());
 assert.equal(duplicate.full.inches,3);assert.equal(duplicate.complete24.inches,3);
 assert.equal(duplicate.intervals.length,4);
 const missing=read(rows.filter(r=>r.value!==0)).full;
 assert.equal(missing.inches,null);assert.equal(missing.knownHours,18);assert.equal(missing.knownInches,3);
 assert.equal(read(rows.map((r,i)=>i===1?{...r,value:50.8}:r)).full.inches,4);
 assert.equal(read([...rows,{...rows[1],value:50.8}]).full.inches,null);
});

test('after-alert snowfall uses only complete published intervals after the exact alert end',()=>{
 const short=values.slice(0,8);
 const read=(rows,end=18)=>stormWindows(grid(rows),{...event,end:at(end)},base).afterAlert;
 assert.deepEqual(read(short),{start:at(18),end:at(48),inches:5});
 assert.deepEqual(read(short,19),{start:at(24),end:at(48),inches:4});
 assert.equal(read(short,48),null);
 assert.equal(read(short,0),null);
 assert.equal(read(short.filter((_,i)=>i!==5)).inches,null);
 assert.equal(read(short.concat(short[3])).inches,5);
 assert.equal(read([...short,{...short[3],value:55}]).inches,null);
});

test('regional discussion retains qualified travel lull and later storm outlook from the same official issue, not a previous product',async()=>{
 const {stormDiscussion}=await import('../worker/storms.js');
 const content={REV:'.KEY MESSAGES...\nSnow and wind ease Thursday.\n&&\n.DISCUSSION...\nThursday afternoon is a lull. Mountain travel remains severely hazardous. It will not offer much of a travel window.\n\nBut Wait... There\'s More:\n\nAnother storm arrives Sunday morning with colder temperatures.\n&&\n.PREV DISCUSSION...\nAnother storm will never arrive.',
 STO:'.KEY MESSAGES...\nHeavy snow.\n&&\n.DISCUSSION...\nVery heavy snowfall with blizzard conditions along I-80 and Hwy 50. Mountain travel should be avoided.\n\n...Next Weekend and Beyond...\nLong term guidance suggests impactful snow with probabilities of two feet around 60 to 80 percent in the Sierra.\n&&',
 MTR:'.KEY MESSAGES...\nRain.\n&&\n.SHORT TERM...\nNorth Bay flood advisories are in effect.\n&&\n.LONG TERM...\nConditions briefly dry out Saturday, with another system Sunday. Flooding concerns remain elevated.\n\nFrom the previous forecaster: rain forecast for June.\n&&'};
 for(const office of Object.keys(content)){
  const d=await stormDiscussion(office,()=>({productCode:'AFD',issuingOffice:'K'+office,issuanceTime:at(2),productText:content[office]}),base+7*hour);
  assert.equal(d.unavailable,false);assert.equal(d.travel.length,1);assert.equal(d.later.length,1);
  assert.doesNotMatch(JSON.stringify(d),/never arrive|rain forecast for June/);
  assert.match(d.travel[0],office==='REV'?/not offer much of a travel window/:office==='STO'?/Mountain travel should be avoided/:/North Bay flood/);
  assert.match(d.later[0],office==='REV'?/Sunday morning/:office==='STO'?/60 to 80 percent/:/another system Sunday/);
 }
});

test('point warning transient reply gets one exact fresh read; access denial and invalid listing do not retry or create clearance',async()=>{
 const {SNOW_FORECAST_GRIDS}=await import('../worker/observations.js'),locations=[SNOW_FORECAST_GRIDS[0]];
 for(const mode of ['recover','denied','invalid','timeout']){
  const calls=[];let deniedFollowup=0;
  const fetcher=async (url,refresh)=>{
   if(url.includes('/alerts/active?point=')){
    calls.push({url,refresh});
    if(mode==='recover'&&calls.length===1)throw Error('Source returned 503');
    if(mode==='denied')throw Error('Source returned 403');
    if(mode==='invalid')return {unexpected:[]};
    if(mode==='timeout')throw Object.assign(Error('timed out'),{name:'TimeoutError'});
    return sample(url);
   }
   if(mode==='denied'&&(url.includes('/points/')||url.includes('/alerts/active?zone=')))deniedFollowup++;
   return sample(url);
  };
  const r=(await fetchStormBrief(fetcher,base+7*hour,locations,false)).reports[0];
  assert.equal(calls.length,mode==='recover'||mode==='timeout'?2:1);
  if(calls.length===2){assert.equal(calls[0].url,calls[1].url);assert.equal(calls[1].refresh,true);}
  if(mode==='recover'){
   assert.equal(r.alertsUnavailable,false);assert.equal(r.warningCheck.point.state,'read');assert.deepEqual(r.warningCheck.point.attempts,[{state:'unavailable',transportFailure:'http-status',httpStatus:503},{state:'read'}]);
  }else{
   assert.equal(r.alertsUnavailable,true);assert.equal(r.event,null);assert.ok(r.warningCheck.reasons.includes('point-listing-unverified'));
   if(mode==='denied'){assert.ok(r.warningCheck.reasons.includes('active-warning-access-refused'));assert.equal(deniedFollowup,0);}
   if(mode==='invalid')assert.equal(r.warningCheck.point.state,'invalid-listing');
  }
 }
});
