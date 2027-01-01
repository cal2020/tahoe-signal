import test from 'node:test';
import assert from 'node:assert/strict';
import {localSnowReports,recentSnowReports,fetchHourlyStormNarratives} from '../worker/storms.js';
import {captureResortHour} from '../worker/ski-day.js';
import {database} from './database.mjs';
import {page} from './page-harness.mjs';

const issue='2026-12-31T20:17:00.000Z',now='2027-01-01T07:10:00Z',id='2a872bc2-c8bf-4c3d-b9e1-3a1ee71670cb';
const source='https://api.weather.gov/products/'+id;
const row='0439 AM     Snow             1 S Kirkwood Meadows     38.68N 120.07W\n12/31/2026  E22.0 inch       Alpine             CA   Public\n\n            Kirkwood measured 22 inches of snow in 24 hours, with a\n            storm total of 49 inches.\n';
const product={id,issuanceTime:issue,productCode:'LSR',issuingOffice:'KSTO',productText:'1217 PM PST Thu Dec 31 2026\n'+row};
const parse=p=>localSnowReports(p,'STO',Date.parse(now));

test('named Kirkwood 24h and storm estimate from immutable official bulletin are separate, exact and geographically scoped',()=>{
 const r=parse(product),v=r.observations[0];
 assert.equal(r.source,source);assert.equal(r.issuedAt,issue);assert.equal(v.observedAt,'2026-12-31T12:39:00.000Z');assert.equal(v.inches,22);assert.equal(v.periodHours,24);assert.equal(v.estimated,true);
 assert.deepEqual(v.namedStorm,{resortId:'kirkwood',inches:49,sourceLabel:'Kirkwood',window:'storm-to-date; exact onset and station unspecified'});
 for(const text of [row.replace('Kirkwood measured','Caples Lake measured'),row.replace('Kirkwood measured','Palisades Tahoe measured'),row.replace('38.68N 120.07W','39.27N 120.12W'),row.replace('measured 22','measured 23'),row.replace('49 inches','12 inches'),row.replace('49 inches','501 inches')]){
  const other=parse({...product,productText:'1217 PM PST\n'+text}).observations[0];assert.ok(other);assert.equal(other.namedStorm,undefined);
 }
 assert.equal(parse({...product,productText:product.productText.replace('12/31/2026','01/01/2027')}).observations.length,0);
 for(const [name,resortId,coord] of [['Heavenly','heavenly','38.93N 119.96W'],['Northstar','northstar','39.27N 120.12W'],['Alpine Meadows','alpine','39.16N 120.24W'],['Palisades Tahoe Olympic Valley','palisades','39.20N 120.24W'],['Mt. Rose Ski Tahoe','rose','39.33N 119.89W']]){
  const other=parse({...product,productText:product.productText.replace('38.68N 120.07W',coord).replace('1 S Kirkwood Meadows',name).replace('Kirkwood measured',name+' measured')}).observations[0];
  assert.equal(other.namedStorm.resortId,resortId,name);
 }
});
test('same-issue named storm disagreement persists as alternate evidence, not a chosen resort total',async()=>{
 const p={...product,productText:product.productText+row.replace('49 inches','52 inches')};
 const r=await recentSnowReports(async url=>url.endsWith('/latest')?p:{'@graph':[p]},'STO',Date.parse(now));
 const v=r.observations[0];assert.equal(r.observations.length,1);assert.equal(v.sameIssueConflict,true);assert.equal(v.revisions[0].namedStorm.inches,52);
 const a=page({now});await a.settle();
 a.run('wxState.data='+JSON.stringify({retrievedAt:now,localReports:[r]})+';wxState.failed=false');
 const h=a.run("wxStormReport(wxInfo('kirkwood'))");
 assert.match(h,/Resort storm report unavailable/);assert.match(h,/Reports differ · published 49″ storm-to-date \(estimate\)/);assert.match(h,/52″ storm · 22″ 24h estimate/);
 assert.match(h,/22″ over 24h \(estimate\) · Dec 30, 4:39 AM – Dec 31, 4:39 AM PT/);
 assert.match(h,/NWS Sacramento · issued Dec 31, 12:17 PM PT/);
 assert.ok(h.includes('href="'+source+'"'));assert.match(h,/Not a resort snow report. Storm onset and stake not supplied; not matched to forecast/);
 for(const other of ['heavenly','northstar','alpine','palisades','rose'])assert.doesNotMatch(a.run("wxStormReport(wxInfo('"+other+"'))"),/49″|52″/);
 assert.doesNotMatch(a.run("wxMeasured(wxInfo('kirkwood'),'storm',true,true)"),/49″|52″/);
 assert.match(a.run('wxSeparateSources()'),/Named resort storm total: 49″ estimate/);
});
test('prior bulletin and invalid or unscoped data cannot masquerade as fresh named resort evidence',async()=>{
 const r=parse(product),a=page({now});await a.settle();
 const set=(r,t=now)=>a.run('wxState.data='+JSON.stringify({retrievedAt:t,localReports:[r]})+';wxState.failed=false');
 set(r);assert.match(a.run("wxNamedStormEvidence('kirkwood')"),/Published 49″/);
 set(r,'2026-12-31T19:00:00Z');assert.match(a.run("wxNamedStormEvidence('kirkwood')"),/Prior observation/);
 for(const invalid of [{periodHours:null},{inches:null},{source:'https://example.com/'},{observedAt:'2027-01-01T08:00:00Z'},{observedAt:'2026-12-27T12:39:00Z'}]){
  set({...r,observations:[{...r.observations[0],...invalid}]});assert.equal(a.run("wxNamedStormEvidence('kirkwood')"),'');
 }
});
test('hourly LSR comparison ignores parser-only derived fields but detects altered published remarks',async()=>{
 const db=database(),start=Date.parse('2027-01-01T07:10Z');
 const capture=async (offset,legacy,changed)=>{
  const at=start+offset*3600000;
  return captureResortHour(db,()=>null,()=>null,at,()=>at,null,null,null,null,async()=>{
   const rs=await fetchHourlyStormNarratives(async url=>url.includes('/STO/')?{...product,productText:changed?product.productText.replace('49 inches','52 inches'):product.productText}:null,async()=>null,at,()=>at);
   if(legacy){const v=rs.find(r=>r.id==='lsr-sto').report.observations[0];delete v.namedStorm;v.periodHours=null}
   return rs;
  });
 };
 await capture(0,true,false);
 const next=await capture(1,false,false);assert.equal(next.narrativeComparison.find(r=>r.id==='lsr-sto').state,'same-values');
 const changed=await capture(2,false,true);assert.equal(changed.narrativeComparison.find(r=>r.id==='lsr-sto').state,'disputed');
});

test('named bulletin is discoverable independently on measured, forecast and resort pages, including a failed widget',async()=>{
 const r=parse(product),a=page({now});await a.settle();
 a.run('wxState.data='+JSON.stringify({retrievedAt:now,localReports:[r]})+';wxState.failed=false');
 const measured=a.run("sixAreaTable('measured')");
 const row=id=>[...measured.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].find(m=>m[1].includes('data-go="resort/'+id+'"'))[1];
 assert.match(row('kirkwood'),/<details class="wx-nws-corroboration"><summary>Local NWS bulletin · 49″ storm estimate \(separate\)/);
 assert.match(row('kirkwood'),/<td data-label="Storm"><small class="wx-faded">Unavailable<\/small>/);
 for(const other of ['heavenly','northstar','alpine','palisades','rose'])assert.doesNotMatch(row(other),/49″|22″ over 24h/);
 assert.match(a.run("wxEvidence(wxInfo('kirkwood'),'Kirkwood')"),/Official NWS bulletin/);
 a.run("state.view='mountains';state.selectedResort='kirkwood';mountainArea='kirkwood';drawSnowReports({reports:[{id:'kirkwood',unavailable:true,stations:[]}]})");
 const detail=a.elements.get('snowReports').innerHTML;
 assert.match(detail,/Snow widget unavailable. No snow inferred/);
 assert.match(detail,/id="wxNamedStorm-kirkwood".*49″ storm-to-date \(estimate\)/);
 // The NWS response may arrive after the resort widget or may fail later:
 // drawDecisionViews updates only this slot with the same provenance.
 const slot={innerHTML:''};a.elements.set('wxNamedStorm-kirkwood',slot);
 a.run('state.view="mountains";state.selectedResort="kirkwood";drawDecisionViews()');
 assert.match(slot.innerHTML,/49″ storm-to-date \(estimate\)/);
 a.run('wxState.failed=true;drawDecisionViews()');
 assert.match(slot.innerHTML,/Prior observation/);
 assert.match(a.run("wxNamedStormEvidence('kirkwood',true)"),/Prior local NWS bulletin/);
 a.run('wxState.data={localReports:[]};drawDecisionViews()');
 assert.equal(slot.innerHTML,'');
});

test('compact bulletin shows conflict without selecting a winner, even when the source is now prior',async()=>{
 const p={...product,productText:product.productText+row.replace('49 inches','52 inches')};
 const r=await recentSnowReports(async url=>url.endsWith('/latest')?p:{'@graph':[p]},'STO',Date.parse(now));
 const a=page({now});await a.settle();a.run('wxState.data='+JSON.stringify({retrievedAt:now,localReports:[r]})+';wxState.failed=true');
 const h=a.run("wxNamedStormEvidence('kirkwood',true)");
 assert.match(h,/<summary>Prior local NWS bulletin · reports differ<\/summary>/);
 assert.match(h,/Prior reports differ · published 49″/);assert.match(h,/52″ storm/);
 assert.doesNotMatch(h,/<summary>[^<]*49″/);
});
