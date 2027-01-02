import test from 'node:test';
import assert from 'node:assert/strict';
import {page,mountain,plain} from './page-harness.mjs';

test('W18 original 2:30 PM departure, 25–40 minute transfer, 3 PM cutoff then shortened operator return at 2:45 PM',async()=>{
 const now='2027-01-02T22:00:00Z',p=page({now});await p.settle();
 p.run("Object.assign(tripChoices,{area:'heavenly',base:'ca'});dayPlan.pick=dayPlanToday();dayPlan.arrival='08:00';dayPlan.level='any';Object.assign(tripBudget,{ticket:'yes',lot:'yes',startBack:'14:30',transfer:'25',reserve:'15',last:'15:00',toCar:'15',exit:'16:00',first:'09:00',park:'0',walk:'0',queue:'0'});");
 const map=p.run("accessMap('heavenly')"),ids=[...new Set(map.links.flatMap(l=>Array.isArray(l[2])?l[2]:[]))];
 const trails=ids.map(id=>({id,name:'Fixture connector '+id,area:'California',status:'Open',difficulty:'Green',groomed:false}));
 const install=closeTime=>{
  const r=mountain(p.run,'heavenly',{}, {now:Date.parse(now),trails,closeTime});
  p.run('liftView.reports.heavenly='+JSON.stringify(r)+';dayPlanSeen={}');
 };
 install('3:00 PM');
 const timing=plain(p.run("skiTiming(dayPlanToday(),tripBudget,tripInstant(dayPlanToday(),'08:00'),tripInstant(dayPlanToday(),'16:00'))"));
 assert.equal(new Date(timing.early).toISOString(),'2027-01-02T22:55:00.000Z');
 assert.equal(new Date(timing.late).toISOString(),'2027-01-02T23:10:00.000Z');
 assert.equal(timing.missed,true);
 const budget=p.run("skiBudget(dayPlanToday(),[])");
 assert.match(budget,/2:55 PM.*3:10 PM.*Possible missed last ride/);
 assert.match(budget,/No alternate return verified/);assert.doesNotMatch(budget,/min maximum ski window/);
 const returnMarkup=()=>p.run("parkedReturn('heavenly','ca',dayPlanToday(),dayPlanBasis('heavenly',dayPlanToday()))");
 assert.match(returnMarkup(),/Possible missed return by 3:00 PM/);
 install('2:45 PM'); // New source publication, while manual cutoff remains 3 PM.
 assert.equal(p.run("tripBudget.last"),'15:00');
 const z=plain(p.run("dayPlanAccess('heavenly','ca').zones"));
 assert.ok(z.some(x=>x.backCloses==='2:45 PM'&&x.transferMiss&&x.transferRisk&&x.kind==='oneway'));
 const shorter=returnMarkup();assert.match(shorter,/Earliest entered transfer misses the listed 2:45 PM return/);
 assert.match(shorter,/Service hours and seats unconfirmed/);
 p.run("tripBudget.last='14:45'");
 const updated=p.run("skiBudget(dayPlanToday(),[])");
 assert.match(updated,/Too late for the last ride/);assert.doesNotMatch(updated,/min maximum ski window/);
});
