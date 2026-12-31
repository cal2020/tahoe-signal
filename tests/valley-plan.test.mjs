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
