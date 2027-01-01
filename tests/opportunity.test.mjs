import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
import {opportunityHistory} from '../worker/ski-day.js';

const now='2026-12-31T19:00:00Z',clock=Date.parse(now),source='https://www.kirkwood.com/the-mountain/mountain-conditions/lift-and-terrain-status.aspx';
const lift=(id,status,rawStatus=status)=>({id,name:'Lift '+id,status,rawStatus,openTime:'12:00 PM'});
const row=(day,hour,inventory,extra={})=>{
 const at='2026-12-'+day+'T'+hour+':00:00Z';
 return {id:'kirkwood',date:'2026-12-'+day,issuedAt:at,observedAt:at,source,rawOperations:{inventory},...extra};
};
const old=[row('29','19',[lift('3190','Open'),lift('3131','Open'),lift('3184','Open'),lift('3191','Open'),lift('3187','Open')]),
 row('30','19',[lift('3190','Closed'),lift('3131','Hold','Patrol hold'),lift('3184','Open'),lift('3191','Open'),lift('3187','Open')]),
 row('31','18',[lift('3190','Closed'),lift('3131','Closed'),lift('3184','Open'),lift('3191','Open'),lift('3187','Open')])];
const current={id:'kirkwood',source,issuedAt:now,observedAt:now,lifts:[lift('3190','Scheduled'),lift('3131','Scheduled'),lift('3184','Open'),lift('3191','Open'),lift('3187','Open')]};
const lab={checkedAt:now,measuredAt:'2026-12-31T16:00:00Z',windows:{last24:'2026-12-30T16:00:00Z',last48:'2026-12-29T16:00:00Z'},measurements:{last24:9,last48:16}};
test('W13 distinct sampled issues contrast recently open and scheduled zones; gaps are not continuous closure',()=>{
 const summary=opportunityHistory(current,[...old,old[1]],clock);
 const back=summary.lifts.find(l=>l.id==='3190'),front=summary.lifts.find(l=>l.id==='3184');
 assert.equal(back.lastOpen.issuedAt,old[0].issuedAt);assert.equal(back.closedAfter,2);assert.equal(back.otherAfter,1);
 assert.equal(back.sampleCount,4);assert.equal(back.last.status,'Scheduled');
 assert.deepEqual(front.openDays,['2026-12-29','2026-12-30','2026-12-31']);
 assert.equal(front.lastOpen.issuedAt,now);
});
test('W13 same issue differences, unverified partial access, unknown inventory, future samples and dated closures cannot prove named lift open',()=>{
 const rows=[...old,row('29','19',[lift('3190','Closed')]),row('30','20',[lift('3190','Open','Open to midstation only')]),row('31','20',[lift('3190','Open')]),row('31','17',[lift('3190','Open')],{historyLiftDisputed:true}),row('30','21',[lift('3190','Open')],{source:'https://other.example'})];
 const summary=opportunityHistory(current,rows,clock,[{date:'2026-12-30',areas:['kirkwood'],status:'closed'}]);
 assert.equal(summary.lifts.find(l=>l.id==='3190').lastOpen,null);
 assert.deepEqual(summary.lifts.find(l=>l.id==='3184').openDays,['2026-12-29','2026-12-31']);
 const dup=row('31','18',[lift('3190','Closed'),lift('3190','Open')]);
 assert.equal(opportunityHistory(current,[dup],clock).lifts.find(l=>l.id==='3190').sampleCount,1);
});
test('W13 Plan compares sampled named access, dated measurement windows, current wind and explicit uncertainty',async()=>{
 const p=page({now});await p.settle();
 const r={...current,opportunityHistory:opportunityHistory(current,old,clock)};
 p.run('liftView.reports='+JSON.stringify({kirkwood:r}));
 p.run('snowSnapshot='+JSON.stringify({reports:[{id:'kirkwood',source:'https://www.kirkwood.com/',issuedAt:now,observedAt:now,stations:[{name:'Summit stake',last24:'12'}]}]})+';snowFocusFailed=false');
 const hourly={cssl:lab,mountainWeather:{stations:[{id:'kirkwood',station:'KWSIX',name:'Chair 6 Ridge',source:'https://www.weather.gov/wrh/timeseries?site=KWSIX&hours=72',elevation:9186,observedAt:now,checkedAt:now,state:'partial',windMph:15,gustMph:35,temperatureF:27}]}};
 p.run('state.latestHourly='+JSON.stringify(hourly)+';state.latestError=false;state.latestCheckedAt=Date.now()');
 const markup=p.run("opportunityMarkup('kirkwood',dayPlanToday())");
 assert.match(markup,/Backside.*Scheduled 12:00 PM.*Dec 29.*2 closed\/hold publications/);
 assert.match(markup,/Mountain Village side.*Open.*Dec 31/);
 assert.match(markup,/9″ · Dec 30.*Dec 31.*measured entirely after the last listed Open lift/);
 assert.doesNotMatch(markup,/16″/,'48h starts before last open and is not a valid after-observation interval');
 assert.equal((markup.match(/Central Sierra Snow Lab/g)||[]).length,1);
 assert.match(markup,/Summit stake 12″ 24h.*reporting windows, not snowfall since access/);
 assert.match(markup,/Chair 6 Ridge.*Wind 15 mph.*Gust 35 mph.*Temperature 27°F/);
 assert.match(markup,/Patrol\/avalanche clearance and past rain exposure: not verified/);
 assert.match(markup,/cannot establish continuous running or closure through the storm/);
 assert.match(markup,/Untouched snow is never promised/);
 p.run('state.latestError=true;liftView.reports.kirkwood.failedRefresh=true');
 const stale=p.run("opportunityMarkup('kirkwood',dayPlanToday())");
 assert.doesNotMatch(stale,/Scheduled 12:00 PM|Central Sierra Snow Lab|Wind 15 mph/);
 assert.match(stale,/Selected-date lift state unverified/);
});
test('W13 source disputes and missing lift identity retain unknown rather than treating missing as closed',async()=>{
 const p=page({now});await p.settle();
 const r={...current,operationDispute:{lifts:true},opportunityHistory:opportunityHistory(current,old,clock)};
 r.opportunityHistory.lifts=r.opportunityHistory.lifts.filter(l=>l.id!=='3131');
 p.run('liftView.reports='+JSON.stringify({kirkwood:r}));
 const result=plain(p.run("opportunityZone('kirkwood',accessMaps.kirkwood.zones[0],dayPlanToday(),displayLiftReports())"));
 assert.equal(result.full,false);assert.equal(result.entries[1].open,null);assert.equal(result.entries[1].current,null);
 const html=p.run("opportunityMarkup('kirkwood',dayPlanToday())");
 assert.match(html,/No matching history/);assert.match(html,/one or more mapped lifts lack a positive observation/);
});
