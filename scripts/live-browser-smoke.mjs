// One read-only, fresh public Chromium session against the exact serving
// production build. This is desktop/narrow-viewport evidence, not a physical
// handset, Safari, installed app, direct publisher or road safety test.
import {readFileSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
export function liveBrowserRequestAllowed(url,method,origin=PUBLIC_ORIGIN){
 try{return ['GET','HEAD'].includes(method)&&new URL(url).origin===origin&&new URL(url).protocol==='https:'}catch{return false}
}
export function liveBrowserPageBuild(html){
 const matches=[...String(html||'').matchAll(/const ridgepopPageBuild="([a-f0-9]{12})";/g)];
 return matches.length===1?matches[0][1]:null;
}
export function liveBrowserLayoutOK(data,width){
 return data?.viewport===width&&data?.scrollWidth<=width+1&&data?.active===true;
}
// Broaden actual public layout checks beyond the three previously tested journeys.
// Every route is normal read-only navigation; no refresh, watch, submit or notify controls are activated.
export const PUBLIC_ADDITIONAL_LAYOUT_VIEWS=Object.freeze([
 {label:'today',route:'overview',view:'overview',anchor:'#todayShortcuts'},
 {label:'mountains-compare',route:'mountains',view:'mountains',anchor:'#mountainComparison .wx-head'},
 {label:'alpine-mountain',route:'resort/alpine',view:'mountains',anchor:'#mountainHeading',text:'Alpine Meadows'},
 {label:'olympic-valley-mountain',route:'resort/palisades',view:'mountains',anchor:'#mountainHeading',text:'Palisades Olympic Valley'},
 {label:'lifts',route:'lifts',view:'lifts',anchor:'#liftAreaTabs'},
 {label:'alpine-lifts',route:'lifts/alpine',view:'lifts',anchor:'#liftAreaHeading',text:'Alpine Meadows'},
 {label:'olympic-valley-lifts',route:'lifts/palisades',view:'lifts',anchor:'#liftAreaHeading',text:'Palisades Olympic Valley'},
 {label:'weather-measured',route:'weather',view:'weather',anchor:'#view-weather [data-wx-mode="measured"][aria-pressed="true"]'},
 {label:'weather-sequence',route:'weather/sequence',view:'weather',anchor:'#view-weather [data-wx-mode="sequence"][aria-pressed="true"]'},
 {label:'cameras',route:'cameras',view:'cameras',anchor:'#roadCameraPanel'},
 {label:'history',route:'history',view:'history',anchor:'#historyFilterTitle'},
 {label:'alerts',route:'alerts',view:'alerts',anchor:'#channelOverview'},
 {label:'sources',route:'sources',view:'sources',anchor:'#view-sources .view-title'},
 {label:'blog',route:'blog',view:'blog',anchor:'#blogHeading'},
 {label:'more',route:'more',view:'more',anchor:'#view-more .view-title'}
].map(Object.freeze));
export async function liveBrowserSmoke({origin=PUBLIC_ORIGIN,output,expectedBuild,chromium}={}){
 const evidence={scope:'Actual public app HTML and same-origin read-only API requests; real headless Chromium viewport checks, no direct publisher, physical device, notifications, signed-in account or source completeness proof.',expectedBuild,startedAt:new Date().toISOString(),status:'live-browser-smoke-incomplete',checks:[],issues:[],blocked:{crossOrigin:0,write:0},pageErrors:[],apiResponses:{}};
 let browser;
 try{
  evidence.stage='launch';browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:1280,height:900},locale:'en-US',timezoneId:'America/Los_Angeles',reducedMotion:'reduce',serviceWorkers:'block',permissions:[]});
  const page=await context.newPage();
  page.on('pageerror',e=>evidence.pageErrors.push(String(e.name||'PageError')));
  page.on('response',r=>{try{const u=new URL(r.url());if(u.origin===origin&&u.pathname.startsWith('/api/'))evidence.apiResponses[u.pathname]=r.status();}catch{}});
  await context.route('**/*',r=>{
   const request=r.request();
   if(liveBrowserRequestAllowed(request.url(),request.method(),origin))return r.continue();
   if(!['GET','HEAD'].includes(request.method()))evidence.blocked.write++;else evidence.blocked.crossOrigin++;
   return r.abort();
  });
  const version=async()=>page.evaluate(async()=>{try{const r=await fetch('/api/version',{cache:'no-store',credentials:'omit'}),j=await r.json();return r.ok&&r.headers.get('X-Ridgepop-Build')===j.build?j.build:null}catch{return null}});
  evidence.stage='open-public-app';const response=await page.goto(origin+'/#weather/forecast',{waitUntil:'domcontentloaded',timeout:30000});
  evidence.pageBuild=liveBrowserPageBuild(await response.text());evidence.httpStatus=response.status();
  evidence.before=await version();
  if(response.status()!==200||new URL(page.url()).origin!==origin||evidence.pageBuild!==expectedBuild||evidence.before!==expectedBuild)throw Error('exact-public-build-not-verified');
  const go=async(h,view)=>{await page.evaluate(hash=>{location.hash=hash},h);await page.locator('#view-'+view+'.active').waitFor({state:'visible',timeout:10000});};
  const measure=async(label,view,width,extras={})=>{
   const data=await page.evaluate(id=>({viewport:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,active:!!document.querySelector('#view-'+id+'.active')}),view);
   const valid=liveBrowserLayoutOK(data,width);evidence.checks.push({label,...data,...extras,valid});
   if(!valid)evidence.issues.push(label+'-layout-or-navigation');
   if(output)await page.screenshot({path:join(output,label+'.png'),animations:'disabled',timeout:10000});
  };
  const runStage=async(label,action)=>{evidence.stage=label;try{await action()}catch(error){evidence.issues.push(label+(error?.name==='TimeoutError'?'-timeout':'-navigation-or-layout-failed'))}};
  await runStage('weather-ski-comparison',async()=>{
  await page.setViewportSize({width:1280,height:900});await go('weather/forecast','weather');
  const ski=page.locator('#wxSkiDate');
  await ski.waitFor({state:'visible',timeout:18000});
  // The grid table is present during startup; its temporary 0/42 must not be mistaken for the settled outlook.
  await page.waitForFunction(()=>{const body=document.querySelector('#wxSkiDayBody');return body&&(body.querySelector('[data-refresh-anchor="ski-exclusion-summary"] summary')||body.innerText.includes('42 of 42 area-days qualify'))},{},{timeout:40000});
  const options=await ski.locator('option').count(),rows=await page.locator('.wx-ski-table tbody tr').count();
  const qualification=await page.locator('#wxSkiDayBody').innerText();
  const summary=await page.locator('#wxSkiDayBody [data-refresh-anchor="ski-exclusion-summary"] summary').count();
  if(options!==7||rows!==6||!qualification.includes('of 42 area-days qualify')||(!qualification.includes('42 of 42 area-days qualify')&&summary!==1))evidence.issues.push('ski-outlook-count-or-exclusion');
  const chosen=await ski.locator('option').last().getAttribute('value');await ski.selectOption(chosen);
  const retained=await ski.inputValue()===chosen&&await page.locator('.wx-ski-table tbody tr').count()===6;
  if(!retained)evidence.issues.push('ski-date-selection-not-retained');
  await page.locator('#wxSkiDays').scrollIntoViewIfNeeded();
  await measure('weather-desktop','weather',1280,{options,rows,retained,summary});
  await page.setViewportSize({width:390,height:844});await measure('weather-narrow','weather',390,{dateRetained:await ski.inputValue()===chosen});
  });
  await runStage('roads-source-coverage',async()=>{
  await page.setViewportSize({width:390,height:844});await go('roads','roads');
  await page.locator('#pavementEvidence').waitFor({state:'visible',timeout:10000});
  await page.locator('#nevadaRoads').waitFor({state:'visible',timeout:10000});
  await page.waitForFunction(()=>{const p=document.querySelector('#pavementEvidence')?.innerText||'',n=document.querySelector('#nevadaRoads')?.innerText||'';return p&&!p.includes('Open or refresh Road conditions to check surface readings')&&n&&!n.includes('Checking Nevada 511 road reports…')},{},{timeout:30000});
  const road=await page.locator('#view-roads').innerText();
  if(!road.includes('Unknown coverage does not establish a clear route'))evidence.issues.push('road-coverage-qualification-missing');
  await page.locator('#pavementEvidence').scrollIntoViewIfNeeded();
  await measure('roads-narrow','roads',390,{pavementTextLength:(await page.locator('#pavementEvidence').innerText()).length,nevadaTextLength:(await page.locator('#nevadaRoads').innerText()).length});
  await page.setViewportSize({width:1280,height:900});await measure('roads-desktop','roads',1280);
  });
  await runStage('plan-controls',async()=>{
  await page.setViewportSize({width:1280,height:900});await go('plan','plan');
  const draft=page.locator('[data-refresh-anchor="trip-draft"]');await draft.waitFor({state:'visible',timeout:10000});
  const preference=page.locator('[data-trip-input="terrain"]');await preference.waitFor({state:'visible',timeout:10000});
  const routePreference=page.locator('[data-trip-input="routePreference"]');await routePreference.waitFor({state:'visible',timeout:10000});
  const save=await draft.locator('[data-save-plan]').count(),choices=await preference.locator('option').count(),routeChoices=await routePreference.locator('option').count(),namedTerrain=await page.locator('[data-check-road="terrain-candidates"] summary').count();
  if(save!==1||choices!==5||routeChoices!==2||namedTerrain!==1)evidence.issues.push('trip-plan-controls-missing');
  await draft.scrollIntoViewIfNeeded();await measure('plan-desktop','plan',1280,{save,choices,routeChoices,namedTerrain});
  await page.setViewportSize({width:390,height:844});await measure('plan-narrow','plan',390);
  });
  // Separate failures so the remaining public pages still receive an actual check.
  for(const spec of PUBLIC_ADDITIONAL_LAYOUT_VIEWS){
   await runStage(spec.label,async()=>{
    await go(spec.route,spec.view);
    const anchor=page.locator(spec.anchor);await anchor.waitFor({state:'visible',timeout:6000});
    if(spec.text)await page.waitForFunction(({selector,text})=>document.querySelector(selector)?.innerText.includes(text),{selector:spec.anchor,text:spec.text},{timeout:6000});
    for(const [mode,width,height] of [['narrow',390,844],['desktop',1280,900]]){
     await page.setViewportSize({width,height});
     await anchor.waitFor({state:'visible',timeout:6000});
     const content=(await anchor.innerText()).trim();
     const named=!!content&&(!spec.text||content.includes(spec.text));
     if(!named)evidence.issues.push(spec.label+'-'+mode+'-content-not-verified');
     await anchor.scrollIntoViewIfNeeded();
     await measure(spec.label+'-'+mode,spec.view,width,{anchor:spec.anchor,contentPresent:!!content,named});
    }
   });
  }
  evidence.stage='recheck-release';evidence.after=await version();
  if(evidence.after!==expectedBuild)evidence.issues.push('build-changed');
  if(evidence.pageErrors.length)evidence.issues.push('page-script-error');
  if(evidence.checks.length!==6+2*PUBLIC_ADDITIONAL_LAYOUT_VIEWS.length)evidence.issues.push('incomplete-viewport-checks');
  if(!evidence.issues.length){evidence.status='live-browser-smoke-verified';evidence.stage='complete'}
 }catch(error){
  evidence.issues.push(error?.message==='exact-public-build-not-verified'?error.message:error?.name==='TimeoutError'?'browser-check-timeout':'browser-launch-or-navigation-failed');
 }finally{if(browser)await browser.close().catch(()=>{});evidence.checkedAt=new Date().toISOString();if(output)await writeFile(join(output,'receipt.json'),JSON.stringify(evidence,null,2)+'\n');}
 return evidence;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const output=process.argv[2]||'live-browser-evidence';await mkdir(output,{recursive:true});
 const expectedBuild=readFileSync('dist/build-id.txt','utf8').trim();
 const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
 const r=await liveBrowserSmoke({output,expectedBuild,chromium});console.log(JSON.stringify(r));if(r.status!=='live-browser-smoke-verified')process.exitCode=1;
}
