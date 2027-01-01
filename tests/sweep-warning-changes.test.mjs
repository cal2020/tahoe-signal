import test from 'node:test';
import assert from 'node:assert/strict';
import {currentSnowNotice} from '../worker/storms.js';
import {captureForecastSweep,compareSweepSnowAlerts,latestForecastSweep,forecastPoints} from '../worker/forecast-history.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
const now=Date.parse('2027-01-01T08:00:00Z'),at=m=>new Date(now+m*60000).toISOString(),end='2027-01-02T12:00:00.000Z';
const old={status:'Actual',messageType:'Alert',event:'Blizzard Warning',id:'urn:oid:1.2.3',sent:at(-1440),onset:at(-1200),ends:end,expires:at(50),parameters:{VTEC:['/O.NEW.KREV.BZ.W.0001.261231T1200Z-270102T1200Z/']},description:'* WHAT...Heavy snow. Wind gusts up to 100 mph.\n\n* IMPACTS...Travel is very difficult.'};
const next={status:'Actual',messageType:'Alert',event:'Winter Storm Warning',id:'urn:oid:1.2.4',sent:at(19),onset:at(19),ends:end,expires:end,parameters:{VTEC:['/O.EXB.KREV.WS.W.0008.000000T0000Z-270102T1200Z/']},description:'* CHANGES...The Blizzard Warning has been replaced by a Winter Storm Warning due to lower wind speeds.\n\n* WHAT...Additional snow 2 to 6 inches below 7000 feet and 6 to 10 above. Gusts up to 35 mph.\n\n* WHERE...Greater Lake Tahoe.\n\n* IMPACTS...Travel could be very difficult.'};
const clock=at(20),as=(p)=>({verified:true,id:p.parameters.VTEC[0].split('.').slice(2,6).join('.'),event:p.event,source:'https://api.weather.gov/alerts/'+p.id,sent:p.sent,onset:p.onset,end:p.ends,expires:p.expires,notice:currentSnowNotice(p,p.event)});
// IDs are operational VTEC identities, not CAP IDs.
const a={...as(old),id:'KREV.BZ.W.0001'},b={...as(next),id:'KREV.WS.W.0008',onset:null};
const receipt=(minutes,alerts,warningState='ok',extra={})=>({id:'heavenly',band:'upper',checkedAt:at(minutes),snowAlerts:alerts,warningState,...extra});
test('direct NWS regional CHANGES, WHAT and IMPACTS are independent and mixed WHAT uses only the named hazard',()=>{
 const n=currentSnowNotice(next,next.event);assert.match(n.changes,/lower wind speeds/);assert.match(n.what,/6 to 10 above/);assert.doesNotMatch(n.what,/Greater Lake Tahoe|CHANGES/);assert.match(n.impacts,/very difficult/);
 const mixed={...next,description:'* WHAT...For the Winter Weather Advisory, 1 inch. For the Winter Storm Warning, 8 inches.\n* WHERE...Tahoe.'};assert.equal(currentSnowNotice(mixed,next.event).what,'8 inches.');
 assert.equal(currentSnowNotice({...mixed,description:mixed.description+'\n* WHAT...Other amount.'},next.event),null);
 assert.equal(currentSnowNotice({...next,status:'Test'},next.event),null);
});
test('compare exact same target, preserve official replacement during unrelated hazard dispute and subsequent unchanged sweeps',()=>{
 const prior=receipt(2,[a],'disputed'),current=receipt(20,[b],'disputed');const change=compareSweepSnowAlerts(current,prior);
 assert.equal(change.state,'partial');assert.equal(change.changes.length,1);assert.equal(change.changes[0].kind,'official-replacement');assert.equal(change.changes[0].from.id,a.id);assert.equal(change.changes[0].to.id,b.id);
 const later=compareSweepSnowAlerts(receipt(38,[b],'ok'),{...current,recentSnowAlertChanges:change.recent});assert.equal(later.changes.length,0);assert.equal(later.recent.length,1);
 let gap=compareSweepSnowAlerts(receipt(38,[],'unavailable'),{...current,recentSnowAlertChanges:change.recent});assert.equal(gap.state,'partial');assert.equal(gap.changes.length,0);assert.equal(gap.recent.length,1);
 assert.equal(compareSweepSnowAlerts(receipt(20,[b],'ok',{id:'rose'}),prior).recent.length,0);
 assert.equal(compareSweepSnowAlerts(receipt(99,[b],'ok'),{...current,recentSnowAlertChanges:change.recent}).recent.length,0);
});
test('no omission or earlier source issue is a confirmed clearance; same-clock conflicting text stays disputed',()=>{
 const prior=receipt(20,[b]);let result=compareSweepSnowAlerts(receipt(38,[],'unavailable'),prior);assert.equal(result.changes.length,0);assert.equal(result.state,'partial');
 result=compareSweepSnowAlerts(receipt(38,[]),prior);assert.equal(result.changes[0].kind,'prior-not-listed');
 const conflicting={...b,notice:{...b.notice,what:'Additional snow 20 inches.'}};result=compareSweepSnowAlerts(receipt(38,[conflicting]),prior);assert.equal(result.state,'disputed');assert.equal(result.changes[0].kind,'same-issue-dispute');
 const next=compareSweepSnowAlerts(receipt(56,[conflicting]),{...receipt(38,[conflicting]),recentSnowAlertChanges:result.recent,snowAlertConflicts:result.conflicts});assert.equal(next.state,'disputed');assert.equal(next.changes.length,0);
 const persisted=compareSweepSnowAlerts(receipt(100,[conflicting]),{...receipt(82,[conflicting]),snowAlertConflicts:next.conflicts,recentSnowAlertChanges:[]});assert.equal(persisted.state,'disputed');assert.equal(persisted.conflicts.length,1);
 result=compareSweepSnowAlerts(receipt(38,[{...b,sent:at(1)}]),prior);assert.equal(result.state,'partial');assert.equal(result.changes.length,0);
});
test('actual scheduled sweep archives source note and transition; hourly UI groups repeated geographic source and keeps direct links',async()=>{
 const db=database(),fetcher=alert=>url=>{
  if(url.includes('/alerts/active?'))return {features:[{properties:alert}]};if(url.includes('/alerts?'))return {features:[]};
  if(url.includes('/products/types/AFD/'))return {};
  if(url.endsWith('/forecast'))return {properties:{elevation:{value:2500,unitCode:'wmoUnit:m'},updateTime:at(0),periods:[]}};
  if(url.includes('/gridpoints/'))return {properties:{elevation:{value:2500,unitCode:'wmoUnit:m'},updateTime:at(0),snowfallAmount:{uom:'wmoUnit:in',values:[{validTime:at(0)+'/PT24H',value:1}]}}};return {};
 };
 const slot=now+2*60000,first=await captureForecastSweep(db,fetcher(old),slot,slot);assert.equal(first.snowAlerts[0]?.event,'Blizzard Warning');
 const later=await captureForecastSweep(db,fetcher(next),now+20*60000,slot+18*60000);assert.equal(later.snowAlerts[0]?.notice.changes,next.description.split('\n')[0].replace('* CHANGES...',''));assert.equal(later.snowAlertComparison.changes[0]?.kind,'official-replacement');
 const sweep=await latestForecastSweep(db,now+20*60000);const r=sweep.targets.find(x=>x.id===later.id&&x.band===later.band);assert.equal(r.recentSnowAlertChanges.length,1);
 const p=page({now:clock});await p.settle();p.run('state.latestError=false;state.latestForecastSweep='+JSON.stringify({targets:[r,{...r,id:'rose',band:'mid'}]}));const html=p.run('wxHourlyReceipt()');assert.equal((html.match(/Official change note<\/strong>/g)||[]).length,1);assert.match(html,/Observed warning changes · last 75 min · 1 grouped/);assert.match(html,/Official warning replacement/);assert.match(html,/Regional forecast, not measured snow/);assert.match(html,/lower wind speeds/);assert.ok(html.includes(b.source));assert.ok(html.includes(a.source));
});
