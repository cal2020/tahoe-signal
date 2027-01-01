import test from 'node:test';
import assert from 'node:assert/strict';
import {avalancheScopeConflict} from '../worker/nws-alert-scope.js';
import {fetchWinterWarnings} from '../worker/observations.js';
import {fetchPassWeather,screenPassForecast} from '../worker/pass-weather.js';
import {page} from './page-harness.mjs';
const now=Date.parse('2026-12-31T16:00Z'),hour=3600000,iso=t=>new Date(t).toISOString(),expiry=iso(now+23*hour);
const eastern={id:'urn:oid:2.49.0.1.840.0.3708767c1ced301884fa039e9010b8327cd2c69d.001.1',event:'Avalanche Warning',status:'Actual',messageType:'Alert',sent:'2026-12-31T07:47:00-08:00',onset:'2026-12-31T07:47:00-08:00',ends:null,expires:expiry,
 geocode:{UGC:['CAZ072','NVZ002']},areaDesc:'Greater Lake Tahoe Area',description:'The Eastern Sierra Avalanche Center has issued a BACKCOUNTRY AVALANCHE WARNING for the following areas:\nNWS Las Vegas NV - CA-519 (Eastern Sierra in Inyo County)\nNWS Reno NV - CA-073 (Eastern Sierra in Mono County)\n* WHAT...Avalanche danger remains HIGH.\n* WHERE...Virginia Lake to Bishop Creek.'};
const tahoe={...eastern,id:'tahoe',description:'The Sierra Avalanche Center has issued a BACKCOUNTRY AVALANCHE WARNING for the following areas:\nNWS Reno NV - NVZ002 (Greater Lake Tahoe)...CAZ072 (Greater Lake Tahoe (CA))\n* WHAT...EXTREME danger.'};
test('actual mis-scoped Eastern Sierra bulletin is disputed, not a Tahoe warning; the Tahoe bulletin is retained',async()=>{
 const scope={metadataZones:['CAZ072','NVZ002'],narrativeZones:['CAZ519','CAZ073']};
 assert.deepEqual(avalancheScopeConflict(eastern),scope);
 assert.equal(avalancheScopeConflict(tahoe),null);
 // Real clock is used by this endpoint; move only expiry so test never ages out.
 const expires=iso(Date.now()+hour);
 const out=await fetchWinterWarnings(async()=>({features:[eastern,tahoe].map(a=>({properties:{...a,expires}}))}),[{office:'REV',forecastZone:'CAZ072'},{office:'REV',forecastZone:'NVZ002'}]);
 const g=out.groups[0];assert.equal(g.alerts.length,2);assert.equal(g.unavailable,true);
 assert.deepEqual(g.alerts[0].scopeConflict,scope);assert.equal(g.alerts[0].ends,null);assert.equal(g.alerts[0].expires,expires);
 assert.equal(g.alerts[1].scopeConflict,null);
 const a=page({now:iso(now)});await a.settle();
 const data={retrievedAt:iso(now),reports:[{id:'heavenly',alerts:[{...eastern,scopeConflict:scope},{...tahoe}]}]};
 a.run('wxState.data='+JSON.stringify(data)+';wxState.failed=false');
 const h=a.run('wxAlertList()');
 assert.match(h,/Scope disputed · returned for Heavenly/);assert.match(h,/CAZ072, NVZ002; bulletin text lists CAZ519, CAZ073/);
 assert.match(h,/Bulletin expires/);assert.doesNotMatch(h,/Until Jan 1/);
 assert.equal((h.match(/<summary>Backcountry Avalanche Warning/g)||[]).length,2);
});
test('no event end is not a cleared pass when the bulletin expires',()=>{
 const warnings=[{event:'Avalanche Warning',start:now-1000,end:null,expires:now+hour}];
 const hours=Array.from({length:5},(_,i)=>({start:now+(i+1)*hour,end:now+(i+2)*hour,daylight:true,temperatureF:42,gustMph:3,precipChance:5,forecast:'Sunny'}));
 const p={warnings,hours,gridElevationDifferenceFt:-44,issuedAt:iso(now),gridIssuedAt:iso(now)};
 assert.equal(screenPassForecast(p,now).windows.length,0);
 assert.equal(screenPassForecast(p,now).warningBlocked,5);
});
test('point queries preserve null end and mark conflicting warning coverage incomplete',async()=>{
 const result=await fetchPassWeather(async url=>{
  if(url.includes('/alerts/'))return {features:[eastern,tahoe].map(properties=>({properties}))};
  if(url.includes('/points/'))return {properties:{gridId:'REV',gridX:34,gridY:81}};
  return {properties:{}};
 },now,'80');
 const p=result.passes[0];assert.equal(p.incomplete,true);assert.equal(p.warnings.length,2);assert.equal(p.warnings[0].end,null);assert.equal(p.warnings[0].expires,Date.parse(expiry));assert.ok(p.warnings[0].scopeConflict);
});


test('warning cards separate start, hazard end, publication expiry, scope and exact source on every view',async()=>{
 const p=page({now:iso(now)});await p.settle();
 const regular={event:'Winter Storm Warning',source:'https://api.weather.gov/alerts/test-winter',sent:iso(now-hour),onset:iso(now-2*hour),ends:iso(now+30*hour),expires:iso(now+6*hour),area:'Greater Lake Tahoe Area',description:'Travel could be difficult. Total snow accumulations of 6 to 12 inches.'};
 const future={...regular,id:'future',source:'https://www.weather.gov/rev/test-warning',onset:iso(now+2*hour),sent:iso(now-30*60000)};
 const unknown={...regular,id:'unknown',event:'High Wind Warning',source:'https://api.weather.gov/alerts/test-wind',ends:null};
 const regional={retrievedAt:iso(now),warnings:{retrievedAt:iso(now),groups:[{label:'Tahoe mountains',office:'REV',source:'https://www.weather.gov/rev/',zones:['CAZ072'],alerts:[{...regular,id:'regular'},future,unknown]}]}};
 const primary={retrievedAt:iso(now),reports:[{id:'heavenly',office:'REV',alerts:[regular,future,unknown]}]};
 p.run('wxState.data='+JSON.stringify(primary)+';wxState.failed=false');
 const ski=p.run('wxAlertList(false)');
 p.run('renderStormAlerts('+JSON.stringify(regional)+')');
 const fallback=p.elements.get('overviewStormAlerts').innerHTML;
 const mountain=p.run('regionalWarningMarkup('+JSON.stringify(regional)+')');
 for(const html of [ski,fallback,mountain]){
  assert.match(html,/warning feed checked Dec 31, 8:00 AM PT/);
  assert.match(html,/Listed start Dec 31, 6:00 AM PT/);
  assert.match(html,/Starts Dec 31, 10:00 AM PT/);
  assert.match(html,/Until Jan 1, 2:00 PM PT/);
  assert.match(html,/Bulletin expires Dec 31, 2:00 PM PT · hazard end unknown/);
  assert.match(html,/Published area<\/small><b>Greater Lake Tahoe Area/);
  assert.match(html,/Issued<\/small><b>Dec 31, 7:00 AM PT/);
  assert.match(html,/Bulletin expires<\/small><b>Dec 31, 2:00 PM PT/);
  if(html===ski){assert.doesNotMatch(html,/api\.weather\.gov/);assert.match(html,/Official NWS alerts · exact resort link unavailable/);assert.match(html,/https:\/\/www.weather.gov\/rev\//)}else assert.match(html,/https:\/\/api.weather.gov\/alerts\/test-winter/);
  assert.match(html,/https:\/\/www.weather.gov\/rev\/test-warning/);
  assert.match(html,/Travel could be difficult/);
  assert.equal((html.match(/<summary>Winter Storm Warning/g)||[]).length,2);
  assert.doesNotMatch(html,/Until Dec 31, 2:00 PM PT/);
 }
 const stale={retrievedAt:iso(now-2*hour),warnings:{groups:[{office:'REV',label:'Tahoe mountains',zones:['CAZ072'],alerts:[]}]}};
 p.run('renderStormAlerts('+JSON.stringify(stale)+',true)');
 assert.equal(p.elements.get('overviewStormAlerts').hidden,false);
 assert.match(p.elements.get('overviewStormAlerts').innerHTML,/Earlier warning data only|earlier warning data only/);
 const older=p.run('regionalWarningMarkup('+JSON.stringify(stale)+',true)');
 assert.match(older,/Earlier warning data only/);assert.doesNotMatch(older,/No matching active/);
 const expired={...regional,warnings:{...regional.warnings,groups:[{...regional.warnings.groups[0],alerts:[{...unknown,expires:iso(now-hour)}]}]}};
 p.run('renderStormAlerts('+JSON.stringify(expired)+')');
 assert.match(p.elements.get('overviewStormAlerts').innerHTML,/Current warning status unverified until refresh/);
 assert.match(p.run('regionalWarningMarkup('+JSON.stringify(expired)+')'),/Current warning status unverified until refresh/);
});
