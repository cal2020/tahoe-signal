import test from 'node:test';
import assert from 'node:assert/strict';
import {nearbyOperatingDate,parseVailDatedClosures,parseOperationsRSS,parseRelayDatedClosure,parseRelayReopening,mergeOperatingNotices,verifiedSkiClosures} from '../worker/lift-terrain.js';
import {withOperatingAccess} from '../worker/ski-day.js';
import {fetchChpIncidents,parseChpDispatch,reconcileChpHistory} from '../worker/chp.js';
import {northstarWrittenSnow} from '../worker/written-snow.js';
import {palisadesWeatherRSS} from '../worker/storms.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2026-12-31T01:57:00Z');
const source='https://www.skiheavenly.com/explore-the-resort/about-the-resort/hours-of-operation';
test('dated operator closure is independent of lift counts and never rolls into the next ski day',()=>{
 const list=parseVailDatedClosures('<h2>Heavenly Closed December 30</h2><h2>Heavenly Sports Closed January 1</h2>','heavenly',source,now);
 assert.equal(list.length,1);assert.equal(list[0].date,'2026-12-30');
 assert.equal(nearbyOperatingDate('January 1',now),'2027-01-01');
 assert.equal(nearbyOperatingDate('December 10',now),null);
 const feed={overall:{lifts:{open:7,total:27},trails:{open:97,total:113}},reports:[{id:'heavenly'}]};
 const result=withOperatingAccess(feed,{closures:list},now);
 assert.equal(result.overall.access.closed,1);assert.equal(result.overall.trails.open,97);
 assert.equal(result.reports[0].operatingAccess.state,'closed');
 assert.equal(withOperatingAccess(feed,{closures:list},now+24*3600000).overall.access.closed,0);
});
test('dated operations RSS distinguishes closed Palisades from conditional Alpine parking and measured gust',()=>{
 const xml='<rss><item><title>December 30 Operations Update</title><link>https://blog.palisadestahoe.com/operations/december-30-operations-update/</link><pubDate>Wed, 30 Dec 2026 23:00:00 GMT</pubDate><content:encoded><![CDATA[Mountain operations on the Palisades side will remain closed Thursday, December 31. At Alpine, our intention is to open Treeline Cirque to mid-station only, weather and conditions permitting. parking reservations for The Village at Palisades Tahoe will be automatically cancelled. parking capacity may also be reduced. We recorded gust of 184 mph at Ward Peak.]]></content:encoded></item></rss>';
 const r=parseOperationsRSS(xml,now);
 assert.equal(r.closures[0].date,'2026-12-31');assert.deepEqual(r.closures[0].areas,['palisades']);assert.equal(r.closures[0].parkingCancelled,true);
 assert.deepEqual(r.plans[0].areas,['alpine']);assert.equal(r.plans[0].openingTime,null);assert.equal(r.plans[0].parkingLimited,true);
 assert.equal(r.observations[0].mph,184);assert.equal(r.observations[0].observedAt,null);
});
test('Kirkwood relay requires exact dated scoped closure, no carryover into tomorrow',()=>{
 const src='https://lists.merlins.org/archives/kwconditions/2026-December.txt';
 const mbox='From ops@example.test Wed Dec 30 10:00:00 2026\nMessage-ID: <closure@example.test>\nDate: Wed, 30 Dec 2026 10:00:00 -0800\n\nKirkwood Conditions | CLOSED FOR THE DAY (12/30)\n';
 const a=parseRelayDatedClosure(mbox,'kirkwood',src,now);assert.equal(a.length,1);assert.equal(a[0].relayed,true);
 assert.equal(parseRelayDatedClosure(mbox,'kirkwood',src,now+86400000).length,0);
 const all=mergeOperatingNotices([...a,...verifiedSkiClosures]);
 assert.equal(withOperatingAccess({reports:[],overall:{}},{closures:all},now).overall.access.allClosed,true);
});
const log='<Log ID = "261230TK0022"><LogTime>"Dec 30 2026  5:20PM"</LogTime><LogType>"Traffic Hazard"</LogType><Location>"I80 W / Donner Summit"</Location><Area>"Truckee"</Area></Log>';
const xml='<State><Center ID = "SAHB"><Dispatch ID = "TKCC">'+log+'</Dispatch><Dispatch ID = "SACC"></Dispatch></Center></State>';
test('official XML fallback yields dated CHP incidents, and outage retains last-seen without claiming active or cleared',async()=>{
 const g=parseChpDispatch(xml,now);assert.equal(g[0].rows[0].scope,'mountain');assert.equal(g[0].rows[0].direction,'WB');
 const result=await fetchChpIncidents(async url=>String(url).includes('media.chp.ca.gov')?new Response(xml,{headers:{Date:new Date(now).toUTCString()}}):new Response('Unavailable',{status:503}),now,true,true);
 assert.equal(result.incidents.length,1);assert.equal(result.partial,true);assert.equal(result.coverage.find(c=>c.center==='TKCC').sourceMode,'dispatch XML');
 const first=reconcileChpHistory(result,[],now);
 const second=reconcileChpHistory({...result,incidents:[],coverage:result.coverage.map(c=>({...c,status:'unknown'}))},first.history,now+60000);
 assert.equal(second.snapshot.incidents.length,0);assert.equal(second.snapshot.priorIncidents[0].unverified,true);
 // A replay of the same retrieval cannot confirm absence.
 const replay=reconcileChpHistory({...result,incidents:[],coverage:result.coverage},first.history,now+60000);
 assert.equal(replay.snapshot.priorIncidents.length,1);
 const check=at=>({...result,retrievedAt:new Date(at).toISOString(),incidents:[],coverage:result.coverage,dispatchCheck:{...result.dispatchCheck,responseDate:new Date(at).toISOString()}});
 const absent=reconcileChpHistory(check(now+60000),second.history,now+60000);
 assert.equal(absent.snapshot.priorIncidents.length,1);
 assert.equal(reconcileChpHistory(check(now+120000),absent.history,now+120000).snapshot.priorIncidents.length,0);
});
test('Northstar undated narrative is distinct from dated 24-hour total',()=>{
 const html='<h2>December 30 2026</h2><p>Snowfall in the past 24 hours: 23 inches</p><h3>Snow Conditions</h3><p>Variable overall snow conditions are in play—including 3 inches of 24-hour snowfall, a 42-inch base, and 90 inches for the season—so ride with care.</p>';
 const result=northstarWrittenSnow(html,{issuedAt:'2026-12-30T14:12:00Z',stations:[{name:'Summit reporting',last24:'23'}]},now);
 assert.equal(result.last24,'23');assert.equal(result.narrative.last24,'3');assert.equal(result.narrative.issuedAt,null);assert.equal(result.narrativeDifferences[0].reason,'undated-narrative');
 const expected={field:'last24',dated:'23',reportDate:'2026-12-30',issuedAt:null,station:null,undated:'3',reason:'date-or-station-unverified'};
 assert.deepEqual(result.pageDifference,expected);
 assert.deepEqual(northstarWrittenSnow(html,null,now).pageDifference,expected);
 assert.equal(northstarWrittenSnow(html.replace('3 inches of 24-hour','23 inches of 24-hour'),null,now).pageDifference,undefined);
});
test('six official closures suppress raw trail percentages in the primary display',async()=>{
 const a=page({now:new Date(now).toISOString()});await a.settle();
 const closures=[...verifiedSkiClosures,{date:'2026-12-30',areas:['kirkwood'],status:'closed',text:'Kirkwood closed for the day.',source:'https://www.kirkwood.com/'}];
 a.run('updateOperatingNotices('+JSON.stringify({closures})+');liftView.overall={date:"2026-12-30",inDay:true,lifts:{open:0,total:97,percent:0,resorts:5},trails:{open:97,total:624,percent:16,resorts:5}};renderSkiSummary()');
 const h=a.elements.get('todaySkiDay').innerHTML;
 assert.match(h,/Closed today · 6\/6 resorts/);assert.match(h,/No publicly accessible ski terrain/);assert.match(h,/<details><summary>Recorded lift and trail inventory/);
 const before=h.split('<details>')[0];assert.doesNotMatch(before,/16%/);
});

test('weather blog additional forecast and observed storm amount remain independent',()=>{
 const xml='<rss><item><title>Wet Wednesday Morning (Closed)</title><link>https://blog.palisadestahoe.com/weather/wet-wednesday-morning-closed/</link><pubDate>Wed, 30 Dec 2026 16:45:58 GMT</pubDate><content:encoded><![CDATA[If the Friday storm doesn’t completely miss us, we could see additional snowfall of around 30–40 inches near the base after we change back to snow on Wednesday, 40–50 inches near mid-mountain, and 50–60 inches up top by Saturday morning.]]></content:encoded></item></rss>';
 const r=palisadesWeatherRSS(xml,now);assert.equal(r.projection.kind,'additional');assert.deepEqual(r.projection.tiers,[[30,40],[40,50],[50,60]]);
});

test('Heavenly dated reopening is a conditional intention, not a confirmed opening or cancellation of yesterday’s closure',()=>{
 const src='https://lists.merlins.org/archives/hvconditions/2026-December.txt';
 const mb='From ops@example.test Wed Dec 30 17:34:23 2026\nMessage-ID: <reopen@example.test>\nDate: Wed, 30 Dec 2026 17:34:23 -0800\n\nHeavenlyConditions - 5:30PM | MTN UPDATE: Heavenly will reopen Thursday Dec. 31. Weather may impact operations.\n';
 const plans=parseRelayReopening(mb,'heavenly',src,now);
 assert.equal(plans.length,1);assert.equal(plans[0].date,'2026-12-31');
 assert.equal(plans[0].status,'conditional');assert.equal(plans[0].openingTime,null);
 assert.equal(parseRelayReopening(mb,'heavenly',src,now+86400000)[0].date,'2026-12-31');
 assert.equal(parseRelayReopening(mb,'heavenly',src,now+2*86400000).length,0);
});

test('Mt Rose Main Lodge weekday targets stay separate from observed openings and dated closures',async()=>{
 const {parseRoseDatedClosure}=await import('../worker/lift-terrain.js');
 const at=Date.parse('2026-12-31T05:58Z');
 const html='Updated: December 30, 2026 7:04 pm <h3>Mountain Notes</h3> Shooting for Main Lodge Lifts on Thursday. Zephyr Express will be delayed. Northwest Express Scheduled to open 9:00 am Lakeview Express Scheduled to open 9:00 am Wizard Scheduled to open 9:00 am';
 const [r]=parseRoseDatedClosure(html,at);
 assert.equal(r.date,'2026-12-31');assert.equal(r.status,'conditional');
 assert.match(r.text,/Northwest Express.*Lakeview Express.*Wizard.*Zephyr Express delayed.*No lift opening confirmed/);
 assert.equal(parseRoseDatedClosure(html.replace('Thursday','Sunday'),at).length,0);
 assert.equal(parseRoseDatedClosure(html,at+86400000).length,0);
 assert.equal(parseRoseDatedClosure(html.replace('Updated:',''),at).length,0);
 const closed=parseRoseDatedClosure(html+' CLOSED THURSDAY DECEMBER 31',at);
 assert.deepEqual(closed.map(x=>x.status),['closed']);
});
test('fresh CHP mobile and XML disagreements retain unmatched incident IDs without declaring full coverage',async()=>{
 const mobile='<ul><li><h2>Traffic for Truckee</h2></li><li><a href="incident.aspx?id=261230TK0022"><h3>Traffic Hazard</h3><p>Truckee</p><p>I80 W / Donner Summit</p><p>Dec 30 2026 5:20PM</p></a></li><li></li></ul><a href="#">Back to Top</a>';
 const other=log.replaceAll('261230TK0022','261230TK0033').replace('I80 W / Donner Summit','US50 E / SLY PARK RD OFR');
 const fallback=xml.replace(log,other);
 const feed=await fetchChpIncidents(async url=>String(url).includes('media.chp.ca.gov')?new Response(fallback,{headers:{Date:new Date(now).toUTCString()}}):String(url).includes('TKCC')?new Response(mobile):new Response('Unavailable',{status:503}),now,true,true);
 assert.deepEqual(feed.incidents.map(i=>i.id).sort(),['261230TK0022','261230TK0033']);
 const coverage=feed.coverage.find(c=>c.center==='TKCC');assert.equal(coverage.status,'partial');assert.equal(coverage.listingConflict,true);
 assert.deepEqual(coverage.missingInXML,['261230TK0022']);assert.deepEqual(coverage.missingInMobile,['261230TK0033']);
});
