import {score} from '../scripts/forecast-skill.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
test('F08: planning, night before and departure use only then-visible estimates and ranges on identical pairs',()=>{
 const t=h=>new Date(Date.UTC(2026,11,20,h)).toISOString();
 const base={station:'A',id:'rose',band:'upper',key:'REV/1/2/9000',elevationFt:9000,source:'test'};
 const observations=[0,24].map(h=>({...base,start:t(h),end:t(h+24),metric:'newSnowInches',inches:10}));
 const forecasts=[96,72,24,6,1].map((h,i)=>({...observations[0],issue:t(-h),inches:6+i,low:6,high:10}));
 forecasts[1].rangeIssue=t(-71);
 forecasts[2].rangeCapturedAt=t(-23);
 const run=()=>score({observations,forecasts,leads:[72,24,6]},Date.parse(t(48))).groups;
 const g=run();
 assert.deepEqual(g.map(x=>[x.n,x.missing,x.matchedPrior,x.missingIntervals]),[[1,1,1,1],[1,1,1,1],[1,1,1,0]]);
 assert.deepEqual(g.map(x=>[x.bias,x.meanAbsoluteError,x.currentMAEOnPairs,x.priorMAEOnPairs]),[[-3,3,3,4],[-2,2,2,3],[-1,1,1,2]]);
 assert.deepEqual(g.map(x=>[x.hitRate,x.width]),[[null,null],[null,null],[1,4]]);
 forecasts[4].inches=200;
 assert.deepEqual(run(),g);
 forecasts.reverse();assert.deepEqual(run(),g);
});
