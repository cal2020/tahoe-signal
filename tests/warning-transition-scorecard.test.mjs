import test from 'node:test';
import assert from 'node:assert/strict';
import {page} from './page-harness.mjs';
const now='2027-01-01T08:46:00Z',start='2026-12-29T18:00:00.000Z',end='2027-01-02T12:00:00.000Z',issue='2026-12-28T18:30:37.000Z';
const source='https://api.weather.gov/gridpoints/REV/36,79',oldAlert='https://api.weather.gov/alerts/urn:oid:1.2.3.4',newAlert='https://api.weather.gov/alerts/urn:oid:5.6.7.8';
const full={start,end,inches:61.5},elapsed={start,end:'2027-01-01T06:00:00.000Z',inches:50},remaining={start:'2027-01-01T12:00:00.000Z',end,inches:8};
const original={id:'heavenly',band:'upper',key:'REV/36/79/9193',eventId:'KREV.BZ.W.0001',eventName:'Blizzard Warning',issue,start,end,original:full,source,alertSource:oldAlert,windows:[full,elapsed]};
const event={id:'KREV.WS.W.0008',event:'Winter Storm Warning',start:'2027-01-01T08:19:00.000Z',end,expires:end,sent:'2027-01-01T08:19:00.000Z',source:newAlert,currentVerified:true,startVerified:false};
const grid={id:'heavenly',band:'upper',office:'REV',x:36,y:79,gridElevationFt:9193,source,event,events:[{event}],issuedAt:'2027-01-01T06:30:40.000Z',remainingComplete:remaining,remaining:{start:now,end,inches:null},history:[original]};
const setup=async(g=grid)=>{const p=page({now});await p.settle();p.run('wxState.failed=false;wxState.data='+JSON.stringify({retrievedAt:now,band:'upper',reports:[g]})+';wxBands.base='+JSON.stringify({retrievedAt:now,band:'base',reports:[{...g,band:'base',history:g.history.map(h=>({...h,band:'base'}))}]})+';wxBands.mid=null');return p};
test('warning transition scorecard preserves the original archived full amount and matched elapsed intervals independently of current remaining warning',async()=>{
 const p=await setup();const r=p.run('wxState.data.reports[0]');assert.equal(p.run('wxOriginal(wxState.data.reports[0])'),null);
 const row=p.run('wxForecastTable(false)').match(/<tr><th scope="row">(?:(?!<\/tr>).)*?Heavenly(?:(?!<\/tr>).)*?<\/tr>/s)?.[0];assert.ok(row);
 const cols=Object.fromEntries([...row.matchAll(/<td[^>]*data-label="([^"]+)"[^>]*>([\s\S]*?)<\/td>/g)].map(m=>[m[1],m[2]]));
 assert.match(cols['Original full storm'],/Pre-storm issue unavailable/);assert.match(cols['Original full storm'],/Earlier overlapping Blizzard Warning · separate warning.*61\.5″/s);assert.ok(cols['Original full storm'].includes(oldAlert));
 assert.match(cols['Expected so far (original)'],/Original forecast unavailable.*Earlier overlapping Blizzard Warning · separate warning.*50″/s);assert.match(cols['Expected so far (original)'],/later hours excluded/);
 assert.doesNotMatch(cols['Measured storm'],/61\.5″|50″/);assert.match(cols['Remaining forecast'],/8″/);assert.doesNotMatch(cols['Remaining forecast'],/61\.5″|50″/);
 assert.match(p.run("wxElevationTable('heavenly','Heavenly')"),/Earlier overlapping Blizzard Warning · separate warning.*61\.5″/s);
 assert.equal(r.event.id,event.id);
});
test('different grid, band, office, non-overlapping end, future onset, unverifiable current warning or same event never qualifies as prior warning context',async()=>{
 const p=await setup();const count=g=>p.run('wxPriorWarningOriginals('+JSON.stringify(g)+').length');
 for(const h of [{...original,key:'REV/35/79/9193'},{...original,band:'mid'},{...original,id:'rose'},{...original,eventId:'KSTO.BZ.W.0001'},{...original,eventId:event.id},{...original,alertSource:'https://example.com/'},{...original,end:'2027-01-01T07:00:00Z',original:{...full,end:'2027-01-01T07:00:00Z'}},{...original,issue:'2026-12-30T00:00:00Z'}])assert.equal(count({...grid,history:[h]}),0,JSON.stringify(h));
 assert.equal(count({...grid,event:{...event,currentVerified:false}}),0);assert.equal(count({...grid,event:{...event,currentConflict:true}}),0);
});
test('same-issued contradictory prior totals remain disputed and missing elapsed intervals are not estimated from the current remaining amount',async()=>{
 const p=await setup({...grid,history:[{...original,windows:[full]}]});assert.match(p.run('wxForecastTable(false)'),/Original within-storm amounts not archived/);
 const h={...original,original:{...full,inches:75},windows:[{...full,inches:75}]};p.run('wxState.data.reports[0].history='+JSON.stringify([{...original,windows:[full]},h]));
 const result=p.run('wxForecastTable(false)');assert.match(result,/Disputed · same issue/);assert.match(result,/Original issue disputed/);assert.doesNotMatch(result,/Earlier overlapping Blizzard Warning · separate warning<\/small><[^>]*>61\.5″/);
});


test('a changed replacement warning end retains the originally archived overlapping period without relabeling or adding it',async()=>{
 const revisedEnd='2027-01-03T12:00:00.000Z',revised={...event,end:revisedEnd,expires:revisedEnd};
 const g={...grid,event:revised,events:[{event:revised}],remaining:{start:now,end:revisedEnd,inches:null},remainingComplete:{...remaining,end:revisedEnd}};
 const p=await setup(g);assert.equal(p.run('wxPriorWarningOriginals(wxState.data.reports[0]).length'),1);
 const row=p.run('wxForecastTable(false)').match(/<tr><th scope="row">(?:(?!<\/tr>).)*?Heavenly(?:(?!<\/tr>).)*?<\/tr>/s)?.[0];assert.ok(row);
 const cols=Object.fromEntries([...row.matchAll(/<td[^>]*data-label="([^"]+)"[^>]*>([\s\S]*?)<\/td>/g)].map(m=>[m[1],m[2]]));
 assert.match(cols['Original full storm'],/Earlier overlapping Blizzard Warning · separate warning · different end time.*61\.5″/s);assert.match(cols['Expected so far (original)'],/different end time.*50″/s);
 assert.doesNotMatch(cols['Measured storm'],/61\.5″|50″/);assert.doesNotMatch(cols['Remaining forecast'],/61\.5″|50″/);
 // A shortening of the new warning also preserves the old period, without making it the current original.
 const short={...g,event:{...revised,end:'2027-01-01T18:00:00.000Z',expires:'2027-01-01T18:00:00.000Z'}};
 assert.equal(p.run('wxPriorWarningOriginals('+JSON.stringify(short)+').length'),1);
});


test('forecast comparison keeps method details collapsed and links historical archive only for a verified warning with missing original',async()=>{
 const p=await setup();
 const html=p.run('wxForecastTable(false)');
 assert.match(html,/<details class="wx-shared-disclosure"><summary>How the storm totals are compared<\/summary>/);
 assert.match(html,/Measured snow and forecast amounts are separate\. Forecast periods can overlap; do not add them/);
 const url='https://registry.opendata.aws/noaa-ndfd/';
 assert.equal(html.split(url).length-1,1);
 assert.match(html,/Missing original forecast\?.*not verified matches.*Missing totals remain unavailable/);
 assert.doesNotMatch(p.run('wxForecastTable(true)'),/noaa-ndfd|How the storm totals are compared/);
 p.run('wxState.data.reports[0].event.currentVerified=false');
 // Independent historical file links remain available without an active warning.
 const noWarning=p.run('wxForecastTable(false)');
 assert.ok(!noWarning.includes(url));
 assert.match(noWarning,/Historical NOAA archive/);
 assert.doesNotMatch(p.run('wxForecastMethod(false)'),/noaa-ndfd/);
});


test('historical NOAA test products retain all six locations and source provenance, withhold numerical forecasts',async()=>{
 const {readFileSync}=await import('node:fs');
 const evidence=JSON.parse(readFileSync('docs/ndfd-snow-sample-receipts-20270102.json','utf8'));
 const status=JSON.parse(readFileSync('docs/ndfd-snow-sample-status-20270102.json','utf8'));
 const a=await setup();
 const samples=a.run('wxNdfdSamples');
 const expected=evidence.samples.map(({normalized:{cycle,start,end,source,object,points,intervals,sha256}})=>{
  const s=status.samples.find(r=>r.source===source&&r.sha256===sha256);
  assert.ok(s);assert.equal(s.object.bytes,object.bytes);assert.equal(s.object.lastModified,object.lastModified);
  assert.deepEqual(s.statusCodes,[1]);assert.equal(s.messages.length,12);assert.ok(s.messages.every(m=>m.statusCode===1));
  assert.equal(s.operationalStatusOnly,false);assert.equal(s.admittedAsOriginalForecast,false);
  return {cycle,start,end,source,storedAt:object.lastModified,points:points.map(({id,grid})=>({id,grid})),intervals,
   productStatus:{statusCodes:s.statusCodes,messageCount:s.messages.length,checkedAt:s.checkedAt,sha256:s.sha256}};
 });
 assert.deepEqual(JSON.parse(JSON.stringify(samples)),expected);
 for(const s of expected){assert.equal(s.points.length,6);assert.equal(s.intervals.length,12);assert.equal(Date.parse(s.end)-Date.parse(s.start),72*60*60*1000);for(const p of s.points)assert.equal(p.metres,undefined)}
 const html=a.run('wxHistoricalNdfd()');
 assert.match(html,/Historical NOAA archive · Dec 19 &amp; Dec 30/);
 assert.match(html,/identified as test products, not operational forecasts/);
 assert.equal(html.split('All 12 fields are marked operational test; snowfall amounts withheld.').length-1,2);
 assert.match(html,/cell elevation not supplied/);
 assert.match(html,/Dec 19, 4:00 PM.*Dec 22, 4:00 PM PT/);
 assert.match(html,/Dec 30, 4:00 PM.*Jan 2, 4:00 PM PT/);
 assert.doesNotMatch(html,/72h forecast sample|class="wx-value"|22\.6|33\.9/);
 for(const id of ['kirkwood','heavenly','northstar','alpine','palisades','rose'])assert.equal(html.split('data-ndfd-resort="'+id+'"').length-1,2);
 assert.match(a.run('wxForecastTable(false)'),/Historical NOAA archive/);
 assert.equal(a.run('wxNdfdTestOnly(wxNdfdSamples[0])'),true);
 assert.equal(a.run('wxNdfdTestOnly({...wxNdfdSamples[0],productStatus:{...wxNdfdSamples[0].productStatus,statusCodes:[0,1]}})'),false);
 assert.equal(a.run('wxNdfdTestOnly({productStatus:{statusCodes:[1]}})'),false);
 assert.equal(a.run('wxNdfdTestOnly({...wxNdfdSamples[0],productStatus:{...wxNdfdSamples[0].productStatus,checkedAt:null}})'),false);
 assert.doesNotMatch(a.run('wxForecastTable(true)'),/Historical NOAA archive/);
 a.run("wxState.reportArea='alpine'");
 const filtered=a.run('wxHistoricalNdfd()');assert.equal(filtered.split('data-ndfd-resort="alpine"').length-1,2);assert.doesNotMatch(filtered,/data-ndfd-resort="palisades"/);
});
