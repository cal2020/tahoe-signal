import test from 'node:test';import assert from 'node:assert/strict';import {page,mountain} from './page-harness.mjs';
const now='2027-01-02T18:00:00Z';
async function setup(){const a=page({now});await a.settle();
 a.run("Object.assign(tripChoices,{area:'heavenly',base:'ca',terrain:'open',routePreference:'flat'});dayPlan.level='any';dayPlan.pick=dayPlanToday()");
 const map=a.run("accessMap('heavenly')"),ids=[...new Set(map.links.flatMap(l=>Array.isArray(l[2])?l[2]:[]))];
 const trails=[...ids.map(id=>({id,name:'Fixture connector '+id,area:'California',status:'Open',difficulty:'Green',groomed:false})),{id:'fx-bowl',name:'Example Expert Bowl',area:'Nevada',status:'Open',difficulty:'Black',groomed:false},{id:'fx-trees',name:'Example Glades',area:'Nevada',status:'Open',difficulty:'Black',groomed:false},{id:'fx-groomed',name:'Example Groomer',area:'California',status:'Open',difficulty:'Green',groomed:true},{id:'fx-closed',name:'Example Closed Bowl',area:'Nevada',status:'Closed',difficulty:'Black',groomed:false}];
 const distinct=closures=>mountain(a.run,'heavenly',closures,{now:Date.parse(now),trails,closeTime:'4:00 PM'});
 const load=closures=>a.run('liftView.reports.heavenly='+JSON.stringify(distinct(closures))+';dayPlanSeen={}');load({});
 return {a,load};
}
const markup=a=>a.run("preferredTerrainCandidates('heavenly','ca',dayPlanToday(),dayPlanBasis('heavenly',dayPlanToday()))");
test('W06 named expert bowl and glades, groomed fallback, reported connectors and return cutoff, flat exits explicitly unverified',async()=>{
 const {a,load}=await setup();let h=markup(a);assert.match(h,/Example Expert Bowl/);assert.doesNotMatch(h,/Example Closed Bowl/);assert.match(h,/Groomed fallback candidates.*Example Groomer/s);assert.match(h,/Sky Express.*California Trail/s);assert.match(h,/last listed return 4:00 PM PT/);assert.match(h,/No route is confirmed flat-free/);assert.match(h,/Exact trail-level start, end, return grade/);
 a.run("tripWorkspaceChange('terrain','trees')");h=markup(a);assert.match(h,/Example Glades/);assert.doesNotMatch(h,/Example Expert Bowl/);
 load({2775:'Closed'});h=markup(a);assert.doesNotMatch(h,/Example Glades/);assert.match(h,/No qualified preferred named candidate/);assert.doesNotMatch(h,/Example Groomer/);
 load({});a.run("dayPlan.level='green';dayPlanSeen={};tripChoices.terrain='open'");h=markup(a);assert.doesNotMatch(h,/Example Expert Bowl/);assert.match(h,/No qualified preferred named candidate/);assert.match(h,/Example Groomer/);a.run("dayPlan.level='any';dayPlanSeen={}");
 a.run("liftView.reports.heavenly.lifts.forEach(x=>x.closeTime=null);dayPlanSeen={}");h=markup(a);assert.doesNotMatch(h,/Example Groomer/);assert.match(h,/No qualified preferred named candidate/);
});
test('W06 date and stale status withhold names; explicit route preference persists only in browser draft',async()=>{
 const {a}=await setup();assert.match(a.run("preferredTerrainCandidates('heavenly','ca',dayPlanShift(dayPlanToday(),1),{mode:'planned'})"),/Current named trail and return candidates unverified/);
 a.run("liftView.reports.heavenly.failedRefresh=true;dayPlanSeen={}");assert.doesNotMatch(markup(a),/Example Expert Bowl/);
 assert.equal(a.run("tripWorkspaceChange('routePreference','flat')"),true);assert.equal(a.run('saveTripDraft()'),true);assert.equal(JSON.parse(a.storage.get('ts-trip-draft-v1')).routePreference,'flat');assert.equal(a.run("tripWorkspaceChange('routePreference','')"),true);assert.equal(a.run('restoreTripDraft()'),true);assert.equal(a.run('tripChoices.routePreference'),'flat');
});
