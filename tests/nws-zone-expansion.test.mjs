import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fetchStormBrief} from '../worker/storms.js';
import {forecastPoints,sweepZoneExpansion} from '../worker/forecast-history.js';
import {compareZoneExpansion,checkOriginalWarnings} from '../scripts/live-original-warning-agreement.mjs';
import {page} from './page-harness.mjs';
const now=Date.parse('2027-01-02T08:53:00Z'), stamp=new Date(now).toISOString();
const fixture=JSON.parse(readFileSync(new URL('./fixtures/nws-zone-expansion-20270102.json',import.meta.url),'utf8'));
const src=o=>'https://api.weather.gov/alerts/'+o.properties.id;
const zone1='https://api.weather.gov/zones/forecast/CAZ136',zone2='https://api.weather.gov/zones/forecast/CAZ133';
const points=forecastPoints('upper').filter(p=>['kirkwood','alpine','palisades'].includes(p.id)),zone=p=>p.id==='kirkwood'?zone1:zone2;
const pointMeta=p=>({geometry:{type:'Point',coordinates:[p.lon,p.lat]},properties:{forecastZone:zone(p),gridId:p.office,gridX:p.x,gridY:p.y}});
const sources=new Map(Object.values(fixture).map(x=>[src(x),x]));
function getVariant(mode){
 const current=structuredClone(fixture.current),match=structuredClone(fixture.matched),other=structuredClone(fixture.other),calls=[];
 if(mode==='invalid-current-reference')current.properties.references[0]['@id']='https://example.test/alert';
 if(mode==='conflicting-expansion')other.properties.affectedZones.push(zone1,zone2);
 if(mode==='wrong-identity')match.properties.id+='9';
 if(mode==='wrong-zone')match.properties.affectedZones=[zone1.replace('136','999')];
 if(mode==='wrong-window')match.properties.ends='2027-01-04T06:00:00-08:00';
 if(mode==='wrong-action')match.properties.parameters.VTEC[0]=match.properties.parameters.VTEC[0].replace('EXA','CON');
 if(mode==='earlier-other-hazard')match.properties.description='* WHAT...For the Winter Storm Warning, 2 inches.';
 const fetcher=async url=>{
  calls.push(url);
  if(url.includes('/alerts/active?'))return {features:[current]};
  if(url.includes('/alerts?'))return {features:[]};
  if(url.includes('/gridpoints/'))return {properties:{updateTime:stamp,elevation:{unitCode:'wmoUnit:m',value:2500},snowfallAmount:{uom:'wmoUnit:mm',values:[]}}};
  if(url.includes('/points/')){const p=points.find(p=>url.endsWith(p.lat+','+p.lon));return pointMeta(p);}
  if(url===src(fixture.other)){if(mode==='denied'){const e=Error('HTTP 403');e.status=403;throw e;}return other;}
  if(url===src(fixture.matched))return match;
  throw Error('unexpected '+url);
 };
 return {fetcher,calls,current,match,other};
}
test('exact same-zone explicit CAP area-expansion recovery preserves NEW/grid history gaps and deduplicates source reads',async()=>{
 const {fetcher,calls}=getVariant('match'),b=await fetchStormBrief(fetcher,now,points,false);
 assert.equal(calls.filter(x=>x===src(fixture.other)).length,1);
 assert.equal(calls.filter(x=>x===src(fixture.matched)).length,1);
 for(const r of b.reports){
  const o=r.zoneExpansionOutlook;assert.equal(r.zoneExpansionCheck.state,'matched-zone-expansion');
  assert.equal(o.zone,zone(r));assert.equal(o.source,src(fixture.matched));assert.equal(o.currentSource,src(fixture.current));
  assert.equal(o.action,'EXA');assert.equal(o.sent,'2027-01-01T20:08:00.000Z');assert.equal(o.start,'2027-01-03T06:00:00.000Z');assert.equal(o.end,'2027-01-04T06:00:00.000Z');
  assert.match(o.what,/Total snow accumulations between 1 to 2 feet/);assert.doesNotMatch(o.what,/up to 6 inches/);
  assert.equal(r.event.originalEnd,null);assert.equal(r.originalRegionalOutlook,undefined);assert.equal(r.event.originalOutlook,undefined);
  assert.equal(r.events[0].originalFull,null);
  const saved={...r,checkedAt:stamp}; assert.equal(sweepZoneExpansion(saved,r,now)?.state,'matched-zone-expansion');assert.equal(sweepZoneExpansion(saved,r,now+31*60000),null);assert.equal(sweepZoneExpansion(saved,{...r,lat:r.lat+1},now),null);assert.equal(compareZoneExpansion(r,r,fixture.matched,fixture.current,pointMeta(r),now),'matched-zone-expansion-outlook');
  assert.notEqual(compareZoneExpansion(r,r,fixture.other,fixture.current,pointMeta(r),now),'matched-zone-expansion-outlook');
 }
 const a=page({now:stamp});await a.settle();a.run('wxState.data='+JSON.stringify(b));
 const html=a.run('wxForecastTable(false)');assert.match(html,/Earlier area-expansion outlook/);assert.match(html,/Official NWS area-expansion bulletin/);assert.equal((html.match(/Official NWS area-expansion bulletin/g)||[]).length,1);assert.match(html,/not the event’s original NEW bulletin/);
 assert.match(html,/Pre-storm issue unavailable/);assert.doesNotMatch(html,/Exact original NWS warning/);
});
test('unverified/ambiguous CAP references are withheld, including publisher denial without trying the next CAP',async()=>{
 for(const mode of ['invalid-current-reference','conflicting-expansion','wrong-identity','wrong-zone','wrong-window','wrong-action','earlier-other-hazard','denied']){
  const {fetcher,calls}=getVariant(mode),b=await fetchStormBrief(fetcher,now,points,false);
  assert.ok(b.reports.every(r=>!r.zoneExpansionOutlook),mode);
  if(mode==='denied')assert.equal(calls.filter(x=>x===src(fixture.matched)).length,0);
  if(mode==='invalid-current-reference')assert.equal(calls.filter(x=>sources.has(x)).length,0);
 }
 const {fetcher,calls}=getVariant('match');const b=await fetchStormBrief(fetcher,now,points,false,null,null,async p=>({zone:zone(p),source:'https://api.weather.gov/points/'+p.lat+','+p.lon,checkedAt:stamp,cached:true}));
 assert.ok(b.reports.every(r=>r.zoneExpansionCheck?.state==='point-zone-unverified'&&!r.zoneExpansionOutlook));assert.equal(calls.filter(x=>sources.has(x)).length,0);
});
test('independent audit reports expansion separately from original NEW count and checks actual point mapping',async()=>{
 const b=await fetchStormBrief(getVariant('match').fetcher,now,points,false);
 const a=await checkOriginalWarnings({origin:'https://fixture.test',clock:()=>now,fetcher:async url=>{
  if(sources.has(url))return Response.json(sources.get(url));
  if(url.includes('/points/'))return Response.json(pointMeta(points.find(p=>url.endsWith(p.lat+','+p.lon))));
  const band=url.endsWith('storm-brief')?'upper':url.split('-').at(-1);
  return Response.json({band,retrievedAt:stamp,reports:band==='upper'?b.reports:[]});
 }});
 assert.equal(a.matched,0);assert.equal(a.expansionMatched,3);assert.equal(a.expansionReported,3);assert.equal(a.independentExpansionAlertRequests,3);
 assert.notEqual(compareZoneExpansion(b.reports[0],points[0],fixture.matched,fixture.current,{...pointMeta(points[0]),properties:{forecastZone:zone2}},now),'matched-zone-expansion-outlook');
});
