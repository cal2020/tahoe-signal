import test from 'node:test';
import assert from 'node:assert/strict';
import {parseWinterBulletin,selectWinterBulletins,winterBulletinURL} from '../worker/nws-winter-bulletin.js';
import {fetchStormBrief} from '../worker/storms.js';
import {forecastPoints,captureForecastSweep,latestForecastSweep} from '../worker/forecast-history.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
const now=Date.parse('2027-01-01T06:30:00Z');
const source=winterBulletinURL('REV');
// Reduced regression fixture from NWS Reno's Dec 31 2:04 PM PT WSW.
// Preserve the actual UGC and VTEC clocks; no resort snowfall is measured here.
const bulletin=`155
WWUS45 KREV 312204
WSWREV

URGENT - WINTER WEATHER MESSAGE
National Weather Service Reno NV
204 PM PST Thu Dec 31 2026

CAZ070-NVZ005-020000-
/O.CAN.KREV.WS.W.0008.000000T0000Z-270102T0000Z/
/O.NEW.KREV.WW.Y.0019.261231T2204Z-270102T0000Z/
Other areas
204 PM PST Thu Dec 31 2026

* WHAT...Additional snow accumulations of 1 to 3 inches.

$$

CAZ072-NVZ002-020130-
/O.CON.KREV.BZ.W.0001.000000T0000Z-270102T1200Z/
Greater Lake Tahoe Area
204 PM PST Thu Dec 31 2026

...BLIZZARD WARNING REMAINS IN EFFECT UNTIL 4 AM PST SATURDAY...

* WHAT...Additional snow accumulations of 6 to 12 inches below 7000 ft, with 1 to 2 feet above 7000 ft, locally up to 3 feet along the highest peaks.

* WHEN...Until 4 AM PST Saturday.

$$
CAZ073-020130-
/O.CON.KREV.BZ.W.0001.000000T0000Z-270102T1200Z/
Mono County
* WHAT...Different snowfall.

$$`;
test('current official WSW matches exact UGC, UTC boundary and hazard end, not other segments',()=>{
 for(const zone of ['CAZ072','NVZ002']){
  const p=parseWinterBulletin('<html><pre>'+bulletin.replace('BLIZZARD','<a>BLIZZARD</a>')+'</pre></html>','REV',zone,now);
  assert.equal(p.issuedAt,'2026-12-31T22:04:00.000Z');
  const {current,prior}=selectWinterBulletins([p],[],now);
  assert.equal(current.length,1);assert.equal(prior.length,0);
  const [r]=current;assert.equal(r.event,'Blizzard Warning');assert.equal(r.onset,null);
  assert.equal(r.ends,'2027-01-02T12:00:00.000Z');assert.equal(r.expires,'2027-01-02T01:30:00.000Z');
  assert.match(r.description,/6 to 12 inches/);assert.doesNotMatch(r.description,/1 to 3 inches|Different snowfall/);
 }
 assert.equal(parseWinterBulletin(bulletin,'REV','CAZ136',now).records.length,0);
 assert.equal(parseWinterBulletin(bulletin,'STO','CAZ072',now),null);
 assert.equal(parseWinterBulletin(bulletin.replace('312204','312205'),'REV','CAZ072',now),null);
});
test('expired UGC cannot verify a live window, cancelled or superseded revision cannot resurrect one',()=>{
 const later=Date.parse('2027-01-02T02:00:00Z'),parse=(s,t=now)=>parseWinterBulletin(s,'REV','CAZ072',t);
 let r=selectWinterBulletins([parse(bulletin,later)],[],later);
 assert.equal(r.current.length,0);assert.equal(r.prior.length,1);
 r=selectWinterBulletins([parse(bulletin.replace('/O.CON.KREV.BZ.W.0001','/O.CAN.KREV.BZ.W.0001'))],[],now);
 assert.equal(r.current.length,0);assert.equal(r.prior.length,0);
 r=selectWinterBulletins([parse(bulletin)],[{sent:'2027-01-01T00:00:00Z',parameters:{VTEC:['/O.CAN.KREV.BZ.W.0001.000000T0000Z-270102T1200Z/']}}],now);
 assert.equal(r.current.length,0);assert.equal(r.prior.length,0);
 const range=bulletin.replace('CAZ072-NVZ002-020130-','CAZ071>073-NVZ001-002-020130-');
 assert.equal(parse(range).records.length,1);
});
test('unavailable CAP falls back to valid text, leaves full event and all-hazard coverage unknown, computes remaining only from grid',async()=>{
 const point=forecastPoints('upper').find(p=>p.id==='rose'),z='https://api.weather.gov/zones/forecast/NVZ002';
 const reads=[];
 const grid={properties:{updateTime:'2027-01-01T06:00:00Z',elevation:{unitCode:'wmoUnit:m',value:3000},snowfallAmount:{uom:'wmoUnit:mm',values:Array.from({length:12},(_,i)=>({validTime:new Date(Date.parse('2027-01-01T06:00:00Z')+i*21600000).toISOString()+'/PT6H',value:25.4}))}}};
 const res=await fetchStormBrief(async url=>{
  if(url.includes('/points/'))return {geometry:{type:'Point',coordinates:[point.lon,point.lat]},properties:{forecastZone:z}};
  if(url.includes('/alerts'))throw Error('CAP unavailable');
  if(url.endsWith('/forecast'))return null;
  return grid;
 },now,[point],false,async url=>{reads.push(url);if(url===source)return bulletin;throw Error('other office unavailable')});
 const r=res.reports[0];
 assert.equal(r.alertsUnavailable,true);assert.equal(r.textBulletinCheck.state,'current-zone-bulletin');
 assert.equal(r.event.source,source);assert.equal(r.event.startVerified,false);assert.equal(r.event.reportedOnset,null);assert.equal(r.event.currentVerified,true);
 assert.equal(r.event.originalEnd,null);assert.equal(r.full,null);
 assert.equal(r.remaining.inches,null);assert.equal(r.remainingComplete.inches,4);
 assert.equal(r.remainingComplete.start,'2027-01-01T12:00:00.000Z');assert.equal(r.remainingComplete.end,'2027-01-02T12:00:00.000Z');
 assert.equal(reads.length,2);
 const ui=page({now:new Date(now).toISOString()});await ui.settle();
 ui.run('wxState.data='+JSON.stringify(res));
 const card=ui.run('wxRemaining({freshGrid:true,grid:wxState.data.reports[0]},wxState.data.retrievedAt)');
 assert.match(card,/NWS zone bulletin/);assert.match(card,/other warning coverage incomplete/);assert.match(card,/Official NWS winter bulletin/);assert.match(card,/Partial window/);
 assert.match(ui.run('wxAlertList(false)'),/Official NWS zone text/);
});

test('fallback product can be fetched independently from official structured text when public HTML is unavailable',async()=>{
 const p=forecastPoints('upper').find(p=>p.id==='rose'),zone='https://api.weather.gov/zones/forecast/NVZ002';
 const fetcher=async url=>{
  if(url.includes('/points/'))return {geometry:{type:'Point',coordinates:[p.lon,p.lat]},properties:{forecastZone:zone}};
  if(url.includes('/products/types/WSW/locations/REV/'))return {issuingOffice:'KREV',productCode:'WSW',issuanceTime:'2026-12-31T22:04:00Z',productText:bulletin};
  throw Error('unavailable');
 };
 const r=(await fetchStormBrief(fetcher,now,[p],false,async()=>{throw Error('HTML unavailable')})).reports[0];
 assert.equal(r.event?.event,'Blizzard Warning');assert.equal(r.textBulletinCheck.offices[0].retrievalSource,'https://api.weather.gov/products/types/WSW/locations/REV/latest');
 const wrong=await fetchStormBrief(async url=>url.includes('/points/')?{geometry:{type:'Point',coordinates:[p.lon+0.01,p.lat]},properties:{forecastZone:zone}}:fetcher(url),now,[p],false,async()=>bulletin);
 assert.equal(wrong.reports[0].event,null);assert.equal(wrong.reports[0].alertsUnavailable,true);
});

test('hourly fallback receipt retains WSW verification route without claiming complete alert coverage',async()=>{
 const db=database(),z='https://api.weather.gov/zones/forecast/NVZ002';
 const grid={properties:{updateTime:'2027-01-01T06:00:00Z',elevation:{unitCode:'wmoUnit:m',value:3000},snowfallAmount:{uom:'wmoUnit:mm',values:Array.from({length:12},(_,i)=>({validTime:new Date(Date.parse('2027-01-01T06:00:00Z')+i*21600000).toISOString()+'/PT6H',value:25.4}))}}};
 const fetcher=async url=>{
  if(url.includes('/points/'))return {geometry:{type:'Point',coordinates:url.split('/').at(-1).split(',').map(Number).reverse()},properties:{forecastZone:z}};
  if(url.includes('/alerts')||url.includes('/products')||url.endsWith('/forecast'))throw Error('unavailable');
  return grid;
 };
 const r=await captureForecastSweep(db,fetcher,now,now,async url=>{if(url===source)return bulletin;throw Error('other office unavailable')});
 assert.equal(r.warningState,'unavailable');assert.equal(r.snowAlerts.length,1);
 assert.deepEqual([r.snowAlerts[0].zone,r.snowAlerts[0].office,r.snowAlerts[0].onset,r.snowAlerts[0].source],['NVZ002','REV',null,source]);
 const receipt=await latestForecastSweep(db,now);
 assert.equal(receipt.snowAlertTargetCount,1);assert.equal(receipt.warningCount,0);
 const after=await captureForecastSweep(db,fetcher,Date.parse('2027-01-02T02:00:00Z'),now,async url=>{if(url===source)return bulletin;throw Error('other office unavailable')});
 assert.equal(after.snowAlerts.length,0);assert.equal(after.textBulletinCheck.state,'expired-zone-bulletin');
});
