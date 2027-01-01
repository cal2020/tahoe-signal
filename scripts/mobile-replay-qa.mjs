// Optional isolated browser regression test against the 2026-12-30 audit capture.
// Replay clock comes from the captured CHP retrieval timestamp so the audit can be repeated later.
// Usage: PLAYWRIGHT_MODULE=playwright CHROMIUM_EXECUTABLE_PATH=/path/to/chromium
//   node scripts/mobile-replay-qa.mjs /path/to/capture /path/to/output [candidate.html]
// Never contacts real alert services or user accounts. All non-GET and external requests blocked.
import { strict as assert } from 'node:assert';
import fs from 'node:fs/promises';
import path from 'node:path';
const [capture,output,htmlName='index.html']=process.argv.slice(2);
if(!capture||!output)throw Error('Supply captured public HTML/API directory and screenshot output directory');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}: {})});
const origin='http://127.0.0.1:4173',requests=[],errors=[],results=[];
const context=await browser.newContext({viewport:{width:402,height:874},deviceScaleFactor:1,hasTouch:true,isMobile:true,timezoneId:'America/Los_Angeles',locale:'en-US',geolocation:{latitude:38.1041,longitude:-122.2566,accuracy:20},permissions:['geolocation'],serviceWorkers:'block'});
const page=await context.newPage();
// Playwright geolocation uses the host wall clock; align only its simulated
// callback timestamp with the replay clock so old captures remain reproducible.
await page.addInitScript(()=>{
 const gps=navigator.geolocation,original=gps.getCurrentPosition.bind(gps);
 gps.getCurrentPosition=(ok,fail,options)=>original(position=>ok({coords:position.coords,timestamp:Date.now()}),fail,options);
});
let changed=false,changedReads=0,changeStamp;
page.on('pageerror',e=>errors.push(e.message));
await context.route('**/*',async route=>{
 const req=route.request(),url=new URL(req.url());
 if(url.origin!==origin)return route.abort();
 if(req.method()!=='GET'){requests.push({path:url.pathname,method:req.method(),blocked:true});return route.fulfill({status:403,body:'Read-only local QA'});}
 const pathname=url.pathname.replace(/^\/tahoe(?=\/|$)/,'');
 if(pathname.startsWith('/api/')){
  requests.push({path:pathname,changed});
  try{
   let body=await fs.readFile(path.join(capture,pathname+'.json'),'utf8');
   if(changed&&pathname==='/api/incidents'){
    const data=JSON.parse(body);data.retrievedAt=changeStamp;
    // A deliberate synthetic edit to an existing fixture, not a real incident report.
    const item=data.incidents?.find(i=>i.road==='80');if(item){item.location+=' · QA changed';changedReads++}
    body=JSON.stringify(data);
   }
   return route.fulfill({contentType:'application/json',body});
  }catch{return route.fulfill({status:503,contentType:'application/json',body:'{"error":"QA fixture unavailable"}'});}
 }
 if(pathname==='/'||pathname==='')return route.fulfill({contentType:'text/html',body:await fs.readFile(path.join(capture,htmlName),'utf8')});
 return route.fulfill({status:404,body:'Not captured'});
});
const take=async name=>{await page.screenshot({path:path.join(output,name+'.jpg'),type:'jpeg',quality:90})};
const measure=async name=>{
 const v=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,scrollY:Math.round(scrollY),focus:document.activeElement?.getAttribute('data-trip-input'),date:document.querySelector('[data-trip-input="date"]')?.value,incidentHeading:Math.round(document.querySelector('#returnIncidents h2')?.getBoundingClientRect().top||0),docHeight:document.documentElement.scrollHeight,planBottom:Math.round(document.querySelector('#tripBriefResults')?.getBoundingClientRect().bottom||0),headerBottom:Math.round(document.querySelector('.global-location-bar')?.getBoundingClientRect().bottom||0)}));
 assert.ok(v.scrollWidth<=v.width+1,name+' horizontally overflows');
 results.push({name,...v});return v;
};
const go=async hash=>{await page.evaluate(hash=>location.hash=hash,hash);await page.waitForFunction(h=>document.querySelector('#view-'+h)?.getBoundingClientRect().height>0,hash);};
try{
 const now=Date.parse(JSON.parse(await fs.readFile(path.join(capture,'api/incidents.json'),'utf8')).retrievedAt)+60000;
 assert.ok(Number.isFinite(now),'captured incident retrieval time missing');await page.clock.install({time:new Date(now)});
 await page.goto(origin+'/tahoe/#overview',{waitUntil:'domcontentloaded'});
 await page.locator('#todaySkiDay').getByText('Closed today · 6/6 resorts',{exact:true}).waitFor({timeout:15000});
 await page.locator('#localUsePosition').tap();
 await page.getByText('Near Vallejo · Outside Tahoe coverage. Reports are for Tahoe, not your location.',{exact:true}).waitFor({timeout:10000});
 assert.match(await page.locator('#globalLocationReceipt').innerText(),/Location updated.*Near Vallejo/s);
 await measure('GPS receipt and current closure');await take('mobile-location');
 await go('roads');
 await page.locator('#roadScopeGrid').getByText('R-2 at 24 checkpoints',{exact:false}).first().waitFor({timeout:10000});
 const nv=page.locator('#roadScopeGrid button').filter({hasText:'I-80 · NV'});
 assert.equal(await page.locator('#nvSegments-I-80').evaluate(e=>e.open),false);
 await nv.tap();await page.locator('#nvSegments-I-80').getByText('Not reported — current condition unknown').first().waitFor({timeout:10000});
 assert.equal(await page.locator('#nvSegments-I-80').evaluate(e=>e.open),true);
 await measure('Nevada named unknown segment');await take('mobile-nevada');
 await go('plan');
 await page.locator('[data-trip-input="origin"]').waitFor();
 assert.equal(await page.locator('[data-trip-input="origin"]').inputValue(),'Vallejo');
 await page.locator('[data-trip-input="area"]').selectOption('northstar');
 await page.locator('[data-trip-input="base"]').selectOption('village');
 const date=page.locator('[data-trip-input="date"]');
 await date.fill('2026-12-31');
 await page.locator('[data-castle-peak]').tap();
 const target=await page.locator('[data-trip-input="parkingTarget"]').inputValue();
 assert.match(target,/Castle Peak Lots, 200 Northstar Dr/);
 const outbound=new URL(await page.locator('[data-trip-directions]').getAttribute('href')),back=new URL(await page.locator('[data-trip-return-directions]').getAttribute('href'));
 assert.equal(outbound.searchParams.get('destination'),target);assert.equal(back.searchParams.get('origin'),target);
 await page.getByText(/Castle Peak shuttle cutoff is not confirmed/).waitFor();
 await measure('Northstar holiday return');await take('mobile-castle-peak');
 const panel=page.locator('#returnIncidents');
 assert.match(await panel.innerText(),/Trip incidents · California/);
 assert.match(await panel.innerText(),/Selected approach: I-80 · SR-267/);
 assert.match(await panel.innerText(),/Both directions/);
 assert.match(await panel.innerText(),/Eastbound/);
 assert.doesNotMatch(await panel.innerText(),/US-50 · Eastbound/);
 await date.focus();
 await panel.locator('h2').evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
 // Allow the actual scroll layout to settle in the local browser before measuring.
 await page.clock.runFor(300);
 const before=await measure('Before changed feed');
 assert.equal(before.focus,'date');
 await take('mobile-trip-incidents-before');
 changed=true;changeStamp=new Date(now+300000).toISOString();
 // Advance the real production five-minute timer once. Only the captured test fixture changes.
 await page.clock.fastForward(300000);
 await panel.getByText(/QA changed/).waitFor({timeout:15000});
 assert.ok(changedReads>0,'a new incident response was actually returned');
 await page.clock.runFor(1000);const after=await measure('After changed feed');await take('mobile-trip-incidents-after');
 assert.equal(after.focus,'date');assert.equal(after.date,before.date);
 assert.ok(Math.abs(after.incidentHeading-before.incidentHeading)<=12,'visible incident heading moved '+Math.abs(after.incidentHeading-before.incidentHeading)+' pixels');
 // Validate layout at smaller and larger iPhone-sized viewports, without pretending this is physical Safari.
 for(const width of [375,440]){
  await page.setViewportSize({width,height:874});
  await measure('Layout '+width+'px');
 }
 // Exercise the actual generated storm scorecard on narrow screens, including
 // the smallest supported handset width. Every resort card must retain full
 // measured and later-storm rows, while comparable forecast values stay paired.
 await page.evaluate(()=>location.hash='weather/forecast');
 await page.locator('.wx-scorecard tbody tr').first().waitFor();
 for(const width of [320,375,402,440,760]){
  await page.setViewportSize({width,height:874});
  const layout=await page.locator('.wx-scorecard tbody tr').evaluateAll(rows=>rows.map(row=>{
   const cell=label=>row.querySelector('td[data-label="'+label+'"]').getBoundingClientRect();
   const info=r=>({x:r.x,y:r.y,right:r.right,width:r.width});
   return Object.fromEntries(['Original full storm','Expected so far (original)','Measured storm','Remaining forecast','Next 24h','Days 3–7','NWS ranges by period'].map(label=>[label,info(cell(label))]));
  }));
  assert.equal(layout.length,6);
  const eq=(a,b)=>Math.abs(a-b)<=2;
  for(const card of layout){
   const original=card['Original full storm'],expected=card['Expected so far (original)'],measured=card['Measured storm'],remaining=card['Remaining forecast'],next=card['Next 24h'],later=card['Days 3–7'],sources=card['NWS ranges by period'];
   assert.ok(eq(original.y,expected.y),'original forecasts must be paired at '+width);
   assert.ok(eq(remaining.y,next.y),'current forecasts must be paired at '+width);
   assert.ok(eq(measured.x,sources.x)&&eq(measured.right,sources.right),'measured evidence must span both columns at '+width);
   assert.ok(eq(later.x,sources.x)&&eq(later.right,sources.right),'later storms must span both columns at '+width);
   assert.ok(measured.y>original.y&&remaining.y>measured.y&&later.y>remaining.y,'unexpected reading order at '+width);
  }
  await measure('Storm scorecard '+width+'px');
  if(width===402)await take('mobile-storm-scorecard');
 }
 assert.deepEqual(errors,[]);
 assert.equal(requests.filter(r=>r.blocked).length,0,'unexpected real-write attempt');
 console.log('PASS: mobile replay, changed feed reads:',changedReads,JSON.stringify(results,null,2));
}catch(e){console.error(e);process.exitCode=1;}
finally{
 await fs.writeFile(path.join(output,'mobile-replay-results.json'),JSON.stringify({results,requests,errors,changedReads,fixture:'Captured public data; GPS and incident change simulated'},null,2));
 await browser.close();
}
