import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain,mountain} from './page-harness.mjs';
const now='2027-01-16T17:00:00Z',day='2027-01-16';
const q=JSON.stringify;
const policy=(p,product,area,date)=>plain(p.run('passPolicy('+[product,area,date].map(q).join(',')+')'));
const set=(p,k,v)=>p.run('partyPassChange('+q(k)+','+q(v)+')');
const status=p=>p.run('effectiveTicket()');
async function setup(){
 const p=page({now});await p.settle();
 p.run("Object.assign(tripChoices,{area:'northstar',base:'village',approach:'west'});dayPlan.pick='2027-01-16';dayPlan.people=2;dayPlan.arrival='10:00';syncTripTimingDay(dayPlanDay());syncPartyPassContext(tripChoices.area,dayPlanDay())");
 return p;
}
test('W15 named 2026/27 products respect distinct holiday calendars, weekday and destination scope',async()=>{
 const p=await setup();
 for (const id of ['epic-local','tahoe-local','tahoe-value']) {
  for (const d of ['2026-11-27','2026-11-28','2026-12-26','2026-12-31','2027-01-16','2027-02-13','2027-02-14'])
   assert.equal(policy(p,id,'northstar',d).kind,'blocked',id+d);
  assert.equal(policy(p,id,'heavenly','2027-01-17').kind,'listed');
 }
 assert.equal(policy(p,'epic','northstar',day).kind,'listed');
 assert.equal(policy(p,'tahoe-value','northstar','2027-01-09').kind,'blocked');
 assert.equal(policy(p,'tahoe-value','kirkwood','2027-01-09').kind,'blocked');
 assert.equal(policy(p,'tahoe-value','heavenly','2027-01-09').kind,'listed');
 assert.equal(policy(p,'ikon-base','palisades','2027-01-17').kind,'blocked');
 assert.equal(policy(p,'ikon-base','alpine','2026-12-31').kind,'listed');
 assert.equal(policy(p,'ikon','alpine',day).kind,'listed');
 assert.equal(policy(p,'palisades-local','alpine',day).kind,'listed');
 assert.equal(policy(p,'palisades-local','rose',day).kind,'blocked');
 assert.equal(policy(p,'rose-premier','rose',day).kind,'listed');
 assert.equal(policy(p,'rose-classic','rose','2027-02-15').kind,'blocked');
 assert.equal(policy(p,'rose-offpeak','rose','2027-01-02').kind,'blocked');
 assert.equal(policy(p,'rose-offpeak','rose','2027-01-09').kind,'blocked');
 assert.equal(policy(p,'rose-offpeak','rose','2027-03-06').kind,'listed');
 assert.equal(policy(p,'rose-select','rose','2027-01-18').kind,'unknown');
 assert.equal(policy(p,'epic-local','northstar','2027-12-26').kind,'unknown');
 assert.equal(policy(p,'ticket','northstar',day).kind,'unknown');
 assert.equal(policy(p,'other','northstar',day).kind,'unknown');
});
test('W15 two riders become three, one blackout blocks aggregate confirmation; separate ticket and dates require new checks',async()=>{
 const p=await setup();
 assert.equal(set(p,'count','2'),true);
 for(const i of [0,1]){assert.equal(set(p,'product:'+i,'epic'),true);assert.equal(set(p,'confirm:'+i,'yes'),true)}
 assert.equal(status(p),'yes');
 p.run("tripBudget.lot='yes'");
 assert.equal(set(p,'count','3'),true);
 assert.equal(status(p),'');
 assert.equal(p.run("tripBudget.lot"),'');
 assert.deepEqual(plain(p.run('partyPass.rows.map(r=>r.confirm)')),['yes','yes','']);
 assert.equal(set(p,'product:2','tahoe-value'),true);
 assert.equal(status(p),'no');
 assert.equal(set(p,'confirm:2','yes'),false);
 assert.equal(p.run("tripWorkspaceChange('ticket','yes')"),false);
 const markup=()=>p.run("partyPassOutlook('northstar','village',dayPlanDay())");
 let s=markup();
 assert.match(s,/Rider 3 · Tahoe Value Pass.*Published blackout date/);
 assert.match(s,/Possible alternative:.*2027-01-17/);
 assert.match(s,/Price, stock and entitlement are not confirmed/);
 assert.match(s,/costs \$20 for 3 or fewer people/);
 assert.match(s,/parknorthstar.com/);
 assert.match(s,/Cancel by 8 AM/);
 assert.match(s,/Selected parking status/);
 assert.match(s,/No lot space or booking is independently confirmed/);
 assert.equal(set(p,'product:2','ticket'),true);
 assert.equal(status(p),'');
 assert.match(markup(),/Separate ticket: verify date, mountain, price, refund terms/);
 assert.equal(set(p,'confirm:2','yes'),true);
 assert.equal(status(p),'yes');
 assert.equal(p.run("tripWorkspaceChange('date','2027-01-17')"),true);
 assert.equal(status(p),'');
 p.run("syncPartyPassContext(tripChoices.area,dayPlanDay())");
 assert.deepEqual(plain(p.run('partyPass.rows.map(r=>r.confirm)')),['','','']);
 assert.equal(set(p,'count','2'),true);assert.equal(set(p,'count','3'),true);
 assert.equal(p.run('partyPass.rows[2].product'),'');
 assert.equal(set(p,'count','9'),false);assert.equal(set(p,'product:9','epic'),false);
 assert.equal(set(p,'product:2','__proto__'),false);
 assert.ok(![...p.storage.keys()].some(k=>/partyPass/i.test(k)));
});
test('W15 date-specific parking prices, lot sold out, fallback rules and pass lock in the decision panel',async()=>{
 const p=await setup();
 set(p,'count','3');for(let i=0;i<3;i++){set(p,'product:'+i,'epic');set(p,'confirm:'+i,'yes')}
 const decision=()=>p.run("decisionPanel('northstar','village',dayPlanDay(),['80','267'],tripSelectedParking('northstar','village',dayPlanDay()),{alerts:[]},{mode:'live',text:'fixture'},{lifts:[]})");
 p.run("Object.assign(tripBudget,{park:'0',walk:'20',queue:'10',first:'09:00',startBack:'15:30',transfer:'15',reserve:'5',last:'17:00',exit:'18:00',toCar:'45',lot:'yes'});state.roads=[{id:'80',status:'clear',report:'No traffic restrictions',fetchedAt:new Date().toISOString()},{id:'267',status:'clear',report:'No traffic restrictions',fetchedAt:new Date().toISOString()}];snowFocusFailed=false;snowSnapshot={reports:[{id:'northstar',issuedAt:new Date().toISOString(),observedAt:new Date().toISOString(),parking:[{name:'Village View',status:'Full'},{name:'Castle Peak Lots',status:'Open'}]}]}");
 let html=decision();assert.match(html,/Village View · Full · selected-lot match/);assert.match(html,/Lot unavailable/);assert.doesNotMatch(html,/maximum ski window/);
 // A distinct parking destination has its own availability and transfer requirements.
 p.run("tripChoices.parkingTarget=castlePeakTarget");
 const map=p.run("accessMap('northstar')"),ids=[...new Set(map.links.flatMap(l=>Array.isArray(l[2])?l[2]:[]))];
 const trails=ids.map(id=>({id,name:map.names[id],area:'Village at Northstar',status:'Open',difficulty:'Green'}));
 const lift=mountain(p.run,'northstar',{}, {now:Date.parse(now),trails,closeTime:'4:00 PM'});
 p.run("liftView.reports.northstar="+q(lift)+";dayPlanSeen={};dayPlan.level='green'");
 assert.match(p.run("partyPassOutlook('northstar','village',dayPlanDay())"),/Selected parking status:.*Castle Peak lots are listed as free/);
 html=decision();assert.match(html,/Castle Peak Lots · Open · selected-lot match/);assert.match(html,/Castle Peak Lots.*resort shuttle → The Village/);assert.match(html,/Conditional timing chain fits|unverified/);
 set(p,'product:2','tahoe-value');
 assert.equal(status(p),'no');html=decision();assert.match(html,/A rider has a blocked pass or ticket/);assert.doesNotMatch(html,/maximum ski window|Conditional timing chain fits/);
 assert.equal(p.run("captureReplan('northstar','village',dayPlanDay())"),true);assert.equal(p.run('replan.context.pass'),'no');
 // Four skiers with a contradictory occupancy still cannot confirm parking.
 set(p,'count','4');assert.match(p.run("partyPassOutlook('northstar','village',dayPlanDay())"),/At least four riders selected/);
 assert.equal(p.run("tripSelectedParking('northstar','village',dayPlanDay()).badge"),'Check parking');
 assert.equal(p.run("tripWorkspaceChange('lot','yes')"),false);
 assert.equal(p.run("tripWorkspaceChange('party','4')"),true);
 assert.match(p.run("partyPassOutlook('northstar','village',dayPlanDay())"),/free for 4 or more people/);
 assert.equal(p.run("tripWorkspaceChange('lot','yes')"),true);
});
test('W15 personal selections stay separate from calendar and reset per resort, mode and explicit changes',async()=>{
 const p=await setup();
 set(p,'count','1');set(p,'product:0','tahoe-local');
 assert.equal(status(p),'no');
 set(p,'product:0','other');assert.equal(status(p),'');set(p,'confirm:0','yes');assert.equal(status(p),'yes');
 assert.equal(p.run("tripWorkspaceChange('area','rose')"),true);
 assert.equal(status(p),'');p.run("syncPartyPassContext(tripChoices.area,dayPlanDay())");
 assert.equal(p.run('partyPass.rows[0].confirm'),'');
 set(p,'product:0','rose-premier');set(p,'confirm:0','yes');assert.equal(status(p),'yes');
 set(p,'count','0');assert.equal(status(p),'');assert.equal(p.run("tripWorkspaceChange('ticket','yes')"),true);assert.equal(status(p),'yes');
 assert.match(p.run("partyPassPanel('rose','main',dayPlanDay())"),/Check every rider’s pass/);
});
