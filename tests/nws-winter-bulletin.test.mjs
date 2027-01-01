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

// Reduced historical WSW fixtures preserve source UGC, VTEC, issue and
// forecast amounts; the separate advisory is not part of the original storm.
import {originalWinterOutlook,winterOriginReader} from '../worker/nws-winter-bulletin.js';
const archiveReno=`WWUS45 KREV 281813
WSWREV
URGENT - WINTER WEATHER MESSAGE
National Weather Service Reno NV
1013 AM PST Mon Dec 28 2026

CAZ072-NVZ002-291815-
/O.UPG.KREV.WS.A.0010.261229T1800Z-270102T1200Z/
/O.NEW.KREV.BZ.W.0001.261229T1800Z-270102T1200Z/
/O.CON.KREV.WW.Y.0018.261229T0000Z-261229T1200Z/
Greater Lake Tahoe Area
* WHAT...For the Winter Weather Advisory, snow accumulations up to 3 inches.
 For the Blizzard
 Warning, 2 to 5 feet below 7000 ft and 6 to 9 feet above 7000 ft,
 locally up to 10 feet at the highest peaks.
* WHERE...Greater Lake Tahoe Area.
* WHEN...Tuesday through Saturday.

$$
CAZ073-291815-
/O.NEW.KREV.BZ.W.0001.261229T1800Z-270102T1200Z/
* WHAT...Mono County, 11 feet.
* WHERE...Mono County.
* WHEN...Tuesday through Saturday.

$$`;
const archiveSac=`WWUS46 KSTO 281821
WSWSTO
URGENT - WINTER WEATHER MESSAGE
National Weather Service Sacramento CA
1021 AM PST Mon Dec 28 2026

CAZ133-136-139-300015-
/O.NEW.KSTO.BZ.W.0001.261229T1200Z-270102T1200Z/
/O.CON.KSTO.WW.Y.0007.000000T0000Z-261229T1200Z/
* WHAT...For the Winter Weather Advisory, snow expected up to 12 inches.
 For the Blizzard Warning, 2 to 5 feet between 5000 and 7000 feet,
 6 to 9 feet above 7000 feet and 10 to 11 feet near the highest peaks.
* WHERE...Northern Sierra above 5000 feet.
* WHEN...Tuesday through Saturday.
$$`;
const archiveRef={id:'KREV.BZ.W.0001',event:'Blizzard Warning',sent:'2026-12-31T22:04:00.000Z',end:'2027-01-02T12:00:00.000Z'};
const archiveParse=(raw=archiveReno,zone='CAZ072',office='REV',version=6)=>({...parseWinterBulletin(raw,office,zone,now,{historical:true,version}),capturedAt:new Date(now).toISOString()});
test('recover exact pre-onset regional warning beyond live bulletin age without promoting it to current',()=>{
 assert.equal(parseWinterBulletin(archiveReno,'REV','CAZ072',now),null);
 const p=archiveParse();
 assert.equal(p.records.length,3);assert.equal(p.records.some(r=>r.current),false);
 const o=originalWinterOutlook([p],archiveRef,'CAZ072',now);
 assert.equal(o.sent,'2026-12-28T18:13:00.000Z');assert.equal(o.start,'2026-12-29T18:00:00.000Z');
 assert.equal(o.end,archiveRef.end);assert.equal(o.source,winterBulletinURL('REV',6));assert.match(o.what,/6 to 9 feet/);assert.doesNotMatch(o.what,/3 inches|Mono County/);
 assert.equal(originalWinterOutlook([p],archiveRef,'CAZ136',now),null);
 assert.equal(originalWinterOutlook([p],{...archiveRef,id:'KREV.BZ.W.0002'},'CAZ072',now),null);
 assert.equal(originalWinterOutlook([p,archiveParse(archiveReno.replace('6 to 9','3 to 4'))],archiveRef,'CAZ072',now),null);
 assert.ok(originalWinterOutlook([p,archiveParse(archiveReno,'CAZ072','REV',7)],archiveRef,'CAZ072',now));
 assert.equal(originalWinterOutlook([archiveParse(archiveReno.replace('For the Blizzard','For the Winter Storm'))],archiveRef,'CAZ072',now),null);
 assert.equal(originalWinterOutlook([p],{...archiveRef,startVerified:true,start:'2026-12-29T12:00:00.000Z'},'CAZ072',now),null);
});
test('historical archive read is shared and persists across requests without repeated source traffic',async()=>{
 const db=database(),reads=[];
 const reader=winterOriginReader(db,async url=>{reads.push(url);if(url.endsWith('version=6&glossary=0'))return archiveReno;throw Error('not available')},now);
 const zones=['CAZ072','NVZ002','CAZ072','NVZ002'].map(c=>'https://api.weather.gov/zones/forecast/'+c);
 const o=await Promise.all(zones.map(z=>reader(archiveRef,z)));
 assert.ok(o.every(x=>x?.what.includes('6 to 9 feet')));
 assert.equal(reads.length,8);
 const later=winterOriginReader(db,async()=>{throw Error('unexpected request')},now+60000);
 assert.equal((await later(archiveRef,zones[0])).capturedAt,new Date(now).toISOString());
});
test('expired Sacramento bulletin has regional original, no current warning or grid original, visible provenance',async()=>{
 const point=forecastPoints('upper').find(p=>p.id==='kirkwood'),zone='https://api.weather.gov/zones/forecast/CAZ136';
 const current=`WWUS46 KSTO 312137
WSWSTO
National Weather Service Sacramento CA
137 PM PST Thu Dec 31 2026

CAZ133-136-139-010545-
/O.CON.KSTO.BZ.W.0001.000000T0000Z-270102T1200Z/
* WHAT...More snow
* WHERE...Northern Sierra
$$`;
 const reads=[],db=database(),fetchText=async url=>{reads.push(url);if(url===winterBulletinURL('STO'))return current;if(url===winterBulletinURL('STO',6))return archiveSac;throw Error('unavailable')};
 const r=await fetchStormBrief(async url=>{
   if(url.includes('/points/'))return {geometry:{type:'Point',coordinates:[point.lon,point.lat]},properties:{forecastZone:zone}};
   if(url.includes('/alerts'))return {features:[]};
   return null;
 },now,[point],false,fetchText,winterOriginReader(db,fetchText,now));
 const row=r.reports[0];assert.equal(row.event,null);assert.equal(row.alertsUnavailable,true);assert.equal(row.full,null);assert.equal(row.priorSnowWarnings[0].id,'KSTO.BZ.W.0001');
 assert.equal(row.originalRegionalOutlook.start,'2026-12-29T12:00:00.000Z');assert.match(row.originalRegionalOutlook.what,/10 to 11 feet/);assert.doesNotMatch(row.originalRegionalOutlook.what,/12 inches/);
 const ui=page({now:new Date(now).toISOString()});await ui.settle();ui.run('wxState.data='+JSON.stringify(r));
 assert.match(ui.run('wxOriginalWarningForecasts()'),/Official NWS archive page/);
 assert.match(ui.run('wxOriginalWarningForecasts()'),/10 to 11 feet/);
 assert.match(ui.run('wxForecastTable(false)'),/Original regional outlook above · not a resort total/);
 assert.doesNotMatch(ui.run('wxOriginalWarningForecasts()'),/12 inches/);
 ui.run('wxState.data.reports[0].originalRegionalOutlook.zone="CAZ072"');
 assert.equal(ui.run('wxOriginalWarningEntry(wxState.data.reports[0])'),null);
});

test('exact recently checked point mapping recovers positive WSW evidence when live point lookup fails, never clears alerts',async()=>{
 const {pointZoneReader}=await import('../worker/nws-point-receipts.js');
 const p=forecastPoints('upper').find(p=>p.id==='rose'),t=Date.parse('2027-01-01T07:30:00Z');
 const db=database(),sourceURL='https://api.weather.gov/points/'+p.lat+','+p.lon,zone='https://api.weather.gov/zones/forecast/NVZ002';
 const failing=async url=>{if(url.includes('/alerts'))return {features:[]};throw Error('unavailable')};
 const lookup=pointZoneReader(db,failing,t,[p]);
 const r=(await fetchStormBrief(failing,t,[p],false,async u=>{if(u===source)return bulletin;throw Error('unavailable')},null,lookup)).reports[0];
 assert.equal(r.pointZoneMapping.cached,true);assert.equal(r.pointZoneMapping.zone,zone);assert.equal(r.pointZoneMapping.source,sourceURL);
 // The text issuance remains subject to its original bulletin clock; a cached
 // zone receipt doesn't extend warning validity or imply clearance.
 assert.equal(r.alertsUnavailable,true);assert.equal(r.textBulletinCheck.zone,'NVZ002');
 const ui=page({now:new Date(t).toISOString()});await ui.settle();
 ui.run('wxState.data='+JSON.stringify({reports:[r],retrievedAt:new Date(t).toISOString()}));
 const html=ui.run('wxRemaining({freshGrid:false,grid:wxState.data.reports[0]})');
 assert.match(html,/Last verified NWS point zone/);assert.ok(html.includes('href="'+sourceURL+'"'));
 const noEvidence=(await fetchStormBrief(failing,t,[p],false,async()=>{throw Error('unavailable')},null,lookup)).reports[0];
 assert.equal(noEvidence.event,null);assert.equal(noEvidence.alertsUnavailable,true);
});

test('durable exact zone receipt is refreshed by official response, never used for mismatched live response, wrong grid or expired clock',async()=>{
 const {pointZoneReader}=await import('../worker/nws-point-receipts.js');
 const p=forecastPoints('upper').find(p=>p.id==='rose'),db=database(),t=Date.parse('2027-02-01T00:00:00Z');
 const z='https://api.weather.gov/zones/forecast/NVZ002',good={geometry:{type:'Point',coordinates:[p.lon,p.lat]},properties:{forecastZone:z,gridId:p.office,gridX:p.x,gridY:p.y}};
 const first=pointZoneReader(db,async()=>good,t,[p]);assert.equal((await first(p)).cached,false);await first.flush();
 const fail=async()=>{throw Error('unavailable')};
 const held=await pointZoneReader(db,fail,t+3600000,[p])(p);assert.equal(held.cached,true);assert.equal(held.checkedAt,new Date(t).toISOString());
 const changed={...p,x:p.x+1};await assert.rejects(pointZoneReader(db,fail,t+3600000,[changed])(changed));
 await assert.rejects(pointZoneReader(db,async()=>({...good,geometry:{type:'Point',coordinates:[p.lon+0.01,p.lat]}}),t+3600000,[p])(p));
 await assert.rejects(pointZoneReader(db,async()=>({...good,properties:{...good.properties,gridY:p.y+1}}),t+3600000,[p])(p));
 await assert.rejects(pointZoneReader(db,fail,t+8*86400000,[p])(p));
});

test('all eighteen bootstrap mappings have exact coordinates and grid identity including differing Alpine and Olympic zones by elevation',async()=>{
 const {pointZoneReader}=await import('../worker/nws-point-receipts.js');
 const ps=['base','mid','upper'].flatMap(forecastPoints),now=Date.parse('2027-01-01T07:30Z'),fail=async()=>{throw Error('unavailable')};
 const lookup=pointZoneReader(null,fail,now,ps),receipts=await Promise.all(ps.map(lookup));
 assert.equal(receipts.length,18);assert.ok(receipts.every(r=>r.cached));
 const zone=(id,band)=>receipts[ps.findIndex(p=>p.id===id&&p.band===band)].zone.split('/').at(-1);
 assert.deepEqual(['base','mid','upper'].map(b=>zone('alpine',b)),['CAZ072','CAZ072','CAZ133']);
 assert.deepEqual(['base','mid','upper'].map(b=>zone('palisades',b)),['CAZ072','CAZ133','CAZ133']);
 const expired=pointZoneReader(null,fail,now+8*86400000,ps);await assert.rejects(expired(ps[0]));
});

test('independent original-warning audit compares exact WSW issue, scoped VTEC and named clause, and detects rolling index change',async()=>{
 const {compareArchivedWarning,checkOriginalWarnings}=await import('../scripts/live-original-warning-agreement.mjs');
 const o=originalWinterOutlook([archiveParse()],archiveRef,'CAZ072',now),report={event:{...archiveRef,currentVerified:true},originalRegionalOutlook:o,originalRegionalZone:'https://api.weather.gov/zones/forecast/CAZ072'};
 assert.equal(compareArchivedWarning(report,archiveReno,now),'matched-original-regional-warning');
 assert.equal(compareArchivedWarning(report,archiveReno.replace('6 to 9','6 to 8'),now),'text-mismatch');
 assert.equal(compareArchivedWarning(report,bulletin,now),'archive-index-no-longer-exact');
 assert.equal(compareArchivedWarning(report,archiveReno.replace('CAZ072-NVZ002','CAZ074-NVZ002'),now),'identity-or-window-mismatch');
 assert.equal(compareArchivedWarning({...report,event:{...report.event,currentConflict:true}},archiveReno,now),'identity-or-window-mismatch');
 assert.equal(compareArchivedWarning({...report,event:null,priorSnowWarnings:[{...archiveRef,ends:archiveRef.end,zone:report.originalRegionalZone}]},archiveReno,now),'matched-original-regional-warning');
 assert.equal(compareArchivedWarning(report,null,now),'source-unavailable');
 const reads=[];
 const r=await checkOriginalWarnings({origin:'https://fixture.test',clock:()=>now,fetcher:async url=>{
  reads.push(url);if(url===o.source)return new Response('<html><pre>'+archiveReno+'</pre></html>');
  const band=url.endsWith('storm-brief')?'upper':url.split('-').at(-1);
  return Response.json({band,retrievedAt:new Date(now).toISOString(),reports:forecastPoints(band).map(p=>({...p,...report}))});
 }});
 assert.equal(r.matched,18);assert.equal(r.independentAlertRequests,0);assert.equal(r.independentArchiveRequests,1);assert.equal(reads.length,4);
});

test('structured warning UUIDs retain exact predecessor and same-zone EXA/EXB cancellation receipt',async()=>{
 const id='30fe646d-f145-4115-9f82-a6c6f60d6733',transitionId='ac228811-936e-4618-a612-782002ed32e9';
 const issued='2026-12-28T18:13:00.000Z',changed='2027-01-01T08:19:00.000Z',t=Date.parse('2027-01-01T22:43:00Z'),zone='https://api.weather.gov/zones/forecast/CAZ072',end='2027-01-02T12:00:00.000Z';
 const transition=`WWUS45 KREV 010819
WSWREV
National Weather Service Reno NV
1219 AM PST Fri Jan 1 2027

CAZ072-NVZ002-021200-
/O.CAN.KREV.BZ.W.0001.000000T0000Z-270102T1200Z/
/O.EXB.KREV.WS.W.0008.000000T0000Z-270102T1200Z/
* WHAT...Additional snow.
* WHERE...Greater Lake Tahoe Area.
$$`;
 const meta=(id,issuanceTime)=>({'@id':'https://api.weather.gov/products/'+id,id,issuingOffice:'KREV',wmoCollectiveId:'WWUS45',productCode:'WSW',issuanceTime}),a=meta(id,issued),b=meta(transitionId,changed);
 const ref={id:'KREV.WS.W.0008',event:'Winter Storm Warning',sent:'2027-01-01T21:00:00.000Z',end};
 const db=database(),requests=[];
 const get=async url=>{requests.push(url);if(url.endsWith('/locations/REV'))return {'@graph':[b,a]};if(url===a['@id'])return {...a,productText:archiveReno};if(url===b['@id'])return {...b,productText:transition};throw Error('bad URL')};
 const read=winterOriginReader(db,null,t,get);
 const [o,repeat]=await Promise.all([read(ref,zone,{includePredecessor:true}),read(ref,zone,{includePredecessor:true})]);
 assert.equal(o.original,null);assert.equal(o.preceding.id,'KREV.BZ.W.0001');assert.equal(o.preceding.productId,id);assert.equal(o.preceding.transition.productId,transitionId);assert.equal(o.preceding.transition.toId,ref.id);assert.equal(o.preceding.transition.action,'EXB');assert.match(o.preceding.what,/6 to 9 feet/);assert.deepEqual(o,repeat);assert.equal(requests.length,3);
 const {compareArchivedWarning,comparePrecedingWarning,checkOriginalWarnings}=await import('../scripts/live-original-warning-agreement.mjs');
 const report={event:{...ref,currentVerified:true},precedingRegionalOutlook:o.preceding,precedingRegionalZone:zone};
 const ra={...a,productText:archiveReno},rb={...b,productText:transition};
 assert.equal(comparePrecedingWarning(report,ra,rb,t),'matched-preceding-regional-warning');
 assert.equal(comparePrecedingWarning(report,ra,{...rb,productText:transition.replace('CAZ072-NVZ002','CAZ073-NVZ002')},t),'transition-scope-mismatch');
 assert.equal(comparePrecedingWarning(report,{...ra,productText:archiveReno.replace('6 to 9','6 to 8')},rb,t),'text-mismatch');
 assert.equal(comparePrecedingWarning(report,ra,{...rb,id:a.id},t),'source-product-identity-mismatch');
 assert.equal(compareArchivedWarning({...report,originalRegionalOutlook:o.preceding,originalRegionalZone:zone},ra,t),'identity-or-window-mismatch');
 const audit=await checkOriginalWarnings({origin:'https://fixture.test',clock:()=>t,fetcher:async url=>{
  if(url===a['@id'])return Response.json(ra);if(url===b['@id'])return Response.json(rb);
  const band=url.endsWith('storm-brief')?'upper':url.split('-').at(-1);
  return Response.json({band,retrievedAt:new Date(t).toISOString(),reports:forecastPoints(band).map(p=>({...p,...report}))});
 }});
 assert.equal(audit.matched,0);assert.equal(audit.precedingMatched,18);assert.equal(audit.precedingReported,18);assert.equal(audit.independentProductRequests,2);
 const browser=page({now:new Date(t).toISOString()});await browser.settle();
 const r={...forecastPoints('upper').find(p=>p.id==='heavenly'),...report};
 browser.run('wxState.data='+JSON.stringify({band:'upper',reports:[r],retrievedAt:new Date(t).toISOString()}));
 const html=browser.run('wxOriginalWarningForecasts()');
 assert.match(html,/Earlier regional snow outlooks/);assert.match(html,/Official warning transition/);assert.match(html,/6 to 9 feet/);
 assert.doesNotMatch(html,/Original regional snow outlooks/);assert.equal(browser.run('wxOriginalWarningEntry(wxState.data.reports[0])'),null);
 browser.run('wxState.data.reports[0].precedingRegionalOutlook.transition.toId="KREV.WS.W.0099"');assert.equal(browser.run('wxOriginalWarningForecasts()'),'');
 const again=winterOriginReader(db,null,t+60000,async()=>{throw Error('should not read')});
 assert.deepEqual(await again(ref,zone,{includePredecessor:true}),o);
 for(const changedText of [transition.replace('CAZ072-NVZ002','CAZ073-NVZ002'),transition.replace('/O.CAN.','/O.CON.'),transition.replace('/O.EXB.','/O.CON.'),transition.replace('/O.EXB.KREV.WS.W.0008','/O.EXB.KREV.WS.W.0009')]){
  const q=winterOriginReader(database(),null,t,async url=>url===b['@id']?{...b,productText:changedText}:get(url));
  assert.equal((await q(ref,zone,{includePredecessor:true})).preceding,null);
 }
 const bad=winterOriginReader(database(),null,t,async url=>url===a['@id']?{...a,id:transitionId,productText:archiveReno}:get(url));
 assert.equal((await bad(ref,zone,{includePredecessor:true})).preceding,null);
});

test('historical product access refusal stops further requests and is cached even when empty',async()=>{
 const db=database(),requests=[],old=[];
 const reader=winterOriginReader(db,async url=>{old.push(url);return archiveReno},now,async url=>{requests.push(url);const e=new Error('Source returned 429');throw e});
 const zone='https://api.weather.gov/zones/forecast/CAZ072';
 assert.equal(await reader(archiveRef,zone),null);assert.equal(requests.length,1);assert.equal(old.length,0);
 const again=winterOriginReader(db,async()=>{throw Error('unexpected fallback')},now+60000,async()=>{requests.push('unexpected');return null});
 assert.equal(await again(archiveRef,zone),null);assert.equal(requests.length,1);
});
