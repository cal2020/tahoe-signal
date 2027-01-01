import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';
import {parseRegionalAvalanche,fetchRegionalAvalanche,regionalAvalancheReceipt} from '../worker/avalanche-center.js';
import {captureForecastSweep,fetchForecastBand,forecastPoints,latestForecastSweep} from '../worker/forecast-history.js';
import {compareRegionalAvalanche,independentRegionalListing,checkLiveRegionalAvalanche} from '../scripts/live-avalanche-agreement.mjs';

const now=Date.parse('2027-01-01T12:13:00Z'),iso=t=>new Date(t).toISOString(),minute=60000,source='https://api.avalanche.org/v2/public/products/map-layer/SAC';
const points=['base','mid','upper'].flatMap(forecastPoints);
// The feature ID and no-rating schema were observed live; polygon and
// numbered rating fixtures below are controlled replays, not live forecasts.
const ring=[[-121,38],[-119,38],[-119,40],[-121,40],[-121,38]];
const raw=(overrides={},geometry={type:'MultiPolygon',coordinates:[[ring]]})=>({type:'FeatureCollection',features:[{type:'Feature',id:2458,geometry,properties:{center_id:'SAC',name:'Central Sierra Nevada',center:'Sierra Avalanche Center',timezone:'America/Los_Angeles',danger:'no rating',danger_level:-1,start_date:null,end_date:null,warning:{product:null},...overrides}}]});
const active=()=>raw({danger:'high',danger_level:4,start_date:iso(now-60*minute),end_date:iso(now+5*minute),warning:{product:'warning',start_date:iso(now-30*minute),end_date:iso(now+4*minute)}});
const appPayload=r=>({retrievedAt:iso(now),reports:[],avalancheCenter:r});
test('official no-rating listing verifies region membership but never implies no avalanche danger or warning',async()=>{
 const data=raw(),r=parseRegionalAvalanche(data,points,now);
 assert.equal(r.listing,'verified');assert.equal(r.targets.length,18);assert.ok(r.targets.every(p=>p.state==='inside'));
 assert.deepEqual(r.rating,{state:'no-rating',level:null,publishedLevel:null,issuedAt:null,expiresAt:null});
 assert.equal(r.warning.state,'unverified');assert.equal(r.warning.product,null);
 const audit=compareRegionalAvalanche(data,appPayload(r),now);
 assert.equal(audit.status,'regional-listing-agreement-verified');assert.equal(audit.matched,18);assert.equal(audit.currentRatingVerified,false);assert.equal(audit.activeRegionalWarningVerified,false);
 const p=page({now:iso(now)});await p.settle();p.run('wxState.failed=false;wxState.data='+JSON.stringify(appPayload(r)));const html=p.run('wxAlertList(false)');
 assert.match(html,/<article class="notice wx-avalanche"><strong>Backcountry avalanche · Central Sierra Nevada<\/strong><div class="wx-avalanche-status"><p>No current danger rating published<\/p><small class="wx-older">Current regional warning status unverified<\/small><\/div>/);
 assert.match(html,/<div class="wx-avalanche-scope"><small[^>]*>18\/18 named forecast coordinates[^<]+<\/small><small[^>]*>Sierra Avalanche Center[^<]+<\/small><\/div><div class="wx-avalanche-clocks"><small[^>]*>Map feed checked[^<]+<\/small><\/div>/);
 assert.match(html,/href="https:\/\/www.sierraavalanchecenter.org\/forecasts\/avalanche\/central-sierra-nevada"/);
 assert.match(html,/No current danger rating published/);assert.match(html,/Current regional warning status unverified/);assert.match(html,/18\/18 named forecast coordinates/);assert.match(html,/not slope-specific danger, resort patrol clearance, road access/);assert.doesNotMatch(html,/0\/5|Regional danger [1-5]\/5|No active warning listed/);
});
test('current danger and warning are timestamped separately, expire independently, and never satisfy NWS or patrol coverage',async()=>{
 const r=parseRegionalAvalanche(active(),points,now);assert.equal(r.rating.state,'current');assert.equal(r.rating.level,4);assert.equal(r.warning.state,'active');
 assert.equal(compareRegionalAvalanche(active(),appPayload(r),now).currentRatingVerified,true);
 const noWarning=parseRegionalAvalanche(raw({danger:'high',danger_level:4,start_date:iso(now-minute),end_date:iso(now+5*minute),warning:{product:null}}),points,now);
 assert.equal(noWarning.warning.state,'not-listed');
 const expiredWarning=regionalAvalancheReceipt(r,now+4*minute);assert.equal(expiredWarning.warning.state,'expired');assert.equal(expiredWarning.rating.state,'current');
 const expired=regionalAvalancheReceipt(r,now+5*minute);assert.equal(expired.rating.state,'expired');assert.equal(expired.rating.level,null);assert.equal(expired.warning.state,'expired');
 assert.equal(regionalAvalancheReceipt(noWarning,now+5*minute).warning.state,'unverified');
 assert.equal(regionalAvalancheReceipt(r,now+31*minute).rating.state,'stale');
 for(const clock of [now,now+5*minute]){
  const p=page({now:iso(clock)});await p.settle();p.run('wxState.failed=false;wxState.data='+JSON.stringify(appPayload(r)));
  p.run('state.latestForecastSweep={regionalAvalanche:'+JSON.stringify(r)+'}');
  const html=p.run('wxAlertList(false)');
  assert.match(html,/<div class="wx-avalanche-clocks"><small[^>]*>Map feed checked[^<]+<\/small><small[^>]*>Background check[^<]+<\/small><\/div>/);
  if(clock===now){assert.match(html,/Regional danger 4\/5 · High/);assert.match(html,/Regional warning · valid from/);}
  else{assert.doesNotMatch(html,/Regional danger 4\/5|Regional warning · valid from/);assert.match(html,/Previous rating expired/);}
 }
});
test('strict exact region identity, closed polygons, holes, boundary uncertainty and ambiguous clocks',()=>{
 const p=points[0],hole=[[p.lon-.001,p.lat-.001],[p.lon+.001,p.lat-.001],[p.lon+.001,p.lat+.001],[p.lon-.001,p.lat+.001],[p.lon-.001,p.lat-.001]];
 const data=raw({},{type:'Polygon',coordinates:[ring,hole]}),r=parseRegionalAvalanche(data,points,now),ind=independentRegionalListing(data,now);
 assert.equal(r.targets[0].state,'outside');assert.deepEqual(r.targets,ind.targets);
 const edge=[{id:'kirkwood',band:'base',lat:39,lon:-121},{id:'rose',band:'base',lat:39,lon:-122}];
 assert.deepEqual(parseRegionalAvalanche(raw(),edge,now).targets.map(x=>x.state),['boundary-unverified','outside']);
 const duplicate=raw();duplicate.features.push(duplicate.features[0]);
 const wrongId=raw();wrongId.features[0].id=123;
 for(const invalid of [duplicate,wrongId,raw({center_id:'ESAC'}),raw({timezone:'UTC'}),raw({},{type:'Polygon',coordinates:[ring.slice(0,-1)]}),raw({},{type:'Polygon',coordinates:[[[-121,38],[-120,39],[-119,40],[-121,38]]]}),{}]){
  const x=parseRegionalAvalanche(invalid,points,now);assert.equal(x.listing,'unverified');assert.ok(x.targets.every(t=>t.state==='unverified'));assert.equal(x.rating.level,null);
 }
 for(const invalid of [
  {danger:'high',danger_level:2,start_date:iso(now-minute),end_date:iso(now+minute)},
  {danger:'high',danger_level:4,start_date:'2027-01-01T05:00:00',end_date:'2027-01-02T05:00:00'},
  {danger:'high',danger_level:4,start_date:'2027-02-30T00:00:00Z',end_date:'2027-03-01T00:00:00Z'},
  {danger:'high',danger_level:4,start_date:iso(now+minute),end_date:iso(now+2*minute)}
 ])assert.equal(parseRegionalAvalanche(raw(invalid),points,now).rating.level,null);
 const corrupted=structuredClone(r);corrupted.targets[0].state='inside';assert.equal(compareRegionalAvalanche(data,appPayload(corrupted),now).status,'regional-listing-incomplete');
 assert.equal(compareRegionalAvalanche(data,{retrievedAt:iso(now)},now).status,'regional-listing-incomplete');
});
test('scheduled regional capture runs once per rotation independently of failed NWS sources and is read back as a separate receipt',async()=>{
 const db=database(),seen=[];
 for(let i=0;i<18;i++){
  const r=await captureForecastSweep(db,url=>{if(url===source){seen.push(i);return raw()}throw Error('NWS fixture unavailable')},now+i*minute);
  assert.equal(r.gridState,'unavailable');assert.notEqual(r.warningState,'ok');
 }
 assert.equal(seen.length,1);
 const result=await latestForecastSweep(db,now+18*minute);
 assert.equal(result.gridCount,0);assert.equal(result.warningCount,0);assert.equal(result.regionalAvalanche.listing,'verified');assert.equal(result.regionalAvalanche.rating.state,'no-rating');assert.equal(result.regionalAvalanche.targets.length,18);
 assert.equal((await latestForecastSweep(db,now+50*minute)).regionalAvalanche.listing,'stale');assert.ok(result.targets.every(t=>!t.regionalAvalanche));
 db.sql.close();
});
test('foreground only requests the regional listing once for upper forecast; independent live checker separates source listing from missing app coverage',async()=>{
 let count=0;const fetcher=url=>{if(url===source){count++;return raw()}throw Error('fixture')};
 const upper=await fetchForecastBand(null,fetcher,'upper',now);assert.equal(count,1);assert.equal(upper.avalancheCenter.listing,'verified');
 await fetchForecastBand(null,fetcher,'base',now);await fetchForecastBand(null,fetcher,'mid',now);assert.equal(count,1);
 const checked=await checkLiveRegionalAvalanche({origin:'https://fixture.test',clock:()=>now,fetcher:async url=>Response.json(url===source?raw():appPayload(upper.avalancheCenter))});
 assert.equal(checked.status,'regional-listing-agreement-verified');assert.equal(checked.currentRatingVerified,false);
 const missing=await checkLiveRegionalAvalanche({origin:'https://fixture.test',clock:()=>now,fetcher:async url=>Response.json(url===source?raw():{})});
 assert.equal(missing.status,'regional-listing-incomplete');assert.equal(missing.sourceListing,'verified');
 const denied=await fetchRegionalAvalanche(async()=>{throw Error('403')},points,now);assert.equal(denied.listing,'unverified');assert.equal(denied.rating.level,null);
});
