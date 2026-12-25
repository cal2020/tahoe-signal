import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
const evening='2026-12-25T04:00:00Z',morning='2026-12-24T16:00:00Z'; // 8 PM and 8 AM Pacific on December 24, 2026

test('in the evening the card opens on tomorrow and lists every lodge, even with no lift report',async()=>{
 const app=page({now:evening});await app.open('heavenly');
 assert.equal(app.elements.get('dayPlan').hidden,false);assert.match(app.words(),/^Fri, Dec 25 /);
 for(const name of ['California Lodge','Heavenly Village','Stagecoach Lodge','Boulder Lodge'])assert.ok(app.words().includes(name),name);
 assert.doesNotMatch(app.words(),/Reserve first/,'Heavenly needs no reservation on Christmas Day');
 app.press({planDay:'0'});assert.match(app.words(),/^Thu, Dec 24 /);assert.match(app.words(),/California Lodge[\s\S]*?Reserve first/);
});
test('in the morning the card opens on today, and moves on by itself after midnight',async()=>{
 const app=page({now:morning});await app.open('heavenly');assert.match(app.words(),/^Thu, Dec 24 /);
 app.press({planDay:'1'});assert.match(app.words(),/^Fri, Dec 25 /);
 app.clock.now=Date.parse('2026-12-25T16:00:00Z');app.run('renderDayPlan()');assert.match(app.words(),/^Sat, Dec 26 /,'Tomorrow stays tomorrow');assert.match(app.words(),/California Lodge[\s\S]*?Reserve first/);
});
test('the date box, the number of people and the lodge change the answer',async()=>{
 const app=page({now:evening}),date=app.elements.get('dayPlanDate');await app.open('heavenly');
 for(const fn of date.handlers.change)fn({target:{value:'2026-12-26'}});assert.match(app.words(),/^Sat, Dec 26 /);assert.match(app.words(),/\$20/);
 app.press({planPeople:'4'});assert.equal(app.storage.get('ts-planPeople'),'4');const lodge=app.plan().split('op-row').find(row=>row.includes('California Lodge'));assert.doesNotMatch(lodge,/costs \$20|\$20 for/i);assert.match(lodge,/free/i);assert.match(lodge,/Reserve first/);
 for(const fn of date.handlers.change)fn({target:{value:''}});assert.match(app.words(),/^Sat, Dec 26 /,'Clearing the box keeps the last day');
 app.run("accessBases.heavenly='stage';renderDayPlan()");assert.match(app.plan().split('op-row')[1],/Stagecoach Lodge<\/strong> <span class="access-detail">Your lodge/);
});
test('a day that has passed is refused, and one that passes while the page is open is dropped',async()=>{
 const app=page({now:evening}),date=app.elements.get('dayPlanDate'),change=value=>{const target={value};for(const fn of date.handlers.change)fn({target});return target.value};await app.open('heavenly');
 assert.equal(change('2026-12-20'),'2026-12-25');assert.match(app.words(),/^Fri, Dec 25 /);assert.equal(app.elements.get('toast').textContent,'Pick today or a later day.');
 change('2026-12-26');app.clock.now=Date.parse('2026-12-28T16:00:00Z');app.run('renderDayPlan()');assert.match(app.words(),/^Mon, Dec 28 /);
});
test('each mountain shows its own rule, and Palisades differs from Heavenly on the same day',async()=>{
 const app=page({now:evening});
 for(const [area,state] of [['palisades','Reserve first'],['alpine','Reserve first'],['northstar','Reserve first'],['kirkwood','Check first'],['rose','No reservation']]){await app.open(area);assert.ok(app.words().includes(state),area+': '+app.words().slice(0,300));assert.match(app.plan(),/resort’s own <a[^>]*href="https:\/\//)}
 await app.open('alpine');assert.match(app.plan().split('op-row')[1],/Alpine Lodge/,'The mountain you picked comes first');
});
test('the clocks changing does not skip a day',async()=>{
 const app=page({now:'2027-03-14T07:30:00Z'});await app.open('heavenly');app.press({planDay:'1'});assert.match(app.words(),/^Sun, Mar 14 /);
 app.clock.now=Date.parse('2026-11-01T06:30:00Z');app.run('renderDayPlan()');assert.match(app.words(),/^Sun, Nov 1 /);
});
test('damaged saved choices are ignored',async()=>{for(const bad of ['[]','"4"','{','99']){const app=page({now:evening,stored:{'ts-planPeople':bad}});await app.open('heavenly');assert.equal(app.run('dayPlan.people'),2)}});
test('the trip brief carries the same parking rule',async()=>{const app=page({now:evening});await app.open('heavenly');const brief=app.run("dayPlanTrip('palisades')");assert.match(brief,/Parking on Fri, Dec 25/);assert.match(brief,/Olympic Valley/);assert.match(brief,/Reserve first/)});
