import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchStormBrief,stormWindows} from '../worker/storms.js';
import worker from '../worker/index.js';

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
 assert.deepEqual(r.next24,{start:at(7),end:at(31),inches:null});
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
  grid(values.filter((_,i)=>i!==1)),grid([...values,values[0]]),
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
 const r=stormWindows(grid([...values,values[1]]),event,base);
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
function sample(url){
 if(url.includes('/products/')){
  const office=url.includes('/REV/')?'REV':'STO';
  return {issuingOffice:'K'+office,productCode:'AFD',issuanceTime:at(2),productText:'.KEY MESSAGES...\n* Heavy snow\n  in the Sierra.\n\n&&\n.DISCUSSION...\nSnow Probabilities:\n* 50-70% of 4+ feet in the Tahoe Basin\n* 80+% of 4+ feet for the passes.\n\n.AVIATION...\nOther details.'};
 }
 if(url.includes('/alerts/active?'))return alerts({...active,event:'High Wind Warning'}, {...active,status:'Test'},{...active,expires:at(4)},active);
 if(url.includes('/alerts?'))return alerts({...original,parameters:{VTEC:['/O.NEW.KREV.WS.W.0006.261226T1200Z-261227T0600Z/']},onset:at(-36)},original);
 if(url.includes('/gridpoints/'))return {properties:grid()};
 throw Error(url);
}
test('all six separate grids, direct point-matched alerts and both NWS discussions',async()=>{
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
 assert.deepEqual(r.discussions.map(x=>x.office),['REV','STO']);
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
 assert.equal(res.status,200);assert.match(res.headers.get('Cache-Control'),/public, max-age=120/);
 const data=await res.json();assert.equal(data.reports.length,6);assert.equal(data.discussions.length,2);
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
  assert.equal(d.summary,'Heavy Sierra snow through tonight.');
  assert.equal(d.outlook,'');
 }
});
