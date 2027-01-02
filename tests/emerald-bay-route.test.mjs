import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
import {stormPairRoute} from '../worker/storm-trip-monitor.js';
import {fetchReturnWeather} from '../worker/pass-weather.js';
const now=Date.parse('2027-01-01T08:40:00Z'),stamp=new Date(now).toISOString();
test('original D01: Emerald Bay closure blocks only the crossing itinerary; both directions and decision point',async()=>{
 const p=page({now:stamp});await p.settle();
 const out=JSON.parse(JSON.stringify(p.run(`(()=>{
  const stamp=new Date(Date.now()).toISOString();
  state.roads=[{id:'89',status:'closure',report:'Is closed from Emerald Bay to D. L. Bliss State Park - Due to snow',fetchedAt:stamp,evidence:{bulletinPublishedAt:stamp,pointsVerified:true}}];
  supplementalState.chains={data:{retrievedAt:stamp,points:[{name:'Olympic Valley',direction:'South',status:'R-2',route:'SR-89',recordTime:{recordDate:'2027-01-01',recordTime:'00:38:02'}}]}};
  state.chp={retrievedAt:stamp,incidents:[]};
  laneView.data={retrievedAt:stamp,districts:[{current:true,issuedAt:stamp}],rows:[]};
  const get=(a,b)=>{const {route,direction}=stormPairRoute(a,b);return {route,headline:stormJourneyHeadline(route,direction),html:stormJourneyRoadMarkup(route,direction)}};
  const northern=get('Truckee','Olympic Valley'),cross=get('South Lake Tahoe','Tahoe City'),reverse=get('Tahoe City','South Lake Tahoe');
  const alternate=get('South Lake Tahoe','Incline Village');
  state.roads[0].report='No traffic restrictions are reported';state.roads[0].status='clear';
  const release=get('South Lake Tahoe','Tahoe City');
  state.roads[0].report='Is closed from Emerald Bay to Bliss Park (El Dorado Co) - Due to snow';state.roads[0].status='closure';
  const actualWording=get('South Lake Tahoe','Tahoe City'),actualNorth=get('Truckee','Olympic Valley');
  state.roads[0].report='Is closed at Emerald Bay';state.roads[0].status='closure';
  const atPoint=get('South Lake Tahoe','Tahoe City'),atNorth=get('Truckee','Olympic Valley');
  return {northern,cross,reverse,alternate,release,actualWording,actualNorth,atPoint,atNorth};
 })()`)));
 assert.deepEqual(out.northern.route.names,['Truckee','Olympic Valley']);
 assert.match(out.northern.headline,/R-2 reported/);
 assert.doesNotMatch(out.northern.headline,/Closure \/ hold notice/);
 assert.doesNotMatch(out.northern.html,/Emerald Bay|Bliss State Park|Reported blockage/);
 assert.deepEqual(out.cross.route.names,['South Lake Tahoe','Emerald Bay','Tahoe City']);
 assert.match(out.cross.headline,/^Closure \/ hold notice/);
 assert.match(out.cross.html,/SR-89 · South Lake Tahoe → Tahoe City/);
 assert.match(out.cross.html,/Recheck the official extent before entering SR-89 from South Lake Tahoe\. No detour verified/);
 assert.match(out.cross.html,/Is closed from Emerald Bay to D\. L\. Bliss State Park/);
 assert.match(out.reverse.html,/Recheck the official extent before entering SR-89 from Tahoe City\. No detour verified/);
 assert.doesNotMatch(out.cross.html,/Olympic Valley/);
 assert.deepEqual(out.release.route.names,out.cross.route.names);assert.doesNotMatch(out.release.headline,/Closure \/ hold notice/);
 assert.match(out.release.html,/passage unknown|coverage incomplete/i);
 assert.match(out.actualWording.headline,/^Closure \/ hold notice/);assert.doesNotMatch(out.actualNorth.headline,/Closure \/ hold notice/);
 assert.match(out.atPoint.headline,/^Closure \/ hold notice/);assert.doesNotMatch(out.atNorth.headline,/Closure \/ hold notice/);
 // If the user explicitly selects another reference route, its own independent
 // Nevada road checks remain unknown; the Emerald Bay closure cannot clear it.
 assert.ok(out.alternate.route.legs.some(l=>l[4].nv==='US-50'));assert.ok(out.alternate.route.legs.some(l=>l[4].nv==='SR-28'));
 assert.match(out.alternate.html,/Passage unverified/);assert.doesNotMatch(out.alternate.html,/Emerald Bay/);
 assert.deepEqual(stormPairRoute('Truckee','Olympic Valley').route.names,['Truckee','Olympic Valley']);
});
test('Olympic Valley highway weather is independently queried at the official checkpoint and never the resort base',async()=>{
 const urls=[];
 const data=await fetchReturnWeather(async u=>{urls.push(u);return null},'lake',now,'Olympic Valley');
 assert.deepEqual(data.points.map(p=>[p.name,p.lat,p.lon]),[['Olympic Valley',39.20212,-120.20086]]);
 assert.ok(urls.some(u=>u==='https://api.weather.gov/points/39.2021,-120.2009'));
 assert.ok(urls.some(u=>u==='https://api.weather.gov/alerts/active?point=39.2021,-120.2009'));
 assert.equal(data.points[0].unavailable,true);
});
test('complete same-endpoint east shore reference checks each state independently and never replaces west shore',async()=>{
 const p=page({now:stamp});await p.settle();
 const x=JSON.parse(JSON.stringify(p.run(`(()=>{
 const t=new Date(Date.now()).toISOString();
 state.roads=[{id:'89',status:'closure',report:'Is closed from Emerald Bay to Bliss Park (El Dorado Co) - Due to snow',fetchedAt:t,evidence:{bulletinPublishedAt:t,pointsVerified:true}},{id:'50',status:'chains',report:'Chains are required from South Lake Tahoe to Spooner Junction',fetchedAt:t,evidence:{bulletinPublishedAt:t,pointsVerified:true}},{id:'28',status:'closure',report:'Is closed at Kings Beach',fetchedAt:t,evidence:{bulletinPublishedAt:t,pointsVerified:true}}];
 supplementalState.nevada={data:{retrievedAt:t,groups:[{route:'US-50',segments:[{segment:'From California border to Glenbrook, Nevada',direction:'Eastbound',status:'Chains or Snow Tires Required',observedAt:t}],incidentsAt:t,incidents:[]},{route:'SR-28',segments:[{segment:'From US-50 to Memorial Point Scenic Overlook',direction:'Northbound',status:'Road Closed',observedAt:t}],incidentsAt:t,incidents:[]}]}};
 const west=stormPairRoute('South Lake Tahoe','Tahoe City'),alt=stormEastShoreReference('South Lake Tahoe','Tahoe City'),rev=stormEastShoreReference('Tahoe City','South Lake Tahoe');
 const before=stormEastShoreComparison(west.route,west.direction);
 supplementalState.nevada.data.groups=supplementalState.nevada.data.groups.filter(g=>g.route!=='SR-28');
 const noNv=stormEastShoreComparison(west.route,west.direction);
 return {alt,rev,before,noNv,west,westAfter:stormPairRoute('South Lake Tahoe','Tahoe City'),unrelated:stormEastShoreComparison(stormPairRoute('Truckee','Olympic Valley').route,'east')};
 })()`)));
 assert.deepEqual(x.alt.names,['South Lake Tahoe','Kingsbury Grade (US-50)','Spooner Junction','Incline Village','Crystal Bay','Kings Beach','Tahoe City']);
 assert.deepEqual(x.rev.names,[...x.alt.names].reverse());
 assert.equal(x.alt.legs[0][4].nv,'US-50');assert.ok(x.alt.legs.some(l=>l[4].nv==='SR-28'));assert.ok(x.alt.legs.some(l=>l[0]==='28'));
 assert.match(x.before,/US-50 · California evidence/);assert.match(x.before,/US-50 · Nevada evidence/);assert.match(x.before,/NV-28 · Spooner Junction → Incline Village/);assert.match(x.before,/SR-28 · Nevada evidence · Crystal Bay → Kings Beach/);assert.match(x.before,/SR-28 · California evidence · Crystal Bay → Kings Beach/);assert.match(x.before,/SR-28 · Kings Beach → Tahoe City/);
 const anchors=[...x.before.matchAll(/data-refresh-anchor="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(anchors).size,anchors.length,'each state and modeled road section retains its own refresh identity');
 assert.match(x.before,/Is closed at Kings Beach/);assert.match(x.before,/Road Closed|Closure reported|Closure notice/i);
 assert.match(x.noNv,/No verified segment listing/);assert.match(x.noNv,/US-50 · Nevada evidence/);assert.match(x.noNv,/Is closed at Kings Beach/);
 assert.match(x.noNv,/not a verified detour/);assert.match(x.noNv,/No drive time or open route is established/);
 assert.deepEqual(x.westAfter,x.west);assert.equal(x.unrelated,'');
});
