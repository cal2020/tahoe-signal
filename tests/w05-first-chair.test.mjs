import test from 'node:test';import assert from 'node:assert/strict';import {page} from './page-harness.mjs';
const now='2027-01-02T16:00:00Z';
test('W05 cutoff, party size, booking and later first ride remain distinct from occupancy and real first chair',async()=>{
 const p=page({now});await p.settle();
 p.run("Object.assign(tripChoices,{area:'northstar',base:'village',approach:'west',departure:'',parkingTarget:''});dayPlan.arrival='08:00';dayPlan.people=1;Object.assign(tripBudget,{park:'10',walk:'15',queue:'10',first:'09:00',ticket:'yes',lot:'yes'})");
 const parking=()=>p.run("tripSelectedParking('northstar','village',dayPlanToday())");
 let x=parking();assert.equal(x.badge,'Reserve first');assert.ok(x.booking?.url?.startsWith('https://'));assert.match(x.text,/20/);
 p.run('dayPlan.people=4');x=parking();assert.equal(x.badge,'Reserve first');assert.equal(x.price,0);assert.ok(x.booking?.url);
 p.run("dayPlan.arrival='11:45'");x=parking();assert.match(x.text,/arrive by 11 AM to guarantee the reservation/);assert.match(x.text,/not current lot availability/);assert.match(x.text,/Conflicting published cutoffs/);
 p.run("dayPlan.arrival='13:00'");x=parking();assert.equal(x.badge,'No reservation');assert.equal(x.booking,null);
 p.run("dayPlan.arrival='08:00'");const timing=()=>p.run("skiBudget(dayPlanToday(),[])");
 assert.match(timing(),/Estimated first ride 2027-01-02 9:10 AM PT/);assert.match(timing(),/10 min after your entered earliest lift time/);assert.match(timing(),/Opening, queue and lot access not verified/);
 p.run("dayPlan.arrival='09:00'");assert.match(timing(),/35 min after your entered earliest lift time/);
 p.run("tripBudget.lot='no'");assert.doesNotMatch(timing(),/Estimated first ride/);assert.match(timing(),/Blocked/);
});
test('W05 cross-date arrivals suppress booking even on free dates and on a named shuttle fallback',async()=>{
 const p=page({now});await p.settle();
 p.run("Object.assign(tripChoices,{area:'northstar',base:'village',departure:'2027-01-02T23:30',parkingTarget:''}); dayPlan.arrival='09:00';Object.assign(tripBudget,{drive:'90',delay:'0',park:'10',walk:'15',queue:'10',first:'09:00',ticket:'yes',lot:'yes'})");
 const selected=()=>p.run("tripSelectedParking('northstar','village',dayPlanToday())");
 assert.equal(selected().badge,'Check arrival date');assert.equal(selected().booking,null);
 p.run('tripChoices.parkingTarget=castlePeakTarget');assert.equal(selected().badge,'Check arrival date');assert.equal(selected().booking,null);
 const weekday=p.run("dayPlanPark('northstar','village','2027-01-06',tripInstant('2027-01-07','09:00'))");assert.equal(weekday.badge,'Check arrival date');assert.equal(weekday.booking,null);
 assert.doesNotMatch(p.run("skiBudget(dayPlanToday(),[])"),/Estimated first ride/);
});
