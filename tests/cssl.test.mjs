import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCssl} from '../worker/cssl.js';
import {page} from './page-harness.mjs';
const source=(status='No Update Today',day='30',date='2026-12-30',values=[0,19.5,57.3,0])=>`<html><span>${status}</span><span>Snowfall data last updated Dec ${day}, 8:22 AM PST (updated on days with snowfall between 8-9 AM PST)</span><div>24-Hour Snowfall</div><div>${values[0]}<!-- --> <!-- -->in</div><div>48-Hour Snowfall</div><div>${values[1]} in</div><div>7-Day Snowfall</div><div>${values[2]} in</div><div>24-Hour Snowfall SWE</div><div>${values[3]} in</div><p>Snowfall values are manually measured at 8am PST and updated by 9am PST on days with snowfall.</p><script>self.__next_f.push([1,"{\\"snowfallData\\":[{\\"date\\":\\"${date}\\",\\"current\\":162.4}]}"])</script></html>`;
test('midnight zero widgets are not a new Snow Lab measurement',async()=>{
 const now=Date.parse('2026-12-31T08:52Z'),r=parseCssl(source(),now);
 assert.equal(r.unavailable,false);assert.equal(r.previousDay,true);assert.equal(r.publishedAt,'2026-12-30T16:22:00.000Z');assert.equal(r.measurements,null);
 const app=page({now:new Date(now).toISOString()});await app.settle();
 app.run('wxState.data='+JSON.stringify({cssl:r})+';wxState.failed=false');
 const html=app.run('wxSnowLab(wxState.data,false)');
 assert.match(html,/No fresh daily measurement published/);assert.doesNotMatch(html,/0″/);
});
test('updated and dated Snow Lab manual numbers keep observation and publication times separate',()=>{
 const now=Date.parse('2026-12-31T17:00Z'),r=parseCssl(source('Updated Today','31','2026-12-31',[19.5,25,57.3,2.6]),now);
 assert.deepEqual(r.measurements,{last24:19.5,last48:25,last7:57.3,swe24:2.6});
 assert.equal(r.publishedAt,'2026-12-31T16:22:00.000Z');assert.equal(r.measuredAt,'2026-12-31T16:00:00.000Z');
 assert.equal(r.windows.last24,'2026-12-30T16:00:00.000Z');assert.equal(r.windows.last7,'2026-12-24T16:00:00.000Z');
 assert.equal(parseCssl(source('Updated Today','31','2025-12-31'),now).unavailable,true);
 assert.equal(parseCssl(source('Updated Today','31','2026-12-31',[30,20,50,1]),now).disputed,true);
});
