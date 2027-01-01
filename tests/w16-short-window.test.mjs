import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';
const now='2026-12-29T13:30:00Z',day='2026-12-29';
const fixture={name:'Nearby base',drive:'120',delay:'0',park:'10',walk:'20',queue:'30',first:'08:30',last:'14:00',transfer:'10',reserve:'5',toCar:'15',startBack:''};
const other={...fixture,name:'Farther base',drive:'165',queue:'0'};
const setup=async()=>{
 const p=page({now});await p.settle();
 p.run('resetSkiCompare('+JSON.stringify(day)+'); skiCompare.departure="06:00";skiCompare.exit="14:30";skiCompare.a='+JSON.stringify(fixture)+';skiCompare.b='+JSON.stringify(other));
 return p;
};
const result=p=>p.run('skiCompareResult('+JSON.stringify(day)+')');
const set=(p,k,v)=>p.run('skiCompareChange('+JSON.stringify(k)+','+JSON.stringify(v)+')');
test('original W16: two bases, 30-minute versus zero queue and 45 extra drive minutes, all timing legs and hard car deadline',async()=>{
 const p=await setup();
 assert.match(result(p),/Nearby base · 284 min modeled ski time.*Lot 8:00 AM PT · First ride 9:00 AM PT · Start return by 1:44 PM PT · Back at car by 2:14 PM PT/);
 assert.match(result(p),/Farther base · 269 min modeled ski time.*Lot 8:45 AM PT · First ride 9:15 AM PT/);
 assert.match(result(p),/Nearby base has 15 more modeled ski minutes/);
 assert.equal(set(p,'a:queue',''),true);
 assert.match(result(p),/Nearby base.*Estimate unavailable: enter First lift queue/);
 assert.match(result(p),/Farther base · 269 min modeled ski time/);
 assert.match(result(p),/No timing winner/);
 assert.doesNotMatch(result(p),/Nearby base · \d+ min|has \d+ more/);
 assert.equal(set(p,'a:queue','60'),true);
 assert.match(result(p),/Farther base has 15 more modeled ski minutes/);
 assert.match(result(p),/Timing comparison only.*does not verify roads, parking, lift operations, queues, return routes or service/);
});
test('common car deadline and opening clock are enforced for both options, earlier planned return cannot miss connector',async()=>{
 const p=await setup();
 set(p,'common:exit','13:00');
 assert.match(result(p),/Nearby base · 210 min/);assert.match(result(p),/Back at car by 1:00 PM PT/);
 set(p,'a:first','10:00');assert.match(result(p),/First ride 10:30 AM PT/);
 set(p,'a:startBack','12:31');assert.match(result(p),/Nearby base.*Timing infeasible/);assert.match(result(p),/No timing winner/);
 set(p,'a:startBack','12:30');assert.match(result(p),/Nearby base · 120 min/);
 set(p,'common:exit','06:00');assert.match(result(p),/Timing infeasible/);assert.doesNotMatch(result(p),/has \d+ more/);
});
test('both option queues, zero versus unknown, and invalid or ambiguous times stay distinct',async()=>{
 const p=await setup();
 for(const key of ['drive','delay','park','walk','queue','first','last','transfer','reserve','toCar']){
  set(p,'b:'+key,'');assert.match(result(p),/No timing winner/);assert.doesNotMatch(result(p),/Farther base · \d+ min/);set(p,'b:'+key,other[key]);
 }
 assert.equal(set(p,'a:queue','-1'),false);assert.equal(set(p,'a:queue','2.5'),false);assert.equal(set(p,'a:last','24:00'),false);assert.equal(set(p,'common:other','0'),false);
 set(p,'a:queue','0');assert.match(result(p),/Nearby base · 314 min/);
 assert.equal(p.run("compareSkiOption('2027-03-14',skiCompare.a,'02:30','14:30').state"),'missing');
});
test('copy selected trip only when common clocks match; switching base retains options, date or origin invalidates',async()=>{
 const p=await setup();
 p.run("tripChoices.area='heavenly';tripChoices.base='ca';tripChoices.departure='2026-12-29T06:00';Object.assign(tripBudget,"+JSON.stringify({...fixture,exit:'14:30'})+")");
 assert.equal(p.run("skiCompareCopy('a','heavenly','ca',dayPlanDay())"),true);
 assert.match(p.run('skiCompare.a.name'),/Heavenly.*California Lodge/);
 assert.equal(p.run("tripWorkspaceChange('area','northstar')"),true);
 assert.equal(p.run('skiCompare.a.queue'),'30');
 p.run("tripChoices.departure='2026-12-29T06:30';tripBudget.exit='14:30'");
 assert.equal(p.run("skiCompareCopy('b','northstar','village',dayPlanDay())"),false);
 assert.equal(p.run('skiCompare.b.name'),'Farther base');
 p.run("tripWorkspaceChange('origin','Reno')");assert.equal(p.run('skiCompare.a.name'),'');assert.equal(p.run('skiCompare.departure'),'');
 set(p,'a:name','New option');p.run("tripWorkspaceChange('date','2026-12-30')");
 assert.equal(p.run('skiCompare.a.name'),'');assert.equal(p.run('skiCompare.day'),'2026-12-30');
 assert.match(p.run('skiCompareMarkup(dayPlanDay())'),/2026-12-30/);
});
test('worksheet renders labeled editable fields, no unsafe markup or persisted location, explicit uncertainty',async()=>{
 const p=await setup();
 set(p,'a:name','<img src=x onerror=1>');
 const html=p.run('skiCompareMarkup(dayPlanDay())');
 assert.match(html,/Compare ski time at two bases/);assert.match(html,/data-ski-compare="a:queue"/);assert.match(html,/data-ski-compare="b:toCar"/);assert.match(html,/data-ski-compare-copy="a"/);
 assert.doesNotMatch(html,/<img src=x/);assert.match(html,/&lt;img/);assert.match(html,/Timing comparison only/);
 assert.ok(![...p.storage.keys()].some(k=>/skiCompare/i.test(k)));
});
