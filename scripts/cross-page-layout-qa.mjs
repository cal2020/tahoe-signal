// Real Chromium layout regression using exact built Worker HTML and isolated,
// synthetic read-only fixtures. No deployed app, real account or alert service.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {stormWindows} from '../worker/storms.js';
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
 const props={elevation:{unitCode:'wmoUnit:m',value:gridElevationFt*0.3048},updateTime:issue,snowfallAmount:{uom:'wmoUnit:in',values:Array.from({length:32},(_,n)=>({validTime:new Date(Date.parse(start)+21600000*n).toISOString()+'/PT6H',value:2+i/2}))}};
 return {id,band,office:'REV',x,y,gridElevationFt,source,issuedAt:issue,event,events:[{event}],...stormWindows(props,event,Date.parse(now))};
})});
const snow={retrievedAt:now,reports:ids.map((id,i)=>id==='alpine'?{id,unavailable:true,stations:[]}:{id,issuedAt:id==='heavenly'?'2026-12-31T14:44:00Z':now,observedAt:now,source:'https://example.invalid/synthetic-snow-report',stations:[{name:'Synthetic upper-mountain reporting stake · test only',elevationFt:8000+i*100,overnight:i*2,last24:i*3,last48:i*4,storm:i*5,base:44+i,summit:60+i}]})};
const lifts={retrievedAt:now,reports:ids.map((id,i)=>({id,source:'https://example.invalid/synthetic-operations',issuedAt:now,observedAt:now,hours:'9 AM - 4 PM',lifts:[{name:'Synthetic summit chairlift',status:'Hold',rawStatus:'Wind hold'},{name:'Synthetic base chairlift',status:'Scheduled'}],terrain:{open:0,total:14+i}}))};
const fixture={'/api/snow':snow,'/api/lift-terrain':lifts,'/api/storm-brief':report('upper'),'/api/storm-base':report('base'),'/api/storm-mid':report('mid')};
const pages=['overview','weather','weather/forecast','weather/sequence','plan','roads','mountains','lifts','cameras','history','alerts','sources','blog','more','resort/heavenly','lifts/rose'];
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--disable-dev-shm-usage']});
const results=[],failures=[],errors=[],requests={};
const tracked=new Set();
const record=(name,data)=>{results.push({name,...data});console.log('LAYOUT',name,JSON.stringify(data));};
try{
 for(const [width,mode] of [[320,'rich'],[375,'rich'],[402,'rich'],[440,'rich'],[760,'rich'],[1280,'rich'],[320,'unavailable'],[402,'unavailable'],[1280,'unavailable']]){
  const context=await browser.newContext({viewport:{width,height:width>760?900:874},deviceScaleFactor:1,hasTouch:width<=760,isMobile:width<=760,timezoneId:'America/Los_Angeles',locale:'en-US',serviceWorkers:'block',reducedMotion:'reduce'});
  const page=await context.newPage();
  let label=width+'-'+mode;
  page.on('pageerror',e=>{errors.push({case:label,error:e.message});console.error('PAGE ERROR',label,e.message);});
  await page.clock.setFixedTime(new Date(now));
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin)return route.abort();
   requests[url.pathname]=(requests[url.pathname]||0)+1;
   if(req.method()!=='GET')return route.fulfill({status:403,body:'Read-only local QA'});
   if(url.pathname==='/')return route.fulfill({status:200,headers,body:html});
   const pathname=url.pathname.replace(/^\/tahoe(?=\/|$)/,'');
   if(pathname.startsWith('/api/')){
    const body=mode==='rich'?fixture[pathname]:null;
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
    if(p==='weather/forecast'){
     const area=page.locator('#wxReportArea'),layout=page.locator('#wxReportLayout');
     await area.selectOption('all');await layout.selectOption('cards');
     assert.equal(await page.locator('.wx-scorecard tbody tr').count(),6);
     if(mode==='rich'){
      try{await page.locator('.wx-scorecard').getByText('9,193 ft forecast elevation',{exact:true}).waitFor({state:'visible',timeout:7000})}
      catch{console.error('FIXTURE GRID',label,(await page.locator('.wx-scorecard').innerText()).slice(0,1200),JSON.stringify(requests));failures.push({case:label,error:'Synthetic NWS grid not rendered'})}
     }
     await measure('forecast-cards');
     const archived=page.locator('details.wx-shared-disclosure').filter({hasText:'Historical NOAA forecasts'});
     await archived.locator(':scope > summary').click();
     const cycles=archived.locator('details');assert.equal(await cycles.count(),2);
     for(let i=0;i<2;i++)await cycles.nth(i).locator('summary').click();
     assert.equal(await archived.locator('[data-ndfd-resort]').count(),12);
     assert.equal(await archived.locator('[data-ndfd-resort="heavenly"]').count(),2);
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
assert.ok(tracked.has('historical-filter-and-layout'));
console.log('PASS',results.length,'real Chromium viewport checks; isolated synthetic/unknown inputs only');
