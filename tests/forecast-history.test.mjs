import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
import {captureForecastSweep,fetchForecastBand,forecastPoints,latestForecastSweep} from '../worker/forecast-history.js';
import {localSnowReports,palisadesWeatherRSS} from '../worker/storms.js';
import {gridArchiveReceiptMatches} from '../worker/forecast-grid-archive.js';

const now=Date.parse('2026-12-28T18:00Z'),hour=3600000,at=h=>new Date(now+h*hour).toISOString();
const warning={status:'Actual',event:'Blizzard Warning',messageType:'Alert',sent:at(-2),onset:at(12),ends:at(36),expires:at(24),
 parameters:{VTEC:['/O.NEW.KREV.BZ.W.0001.261229T0600Z-261230T0600Z/']}};
const advisory={...warning,event:'Winter Weather Advisory',onset:at(0),ends:at(12),parameters:{}};
const feed=(issue=0,amount=1,alerts=[advisory,warning])=>url=>{
 if(url.includes('/alerts/active?'))return {features:alerts.map(properties=>({properties}))};
 if(url.includes('/alerts?'))return {features:[]};
 if(!url.includes('/gridpoints/'))return {};
 const elevation={value:2520,unitCode:'wmoUnit:m'},updateTime=at(issue);
 if(url.endsWith('/forecast'))return {properties:{elevation,updateTime,periods:[0,1].map(i=>({
  startTime:at(12+i*12),endTime:at(24+i*12),detailedForecast:'New snow accumulation of 3 to 5 inches possible.'
 }))}};
 return {properties:{elevation,updateTime,snowfallAmount:{uom:'wmoUnit:in',values:
  Array.from({length:30},(_,i)=>({validTime:at(i*6)+'/PT6H',value:amount}))},
  windGust:{uom:'wmoUnit:km_h-1',values:[{validTime:at(0)+'/PT6H',value:100}]} }};
};
test('all 18 targets, real cell elevations, independent sources and identical point windows',async()=>{
 const locations=['base','mid','upper'].flatMap(forecastPoints);
 assert.equal(new Set(locations.map(p=>[p.lat,p.lon].join())).size,18);
 assert.equal(new Set(locations.map(p=>[p.office,p.x,p.y].join())).size,16);
 assert.deepEqual(forecastPoints('base').map(p=>[p.office,p.x,p.y].join('/')),['STO/91/63','REV/35/81','REV/32/97','REV/27/93','REV/28/94','REV/41/98']);
 const db=database();let requests=0;
 const result=await fetchForecastBand(db,url=>{requests++;return url.endsWith('89,85/forecast')?{}:feed()(url)},'upper',now);
 assert.ok(requests<=29);assert.equal(result.historyAvailable,true);
 assert.equal(result.reports[0].gust.value,62);assert.equal(result.reports[0].gridElevationFt,8268);
 assert.equal(result.comparison.rows[3].range,null);assert.equal(result.comparison.rows[0].range.lowInches,6);
 assert.equal(result.comparison.rows[0].range.highInches,10);
 assert.equal(result.reports[0].history.length,2);
});
test('server original survives out-of-order issues, repeated fetches and another device while the advisory leads',async()=>{
 const db=database();
 for(const h of [1,0,1])await fetchForecastBand(db,feed(h,1+h),'upper',now+hour);
 const brief=await fetchForecastBand(db,feed(1,2),'upper',now+hour),r=brief.reports[0];
 assert.equal(r.event.event,'Winter Weather Advisory');assert.equal(r.history.length,4);
 const app=page({now:at(1)});await app.settle();
 app.run('wxState.data='+JSON.stringify(brief)+';wxState.failed=false');
 const html=app.run("wxElevationTable('kirkwood','Kirkwood')");
 assert.match(html,/Blizzard Warning/);assert.match(html,/4″/);assert.match(html,/\+4″ vs/);
 assert.match(app.run('wxHistory()'),/shared/);
 const unverified={...warning,onset:null,effective:at(12)};
 const base=await fetchForecastBand(db,feed(1,2,[unverified]),'base',now+hour);
 assert.equal(base.reports[0].history.length,1);
 assert.equal(base.reports[0].history[0].original,null);assert.equal(base.reports[0].events[0].eventRange,null);
});
test('monitor rotation covers every band, prunes expired data and a D1 outage leaves forecasts available',async()=>{
 const db=database(),seen=new Set();let avalancheReads=0;
 const expires=at(-46*24);
 db.sql.prepare('INSERT INTO evidence_cache VALUES(?,?,?)').run('forecast:heavenly:base:REV/35/81/8268:issue:'+expires,'{}',expires);
 for(let i=0;i<18;i++){
  let calls=0,afd=0;
  const r=await captureForecastSweep(db,url=>{if(url.includes('/products/types/AFD/'))afd++;else if(url==='https://api.avalanche.org/v2/public/products/map-layer/SAC')avalancheReads++;else calls++;return feed()(url)},now+i*60000);
  assert.equal(r.state,'ok');assert.ok(calls<=4);assert.ok(afd<=1);seen.add(r.id+r.band);
 }
 assert.equal(seen.size,18);assert.equal(avalancheReads,1);const status=await latestForecastSweep(db,now+18*60000);assert.equal(status.count,18);assert.equal(status.rawGridArchiveCount,18);assert.equal((await latestForecastSweep(db,now+61*60000)).count,0);assert.equal(db.sql.prepare('SELECT * FROM evidence_cache WHERE observed=?').get(expires),undefined);
 const out=await fetchForecastBand({prepare(){throw Error('storage')}} ,feed(),'mid',now);
 assert.equal(out.historyAvailable,false);assert.equal(out.reports[0].full.inches,2);
});
const xml='<item><title>Here We Go!</title><link>https://blog.palisadestahoe.com/weather/here-we-go/</link><pubDate>Mon, 28 Dec 2026 16:56:20 +0000</pubDate><content:encoded>Storm totals by Saturday morning could be around 53-63 inches at the base, 81-93 inches near mid-mountain, and 99-113 inches up top.</content:encoded></item>';
const lsr={issuanceTime:at(-18),productCode:'LSR',issuingOffice:'KREV',productText:'400 PM PST Sun Dec 27 2026\n0140 PM     Snow             1 W Heavenly Ski Base   38.93N 119.96W\n12/27/2026  M5.0 inch        El Dorado          CA   CoCoRaHS\n\n            Elevation: 6325 feet\n'};
test('dated Palisades forecast and local observers never become resort measurements',async()=>{
 const post=palisadesWeatherRSS(xml,now);assert.deepEqual(post.projection.tiers,[[53,63],[81,93],[99,113]]);
 assert.equal(palisadesWeatherRSS(xml.replace('53-63','75-63'),now).projection,null);
 assert.equal(palisadesWeatherRSS(xml.replace('weather/','operations/'),now),null);
 const reports=localSnowReports(lsr,'REV',now);
 assert.equal(reports.observations[0].observedAt,'2026-12-27T21:40:00.000Z');
 assert.equal(reports.observations[0].provider,'CoCoRaHS');assert.equal(reports.observations[0].elevationFt,6325);
 assert.equal(localSnowReports(lsr,'STO',now).unavailable,true);
 assert.equal(localSnowReports({...lsr,productText:lsr.productText.replace('38.93N','37.43N')},'REV',now).observations.length,0);
 const app=page({now:at(0)});await app.settle();
 app.run('wxState.data='+JSON.stringify({localReports:[reports],palisadesWeather:post,retrievedAt:at(0)})+';wxState.failed=false');
 const html=app.run('wxSeparateSources()');
 assert.match(html,/53–63″/);assert.match(html,/5″ measured/);assert.match(html,/CoCoRaHS/);
 assert.doesNotMatch(app.run("sixAreaTable('measured')"),/53–63″|5″ measured/);
});

test('newer wind bulletin retains earlier snow, newest correction wins, station and period retained',async()=>{
 const {recentSnowReports}=await import('../worker/storms.js');
 const id=i=>'585ab476-419e-4b04-a9ed-eaf0e859464'+i;
 const snow={...lsr,id:id(1),productText:lsr.productText+' Observation Site ID: ABC01\n 24-hr snowfall total.'};
 const next={...snow,id:id(2),issuanceTime:at(-15),productText:snow.productText.replace('M5.0','M6.0')};
 const wind={...lsr,id:id(3),issuanceTime:at(-1),productText:lsr.productText.replace('Snow','Wind')};
 const fetcher=async url=>url.endsWith('/latest')?wind:url.endsWith('/REV')?{'@graph':[snow,next,wind]}:url.endsWith(next.id)?next:snow;
 const r=await recentSnowReports(fetcher,'REV',now);
 assert.equal(r.observations.length,1);
 const [obs]=r.observations;
 assert.equal(obs.stationId,'ABC01');assert.equal(obs.periodHours,24);assert.equal(obs.inches,6);assert.equal(obs.revisions[0].inches,5);assert.equal(obs.revisions[0].source,'https://api.weather.gov/products/'+snow.id);
 assert.ok(obs.source.endsWith(next.id));assert.equal(obs.issuedAt,next.issuanceTime);
 const failed=await recentSnowReports(async url=>url.endsWith('/latest')?lsr:null,'REV',now);
 assert.equal(failed.partial,true);assert.equal(failed.observations[0].periodHours,null);
});
test('Zephyr Cove wind damage stays separate from snow, dated and deduplicated',async()=>{
 const {recentSnowReports}=await import('../worker/storms.js');
 const now=Date.parse('2026-12-31T06:00Z');
 const p={productCode:'LSR',id:'f99929e7-0b74-42af-a653-767b7f861d74',issuingOffice:'KREV',issuanceTime:'2026-12-31T04:33Z',productText:'0833 PM PST\n1230 PM     Non-Tstm Wnd Dmg 1 S Zephyr Cove         38.99N 119.95W\n12/30/2026                   Douglas            NV   Fire Dept/Rescue\n\n            Downed powerlines due to strong winds and snowfall in\n            Zephyr Cove.\n&&\n$$'};
 const prior={...p,id:'a'+p.id.slice(1),issuanceTime:'2026-12-31T04:00Z'};
 const r=await recentSnowReports(async url=>url.endsWith('/latest')?p:url.endsWith(prior.id)?prior:{'@graph':[prior]},'REV',now);
 assert.equal(r.observations.length,0);
 assert.equal(r.windDamage.length,1);
 assert.equal(r.windDamage[0].source,'https://api.weather.gov/products/'+p.id);
 assert.equal(r.windDamage[0].observedAt,'2026-12-30T20:30:00.000Z');
 assert.match(r.windDamage[0].remarks,/Zephyr Cove\.$/);
 for(const text of [p.productText.replace('38.99','37.99'),p.productText.replace('12/30','12/31'),p.productText.replace('12/30','12/29')])assert.equal(localSnowReports({...p,productText:text},'REV',now).windDamage.length,0);
});

test('A delayed grid cannot roll back a newer issue or duplicate its snowfall',async()=>{
 const db=database(),log=[];

for(const h of [0,1,0]){
 const req=url=>{let result=feed(h,1,[warning])(url),s=result.properties?.snowfallAmount;
 if(s){s.uom='wmoUnit:mm';s.values=s.values.slice(2,6).map((x,i)=>({...x,value:[12.7,h?50.8:25.4,0,38.1][i]})).reverse();s.values.push(s.values[0])}
 return result};
 const r=(await fetchForecastBand(db,req,'upper',now+hour)).reports[0];
 log.push({incoming:h,displayIssue:r.issuedAt,archive:r.history.map(e=>[e.issue,e.original?.inches])});
}

 assert.equal(log[2].displayIssue,at(1));
 assert.deepEqual(log[2].archive,[[at(1),4],[at(0),3]]);
});
test('a new device can see the original after an alert ends and 12 newer issues rotate through',async()=>{
 const db=database();
 const original=await fetchForecastBand(db,feed(0,1,[warning]),'upper',now);
 const id=original.reports[0].event.id;
 for(let i=36;i<49;i++)await fetchForecastBand(db,feed(i,2,[]),'upper',now+i*hour);
 const brief=await fetchForecastBand(db,feed(49,2,[]),'upper',now+49*hour);
 for(const r of brief.reports){
  assert.equal(r.event,null);
  const matching=r.history.filter(e=>e.eventId===id&&e.original);
  assert.equal(matching.length,1);
  assert.equal(matching[0].issue,at(0));assert.equal(matching[0].original.inches,4);
 }
 const app=page({now:at(49)});await app.settle();
 app.run('wxState.data='+JSON.stringify(brief)+';wxState.failed=false');
 assert.match(app.run('wxHistory()'),/4″ · pre-storm forecast/);
 assert.doesNotMatch(app.run('wxForecastTable(false)'),/First saved/);
});

test('large local storm bulletin retains older nearby resort corroboration and its notes',async()=>{
 const {localSnowReports,recentSnowReports}=await import('../worker/storms.js');
 const now=Date.parse('2026-12-31T08:52Z'),stamp='2026-12-30T17:12Z',id='af2080a0-147a-4e73-bdbe-29a986cf3299';
 const early=Array.from({length:13},(_,i)=>`0700 AM     Snow             Tahoe Site ${i}            39.30N 120.13W\n12/30/2026  M${i}.0 inch       Placer             CA   Public\n\n`).join('');
 const target='0612 AM     Snow             1 S Northstar Ski Base   39.26N 120.13W\n12/30/2026  M23.0 inch       Placer             CA   Public\n            Elevation: 6881 feet\n\n0600 AM     Snow             3 N Northstar Ski Base   39.32N 120.14W\n12/30/2026  M4.0 inch        Nevada             CA   Public\n\n            Truckee Tahoe Airport measured 4 inches of snow in the\n            past 24 hours.\n\n0640 AM     Snow             Palisades Tahoe Ski Bas  39.19N 120.24W\n12/30/2026  M16.0 inch       Placer             CA   Public\n\n            16 inches measured at the base and 19 inches measured at\n            the summit.\n            Elevation: 6464 feet\n';
 const p={issuanceTime:stamp,id,productCode:'LSR',issuingOffice:'KREV',productText:'911 AM PST Wed Dec 30 2026\n'+early+target};
 const r=localSnowReports(p,'REV',now);
 assert.equal(r.observations.length,16);
 assert.equal(r.observations.find(v=>v.place==='1 S Northstar Ski Base').inches,23);
 assert.equal(r.observations.find(v=>v.place==='3 N Northstar Ski Base').periodHours,24);
 assert.match(r.observations.find(v=>v.place==='Palisades Tahoe Ski Bas').remarks,/19 inches measured at the summit/);
 const combined=await recentSnowReports(async url=>url.endsWith('/latest')?p:{'@graph':[p]},'REV',now);
 assert.equal(combined.observations.length,16);assert.equal(combined.partial,false);
 const app=page({now:new Date(now).toISOString()});await app.settle();
 app.run('wxState.data='+JSON.stringify({localReports:[combined],retrievedAt:new Date(now).toISOString()})+';wxState.failed=false');
 const html=app.run('wxSeparateSources()');
 assert.match(html,/1 S Northstar Ski Base/);assert.match(html,/23″ measured/);assert.match(html,/19 inches measured at the summit/);
 assert.doesNotMatch(app.run("sixAreaTable('measured')"),/23″ measured/);
});
test('same-issue LSR amounts are disputed and unlike periods remain separate',async()=>{
 const {recentSnowReports}=await import('../worker/storms.js');
 const row='0140 PM     Snow             1 W Heavenly Ski Base   38.93N 119.96W\n12/27/2026  M5.0 inch        El Dorado          CA   CoCoRaHS\n            Elevation: 6325 feet\n';
 const p={...lsr,id:'af2080a0-147a-4e73-bdbe-29a986cf3299',productText:'400 PM PST\n'+row+row.replace('M5.0','M7.0')+row.replace('M5.0','M8.0')+'            24-hour snowfall total.\n'};
 const report=await recentSnowReports(async url=>url.endsWith('/latest')?p:{'@graph':[p]},'REV',now);
 assert.equal(report.observations.length,2);
 const dispute=report.observations.find(x=>x.periodHours===null);
 assert.equal(dispute.sameIssueConflict,true);assert.equal(dispute.revisions[0].inches,7);
 assert.equal(report.observations.find(x=>x.periodHours===24).inches,8);
 const app=page({now:at(0)});await app.settle();
 app.run('wxState.data='+JSON.stringify({localReports:[report],retrievedAt:at(0)})+';wxState.failed=false');
 assert.match(app.run('wxSeparateSources()'),/Disputed.*Same observation, alternate bulletins/s);
});

test('unattended regional discussion rotation checks each office independently, retains issue clocks and distinguishes text revisions from verified conditions',async()=>{
 const db=database(),clock=now+3*hour,seen=new Set(),issues={REV:at(0),STO:at(0),MTR:at(0)};
 const source=(office,round)=>({
  id:'585ab476-419e-4b04-a9ed-eaf0e859464'+({REV:1,STO:2,MTR:3}[office]),
  productCode:'AFD',issuingOffice:'K'+office,issuanceTime:issues[office],
  productText:'.KEY MESSAGES...\nHeavy snow in Sierra.\n&&\n.DISCUSSION...\n'+(office==='REV'&&round>=2?'Mountain travel remains severely hazardous.':'Mountain travel is hazardous.')+'\n\n...Next Weekend and Beyond...\n'+(office==='STO'&&round>=2?'More snow expected Sunday.':'Another storm possible next week.')+'\n&&'
 });
 const rotation=async round=>{
  for(let i=0;i<18;i++){
   let extra=0;await captureForecastSweep(db,url=>{
    if(url.includes('/products/types/AFD/')){
     const office=url.split('/').at(-2);seen.add(office);extra++;
     if(round===2&&office==='MTR')throw Error('AFD down');
     return source(office,round);
    }
    // A grid outage must not skip the independent AFD capture.
    if(round===2&&url.includes('/gridpoints/'))throw Error('grid down');
    return feed()(url);
   },clock+(round*18+i)*60000);
   assert.ok(extra<=1);
  }
  return latestForecastSweep(db,clock+(round+1)*18*60000);
 };
 let r=await rotation(0);assert.deepEqual([...seen].sort(),['MTR','REV','STO']);assert.equal(r.discussionCount,3);
 assert.ok(r.discussions.every(d=>d.comparison==='unverified'&&d.productSource.includes('/products/')));
 r=await rotation(1);assert.ok(r.discussions.every(d=>d.comparison==='same-issue'));
 issues.STO=new Date(clock+36*60000).toISOString();
 r=await rotation(2);
 assert.equal(r.count,0);assert.equal(r.discussionCount,1);
 assert.equal(r.discussions.find(d=>d.office==='REV').state,'disputed');
 assert.equal(r.discussions.find(d=>d.office==='STO').comparison,'new-issue-revised-excerpts');
 assert.equal(r.discussions.find(d=>d.office==='MTR').state,'unavailable');
 r=await rotation(3);
 assert.equal(r.discussions.find(d=>d.office==='REV').state,'disputed');
 assert.equal(r.discussions.find(d=>d.office==='MTR').comparison,'unverified');
 const app=page({now:new Date(clock+72*60000).toISOString()});await app.settle();
 app.run('state.latestError=false;state.latestForecastSweep='+JSON.stringify(r)+';wxState.data=null;wxState.failed=true');
 assert.match(app.run('wxDiscussionReceipt()'),/2\/3 current.*same-issue discrepancy/s);
 const html=app.run('wxDiscussion()');assert.match(html,/Archived discussion.*Conflicting excerpts.*Mountain travel remains severely hazardous.*Competing same-issue excerpts.*Mountain travel is hazardous/s);
 assert.match(html,/Later storm outlook.*More snow expected Sunday/s);
 assert.match(html,/href="https:\/\/api.weather.gov\/products\/585ab476-419e-4b04-a9ed-eaf0e8594641"/);
 assert.match(html,/href="https:\/\/forecast.weather.gov\/product.php/);
 const stale=await latestForecastSweep(db,clock+120*60000);assert.equal(stale.discussionCount,0);
});


test('shared history adds newly aligned windows for the same issue while preserving first observations',async()=>{
 const db=database();
 const first=(await fetchForecastBand(db,feed(0,1,[warning]),'upper',now)).reports[0];
 assert.equal(first.next24.inches,4);
 const later=(await fetchForecastBand(db,feed(0,1,[warning]),'upper',now+6*hour)).reports[0];
 assert.equal(later.history[0].issue,at(0));assert.equal(later.history.length,1);
 const windows=later.history[0].windows;
 assert.equal(windows.find(w=>w.start===at(0)&&w.end===at(24)).capturedAt,at(0));
 assert.equal(windows.find(w=>w.start===at(6)&&w.end===at(30)).capturedAt,at(6));
 assert.equal(later.gridDisputes,undefined);assert.equal(later.stale,false);
 assert.equal(later.history[0].original.inches,4);
});

test('same-issued exact forecast conflicts persist across retries and do not replace the earliest original',async()=>{
 const db=database();
 const read=(issue,amount,check)=>fetchForecastBand(db,feed(issue,amount,[warning]),'upper',now+check*hour);
 await read(0,1,0);
 const disputed=await read(0,2,1),r=disputed.reports[0];
 assert.equal(disputed.historyAvailable,true);assert.equal(r.stale,true);
 const d=r.gridDisputes.find(w=>w.start===at(12)&&w.end===at(36));
 assert.deepEqual(d.variants.map(v=>v.inches).sort((a,b)=>a-b),[4,8]);
 assert.equal(d.variants.find(v=>v.inches===4).capturedAt,at(0));
 assert.equal(d.variants.find(v=>v.inches===8).capturedAt,at(1));
 assert.equal(r.history[0].original.inches,4);
 assert.equal((await read(0,1,2)).reports[0].stale,true);
 const app=page({now:at(2)});await app.settle();
 app.run('wxState.data='+JSON.stringify(disputed)+';wxState.data.retrievedAt='+JSON.stringify(at(2))+';wxState.failed=false');
 const html=app.run('wxForecastTable(false)');
 assert.match(html,/Same-issued snowfall forecast disputed/);
 assert.match(html,/Disputed · same issue.*4″.*8″/s);
 assert.match(app.run('wxHistory()'),/Disputed · same issue/);
 const newer=await read(2,3,2),q=newer.reports[0];
 assert.equal(q.gridDisputes,undefined);assert.equal(q.stale,false);
 app.run('wxState.data='+JSON.stringify(newer)+';wxState.failed=false');
 assert.equal(app.run('wxInfo("kirkwood").freshGrid'),true);
 assert.equal(app.run('wxOriginal(wxState.data.reports[0]).original.disputed'),true);
 assert.equal(app.run('wxPrevious(wxState.data.reports[0],wxState.data.reports[0].full)'),null);
});

test('local ledger preserves conflicting exact windows if shared history is temporarily unavailable',async()=>{
 const app=page({now:at(1)});await app.settle();
 const r=(await fetchForecastBand(null,feed(0,1,[warning]),'upper',now)).reports[0];
 const next={...r,full:{...r.full,inches:8}};
 app.run('wxRecord('+JSON.stringify({retrievedAt:at(0),reports:[r]})+');wxRecord('+JSON.stringify({retrievedAt:at(1),reports:[next]})+');wxState.data='+JSON.stringify({retrievedAt:at(1),reports:[next]})+';wxState.failed=false');
 assert.equal(app.run('wxInfo("kirkwood").freshGrid'),false);
 assert.match(app.run('wxForecastTable(false)'),/Same-issued snowfall forecast disputed/);
});

test('Dec 31 LSR ranges and multiple elevations retain narrative and explicit 24h measurement window',async()=>{
 const now=Date.parse('2026-12-31T16:02Z');
 const p={productCode:'LSR',issuingOffice:'KREV',issuanceTime:'2026-12-31T15:58Z',id:'eb7a799c-4806-4721-b4ae-c0c5efe8732e',productText:`0758 AM PST
0658 AM     Snow             Mt. Rose Ski Base        39.32N 119.89W
12/31/2026  M27.0 inch       Washoe             NV   Public

            Mt Rose ski resort measured 27 to 30 inches in the past
            24 hours. Elevation: 8543 feet.

0700 AM     Snow             Palisades Tahoe Ski Bas  39.19N 120.27W
12/31/2026  M17.0 inch       Placer             CA   Public

            Palisades ski resort measured 14 inches at the base,
            17 inches mid-mountain, and 26 inches at the summit.
            Elevation: 6464 feet.
&&
$$`};
 const result=localSnowReports(p,'REV',now),rose=result.observations.find(x=>x.place==='Mt. Rose Ski Base'),pal=result.observations.find(x=>x.place.startsWith('Palisades'));
 assert.equal(rose.periodHours,24);assert.deepEqual(rose.range,{low:27,high:30});assert.equal(rose.inches,27);
 assert.equal(pal.multiStation,true);assert.equal(pal.periodHours,null);assert.equal(pal.inches,17);
 const app=page({now:new Date(now).toISOString()});await app.settle();
 app.run('wxState.data='+JSON.stringify({retrievedAt:new Date(now).toISOString(),reports:[],localReports:[result]})+';wxState.failed=false');
 const html=app.run('wxSeparateSources()');
 assert.match(html,/27–30″ measured/);assert.match(html,/17″ bulletin magnitude · see elevation breakdown/);
 assert.match(html,/14 inches at the base, 17 inches mid-mountain, and 26 inches at the summit/);
});

test('independent forecast receipt distinguishes verified grid captures from disputed warning geography and point text',async()=>{
 const db=database();
 // Reproduce the live Dec 31 receipt: 18 quantitative grids are usable while
 // 12 point-alert queries return a geographic scope contradiction.
 const mismatch={...warning,event:'Avalanche Warning',description:'The following areas: CAZ073. * WHAT... Avalanche danger.',geocode:{UGC:['NVZ002']}};
 for(let i=0;i<18;i++){
  const r=await captureForecastSweep(db,feed(0,1,i<12?[warning,mismatch]:[warning]),now+i*60000);
  assert.equal(r.gridState,'ok');assert.equal(r.pointState,'ok');
  assert.equal(r.warningState,i<12?'disputed':'ok');assert.equal(r.state,i<12?'partial':'ok');
 }
 const clock=now+18*60000,receipt=await latestForecastSweep(db,clock);
 assert.deepEqual([receipt.count,receipt.gridCount,receipt.warningCount,receipt.pointCount,receipt.rawGridArchiveCount],[6,18,6,18,18]);
 const ui=page({now:new Date(clock).toISOString()});await ui.settle();
 ui.run('state.latestError=false;state.latestForecastSweep='+JSON.stringify(receipt));
 assert.match(ui.run('wxHourlyReceipt()'),/NWS grid archive 18\/18 · all-hazard checks 6\/18 · point forecasts 18\/18/);
 const target=receipt.targets.find(r=>r.state==='partial');
 const key='forecast-sweep:'+target.id+':'+target.band;
 const {...legacy}=target;delete legacy.gridState;delete legacy.warningState;delete legacy.pointState;
 db.sql.prepare('UPDATE evidence_cache SET payload=? WHERE cache_key=?').run(JSON.stringify(legacy),key);
 const mixed=await latestForecastSweep(db,clock);
 assert.equal(mixed.gridCount,17);assert.equal(mixed.warningCount,6);assert.equal(mixed.pointCount,17);
 assert.equal(mixed.targets.find(r=>r.id===target.id&&r.band===target.band).gridState,'not-recorded');
 const stale=await latestForecastSweep(db,clock+31*60000);
 assert.deepEqual([stale.gridCount,stale.warningCount,stale.pointCount],[0,0,0]);
});

test('forecast grid outage, point-text failure and same-issue dispute remain separate from warning-source coverage',async()=>{
 const db=database();
 let result=await captureForecastSweep(db,url=>url.includes('/gridpoints/')&&!url.endsWith('/forecast')?{}:feed()(url),now);
 assert.deepEqual([result.gridState,result.warningState,result.pointState,result.state],['unavailable','ok','ok','unavailable']);
 result=await captureForecastSweep(db,url=>url.endsWith('/forecast')?{}:feed()(url),now+18*60000);
 assert.deepEqual([result.gridState,result.warningState,result.pointState,result.state],['ok','ok','unavailable','partial']);
 result=await captureForecastSweep(db,feed(0,2),now+36*60000);
 assert.deepEqual([result.gridState,result.warningState,result.pointState,result.state],['disputed','ok','ok','disputed']);
});

test('hourly resort receipt labels separately timed live forecast sweep and its actual capture range',async()=>{
 const clock=now+18*60000,ui=page({now:new Date(clock).toISOString()});await ui.settle();
 const prior=new Date(now-21*60000).toISOString(),start=new Date(now+1000).toISOString(),end=new Date(now+17*60000).toISOString();
 const report={checkedAt:prior,snow:[],lifts:[]};
 const sweep={targets:[{id:'kirkwood',band:'base',state:'ok',checkedAt:start},{id:'rose',band:'upper',state:'ok',checkedAt:end}]};
 ui.run('state.latestError=false;state.latestHourly='+JSON.stringify(report)+';state.latestForecastSweep='+JSON.stringify(sweep));
 const html=ui.run('wxHourlyReceipt()');
 assert.match(html,/Hourly source check.*Latest forecast sweep \(separate\): NWS grid archive 2\/18/);
 assert.match(html,/Latest sweep check times .* – .*; separate from the hourly resort check/);
 for(const t of [prior,start,end])assert.ok(html.includes(ui.run('dateTime('+JSON.stringify(t)+')')));
 assert.match(html,/<\/small><\/div><div><small class="wx-older">Between-hour snow archive/);
});

test('original scorecard archives exact pre-onset cumulative buckets and never substitutes a later issue or prorates',async()=>{
 const db=database();
 const first=await fetchForecastBand(db,feed(0,1,[warning]),'upper',now);
 const original=first.reports[0].history.find(e=>e.original);
 assert.deepEqual(original.windows.filter(w=>w.start===at(12)&&w.end<at(36)).map(w=>[w.end,w.inches]),[[at(18),1],[at(24),2],[at(30),3]]);
 const later=await fetchForecastBand(db,feed(13,4,[warning]),'upper',now+20*hour);
 const app=page({now:at(20)});await app.settle();app.run('wxState.data='+JSON.stringify(later)+';wxState.failed=false');
 const result=app.run("(()=>{const r=wxState.data.reports[0],o=wxOriginal(r),w=wxOriginalElapsed(r,o,Date.now());return {amount:w?.inches,end:w?.end,issue:o.issue}})()");
 assert.equal(result.amount,1);assert.equal(result.end,at(18));assert.equal(result.issue,at(0));
 assert.match(app.run('wxForecastTable(false)'),/Expected so far \(original\)/);assert.match(app.run('wxForecastTable(false)'),/Original issue/);
 assert.match(app.run('wxForecastTable(false)'),/Alert ends/);
 app.run("for(const r of wxState.data.reports)for(const e of r.history)if(e.original)e.windows=e.windows.filter(w=>w.end===e.original.end&&w.start===e.original.start);wxState.ledger=[]");
 assert.match(app.run('wxForecastTable(false)'),/Original within-storm amounts not archived/);
});

test('elapsed forecast advances after resort reports and retains a separate storm cutoff only for a published storm amount',async()=>{
 const activeWarning={...warning,expires:at(36)};
 const db=database();
 await fetchForecastBand(db,feed(0,1,[activeWarning]),'upper',now);
 const later=await fetchForecastBand(db,feed(13,4,[activeWarning]),'upper',now+26*hour);
 const app=page({now:at(26)});await app.settle();
 app.run('wxState.data='+JSON.stringify(later)+';wxState.failed=false');
 const render=(station,t=19)=>app.run(`(()=>{const grid=wxState.data.reports[0];return wxExpectedSoFar({grid,station:${JSON.stringify(station)},snow:{issuedAt:'${at(t)}'}},wxOriginal(grid))})()`);
 const daily=render({last24:5});
 assert.match(daily,/2″.*Check time/);assert.doesNotMatch(daily,/At resort report/);
 assert.match(render({storm:0}),/2″.*Check time.*1″.*At resort report publication.*measurement window may differ.*before report/);
 assert.match(render({storm:'3–5'},14),/2″.*no complete archived interval/);
 assert.match(render({storm:2},25),/same complete interval/);
 assert.doesNotMatch(render({storm:2},28),/At resort report/);
 assert.doesNotMatch(render({storm:4,measurementErrors:['storm']}),/At resort report/);
 // The measurement can end hours before the report is published. Use the
 // actual explicit cutoff, with a qualified amount allowed as context only.
 const source='https://example.test/official-stake',station={name:'Summit board',elevationFt:8268,storm:'3–5',last24:2};
 const identity=JSON.stringify([station.name,station.elevationFt,null]);
 const receipt=(amount,start,end)=>({start:at(start),end:at(end),issuedAt:at(25),source,stationKey:identity,quantity:'new-snowfall',unit:'in',evidence:'explicit-publisher-window',method:'Manual stake reading',amount});
 station.measurementWindows={storm:receipt('3–5',12,19),last24:receipt(2,-5,19)};
 const snow={id:'kirkwood',source,issuedAt:at(25),observedAt:at(26),stations:[station]};
 const view=()=>app.run(`(()=>{const grid=wxState.data.reports[0],snow=${JSON.stringify(snow)},c={grid,snow,station:snow.stations[0],old:false};return {elapsed:wxExpectedSoFar(c,wxOriginal(grid)),report:wxStormReport(c),detail:snowStationWindowNote(c),exact:snowExactWindow(c,'storm')}})()`);
 let x=view();
 assert.match(x.elapsed,/2″.*Check time.*1″.*At published storm measurement cutoff.*measured from.*Summit board.*before measurement cutoff/);
 assert.doesNotMatch(x.elapsed,/At resort report publication|forecast error/);
 assert.match(x.report,/3–5″.*Measured window.*Manual stake reading.*Separate 24h report.*Measured window/);
 assert.match(x.detail,/Published measurement windows.*24h.*Manual stake reading.*Resort storm/);
 assert.equal(x.exact,null);
 station.measurementWindows.storm.start=at(13);
 assert.match(view().elapsed,/different warning start/);
 station.measurementWindows.storm.amount='5–7';
 x=view();
 assert.match(x.elapsed,/At resort report publication.*cutoff not verified/);
 assert.doesNotMatch(x.report,/3–5″.*Measured window.*Separate 24h report/);
 station.measurementErrors=['storm'];
 assert.doesNotMatch(view().elapsed,/At resort report|At published storm measurement cutoff/);
});

test('opening issue sibling survives rotation but different warnings and later issues stay separate from the original score',async()=>{
 const db=database(),active={...warning,expires:at(36)};
 const first=await fetchForecastBand(db,feed(0,1,[active]),'upper',now);
 const record=first.reports[0].history[0],scope='forecast:'+record.id+':upper:'+record.key+':';
 // Simulate a legacy aggregate with its exact first interval under another advisory.
 db.sql.prepare("UPDATE evidence_cache SET payload=json_set(json_remove(payload,'$.originalIntervals'),'$.windows',json_array(json_extract(payload,'$.original'))) WHERE cache_key LIKE ?").run(scope+'%');
 const sibling={...record,eventId:'another',original:null,windows:[{start:at(12),end:at(18),inches:1}]};
 db.sql.prepare('INSERT INTO evidence_cache VALUES(?,?,?)').run(scope+'issue:'+at(0)+'|other',JSON.stringify(sibling),at(0));
 await fetchForecastBand(db,feed(1,2,[active]),'upper',now+hour);
 for(let i=13;i<=26;i++)await fetchForecastBand(db,feed(i,4,[active]),'upper',now+i*hour);
 const r=(await fetchForecastBand(db,feed(26,4,[active]),'upper',now+26*hour)).reports[0];
 const app=page({now:at(26)});await app.settle();
 const show=grid=>app.run(`(()=>{const grid=${JSON.stringify(grid)};return wxExpectedSoFar({grid},wxOriginal(grid))})()`);
 assert.match(show(r),/Original total to date unavailable.*Different warning or warning window.*not the original storm score.*1″/);
 assert.doesNotMatch(show(r),/1″.*Original issue/);
 const without={...r,history:r.history.filter(h=>h.eventId!=='another')};
 assert.match(show(without),/Original total to date unavailable.*Separate pre-storm forecast.*4″/);
 const noEarly={...without,history:without.history.filter(h=>h.issue!==at(1))};
 assert.doesNotMatch(show(noEarly),/Separate pre-storm forecast|4″/);
 assert.doesNotMatch(show({...noEarly,history:[...noEarly.history,{...sibling,key:'wrong'}]}),/1″/);
});

test('unrounded opening grid recovers a lost interval index only with a complete matching source record',async()=>{
 const db=database();
 await fetchForecastBand(db,feed(0,0.16,[warning]),'upper',now);
 const row=db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key LIKE 'forecast:kirkwood:upper:%:original:%' AND json_extract(payload,'$.issue')=?").get(at(0));
 const original=JSON.parse(row.payload),{restoreOriginalWindows}=await import('../worker/forecast-history.js');
 assert.equal(original.originalIntervals.length,4);
 assert.deepEqual(restoreOriginalWindows(original).map(w=>w.inches),[0.2,0.3,0.5,0.6]);
 for(const intervals of [original.originalIntervals.slice(1),original.originalIntervals.slice(0,-1),[...original.originalIntervals].reverse(),original.originalIntervals.map(w=>({...w,inches:1}))]){
  assert.deepEqual(restoreOriginalWindows({...original,originalIntervals:intervals}),[]);
 }
 db.sql.exec("UPDATE evidence_cache SET payload=json_set(payload,'$.windows',json('[]')) WHERE cache_key LIKE 'forecast:kirkwood:upper:%' AND json_type(payload,'$.originalIntervals')='array'");
 const next=await fetchForecastBand(db,feed(1,3,[warning]),'upper',now+hour);
 const recovered=next.reports[0].history.find(e=>e.issue===at(0));
 assert.equal(recovered.windows.find(w=>w.end===at(24)).inches,0.3);
});

test('Kirkwood legacy day minus prior advisory is separate same-issue context, never the original score',async()=>{
 const app=page({now:at(75)});await app.settle();
 const period=(a,b,inches)=>({start:at(a),end:at(b),inches});
 const full=period(18,114,119.7),base={id:'kirkwood',key:'STO/91/62/8583',band:'upper',issue:at(3),original:full,start:full.start,end:full.end,eventId:'storm',windows:[full,period(12,36,11.4),period(36,60,44.4),period(60,84,38.3)]};
 const advisory={...base,eventId:'advisory',original:null,windows:[period(12,18,1.9)]};
 const run=history=>app.run(`(()=>{const r={id:'kirkwood',band:'upper',office:'STO',x:91,y:62,gridElevationFt:8583,history:${JSON.stringify(history)}};const w=wxOtherWarningElapsed(r,r.history[0],Date.now());return w&&{...w,html:wxWindowCell(r,w),strict:wxOriginalElapsed(r,r.history[0],Date.now())}})()`);
 const result=run([base,advisory]);
 assert.equal(result.inches,53.9);assert.equal(result.end,at(60));assert.equal(result.strict,null);
 assert.match(result.html,/≈ 53.9″.*Subtract before onset.*±0.15″/);
 for(const change of [{issue:at(4)},{key:'STO/91/63/8268'},{windows:[period(13,18,1.9)]},{windows:[period(12,18,1.9),period(12,18,2)]}])assert.equal(run([base,{...advisory,...change}]),null);
 assert.equal(run([{...base,windows:[full,period(12,36,11.4),period(37,60,44.4)]},advisory]).inches,9.5);
});

test('elapsed forecast can subtract a contiguous original suffix, never a later issue or an incomplete tail',async()=>{
 const app=page({now:at(75)});await app.settle();
 const period=(a,b,inches)=>({start:at(a),end:at(b),inches});
 const full=period(18,114,119.7);
 const original={id:'kirkwood',key:'STO/91/62/8583',band:'upper',issue:at(3),original:full,start:full.start,end:full.end,eventId:'storm',windows:[full]};
 const run=(windows,change={},cut=75)=>app.run(`(()=>{
  const r={id:'kirkwood',band:'upper',office:'STO',x:91,y:62,gridElevationFt:8583,history:${JSON.stringify([original,{...original,original:null,windows,...change}])}};
  const w=wxOriginalElapsed(r,r.history[0],Date.parse('${at(cut)}'));return w&&{...w,html:wxWindowCell(r,w)};
 })()`);
 const tail=period(60,114,65.8);
 const subtracted=run([tail]);
 assert.equal(subtracted.inches,53.9);assert.equal(subtracted.end,at(60));
 assert.match(subtracted.html,/≈ 53.9″.*119.7″.*Subtract later hours.*65.8″.*±0.10″/);
 assert.equal(run([tail],{},60).inches,53.9);
 assert.equal(run([tail],{},59),null);
 assert.equal(run([tail],{},115).inches,119.7);
 assert.equal(run([tail],{eventId:'other'},115).inches,119.7);
 assert.equal(run([tail],{eventId:null}),null);
 assert.equal(run([period(18,114,120)],{eventId:'other'},115),null);
 for(const change of [{issue:at(4)},{id:'rose'},{band:'base'},{key:'STO/91/62/8200'},{eventId:'other'},{end:at(115)},{start:at(17)}])assert.equal(run([tail],change),null);
 const split=run([period(84,114,27.5),period(60,84,38.3)]);
 assert.equal(split.inches,53.9);assert.match(split.html,/±0.15″/);
 assert.equal(run([period(84,114,27.5),period(60,83,38.3)]),null);
 assert.equal(run([period(60,113,65.8)]),null);
 const direct=run([period(18,60,54),tail]);
 assert.equal(direct.inches,54);assert.doesNotMatch(direct.html,/How calculated/);
});

test('conflicting elapsed paths cannot fall back to a direct or separate amount',async()=>{
 const app=page({now:at(75)});await app.settle();
 const period=(a,b,inches)=>({start:at(a),end:at(b),inches});
 const full=period(18,114,119.7);
 const base={id:'kirkwood',key:'STO/91/62/8583',band:'upper',issue:at(3),original:full,start:full.start,end:full.end,eventId:'storm'};
 for(const windows of [
  [period(18,36,9),period(36,60,45),period(18,60,5)],
  [period(18,60,150)],
  [period(18,36,9),period(18,60,1)],
  [period(18,36,9),period(18,60,8.9)],
  [period(18,60,5),period(60,114,65.8)],
  [period(18,60,5),period(18,60,6)],
  [period(18,60,5),period(36,48,7)]
 ]){
  const history=[{...base,windows:[full,...windows]},{...base,issue:at(4),windows:[period(18,60,55)]}];
  const result=app.run(`(()=>{
   const grid={id:'kirkwood',band:'upper',office:'STO',x:91,y:62,gridElevationFt:8583,event:{id:'storm',startVerified:true,start:'${full.start}',end:'${full.end}'},history:${JSON.stringify(history)}};
   const o=wxOriginal(grid);
   return {amount:wxOriginalElapsed(grid,o,Date.now()),html:wxExpectedSoFar({grid},o)};
  })()`);
  assert.equal(result.amount,null);assert.match(result.html,/intervals conflict/);assert.doesNotMatch(result.html,/″|Separate pre-storm forecast/);
 }
});

test('elevation storm detail uses each band retrieval clock and preserves verified snow-only and historical cutoffs',async()=>{
 const checkedAt=at(5/60),end=at(12),start=at(-1),part={start:at(6),end,inches:7};
 const source='https://api.weather.gov/alerts/urn:oid:1.2.3.4',active={id:'KREV.BZ.W.0001',event:'Blizzard Warning',start,end,expires:at(3),source,currentVerified:true,startVerified:true};
 const base={id:'kirkwood',band:'base',office:'STO',x:1,y:2,gridElevationFt:8000,issuedAt:at(-1),alertsUnavailable:true,event:active,events:[{event:active}],remaining:{start:checkedAt,end,inches:null},remainingComplete:part};
 const historical={id:'kirkwood',band:'mid',office:'STO',x:3,y:4,gridElevationFt:9000,issuedAt:at(-1),alertsUnavailable:true,event:null,events:[],priorSnowWarnings:[{end,ends:end,source}],priorProjection:{currentStatus:'unverified',end,sources:[source],remaining:{start:at(0),end,inches:null},remainingComplete:{...part,inches:8}}};
 const upper={...base,band:'upper',gridElevationFt:10000,x:5,y:6,event:{...active,currentConflict:true,currentVerified:false},events:[]};
 const app=page({now:at(10/60)});await app.settle();
 app.run('wxState.failed=false;wxState.data='+JSON.stringify({retrievedAt:at(10/60),reports:[upper]})+';wxBands.base='+JSON.stringify({retrievedAt:checkedAt,reports:[base]})+';wxBands.mid='+JSON.stringify({retrievedAt:at(0),reports:[historical]}));
 const html=app.run("wxElevationTable('kirkwood','Kirkwood')");
 assert.match(html,/Storms &amp; remaining forecast/);
 assert.match(html,/Verified snow-warning window · other warning coverage incomplete/);assert.match(html,/7″/);assert.match(html,/Dec 28, 10:05 AM – 4:00 PM PT/);
 assert.match(html,/last stated hazard end · current warning unverified/);assert.match(html,/8″/);assert.match(html,/Dec 28, 10:00 AM – 4:00 PM PT/);
 assert.match(html,/Conflicting warning windows/);
});

test('exact target links and grid identities distinguish shared office cells from equal heights across office boundaries',async()=>{
 const app=page({now:at(0)});await app.settle();
 const bands={};
 for(const band of ['base','mid','upper'])bands[band]={retrievedAt:at(0),reports:forecastPoints(band).map(r=>({...r,source:'https://api.weather.gov/gridpoints/'+r.office+'/'+r.x+','+r.y,gridPointSource:'https://forecast.weather.gov/MapClick.php?lat=39.14650&lon=-120.24250',gridElevationFt:8235,issuedAt:at(-1)}))};
 app.run('wxState.failed=false;wxState.data='+JSON.stringify(bands.upper)+';wxBands.base='+JSON.stringify(bands.base)+';wxBands.mid='+JSON.stringify(bands.mid));
 assert.match(app.run('wxElevations()'),/18 of 18 targets mapped · 16 distinct NWS grid cells/);
 assert.match(app.run('wxElevations()'),/Shared forecast cells · 2/);
 assert.match(app.run('wxElevations()'),/STO\/91\/63 · Kirkwood Base 8,235 ft \/ Kirkwood Mid-mountain 8,235 ft/);
 assert.match(app.run('wxElevations()'),/REV\/41\/97 · Mt\. Rose Mid-mountain 8,235 ft \/ Mt\. Rose Upper mountain 8,235 ft/);
 assert.match(app.run('wxElevations()'),/equal heights alone do not establish a shared cell/);

 const alpine=app.run("wxElevationTable('alpine','Alpine Meadows')");
 assert.match(alpine,/NWS grid REV\/27\/92/);
 assert.match(alpine,/NWS grid STO\/89\/85/);
 assert.match(alpine,/Target 39.15000, -120.25000/);assert.doesNotMatch(alpine,/https:\/\/api.weather.gov/);
 assert.match(alpine,/MapClick.php\?lat=39.15&amp;lon=-120.25/);
 assert.doesNotMatch(alpine,/Same forecast location as/);
 assert.match(app.run("wxElevationTable('kirkwood','Kirkwood')"),/Same forecast location as Base/);
 assert.match(app.run("wxElevationTable('rose','Mt. Rose')"),/Same forecast location as Mid-mountain/);
 app.run("wxBands.mid.reports.find(p=>p.id==='kirkwood').gridElevationFt=8300;wxBands.mid.reports.find(p=>p.id==='alpine').source='https://example.com'");
 assert.match(app.run("wxElevationTable('kirkwood','Kirkwood')"),/reported heights differ; verify source/);
 assert.match(app.run('wxElevations()'),/17 of 18 targets mapped · 15 distinct NWS grid cells · coverage incomplete/);
 assert.match(app.run("wxElevationTable('alpine','Alpine Meadows')"),/Exact grid source unavailable/);
 assert.doesNotMatch(app.run("wxElevationTable('alpine','Alpine Meadows')"),/https:\/\/example.com/);
});

test('hourly sweep preserves a verified snow warning separately from disputed avalanche coverage and expires evidence at read time',async()=>{
 const db=database(),canonical={...warning,id:'urn:oid:2.49.0.1.840.0.fixture.001.1'};
 const mismatch={...warning,event:'Avalanche Warning',description:'The following areas: CAZ073. * WHAT... Avalanche danger.',geocode:{UGC:['NVZ002']}};
 const r=await captureForecastSweep(db,feed(0,1,[canonical,mismatch]),now);
 assert.equal(r.warningState,'disputed');assert.equal(r.state,'partial');
 assert.equal(r.snowAlerts.length,1);assert.equal(r.snowAlerts[0].source,'https://api.weather.gov/alerts/'+canonical.id);
 const receipt=await latestForecastSweep(db,now+60000);
 assert.equal(receipt.warningCount,0);assert.equal(receipt.snowAlertTargetCount,1);
 const ui=page({now:at(0)});await ui.settle();
 ui.run('state.latestError=false;state.latestForecastSweep='+JSON.stringify(receipt));
 const html=ui.run('wxHourlyReceipt()');
 assert.match(html,/all-hazard checks 0\/18/);assert.match(html,/Verified snow alerts at 1\/18 forecast locations/);
 assert.match(html,/Exact NWS alert \(raw data\)/);assert.match(html,/A location without a verified alert is not an all-clear/);
 const key='forecast-sweep:'+r.id+':'+r.band;
 const expired={...r,snowAlerts:r.snowAlerts.map(a=>({...a,expires:new Date(now+2*60000).toISOString()}))};
 db.sql.prepare('UPDATE evidence_cache SET payload=? WHERE cache_key=?').run(JSON.stringify(expired),key);
 const after=await latestForecastSweep(db,now+3*60000);
 assert.equal(after.snowAlertTargetCount,0);assert.equal(after.warningCount,0);
 assert.equal((await latestForecastSweep(db,now+31*60000)).snowAlertTargetCount,0);
 // Same-clock conflicting event revisions cannot become verified receipts.
 const changed={...canonical,ends:at(35)};
 const disputed=await captureForecastSweep(db,feed(0,1,[canonical,changed]),now+18*60000);
 assert.equal(disputed.snowAlerts.length,0);assert.equal(disputed.state,'partial');
});

test('partial direct quantitative grid reads retry once, no repeated HTTP 403/429, no stale cache masquerading as live',async()=>{
 const db=database(),p=forecastPoints('upper')[0],source='https://api.weather.gov/gridpoints/'+p.office+'/'+p.x+','+p.y;
 const success=feed(0,1,[]),first=await fetchForecastBand(db,success,'upper',now);
 assert.equal(first.reports[0].gridRead.state,'direct');
 for(const denied of [403,429]){
  let reads=0;
  const result=await fetchForecastBand(db,(url,refresh)=>{if(url===source){reads++;assert.equal(refresh,false);throw Error('Source returned '+denied)}return feed(0,1,[])(url)},'upper',now+hour),r=result.reports[0];
  assert.equal(reads,1);assert.equal(r.unavailable,true);assert.equal(r.stale,true);assert.equal(r.gridRead.state,'unverified');assert.deepEqual(r.gridRead.attempts,['http-'+denied]);
  assert.equal(r.priorGrid.issuedAt,at(0));assert.equal(r.priorGrid.capturedAt,at(0));assert.equal(r.priorGrid.complete24.inches,4);assert.equal(r.complete24.inches,null);
  assert.equal(r.history.length,0);
  const app=page({now:at(1)});await app.settle();app.run('wxState.data='+JSON.stringify(result)+';wxState.failed=false');
  assert.match(app.run("wxElevationTable('kirkwood','Kirkwood')"),/Prior saved grid.*not a verified current forecast/);
 }
 const calls=[];
 const recovered=await fetchForecastBand(db,(url,refresh)=>{if(url===source){calls.push(refresh);if(!refresh)throw Error('Source returned 503')}return feed(1,2,[])(url)},'upper',now+hour);
 assert.deepEqual(calls,[false,true]);assert.deepEqual(recovered.reports[0].gridRead.attempts,['http-503','verified-grid']);assert.equal(recovered.reports[0].gridRead.state,'direct');assert.equal(recovered.reports[0].issuedAt,at(1));assert.equal(recovered.reports[0].priorGrid,undefined);
 const allDown=await fetchForecastBand(db,url=>{if(url.includes('/gridpoints/')&&!url.endsWith('/forecast'))throw Error('Source returned 503');return feed(1,2,[])(url)},'upper',now+2*hour);
 assert.equal(allDown.historyAvailable,false);assert.equal(allDown.reports.filter(x=>x.priorGrid?.issuedAt).length,6);assert.ok(allDown.reports.every(x=>x.unavailable&&x.stale&&x.gridRead.attempts.length===2));
 const old=await fetchForecastBand(db,url=>{if(url===source)throw Error('Source returned 403');return feed(13,2,[])(url)},'upper',now+14*hour);
 assert.equal(old.reports[0].priorGrid.stale,true);assert.equal(old.reports[0].priorGrid.complete24.inches,null);
});

test('first capture after a warning extension retains the verified NEW interval and same-issue prefixes',async()=>{
 const db=database();
 const original={...warning,id:'urn:oid:1.2.3.4',expires:at(36)};
 const revision={...original,id:'urn:oid:1.2.3.5',messageType:'Update',sent:at(1),ends:at(48),expires:at(48),parameters:{VTEC:['/O.EXT.KREV.BZ.W.0001.261229T0600Z-261230T1800Z/']}};
 const get=(issue=0,history=[original],omit=false)=>url=>{
  if(url.includes('/alerts?'))return {features:history.map(properties=>({properties}))};
  const response=feed(issue,1,[revision])(url);
  if(omit&&response.properties?.snowfallAmount)response.properties.snowfallAmount.values.splice(3,1);
  return response;
 };
 const r=(await fetchForecastBand(db,get(),'upper',now+2*hour)).reports[0];
 assert.equal(r.event.end,at(48));assert.equal(r.event.originalEnd,at(36));
 assert.equal(r.full.inches,6);
 const archived=r.history.find(h=>h.original);
 assert.equal(archived.issue,at(0));assert.equal(archived.end,at(36));
 assert.equal(archived.alertSource,'https://api.weather.gov/alerts/'+original.id);
 assert.deepEqual(archived.original,{start:at(12),end:at(36),inches:4});
 assert.deepEqual(archived.windows.filter(w=>w.start===at(12)).sort((a,b)=>a.end.localeCompare(b.end)).map(w=>w.inches),[1,2,3,4]);
 assert.equal(r.history.find(h=>h.end===at(48)).original,null);
 const later=(await fetchForecastBand(db,get(20),'upper',now+20*hour)).reports[0];
 const app=page({now:at(20)});await app.settle();
 const view=app.run(`(()=>{const grid=${JSON.stringify(later)},original=wxOriginal(grid);return {original:original.original,elapsed:wxExpectedSoFar({grid},original)}})()`);
 assert.equal(view.original.inches,4);assert.match(view.elapsed,/1″.*Original issue/);
 // Missing original NEW receipt, contradictory NEW receipt, missing exact
 // source interval and post-onset issue never qualify as the original.
 for(const [issue,history,omit,check] of [[0,[],false,2],[0,[original,{...original,id:'urn:oid:1.2.3.6',ends:at(42)}],false,2],[0,[original],true,2],[20,[original],false,20]]){
  const fresh=(await fetchForecastBand(database(),get(issue,history,omit),'upper',now+check*hour)).reports[0];
  assert.ok(!fresh.history.some(h=>h.original),JSON.stringify([issue,history.length,omit]));
 }
});

test('direct pre-onset grid receipts survive a missing warning feed and recover original full and elapsed amounts after onset',async()=>{
 const db=database(),active={...warning,id:'urn:oid:1.2.3.4',sent:at(2),expires:at(36)};
 // The original grid is retrieved before the alert is published and while
 // alert retrieval is unavailable. Only the second actual check qualifies.
 for(const t of [0,3,3])await fetchForecastBand(db,feed(0,0.16,[]),'upper',now+t*hour);
 const stored=db.sql.prepare("SELECT * FROM evidence_cache WHERE cache_key LIKE 'forecast:kirkwood:upper:%:raw:%'").all();
 assert.equal(stored.length,1);const receipt=JSON.parse(stored[0].payload);
 assert.deepEqual(Object.values(receipt.receipts),[at(0),at(3)]);assert.equal(receipt.intervals[0].inches,0.16);
 assert.equal(receipt.source,'https://api.weather.gov/gridpoints/STO/91,62');
 const report=(await fetchForecastBand(db,feed(20,4,[active]),'upper',now+20*hour)).reports[0];
 const original=report.history.find(h=>h.original);
 assert.deepEqual(report.rawGridArchive,{state:'retained',issue:at(20),checkedAt:at(20),source:receipt.source,intervals:30,numericIntervals:30});
 assert.deepEqual(original.original,{start:at(12),end:at(36),inches:0.6});
 assert.equal(original.issue,at(0));assert.equal(original.capturedAt,at(3));
 assert.deepEqual(original.originalGridRecovery,{checkedAt:at(3),matchedAt:at(20),warningIssuedAt:at(2)});
 assert.deepEqual(original.windows.filter(w=>w.start===at(12)).sort((a,b)=>a.end.localeCompare(b.end)).map(w=>w.inches),[0.2,0.3,0.5,0.6]);
 assert.equal(report.full.inches,16); // current issue, not the archived baseline
 const app=page({now:at(20)});await app.settle();
 app.run('wxState.failed=false;wxState.data='+JSON.stringify({retrievedAt:at(20),band:'upper',reports:[report]})+';wxBands.base=null;wxBands.mid=null');
 const html=app.run('wxForecastTable(false)');assert.match(html,/0\.6″.*Recovered from grid checked.*Matched original warning/s);assert.match(html,/0\.2″.*Original issue/s);
 assert.ok(html.includes('https://api.weather.gov/alerts/'+active.id));
 assert.match(app.run("wxElevationTable('kirkwood','Kirkwood')"),/Recovered from grid checked/);
 assert.match(app.run('wxHistory()'),/Recovered from grid checked/);
 // Once persisted the recovered baseline is available on new devices, even
 // after raw receipts rotate away or the warning is over.
 db.sql.exec("DELETE FROM evidence_cache WHERE cache_key LIKE 'forecast:%:raw:%'");
 const later=(await fetchForecastBand(db,feed(25,5,[active]),'upper',now+25*hour)).reports[0];
 assert.equal(later.history.find(h=>h.original).original.inches,0.6);
 assert.equal(later.history.find(h=>h.original).originalGridRecovery.checkedAt,at(3));
});

test('recovering an original requires a complete same-grid single issue receipt during the original warning before onset',async()=>{
 const active={...warning,id:'urn:oid:1.2.3.4',sent:at(2),expires:at(36)};
 const fetcher=(issue,amount,omit=[],height=2520,alerts=[])=>url=>{
  const x=feed(issue,amount,alerts)(url);
  if(x.properties?.snowfallAmount){x.properties.snowfallAmount.values=x.properties.snowfallAmount.values.filter((_,i)=>!omit.includes(i));x.properties.elevation.value=height;}
  return x;
 };
 const scenarios=[
  {name:'before alert only',readings:[[0,1,[],2520,0]],state:'no-complete-archived-grid'},
  {name:'first receipt after onset',readings:[[6,1,[],2520,13]],state:'no-complete-archived-grid'},
  {name:'different source elevation',readings:[[0,1,[],2500,3]],state:'no-complete-archived-grid'},
  {name:'two incomplete complements not stitched',readings:[[0,1,[2],2520,3],[0,1,[3],2520,4]],state:'no-complete-archived-grid'},
  {name:'same issue conflict',readings:[[0,1,[],2520,3],[0,2,[],2520,4]],state:'same-issue-conflict'},
  {name:'incomplete same issue conflict',readings:[[0,1,[],2520,3],[0,2,[2],2520,4]],state:'same-issue-conflict'}
 ];
 for(const scenario of scenarios){
  const db=database();for(const [issue,amount,omit,height,check] of scenario.readings)await fetchForecastBand(db,fetcher(issue,amount,omit,height),'upper',now+check*hour);
  const r=(await fetchForecastBand(db,fetcher(20,3,[],2520,[active]),'upper',now+20*hour)).reports[0];
  assert.ok(!r.history.some(h=>h.original),scenario.name);assert.equal(r.originalGridRecovery[0].state,scenario.state,scenario.name);
  if(scenario.state==='same-issue-conflict'){
   const app=page({now:at(20)});await app.settle();app.run('wxState.failed=false;wxState.data='+JSON.stringify({retrievedAt:at(20),reports:[r]})+';wxBands.base=null;wxBands.mid=null');
   assert.match(app.run('wxForecastTable(false)'),/Original grid archive disputed/);
  }
 }
});

test('earlier unambiguous raw receipt corrects a later directly matched original without erasing that issue',async()=>{
 const active={...warning,id:'urn:oid:1.2.3.4',sent:at(2),expires:at(36)};
 const db=database();
 // The first issue really was checked during the warning, but the alert
 // endpoint failed. A newer issue was first matched directly before onset.
 await fetchForecastBand(db,feed(0,1,[]),'upper',now+3*hour);
 const r=(await fetchForecastBand(db,feed(4,2,[active]),'upper',now+4*hour)).reports[0];
 assert.equal(r.history.find(h=>h.issue===at(4)&&h.original).original.inches,8);
 assert.equal(r.history.find(h=>h.issue===at(0)&&h.original).original.inches,4);
 const originalKey=r.history.find(h=>h.issue===at(0)&&h.original);
 assert.equal(originalKey.originalGridRecovery.checkedAt,at(3));
 assert.equal(originalKey.originalGridRecovery.matchedAt,at(4));
 const app=page({now:at(4)});await app.settle();
 assert.equal(app.run(`wxOriginal(${JSON.stringify(r)}).issue`),at(0));
 assert.equal(r.full.inches,8);
 // The index is durable even when the raw cache has been pruned.
 db.sql.exec("DELETE FROM evidence_cache WHERE cache_key LIKE 'forecast:%:raw:%'");
 const later=(await fetchForecastBand(db,feed(20,3,[active]),'upper',now+20*hour)).reports[0];
 assert.equal(app.run(`wxOriginal(${JSON.stringify(later)}).original.inches`),4);
 assert.equal(later.history.find(h=>h.issue===at(4)&&h.original).original.inches,8);
});

test('disputed earliest raw issue never silently falls back to a later matched original',async()=>{
 const active={...warning,id:'urn:oid:1.2.3.4',sent:at(2),expires:at(36)};
 const db=database();
 await fetchForecastBand(db,feed(0,1,[]),'upper',now+3*hour);
 await fetchForecastBand(db,feed(0,2,[]),'upper',now+4*hour);
 const r=(await fetchForecastBand(db,feed(5,3,[active]),'upper',now+5*hour)).reports[0];
 assert.equal(r.history.find(h=>h.issue===at(5)&&h.original).original.inches,12);
 assert.deepEqual(r.originalGridRecovery,[{eventId:r.event.id,state:'same-issue-conflict',issue:at(0)}]);
 const app=page({now:at(5)});await app.settle();
 assert.equal(app.run(`wxOriginal(${JSON.stringify(r)})`),null);
 assert.equal(app.run(`wxMissingOriginal(${JSON.stringify(r)},'unavailable')`),'Original grid archive disputed');
});

test('live provider offset timestamps match normalized raw archive receipts across API and browser, without weakening provenance',async()=>{
 const db=database();
 const offset=(url)=>{const body=feed()(url);if(body.properties?.updateTime)body.properties.updateTime=body.properties.updateTime.replace('.000Z','+00:00');return body};
 for(let i=0;i<18;i++)await captureForecastSweep(db,offset,now+i*60000);
 const clock=now+18*60000,receipt=await latestForecastSweep(db,clock);
 assert.equal(receipt.rawGridArchiveCount,18);
 for(const target of receipt.targets){assert.match(target.issuedAt,/\+00:00$/);assert.match(target.rawGridArchive.issue,/\.000Z$/)}
 const ui=page({now:new Date(clock).toISOString()});await ui.settle();
 ui.run('state.latestError=false;state.latestForecastSweep='+JSON.stringify(receipt));
 assert.match(ui.run('wxHourlyReceipt()'),/exact interval receipts 18\/18/);
 const brief=await fetchForecastBand(db,offset,'upper',clock),r=brief.reports[0];
 assert.match(ui.run('wxGridEvidence('+JSON.stringify(r)+')'),/Exact snowfall intervals archived · 30/);
 for(const bad of [{issue:at(1)},{issue:at(0).replace('.000Z','')},{checkedAt:at(1)},{numericIntervals:0},{numericIntervals:31},{source:'https://api.weather.gov/gridpoints/REV/0,0'}]){
  const target=receipt.targets[0],key='forecast-sweep:'+target.id+':'+target.band;
  const modified={...target,rawGridArchive:{...target.rawGridArchive,...bad}};
  db.sql.prepare('UPDATE evidence_cache SET payload=? WHERE cache_key=?').run(JSON.stringify(modified),key);
  const read=await latestForecastSweep(db,clock);
  assert.equal(read.rawGridArchiveCount,17,JSON.stringify(bad));
  assert.equal(read.targets.find(t=>t.id===target.id&&t.band===target.band).rawGridArchive,undefined);
  ui.run('state.latestForecastSweep='+JSON.stringify(read));
  assert.match(ui.run('wxHourlyReceipt()'),/exact interval receipts 17\/18/);
 }
});

test('regional discussion highlights separate actual key-message bullets and fold only plainly unrelated Bay Area hazards',async()=>{
 const app=page({now:'2027-01-01T10:43:00Z'});await app.settle();
 const summary='Updated at 1121 PM PST Thu Dec 31 2026 - Flash flooding possible in Plaskett and Timber Burn Areas on Friday - Scattered showers Friday; rain late Saturday into Sunday - Higher likelihood of river flooding next week - Coastal flooding along San Francisco, San Pablo Bays and Southern Monterey Bay - Dangerous breaking waves at Pacific Coast Beaches';
 const html=app.run('wxDiscussionKeyMessages('+JSON.stringify({summary})+',"MTR")');
 const [main,fold]=html.split('<details>');assert.match(main,/Updated at 1121 PM/);assert.match(main,/<li>Scattered showers Friday/);assert.match(main,/<li>Higher likelihood of river flooding next week/);assert.match(main,/<li>Coastal flooding along San Francisco, San Pablo Bays and Southern Monterey Bay/);assert.doesNotMatch(main,/Plaskett|breaking waves/);assert.match(fold,/Other regional hazards · 2/);assert.match(fold,/Plaskett and Timber Burn Areas.*Dangerous breaking waves/s);
 // Mixed region and qualifying route hazards remain unchanged; no false road status.
 const keep=app.run('wxDiscussionKeyMessages('+JSON.stringify({summary:'Burn areas in the North Bay may flood - Fog near Vallejo - Rainfall rates of 1-3 in/hr'})+',"MTR")');assert.doesNotMatch(keep,/Other regional hazards/);assert.match(keep,/Burn areas in the North Bay/);assert.match(keep,/1-3 in\/hr/);
 const sierra=app.run('wxDiscussionKeyMessages('+JSON.stringify({summary:'Heavy snow today * Saturday travel lull * Higher snow levels next week'})+',"REV")');assert.match(sierra,/<li>Heavy snow today<\/li><li>Saturday travel lull<\/li><li>Higher snow levels next week<\/li>/);
 const single=app.run('wxDiscussionKeyMessages('+JSON.stringify({summary:'Travel conditions remain uncertain.'})+',"STO")');assert.match(single,/<li>Travel conditions remain uncertain\.<\/li>/);
});

test('a retained newer forecast never carries the older direct grid archive as current evidence',async()=>{
 const db=database();
 await fetchForecastBand(db,feed(0,1,[]),'upper',now);
 const newer=(await fetchForecastBand(db,feed(1,2,[]),'upper',now+hour)).reports[0];
 const r=(await fetchForecastBand(db,feed(0,1,[]),'upper',now+hour+60000)).reports[0];
 assert.equal(r.issuedAt,at(1));assert.equal(r.gridRead.state,'older-response-retained');assert.equal(r.olderResponseAt,at(0));assert.equal(r.olderResponseCheckedAt,new Date(now+hour+60000).toISOString());
 assert.equal(r.rawGridArchive,undefined,'the older direct receipt may not be attached to the displayed newer issue');
 assert.equal(r.olderGridArchive.issue,at(0));assert.equal(r.olderGridArchive.checkedAt,r.olderResponseCheckedAt);
 assert.equal(r.retainedGrid.issuedAt,at(1));assert.equal(r.retainedGrid.capturedAt,at(1));assert.deepEqual(r.retainedGridArchive,newer.rawGridArchive);
 const p=page({now:new Date(now+hour+60000).toISOString()});await p.settle();const markup=p.run('wxGridEvidence('+JSON.stringify(r)+')');
 assert.match(markup,/Displayed newer issue · originally checked/);assert.match(markup,/not a new live check/);assert.match(markup,/Retained issue archive checked/);assert.match(markup,/Older direct issue/);assert.match(markup,/not the displayed forecast/);
 assert.doesNotMatch(markup,/Exact snowfall intervals archived/);
 db.sql.close();
});
test('raw receipt reads back the exact persisted minute-bucket clock, not a later deduplicated capture',async()=>{
 const db=database(),spec=feed(0,1,[]);
 const first=(await fetchForecastBand(db,spec,'upper',now)).reports[0],later=(await fetchForecastBand(db,spec,'upper',now+30000)).reports[0];
 assert.equal(first.rawGridArchive.checkedAt,at(0));assert.equal(later.rawGridArchive.checkedAt,at(0),'same-minute archive kept the original actual clock');
 assert.equal(gridArchiveReceiptMatches(later.rawGridArchive,later.issuedAt,new Date(now+30000).toISOString(),later.source),false);
 const next=(await fetchForecastBand(db,spec,'upper',now+60000)).reports[0];
 assert.equal(next.rawGridArchive.checkedAt,new Date(now+60000).toISOString());assert.equal(gridArchiveReceiptMatches(next.rawGridArchive,next.issuedAt,new Date(now+60000).toISOString(),next.source),true);
 const row=db.sql.prepare("SELECT cache_key,payload FROM evidence_cache WHERE cache_key LIKE 'forecast:kirkwood:upper:%:raw:%'").get(),bad=JSON.parse(row.payload);
 assert.deepEqual(Object.values(bad.receipts),[at(0),new Date(now+60000).toISOString()]);
 bad.intervals[0].inches=999;db.sql.prepare('UPDATE evidence_cache SET payload=? WHERE cache_key=?').run(JSON.stringify(bad),row.cache_key);
 const corrupt=(await fetchForecastBand(db,spec,'upper',now+120000)).reports[0];
 assert.equal(corrupt.rawGridArchive,undefined,'a corrupt digest row cannot prove an exact retained receipt');assert.equal(corrupt.issuedAt,at(0));
 db.sql.close();
});


// Real cell identity is mandatory for negotiated representation recovery.
const exactGridFixture=(issue,amount)=>url=>{
 const raw=feed(issue,amount,[])(url),m=/\/gridpoints\/([A-Z]{3})\/(\d+),(\d+)$/.exec(url);
 return m?{properties:{...raw.properties,gridId:m[1],gridX:+m[2],gridY:+m[3]}}:raw;
};
test('scheduled check revalidates a genuine rollback and archives only the exact recovered issue',async()=>{
 const db=database(),slot=Array.from({length:18},(_,i)=>now+i*60000).find(t=>Math.floor(t/60000)%18===2),point=forecastPoints('upper')[0],source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y;
 const seed=await captureForecastSweep(db,exactGridFixture(1,2),now+hour,slot);
 assert.equal(seed.gridState,'ok');assert.equal(seed.issuedAt,at(1));
 const reads=[],seen=now+hour+60000;
 const result=await captureForecastSweep(db,(url,refresh,format)=>{
  if(url!==source)return exactGridFixture(1,2)(url);
  reads.push([refresh,format]);return format==='jsonld'?exactGridFixture(1,2)(url):exactGridFixture(0,1)(url);
 },seen,slot);
 assert.deepEqual(reads,[[false,null],[true,'geojson'],[true,'jsonld']]);
 assert.equal(result.gridState,'ok');assert.equal(result.warningState,'unavailable','empty alert fixture has no verified zone mapping');assert.equal(result.pointState,'ok');assert.equal(result.state,'partial','a recovered grid must not promote the separate warning coverage');assert.equal(result.issuedAt,at(1));assert.equal(result.olderResponseAt,undefined);
 assert.equal(result.rawGridArchive.issue,at(1));assert.equal(result.rawGridArchive.checkedAt,new Date(seen).toISOString());
 assert.equal(result.gridRepresentationCheck.selected,'jsonld');
 assert.deepEqual(result.gridRepresentationCheck.attempts.map(x=>[x.format,x.issue,x.state]),[['default',at(0),'verified-grid'],['geojson',at(0),'verified-grid'],['jsonld',at(1),'verified-grid']]);
 const saved=await latestForecastSweep(db,seen);const target=saved.targets.find(x=>x.id===point.id&&x.band==='upper');
 assert.equal(target.gridState,'ok');assert.equal(target.rawGridArchive.issue,at(1));assert.equal(target.gridRepresentationCheck.selected,'jsonld');
 db.sql.close();
});
test('shared exact-cell recent issue revalidates a sibling target without copying its live archive',async()=>{
 const point=forecastPoints('base')[0],mid=forecastPoints('mid')[0],source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y;
 assert.deepEqual([mid.office,mid.x,mid.y],[point.office,point.x,point.y]);
 for(const mode of ['recovery','unresolved','denied','wrong-height','corrupt-identity']){
  const db=database(),seen=now+2*hour;
  await fetchForecastBand(db,exactGridFixture(1,2),'mid',now+hour);
  const key='grid-latest:kirkwood:mid';
  if(mode==='wrong-height'||mode==='corrupt-identity'){
   const row=db.sql.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').get(key),saved=JSON.parse(row.payload);
   if(mode==='wrong-height'){saved.properties.elevation.value+=100;saved.key=[mid.office,mid.x,mid.y,Math.round(saved.properties.elevation.value/0.3048)].join('/')}
   else delete saved.properties.gridX;
   db.sql.prepare('UPDATE evidence_cache SET payload=? WHERE cache_key=?').run(JSON.stringify(saved),key);
  }
  const calls=[],r=(await fetchForecastBand(db,(url,refresh,format)=>{
   if(url!==source)return exactGridFixture(0,1)(url);
   calls.push([refresh,format]);
   if(format==='geojson'&&mode==='denied')throw Error('Source returned 403');
   if(format==='geojson'&&mode==='recovery')return exactGridFixture(1,2)(url);
   return exactGridFixture(0,1)(url);
  },'base',seen)).reports[0];
  if(mode==='wrong-height'||mode==='corrupt-identity'){
   assert.deepEqual(calls,[[false,null]],mode);assert.equal(r.gridRead.state,'direct');assert.equal(r.issuedAt,at(0));
  }else{
   assert.deepEqual(r.gridRead.sharedCellHighwater,{id:'kirkwood',band:'mid',issuedAt:at(1),capturedAt:at(1),source});
   assert.deepEqual(calls,[[false,null],[true,'geojson'],...(mode==='unresolved'?[[true,'jsonld']]:[])]);
   if(mode==='recovery'){assert.equal(r.gridRead.state,'direct');assert.equal(r.issuedAt,at(1));assert.equal(r.rawGridArchive.checkedAt,at(2));}
   else{assert.equal(r.gridRead.state,'unverified');assert.equal(r.gridRead.problem,'shared-cell-newer-issue-unverified');assert.equal(r.unavailable,true);assert.equal(r.rawGridArchive,undefined);assert.equal(r.complete24?.inches??null,null);}
   const p=page({now:at(2)});await p.settle();
   assert.match(p.run('wxGridEvidence('+JSON.stringify(r)+')'),mode==='recovery'?/Newer issue previously observed.*direct grid rechecked/s:/Newer issue previously observed.*current grid withheld/s);
  }
  db.sql.close();
 }
});
test('recovery rejects denial, wrong grid, malformed or contradictory intervals, and stops when GeoJSON already verifies the issue',async()=>{
 const point=forecastPoints('base')[0],source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y;
 for(const mode of ['geo-match','geo-denied','geo-invalid','older','jsonld-denied','wrong-grid','wrong-height','malformed','same-issue-conflict','newer']){
  const db=database();await fetchForecastBand(db,exactGridFixture(1,2),'base',now+hour);
  const calls=[],clock=now+2*hour;
  const result=await fetchForecastBand(db,(url,refresh,format)=>{
   if(url!==source)return exactGridFixture(1,2)(url);
   calls.push([refresh,format]);
   if(format==='geojson'){
    if(mode==='geo-denied')throw Error('Source returned 403');
    if(mode==='geo-invalid')return {};
    if(mode==='geo-match')return exactGridFixture(1,2)(url);
   }
   if(format!=='jsonld')return exactGridFixture(0,1)(url);
   if(mode==='jsonld-denied')throw Error('Source returned 429');
   if(mode==='older')return exactGridFixture(0,1)(url);
   if(mode==='newer')return exactGridFixture(2,3)(url);
   const raw=exactGridFixture(1,2)(url);
   if(mode==='wrong-grid')raw.properties.gridX+=1;
   if(mode==='wrong-height')raw.properties.elevation.value+=100;
   if(mode==='malformed')raw.properties.snowfallAmount.values[0].validTime='invalid';
   if(mode==='same-issue-conflict')raw.properties.snowfallAmount.values[0].value=99;
   return raw;
  },'base',clock),r=result.reports[0],pass=['geo-match','newer'].includes(mode);
  assert.equal(r.issuedAt,mode==='newer'?at(2):at(1),mode);
  assert.equal(r.gridRead.state,pass?'direct':mode==='same-issue-conflict'?'disputed':'older-response-retained',mode);
  assert.deepEqual(calls,[[false,null],[true,'geojson'],...(['geo-match','geo-denied','geo-invalid'].includes(mode)?[]:[[true,'jsonld']])],mode);
  if(pass){assert.equal(r.rawGridArchive.issue,r.issuedAt);assert.equal(r.rawGridArchive.checkedAt,at(2));assert.equal(r.gridRead.selectedRepresentation,mode==='geo-match'?'geojson':'jsonld');}
  else{assert.equal(r.rawGridArchive,undefined,mode);assert.equal(r.olderResponseAt,at(0));if(mode==='same-issue-conflict'){assert.equal(r.retainedGridArchive,undefined);assert.equal(r.stale,true);assert.equal(r.gridIssueConflict.issue,at(1));}else assert.equal(r.retainedGridArchive.issue,at(1));}
  if(mode==='same-issue-conflict')assert.equal(r.gridRead.representationAttempts.at(-1).state,'same-issue-grid-conflict');
  db.sql.close();
 }
});
test('built forecast API requests exact official formats, validates JSON-LD MIME, and displays recovery evidence',async()=>{
 const worker=(await import('../dist/server/index.js')).default,point=forecastPoints('base')[0],source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y,originalFetch=globalThis.fetch,clock=Date.now;
 try{
  for(const mode of ['valid','wrong-mime']){
   const db=database();await fetchForecastBand(db,exactGridFixture(1,2),'base',now+hour);
   Date.now=()=>now+2*hour;const reads=[];
   globalThis.fetch=async(url,opt)=>{
    const u=String(url);
    if(u!==source)return Response.json(exactGridFixture(1,2)(u));
    const accept=opt.headers.Accept;reads.push([accept,opt.headers['Cache-Control']||null,opt.cache||null]);
    if(accept==='application/ld+json')return Response.json({'@context':{},...exactGridFixture(1,2)(u).properties},{headers:{'content-type':mode==='valid'?'application/ld+json':'application/json'}});
    return Response.json(exactGridFixture(0,1)(u));
   };
   const response=await worker.fetch(new Request('https://ridgepop.com/api/storm-base'),{DB:db});assert.equal(response.status,200);
   const r=(await response.json()).reports[0];
   assert.deepEqual(reads,[['application/geo+json, application/json','no-cache','no-store'],['application/geo+json','no-cache','no-store'],['application/ld+json','no-cache','no-store']]);
   assert.equal(r.gridRead.state,mode==='valid'?'direct':'older-response-retained');
   if(mode==='valid')assert.equal(r.rawGridArchive.issue,at(1));else assert.equal(r.gridRead.representationAttempts.at(-1).state,'representation-unverified');
   const p=page({now:at(2)});await p.settle();const markup=p.run('wxGridEvidence('+JSON.stringify(r)+')');
   assert.match(markup,mode==='valid'?/Current official grid recovered via JSON-LD/:/Official format rechecks did not verify a newer live issue/);
   if(mode==='wrong-mime')assert.doesNotMatch(markup,/Exact snowfall intervals archived/);
   db.sql.close();
  }
 }finally{globalThis.fetch=originalFetch;Date.now=clock}
});

test('scheduled forecast sweep persists exact warning recovery or denial separately from healthy grid and point forecasts',async()=>{
 const db=database(),slot=Array.from({length:18},(_,i)=>now+i*60000).find(t=>Math.floor(t/60000)%3===0&&Math.floor(Math.floor(t/60000)/3)%6===4);
 assert.ok(slot);
 for(const denied of [false,true]){
  const reads=[];let followup=0;
  const receipt=await captureForecastSweep(db,async (url,refresh)=>{
   if(url.includes('/alerts/active?point=')){
    reads.push({url,refresh});
    if(denied)throw Error('Source returned 429');
    if(reads.length===1)throw Error('Source returned 503');
   }
   if(denied&&(url.includes('/points/')||url.includes('/alerts/active?zone=')))followup++;
   return feed()(url);
  },now+(denied?60000:0),slot);
  assert.equal(receipt.id,'palisades');assert.equal(receipt.band,'base');assert.equal(receipt.gridState,'ok');assert.equal(receipt.pointState,'ok');
  assert.equal(receipt.warningState,denied?'unavailable':'ok');assert.equal(receipt.state,denied?'partial':'ok');assert.equal(reads.length,denied?1:2);
  if(denied){assert.equal(followup,0);assert.ok(receipt.warningCheck.reasons.includes('active-warning-access-refused'));}else{assert.equal(reads[1].refresh,true);assert.equal(reads[1].url,reads[0].url);}
  const recorded=(await latestForecastSweep(db,now+60000)).targets.find(x=>x.id==='palisades'&&x.band==='base');
  assert.deepEqual(recorded.warningCheck,receipt.warningCheck);
 }
});

test('foreground and scheduled archive receipts share the exact digest but retain independent check clocks',async()=>{
 const spec=feed(0,1,[]),tick=Math.floor(now/60000),band=['base','mid','upper'][tick%3],point=forecastPoints(band)[Math.floor(tick/3)%6];
 for(const foregroundFirst of [true,false]){
  const db=database(),first=now+10000,second=now+40000;
  let sweep,foreground;
  if(foregroundFirst){
   foreground=(await fetchForecastBand(db,spec,band,first)).reports.find(x=>x.id===point.id);
   sweep=await captureForecastSweep(db,spec,second,now);
  }else{
   sweep=await captureForecastSweep(db,spec,first,now);
   foreground=(await fetchForecastBand(db,spec,band,second)).reports.find(x=>x.id===point.id);
  }
  const sweepAt=new Date(foregroundFirst?second:first).toISOString(),fgAt=new Date(foregroundFirst?first:second).toISOString();
  assert.equal(sweep.rawGridArchive.checkedAt,sweepAt);
  assert.equal(foreground.rawGridArchive.checkedAt,fgAt);
  const verified=await latestForecastSweep(db,now+50000);
  assert.equal(verified.rawGridArchiveCount,1);
  assert.equal(verified.targets.find(x=>x.id===point.id&&x.band===band).rawGridArchive.checkedAt,sweepAt);
  const rows=db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key LIKE ?").all('forecast:'+point.id+':'+band+':%:raw:%');
  assert.equal(rows.length,1,'one shared interval digest row');
  const {receipts}=JSON.parse(rows[0].payload);
  assert.deepEqual(Object.values(receipts).sort(),[fgAt,sweepAt].sort());
  assert.equal(receipts['sweep:'+tick],sweepAt);assert.equal(receipts[String(tick)],fgAt);
  const repeated=await captureForecastSweep(db,spec,now+55000,now);
  assert.equal(repeated.rawGridArchive.checkedAt,sweepAt,'a duplicate scheduled capture cannot claim its later exact clock was newly persisted');
  db.sql.close();
 }
});

test('scheduled-only pre-onset receipt can recover the earliest original full and elapsed snowfall forecast',async()=>{
 const db=database(),active={...warning,id:'urn:oid:1.2.3.4',sent:at(2),expires:at(36)},checked=now+3*hour;
 const slot=Array.from({length:18},(_,i)=>checked+i*60000).find(t=>{
  const tick=Math.floor(t/60000);return tick%3===2&&Math.floor(tick/3)%6===0;
 });
 const sweep=await captureForecastSweep(db,feed(0,0.16,[]),checked,slot);
 assert.equal(sweep.id,'kirkwood');assert.equal(sweep.band,'upper');
 const raw=JSON.parse(db.sql.prepare("SELECT payload FROM evidence_cache WHERE cache_key LIKE 'forecast:kirkwood:upper:%:raw:%'").get().payload);
 assert.deepEqual(raw.receipts,{['sweep:'+Math.floor(checked/60000)]:at(3)});
 const later=(await fetchForecastBand(db,feed(20,4,[active]),'upper',now+20*hour)).reports[0],original=later.history.find(h=>h.original);
 assert.deepEqual(original.original,{start:at(12),end:at(36),inches:0.6});
 assert.equal(original.originalGridRecovery.checkedAt,at(3));
 assert.equal(original.issue,at(0));
 assert.deepEqual(original.windows.filter(w=>w.start===at(12)).sort((a,b)=>a.end.localeCompare(b.end)).map(w=>w.inches),[0.2,0.3,0.5,0.6]);
 db.sql.close();
});


test('first malformed quantitative snowfall read stays unverified and cannot replace a dated prior grid or archive current values',async()=>{
 const db=database(),p=forecastPoints('upper')[0],source='https://api.weather.gov/gridpoints/'+p.office+'/'+p.x+','+p.y;
 const prior=await fetchForecastBand(db,feed(0,1,[]),'upper',now);
 assert.equal(prior.reports[0].rawGridArchive?.state,'retained');
 let calls=0;
 const result=await fetchForecastBand(db,url=>{
  const raw=feed(1,2,[])(url);
  if(url===source){calls++;raw.properties.snowfallAmount.values.push({validTime:'bad',value:1})}
  return raw;
 },'upper',now+hour);
 const current=result.reports[0];
 assert.equal(calls,1);assert.equal(current.gridRead.state,'unverified');assert.deepEqual(current.gridRead.attempts,['grid-intervals-unverified']);
 assert.equal(current.unavailable,true);assert.equal(current.stale,true);assert.equal(current.complete24.inches,null);
 assert.equal(current.priorGrid.issuedAt,at(0));assert.equal(current.rawGridArchive?.state==='retained',false);
});
test('an original baseline dispute survives raw receipt rotation and a successor warning',async()=>{
 const active={...warning,id:'urn:oid:1.2.3.4',sent:at(2),expires:at(36)};
 const db=database();
 await fetchForecastBand(db,feed(0,1,[]),'upper',now+3*hour);
 await fetchForecastBand(db,feed(0,2,[]),'upper',now+4*hour);
 const first=(await fetchForecastBand(db,feed(5,3,[active]),'upper',now+5*hour)).reports[0];
 assert.equal(first.originalGridRecovery[0].state,'same-issue-conflict');
 const ui=page({now:at(20)});await ui.settle();
 // Raw storage can rotate independently of the original index. A later
 // clean check is not evidence that the old disagreement was resolved.
 db.sql.exec("DELETE FROM evidence_cache WHERE cache_key LIKE 'forecast:%:raw:%'");
 const later=(await fetchForecastBand(db,feed(20,4,[active]),'upper',now+20*hour)).reports[0];
 assert.equal(ui.run(`wxOriginal(${JSON.stringify(later)})`),null);
 assert.equal(ui.run(`wxMissingOriginal(${JSON.stringify(later)},'unavailable')`),'Original grid archive disputed');
 ui.run('wxRecord('+JSON.stringify({retrievedAt:at(20),reports:[later]})+')');
 const unavailable={...later,history:[],originalGridRecovery:undefined};
 assert.equal(ui.run(`wxOriginal(${JSON.stringify(unavailable)})`),null);
 assert.equal(ui.run(`wxMissingOriginal(${JSON.stringify(unavailable)},'unavailable')`),'Original grid archive disputed');

 const next={...active,id:'urn:oid:1.2.3.5',event:'Winter Storm Warning',sent:at(20),onset:at(24),ends:at(48),expires:at(48),parameters:{VTEC:['/O.NEW.KREV.WS.W.0002.261230T0000Z-261230T1800Z/']}};
 const replaced=(await fetchForecastBand(db,feed(22,5,[next]),'upper',now+22*hour)).reports[0];
 const prior=ui.run(`wxPriorWarningOriginals(${JSON.stringify(replaced)})`);
 assert.equal(prior.length,1);
 assert.equal(prior[0].original.disputed,true);
 assert.match(ui.run(`wxPriorWarningElapsed({grid:${JSON.stringify(replaced)}},${JSON.stringify(prior)})`),/Original grid archive disputed · total to date unavailable/);
 ui.run('wxState.data='+JSON.stringify({retrievedAt:at(22),reports:[replaced],historyAvailable:true})+';wxState.failed=false');
 assert.match(ui.run('wxHistory()'),/Original grid archive disputed/);
 db.sql.close();
});

test('same-issued unrounded conflict survives as a disputed original even when all displayed totals round identically',async()=>{
 const db=database(),active={...warning,id:'urn:oid:1.2.3.4',sent:at(2),expires:at(36)};
 const spec=(delta,alerts=[active])=>url=>{
  const response=feed(0,1,alerts)(url);
  if(response.properties?.snowfallAmount)response.properties.snowfallAmount.values[2].value+=delta;
  return response;
 };
 const first=(await fetchForecastBand(db,spec(0.001),'upper',now+3*hour)).reports[0];
 assert.equal(first.history.find(h=>h.original).original.inches,4);
 const conflict=(await fetchForecastBand(db,spec(0.002),'upper',now+4*hour)).reports[0];
 assert.equal(conflict.originalGridRecovery[0].state,'same-issue-conflict');
 assert.equal(conflict.gridDisputes,undefined,'rounding conceals the raw change');
 assert.deepEqual(conflict.history.find(h=>h.original).originalGridDispute,{issue:at(0),checkedAt:at(4)});
 db.sql.exec("DELETE FROM evidence_cache WHERE cache_key LIKE 'forecast:%:raw:%'");
 const ended=(await fetchForecastBand(db,feed(40,0,[]),'upper',now+40*hour)).reports[0];
 const saved=ended.history.find(h=>h.original);
 assert.deepEqual(saved.originalGridDispute,{issue:at(0),checkedAt:at(4)});
 assert.equal(saved.original.inches,4);
 assert.equal(ended.stale,false,'later independent forecast is not disputed by an older issue');
 const ui=page({now:at(40)});await ui.settle();
 assert.equal(ui.run(`wxOriginalElapsed(${JSON.stringify(ended)},${JSON.stringify(saved)},Date.now())`),null);
 ui.run('wxState.data='+JSON.stringify({retrievedAt:at(40),reports:[ended],historyAvailable:true})+';wxState.failed=false');
 const archive=ui.run('wxHistory()');
 assert.match(archive,/Original grid archive disputed/);
 assert.match(archive,/4″ · retained forecast · not a verified original/);
 assert.doesNotMatch(archive,/4″ · pre-storm forecast/);
 db.sql.close();
});

test('a verified earlier original may replace a disputed later original index without altering either issue archive',async()=>{
 const db=database(),active={...warning,id:'urn:oid:1.2.3.4',sent:at(2),expires:at(36)};
 await fetchForecastBand(db,feed(1,2,[active]),'upper',now+3*hour);
 const disputed=(await fetchForecastBand(db,feed(1,3,[active]),'upper',now+4*hour)).reports[0];
 assert.equal(disputed.originalGridRecovery[0].state,'same-issue-conflict');
 // Recover a separately retained earlier, clean issue checked before onset.
 const repaired=(await fetchForecastBand(db,feed(0,1,[active]),'upper',now+5*hour)).reports[0];
 const ui=page({now:at(5)});await ui.settle();
 const original=ui.run(`wxOriginal(${JSON.stringify(repaired)})`);
 assert.equal(original.issue,at(0));
 assert.equal(original.original.inches,4);
 assert.equal(original.originalGridDispute,undefined);
 assert.ok(repaired.history.some(h=>h.issue===at(1)&&h.original.inches===8&&h.originalGridDispute?.issue===at(1)));
 db.sql.close();
});

test('archived hourly snow details show exact published windows, missing cutoffs and disputed fields separately',async()=>{
 const app=page({now:at(26)});await app.settle();
 const source='https://example.test/official-stake',station={name:'Summit board',elevationFt:8268,last12:1,last24:2,last48:5,storm:'3–5',base:40,season:100};
 const receipt=(amount,start,end)=>({start:at(start),end:at(end),issuedAt:at(25),source,stationKey:JSON.stringify([station.name,station.elevationFt,null]),quantity:'new-snowfall',unit:'in',evidence:'explicit-publisher-window',method:'Manual stake reading',amount});
 station.measurementWindows={storm:receipt('3–5',12,19),last24:receipt(2,-5,19),last48:receipt(5,-28,19)};
 const report={id:'kirkwood',source,issuedAt:at(25),observedAt:at(26),state:'reported',measurementArchive:'matched',stations:[station]};
 const show=(r=report,age=true)=>app.run('wxHourlyMeasurements('+JSON.stringify(r)+','+age+')');
 const block=(html,label)=>html.split('<div class="wx-hour-measurement">'+label+' · ')[1].split('</div>')[0];
 let html=show();
 const daily=block(html,'24h'),storm=block(html,'Storm');
 assert.match(daily,/2.*Measured window.*Manual stake reading/);
 assert.match(daily,/Dec 28.*Dec 29.*PT/);
 assert.match(storm,/3–5.*Measured window.*Manual stake reading/);
 assert.match(block(html,'12h'),/1.*Measurement start\/end not verified/);
 assert.match(block(html,'48h'),/5.*Measurement start\/end not verified/);
 assert.doesNotMatch(block(html,'Snowpack depth'),/Measured window|Measurement start\/end/);
 assert.doesNotMatch(block(html,'Season total'),/Measured window|Measurement start\/end/);
 assert.doesNotMatch(html,/exact start\/end hours were not supplied/);
 assert.match(show(report,false),/Prior published report.*Measured window/);
 const conflict={...report,sameStampConflict:true,sameStampRevisions:[{issuedAt:report.issuedAt,stations:[{...station,last24:3}]}]};
 assert.match(block(show(conflict),'24h'),/Disputed.*3.*vs.*2.*Measurement start\/end not verified/);
 assert.doesNotMatch(block(show(conflict),'24h'),/Measured window/);
 assert.match(block(show({...report,state:'time-unverified'}),'24h'),/Measurement start\/end not verified/);
 assert.match(block(show({...report,observedAt:at(24)}),'24h'),/Measurement start\/end not verified/);
 const invalid={...report,stations:[{...station,measurementErrors:['last24'],last12:'Disputed'}]};
 assert.match(block(show(invalid),'24h'),/Invalid measurement.*Measurement start\/end not verified/);
 assert.match(block(show(invalid),'12h'),/Disputed.*amount unverified/);
 assert.doesNotMatch(show({...report,measurementArchive:'unverified'}),/2″|Measured window/);
});

test('all forecast elevation endpoints honor a fresh read end to end without adding source requests',async()=>{
 const worker=(await import('../dist/server/index.js')).default,originalFetch=globalThis.fetch,originalClock=Date.now,originalCaches=Object.getOwnPropertyDescriptor(globalThis,'caches');
 const endpoint={base:'storm-base',mid:'storm-mid',upper:'storm-brief'},headers={base:{'Cache-Control':'no-cache'},mid:{'Cache-Control':'max-age=0'},upper:{Pragma:'no-cache'}};
 try{
  for(const band of ['base','mid','upper']){
   const db=database(),reads=[],writes=[],matches=[];
   const url='https://ridgepop.com/api/'+endpoint[band],clock=now+2*hour;
   Date.now=()=>clock;
   Object.defineProperty(globalThis,'caches',{configurable:true,value:{default:{
    match:async key=>{matches.push(key.url);return Response.json({band,oldEdgeReceipt:true})},
    put:async key=>{writes.push(key.url)}
   }}});
   globalThis.fetch=async (url,opt)=>{
    const address=String(url),fresh=opt?.headers?.['Cache-Control']==='no-cache';
    reads.push({address,fresh,cache:opt?.cache,accept:opt?.headers?.Accept});
    return address.includes('/gridpoints/')?Response.json(exactGridFixture(fresh?2:0,fresh?3:1)(address)):opt?.headers?.Accept?.includes('text/html')?new Response(''):Response.json(exactGridFixture(0,1)(address));
   };
   const environment={DB:db},ctx={waitUntil(p){return p}};
   const cached=await worker.fetch(new Request(url),environment,ctx);
   assert.equal((await cached.json()).oldEdgeReceipt,true);
   assert.equal(reads.length,0);assert.deepEqual(matches,[url]);
   const response=await worker.fetch(new Request(url,{headers:headers[band]}),environment,ctx);
   assert.equal(response.status,200,band);assert.equal(response.headers.get('cache-control'),'no-store',band);
   const body=await response.json();assert.equal(body.band,band);
   assert.deepEqual(matches,[url]);assert.deepEqual(writes,[]);
   for(const point of forecastPoints(band)){
    const source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y;
    const targetReads=reads.filter(r=>r.address===source||r.address===source+'/forecast');
    assert.equal(targetReads.length,2,point.id);
    assert.ok(targetReads.every(r=>r.fresh&&r.cache==='no-store'&&r.accept==='application/geo+json, application/json'),point.id);
    const report=body.reports.find(r=>r.id===point.id);
    assert.equal(report.issuedAt,at(2));assert.equal(report.rawGridArchive.issue,at(2));
   }
   assert.ok(reads.filter(r=>r.address.includes('/points/')).every(r=>!r.fresh),'point mapping must not be force-refreshed');
   db.sql.close();
  }
 }finally{
  globalThis.fetch=originalFetch;Date.now=originalClock;
  if(originalCaches)Object.defineProperty(globalThis,'caches',originalCaches);else delete globalThis.caches;
 }
});

test('direct same-issued unrounded snowfall contradiction cannot remain an accepted forecast, including a sibling band',async()=>{
 const db=database(),point=forecastPoints('base')[0],source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y;
 const read=(value,issue=0)=>url=>{
  const r=exactGridFixture(issue,1)(url);
  if(url===source)r.properties.snowfallAmount.values[1].value=value;
  return r;
 };
 const first=(await fetchForecastBand(db,read(1),'base',now)).reports[0];
 assert.equal(first.stale,false);assert.equal(first.gridRead.state,'direct');
 // This small difference rounds to the same displayed 24h total.
 const disputed=(await fetchForecastBand(db,read(1.01),'base',now+60000)).reports[0];
 assert.equal(disputed.stale,true);
 assert.equal(disputed.gridRead.state,'disputed');
 assert.equal(disputed.rawGridArchive,undefined);
 assert.equal(disputed.gridIssueConflict.issue,at(0));
 const p=page({now:new Date(now+60000).toISOString()});await p.settle();
 const note=p.run('wxGridEvidence('+JSON.stringify(disputed)+')');
 assert.match(note,/Official snowfall forecasts disagree for the same NWS grid issue/);
 assert.match(note,/1″ vs 1\.01″/);
 assert.doesNotMatch(note,/Exact snowfall intervals archived/);
 const next=(await fetchForecastBand(db,read(1),'mid',now+120000)).reports[0];
 assert.equal(next.stale,true,'a sibling target in the exact same grid cell must not silently clear a dispute');
 assert.equal(next.gridIssueConflict.issue,at(0));
 const recovered=(await fetchForecastBand(db,read(2,1),'base',now+hour)).reports[0];
 assert.equal(recovered.stale,false);assert.equal(recovered.gridRead.state,'direct');assert.equal(recovered.gridIssueConflict,undefined);
 db.sql.close();
});

test('same-issue contradictory original stays withheld after raw archive rotation and a verified newer forecast',async()=>{
 const db=database(),point=forecastPoints('upper')[0],source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y;
 const actual={...warning,id:'urn:oid:1.2.3.4',sent:at(-2),expires:at(36)};
 const input=(amount,issue=0)=>url=>{
  if(url.includes('/alerts/active?'))return {features:[{properties:actual}]};
  if(url.includes('/alerts?'))return {features:[{properties:actual}]};
  const raw=exactGridFixture(issue,1)(url);
  if(url===source)raw.properties.snowfallAmount.values[2].value=amount;
  return raw;
 };
 const init=await fetchForecastBand(db,input(1),'upper',now);
 assert.ok(init.reports.every(r=>r.gridRead.issueConflictStorage==='available'));
 assert.equal(init.reports[0].history.find(h=>h.original).original.inches,4);
 const detected=(await fetchForecastBand(db,input(1.01),'upper',now+hour)).reports[0];
 assert.equal(detected.gridIssueConflict.issue,at(0));assert.equal(detected.gridIssueConflict.checkedAt,at(1));
 const same=(await fetchForecastBand(db,input(1.01),'upper',now+2*hour)).reports[0];
 assert.equal(same.gridIssueConflict.checkedAt,at(1),'first durable detection clock is not replaced by repeated receipt');
 db.sql.prepare("DELETE FROM evidence_cache WHERE cache_key LIKE 'forecast:kirkwood:upper:%:raw:%'").run();
 // A distinct issue can be used as live forecast, but cannot correct the
 // conflicted same-issued earliest original or recover its expected-so-far.
 const newer=(await fetchForecastBand(db,input(2,3),'upper',now+3*hour)).reports[0];
 assert.equal(newer.stale,false);assert.equal(newer.gridIssueConflict,undefined);
 assert.deepEqual(newer.history.find(h=>h.original&&h.issue===at(0)).originalGridDispute,{issue:at(0),checkedAt:at(1)});
 const app=page({now:at(3)});await app.settle();
 assert.equal(app.run('wxOriginal('+JSON.stringify(newer)+')'),null);
 assert.match(app.run("wxMissingOriginal("+JSON.stringify(newer)+",'Original unavailable')"),/disputed/);
 db.sql.close();
});

test('a same-issued unknown or different interval is not a numeric contradiction; separate cells and heights stay independent',async()=>{
 const db=database(),point=forecastPoints('base')[0],source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y;
 const input=mode=>url=>{
  const raw=exactGridFixture(0,1)(url);
  if(url!==source)return raw;
  if(mode==='unknown')raw.properties.snowfallAmount.values[1].value=null;
  if(mode==='missing')raw.properties.snowfallAmount.values.splice(1,1);
  if(mode==='height'){raw.properties.elevation.value+=100;raw.properties.snowfallAmount.values[1].value=2;}
  if(mode==='units'){raw.properties.snowfallAmount.uom='wmoUnit:mm';for(const v of raw.properties.snowfallAmount.values)v.value*=25.4;}
  if(mode==='conflicting')raw.properties.snowfallAmount.values[1].value=2;
  return raw;
 };
 await fetchForecastBand(db,input('original'),'base',now);
 for(const mode of ['unknown','missing','height','units']){
  const r=(await fetchForecastBand(db,input(mode),'base',now+60000)).reports[0];
  assert.equal(r.gridIssueConflict,undefined,mode);
 }
 const conflict=await fetchForecastBand(db,input('conflicting'),'base',now+120000);
 assert.equal(conflict.reports[0].gridRead.state,'disputed');
 assert.ok(conflict.reports.slice(1).every(r=>!r.gridIssueConflict));
 db.sql.close();
});

test('unattended receipt records disputed raw interval and excludes it from weather snapshots without extra source reads',async()=>{
 const db=database(),slot=Array.from({length:18},(_,i)=>now+i*60000).find(t=>Math.floor(t/60000)%18===2),point=forecastPoints('upper')[0],source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y;
 await captureForecastSweep(db,exactGridFixture(0,1),now,slot);
 let direct=0;
 const checked=await captureForecastSweep(db,url=>{const raw=exactGridFixture(0,1)(url);if(url===source){direct++;raw.properties.snowfallAmount.values[1].value=1.01}return raw},now+60000,slot);
 assert.equal(direct,1);assert.equal(checked.gridState,'disputed');assert.equal(checked.state,'disputed');assert.equal(checked.mountainWeatherSnapshot,null);assert.equal(checked.rawGridArchive,undefined);
 assert.equal(checked.gridIssueConflict.issue,at(0));assert.equal(checked.gridIssueConflict.windows[0].variants[1].inches,1.01);
 const latest=await latestForecastSweep(db,now+60000);assert.equal(latest.targets.find(t=>t.id===point.id&&t.band==='upper').gridIssueConflict.issue,at(0));
 db.sql.close();
});

test('first-known interval evidence survives an initially missing same-issue bucket and records the actual first numeric clock',async()=>{
 const db=database(),point=forecastPoints('base')[0],source='https://api.weather.gov/gridpoints/'+point.office+'/'+point.x+','+point.y;
 const input=value=>url=>{const r=exactGridFixture(0,1)(url);if(url===source)r.properties.snowfallAmount.values[1].value=value;return r};
 const first=(await fetchForecastBand(db,input(null),'base',now)).reports[0];assert.equal(first.gridIssueConflict,undefined);
 const second=(await fetchForecastBand(db,input(1),'base',now+60000)).reports[0];assert.equal(second.gridIssueConflict,undefined);
 // The first saved grid is still the one with a missing interval, so the
 // contradiction can only be proven by the exact issue's numeric anchor.
 const third=(await fetchForecastBand(db,input(1.01),'base',now+120000)).reports[0];
 assert.equal(third.gridIssueConflict.issue,at(0));assert.equal(third.gridIssueConflict.windows[0].variants[0].capturedAt,new Date(now+60000).toISOString());
 assert.equal(third.stale,true);db.sql.close();
});

test('same-office generation lag rechecks only the older exact target, never imports a peer forecast',async()=>{
 const points=forecastPoints('upper'),point=points.find(p=>points.some(q=>q.id!==p.id&&q.office===p.office&&(q.x!==p.x||q.y!==p.y))),peer=points.find(q=>q.id!==point.id&&q.office===point.office&&(q.x!==point.x||q.y!==point.y));
 const sourceOf=p=>'https://api.weather.gov/gridpoints/'+p.office+'/'+p.x+','+p.y,source=sourceOf(point);
 for(const mode of ['recovered','unresolved','denied','other-office']){
  const db=database(),calls=[],clock=now+6*hour;
  const payload=await fetchForecastBand(db,(url,refresh,format)=>{
   if(url===source){
    calls.push([refresh,format]);
    if(mode==='denied'&&format==='geojson')throw Error('Source returned 403');
    if(mode==='recovered'&&format==='jsonld')return exactGridFixture(5,2)(url);
    return exactGridFixture(0,1)(url);
   }
   if(mode!=='other-office'&&url.includes('/gridpoints/'+point.office+'/'))return exactGridFixture(5,9)(url);
   if(mode==='other-office'&&/\/gridpoints\/[A-Z]{3}\/\d+,\d+$/.test(url)&&!url.includes('/'+point.office+'/'))return exactGridFixture(5,9)(url);
   return exactGridFixture(0,1)(url);
  },'upper',clock);
  const r=payload.reports.find(x=>x.id===point.id);
  if(mode==='other-office'){assert.deepEqual(calls,[[false,null]]);assert.equal(r.gridRead.officePeerLag,undefined);assert.equal(r.gridRead.state,'direct');}
  else{
   assert.deepEqual(calls,mode==='denied'?[[false,null],[true,'geojson']]:[[false,null],[true,'geojson'],[true,'jsonld']],mode);
   assert.equal(r.gridRead.officePeerLag.initialIssue,at(0));assert.equal(r.gridRead.officePeerLag.peerIssue,at(5));
   if(mode==='recovered'){assert.equal(r.gridRead.state,'direct');assert.equal(r.gridRead.officePeerLag.state,'recovered');assert.equal(r.issuedAt,at(5));assert.equal(r.rawGridArchive.issue,at(5));}
   else{assert.equal(r.gridRead.state,'unverified');assert.equal(r.gridRead.officePeerLag.state,'unresolved');assert.equal(r.gridRead.problem,'office-peer-lag-unresolved');assert.equal(r.rawGridArchive,undefined);assert.ok(r.unavailable);}
   const p=page({now:new Date(clock).toISOString()});await p.settle();
   assert.match(p.run('wxGridEvidence('+JSON.stringify(r)+')'),mode==='recovered'?/exact target rechecked successfully/:/exact target freshness unresolved; current values withheld/);
  }
  db.sql.close();
 }
});
