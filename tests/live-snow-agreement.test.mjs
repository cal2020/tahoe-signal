import test from 'node:test';
import assert from 'node:assert/strict';
import {compareSnow,checkLiveSnowAgreement,snowAmount} from '../scripts/live-snow-agreement.mjs';

const now=Date.parse('2026-12-31T14:36:00Z'),current='2026-12-31T13:23:00.000Z',yesterday='2026-12-30T15:14:16.000Z',roseAt='2026-12-31T03:04:00.000Z';
const stem='/the-mountain/mountain-conditions/snow-and-weather-report.aspx',urls={kirkwood:'https://www.kirkwood.com'+stem,heavenly:'https://www.skiheavenly.com'+stem,northstar:'https://www.northstarcalifornia.com'+stem,palisades:'https://www.palisadestahoe.com/mountain-information/mountain-report',rose:'https://skirose.com/feed/snow-report-xml',rosePage:'https://skirose.com/snow-report/'};
const vail=(clock,n,summit=false)=>`<script>FR.snowReportSettings = {"UseSummitSnowReadings":${summit},"HideSnowReport":false,"Show12Hr":true,"TwelveHrSnowfallLabel":"Overnight Snowfall","Show24Hr":true,"Show48Hr":true,"Show7Day":true,"BaseDepth":true,"ShowTotalSeasonSnowfall":true};\nFR.snowReportData = {"LastUpdatedText":"${clock}","OvernightSnowfall":{"Inches":"${n}"},"TwentyFourHourSnowfall":{"Inches":"${n}"},"FortyEightHourSnowfall":{"Centimeters":42},"BaseDepth":{"Inches":"50"},"CurrentSeason":{"Inches":"100"}};</script>`;
const raw={
 kirkwood:vail('Updated December 31, 2026 at 5:23 AM PST',22),
 heavenly:vail('Updated December 30, 2026 at 7:14:16 AM PST',0),
 northstar:vail('Updated December 31, 2026 at 5:23 AM PST',17,true),
 pal:{Resorts:[{Name:'Palisades Tahoe',SnowReport:{LastUpdate:'2026-12-30T07:14:16-0800',StormTotalIn:45,SeasonTotalIn:150,SnowBaseRangeIn:'58-61',PaliBase:{Name:'Palisades Base',SinceLiftsClosedIn:12,Last24HoursIn:16,BaseIn:58},AlpineBase:{Name:'Alpine Base',SinceLiftsClosedIn:14,Last24HoursIn:16,BaseIn:61}}}]},
 roseXML:'<Skirose><Updated_Time>December 30, 2026 7:04 pm</Updated_Time><New_Snow>TBD</New_Snow><Storm_Total>TBD</Storm_Total><Base_Depth>48-60</Base_Depth><Season_Total>125-150</Season_Total></Skirose>',
 rosePage:'<div class="weather-card summary-stat"><h2 class="stat">TBD</h2><p class="subtitle">New Snow</p><h2 class="stat">TBD</h2><p class="subtitle">Storm Total</p><h2 class="stat">48–60</h2><p class="subtitle">Base Depth</p><h2 class="stat">125–150</h2><p class="subtitle">Season Total</p><div class="weather-updated">December 30, 2026 7:04 pm</div></div>'
};
const roseStation={name:'Official resort snow report',newSnow:null,last24:null,storm:null,base:'48–60',season:'125–150'};
const row=(id,source,issuedAt,stations)=>({id,source,issuedAt,observedAt:new Date(now).toISOString(),stations,previousDay:![current].includes(issuedAt),stale:now-Date.parse(issuedAt)>43200000});
const vailRow=(id,n,at=current,summit=false)=>row(id,urls[id],at,[{name:summit?'Summit reporting':'Resort reporting station',overnight:String(n),last24:String(n),last48:null,base:'50',season:'100'}]);
const palRow=(id,b,s,base)=>({...row(id,urls.palisades,yesterday,[{name:b,sinceLiftsClosed:String(s),last24:'16',base:String(base)}]),combinedTotals:{storm:'45',season:'150',baseRange:'58–61'}});
const make=()=>({retrievedAt:new Date(now).toISOString(),reports:[vailRow('kirkwood',22),vailRow('heavenly',0,yesterday),vailRow('northstar',17,current,true),palRow('alpine','Alpine Base',14,61),palRow('palisades','Palisades Base',12,58),{...row('rose',urls.rose,roseAt,[structuredClone(roseStation)]),officialSnowSources:[{source:urls.rose,issuedAt:roseAt,stations:[structuredClone(roseStation)]},{source:urls.rosePage,issuedAt:roseAt,stations:[structuredClone(roseStation)]}]}]});
test('independent source listings agree across six areas, without counting prior-day snow or TBD as current',()=>{
 const r=compareSnow(raw,make(),now);
 assert.equal(r.status,'snow-listing-agreement-verified');assert.equal(r.matched,6);assert.equal(r.currentNumericNewSnow,2);assert.equal(r.areas.find(x=>x.id==='rose').sourceListings.length,2);
});
test('a hidden report, missing unit, mismatched issue and duplicate station cannot pass',()=>{
 const app=make();app.reports[0].stations[0].last48='0';
 let r=compareSnow(raw,app,now);assert.equal(r.status,'snow-listing-agreement-incomplete');assert.equal(r.areas[0].issues[0].field,'last48');
 app.reports[1].issuedAt=current;assert.equal(compareSnow(raw,app,now).areas[1].state,'different-source-issue');
 app.reports[2].stations.push(app.reports[2].stations[0]);assert.equal(compareSnow(raw,app,now).areas[2].state,'listing-mismatch');
 r=compareSnow({...raw,kirkwood:raw.kirkwood.replace('"HideSnowReport":false,"Show12Hr":true,"TwelveHrSnowfallLabel":"Overnight Snowfall","Show24Hr":true,"Show48Hr":true,"Show7Day":true,"BaseDepth":true,"ShowTotalSeasonSnowfall":true','"HideSnowReport":true')},make(),now);assert.equal(r.areas[0].state,'official-source-unavailable-or-invalid');
});
test('never allocate combined Palisades totals to a mountain or relabel Rose untimed New Snow as a 24h total',()=>{
 const app=make();app.reports[3].stations[0].storm='45';app.reports[5].stations[0].last24='0';
 let r=compareSnow(raw,app,now);assert.equal(r.areas[3].state,'listing-mismatch');assert.equal(r.areas[5].state,'listing-mismatch');
 app.reports[5].officialSnowSources[1].stations[0].newSnow='0';r=compareSnow(raw,app,now);assert.equal(r.areas[5].state,'alternate-source-unverified');assert.equal(r.areas[5].sourceListings[1].issues[0].field,'newSnow');
});
test('same-stamp conflicting revision and stale app retrieval are not verified current snow',()=>{
 const app=make();app.reports[0].sameStampRevisions=[{issuedAt:current,stations:[{name:'Resort reporting station',last24:'0'}]}];
 let r=compareSnow(raw,app,now);assert.equal(r.areas[0].disputedCurrentIssue,true);assert.equal(r.currentNumericNewSnow,1);
 app.reports[2].observedAt=yesterday;app.retrievedAt=yesterday;r=compareSnow(raw,app,now);assert.equal(r.status,'snow-listing-agreement-incomplete');assert.equal(r.areas[2].state,'listing-mismatch');
});
test('unavailable alternate source and invalid dates fail without inventing a missing observation',async()=>{
 const app=make();let r=compareSnow({...raw,rosePage:null},app,now);assert.equal(r.areas[5].state,'alternate-source-unverified');
 r=compareSnow({...raw,kirkwood:raw.kirkwood.replace('December 31','February 30')},app,now);assert.equal(r.areas[0].state,'official-source-unavailable-or-invalid');
 assert.equal(snowAmount('0'),'0');assert.equal(snowAmount('.5–.75'),'0.5-0.75');assert.equal(snowAmount('TBD'),null);assert.equal(snowAmount('60–48'),null);assert.equal(snowAmount('Trace'),'trace');
 const f=await checkLiveSnowAgreement({fetcher:async url=>{const u=new URL(url);let v=u.pathname==='/api/snow'?JSON.stringify(app):u.hostname==='www.kirkwood.com'?raw.kirkwood:u.hostname==='www.skiheavenly.com'?raw.heavenly:u.hostname==='www.northstarcalifornia.com'?raw.northstar:u.hostname==='v4.mtnfeed.com'?JSON.stringify({resortIds:[61],bearerToken:'fixture'}):u.hostname==='mtnpowder.com'?JSON.stringify(raw.pal):u.pathname.includes('xml')?raw.roseXML:raw.rosePage;return {ok:true,text:async()=>v}},clock:()=>now});
 assert.equal(f.status,'snow-listing-agreement-verified');
});

test('independent source verification catches omitted or invented station elevation, without a false same-time snow revision',()=>{
 const official=structuredClone(raw),app=make();
 const station=official.pal.Resorts[0].SnowReport.AlpineBase,area=app.reports.find(r=>r.id==='alpine');
 station.Name="Alpine Base, el. 6950'";area.stations[0].name=station.Name;
 function result(){return compareSnow(official,app,now).areas.find(r=>r.id==='alpine')}
 assert.equal(result().issues[0].field,'elevationFt');
 area.stations[0].elevationFt=7000;assert.equal(result().state,'listing-mismatch');
 area.stations[0].elevationFt=6950;assert.equal(result().state,'matched-source');
 area.sameStampRevisions=[{issuedAt:area.issuedAt,stations:area.stations.map(({elevationFt,...s})=>s)}];
 assert.equal(result().disputedCurrentIssue,false);
 station.Name='Alpine Base, el. 6950';area.stations[0].name=station.Name;assert.equal(result().issues[0].field,'elevationFt');
});
