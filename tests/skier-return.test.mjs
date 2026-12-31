import test from 'node:test';
import assert from 'node:assert/strict';
import {page,mountain} from './page-harness.mjs';
import {routeStatus} from '../worker/road-scope.js';
import {quantitativeSnowfallWindows} from '../worker/observations.js';

const now='2026-12-29T22:30:00Z';
test('Stagecoach return requires a verified, suitable Skyline Trail and last ride',async()=>{
 const p=page({now});await p.settle();
 const map=p.run("accessMap('heavenly')"),ids=[...new Set(map.links.flatMap(l=>Array.isArray(l[2])?l[2]:[]))];
 function stage(state,grade,closeTime=null){
  const trails=ids.filter(id=>id!=='2742'||state).map(id=>({id,name:map.names[id],area:'California',status:id==='2742'?state:'Open',difficulty:id==='2742'?grade:'Green'}));
  const m=mountain(p.run,'heavenly',{},{now:Date.parse(now),trails,closeTime});
  const reports=JSON.stringify({heavenly:m});
  const a=p.run("accessFrom('heavenly','stage',"+reports+",'green')");
  const counts=p.run("planRuns('heavenly','stage','green',"+reports+")");
  return {zone:a.zones.find(z=>z.node==='sky'),count:counts.open};
 }
 p.run("Object.assign(tripChoices,{area:'heavenly',base:'stage'}); Object.assign(tripBudget,{startBack:'14:45',transfer:'10',reserve:'5'})");
 const atCutoff=stage('Open','Green','3:00 PM');
 assert.equal(atCutoff.zone.transferRisk,true);assert.equal(atCutoff.count,0);
 p.run("tripBudget.startBack='14:35'");
 assert.equal(stage('Open','Green','3:00 PM').zone.kind,'yes');
 assert.equal(stage('Open','Green').zone.kind,'yes');
 for(const s of [stage(null,'Green'),stage('Unknown','Green'),stage('Open','Double Black Diamond'),stage('Closed','Green'),stage('Open','Green','2:30 PM')]){
  assert.notEqual(s.zone.kind,'yes');assert.equal(s.count,0);
 }
});
test('Full California Lodge report blocks the current booking action',async()=>{
 const p=page({now:'2026-12-29T17:00:00Z'});await p.settle();
 p.run('snowFocusFailed=false;snowSnapshot={reports:[{id:"heavenly",observedAt:new Date().toISOString(),parking:[{name:"California Lodge",status:"Full"}]}]}');
 const park=p.run("dayPlanPark('heavenly','ca',dayPlanToday())");
 assert.equal(park.booking,null);assert.match(park.badge,/unavailable/);
});
test('ancillary facility closures preserve separate highway evidence',()=>{
 assert.equal(routeStatus('The office closed at 5 pm. No traffic restrictions are reported for this area.'),'clear');
 assert.equal(routeStatus('Chains are required on all vehicles. The rest area is closed at 10 pm.'),'chains');
 assert.equal(routeStatus('The office closed at 5 pm. Is closed from Truckee to Baxter.'),'closure');
});
test('identical snow intervals count once and conflicting copies stay unresolved',()=>{
 const t=Date.parse('2026-12-29T18:00:00Z');
 const values=[12.7,25.4,0,38.1].map((value,i)=>({validTime:new Date(t+i*21600000).toISOString()+'/PT6H',value}));
 const total=value=>quantitativeSnowfallWindows({updateTime:new Date(t).toISOString(),snowfallAmount:{uom:'wmoUnit:mm',values:[...values,{...values[1],value}]}},t).windows[0].inches;
 assert.equal(total(25.4),3);assert.equal(total(50.8),null);
});
test('lift alert selects the affected area and shows the latest status beside the alert time',async()=>{
 const {pushChange}=await import('../worker/push.js');
 const p=page({now});await p.settle();
 const r=mountain(p.run,'heavenly',{2775:'Closed'},{now:Date.parse(now)});
 const lift=r.lifts.find(l=>l.id==='2775');
 p.feeds.lifts=[r];
 const link=pushChange({kind:'lifts',area:'heavenly'},{[lift.name]:'Open'},{[lift.name]:'Hold'},Date.parse(now)-90000).url;
 assert.match(link,/lifts\/heavenly\/event\//);
 p.run('navigate('+JSON.stringify(link.slice(2))+')');await p.settle();
 assert.match(p.elements.get('liftSummary').innerHTML,/Sky Express.*Alert link from.*Latest report: Closed/);
});
