import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {parseLaneClosures} from '../worker/lane-closures.js';
const now='2026-12-31T13:00:00Z',clock=Date.parse(now),day='2026-12-31',start='2026-12-31T16:00:00Z',end='2026-12-31T18:00:00Z';
const row={id:'test-closure',road:'I-80',scope:'mountain',district:3,direction:'East',from:'Donner Summit',to:'Donner Summit',mainline:true,status:'planned',recordedAt:now,scheduledStart:start,scheduledEnd:end,indefinite:false};
const feed=(rows=[row],districts=[{district:3,current:true,issuedAt:now}])=>({retrievedAt:now,rows,districts,source:'https://cwwp2.dot.ca.gov/lane-closure.html'});
async function planner(){
 const p=page({now});await p.settle();p.run("tripChoices.area='northstar';tripChoices.base='village';tripChoices.approach='west';tripChoices.departure='2026-12-31T06:00';Object.assign(tripBudget,{drive:'150',delay:'0',cross:'105',queue:'10',park:'15',walk:'15',first:'09:00',last:'15:00',exit:'15:30',toCar:'20',transfer:'30',reserve:'15'})");
 return p;
}
const get=p=>plain(p.run("timedClosureCheck(dayPlanToday(),['80','267'])"));
const data=(p,d)=>p.run('laneView.data='+JSON.stringify(d));
const select=p=>p.run("tripWorkspaceChange('closureChoice',closureOptionKey(laneView.data.rows[0]))");
test('D03 official Caltrans planned closure record is separate from confirmed start and the exact timed crossing comparison',async()=>{
 const p=await planner();data(p,feed());
 assert.equal(select(p),true);assert.equal(p.run('tripBudget.cross'),'','changing closure location invalidates old crossing estimate');
 p.run("tripWorkspaceChange('cross','105')");
 assert.equal(get(p).official,'before');assert.equal(get(p).withhold,false);
 const initial=p.run("timedClosureMarkup(dayPlanToday(),['80','267'])");
 assert.match(initial,/7:45 AM PT.*Donner Summit.*8:00 AM PT/s);assert.match(initial,/not confirmation the road will be open/);
 p.run("tripWorkspaceChange('delay','30')");
 assert.equal(get(p).official,'intersects');assert.equal(get(p).withhold,true);
 const late=p.run("timedClosureMarkup(dayPlanToday(),['80','267'])");
 assert.match(late,/8:15 AM PT.*falls within the published closure window.*Ski-time estimate withheld/s);
 assert.doesNotMatch(p.run("skiBudget(dayPlanToday(),['80','267'])"),/maximum ski window|Estimated first ride/);
 p.run("tripWorkspaceChange('delay','15')");assert.equal(get(p).official,'intersects','equality at start is not safe');
});
test('D03 scheduled end, started closure, stale/missing/relocated record, missing timing and wrong direction never become a clearance',async()=>{
 const p=await planner();data(p,feed());select(p);p.run("tripBudget.cross='105';tripBudget.delay='140'");
 assert.equal(get(p).official,'after-estimated-end');assert.equal(get(p).withhold,true);
 assert.match(p.run("timedClosureMarkup(dayPlanToday(),['80'])"),/not confirmation of reopening/);
 data(p,feed([{...row,status:'active'}]));assert.equal(get(p).official,'active');assert.equal(get(p).withhold,true);
 for(const f of [feed([]),feed([{...row,from:'Truckee'}]),feed([{...row,recordedAt:'2026-12-31T12:00:00Z'}]),feed([row],[{district:3,current:false,issuedAt:now}]),feed([{...row,direction:'West'}]),feed([{...row,mainline:false}]),feed([row,row])]){
  data(p,f);assert.equal(get(p).official,'unverified');assert.equal(get(p).withhold,true);
 }
 data(p,feed());p.run("tripBudget.cross=''");assert.equal(get(p).official,'timing-unknown');
 p.run("tripBudget.cross='151'");assert.equal(get(p).official,'timing-unknown');
 assert.match(p.run("timedClosureMarkup(dayPlanToday(),['80'])"),/Crossing time unverified/);
});
test('D03 scope and date are explicit; a manual cutoff independently warns and user choice resets on route/date changes',async()=>{
 const p=await planner();data(p,feed([row,{...row,id:'west',direction:'West'},{...row,id:'50',road:'US-50'},{...row,id:'ramp',mainline:false},{...row,id:'tomorrow',scheduledStart:'2027-01-01T16:00:00Z',scheduledEnd:'2027-01-01T18:00:00Z'}]));
 assert.deepEqual(get(p).candidates.map(r=>r.id),[row.id]);
 select(p);p.run("tripBudget.cross='105';tripBudget.closureAt='07:30'");
 assert.equal(get(p).official,'before');assert.equal(get(p).manualHit,true);assert.equal(get(p).withhold,true);
 assert.match(p.run("timedClosureMarkup(dayPlanToday(),['80'])"),/entered closure cutoff.*at or after cutoff/);
 p.run("tripWorkspaceChange('area','heavenly')");assert.equal(p.run('tripBudget.closureChoice'),'');assert.equal(p.run('tripBudget.cross'),'');
 p.run("tripWorkspaceChange('area','northstar');tripWorkspaceChange('base','village')");data(p,feed());select(p);
 p.run("tripWorkspaceChange('date','2027-01-01')");assert.equal(p.run('tripBudget.closureChoice'),'');
});
test('D03 official timestamp parser delivers a scheduled, not started, full mainline record',()=>{
 const epoch=x=>String(Date.parse(x)/1000);
 const endpoint=p=>({[p+'Route']:'I-80',[p+'County']:'Nevada',[p+'Latitude']:'39.339',[p+'Longitude']:'-120.3477',[p+'NearbyPlace']:'Donner Summit',[p+'LocationName']:'Donner Summit'});
 const raw={data:[{lcs:{index:'fixture',recordTimestamp:{recordEpoch:epoch(now)},location:{travelFlowDirection:'East',begin:endpoint('begin'),end:endpoint('end')},closure:{facility:'Mainline',typeOfClosure:'Full',typeOfWork:'Snow Removal',estimatedDelay:'Not Reported',closureTimestamp:{closureStartEpoch:epoch(start),closureEndEpoch:epoch(end),isClosureEndIndefinite:'false'},code1097:{isCode1097:'false'},code1098:{isCode1098:'false'},code1022:{isCode1022:'false'}}}}]};
 const d=parseLaneClosures(raw,3,clock);assert.equal(d.rows[0].status,'planned');assert.equal(d.rows[0].scheduledStart,start.replace('Z','.000Z'));assert.equal(d.rows[0].startedAt,null);
});

test('D03 unreviewed full-closure candidates withhold ski estimates; manual review is not a route clearance',async()=>{
 const p=await planner();data(p,feed());
 let q=get(p);assert.equal(q.reviewNeeded,true);assert.equal(q.reviewed,false);assert.equal(q.withhold,true);
 let markup=p.run("timedClosureMarkup(dayPlanToday(),['80','267'])");
 assert.match(markup,/Full-closure candidates remain unreviewed/);assert.match(markup,/Donner Summit/);
 assert.match(markup,/before the relevant junction/);assert.match(markup,/Your route review/);
 assert.doesNotMatch(p.run("skiBudget(dayPlanToday(),['80','267'])"),/maximum ski window|Estimated first ride/);
 assert.equal(p.run("tripWorkspaceChange('closureReview','invented')"),false);
 assert.equal(p.run("tripWorkspaceChange('closureReview',timedClosureCheck(dayPlanToday(),['80','267']).reviewKey)"),true);
 q=get(p);assert.equal(q.reviewed,true);assert.equal(q.withhold,false);
 assert.match(p.run("timedClosureMarkup(dayPlanToday(),['80','267'])"),/manual assessment, not confirmed passage/);
 // Repeated receipt time and order changes are not changed closures.
 data(p,feed([{...row,recordedAt:'2026-12-31T12:59:00Z'}]));assert.equal(get(p).reviewed,true);
 // Schedule, location, selected-trip time or a new candidate invalidates the review.
 data(p,feed([{...row,scheduledStart:'2026-12-31T15:30:00Z'}]));assert.equal(get(p).withhold,true);assert.equal(get(p).reviewed,false);
 data(p,feed());assert.equal(get(p).reviewed,true);
 p.run("tripWorkspaceChange('delay','30')");assert.equal(get(p).reviewed,false);assert.equal(get(p).withhold,true);
 data(p,feed());select(p);p.run("tripWorkspaceChange('cross','105')");q=get(p);assert.equal(q.official,'intersects');assert.equal(q.withhold,true);
 markup=p.run("timedClosureMarkup(dayPlanToday(),['80','267'])");
 assert.match(markup,/8:15 AM PT/);assert.match(markup,/entered times, not a live or historical full-route ETA/);
 assert.match(markup,/Stop before the relevant junction/);assert.match(markup,/Caltrans Lane Closure System/);
 // The separate crossing calculation can be used without a full lot ETA;
 // the complete ski-time budget still cannot be calculated.
 p.run("tripBudget.drive=''");assert.equal(get(p).official,'intersects');
 assert.doesNotMatch(p.run("skiBudget(dayPlanToday(),['80','267'])"),/maximum ski window|Estimated first ride/);
});

test('selecting an earlier crossing never silently clears a second closure candidate',async()=>{
 const p=await planner();const other={...row,id:'second',from:'Baxter',to:'Colfax',scheduledStart:'2026-12-31T15:45:00Z'};
 data(p,feed([row,other]));select(p);p.run("tripWorkspaceChange('cross','105')");
 assert.equal(get(p).official,'before');assert.equal(get(p).reviewNeeded,true);assert.equal(get(p).withhold,true);
 assert.match(p.run("timedClosureMarkup(dayPlanToday(),['80','267'])"),/Baxter.*Colfax/);
 assert.equal(p.run("tripWorkspaceChange('closureReview',timedClosureCheck(dayPlanToday(),['80','267']).reviewKey)"),true);
 assert.equal(get(p).withhold,false);assert.equal(get(p).reviewed,true);
 data(p,feed([other,row]));assert.equal(get(p).reviewed,true);
 data(p,feed([row,{...other,status:'active'}]));assert.equal(get(p).reviewed,false);assert.equal(get(p).withhold,true);
 p.run("tripWorkspaceChange('area','heavenly')");assert.equal(p.run('tripBudget.closureReview'),'');assert.equal(p.run('tripBudget.closureChoice'),'');
});
