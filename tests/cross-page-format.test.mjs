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
test('Today separates CA and NV constraints and keeps exact posted signs available without repeating posting metadata',async()=>{
 const a=page({now});await a.settle();
 const sign={place:'SR-207 NB at Kingsbury',direction:'Southbound',postedDirection:'Northbound',directionConflict:true,phases:['SR-207 CLOSED AT SUMMIT'],observedAt:'2027-01-01T08:58:00Z'};
 const groups=[{route:'SR-207',segments:[{status:'No Report',segment:'Kingsbury'}],signs:{rows:[sign],unavailable:false}},{route:'SR-431',segments:[{status:'Road Closed',segment:'Summit',observedAt:'2026-12-30T08:55:00Z'}]}];
 a.run('supplementalState.nevada={data:'+JSON.stringify({retrievedAt:now,groups})+'};renderTodayRoads([roadDisplay({id:"89",status:"closure",report:"Closed at Emerald Bay",fetchedAt:'+JSON.stringify(now)+'})])');
 const html=a.elements.get('statusBanner').innerHTML,note=a.elements.get('roadStatNote').textContent;
 assert.match(html,/<section class="today-road-group" aria-label="California road notices"><h3>California<\/h3><ul>/);
 assert.match(html,/<section class="today-road-group" aria-label="Nevada road notices"><h3>Nevada<\/h3><ul>/);
 assert.match(html,/data-severity="urgent"><details id="todayNvFact-SR-207"><summary>[^<]*Possible closure[^<]*SR-207 CLOSED AT SUMMIT[^<]*direction disputed[^<]*<\/summary>/i);
 assert.match(html,/<p>[^<]*SR-207 NB at Kingsbury[^<]*Direction disputed: sign name Northbound; 511 direction Southbound[^<]*12:58 AM[^<]*<\/p>/);
 assert.match(html,/Earlier closure · current unknown: NV-431/);
 assert.match(html,/href="https:\/\/www.nvroads.com\/messagesigns"/);
 assert.match(note,/Possible Nevada blockage · passage unverified: NV-207/);
 assert.match(note,/Earlier closure · current unknown: NV-431/);
 assert.match(note,/1 Nevada route with a caution notice · 1 with posted signs · not confirmation of current restrictions/);
 assert.match(note,/Full directional road reports/);
 assert.doesNotMatch(note,/SR-207 CLOSED AT SUMMIT|SR-207 NB at Kingsbury|12:58 AM|sign name Northbound/);
 assert.match(html,/SR-207 CLOSED AT SUMMIT/);
 assert.match(html,/Unrestricted passage remains unverified/);
 assert.match(source,/<div id="statusBanner" class="status-banner">/);
 assert.match(source,/@media\(max-width:640px\)\{\.today-road-groups\{grid-template-columns:minmax\(0,1fr\)/);
});

test('source directory uses readable linked Facebook cards, all three weather offices and separate source clocks',async()=>{
 const a=page({now});await a.settle();
 a.run('renderSourceFreshness()');
 const social=a.elements.get('operatorFacebookPages').innerHTML;
 assert.equal((social.match(/<a class="source-report-row"/g)||[]).length,5);
 assert.equal((social.match(/<small>/g)||[]).length,5);
 assert.match(social,/Palisades Tahoe &amp; Alpine Meadows/);
 assert.match(social,/Automatic checks unverified|Meta access required/);
 assert.doesNotMatch(social,/class="textlink"/);
 const sources=a.elements.get('sourceFreshness').innerHTML;
 for(const office of ['sto','rev','mtr'])assert.match(sources,new RegExp('https://www\.weather\.gov/'+office+'/'));
 assert.match(source,/Checked means Ridgepop attempted to retrieve the source; issued means the provider published a report/);
 assert.match(source,/id="operatorFacebookPages" class="source-report-grid"/);
 assert.match(source,/#operatorFacebookPages \.source-report-row small\{display:block;font-size:\.875rem/);
 a.run('snowSnapshot={reports:[{id:"heavenly",source:"https://www.skiheavenly.com/",issuedAt:"2027-01-01T08:00:00Z",observedAt:"2027-01-01T09:00:00Z",stale:false}]}; renderSourceFreshness()');
 assert.match(a.elements.get('sourceFreshness').innerHTML,/Heavenly · official snow report<\/strong><small>[^<]+<\/small><small class="source-clock">· Source issued Jan 1, 12:00 AM PT<\/small><small class="source-clock">· Checked Jan 1, 1:00 AM PT/);
});

test('activity filters are grouped and cover all monitored road corridors and resort areas',()=>{
 const filters=source.slice(source.indexOf('id="historyFilters"'),source.indexOf('id="coverageHint"'));
 assert.deepEqual([...filters.matchAll(/data-history="([^"]+)"/g)].map(m=>m[1]).sort(),['all','near','80','50','88','89','267','28','return:80','return:50','nv:I-80','nv:US-50','nv:SR-431','nv:SR-207','nv:SR-28','nv:I-580','nv:SR-88','resort:kirkwood','resort:heavenly','resort:northstar','resort:alpine','resort:olympic','resort:palisades','resort:rose'].sort());
 for(const group of ['California mountain roads','Valley travel corridors','Nevada roads','Ski areas'])assert.ok(filters.includes('aria-label="'+group+'"'));
 assert.match(source,/For the latest separate hourly snow, lift and terrain checks across all six ski areas, open <button[^>]*data-go="weather"/);
 assert.match(source,/Mt\. Rose detailed lift changes are recorded on this device, separately from its background hourly checks/);
 assert.doesNotMatch(source,/Mt\. Rose lift and Nevada road history is limited to observations on this device/);
 assert.match(source,/@media\(max-width:560px\)\{\.history-filter-panel\{padding:16px\}/);
});

test('California summary leads with current closures and retains partial restriction caution tone',async()=>{
 const a=page({now});await a.settle();
 a.run(`state.roads=[{id:'80',status:'chains',report:'Chains are required from Colfax to Truckee',fetchedAt:'${now}'},{id:'89',status:'closure',report:'Closed from Emerald Bay to Bliss State Park',fetchedAt:'${now}'}];supplementalState.chains={failed:true};renderRoadScope()`);
 const html=a.elements.get('roadScopeGrid').innerHTML;
 assert.ok(html.indexOf('data-road="89"')<html.indexOf('data-road="80"'),html);
 assert.match(html,/class="scope-chip closure[^"]*" data-road="89"/);
 assert.match(source,/#roadScopeGrid \.scope-chip\.partial-coverage\{border-style:dashed/);
});

test('partial California route cards keep current restrictions and prior uncertainty compact',async()=>{
 const a=page({now});await a.settle();
 const report=['Prior restriction unverified. Check Caltrans before travel.',
  'Current checkpoint · R-2 · East · Fred\'s Place · observed Jan 1, 1:02 PM PT',
  'Current checkpoint · R-3 · West · Meyers · observed Jan 1, 1:02 PM PT',
  'Current highway bulletin · Caltrans bulletin as of Jan 1, 1:03 PM PT',
  ...Array.from({length:22},(_,i)=>'Prior restriction unverified · MAX · East · Checkpoint '+i)].join('\n');
 const r={id:'50',status:'unavailable',currentRestrictionStatus:'chains',controlGap:true,report,fetchedAt:now};
 const compact=a.run('roadCardReport('+JSON.stringify(r)+')');
 assert.match(compact,/R-3.*Meyers/);
 assert.match(compact,/Prior restriction unverified\. Confirm passage with Caltrans\./);
 assert.match(compact,/24 more report lines in the full report/);
 assert.doesNotMatch(compact,/Checkpoint 21/);
 const preview=a.run('routeTile('+JSON.stringify(r)+')');
 assert.match(preview,/24 more report lines in full report/);
 assert.match(a.run('roadEvidence('+JSON.stringify(r)+')'),/Checkpoint 21/);
 assert.match(source,/state\.roadFilter==='restrictions'&&\(r\.controlGap\|\|/);
});
