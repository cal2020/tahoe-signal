import test from 'node:test';
import assert from 'node:assert/strict';
import {scopedReturnReport,scopedRoadReport,archivedValleyNotice} from '../worker/road-scope.js';
import {page} from './page-harness.mjs';
const now='2026-12-30T22:00:00Z';
test('wrapped valley closures retain direction and reset at the next region',()=>{
 const b=scopedReturnReport('80','[IN THE BAY AREA]\n**For Westbound Traffic:\nI-80 at Fairfield\nis closed due to flooding\n[IN THE SIERRA]\nThere is a high wind advisory from\nDavis to Sacramento\nChains are required at Truckee');
 assert.equal(b.status,'closure');
 assert.equal(b.report,'**For Westbound Traffic: I-80 at Fairfield is closed due to flooding\nThere is a high wind advisory from Davis to Sacramento');
 assert.equal(scopedRoadReport('80','[IN THE SIERRA]').status,'unavailable');
 const row={report:'Caltrans downstream bulletin · '+b.report+'\nCHP 123 · https://example.org',observed:now,status:'closure'};
 assert.deepEqual(archivedValleyNotice(row),{...b,fetchedAt:now});
 assert.equal(archivedValleyNotice({...row,status:'unavailable'}),null);
});
test('Vallejo approach checks the valley independently of mountain checkpoint ages and direction',async()=>{
 const p=page({now});await p.settle();
 p.run(`Object.assign(tripChoices,{origin:'Vallejo',approach:'west'});state.roads=[{id:'80',fetchedAt:'${now}',returnReport:{report:'**For Westbound Traffic: Closed at Fairfield',status:'closure',fetchedAt:'${now}'}}]`);
 assert.match(p.run("valleyMarkup(['50'])"),/Westbound · Closed at Fairfield/);
 assert.match(p.run("tripRoadGate(['50'],'heavenly')"),/^Closure or hold reported on I-80 valley/);
 p.run("state.roads[0].returnReport.fetchedAt='2026-12-30T21:49:00Z'");
 assert.doesNotMatch(p.run("valleyMarkup(['80'])"),/Fairfield/);
 p.run("tripChoices.approach='east'");
 assert.equal(p.run("valleyMarkup(['80'])"),'');
});


test('westbound route comparison preserves downstream wind and incident evidence regardless of selected ski approach',async()=>{
 const p=page({now});await p.settle();
 const source80=scopedReturnReport('80','[IN THE NORTHERN CALIFORNIA AREA & SIERRA NEVADA]\nA high wind advisory is in effect from the Yolo/Napa Co Line to Reed Ave in West Sacramento\n**For Eastbound Traffic:\nI-80 is closed at Fairfield\n[IN THE SAN FRANCISCO BAY AREA]\nA high wind advisory at Bay Bridge in San Francisco');
 const roads=[{id:'80',fetchedAt:now,returnReport:{...source80,fetchedAt:now,bulletinPublishedAt:now}},
 {id:'50',fetchedAt:now,returnReport:{...scopedReturnReport('50','[IN THE SACRAMENTO VALLEY]\n**For Westbound Traffic:\nUS-50 is closed at Folsom'),fetchedAt:now,bulletinPublishedAt:now}}];
 const incident=(id,road,direction,location,scope='return')=>({id,road,direction,location,scope,type:'1125-Traffic Hazard',reportedAt:now});
 const chp={retrievedAt:now,partial:true,coverage:[{status:'unavailable',name:'Sacramento'}],incidents:[incident('ABC1','80','WB','Davis'),incident('ABC2','50','EB','Rancho Cordova'),incident('ABC3','89','NB','Emerald Bay','mountain')],priorIncidents:[{...incident('ABC4','80','WB','Vacaville'),lastSeenAt:now}]};
 p.run('Object.assign(tripChoices,{origin:"Reno",approach:"east",area:"rose"});state.roads='+JSON.stringify(roads)+';state.chp='+JSON.stringify(chp));
 const html=p.run('returnValleyMarkup()');
 assert.match(html,/Both routes use I-80 west of Sacramento/);
 assert.match(html,/high wind advisory.*Yolo\/Napa.*Reed Ave/i);
 assert.match(html,/Eastbound-only notices.*Eastbound · I-80 is closed at Fairfield/s);
 assert.match(html,/Westbound · US-50 is closed at Folsom/);
 assert.match(html,/Incomplete dispatch coverage/);
 assert.match(html,/Westbound · Traffic Hazard · Davis/);
 assert.match(html,/Eastbound incidents.*Rancho Cordova/s);
 assert.match(html,/Previously listed incidents · clearance unverified.*Vacaville/s);
 assert.doesNotMatch(html,/Emerald Bay|Bay Bridge|San Francisco/);
 assert.match(html,/roads.dot.ca.gov\/\?roadnumber=80/);
 p.run('state.chp.retrievedAt="2026-12-30T21:42:00Z";state.roads[0].returnReport.bulletinPublishedAt="2026-12-30T21:49:00Z"');
 const prior=p.run('returnValleyMarkup()');assert.match(prior,/No fresh matching bulletin.*Conditions unknown/);
 assert.match(prior,/Prior notice · current status unknown.*high wind advisory/s);
 assert.match(prior,/CHP feed unavailable or stale.*Previously listed incidents · clearance unverified.*Davis/s);
});
