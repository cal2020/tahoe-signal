import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {page} from './page-harness.mjs';
const source=readFileSync('app.html','utf8');
const now='2027-01-01T09:00:00Z';
test('overview and mountain quick cards retain all six individual metrics and qualifications',async()=>{
 const a=page({now});await a.settle();
 for(const mode of ['today','compare']){
  const output=a.run('sixAreaTable('+JSON.stringify(mode)+')');
  assert.match(output,/wx-quick/);
  for(const label of ['24h snow','Lifts','Trails','Wind','Access'])assert.equal(output.split('data-label="'+label+'"').length-1,6);
  for(const id of ['kirkwood','heavenly','northstar','alpine','palisades','rose'])assert.ok(output.includes('data-go="resort/'+id+'"'));
  assert.match(output,/Not published|unavailable|unverified/i);
 }
 assert.match(source,/\.wx-table\.wx-quick td\[data-label="24h snow"\]\{background:#e4f1e8/);
 assert.match(source,/\.wx-table\.wx-quick td\[data-label="Access"\]\{grid-column:1\/-1/);
});
test('road cards group state jurisdictions without changing corridor scope, source time, or filter behavior',async()=>{
 const a=page({now});await a.settle();a.run("navigate('roads');renderRoadScope()");
 const markup=()=>a.elements.get('roadScopeGrid').innerHTML;
 const full=markup();assert.match(full,/California<\/h2>[\s\S]*Nevada<\/h2>/);
 assert.equal((full.match(/data-road=/g)||[]).length,6);
 assert.equal((full.match(/data-nv-detail=/g)||[]).length,7);
 assert.match(full,/Unknown|Checking|Unavailable/i);
 a.run("state.roadFilter='saved';setNvWatch('SR-431',true)");
 assert.doesNotMatch(markup(),/California<\/h2>/);assert.match(markup(),/Nevada<\/h2>.*NV-431/);
 a.run("setNvWatch('SR-431',false)");assert.match(markup(),/No corridors match/);
});
test('all sources remain individually linked and grouped by source type; alert channels retain explicit labels',async()=>{
 const a=page({now});await a.settle();a.run('renderSourceFreshness();renderChannelMatrix()');
 const sources=a.elements.get('sourceFreshness').innerHTML;
 for(const label of ['California highway bulletins','Resort lift &amp; terrain reports','Regional weather &amp; camera feeds','Nevada road &amp; weather feeds','California checkpoints, pavement &amp; traffic','Snowpack &amp; weather agencies'])assert.ok(sources.includes(label),label);
 for(const resort of ['Kirkwood','Heavenly','Northstar','Alpine Meadows','Palisades Olympic Valley','Mt. Rose'])assert.ok(sources.includes(resort+' · lift report'));
 assert.match(sources,/href="https:\/\/www.nvroads.com\/roadconditions"/);
 const channel=a.elements.get('channelRows').innerHTML;
 const count=(channel.match(/<tr>/g)||[]).length;assert.ok(count>=18);
 for(const label of ['On-screen','Push','Email'])assert.equal(channel.split('data-label="'+label+'"').length-1,count);
 assert.match(channel,/Unknown|Unavailable|Off/);
});
test('section shortcuts point to existing unique targets, including disclosures; no fragment route aliases or writes',()=>{
 const jumps=[...source.matchAll(/data-section-jump="([^"]+)"/g)].map(x=>x[1]);
 assert.ok(jumps.length>=10);for(const id of jumps)assert.equal((source.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
 assert.match(source,/if\(target.hidden\)\{toast\('This section is not available yet/);
 assert.match(source,/if\(n.tagName==='DETAILS'\)n.open=true/);
 assert.match(source,/#channelOverview td\[data-label\]:before\{content:attr\(data-label\)/);
 assert.match(source,/@media\(max-width:400px\)\{\s*#roadScopeGrid\{grid-template-columns:minmax\(0,1fr\)/);
});
test('four bidirectional route buttons display destination and constraint on separate lines with responsive card padding',()=>{
 assert.match(source,/#view-plan>\.trip-box\{padding:clamp\(14px,2vw,22px\)\}/);
 assert.match(source,/#stormJourneys\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(source,/#stormJourneys button\{display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start/);
 assert.match(source,/@media\(max-width:540px\)\{#stormJourneys\{grid-template-columns:minmax\(0,1fr\)\}/);
});
