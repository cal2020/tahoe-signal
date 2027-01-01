import test from 'node:test';
import assert from 'node:assert/strict';
import {page,mountain,plain,checkpoints} from './page-harness.mjs';
const now='2026-12-29T18:00:00Z',day='2026-12-29',at=Date.parse(now);
const quote=JSON.stringify;
const set=(p,k,v)=>p.run('replanChange('+quote(k)+','+quote(v)+')');
const result=p=>p.run('replanResults()');
async function setup({closedRoad=false}={}){
 const p=page({now});await p.settle();
 const map=plain(p.run('accessMap("heavenly")'));
 const trails=[...new Set(map.links.flatMap(l=>Array.isArray(l[2])?l[2]:[]))].map(id=>({id,name:map.names[id],area:'California',status:'Open',difficulty:'Green'}));
 const h=mountain(p.run,'heavenly',{2775:'Hold'},{now:at,trails,closeTime:'3:00 PM'});
 const k=mountain(p.run,'kirkwood',{},{now:at,closeTime:'3:30 PM'});
 p.run('Object.assign(liftView.reports,'+quote({heavenly:h,kirkwood:k})+');liftView.attempted=true;dayPlanSeen={};downloadedSkiClosures=[];downloadedSkiPlans=[];');
 // Explicit test route reports: closure is applicable to the only candidate
 // SR-88 corridor, not a forecast. Checkpoints themselves are not clearance.
 p.run('state.roads='+quote(['50','89','88'].map(id=>({id,status:id==='88'&&closedRoad?'closure':'clear',report:id==='88'&&closedRoad?'Is closed from Kirkwood to Carson Pass':'No restrictions reported',fetchedAt:now,sourceTime:now,evidence:{bulletinAt:now,bulletinPublishedAt:now}})))+';');
 p.run("tripChoices.area='heavenly';tripChoices.base='ca';tripChoices.parkingTarget='Fixture parked lot';tripChoices.departure='"+day+"T07:00';tripBudget.ticket='yes';tripBudget.lot='yes';tripBudget.exit='15:30';dayPlan.pick='"+day+"';dayPlan.level='green';dayPlan.people=2;");
 assert.equal(p.run("captureReplan('heavenly','ca',dayPlanDay())"),true);
 set(p,'decision','10:00');set(p,'preferred','2775');set(p,'alt','kirkwood:'+Object.keys(plain(p.run('accessMap("kirkwood").bases')))[0]);
 const zones=plain(p.run("replanLive(replan.context)"));const z=plain(p.run("accessFrom('heavenly','ca',displayLiftReports(),'green')")).zones.find(z=>z.kind==='yes'&&!z.missingCutoff);
 assert.ok(z,'fixture must have a usable mapped fallback');set(p,'zone',z.node);set(p,'shelter','yes');
 for(const [slot,fields] of Object.entries({wait:{delay:'45',last:'14:15',back:'30'},local:{delay:'10',last:'14:15',back:'30'},switch:{drive:'50',delay:'10',park:'15',walk:'10',queue:'5',last:'14:15',back:'25'}}))for(const [k,v] of Object.entries(fields))assert.equal(set(p,slot+':'+k,v),true);
 return {p,h,k,z};
}
test('W19: held preferred lift, independent local fallback and another resort; time spent, car deadline and original access preserved',async()=>{
 const {p,z}=await setup();
 const timing=key=>plain(p.run('replanTiming(replan.context,'+quote(key)+')'));
 assert.equal(timing('wait').minutes,210);assert.equal(timing('local').minutes,245);assert.equal(timing('switch').minutes,165);
 assert.equal(timing('wait').used,180);assert.equal(timing('local').used,180);assert.equal(timing('switch').used,180);
 const live=plain(p.run('replanLive(replan.context)'));assert.match(live.wait.text,/Sky Express.*Hold.*not confirmed/);
 assert.equal(live.wait.unconfirmed,true);assert.equal(live.local.zone.node,z.node);
 assert.match(result(p),/Original pass: Confirmed by me.*Original parking: Confirmed by me/);
 assert.match(result(p),/Alternate pass: Unconfirmed.*Alternate parking: Unconfirmed.*Route checked by you: Unconfirmed/);
 assert.match(result(p),/180 min \(not reset or added to remaining ski time\)/);
 assert.match(result(p),/No automatic recommendation/);
 assert.match(result(p),/Candidate corridors:.*89.*88/);
 assert.equal(set(p,'exit','16:00'),false);assert.equal(p.run('replan.exit'),'15:30');
 set(p,'exit','13:00');assert.equal(timing('wait').minutes,105);assert.equal(timing('switch').minutes,65);
 assert.equal(p.run('tripChoices.parkingTarget'),'Fixture parked lot');assert.equal(p.run('tripBudget.exit'),'15:30');
});
test('new parking and pass decisions are independent; changing alternate resets the entire transfer candidate without resetting old base',async()=>{
 const {p}=await setup();set(p,'altPass','yes');set(p,'altLot','yes');set(p,'altRoute','yes');
 assert.equal(set(p,'alt','northstar:village'),true);
 assert.equal(p.run('replan.altPass'),'');assert.equal(p.run('replan.altLot'),'');assert.equal(p.run('replan.altRoute'),'');assert.equal(p.run('replan.switch.drive'),'');
 assert.equal(p.run('replan.context.pass'),'yes');assert.equal(p.run('replan.context.parking'),'yes');assert.equal(p.run('replan.decision'),'10:00');assert.equal(p.run('replan.exit'),'15:30');
 p.run('tripWorkspaceChange("area","northstar");tripChoices.base="village";tripChoices.parkingTarget="UNRELATED CUSTOM";');
 assert.equal(p.run('replan.context.area'),'heavenly');assert.equal(p.run('replan.context.lot'),'Fixture parked lot');
 assert.doesNotMatch(result(p),/UNRELATED CUSTOM/);
 p.run('tripWorkspaceChange("date","2026-12-30")');assert.equal(p.run('replan.context'),null);
});
test('full alternate lot, current road closure, invalid pass and missing data independently block or qualify the switch',async()=>{
 const {p}=await setup({closedRoad:true});
 assert.equal(p.run('replanLive(replan.context).switch.blocked'),true);assert.match(result(p),/Closure or hold reported on SR-88 CA.*Blocked or reported restriction; no ski-time estimate/);
 p.run('state.roads.find(r=>r.id==="88").status="clear";state.roads.find(r=>r.id==="88").report="No restrictions reported";');
 const [area,base]=p.run('replan.alt').split(':');const name=p.run('accessMap('+quote(area)+').bases['+quote(base)+']');
 p.run('snowFocusFailed=false;snowSnapshot={reports:[{id:'+quote(area)+',issuedAt:'+quote(now)+',observedAt:'+quote(now)+',parking:[{name:'+quote(name)+',status:"Full"}]}]}');
 assert.equal(p.run('replanLive(replan.context).switch.blocked'),true);assert.match(result(p),/Lot reported full or closed/);
 p.run('snowSnapshot={reports:[]}');set(p,'altPass','no');assert.equal(p.run('replanLive(replan.context).switch.blocked'),true);
 set(p,'altPass','yes');set(p,'altLot','yes');set(p,'altRoute','yes');set(p,'switch:queue','');
 assert.equal(p.run('replanTiming(replan.context,"switch").state'),'missing');assert.match(result(p),/First lift queue/);
});
test('lift transitions update the same replan; no hold forecast becomes real opening and no stale fallback is confirmed',async()=>{
 const {p,h}=await setup();
 const l=h.lifts.find(l=>l.id==='2775');l.status='Open';
 p.run('liftView.reports.heavenly='+quote(h)+';dayPlanSeen={};');
 assert.match(p.run('replanLive(replan.context).wait.text'),/Sky Express · Open/);
 l.status='Closed';p.run('liftView.reports.heavenly='+quote(h)+';dayPlanSeen={};');assert.equal(p.run('replanLive(replan.context).wait.blocked'),true);
 h.issuedAt='2026-12-29T01:00:00Z';p.run('liftView.reports.heavenly='+quote(h)+';dayPlanSeen={};');
 assert.match(p.run('replanLive(replan.context).wait.text'),/unverified/);assert.equal(p.run('replanLive(replan.context).local.unconfirmed'),true);
 assert.doesNotMatch(result(p),/automatically reopened|safe route/);
});
test('unknown and impossible timing never become zero, context not stored or changed by manual inputs',async()=>{
 const {p}=await setup();set(p,'wait:delay','');assert.match(result(p),/Estimate unavailable: enter Wait \/ access delay/);
 assert.equal(set(p,'wait:delay','-1'),false);set(p,'wait:delay','120');set(p,'wait:last','10:30');assert.equal(p.run('replanTiming(replan.context,"wait").state'),'invalid');
 assert.equal(set(p,'decision','24:00'),false);
 const html=p.run('replanMarkup()');assert.match(html,/Parked at Heavenly.*Fixture parked lot/);assert.match(html,/data-replan="altPass"/);
 assert.ok(![...p.storage.keys()].some(k=>/replan/i.test(k)));
 p.run('tripChoices.departure="";tripBudget.ticket="";tripBudget.lot="";captureReplan("heavenly","ca",dayPlanDay())');set(p,'decision','10:00');set(p,'exit','15:00');
 assert.match(result(p),/time already spent/);set(p,'spent','120');assert.match(result(p),/120 min \(not reset/);
});
test('W19 cross-lake transfer separates the two shores, refuses an unselected route, and resets changed drive inputs',async()=>{
 const {p}=await setup();
 // Only a geographically precise West Shore closure, not a North Shore or
 // unlocated closure. An east candidate still has unknown Nevada coverage.
 p.run("state.roads="+quote(['50','89','28','267'].map(id=>({id,status:id==='89'?'closure':'clear',report:id==='89'?'Is closed from Emerald Bay to Bliss State Park':'No restrictions reported',fetchedAt:now,sourceTime:now,evidence:{bulletinAt:now,bulletinPublishedAt:now}})))+";");
 set(p,'alt','northstar:village');set(p,'altPass','yes');set(p,'altLot','yes');
 assert.equal(set(p,'altRoute','yes'),false);
 assert.match(result(p),/West Shore: Closure or hold reported on SR-89 CA/);
 assert.match(result(p),/East Shore: .*Unverified coverage/);
 assert.match(result(p),/Choose the actual shore for the switch before a ski-time estimate/);
 assert.equal(set(p,'altShore','emerald'),true);
 assert.equal(p.run('replanLive(replan.context).switch.blocked'),true);
 assert.match(result(p),/Selected West Shore corridors: 89, 50, 28, 267/);
 assert.match(result(p),/waypoints=Tahoma%2C%20CA/);
 set(p,'altRoute','yes');set(p,'switch:drive','60');set(p,'switch:delay','5');
 assert.equal(set(p,'altShore','incline'),true);
 assert.equal(p.run('replan.altRoute'), ''); assert.equal(p.run('replan.switch.drive'),'');assert.equal(p.run('replan.switch.delay'),'');
 assert.equal(p.run('replan.altPass'),'yes');assert.equal(p.run('replan.altLot'),'yes');assert.equal(p.run('replan.context.originalExit'),'15:30');assert.equal(p.run('replan.context.lot'),'Fixture parked lot');
 const east=plain(p.run('replanLive(replan.context).switch'));
 assert.equal(east.blocked,false);assert.equal(east.unconfirmed,true);
 assert.deepEqual(east.roads,['28','SR-28','US-50','50','267']);
 assert.match(result(p),/waypoints=Incline%20Village%2C%20NV/);
 assert.doesNotMatch(east.text,/Closure or hold reported on SR-89/);
 // The selected east route still stops for a current applicable road closure.
 p.run("state.roads.find(x=>x.id==='28').status='closure';state.roads.find(x=>x.id==='28').report='Is closed at Kings Beach';");
 assert.equal(p.run('replanLive(replan.context).switch.blocked'),true);
 assert.match(result(p),/Closure or hold reported on SR-28 CA/);
});
test('W19 east coast NV-to-NV candidate checks the relevant NV highways and retains any necessary mountain links',async()=>{
 const {p}=await setup();
 const get=(start,area,base,shore,from)=>plain(p.run('lakeShoreCorridors('+[start,area,base,shore,from].map(quote).join(',')+')'));
 assert.deepEqual(get('heavenly','rose','main','incline','stage'),['SR-28','US-50','SR-431','SR-207']);
 assert.deepEqual(get('rose','heavenly','stage','incline','main'),['SR-28','US-50','SR-431','SR-207']);
 assert.deepEqual(get('heavenly','palisades','valley','incline','ca'),['28','SR-28','US-50','50','89']);
 assert.deepEqual(get('kirkwood','rose','main','incline','village'),['SR-28','US-50','50','SR-431','89','88']);
 assert.equal(get('heavenly','kirkwood','village','incline','ca'),null);
});
test('W19 intentional shore change clears a stale still-focused delay control but background refresh preserves active edits',async()=>{
 const {p}=await setup();
 set(p,'alt','northstar:village');set(p,'altShore','emerald');set(p,'switch:delay','15');set(p,'altRoute','yes');
 assert.equal(set(p,'altShore','incline'),true);
 const values=plain(p.run(`(()=>{
  const delay={dataset:{replan:'switch:delay'},value:'15'},route={dataset:{replan:'altRoute'},value:'yes'};
  const root={querySelector:()=>({querySelector:s=>s==='[data-replan="decision"]'?{}:null,querySelectorAll:()=>[delay,route]})};
  const old=document.activeElement;
  Object.defineProperty(document,'activeElement',{configurable:true,value:delay});
  try{
   syncReplan(root);const background=delay.value;
   syncReplan(root,false,'altShore');return {background,delay:delay.value,route:route.value};
  }finally{Object.defineProperty(document,'activeElement',{configurable:true,value:old});}
 })()`));
 assert.deepEqual(values,{background:'15',delay:'',route:''});
 assert.equal(p.run('replan.switch.delay'),'');
});
