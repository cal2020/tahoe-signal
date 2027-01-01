import test from 'node:test';
import assert from 'node:assert/strict';
import {originalWarningOutlook,fetchStormBrief} from '../worker/storms.js';
import {page} from './page-harness.mjs';
const base=Date.parse('2026-12-29T12:00:00Z'),at=h=>new Date(base+h*3600000).toISOString(),event='Blizzard Warning';
const original={id:'urn:oid:1.2.3.4.1',status:'Actual',messageType:'Alert',event,sent:at(-24),onset:at(0),ends:at(72),expires:at(30),areaDesc:'Example   Sierra Area',description:'* WHAT...For the Winter Weather Advisory, up to 3 inches. For the Blizzard\nWarning, 2 to 5 feet below 7000 ft and <6 feet> above.\n\n* WHERE...Example Sierra Area.',parameters:{VTEC:['/O.NEW.KREV.BZ.W.0001.261229T1200Z-270101T1200Z/']}};
const active={...original,id:'urn:oid:1.2.3.4.2',messageType:'Update',sent:at(3),onset:at(3),ends:at(72),parameters:{VTEC:['/O.CON.KREV.BZ.W.0001.000000T0000Z-270101T1200Z/']}};
const expected={source:'https://api.weather.gov/alerts/'+original.id,event,sent:at(-24),start:at(0),end:at(72),area:'Example Sierra Area',what:'2 to 5 feet below 7000 ft and <6 feet> above.',scope:'named-event-clause',preOnset:true};
const features=(...ps)=>({features:ps.map(properties=>({properties}))});
function fetcher(history=[original],act=[active]){return async url=>{
 if(url.includes('/alerts/active?'))return features(...act);
 if(url.includes('/alerts?'))return features(...history);
 if(url.includes('/gridpoints/'))return {properties:{updateTime:at(0),elevation:{unitCode:'wmoUnit:m',value:2500},snowfallAmount:{uom:'wmoUnit:mm',values:[{validTime:at(0)+'/PT6H',value:25.4}]}}};
 throw Error('unavailable');
}}
test('original official warning separates named advisory and warning clauses with exact source and original times',()=>{
 assert.deepEqual(originalWarningOutlook(original,event),expected);
 assert.deepEqual(originalWarningOutlook({...original,id:expected.source,sent:at(2)},event),{...expected,sent:at(2),preOnset:false});
 assert.equal(originalWarningOutlook({...original,description:'* WHAT...Heavy snow.\n* WHERE...Sierra.'},event).scope,'full-what-section');
 for(const changes of [{status:'Test'},{status:undefined},{messageType:'Update'},{id:'https://example.test/alert'},{id:'https://api.weather.gov/alerts/active'},{areaDesc:''},{description:'No WHAT section'},{description:'* WHAT...For the Winter Weather Advisory, 6 inches.'},{description:'* WHAT...For the Blizzard Warning, 2 feet. For the Blizzard Warning, 6 feet.'},{description:'* WHAT...Snow.\n* WHAT...Rain.'},{sent:at(73)}])assert.equal(originalWarningOutlook({...original,...changes},event),null);
});
test('continued event retains the point-matched original, deduplicates repeats, and withholds competing NEW alerts',async()=>{
 const b=await fetchStormBrief(fetcher([original,original]),base+4*3600000);
 assert.equal(b.reports.length,6);
 for(const r of b.reports){assert.deepEqual(r.event.originalOutlook,expected);assert.equal(r.event.originalSent,expected.sent);assert.equal(r.event.originalStart,expected.start);assert.equal(r.full.inches,null);}
 const c=await fetchStormBrief(fetcher([original,{...original,description:original.description.replace('2 to 5','5 to 6')}]),base+4*3600000);
 for(const r of c.reports){assert.equal(r.event.originalConflict,true);assert.equal(r.event.originalOutlook,undefined);assert.equal(r.event.originalEnd,null);}
 const d=await fetchStormBrief(fetcher([], [original,{...original,description:original.description.replace('2 to 5','5 to 6')}]),base+4*3600000);
 assert.ok(d.reports.every(r=>r.event.originalConflict&&r.event.originalOutlook===null));
});
test('weather table groups duplicate regional warning, escapes its content, and does not present it as exact resort amounts',async()=>{
 const b=await fetchStormBrief(fetcher(),base+4*3600000);
 const a=page({now:at(4)});await a.settle();
 a.run('wxState.data='+JSON.stringify(b));
 const html=a.run('wxForecastTable(false)');
 assert.match(html,/Original regional snow outlooks/);
 assert.match(html,/2 to 5 feet below 7000 ft and &lt;6 feet&gt; above/);
 assert.doesNotMatch(html,/up to 3 inches/);
 assert.equal((html.match(/Exact original NWS warning/g)||[]).length,1);
 assert.match(html,/Pre-storm issue unavailable/);
 assert.match(html,/not individual resort forecasts/);
 assert.doesNotMatch(a.run('wxForecastTable(true)'),/Original regional snow outlooks/);
 a.run('wxState.data.reports[0].event.originalOutlook.what="conflict"');
 assert.match(a.run('wxForecastTable(false)'),/Conflicting original warning text withheld/);
 assert.doesNotMatch(a.run('wxForecastTable(false)'),/Exact original NWS warning/);
});
test('independent source audit confirms original alert IDs and clauses, not an arbitrary warning',async()=>{
 const {compareOriginalWarning,checkOriginalWarnings}=await import('../scripts/live-original-warning-agreement.mjs');
 const {forecastPoints}=await import('../worker/forecast-history.js');
 const e={event,originalSource:expected.source,originalStart:expected.start,originalEnd:expected.end,originalSent:expected.sent,originalOutlook:expected};
 assert.equal(compareOriginalWarning(e,{properties:original}),'matched-original-regional-warning');
 assert.equal(compareOriginalWarning({...e,originalOutlook:{...expected,what:'3 inches'}},{properties:original}),'text-mismatch');
 assert.equal(compareOriginalWarning(e,{properties:{...original,sent:at(0)}}),'identity-or-window-mismatch');
 const r=await checkOriginalWarnings({origin:'https://fixture.test',clock:()=>base+4*3600000,fetcher:async url=>{
  if(url===expected.source)return Response.json({properties:original});
  const band=url.endsWith('storm-brief')?'upper':url.split('-').at(-1);
  return Response.json({band,retrievedAt:at(4),reports:forecastPoints(band).map(p=>({...p,event:e}))});
 }});
 assert.equal(r.matched,18);assert.equal(r.independentAlertRequests,1);
});

test('empty point alert feed recovers official null-geometry zone snow warning and original NEW from the exact forecast zone',async()=>{
 const {forecastPoints}=await import('../worker/forecast-history.js'),p=forecastPoints('upper')[0],z='https://api.weather.gov/zones/forecast/CAZ136';
 const zoneFeature=x=>({geometry:null,properties:{...x,affectedZones:[z]}}),calls=[];
 const get=async url=>{
  calls.push(url);
  if(url.includes('/alerts/active?point='))return {features:[]};
  if(url.endsWith('/points/'+p.lat+','+p.lon))return {geometry:{type:'Point',coordinates:[p.lon,p.lat]},properties:{forecastZone:z}};
  if(url.endsWith('/alerts/active?zone=CAZ136'))return {features:[zoneFeature(active)]};
  if(url.endsWith('/alerts?zone=CAZ136&limit=40'))return {features:[zoneFeature(original)]};
  return fetcher()(url);
 };
 const b=await fetchStormBrief(get,base+4*3600000,[p],false),r=b.reports[0];
 assert.equal(r.event.id,'KREV.BZ.W.0001');assert.deepEqual(r.event.originalOutlook,expected);
 assert.equal(r.alertsUnavailable,false);assert.equal(r.zoneAlertCheck.state,'zone-snow-alert-found');assert.equal(r.zoneAlertCheck.zone,z);
 assert.equal(calls.filter(x=>x.includes('alerts/active?zone=')).length,1);assert.equal(calls.filter(x=>x.includes('alerts?zone=')).length,1);
 const a=page({now:at(4)});await a.settle();a.run('wxState.data='+JSON.stringify(b));assert.match(a.run('wxAlertList(false)'),/verified NWS forecast zone/);
});
test('zone fallback never grants point scope to polygon, wrong zone, mismatched coordinates or historic alert outside exact zone',async()=>{
 const {forecastPoints}=await import('../worker/forecast-history.js'),p=forecastPoints('upper')[0],z='https://api.weather.gov/zones/forecast/CAZ136',other='https://api.weather.gov/zones/forecast/CAZ999';
 for(const mode of ['polygon','wrong-zone','wrong-point','zone-unavailable','wrong-history','valid-empty']){
  const get=async url=>{
   if(url.includes('/alerts/active?point='))return {features:[]};
   if(url.includes('/points/'))return {geometry:{type:'Point',coordinates:[p.lon+(mode==='wrong-point'?1:0),p.lat]},properties:{forecastZone:z}};
   if(url.includes('/alerts/active?zone=')){
    if(mode==='zone-unavailable')throw Error('timeout');
    if(mode==='valid-empty')return {features:[]};
    return {features:[{geometry:mode==='polygon'?{type:'Polygon',coordinates:[]}:null,properties:{...active,affectedZones:[mode==='wrong-zone'?other:z]}}]};
   }
   if(url.includes('/alerts?zone='))return {features:[{geometry:null,properties:{...original,affectedZones:[other]}}]};
   return fetcher()(url);
  };
  const r=(await fetchStormBrief(get,base+4*3600000,[p],false)).reports[0];
  if(mode==='wrong-history'){assert.ok(r.event);assert.equal(r.event.originalOutlook,undefined);assert.equal(r.event.startVerified,false)}
  else {assert.equal(r.event,null);assert.equal(r.alertsUnavailable,mode!=='valid-empty');if(mode==='valid-empty')assert.equal(r.zoneAlertCheck.state,'no-zone-snow-alert-listed')}
 }
});

test('missing active zone warning retains only latest unresolved bulletin as caution, not current alert or original totals',async()=>{
 const {forecastPoints}=await import('../worker/forecast-history.js'),p=forecastPoints('upper')[0],z='https://api.weather.gov/zones/forecast/CAZ136',now=base+4*3600000;
 const feature=x=>({geometry:null,properties:{...x,affectedZones:[z]}}),expired={...active,sent:at(3),expires:at(3.5),ends:at(72)},older={...active,id:'urn:oid:1.2.3.4.5',sent:at(2),expires:at(50)},cancel={...active,id:'urn:oid:1.2.3.4.6',sent:at(3.8),messageType:'Cancel',parameters:{VTEC:['/O.CAN.KREV.BZ.W.0001.000000T0000Z-270101T1200Z/']}};
 const replay=async (history)=>fetchStormBrief(async url=>{
  if(url.includes('/alerts/active?'))return {features:[]};
  if(url.includes('/points/'))return {geometry:{type:'Point',coordinates:[p.lon,p.lat]},properties:{forecastZone:z}};
  if(url.includes('/alerts?zone=')){if(history===null)throw Error('source unavailable');return history}
  return fetcher()(url);
 },now,[p],false);
 const r=(await replay({features:[feature(older),feature(expired)]})).reports[0];
 assert.equal(r.event,null);assert.equal(r.alerts.length,0);assert.equal(r.alertsUnavailable,true);assert.equal(r.zoneAlertCheck.state,'zone-history-unresolved');
 assert.deepEqual(r.priorSnowWarnings,[{event,source:'https://api.weather.gov/alerts/'+expired.id,sent:expired.sent,expires:expired.expires,ends:expired.ends,zone:z,id:'KREV.BZ.W.0001'}]);assert.equal(r.full?.inches??null,null);
 const a=page({now:at(4)});await a.settle();a.run('wxState.data='+JSON.stringify({reports:[r],retrievedAt:at(4)}));const html=a.run('wxAlertList(false)');
 assert.match(html,/last bulletin expired/);assert.match(html,/Current status unverified; do not infer clearance/);assert.match(html,/Last official bulletin/);
 for(const history of [
  {features:[feature(expired),feature(cancel),feature(older)]},
  {features:[feature({...expired,ends:at(3.5)})]},
  {features:[{geometry:{type:'Polygon'},properties:{...expired,affectedZones:[z]}}]},
  {features:[{geometry:null,properties:{...expired,affectedZones:['https://api.weather.gov/zones/forecast/CAZ999']}}]}
 ]){
  const rr=(await replay(history)).reports[0];assert.equal(rr.alertsUnavailable,false);assert.equal(rr.priorSnowWarnings,undefined);assert.equal(rr.event,null);
 }
 const failed=(await replay(null)).reports[0];assert.equal(failed.alertsUnavailable,true);assert.equal(failed.zoneAlertCheck.state,'zone-history-unavailable');
 const partial=(await replay({features:[],pagination:{next:'https://api.weather.gov/alerts?cursor=x'}})).reports[0];assert.equal(partial.alertsUnavailable,true);assert.equal(partial.zoneAlertCheck.state,'zone-history-incomplete');
});

test('verified specific snow window survives an unrelated avalanche scope dispute without clearing other warnings',async()=>{
 const {forecastPoints}=await import('../worker/forecast-history.js'),point=forecastPoints('upper')[0],now=base+4*3600000;
 const avalanche={...active,id:'urn:oid:1.2.3.9.1',event:'Avalanche Warning',ends:null,geocode:{UGC:['CAZ072','NVZ002']},description:'Following areas: NWS Reno NV - CA-073 (Eastern Sierra in Mono County)\n* WHAT...Avalanche danger remains HIGH.'};
 const grid={properties:{updateTime:at(0),elevation:{unitCode:'wmoUnit:m',value:2500},snowfallAmount:{uom:'wmoUnit:mm',values:Array.from({length:12},(_,i)=>({validTime:at(i*6)+'/PT6H',value:25.4}))}}};
 const replay=async acts=>fetchStormBrief(url=>url.includes('/gridpoints/')?grid:fetcher([original],acts)(url),now,[point],false);
 const b=await replay([active,avalanche]),r=b.reports[0];
 assert.equal(r.alertsUnavailable,true);assert.equal(r.event.currentVerified,true);assert.equal(r.remaining.inches,null);assert.equal(r.remainingComplete.inches,11);
 const a=page({now:at(4)});await a.settle();a.run('wxState.failed=false;wxState.data='+JSON.stringify(b));
 const cell=()=>a.run('wxRemaining({freshGrid:true,grid:wxState.data.reports[0]})');
 assert.match(cell(),/Verified snow-warning window · other warning coverage incomplete/);assert.match(cell(),/11″/);assert.match(cell(),/Not included/);
 a.run('wxState.data.reports[0].event.expires=wxState.data.retrievedAt');assert.match(cell(),/No verified window/);
 for(const acts of [[{...active,id:'unqualified'},avalanche],[active,{...active,ends:at(66),id:'urn:oid:1.2.3.4.9'},avalanche]]){
  const q=await replay(acts);assert.equal(q.reports[0].event.currentVerified,false);a.run('wxState.data='+JSON.stringify(q));assert.doesNotMatch(cell(),/11″|Verified snow-warning window/);
 }
});

test('historical warning cutoff offers only dated grid forecast; conflicting historical ends and stale grids remain withheld',async()=>{
 const {forecastPoints}=await import('../worker/forecast-history.js'),point=forecastPoints('upper')[0],z='https://api.weather.gov/zones/forecast/CAZ136',now=base+4*3600000;
 const expired={...active,expires:at(3.5)},other={...expired,id:'urn:oid:1.2.3.4.8',ends:at(66),parameters:{VTEC:['/O.CON.KREV.BZ.W.0002.000000T0000Z-270101T0600Z/']}};
 const replay=async (rows,issue=at(0))=>fetchStormBrief(url=>{
  if(url.includes('/alerts/active?'))return {features:[]};
  if(url.includes('/points/'))return {geometry:{type:'Point',coordinates:[point.lon,point.lat]},properties:{forecastZone:z}};
  if(url.includes('/alerts?zone='))return {features:rows.map(p=>({geometry:null,properties:{...p,affectedZones:[z]}}))};
  if(url.includes('/gridpoints/'))return {properties:{updateTime:issue,elevation:{unitCode:'wmoUnit:m',value:2500},snowfallAmount:{uom:'wmoUnit:mm',values:Array.from({length:12},(_,i)=>({validTime:at(i*6)+'/PT6H',value:25.4}))}}};
 },now,[point],false);
 const a=page({now:at(4)});await a.settle();
 const cell=()=>a.run('wxRemaining({freshGrid:true,grid:wxState.data.reports[0]})');
 const b=await replay([expired]),r=b.reports[0];
 assert.equal(r.event,null);assert.equal(r.full,null);assert.equal(r.remaining,null);assert.equal(r.alertsUnavailable,true);assert.equal(r.priorProjection.remainingComplete.inches,11);
 a.run('wxState.data='+JSON.stringify(b));
 assert.match(cell(),/last stated hazard end · current warning unverified/);assert.match(cell(),/11″/);assert.match(cell(),/Not included/);assert.doesNotMatch(cell(),/Alert ends/);
 const bad=await replay([expired,other]);assert.equal(bad.reports[0].priorProjection,null);
 a.run('wxState.data='+JSON.stringify(bad));assert.match(cell(),/No verified window/);
 const stale=await replay([expired],at(-24));assert.equal(stale.reports[0].priorProjection.remainingComplete?.inches??null,null);
});
