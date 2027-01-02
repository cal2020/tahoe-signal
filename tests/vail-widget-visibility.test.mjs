import test from 'node:test';
import assert from 'node:assert/strict';
import {parseVailSnow,qualifyLegacyVailSnow} from '../worker/snow.js';
import {compareSnow} from '../scripts/live-snow-agreement.mjs';
import {pushSnapshot,pushChange} from '../worker/push.js';
import {page} from './page-harness.mjs';

const now=Date.parse('2027-01-02T18:25:00Z');
const settings={HideSnowReport:false,Show12Hr:false,TwelveHrSnowfallLabel:'12 Hr <br> Snowfall',Show24Hr:true,Show48Hr:true,Show7Day:true,BaseDepth:true,ShowTotalSeasonSnowfall:true,UseSummitSnowReadings:false};
const raw={LastUpdatedText:'Updated January 02, 2027 at 5:11 AM PST',OvernightSnowfall:{Inches:'11'},TwentyFourHourSnowfall:{Inches:'11'},FortyEightHourSnowfall:{Inches:'30'},SevenDaySnowfall:{Inches:'97'},BaseDepth:{Inches:'92'},CurrentSeason:{Inches:'215'}};
const html=(s={},d={},ctx=null)=>'FR.snowReportSettings = '+JSON.stringify({...settings,...s})+';\nFR.snowReportData = '+JSON.stringify({...raw,...d})+';'+(ctx?'\nFR.snowReportContext = {\n OvernightSnowfall: '+JSON.stringify(ctx)+'\n};':'');
const parse=(s,d,ctx)=>({...parseVailSnow(html(s,d,ctx),'kirkwood'),observedAt:new Date(now).toISOString(),previousDay:false,stale:false});
test('direct Jan 2 visibility configurations suppress hidden night while preserving 24h, 48h and valid zero',()=>{
 for(const [id,n,days,summit] of [['kirkwood','11','30',false],['heavenly','10','26',false],['northstar','10','30',true]]){
  const r=parseVailSnow(html({UseSummitSnowReadings:summit},{OvernightSnowfall:{Inches:n},TwentyFourHourSnowfall:{Inches:n},FortyEightHourSnowfall:{Inches:days}},'12 Hr<br> Snowfall'),id),s=r.stations[0];
  assert.equal(s.overnight,null);assert.equal(s.last12,null);assert.equal(s.last24,n);assert.equal(s.last48,days);assert.equal(s.vailWidgetFields.last12,'publisher-hidden');assert.equal(s.name,summit?'Summit reporting':'Resort reporting station');
 }
 assert.equal(parse({}, {TwentyFourHourSnowfall:{Inches:'0'}}).stations[0].last24,'0');
});
test('visible 12h is a different period, only an explicit overnight label may make it overnight',()=>{
 const s=parse({Show12Hr:true},{},'12 Hr Snowfall').stations[0];assert.equal(s.last12,'11');assert.equal(s.overnight,null);
 const o=parse({Show12Hr:true,TwelveHrSnowfallLabel:'Overnight Snowfall'},{},'Overnight Snowfall').stations[0];assert.equal(o.overnight,'11');assert.equal(o.last12,null);
 const conflict=parse({Show12Hr:true},{},'Overnight Snowfall').stations[0];assert.equal(conflict.last12,null);assert.equal(conflict.overnight,null);assert.equal(conflict.vailWidgetFields.last12,'window-unverified');
});
test('strict individual flags and unsupported storm field are never measured',()=>{
 const s=parse({Show24Hr:false,Show48Hr:'true',Show7Day:null,BaseDepth:false,ShowTotalSeasonSnowfall:false},{StormTotal:{Inches:'120'}}).stations[0];
 for(const key of ['last24','last48','last7','base','season','storm'])assert.equal(s[key],null,key);
 assert.throws(()=>parseVailSnow(html({HideSnowReport:undefined}),'kirkwood'),/visibility unverified/);
 assert.throws(()=>parseVailSnow(html()+'\n'+html(),'kirkwood'),/ambiguous/);
});
test('independent source audit rejects a hidden amount or mislabelled 12h in overnight',()=>{
 const hidden=parse(),incorrect=structuredClone(hidden);incorrect.stations[0].overnight='11';
 const audit=app=>compareSnow({kirkwood:html()},{reports:[app]},now).areas[0];
 assert.equal(audit(hidden).state,'matched-source');assert.equal(audit(incorrect).state,'listing-mismatch');
 const shown=parse({Show12Hr:true});const misnamed=structuredClone(shown);misnamed.stations[0].overnight='11';misnamed.stations[0].last12=null;
 assert.equal(compareSnow({kirkwood:html({Show12Hr:true})},{reports:[misnamed]},now).areas[0].state,'listing-mismatch');
});
test('legacy raw fields are qualified without mutating the source receipt or creating a snow alert',()=>{
 const current=parse(),legacy={...current,stations:[{name:current.stations[0].name,last24:'11',overnight:'6',storm:'50'}]};
 const qualified=qualifyLegacyVailSnow(legacy);
 assert.equal(qualified.stations[0].overnight,null);assert.equal(qualified.stations[0].storm,null);assert.equal(legacy.stations[0].overnight,'6');assert.equal(qualified.stations[0].last24,'11');
 const w={kind:'snow',area:'kirkwood'},feed=r=>({snow:{retrievedAt:new Date(now).toISOString(),reports:[r]}});
 const next=pushSnapshot(w,feed(current),now),prior=pushSnapshot(w,feed(legacy),now);
 assert.ok(next&&prior);assert.ok(!Object.keys(prior).some(key=>/Overnight|Storm snow/.test(key)));assert.equal(pushChange(w,prior,next,now),null);
});
test('mountain measurement and CSV label hidden 12h separately from overnight; legacy cache does not publish raw amount',async()=>{
 const r=parse(),a=page({now:new Date(now).toISOString()});await a.settle();
 a.run('snowFocusFailed=false;snowSnapshot={reports:'+JSON.stringify([r])+'}');
 assert.match(a.run("wxMeasured(wxInfo('kirkwood'),'overnight',true,true)"),/Not published/);
 assert.match(a.run("wxMeasured(wxInfo('kirkwood'),'last12',true,true)"),/Hidden by resort/);
 assert.match(a.run("sixAreaTable('measured')"),/Hidden by resort/);
 assert.match(a.run('snowReportCSV()'),/"12h","","publisher-hidden"/);
 const legacy={...r,stations:[{name:r.stations[0].name,overnight:'11',last24:'11'}]};
 a.run('snowSnapshot={reports:'+JSON.stringify([legacy])+'}');
 assert.equal(a.run("snowReportFor(snowSnapshot,'kirkwood').stations[0].overnight"),null);
 assert.match(a.run("snowFieldStatus(snowReportFor(snowSnapshot,'kirkwood').stations[0],'overnight')"),/legacy-visibility-unverified/);
});
