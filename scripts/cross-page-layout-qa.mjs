// Real Chromium layout regression using exact built Worker HTML and isolated,
// synthetic read-only fixtures. No deployed app, real account or alert service.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {stormWindows} from '../worker/storms.js';
import {skiOutlookGrid} from '../worker/ski-outlook.js';
import {skiSample,summarizeSkiDay,opportunityHistory} from '../worker/ski-day.js';
const out=process.argv[2]||'layout-qa';
await mkdir(out,{recursive:true});
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://ridgepop-layout.invalid';
const realFetch=globalThis.fetch;
let response,html;
try{
 globalThis.fetch=async()=>{throw Error('Network prohibited while rendering candidate HTML')};
 const {default:worker}=await import('../dist/server/index.js');
 response=await worker.fetch(new Request(origin+'/'),{});
 assert.equal(response.status,200);
 html=await response.text();
 assert.match(html,/id="view-weather"/);
}finally{globalThis.fetch=realFetch;}
const headers=Object.fromEntries(response.headers);
 delete headers['content-length'];delete headers['content-encoding'];delete headers['set-cookie'];
const now='2027-01-01T08:46:00Z',issue='2027-01-01T06:30:40Z',start='2026-12-31T18:00:00Z',end='2027-01-02T12:00:00Z';
const ids=['kirkwood','heavenly','northstar','alpine','palisades','rose'];
const event={id:'KREV.WS.W.0008',event:'Winter Storm Warning',start,end,expires:end,sent:'2026-12-31T10:00:00Z',source:'https://api.weather.gov/alerts/urn:oid:5.6.7.8',currentVerified:true,startVerified:true};
const report=band=>({retrievedAt:now,band,reports:ids.map((id,i)=>{
 const x=36+i,y=79+i,gridElevationFt=band==='base'?6900+i*80:band==='mid'?8000+i*80:9193+i*80;
 const source='https://api.weather.gov/gridpoints/REV/'+x+','+y;
 const hourly=v=>Array.from({length:240},(_,n)=>{const t=Date.parse(start)+3600000*n,h=new Date(t).getUTCHours();return {validTime:new Date(t).toISOString()+'/PT1H',value:v(h)}});
 const props={temperature:{uom:'wmoUnit:degF',values:hourly(h=>h>=16&&h<19?28:h>=19&&h<22?35:h>=22?40:h<8?36:26)},skyCover:{uom:'wmoUnit:percent',values:hourly(h=>h>=16&&h<19?15:h>=19&&h<22?30:90)},weather:{values:hourly(h=>h>=22?[{weather:'rain',coverage:'likely',intensity:'light'}]:[{weather:null,coverage:null,intensity:null}])},elevation:{unitCode:'wmoUnit:m',value:gridElevationFt*0.3048},updateTime:issue,snowfallAmount:{uom:'wmoUnit:in',values:Array.from({length:32},(_,n)=>({validTime:new Date(Date.parse(start)+21600000*n).toISOString()+'/PT6H',value:2+i/2}))}};
 const lat=38.665,lon=-120.068,zone='https://api.weather.gov/zones/forecast/CAZ136';
 const expansion=id==='kirkwood'?{lat,lon,zoneExpansionCheck:{state:'matched-zone-expansion',zone,pointSource:'https://api.weather.gov/points/'+lat+','+lon,checkedAt:now},zoneExpansionOutlook:{id:event.id,event:event.event,source:'https://api.weather.gov/alerts/urn:oid:5.6.7.0',currentSource:event.source,currentSent:event.sent,zone,action:'EXA',sent:'2026-12-30T10:00:00Z',start,end,preOnset:true,capturedAt:now,scope:'named-event-clause',area:'Synthetic Sierra weather zone · test only',what:'Synthetic earlier regional snow outlook with an explicitly stated regional elevation range · test only.'}}:{};
 return {id,band,office:'REV',x,y,gridElevationFt,source,issuedAt:issue,event,events:[{event}],...stormWindows(props,event,Date.parse(now)),skiOutlook:skiOutlookGrid(props,Date.parse(now),false),...expansion};
})});
const snow={retrievedAt:now,reports:ids.map((id,i)=>id==='alpine'?{id,unavailable:true,stations:[]}:{id,issuedAt:id==='heavenly'?'2026-12-31T14:44:00Z':now,observedAt:now,source:'https://example.invalid/synthetic-snow-report',stations:[{name:'Synthetic upper-mountain reporting stake · test only',elevationFt:8000+i*100,overnight:i*2,last24:i*3,last48:i*4,storm:i*5,base:44+i,summit:60+i}]})};
const lifts={retrievedAt:now,reports:ids.map((id,i)=>({id,source:'https://example.invalid/synthetic-operations',issuedAt:now,observedAt:now,hours:'9 AM - 4 PM',lifts:[{id:'synthetic-summit',name:'Synthetic summit chairlift',status:'Hold',rawStatus:'Wind hold',note:'Next update 1:30 PM PT · synthetic fixture only'},{id:'synthetic-base',name:'Synthetic base chairlift',status:'Scheduled'}],terrain:{open:0,total:14+i}}))};
// W10 historical operator fixtures: the browser clock is the next Pacific
// day. Reuse the production day summarizer, with exact observed receipts.
const w10At=(h,m=0)=>new Date(Date.UTC(2026,11,31,h+8,m)).toISOString();
const w10Report=(h,open,trails)=>({id:'heavenly',source:'https://example.invalid/synthetic-operations',issuedAt:w10At(h),observedAt:w10At(h),lifts:['A','B','C','D'].map(id=>({id,name:'Synthetic chair '+id,status:open.includes(id)?'Open':'Closed'})),terrain:{open:trails,total:100,unknown:0,trails:[]}});
const w10First=w10Report(9,['A','B'],31),w10Peak=w10Report(12,['A','C','D'],52),w10Latest=w10Report(15,['B','D'],43);
const w10History=[w10First,{...w10First,observedAt:w10At(9,5)},w10First,w10Peak,w10Latest].map(r=>skiSample(r,Date.parse(r.observedAt)));
const w10Summary=summarizeSkiDay(lifts.reports,w10History,Date.parse(now));
lifts.archive=true;lifts.overall=w10Summary.overall;
lifts.reports=lifts.reports.map(r=>{
 const history=r.id==='heavenly'?['2026-12-25','2026-12-28','2026-12-31'].map((date,i)=>{
  const at=date+'T18:00:00Z';
  return {id:r.id,source:r.source,date,issuedAt:at,observedAt:at,rawOperations:{inventory:[{id:'2775',name:'Sky Express',status:i?'Closed':'Open'},{id:'2772',name:'Canyon Express',status:'Open'}]}};
 }):[];
 return {...r,skiDay:w10Summary.days[r.id],opportunityHistory:opportunityHistory(r,history,Date.parse(now),[],{state:'read',checkedAt:now,rowsRead:3,rowsRejected:0})};
});
// Isolated, intentionally conflicting/missing road evidence. No live travel
// advice: these receipts only exercise the rendering and navigation contract.
const stamp=new Date(Date.parse(now)-180000).toISOString(),older=new Date(Date.parse(now)-3600000).toISOString();
const bulletin=(id,status,report,returnText)=>({id,status,report,source:'https://roads.dot.ca.gov/?roadnumber='+id,fetchedAt:now,evidence:{bulletinPublishedAt:stamp,pointsVerified:false},...(returnText?{returnReport:{status:'advisory',report:returnText,fetchedAt:now,bulletinPublishedAt:stamp}}:{})});
const roads={retrievedAt:now,archiveAvailable:true,roads:[
 bulletin('80','hold','**For Eastbound Traffic:\nTraffic is being held at Colfax\n**For Westbound Traffic:\nChains are required at Gold Run','**For Westbound Traffic:\nA high wind advisory is in effect at Fairfield'),
 bulletin('50','chains','**For Eastbound Traffic:\nChains are required at Echo Summit\n**For Westbound Traffic:\nTraffic is being held at Kyburz','No restrictions are reported'),
 bulletin('88','chains','Chains are required at Kirkwood'),
 bulletin('89','closure','Is closed from Emerald Bay to Bliss State Park - Due to snow'),bulletin('267','report','No restrictions are reported'),bulletin('28','report','No restrictions are reported')]};
const chains={retrievedAt:now,districts:[{district:3,count:4},{district:10,count:1}],points:[
 ['I-80','East','Donner Summit','R-2'],['I-80','West','Gold Run','R-1'],['US-50','East','Echo Summit','R-2'],['US-50','West','Kyburz','HT'],['SR-89','Both','Emerald Bay','RC']
].map(([route,direction,name,status],i)=>({id:'qa-'+i,route,direction,name,status,recordTime:{recordDate:'2027-01-01',recordTime:'00:43:00'}}))};
const qmUrl='https://quickmap.dot.ca.gov/data/chp-only.kml';
const chp={retrievedAt:now,unavailable:false,partial:true,incidents:[{id:'270101TK0099',road:'80',scope:'mountain',direction:'EB',location:'I80 E / Colfax',area:'Truckee',type:'1182-Trfc Collision-No Inj',reportedAt:stamp}],priorIncidents:[],coverage:['TKCC','SACC','GGCC','STCC'].map(center=>({center,name:center,status:center==='TKCC'?'ok':'unavailable'})), quickMapCheck:{state:'complete',timeState:'checked',checkedAt:now,sourceUrl:qmUrl},quickMapCandidateCount:3,quickMapCandidates:[
 ['270101TK0001','80','mountain','EB','I80 E / Donner Summit'],['270101GG0002','80','return','WB','I80 W / Fairfield'],['270101TK0003','50','mountain','EB','US50 E / Echo Summit']
].map(([id,road,scope,direction,location])=>({id,road,scope,direction,location,type:'1182-Trfc Collision-No Inj',reportedAt:stamp,checkedAt:now,sourceUrl:qmUrl,kind:'republished-map-only'}))};
const laneReceipt={retrievedAt:now,source:'https://cwwp2.dot.ca.gov/lane-closure.html',districts:[{district:3,current:true,issuedAt:stamp}],rows:[{road:'I-80',scope:'mountain',direction:'east',from:'Colfax',to:'Donner Summit',status:'active',mainline:true,recordedAt:stamp,delay:16}],travelTimes:{checkedAt:now,rows:[{id:'qa-time-1',road:'I-80',scope:'mountain',direction:'east',from:'Colfax',to:'Donner Summit',state:'reported',minutes:48,issuedAt:stamp,recordedAt:stamp}]}};
const nv={retrievedAt:now,groups:[{route:'SR-431',segments:[{id:'qa-431',segment:'From Mt. Rose (Mile Marker 10) to Old Mt. Rose Hwy',direction:'West',status:'Chains Required',observedAt:older,sourceStale:false}],incidents:[],incidentsAt:now,missingStretches:['Synthetic missing segment · test only']},{route:'I-580',unavailable:true,segments:[],incidents:[],incidentsAt:now}],approach88:{route:'SR-88',unavailable:true,segments:[]}};
const archiveEvent={id:'qa-history-only',road:'80',time:stamp,previous_time:older,old_status:'chains',new_status:'hold',old_report:'**For Eastbound Traffic:\nChains are required at Colfax',report:'**For Eastbound Traffic:\nTraffic is being held at Colfax',published:stamp,kind:'change',source:'https://roads.dot.ca.gov/?roadnumber=80'};
const completed={started:new Date(Date.parse(now)-240000).toISOString(),finished:stamp,status:'partial'};
const monitor={canManage:false,settings:{enabled:true,emailEnabled:true,roads:[],resorts:[],resortKinds:[]},email:{configured:true,countsAvailable:false,counts:{}},lastRun:{started:new Date(Date.parse(now)-60000).toISOString(),finished:null,status:'running'},lastCompletedRun:completed};
const nvMonitorCheck={checkedAt:completed.started,accessBlocked:{httpStatus:403,checkedAt:older,retryAt:new Date(Date.parse(now)+180000).toISOString(),source:'restrictions'},pauseStorage:'available',requests:0,products:Object.fromEntries(['restrictions','incidents','weather','signs'].map(k=>[k,{checkedAt:stamp,checks:1,listed:0,failed:0,invalid:0,suppressed:1,pauseUnverified:0}])),groups:{'SR-431':{unavailable:false,listed:5,current:0,retained:2,retainedReported:2,missingStretches:1,latest:older}}};
const fixture={'/api/snow':snow,'/api/lift-terrain':lifts,'/api/storm-brief':report('upper'),'/api/storm-base':report('base'),'/api/storm-mid':report('mid'),'/api/roads':roads,'/api/chain-points':chains,'/api/lane-closures':laneReceipt,'/api/nevada-roads':nv,'/api/incidents':chp,'/api/monitor/status':monitor,'/api/monitor/latest':{latest:[archiveEvent],lastRun:{...completed,gaps:['nv:SR-431'],gapSources:{'nv:SR-431':['Nevada 511 restrictions','Nevada 511 incidents']},nevada511Check:nvMonitorCheck,changes:1,comparisonComplete:false}}};
const pages=['overview','weather','weather/forecast','weather/sequence','plan','roads','mountains','lifts','cameras','history','alerts','sources','blog','more','resort/heavenly','lifts/rose'];
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--disable-dev-shm-usage']});
const results=[],failures=[],errors=[],requests={};
const tracked=new Set();
const record=(name,data)=>{results.push({name,...data});console.log('LAYOUT',name,JSON.stringify(data));};
try{
 for(const [width,mode] of [[320,'rich'],[375,'rich'],[402,'rich'],[440,'rich'],[760,'rich'],[1280,'rich'],[320,'unavailable'],[402,'unavailable'],[1280,'unavailable']]){
  const context=await browser.newContext({viewport:{width,height:width>760?900:874},deviceScaleFactor:1,hasTouch:width<=760,isMobile:width<=760,timezoneId:'America/Los_Angeles',locale:'en-US',serviceWorkers:'block',reducedMotion:'reduce'});
  const page=await context.newPage();
  let label=width+'-'+mode,qaOffline=false,resumeGate=null;
  page.on('pageerror',e=>{errors.push({case:label,error:e.message});console.error('PAGE ERROR',label,e.message);});
  await page.clock.setFixedTime(new Date(now));
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin||qaOffline)return route.abort();
   requests[url.pathname]=(requests[url.pathname]||0)+1;
   if(req.method()!=='GET')return route.fulfill({status:403,body:'Read-only local QA'});
   if(url.pathname==='/')return route.fulfill({status:200,headers,body:html});
   const pathname=url.pathname.replace(/^\/tahoe(?=\/|$)/,'');
   if(pathname.startsWith('/api/')){
    if(pathname==='/api/roads'&&resumeGate)await resumeGate;
    let body=mode==='rich'?fixture[pathname]:null;
    if(mode==='rich'&&pathname==='/api/monitor/history'&&!url.searchParams.has('road')){
     const since=url.searchParams.get('since'),until=url.searchParams.get('until');
     body={since,until,runs:[completed],events:Date.parse(stamp)>=Date.parse(since)&&Date.parse(stamp)<=Date.parse(until)?[archiveEvent]:[],truncated:false,coverage:{roads:[]}};
    }
    return route.fulfill({status:body?200:503,contentType:'application/json',body:JSON.stringify(body||{error:'QA fixture unavailable'})});
   }
   return route.fulfill({status:404,body:'Not included in offline QA'});
  });
  const measure=async(name)=>{
   label=width+'-'+mode+'-'+name;
   await page.waitForTimeout(120);
   const data=await page.evaluate(()=>{
    const width=document.documentElement.clientWidth,scrollWidth=document.documentElement.scrollWidth;
    const active=document.querySelector('.view.active');
    const offenders=scrollWidth<=width+1?[]:[...active.querySelectorAll('*')].map(e=>({e,r:e.getBoundingClientRect(),sw:e.scrollWidth,cw:e.clientWidth})).filter(({e,r,sw,cw})=>r.width&&r.height&&(r.right>width+1||sw>cw+2)&&getComputedStyle(e).visibility!=='hidden').sort((a,b)=>Math.max(b.r.right,b.r.left+b.sw)-Math.max(a.r.right,a.r.left+a.sw)).slice(0,20).map(({e,r,sw,cw})=>({tag:e.tagName,id:e.id,cls:String(e.className).slice(0,100),left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),sw,cw}));
    return {width,scrollWidth,innerWidth,view:active?.id,offenders};
   });
   record(label,data);
   if(data.scrollWidth>data.width+1||Math.abs(data.width-width)>1){failures.push({case:label,...data});await page.screenshot({path:join(out,label.replaceAll('/','-')+'.png')});}
  };
  const go=async hash=>{
   const target=hash.startsWith('resort/')?'mountains':hash.split('/')[0];
   label=width+'-'+mode+'-'+hash;
   await page.evaluate(h=>{location.hash=h},hash);
   await page.locator('#view-'+target+'.active').waitFor({state:'visible',timeout:10000});
   await page.waitForTimeout(150);
  };
  try{
   await page.goto(origin+'/#overview',{waitUntil:'domcontentloaded'});
   await page.locator('#view-overview.active').waitFor({state:'visible'});
   // Exercise all top-level pages at narrow, common handset and desktop sizes.
   // Intermediate sizes concentrate on the scorecard with the longest rows.
   const list=[320,402,1280].includes(width)?pages:['weather','weather/forecast','weather/sequence'];
   for(const p of list){
    await go(p);
    if(mode==='rich'&&p==='weather'){
     // Test the rendered DOM, not private script scope (bundled script may be
     // isolated in the Worker response). Real read-only routes must succeed.
     try{await page.locator('#wxTable').getByText('Synthetic upper-mountain reporting stake · test only',{exact:true}).first().waitFor({state:'visible',timeout:7000})}
     catch{const table=await page.locator('#wxTable').innerText();console.error('FIXTURE SNOW',label,JSON.stringify({table:table.slice(0,1200),requests}));failures.push({case:label,error:'Synthetic snow report not rendered'})}
    }
    if(mode==='rich'&&p==='lifts'&&width===402){
     const regional=page.locator('#allSkiDay');
     await regional.getByText(/4\/540 resort check buckets with a count/).waitFor({state:'visible',timeout:7000});
     const text=await regional.innerText();
     assert.match(text,/4\/540 resort check buckets with a count · 536 gaps · 3 distinct publications · 1 repeated publication read/);
     assert.match(text,/52\/100.*same lift-peak sample/s);
     assert.match(text,/observed lower bounds on published inventory/);
     await go('lifts/heavenly');
     const detail=page.locator('#liftSummary');
     await detail.getByText(/4\/90 daytime check buckets with a count/).waitFor({state:'visible',timeout:7000});
     const detailText=await detail.innerText();
     assert.match(detailText,/Highest sampled lift count.*3\/4 lifts.*52\/100 trails.*Latest daytime report.*2\/4 lifts.*43\/100 trails/s);
     await measure('w10-sampled-day-coverage');tracked.add('W10-sampled-day-coverage');
     const hold=page.locator('#liftList .op-row').filter({hasText:'Synthetic summit chairlift'}).first();
     const namedOperation=hold.locator('.op-named-update');
     await namedOperation.locator('summary').waitFor({state:'visible',timeout:7000});
     await namedOperation.locator('summary').click();
     assert.match(await namedOperation.innerText(),/Operator wording: Wind hold.*report issue/s);
     assert.match(await namedOperation.innerText(),/Next update 1:30 PM PT.*not a confirmed opening.*Patrol clearance/s);
     assert.match(await namedOperation.innerText(),/Alternate laps unverified/);
     assert.equal(await hold.locator('button.watch-extra').count(),1);
     await measure('w07-named-operation-update');tracked.add('W07-named-operation-update');
     await go('lifts');
    }
    if(mode==='rich'&&p==='weather'&&width===402){
     const ski=page.locator('#wxSkiDayBody');
     const disclosure=ski.getByText('Surface outlook · forecast inference',{exact:true}).first();
     await disclosure.waitFor({state:'visible',timeout:7000});
     await ski.getByText(/Last known forecast · not used to choose a date/).first().waitFor({state:'detached',timeout:7000});
     await disclosure.click();
     const detail=disclosure.locator('..');
     await detail.getByText('Morning · 8–11 AM PT',{exact:true}).waitFor({state:'visible',timeout:7000});
     const body=await detail.innerText();
     assert.match(body,/Morning · 8–11 AM PT.*28°F.*Midday · 11 AM–2 PM PT.*35°F.*Afternoon · 2–4 PM PT.*40°F/s);
     assert.match(body,/No measured snow-surface temperature, moisture, crust, grooming time or aspect-specific softening/);
     assert.match(body,/Liquid precipitation forecast.*wet snow possible/);
     await measure('w14-surface-outlook');tracked.add('W14-surface-outlook');
     await disclosure.click();
    }
    if(mode==='rich'&&['overview','weather'].includes(p)){
     const panel=page.locator(p==='overview'?'#todayChanges':'#wxChanges');
     if(p==='weather'){const disclosure=panel.locator('..');if(!await disclosure.evaluate(e=>e.open))await disclosure.locator(':scope > summary').click();}
     const summary=panel.getByText('Which road reports are incomplete?',{exact:true});
     await summary.waitFor({state:'visible',timeout:10000});
     if(!await summary.locator('..').evaluate(e=>e.open))await summary.click();
     const nvSource=panel.locator('summary').filter({hasText:'Nevada 511 background source checks'});
     await nvSource.waitFor({state:'visible'});
     if(!await nvSource.locator('..').evaluate(e=>e.open))await nvSource.click();
     const source=await nvSource.locator('..').innerText();
     assert.match(source,/HTTP 403.*Retry not before/s);
     assert.match(source,/0 of 5 listed segments had current observations.*2 retained prior records/);
     assert.match(source,/0 public list requests during this source check/);
     await measure(p+'-nevada-background-expanded');
     tracked.add('nevada-background-source-diagnostics');
    }
    if(p==='weather/forecast'){
     const area=page.locator('#wxReportArea'),layout=page.locator('#wxReportLayout');
     await area.selectOption('all');await layout.selectOption('cards');
     assert.equal(await page.locator('.wx-scorecard tbody tr').count(),6);
     if(mode==='rich'){
      try{await page.locator('.wx-scorecard').getByText('9,193 ft forecast elevation',{exact:true}).waitFor({state:'visible',timeout:7000})}
      catch{console.error('FIXTURE GRID',label,(await page.locator('.wx-scorecard').innerText()).slice(0,1200),JSON.stringify(requests));failures.push({case:label,error:'Synthetic NWS grid not rendered'})}
     }
     if(mode==='rich'){
      const expansion=page.locator('.wx-original-warning').filter({hasText:'Kirkwood'});
      await expansion.locator('summary').waitFor({state:'visible'});await expansion.locator('summary').click();
      assert.match(await expansion.innerText(),/Earlier area-expansion outlook/);
      assert.match(await expansion.innerText(),/not the event’s original NEW bulletin/);
      assert.equal(await expansion.getByRole('link',{name:'Official NWS area-expansion bulletin'}).count(),1);
      await measure('forecast-area-expansion-expanded');tracked.add('forecast-area-expansion');
     }
     await measure('forecast-cards');
     const archived=page.locator('details.wx-shared-disclosure').filter({hasText:'Historical NOAA archive'});
     await archived.locator(':scope > summary').click();
     const cycles=archived.locator('details');assert.equal(await cycles.count(),2);
     for(let i=0;i<2;i++)await cycles.nth(i).locator('summary').click();
     assert.equal(await archived.locator('[data-ndfd-resort]').count(),12);
     assert.equal(await archived.locator('[data-ndfd-resort="heavenly"]').count(),2);
     assert.equal(await archived.getByText('Operational-test product',{exact:false}).count()>=2,true);
     assert.equal(await archived.locator('.wx-value').count(),0);
     await measure('forecast-historical-expanded');
     if(width===402&&mode==='rich')await page.screenshot({path:join(out,'forecast-historical-402.png'),fullPage:false});
     await area.selectOption('heavenly');
     assert.equal(await page.locator('.wx-scorecard tbody tr').count(),1);
     assert.equal(await page.locator('#wxTable [data-ndfd-resort]').count(),2);
     await area.selectOption('all');await layout.selectOption('table');
     assert.equal(await page.locator('.wx-comparison .wx-scorecard tbody tr').count(),6);
     await measure('forecast-comparison');
     await layout.selectOption('cards');
     tracked.add('historical-filter-and-layout');
    }else{
     await measure(p);
     if(mode==='rich'&&p==='roads'){
      if(width===402){
       const card=page.locator('#localPlows .category-report').filter({hasText:'Unincorporated Placer County / North Lake Tahoe, CA'});
       await card.waitFor({state:'visible',timeout:7000});
       assert.match(await card.innerText(),/County-maintained local roads only, not incorporated cities or state highways/);
       assert.match(await card.innerText(),/current routes, pavement and clearance unverified by Ridgepop/);
       assert.equal(await card.getByRole('link',{name:'Official Find My Plow map information'}).getAttribute('href'),'https://www.placer.ca.gov/11208/Find-My-Plow');
       await measure('placer-local-plow-source');tracked.add('placer-local-plow-source');
       const reno=page.locator('#localPlows .category-report').filter({hasText:'Reno, NV'}),carson=page.locator('#localPlows .category-report').filter({hasText:'Carson City, NV'});
       assert.match(await reno.innerText(),/not NDOT highways, Washoe County or Sparks/);
       assert.equal(await reno.getByRole('link',{name:'Official snowplow coverage map and priorities'}).getAttribute('href'),'https://www.reno.gov/government/departments/maintenance-operations/snow-ice-control.php');
       assert.match(await carson.innerText(),/dashboard data could not be independently read/);
       assert.equal(await carson.getByRole('link',{name:'Official Public Works winter information'}).getAttribute('href'),'https://www.carsoncity.gov/government/departments-g-z/public-works');
       await measure('reno-carson-local-plow-sources');tracked.add('reno-carson-local-plow-sources');

      }
      const incidents=page.locator('#mountainIncidents');
      await incidents.getByText('Additional QuickMap reports',{exact:true}).waitFor({state:'visible',timeout:10000});
      assert.match(await incidents.innerText(),/Donner Summit/);
      assert.doesNotMatch(await incidents.innerText(),/I80 W \/ Fairfield/);
      assert.match(await incidents.innerText(),/Lane impact, clearance and completeness are unknown/);
      const nv=page.locator('#roadScopeGrid [data-nv-detail="SR-431"]');
      await nv.getByText(/Full directional report/).waitFor({state:'visible'});
      await page.locator('#nvDetail-SR-431').getByText(/Mt\. Rose \(Mile Marker 10\)/).first().waitFor({state:'attached',timeout:10000});
      await nv.click();
      assert.equal(await page.locator('#nvSegments-SR-431').evaluate(el=>el.open),true);
      assert.match(await page.locator('#nvDetail-SR-431').innerText(),/Mt\. Rose \(Mile Marker 10\)/);
      assert.match(await page.locator('#nvDetail-SR-431').innerText(),/Chains Required/i);
      await measure('roads-nevada-expanded');
      tracked.add('road-candidate-and-nevada-disclosure');
     }
     if(mode==='rich'&&p==='plan'){
      await page.locator('#stormRouteCard > summary').click();
      const rows=page.locator('#stormDirectionRoads');
      await page.waitForFunction(()=>document.querySelector('#stormDirectionRoads')?.textContent.includes('Traffic is being held at Colfax')||document.querySelector('#stormDirectionRoads')?.textContent.includes('QuickMap listing · dispatch unconfirmed'),{},{timeout:10000});
      await page.locator('#stormJourneys [data-storm-journey="north"][data-journey-direction="east"]').waitFor({state:'visible'});
      const expand=async()=>{for(const detail of await rows.locator(':scope > details.storm-trip-row').all())if(!await detail.evaluate(e=>e.open))await detail.locator(':scope > summary').click()};
      for(const [area,dir,expect,exclude] of [
       ['north','east','I80 E / Donner Summit','I80 W / Fairfield'],
       ['north','west','I80 W / Fairfield','I80 E / Donner Summit'],
       ['south','east','US50 E / Echo Summit','I80 E / Donner Summit'],
       ['south','west',null,'US50 E / Echo Summit']
      ]){
       await page.locator('#stormJourneys [data-storm-journey="'+area+'"][data-journey-direction="'+dir+'"]').click();
       await expand();
       const maps=await rows.locator('.journey-map-only').allTextContents(),joined=maps.join(' ');
       if(expect)assert.ok(joined.includes(expect),JSON.stringify({area,dir,joined}));
       assert.ok(!joined.includes(exclude),JSON.stringify({area,dir,joined}));
       assert.match(await rows.innerText(),/CHP coverage incomplete/);
       if(area==='north'&&dir==='east'){
        assert.match(await rows.innerText(),/Traffic is being held at Colfax/);
        assert.doesNotMatch(await rows.innerText(),/Chains are required at Gold Run/);
       }
       if(area==='north'&&dir==='west'){
        assert.match(await rows.innerText(),/Chains are required at Gold Run/);
        assert.doesNotMatch(await rows.innerText(),/Traffic is being held at Colfax/);
       }
       await measure('plan-'+area+'-'+dir+'-expanded');
      }
      await page.locator('#stormOrigin').selectOption('Vallejo');await page.locator('#stormDestination').selectOption('Fairfield');await expand();
      assert.doesNotMatch(await rows.innerText(),/I80 E \/ Donner Summit/);
      await page.locator('#stormSwap').click();await expand();
      assert.match(await rows.innerText(),/I80 W \/ Fairfield/);
      await measure('plan-local-pair-reversed');
      tracked.add('directional-road-evidence');
      if(width===402){
       // W02 explicit local draft controls: no server writes or permission prompts.
       const originInput=page.locator('[data-trip-input="origin"]'),arrival=page.locator('[data-trip-input="arrival"]'),terrain=page.locator('[data-trip-input="terrain"]'),routePreference=page.locator('[data-trip-input="routePreference"]');
       await originInput.fill('Vallejo, CA');await terrain.selectOption('groomed');await routePreference.selectOption('flat');await arrival.fill('08:30');
       const draft=page.locator('[data-refresh-anchor="trip-draft"]');await draft.locator('summary').click();await draft.locator('[data-save-plan]').click();
       await terrain.selectOption('powder');await routePreference.selectOption('');await originInput.fill('Reno, NV');await draft.locator('[data-load-plan]').click();
       assert.equal(await originInput.inputValue(),'Vallejo, CA');assert.equal(await terrain.inputValue(),'groomed');assert.equal(await routePreference.inputValue(),'flat');assert.equal(await arrival.inputValue(),'08:30');
       const named=page.locator('[data-check-road="terrain-candidates"]');await named.locator('summary').click();assert.match(await named.innerText(),/No route is confirmed flat-free/);await measure('plan-W06-unverified-snowboard-exit');tracked.add('W06-route-preference-and-disclosure');
       // W13 isolated selected historical lift publications, not resort access.
       await page.locator('[data-trip-input="area"]').selectOption('heavenly');
       const opportunity=page.locator('[data-refresh-anchor="trip-opportunity"]');
       await opportunity.locator(':scope > summary').click();
       const daily=opportunity.locator('details.lift-source-note').first();
       await daily.locator('summary').click();
       assert.match(await daily.innerText(),/3\/8 dates/);assert.match(await daily.innerText(),/Dec 26 · No qualified sample/);
       assert.match(await daily.innerText(),/Dec 31 · 0 Open · 1 closed\/hold/);
       assert.match(await opportunity.innerText(),/Snowfall since last verified zone access: Not established/);
       await measure('plan-W13-daily-lift-history-402');tracked.add('W13-hourly-archive-disclosure');

       await draft.locator('[data-clear-plan]').click();assert.equal(await draft.locator('[data-load-plan]').count(),0);
       await measure('plan-draft-local-save-load-clear');tracked.add('W02-local-draft-controls');
       // Real Chromium network-state transition. No POST or external requests.
       await page.locator('#stormJourneys [data-storm-journey="north"][data-journey-direction="east"]').click();
       await expand();
       await page.locator('#stormHorizon').selectOption('24');
       await page.locator('#stormDuration').fill('240');
       const run=page.locator('#stormRouteRun'),result=page.locator('#stormRouteResult');
       await run.click();
       await result.getByText('Weather-only daylight departure windows (PT)',{exact:true}).waitFor({state:'visible',timeout:10000});
       await expand();
       assert.match(await rows.innerText(),/Active full highway closure/);
       assert.match(await rows.innerText(),/48 min \(reported/);
       qaOffline=true;await context.setOffline(true);
       await page.waitForFunction(()=>navigator.onLine===false&&document.querySelector('#networkStatus')?.textContent.includes('Offline.'),{},{timeout:10000});
       await expand();
       assert.match(await rows.innerText(),/last known road evidence/i);
       assert.match(await rows.innerText(),/Prior \/ unverified · Eastbound: Traffic is being held at Colfax/);
       assert.match(await rows.innerText(),/Stale · status unknown/);
       assert.doesNotMatch(await rows.innerText(),/Active full highway closure|48 min \(reported|current road evidence/i);
       assert.match(await result.innerText(),/unavailable while offline or reconnecting/);
       assert.equal(await page.locator('#stormDuration').inputValue(),'240');
       assert.equal(await page.locator('#stormOrigin').inputValue(),'Vallejo');
       assert.match(await page.locator('#stormDurationStatus').innerText(),/Your estimate for this direction/);
       await run.click();assert.match(await result.innerText(),/unavailable while offline or reconnecting/);
       await measure('plan-offline-last-known');
       await go('lifts/heavenly');
       assert.match(await page.locator('#liftSummary').innerText(),/Last known lift and terrain listing; current status unverified/);
       assert.match(await page.locator('#liftList').innerText(),/Prior listing · current status unverified/);
       assert.match(await page.locator('#liftList').innerText(),/Prior: On hold/);
       await measure('W08-W12-lifts-offline');
       await go('resort/heavenly');
       assert.match(await page.locator('#snowReports').textContent(),/last known reports; current conditions unverified/);
       assert.match(await page.locator('#mountainLiveOps').textContent(),/Last known lift and terrain listing; current status unverified/);
       await measure('W08-W12-mountains-offline');
       // Across pages, cached restrictions remain readable but never count as
       // currently verified, even before their source-age window would expire.
       await go('overview');
       const banner=page.locator('#statusBanner');
       assert.match(await banner.innerText(),/Last known road reports · Current status unverified/);
       assert.doesNotMatch(await banner.innerText(),/\d+ of 12 core routes with recent restriction or incident reports/);
       const mapToggle=page.locator('#mapTrafficToggle');
       if(await mapToggle.getAttribute('aria-pressed')!=='true')await mapToggle.click();
       const mapTraffic=page.locator('#mapTrafficList');
       await mapTraffic.getByText(/Last known traffic listings/).waitFor({state:'visible'});
       assert.match(await mapTraffic.innerText(),/California incidents · status unknown/);
       assert.match(await mapTraffic.innerText(),/Last known · current status unknown/);
       assert.match(await page.locator('#mapNevadaConditions').textContent(),/Last known Nevada 511 segments/);
       await measure('overview-offline-last-known');
       await go('roads');
       const scope=page.locator('#roadScopeGrid');
       assert.match(await scope.innerText(),/Current status unverified/i);
       const checkpoints=page.locator('#chainPoints');
       assert.match(await checkpoints.innerText(),/Last known checkpoints/);
       assert.match(await checkpoints.innerText(),/0 fresh non-clear point reports/);
       const priorPoints=checkpoints.locator('#chainPrior-80, #chainPrior-I-80').first();
       if(!await priorPoints.evaluate(e=>e.open))await priorPoints.locator('summary').click();
       assert.match(await priorPoints.innerText(),/Current status unverified · last listed R-2/);
       assert.match(await page.locator('#nevadaRoads').innerText(),/Last known Nevada 511 reports/);
       const incidents=page.locator('#mountainIncidents');
       assert.match(await incidents.innerText(),/Last known CHP reports/);
       assert.match(await incidents.innerText(),/previously reported incident · status unknown/);
       assert.match(await incidents.innerText(),/Last known listing · current status unverified/);
       await scope.locator('[data-road="80"]').first().click();
       const modal=page.locator('#modalBody');
       await modal.getByText('Last known road report',{exact:true}).waitFor({state:'visible'});
       assert.match(await modal.innerText(),/Colfax/);
       assert.match(await modal.innerText(),/Current status unverified/i);
       await measure('road-modal-offline-last-known');
       await page.locator('#closeModal').click();
       await measure('roads-offline-last-known');
       await go('plan');
       if(!await page.locator('#stormRouteCard').evaluate(e=>e.open))await page.locator('#stormRouteCard > summary').click();
       assert.equal(await page.locator('#stormDuration').inputValue(),'240');
       assert.equal(await page.locator('#stormOrigin').inputValue(),'Vallejo');
       let release;resumeGate=new Promise(resolve=>{release=resolve});
       qaOffline=false;
       try{
        await context.setOffline(false);
        await page.waitForFunction(()=>navigator.onLine===true&&document.querySelector('#networkStatus')?.textContent.includes('Reconnected. Checking'),{},{timeout:10000});
        assert.match(await rows.innerText(),/last known road evidence/i);
        await run.click();assert.match(await result.innerText(),/unavailable while offline or reconnecting/);
        assert.match(await page.locator('#liftSummary').textContent(),/Last known lift and terrain listing; current status unverified/);
        assert.match(await page.locator('#snowReports').textContent(),/last known reports; current conditions unverified/);
        await measure('plan-reconnect-pending');
       }finally{resumeGate=null;release()}
       await result.getByText(/Connection restored. Compare departures again/).waitFor({state:'visible',timeout:15000});
       await expand();
       assert.match(await rows.innerText(),/current road evidence/i);
       assert.match(await rows.innerText(),/Active full highway closure/);
       assert.match(await rows.innerText(),/48 min \(reported/);
       assert.equal(await page.locator('#stormDuration').inputValue(),'240');
       assert.doesNotMatch(await result.innerText(),/Weather-only daylight departure windows/);
       assert.doesNotMatch(await page.locator('#liftSummary').textContent(),/Connection offline or refresh pending/);
       assert.doesNotMatch(await page.locator('#snowReports').textContent(),/Connection offline or refresh pending/);
       await measure('plan-reconnect-fresh-check');
       await go('roads');
       assert.doesNotMatch(await page.locator('#chainPoints').innerText(),/Last known checkpoints/);
       assert.doesNotMatch(await page.locator('#mountainIncidents').innerText(),/Last known CHP reports/);
       await measure('roads-reconnect-fresh-check');
       tracked.add('offline-reconnect-road-and-window-gate');
       tracked.add('offline-overview-road-map-and-modal');
       tracked.add('W08-W12-offline-reconnect-mountain-and-watch-gate');
      }
     }
     if(mode==='rich'&&p==='history'){
      await page.waitForFunction(()=>document.querySelector('#monitorHealth')?.textContent.includes('Check in progress since'),{},{timeout:10000});
      await page.locator('#historyEvents').getByText(/Traffic is being held at Colfax/).first().waitFor({state:'visible',timeout:10000});
      assert.match(await page.locator('#historyEvents').innerText(),/Observed \/ captured/);
      assert.match(await page.locator('#historyEvents').innerText(),/Published by source/);
      assert.match(await page.locator('#monitorHealth').innerText(),/Partial source coverage/);
      await measure('history-populated');
      tracked.add('history-clock-and-partial-receipt');
     }
     if(mode==='rich'&&p==='alerts'){
      await page.waitForFunction(()=>document.querySelector('#emailServiceNotice')?.textContent.includes('New check in progress'),{},{timeout:10000});
      assert.match(await page.locator('#emailServiceNotice').innerText(),/partial source coverage/i);
      assert.match(await page.locator('#emailServiceNotice').innerText(),/No alert does not mean no change/);
      await measure('alerts-partial-receipt');
      tracked.add('alert-status-read-only');
     }
     if(p==='cameras'){
      await page.locator('[data-camera-page="nevada"]').click();
      await page.locator('#nevadaCameraPanel').waitFor({state:'visible'});
      await measure('cameras-nevada');
      await page.locator('[data-camera-page="resort"]').click();
      await page.locator('#resortCameraPanel').waitFor({state:'visible'});
      await measure('cameras-resort');
      await page.locator('[data-camera-page="road"]').click();
     }
     if(width===402&&mode==='rich'&&['overview','weather','plan','roads','mountains','lifts','sources'].includes(p))await page.screenshot({path:join(out,p+'.png')});
    }
   }
  }catch(e){failures.push({case:label,error:e.message});console.error('CASE FAILURE',label,e.message);try{await page.screenshot({path:join(out,'failure-'+label.replaceAll('/','-')+'.png')})}catch{}}
  finally{await context.close()}
 }
}finally{await browser.close();await writeFile(join(out,'results.json'),JSON.stringify({results,failures,errors,requests,checks:[...tracked]},null,2));}
assert.equal(errors.length,0,JSON.stringify(errors));
assert.equal(failures.length,0,JSON.stringify(failures));
assert.ok(results.length>=60,'Expected multi-page and multi-viewport coverage');
for(const check of ['placer-local-plow-source','W07-named-operation-update','W14-surface-outlook','W10-sampled-day-coverage','historical-filter-and-layout','nevada-background-source-diagnostics','road-candidate-and-nevada-disclosure','directional-road-evidence','history-clock-and-partial-receipt','alert-status-read-only','offline-reconnect-road-and-window-gate','offline-overview-road-map-and-modal'])assert.ok(tracked.has(check),check);
console.log('PASS',results.length,'real Chromium viewport checks; isolated synthetic/unknown inputs only');
