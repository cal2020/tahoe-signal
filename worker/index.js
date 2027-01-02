import {regionalAvalancheReceipt} from './avalanche-center.js';
import {readSouthLakeForecast} from './local-weather.js';
import {recordVailReceipts,readRecentVailReceipts} from './vail-receipts.js';
import {readHourlyRoadHistory} from './hourly-road-history.js';
import {stormRadarResponse} from './storm-radar.js';
import {nativeRadarMaskResponse} from './native-radar.js';
import {rawMRMSMaskResponse} from './raw-mrms.js';
import {createSharedRoseReader,createSharedResortReader,resortResponseCache} from './source-check.js';
import {fetchMountainObservations} from './mountain-observations.js';
import {fetchHourlyStormNarratives} from './storms.js';
import {fetchCssl} from './cssl.js';
import {fetchCocorahs} from './cocorahs.js';
import {fetchLaneClosures} from './lane-closures.js';
import {nvClosureArchive,nvClosurePushRoads} from './nevada-closure-receipt.js';
import {fetchTravelTimes,fetchReconciledTravelTimes} from './travel-times.js';
import {attachNevadaPatrol,fetchNevadaPatrol} from './nevada-patrol.js';
import {attachDirectRWIS,fetchDirectRWIS} from './nevada-rwis.js';
import {fetchLocalPlows,readLocalPlowJSON} from './local-plows.js';
import {fetchCarsonWork,fetchRenoWork} from './local-road-work.js';
import {fetchNVEvidence,fetchRoadPavement,fetchHourlyRoadSigns,createNVPublicCooldown,createPavementSourceCooldown} from './road-evidence.js';
import {fetchChpIncidents,reconcileChpHistory} from './chp.js';
import {fetchReturnCameras} from './camera-source.js';
import {fetchNevadaCameras,nevadaCameraImageResponse} from './nevada-cameras.js';
import {fetchShuttleTimetable,fetchMountaineerSchedule} from './shuttle.js';
import {fetchPassWeather,fetchReturnWeather,captureReturnWeatherSweep,latestReturnWeatherSweep} from './pass-weather.js';
import {CA_IDS,CORRIDOR_NAMES,roadSnapshot,withChpCoverage,missingRestrictions,priorRestriction,restrictionRank} from './road-snapshot.js';
import {fetchForecastBand,captureForecastSweep} from './forecast-history.js';
import {checkResortCameras,captureSkiDay,withSkiDay,prepareScheduledOperationFeed,createOperationForegroundMemory,captureResortHour,withSnowHistory,withReviewedOperatingAccess,latestResortHour} from './ski-day.js';
import {fetchSnowStations,fetchChainPoints,decodeChainText,fetchScopedCameras,fetchMountainForecasts,fetchWinterWarnings,fetchAtmosphere,fetchSnowfallGridForecasts} from './observations.js';
import {fetchSnowReports} from './snow.js';
import {bulletinPublishedAt,pacificStamp,archivedValleyNotice,scopedRoadReport,scopedReturnReport} from './road-scope.js';
import {flagBulletinClocks} from './road-policy.js';
import {emailAccessAPI} from './email-access.js';
import {fetchResortData,RESORTS,resortLiftIsCurrent,resortOperationsReceipt,refreshLegacyVailOperation,legacyIssueDispute,resortCategoryReceipts,selectResortCategory,resortRelayObservedAt,resortCategorySourceCheck,mergeResortCategoryReports} from './resorts.js';
import {facebookOperations,captureFacebookOperations} from './facebook-operations.js';
import {mergeOperatingNotices,fetchLiftTerrain,fetchVailOperation,fetchPalOperations,fetchOperationsNews} from './lift-terrain.js';
import {emailSessionCookie,emailSessionFromCookie,emailAlertsMode} from './subscriptions.js';
import {monitorAPI,mcpEndpoint,runMonitor,flushOutbox,roadSnapshots} from './monitor.js';
import {handleSiteScheduled,runScheduledSourceChecks} from './scheduler.js';
import {managedStorageEnvironment} from './storage-runtime.js';
import {storageControl} from './storage-control.js';
import {pushAPI,runPushCycle,PUSH_SERVICE_WORKER} from './push.js';
import {readStormTripArchive} from './storm-trip-monitor.js';
import {readStormForecastSkill,verifyDueStormForecastSkill} from './storm-accuracy.js';
import {captureCnrfcHourlyGauge,readCnrfcGaugeEvidence,captureCnrfcGaugeArchive,readCnrfcGaugeArchive} from './cnrfc-hourly-gauge.js';
import {captureCnrfcQC,captureQCForecast,readCnrfcQC} from './cnrfc-quality-controlled.js';
import {capturePublicRadarRaw,readPublicRadarSkill,readPublicRadarHealth} from './storm-radar-monitor.js';
import {resortStatus} from './resorts.js';
// Keep legacy origins available for installed apps and existing alert links.
function ridgepopDocument(html,url){
 if(url.hostname!=='ridgepop.com')return html;
 return html.replaceAll('https://huckfinn.ai/tahoe/','https://ridgepop.com/')
  .replaceAll('https://tahoe-signal.escape4242.chatgpt.site/','https://ridgepop.com/');
}
const PAGE = "__PAGE__";
const LABS_PAGE = "__LABS_PAGE__";
const BUILD_ID = "__BUILD_ID__";
// The blog's pictures by name, from blog/pictures. The other addresses of this app load them from here.
const BLOG_PICTURES = "__BLOG_PICTURES__";
function blogPicture(name,request){
 if(!Object.hasOwn(BLOG_PICTURES,name))return new Response('Not found',{status:404,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
 return new Response(request.method==='HEAD'?null:Uint8Array.from(atob(BLOG_PICTURES[name]),c=>c.charCodeAt(0)),{headers:{'Content-Type':'image/webp','Cache-Control':'public, max-age=86400','Cross-Origin-Resource-Policy':'cross-origin','X-Content-Type-Options':'nosniff'}});
}
// Assets are injected by build.mjs directly from the checked-in brand files.
const BRAND_ASSETS = "__BRAND_ASSETS__";
function brandAsset(path, request){
 const asset=BRAND_ASSETS[path];
 if(!asset||!Object.hasOwn(BRAND_ASSETS,path))return new Response('Not found',{status:404});
 if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD'}});
 return new Response(request.method==='HEAD'?null:Uint8Array.from(atob(asset.base64),c=>c.charCodeAt(0)),{headers:{'Content-Type':asset.type,'Cache-Control':path==='/ridgepop-share-v1.png'?'public, max-age=31536000, immutable':'public, max-age=3600','X-Content-Type-Options':'nosniff'}});
}
// Describes what this code stores. PRIVACY_CONTACT is an optional public address.
function privacyPage(env){
 const contact=/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(env?.PRIVACY_CONTACT||'')?env.PRIVACY_CONTACT:'';
 return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Privacy · Ridgepop</title><link rel="icon" href="/tahoe-icon.svg?v=powder-pop-1" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=powder-pop-1"><main style="max-width:680px;margin:6vh auto;padding:24px;font:17px/1.6 system-ui;color:#1b2926"><h1>Privacy</h1><p>You can read every report without an account. This page describes what Ridgepop keeps.</p><h2>Email alerts</h2><p>If you subscribe, we store your email address, your choices and a record of the messages sent to you. Email is delivered through Resend. Asking for an email link also stores a keyed fingerprint of your IP address, not the address itself, to limit repeated requests. Requests older than eight days are deleted when a new one comes in. Pausing or unsubscribing stops email; it does not delete your address or sending record.</p><h2>Background notifications</h2><p>If you enable them, we store your browser’s push address, its encryption keys and the reports you watch. Turning notifications off deletes that record. Enabling them on a new device also stores a keyed fingerprint of your IP address, not the address itself, for up to two days, to limit repeated sign-ups.</p><h2>Location</h2><p>Your exact device location stays in your browser. The nearest named area is remembered on your device until you clear it. If you use Rain breaks near me, requests include only public regional radar tile indices, not your address or exact coordinates. The point is held in the open page and cleared on reload or when you choose Clear location.</p><h2>On your device</h2><p>Watch rules, trip checklist, starting point and a private email settings link are saved in your browser storage.</p><h2>Other services</h2><p>Your browser loads fonts from Google, maps from USGS, camera images from Caltrans and radar images from Iowa State University. Those services see your IP address. Opening directions sends your starting point to Google Maps.</p>'+(contact?'<h2>Delete your data</h2><p>Email <a href="mailto:'+contact+'">'+contact+'</a> to have your address and settings deleted.</p>':'')+'<p><a href="/">Back to Ridgepop</a></p></main></html>';
}
// What a document from this site may load and run. A script runs only with the
// nonce of its own response, so markup that arrives in a report cannot run
// script; the host's injected script takes the nonce from this header. Only
// this site and ChatGPT, which hosts it, may frame a page.
// CONTENT_SECURITY_POLICY: unset enforces; "report" only reports what would be
// blocked (framing and plugin rules stay enforced); "off" sends none.
const SCRIPT_NONCE_MARK='__TAHOE_SCRIPT_NONCE__';
const FRAME_PARENTS="frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com https://*.openai.com";
function scriptNonce(){let text='';for(const byte of crypto.getRandomValues(new Uint8Array(18)))text+=String.fromCharCode(byte);return btoa(text).replace(/\+/g,'-').replace(/\//g,'_')}
export function documentPolicy(nonce){return ["default-src 'self'","script-src 'self' 'nonce-"+nonce+"'","style-src 'self' 'unsafe-inline' https://fonts.googleapis.com","font-src https://fonts.gstatic.com","img-src 'self' data: blob: https:","connect-src 'self' https://cwwp2.dot.ca.gov/data/d3/cctv/image/ https://cwwp2.dot.ca.gov/data/d4/cctv/image/ https://cwwp2.dot.ca.gov/data/d10/cctv/image/ https://www.nvroads.com/map/Cctv/ https://mesonet.agron.iastate.edu/data/gis/images/4326/ https://mesonet.agron.iastate.edu/cgi-bin/request/rwis.py https://mesonet.agron.iastate.edu/api/1/currents.json https://utility.arcgis.com/usrsvcs/servers/6c41265a990641519c0a05fe4394d5a7/rest/services/Assets/Assets_SnowRemoval/MapServer/36/query","frame-src https://www.facebook.com/plugins/page.php","manifest-src 'self'","worker-src 'self'","object-src 'none'","base-uri 'none'","form-action 'self'",FRAME_PARENTS].join('; ')}
function protectDocument(response,env,nonce=scriptNonce()){
 const mode=env?.CONTENT_SECURITY_POLICY;if(mode==='off')return response;
 if(mode==='report'){response.headers.set('Content-Security-Policy',"object-src 'none'; base-uri 'none'; "+FRAME_PARENTS);response.headers.set('Content-Security-Policy-Report-Only',documentPolicy(nonce))}
 else response.headers.set('Content-Security-Policy',documentPolicy(nonce));
 return response;
}
const ROADS=CA_IDS;
const nvPublicCooldown=createNVPublicCooldown();
const pavementSourceCooldown=createPavementSourceCooldown();
let chpCache=null;
async function readChpEvidence(db,now,dispatchFirst=false){
 const result=await fetchChpIncidents(fetch,now,true,true,{dispatchFirst,reconcileSources:true});let saved=null;
 if(db)try{saved=await db.prepare('SELECT payload, observed FROM evidence_cache WHERE cache_key=?').bind('chp:latest').first()}catch{}
 let prior=[];try{prior=JSON.parse(saved?.payload||'[]')}catch{}
 const {snapshot,history}=reconcileChpHistory(result,prior,now);
 if(db&&(!saved||now-Date.parse(saved.observed)>120000||JSON.stringify(history)!==saved.payload))try{await db.prepare('INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed WHERE evidence_cache.observed<excluded.observed').bind('chp:latest',JSON.stringify(history),result.retrievedAt).run()}catch{}
 return {...snapshot,historyAvailable:!!db&&(!saved||!!saved.payload)};
}
function chpEvidence(db=null,dispatchFirst=false){
 const now=Date.now();if(!db)return readChpEvidence(null,now,dispatchFirst);if(chpCache&&chpCache.db===db&&chpCache.dispatchFirst===dispatchFirst&&chpCache.expires>now)return chpCache.promise;
 const entry={db,dispatchFirst,expires:now+45000,promise:null};entry.promise=readChpEvidence(db,now,dispatchFirst).catch(error=>{if(chpCache===entry)chpCache=null;throw error});chpCache=entry;return entry.promise;
}
async function readCorridors(ids,background=false,retry=false,db=null,nvKey=null){
 const [bulletins,points,chp,nv]=await Promise.all([
  Promise.all(ids.map(id=>road(id,retry?10000:12000))),
  data('chain-points'),chpEvidence(db,background),background?data('nevada-roads',db,nvKey):null
 ]);
 const result=roadSnapshot(bulletins,points,chp,nv);
 // A background run owns the full corridor manifest, even if a provider
 // silently omits an entire group. Foreground requests remain scoped.
 return background?{...result,expectedRoads:Object.keys(CORRIDOR_NAMES),approach88Expected:true,nevadaClosures:nvClosureArchive(nv)}:result;
}
const PUBLIC_VIEWS={today:'overview',plan:'plan',more:'more',storms:'weather',overview:'overview',roads:'roads',mountains:'mountains',lifts:'lifts','lift-terrain':'lifts',cameras:'cameras',history:'history',alerts:'alerts',sources:'sources',weather:'weather',blog:'blog','live-cameras':'cameras','road-conditions':'roads','activity-log':'history','my-alerts':'alerts'};
async function remote(url,json=false,timeout=12000,refresh=false,gridFormat=null,includeResortCache=false){const chainText=/^https:\/\/cwwp2\.dot\.ca\.gov\/data\/d(?:3|10)\/cc\/ccStatusD(?:03|10)\.txt$/.test(url);const relayText=/^https:\/\/lists\.merlins\.org\/archives\/(?:hvconditions|kwconditions)\/\d{4}-[A-Za-z]+\.txt$/.test(url);const exactVailOperation=!json&&['heavenly','kirkwood','northstar'].some(id=>url===RESORTS[id].liftSource);const sourceURL=new URL(url);const exactVailSnow=!json&&['https://www.kirkwood.com','https://www.skiheavenly.com','https://www.northstarcalifornia.com'].includes(sourceURL.origin)&&sourceURL.pathname==='/the-mountain/mountain-conditions/snow-and-weather-report.aspx'&&!sourceURL.search;const exactRoseReport=!json&&roseSourceURLs.has(url);const exactCaltransRWIS=/^https:\/\/cwwp2\.dot\.ca\.gov\/data\/d(?:3|10)\/rwis\/rwisStatusD(?:03|10)\.(?:json|csv|xml|txt)(?:\?t=\d{12})?$/.test(url);const exactPalOperation=!json&&(url===RESORTS.palisades.configSource||sourceURL.origin==='https://mtnpowder.com'&&sourceURL.pathname==='/feed/v3.json'&&sourceURL.searchParams.getAll('resortId[]').length===1&&sourceURL.searchParams.get('resortId[]')==='61'&&sourceURL.searchParams.getAll('bearer_token').length===1&&!!sourceURL.searchParams.get('bearer_token')&&[...sourceURL.searchParams.keys()].every(k=>['resortId[]','bearer_token'].includes(k)));const exactGauge= json&&/^https:\/\/api\.weather\.gov\/stations\/(?:KSUU|KVCB|KSAC|KEDU|KTRK|KRNO|KTVL)\/observations\?/.test(url);const exactNarrativeRefresh=refresh&&/^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast(?:\?units=us)?$/.test(url);const exactCorridorRefresh=refresh&&json&&(/^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast\/hourly$/.test(url)||/^https:\/\/api\.weather\.gov\/alerts\/active\?(?:point=-?\d{1,3}\.\d{1,5},-?\d{1,3}\.\d{1,5}|zone=[A-Z]{2}Z\d{3})$/.test(url));const exactGrid=/^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+$/.test(url);const format=exactGrid&&json&&refresh&&['geojson','jsonld'].includes(gridFormat)?gridFormat:null;const r=await fetch(url,{...((exactNarrativeRefresh||exactCorridorRefresh||exactGrid&&json&&refresh||exactVailOperation||exactVailSnow||exactRoseReport||exactPalOperation||exactGauge||exactCaltransRWIS)?{cache:'no-store'}:{}),headers:{...(refresh||exactVailOperation||exactVailSnow||exactRoseReport||exactPalOperation||exactGauge||exactCaltransRWIS?{'Cache-Control':'no-cache'}:{}),'User-Agent':/skiheavenly\.com|kirkwood\.com|northstarcalifornia\.com/.test(new URL(url).hostname)?'curl/8.7.1':'TahoeSignal/1.0 (Tahoe road conditions dashboard)','Accept':json?(format==='jsonld'?'application/ld+json':format==='geojson'?'application/geo+json':'application/geo+json, application/json'):url==='https://skirose.com/feed/snow-report-xml'||exactCaltransRWIS&&sourceURL.pathname.endsWith('.xml')?'application/xml, text/xml, */*':exactCaltransRWIS?'text/plain, text/csv, */*':chainText?'text/plain':relayText?'text/plain, application/octet-stream, */*':(/^https:\/\/mesonet\.agron\.iastate\.edu\/cgi-bin\/request\/(?:rwis|asos)\.py\?/.test(url))?'text/csv, application/octet-stream, */*':'text/html',...(['www.nvroads.com','prod-nv.ibi511.com'].includes(new URL(url).hostname)?{'Referer':new URL(url).origin+'/roadconditions','X-Requested-With':'XMLHttpRequest'}:{})},signal:AbortSignal.timeout(timeout)});if(!r.ok){const error=Error('Source returned '+r.status);if(['www.nvroads.com','prod-nv.ibi511.com','cwwp2.dot.ca.gov','mesonet.agron.iastate.edu','aviationweather.gov','api.weather.gov'].includes(new URL(url).hostname)&&[401,403,429,451].includes(r.status))error.retryAfter=r.headers?.get?.('Retry-After')||null;throw error}if(format==='jsonld'){if(!/^application\/ld\+json(?:\s*;|$)/i.test(r.headers.get('content-type')||''))throw Error('Unverified grid representation');const data=await r.json();if(!data||typeof data!=='object'||Array.isArray(data)||!Object.hasOwn(data,'@context'))throw Error('Unverified grid representation');return data.properties?data:{properties:data}}if(includeResortCache&&(exactVailOperation||exactVailSnow||exactPalOperation))return {text:await r.text(),responseCache:resortResponseCache(r.headers)};return json?r.json():chainText?decodeChainText(await r.arrayBuffer()):r.text()}
// The background monitor, public legacy fallback and detailed Lifts endpoint
// use the same actual source reader. The short lease coalesces demand within a
// worker isolate, retains the real observation time and never bypasses an error.
const operationForegroundMemory=createOperationForegroundMemory();
const readOfficialResortSource=createSharedResortReader(url=>remote(url,false,9000,false,null,true),{now:()=>Date.now(),retryLoad:url=>remote(url,false,4500,false,null,true)});
// Independent mailing-list reads have a separate bounded lease and denial
// cooldown, so they never evict or inherit a lift-page observation.
const readOfficialOperationsRelay=createSharedResortReader(url=>remote(url,false,7000,false,null,true),{now:()=>Date.now(),maxEntries:4});
// Coalesce snow, detailed lifts, written operations and hourly capture on
// the same two Mt. Rose receipts. Non-Rose reads keep their existing budgets.
const roseSourceURLs=new Set(['https://skirose.com/feed/snow-report-xml','https://skirose.com/snow-report/']);
const readOfficialRoseSource=createSharedRoseReader((url,timeout)=>remote(url,false,timeout),{clock:()=>Date.now()});
const roseReportReader=(timeout,refresh=false)=>url=>roseSourceURLs.has(url)?readOfficialRoseSource(url,{refresh}):remote(url,false,timeout);
const roseNewsText=async url=>{
 if(!roseSourceURLs.has(url))return remote(url,false,7000);
 const r=await readOfficialRoseSource(url);
 if(!r.ok)throw Error('Official Rose report unavailable');
 return r.text;
};
// Corridor data is safety-adjacent: refresh only the exact published grid,
// hourly product and point alerts (not stable point metadata). Same publisher,
// same URL, one attempt, original publication issue preserved.
const corridorWeatherReader=(url,representation=null)=>{
 const raw=/^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+$/.test(url);
 const hourly=/^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast\/hourly$/.test(url);
 const alerts=/^https:\/\/api\.weather\.gov\/alerts\/active\?point=-?\d+\.\d{4},-?\d+\.\d{4}$/.test(url);
 return remote(url,true,6000,raw||hourly||alerts,raw?(representation==='jsonld'?'jsonld':'geojson'):null);
};
// Revalidate every actual upstream exact-grid or narrative request, including
// ordinary cache misses. The short-lived public response cache is separate.
// Do not add a source request, change Accept on the initial read, or bypass a denial.
function stormForecastReader(_forceFresh=false,timeout=8000){
 return (url,refresh,format)=>{
  const exactProduct=/^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+(?:\/forecast(?:\?units=us)?)?$/.test(url);
  return remote(url,true,refresh?5000:timeout,refresh||exactProduct,format);
 };
}
const revalidateLegacyVail=id=>refreshLegacyVailOperation(id,url=>readOfficialResortSource(url,{repair:true}));
function plain(s){return s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'').replace(/<\/(?:p|div|h\d|pre)>|<br\s*\/?>/gi,'\n').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/[ \t]+/g,' ').replace(/\n\s*\n/g,'\n').trim()}
async function road(n,timeout=12000){
 const primarySource='https://roads.dot.ca.gov/roadscell.php?roadnumber='+n,alternateSource='https://roads.dot.ca.gov/?roadnumber='+n;
 async function read(source,alternate){
  try{
   const raw=plain((await remote(source,false,Math.floor(timeout/2))).replace(/\r?\n/g,' ')),start=raw.search(/\[(?:IN|BUSINESS|CAPITAL)/i);
   if(start<0)throw Error('Report format could not be verified');
   // The standard page identifies the highway above its regional bulletin.
   // Do not accept a home page, unrelated highway, or a cached wrong-route page.
   const headings=[...raw.slice(0,start).matchAll(/(?:^|\n)\s*(I|US|SR)\s*-?\s*(\d+)\s*(?=\n|$)/gi)];
   const heading=headings.at(-1),expected=n==='80'?'I':n==='50'?'US':'SR';
   if(alternate&&!heading||heading&&(heading[1].toUpperCase()!==expected||heading[2]!==n))throw Error('Caltrans highway identity could not be verified');
   const body=raw.slice(start).replace(/-{10,}/g,"\n").split(/Back to Top|Check Current Highway|\*\s*\*\s*\*|Conditions of Use|Privacy Policy/i)[0].trim(),{report,status}=scopedRoadReport(n,body),now=Date.now(),publishedAt=bulletinPublishedAt(raw,now);
   const sourceTime=publishedAt?'Caltrans bulletin as of '+pacificStamp(publishedAt):'Caltrans bulletin issue time unverified';
   if(!publishedAt||now-Date.parse(publishedAt)>600000)return {id:n,status:'unavailable',returnReport:null,report:'Official highway bulletin is stale or undated. Restrictions are unverified.\n'+report,source,sourceTime,stale:true,publishedAt};
   if(status==='unavailable')return {id:n,status,returnReport:null,report,source,sourceTime,publishedAt};
   const clock=flagBulletinClocks(report,publishedAt,now),downstream=scopedReturnReport(n,body),valley=downstream?flagBulletinClocks(downstream.report,publishedAt,now):null;
   return {id:n,status:clock.conflict&&status==='clear'?'report':status,report:clock.report,clockConflict:clock.conflict,returnReport:downstream?{...downstream,report:valley.report,clockConflict:valley.conflict,...(valley.conflict?{allRegionsChecked:false,status:downstream.status==='clear'?'report':downstream.status}:{})}:null,source,fetchedAt:new Date(now).toISOString(),sourceTime,publishedAt};
  }catch(e){return {id:n,status:'unavailable',returnReport:null,report:'The official report could not be retrieved. Check Caltrans directly before travel.',source,error:e.message}}
 }
 const primary=await read(primarySource,false);
 if(primary.fetchedAt)return primary;
 // This is the same official publisher in a different representation, not
 // independent corroboration. Keep the full highway polling budget bounded.
 const alternate=await read(alternateSource,true);
 if(alternate.fetchedAt)return {...alternate,primarySource,sourceFormat:'standard'};
 // Neither representation establishes current restrictions. Retain the
 // latest genuine publication time, never the time the retry was fetched.
 const best=(Date.parse(alternate.publishedAt)||0)>(Date.parse(primary.publishedAt)||0)?alternate:primary;
 return {...best,primarySource,alternateSource,alternateAttempted:true};
}
let operationsCache=null;
function operatingNews(db,facebookEnabled,loadText=roseNewsText){const now=Date.now();if(operationsCache&&operationsCache.facebookEnabled===facebookEnabled&&operationsCache.db===db&&operationsCache.expires>now)return operationsCache.promise;
 const entry={expires:now+60000,promise:null,db,facebookEnabled};
 entry.promise=Promise.all([fetchOperationsNews(loadText,now),facebookOperations(db,facebookEnabled,now)]).then(([news,facebook])=>{
  // Prefer the existing first-party bulletins over a relayed message. A
  // Facebook closure is a decision for exactly the area and date stated.
  const closures=mergeOperatingNotices([...news.closures.filter(c=>!c.relayed&&!c.archived),...facebook.closures,...news.closures]);
  return {...news,closures,facebook};
 }).catch(error=>{if(operationsCache===entry)operationsCache=null;throw error});operationsCache=entry;return entry.promise;
}
function operationRepairReader(db){
 let palRefresh;
 const reread=url=>readOfficialResortSource(url,{repair:true});
 return async id=>{
  if(['alpine','palisades'].includes(id))return (await (palRefresh??=fetchPalOperations(reread))).find(r=>r.id===id);
  const receipts=[],report=await fetchVailOperation(id,reread,r=>receipts.push(r));
  if(receipts.length)try{await recordVailReceipts(db,receipts)}catch{}
  return report;
 };
}
async function data(type,roadDB=null,nvKey=null,includeSigns=false,facebookEnabled=false,explicitRefresh=false){if(['storm-brief','storm-base','storm-mid'].includes(type)){const payload=await fetchForecastBand(roadDB,stormForecastReader(explicitRefresh),type==='storm-brief'?'upper':type.slice(6),Date.now(),url=>remote(url,false,8000));if(payload.avalancheCenter)payload.avalancheCenter=regionalAvalancheReceipt(payload.avalancheCenter,Date.now());return payload}if(type==='snowfall-forecast')return fetchSnowfallGridForecasts(url=>remote(url,true,10000));if(type==='atmosphere')return fetchAtmosphere(url=>remote(url,true,8000));if(type==='reno-road-work')return fetchRenoWork(url=>remote(url,true,7000));if(type==='local-road-work')return fetchCarsonWork(url=>remote(url,true,7000));if(type==='local-plows')return fetchLocalPlows(readLocalPlowJSON);if(type==='pavement')return fetchRoadPavement(url=>remote(url,true,8000),url=>remote(url,false,8000),roadDB,Date.now(),undefined,pavementSourceCooldown);if(type==='operations-news')return operatingNews(roadDB,facebookEnabled);if(type==='lift-terrain'){const loadText=roseReportReader(9000,explicitRefresh);const [feed,ops]=await Promise.all([fetchLiftTerrain(loadText,url=>readOfficialResortSource(url,{refresh:explicitRefresh}),receipts=>recordVailReceipts(roadDB,receipts)),operatingNews(roadDB,facebookEnabled)]);const refreshOlder=operationRepairReader(roadDB);return withReviewedOperatingAccess(roadDB,await withSkiDay(roadDB,feed,Date.now(),ops?.closures||[],refreshOlder,operationForegroundMemory),ops)}if(type==='radar-meta'){const root='https://mesonet.agron.iastate.edu/data/gis/images/4326/',results=await Promise.allSettled([remote(root+'mrms/lcref.json',true,9000),remote(root+'hrrr/refp_1080.json',true,9000),remote(root+'hrrr/refp_2880.json',true,9000)]),read=i=>results[i].status==='fulfilled'?results[i].value:null,observed=read(0)?.meta?.end_valid,models=[read(1),read(2)].filter(x=>x&&Number.isFinite(Date.parse(x.model_init_utc))&&Number.isFinite(Date.parse(x.model_forecast_utc))&&Number.isFinite(x.forecast_minute)).map(x=>({init:x.model_init_utc,validThrough:x.model_forecast_utc,minutes:x.forecast_minute}));return {observedAt:Number.isFinite(Date.parse(observed))?observed:null,models,retrievedAt:new Date().toISOString()}}if(type==='nevada-roads'){const [nevada,patrol,directRWIS]=await Promise.all([fetchNVEvidence(url=>remote(url,true,7000),roadDB,Date.now(),nvKey,includeSigns?url=>remote(url,true,5500):null,nvPublicCooldown),fetchNevadaPatrol(url=>remote(url,false,7000)),fetchDirectRWIS(url=>remote(url,true,7000))]);return {...attachDirectRWIS(attachNevadaPatrol(nevada,patrol),directRWIS),closureReceipt:nvClosureArchive(nevada)};}if(type==='snow')return withSnowHistory(roadDB,await fetchSnowReports(roseReportReader(8000,explicitRefresh),url=>readOfficialResortSource(url,{refresh:explicitRefresh})));if(type==='snow-stations')return fetchSnowStations(url=>remote(url,false,12000));if(type==='chain-points')return fetchChainPoints(url=>remote(url,true,6000),url=>remote(url,false,6000));if(type==='mountain-forecast'){const forecast=await fetchMountainForecasts((url,revalidate)=>remote(url,true,revalidate?6500:10000,revalidate),roadDB);const warnings=await fetchWinterWarnings(url=>remote(url,true,8000),forecast.reports);return {...forecast,warnings}}if(type==='roads')return readCorridors(ROADS,false,false,roadDB);if(type==='incidents')return chpEvidence(roadDB);if(type==='weather')return readSouthLakeForecast(url=>remote(url,true,6500));if(type==='shuttle-timetable')return fetchShuttleTimetable(url=>remote(url,false,8000));if(type==='mountaineer-schedule')return fetchMountaineerSchedule(url=>remote(url,false,8000));if(type==='lane-closures'){const [closures,travelTimes]=await Promise.all([fetchLaneClosures(url=>remote(url,true,8000)),fetchReconciledTravelTimes(url=>remote(url,true,8000),async()=>(await latestResortHour(roadDB))?.travelTimes)]);return {...closures,travelTimes}}if(type==='pass-weather'||['return-weather-80','return-weather-50','return-weather-valley','return-weather-lake','return-weather-rose','return-weather-kingsbury','return-weather-approach88'].includes(type)){const group=type==='pass-weather'?'passes':type.slice(15);const now=Date.now(),readBackground=current=>latestReturnWeatherSweep(roadDB,group,Date.now(),current);return group==='passes'?fetchPassWeather(corridorWeatherReader,now,null,readBackground):fetchReturnWeather(corridorWeatherReader,group,now,null,readBackground)}if(type==='nevada-cameras')return fetchNevadaCameras(url=>remote(url,true,8000));if(type==='return-cameras')return fetchReturnCameras(url=>remote(url,true,8000));if(type==='cameras')return fetchScopedCameras(url=>remote(url,true,8000));throw Error('Unknown feed')}
function serviceFailure(error){
 const message=String(error?.message||error),limited=/\bD1(?:_ERROR)?\b/i.test(message)&&/(?:daily.{0,100}(?:row|read)|(?:row|read).{0,100}daily)/i.test(message)&&/(?:limit|exceed|quota)/i.test(message);
 return Response.json({error:limited?'Background storage limit reached. Saved alerts and history are temporarily unavailable.':'Background service temporarily unavailable. Your saved choices have not been changed.',code:limited?'STORAGE_LIMIT':'BACKGROUND_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'private, no-store','Retry-After':'60'}});
}
const fallbackRoadReads=new Map();
async function liveRoadFallback(roadIds=ROADS,db=null){
 const key=roadIds.join(','),existing=fallbackRoadReads.get(key);if(existing&&existing.db===db&&existing.expires>Date.now())return existing.promise;
 const entry={db,expires:Date.now()+60000,promise:null};
 entry.promise=readCorridors(roadIds,false,true,db).then(result=>{entry.expires=Date.now()+(result.roads.every(r=>r.fetchedAt)?60000:2000);return {...result,archiveAvailable:false,notice:'Live Caltrans reports; background history is temporarily unavailable.'}}).catch(error=>{if(fallbackRoadReads.get(key)===entry)fallbackRoadReads.delete(key);throw error});fallbackRoadReads.set(key,entry);return entry.promise;
}
// Legacy bulletins still need geographic filtering. New observations already
// contain scoped directional controls and CHP text, which must survive reads.
function integratedReport(r){return /^(?:Prior incident unverified · |CHP coverage incomplete|Caltrans QuickMap · |CHP [A-Z0-9]+ · |No chain or closure restriction reported\.|The highway bulletin lists no restrictions, but current)/m.test(r?.report||'')}
function scopedArchiveStatus(id,r){if(integratedReport(r)||r.status==='hold')return r.status;const s=scopedRoadReport(id,r.report);return s.status==='report'&&s.report===r.report&&['chains','closure','advisory','clear'].includes(r.status)?r.status:s.status}
function publicRoadFallback(previous,live){
 if(!live?.fetchedAt)return previous;
 live=withChpCoverage(previous,live);
 // A monitor outage preserves the last report but marks its status unknown.
 // The public retry must also check each prior direction before relaxing it.
 const missing=missingRestrictions(previous,live);
 // A current checkpoint alone cannot lift a prior restriction if the
 // separate highway bulletin failed. Apply the same rule as the monitor.
 const unresolved=live.evidence?.bulletinAt===null
  ?missingRestrictions(previous,{...live,evidence:{...live.evidence,checkedPlaces:[],checkpointReceipts:[]}}):missing;
 const strength=row=>row.startsWith('RC ')?restrictionRank.closure:row.startsWith('HT ')?restrictionRank.hold:/^R-[123] · /.test(row)?restrictionRank.chains:restrictionRank.advisory;
 if(unresolved.some(row=>strength(row)>(restrictionRank[live.status]??0)))return previous;
 // Preserve new warnings without modifying a shared, cached live response.
 return {...live,liveSourceFallback:true,report:[live.report,...missing.map(row=>priorRestriction+row)].join('\n')};
}
async function currentRoadReports(snapshot,db=null){
 const archived=Array.isArray(snapshot.roads)?snapshot.roads:[];
 let roads=ROADS.map(id=>{const r=archived.find(r=>r?.road===id),observed=Date.parse(r?.observed),stale=!r||!Number.isFinite(observed)||observed>Date.now()+300000||Date.now()-observed>600000||r.status==='unavailable'||typeof r.report!=='string';return {id,status:stale?'unavailable':scopedArchiveStatus(id,r),report:r?(stale?'Archived report is over 10 minutes old or could not be verified. Verify with Caltrans before travel.\n\n':'')+(integratedReport(r)?r.report:scopedRoadReport(id,r.report).report):'No background observation is available yet.',source:r?.source||'https://roads.dot.ca.gov/?roadnumber='+id,...(!stale?{fetchedAt:r.observed}:{}),sourceTime:r?'Background observation: '+r.observed:null,...(Array.isArray(r?.checkpointReceipts)?{checkpointReceipts:r.checkpointReceipts}:{})}});
 roads=roads.map(row=>{
  const meta=snapshot.bulletinSources?.[row.id];
  if(!row.fetchedAt||!meta)return row;
  const at=meta.publishedAt,valid=Number.isFinite(Date.parse(at))&&Date.now()-Date.parse(at)<=600000&&Date.parse(at)<=Date.now()+120000;
  return {...row,evidence:{...row.evidence,bulletinAt:valid?at:null,bulletinPublishedAt:valid?at:null,bulletinSource:meta.source||null,bulletinPrimarySource:meta.primarySource||null,bulletinSourceFormat:meta.sourceFormat||null},sourceTime:valid?'Caltrans bulletin as of '+pacificStamp(at):'Caltrans bulletin issue time unverified'};
 });
 const missing=roads.filter(r=>!r.fetchedAt).map(r=>r.id);
 if(missing.length){const direct=await liveRoadFallback(missing,db);roads=roads.map(r=>publicRoadFallback(r,direct.roads.find(s=>s.id===r.id)))}
 for(const r of roads.filter(r=>['80','50'].includes(r.id)&&!r.returnReport)){
  const notice=archivedValleyNotice(archived.find(a=>a.road==='return:'+r.id));
  if(notice){const meta=snapshot.bulletinSources?.['return:'+r.id];r.returnReport=meta?{...notice,bulletinPublishedAt:meta.publishedAt,bulletinSource:meta.source||null,bulletinPrimarySource:meta.primarySource||null,bulletinSourceFormat:meta.sourceFormat||null}:notice;}
 }
 const observed=roads.map(r=>r.fetchedAt).filter(Boolean).sort().at(-1);
 return {roads,retrievedAt:observed||new Date().toISOString(),...(missing.length?{liveSourceFallback:true}:{}),...(snapshot.archiveAvailable===false?{archiveAvailable:false}:{})};
}
let fallbackResortRead=null;
async function liveResortFallback(db=null){
 if(fallbackResortRead&&fallbackResortRead.db===db&&fallbackResortRead.expires>Date.now())return fallbackResortRead.promise;
 const entry={db,expires:Date.now()+60000,promise:null};
 entry.promise=fetchResortData(url=>remote(url,false,4000),new Date(),readOfficialResortSource,()=>readRecentVailReceipts(db),readOfficialOperationsRelay).then(async result=>({archiveAvailable:false,retrievedAt:result.observedAt,resorts:await Promise.all(result.resorts.map(async r=>{
  const c=RESORTS[r.id],relayObservedAt=resortRelayObservedAt(r),posts=(relayObservedAt?r.relay.posts:[]).slice().sort((a,b)=>String(b.publishedAt||'').localeCompare(String(a.publishedAt||''))).slice(0,100).map((p,i)=>({...p,eventId:'live-'+r.id+'-'+i,observedAt:relayObservedAt}));
  const receipts=await resortCategoryReceipts(posts,relayObservedAt);
  const [latestAccess,latestParking]=await Promise.all(['access','parking'].map(kind=>selectResortCategory(posts,kind,receipts,relayObservedAt)));
  return {id:r.id,name:c.name,liftScope:r.id==='palisades'?'combined-olympic-alpine':'single-resort',liftSource:c.liftSource,parkingSource:c.parkingSource,lifts:r.lift.ok?{...r.lift,source:c.liftSource,observedAt:r.lift.observedAt||r.observedAt}:null,liftObservedAt:r.lift.ok?r.lift.observedAt||r.observedAt:null,liftStale:!r.lift.ok||!resortLiftIsCurrent(r.lift.issuedAt,r.lift.observedAt||r.observedAt),liftCheck:r.lift.check||null,
   operationsLabel:c.adapter==='mtnfeed'?'OFFICIAL OPERATIONS FEED':c.adapter==='notices'?'OFFICIAL SITE NOTICES':'PUBLIC OPERATIONS RELAY',
   operationsNote:c.adapter==='notices'?'No live parking capacity or Northstar Drive status feed is available. Missing reports remain unknown.':'Published reports may be delayed. A parking label does not guarantee a space.',
   operationsSourceCheck:resortOperationsReceipt(r.id,{relay:r.relay?.check,officialNotice:r.officialNotice}),categorySourceCheck:resortCategorySourceCheck(r),relay:relayObservedAt?{source:r.relay.source,observedAt:relayObservedAt,latestPublishedAt:posts[0]?.publishedAt||null}:null,posts,latestAccess,latestParking};
 }))})).then(result=>{entry.expires=Math.min(Date.now()+(result.resorts.every(r=>r.lifts&&!r.liftStale)?60000:2000),...result.resorts.filter(r=>r.lifts&&!r.liftStale).map(r=>Date.parse(r.liftObservedAt)+600000));return result}).catch(error=>{if(fallbackResortRead===entry)fallbackResortRead=null;throw error});fallbackResortRead=entry;return entry.promise;
}
async function currentResortReports(snapshot,db=null){
 const now=Date.now(),stale=r=>!r?.lifts||r.liftStale||!!r.lifts.issueDispute||!resortLiftIsCurrent(r.lifts?.issuedAt,r.liftObservedAt||r.lifts?.observedAt,now);
 if(!Array.isArray(snapshot.resorts))return liveResortFallback(db);
 const archived=Object.keys(RESORTS).map(id=>snapshot.resorts.find(r=>r?.id===id)||{id,name:RESORTS[id].name,liftScope:id==='palisades'?'combined-olympic-alpine':'single-resort',liftSource:RESORTS[id].liftSource,parkingSource:RESORTS[id].parkingSource,lifts:null,liftObservedAt:null,liftStale:true,posts:[],latestAccess:null,latestParking:null,archiveMissing:true});
 const categoryDue=r=>{
  const check=r.categorySourceCheck,attempt=Date.parse(check?.checkedAt),accepted=Date.parse(r.relay?.observedAt),last=Math.max(attempt||0,accepted||0);
  const pause=check?.state==='source-unavailable'?({401:1800000,403:1800000,429:3600000,451:21600000})[check.httpStatus]||600000:600000;
  return !last||last>now+60000||now-last>pause;
 };
 if(!archived.some(r=>stale(r)||categoryDue(r)))return snapshot;
 const retained={...snapshot,resorts:archived.map(r=>stale(r)?{...r,liftStale:true}:r)};
 try{
  const live=await liveResortFallback(db);
  return {...retained,liveSourceFallback:true,resorts:await Promise.all(retained.resorts.map(async archived=>{
   const fresh=live.resorts.find(r=>r.id===archived.id);
   if(archived.archiveMissing&&fresh)return {...fresh,archiveMissing:true,liveSourceFallback:true};
   const previous=await mergeResortCategoryReports(archived,fresh,Date.now()),priorIssued=Date.parse(previous.lifts?.issuedAt),freshIssued=Date.parse(fresh?.lifts?.issuedAt);
   const older=Number.isFinite(priorIssued)&&priorIssued<=now+300000&&freshIssued<priorIssued;
   const newer=Number.isFinite(freshIssued)&&freshIssued>priorIssued;
   // When a refresh was needed for one area, its other genuinely newer
   // reports may repair the same response. Preserve existing operation history.
   const conflict=fresh?.lifts?legacyIssueDispute(previous.lifts,fresh.lifts,previous.liftObservedAt||previous.lifts?.observedAt,fresh.liftObservedAt):null;
   if(conflict)return {...previous,lifts:{...previous.lifts,issueDispute:conflict},liftStale:true,liftRefreshCheck:{state:'same-issue-dispute',issuedAt:conflict.issuedAt,checkedAt:conflict.conflictingObservedAt}};
   if(previous.lifts?.issueDispute&&!newer)return previous;
   if((stale(previous)||newer)&&fresh?.lifts&&!fresh.liftStale&&resortLiftIsCurrent(fresh.lifts.issuedAt,fresh.liftObservedAt,now)&&!older)return {...previous,lifts:fresh.lifts,liftObservedAt:fresh.liftObservedAt,liftStale:false,liftCheck:fresh.liftCheck,liftRefreshCheck:null,liveSourceFallback:true};
   if(stale(previous)&&fresh?.liftCheck)return {...previous,liftRefreshCheck:older?{...fresh.liftCheck,state:'older-response',issuedAt:fresh.lifts.issuedAt}:fresh.liftCheck};
   return previous;
  }))};
 }catch{return retained}
}
const siteHandler={async fetch(request,env={},ctx){const backgroundRoadReports=()=>readCorridors(ROADS,true,false,env.DB,env.NEVADA_511_API_KEY);try{let u=new URL(request.url);if(u.pathname==='/api/storm-accuracy'){if(request.method!=='GET')return new Response('Method not allowed',{status:405});return Response.json({...await readStormForecastSkill(env.DB),provisionalHourlyGauge:await readCnrfcGaugeEvidence(env.DB),historicalHourlyGauge:await readCnrfcGaugeArchive(env.DB),qualityControlledSixHour:await readCnrfcQC(env.DB),radar:await readPublicRadarSkill(env.DB,Date.now(),'raw'),radarIndexedLegacy:await readPublicRadarSkill(env.DB,Date.now(),'native'),radarLegacy:await readPublicRadarSkill(env.DB),radarNativeLegacy:await readPublicRadarSkill(env.DB,Date.now(),'native-v1'),radarHealth:await readPublicRadarHealth(env.DB)},{headers:{'Cache-Control':'public, max-age=60'}})}if(u.pathname==='/api/storm-radar-tile')return stormRadarResponse(request,ctx);if(u.pathname==='/api/storm-radar-mask')return nativeRadarMaskResponse(request,ctx);if(u.pathname==='/api/storm-raw-radar-mask')return rawMRMSMaskResponse(request,ctx);if(u.pathname==='/api/nevada-camera-image')return nevadaCameraImageResponse(request,async()=>{const directory=await siteHandler.fetch(new Request(u.origin+'/api/nevada-cameras'),env,ctx);if(!directory.ok)throw Error('Directory unavailable');return directory.json()});if(u.pathname==='/labs'||u.pathname==='/labs/'){if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD'}});return protectDocument(new Response(request.method==='HEAD'?null:ridgepopDocument(LABS_PAGE,u),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}}),env)}if(u.pathname==='/tahoe.webmanifest'){if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD'}});const manifest={id:'/',name:'Ridgepop',short_name:'Ridgepop',description:'Mountain weather, road conditions, snow and trip planning.',start_url:'/#overview',scope:'/',display:'standalone',background_color:'#f5f7f2',theme_color:'#173a2d',icons:[{src:'/tahoe-icon.svg',sizes:'any',type:'image/svg+xml',purpose:'any'},{src:'/ridgepop-192.png',sizes:'192x192',type:'image/png',purpose:'any'},{src:'/ridgepop-512.png',sizes:'512x512',type:'image/png',purpose:'any'},{src:'/ridgepop-maskable-512.png',sizes:'512x512',type:'image/png',purpose:'maskable'}]};return new Response(request.method==='HEAD'?null:JSON.stringify(manifest),{headers:{'Content-Type':'application/manifest+json','Cache-Control':'public, max-age=3600'}})}if(u.pathname==='/api/version')return Response.json({build:BUILD_ID},{headers:{'Cache-Control':'no-store','X-Ridgepop-Build':BUILD_ID}});if(['GET','HEAD'].includes(request.method)&&u.pathname==='/privacy')return protectDocument(new Response(privacyPage(env),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}}),env);if(u.pathname==='/tahoe-watch-sw.js')return new Response(PUSH_SERVICE_WORKER,{headers:{'Content-Type':'application/javascript','Cache-Control':'no-store','Service-Worker-Allowed':'/'}});if(u.pathname.startsWith('/api/push/'))return pushAPI(request,await managedStorageEnvironment(env,{email:false}));if(['/api/email-access/request','/api/email-access/confirm'].includes(u.pathname)){if(request.method!=='POST')return Response.json({error:'Use the email confirmation button'},{status:405});const origin=request.headers.get('Origin');if(origin&&origin!==u.origin&&origin!=='https://cal2020.github.io')return Response.json({error:'Cross-origin write denied'},{status:403});const local=await managedStorageEnvironment(env);return emailAccessAPI(request,local,()=>{const sent=flushOutbox(local);if(!ctx?.waitUntil)return sent;ctx.waitUntil(sent.catch(()=>{}))});}if(u.pathname==='/api/private/storage-migration')return storageControl(request,env);if(u.pathname==='/api/monitor/scheduled'){if(env.MONITOR_STORAGE_MODE!=='sites-managed')return Response.json({error:'Managed writer is not active yet'},{status:503});return handleSiteScheduled(request,env,async local=>{
 const scheduledSlot=Date.now(),managed=await managedStorageEnvironment(local);
 let archivedRoads;const readArchivedRoads=()=>archivedRoads??=roadSnapshots({DB:managed.DB});
 return runScheduledSourceChecks(
  ()=>runMonitor(managed,()=>readCorridors(ROADS,true,false,managed.DB,managed.NEVADA_511_API_KEY),db=>fetchResortData(url=>remote(url,false,7000),new Date(),readOfficialResortSource,()=>readRecentVailReceipts(db),readOfficialOperationsRelay),revalidateLegacyVail),
  ()=>runPushCycle(managed,async key=>key==='roads'?readArchivedRoads().then(nvClosurePushRoads):key==='rain-break'?capturePublicRadarRaw(managed.DB):key==='storm-trip'?readStormTripArchive(managed.DB).then(async f=>{const [travelTimes,laneClosures,roadReceipt]=await Promise.all([fetchReconciledTravelTimes(url=>remote(url,true,7000),async()=>(await latestResortHour(managed.DB))?.travelTimes),fetchLaneClosures(url=>remote(url,true,7000)),readArchivedRoads()]);return {...f,travelTimes,laneClosures,nevadaClosures:roadReceipt?.nevadaClosures||null,approach88:roadReceipt?.approach88||null}}):key==='resorts'?(await resortStatus(managed)).resorts:key==='mountain-forecast'?fetchMountainForecasts((url,revalidate)=>remote(url,true,revalidate?6500:10000,revalidate),managed.DB):data(key,key==='lift-terrain'?managed.DB:null,null,false,!!managed.FACEBOOK_PAGE_ACCESS_TOKEN?.trim()),Date.now(),undefined,false,{publicRadar:true}),
  async()=>{
   const receipt={},safe=fn=>Promise.resolve().then(fn).catch(()=>({state:'unavailable'}));
   if(new Date(scheduledSlot).getUTCMinutes()%5===2)receipt.facebook=await safe(()=>captureFacebookOperations(managed,scheduledSlot));
   const loadHourlyText=roseReportReader(7000);let liftPoll;const loadHourlyLifts=()=>liftPoll??=fetchLiftTerrain(loadHourlyText,readOfficialResortSource,receipts=>recordVailReceipts(managed.DB,receipts)).then(feed=>prepareScheduledOperationFeed(managed.DB,feed,operationRepairReader(managed.DB)));
   [receipt.forecast,receipt.skiDay,receipt.resortHour]=await Promise.all([
    safe(()=>captureForecastSweep(managed.DB,stormForecastReader(true,7000),Date.now(),scheduledSlot,url=>remote(url,false,7000))),
    safe(()=>captureSkiDay(managed.DB,loadHourlyLifts)),
    safe(()=>captureResortHour(managed.DB,()=>fetchSnowReports(loadHourlyText,readOfficialResortSource),loadHourlyLifts,Date.now(),Date.now,
     ()=>checkResortCameras(url=>remote(url,false,7000),url=>fetch(url,{headers:{Accept:'image/jpeg','Cache-Control':'no-cache'},cache:'no-store',signal:AbortSignal.timeout(6000)})),
     ()=>fetchCocorahs(url=>remote(url,false,7000)),()=>fetchCssl(url=>remote(url,false,7000)),()=>fetchSnowStations(url=>remote(url,false,10000)),()=>fetchHourlyStormNarratives(url=>remote(url,true,7000),url=>remote(url,false,7000)),()=>fetchTravelTimes(url=>remote(url,true,7000)),()=>fetchMountainObservations(url=>remote(url,true,7000)),()=>fetchHourlyRoadSigns(url=>remote(url,true,5500),Date.now,nvPublicCooldown,managed.DB),()=>resortStatus(managed),(previous,checked)=>readHourlyRoadHistory(managed.DB,previous,checked)))
   ]);
   if(new Date().getUTCMinutes()%10===3)receipt.pavement=await safe(()=>data('pavement',managed.DB).then(feed=>feed.coverage));
   receipt.returnWeather=await safe(()=>captureReturnWeatherSweep(managed.DB,corridorWeatherReader,Date.now(),scheduledSlot));
   receipt.forecastVerification=await safe(()=>verifyDueStormForecastSkill(managed.DB,url=>remote(url,true,6000),Date.now(),url=>remote(url,false,6000)));
   receipt.cnrfcHourlyGauge=await safe(()=>captureCnrfcHourlyGauge(managed.DB,Date.now(),scheduledSlot));
   receipt.cnrfcGaugeArchive=await safe(()=>captureCnrfcGaugeArchive(managed.DB,Date.now(),scheduledSlot));
   receipt.cnrfcQualityControlled=await safe(()=>captureCnrfcQC(managed.DB,Date.now(),scheduledSlot));
   receipt.cnrfcSixHourForecast=await safe(()=>captureQCForecast(managed.DB,corridorWeatherReader,Date.now(),scheduledSlot));
   return receipt;
  }
 );
})}const section=u.pathname.replace(/^\/|\/$/g,''),view=Object.hasOwn(PUBLIC_VIEWS,section)?PUBLIC_VIEWS[section]:/^(?:lifts\/(?:heavenly|kirkwood|northstar|palisades|alpine|rose)|blog\/[a-z0-9-]{1,80})$/.test(section)?section:null;if(['GET','HEAD'].includes(request.method)&&view)return Response.redirect(u.origin+'/'+u.search+'#'+view,302);if(u.pathname==='/api/subscription'){if(!['GET','POST'].includes(request.method))return Response.json({error:'Method not allowed'},{status:405});if(request.headers.get('Origin')&&request.headers.get('Origin')!==u.origin&&!(request.headers.get('Origin')==='https://cal2020.github.io'&&(request.method==='GET'||request.headers.has('Authorization'))))return Response.json({error:'Cross-origin write denied'},{status:403});if(!request.headers.has('Authorization')&&(!request.headers.get('oai-authenticated-user-id')||!request.headers.get('oai-authenticated-user-email')))return request.method==='GET'?Response.json({signedIn:false,emailAlerts:emailAlertsMode(env)},{headers:{'Cache-Control':'private, no-store'}}):Response.json({error:'Sign in to manage your own email alerts'},{status:401,headers:{'Cache-Control':'private, no-store'}});const body=request.method==='POST'?await request.text():null;if(body&&body.length>32768)return Response.json({error:'Preferences exceed size limit'},{status:413});return await monitorAPI(new Request(u.origin+'/api/monitor/subscription',{method:request.method,headers:request.headers,...(body!==null?{body}:{})}),await managedStorageEnvironment(env),backgroundRoadReports)}if(u.pathname==='/unsubscribe'){if(!['GET','POST'].includes(request.method))return new Response('Method not allowed',{status:405});if(request.method==='POST'&&request.headers.get('Origin')&&request.headers.get('Origin')!==u.origin)return new Response('Cross-origin write denied',{status:403});let token=u.searchParams.get('token')||'';if(request.method==='POST'){const body=await request.text();if(body.length>1024)return new Response('Invalid link',{status:400});token=new URLSearchParams(body).get('token')||''}const result=await monitorAPI(new Request(u.origin+'/api/monitor/unsubscribe'+(request.method==='GET'?'?token='+encodeURIComponent(token):''),{method:request.method,headers:request.headers,...(request.method==='POST'?{body:JSON.stringify({token})}:{})}),await managedStorageEnvironment(env),backgroundRoadReports);const d=await result.json(),safe=/^(owner|person-[a-f0-9]{64})\.[a-f0-9]{64}$/.test(token)?token:'';return protectDocument(new Response('<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Ridgepop email preferences</title><main style="max-width:600px;margin:12vh auto;padding:24px;font:18px/1.6 system-ui"><h1>'+(!result.ok?'This link is unavailable':d.paused?'Emails paused':'Stop Ridgepop emails?')+'</h1><p>'+(!result.ok?'Sign in on the dashboard to manage your subscription.':d.paused?'You will no longer receive these emails. Your saved choices and the public change history are still available.':'This stops your email subscription. It does not stop the shared background monitor or delete change history.')+'</p>'+((result.ok&&!d.paused)?'<form method=post action=/unsubscribe><input type=hidden name=token value="'+safe+'"><button style="padding:12px 18px;font:inherit">Stop my emails</button></form>':'')+'<p><a href="/#alerts">Manage my choices</a></p></main>',{status:result.ok?200:400,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}}),env)}let isOwner=!!env.ALERT_OWNER_EMAIL&&request.headers.get('oai-authenticated-user-email')?.toLowerCase()===env.ALERT_OWNER_EMAIL.toLowerCase();if((u.pathname==='/mcp'||u.pathname.startsWith('/api/monitor/'))&&request.method!=='GET'&&!isOwner)return Response.json({error:'Only the owner can manage background tracking or send email'},{status:403});if(u.pathname==='/api/monitor/status'&&!isOwner){let r=await monitorAPI(request,await managedStorageEnvironment(env),backgroundRoadReports);let d=await r.json();if(d.email)delete d.email.recipient;d.canManage=false;return Response.json(d,{status:r.status,headers:{'Cache-Control':'private, no-store',...(r.headers.get('Retry-After')?{'Retry-After':r.headers.get('Retry-After')}:{})}});}if(u.pathname==='/api/monitor/resorts'&&request.method==='GET'){try{const response=await monitorAPI(request,await managedStorageEnvironment(env,{email:false}),backgroundRoadReports);if(response.ok)return Response.json(await currentResortReports(await response.json(),env.DB),{headers:{'Cache-Control':'private, no-store'}})}catch{}return Response.json(await liveResortFallback(env.DB),{headers:{'Cache-Control':'private, no-store'}})}if(u.pathname==='/mcp'&&request.method==='POST')return mcpEndpoint(request,await managedStorageEnvironment(env),backgroundRoadReports,db=>fetchResortData(url=>remote(url,false,7000),new Date(),readOfficialResortSource,()=>readRecentVailReceipts(db),readOfficialOperationsRelay),revalidateLegacyVail);if(u.pathname.startsWith('/api/monitor/')){try{return await monitorAPI(request,await managedStorageEnvironment(env,{email:!['/api/monitor/roads','/api/monitor/resorts','/api/monitor/history','/api/monitor/latest'].includes(u.pathname)}),backgroundRoadReports,db=>fetchResortData(url=>remote(url,false,7000),new Date(),readOfficialResortSource,()=>readRecentVailReceipts(db),readOfficialOperationsRelay),revalidateLegacyVail)}catch(error){return serviceFailure(error)}}if(u.pathname==='/api/roads'&&(env?.BACKGROUND_MONITOR_URL||env.MONITOR_STORAGE_MODE==='sites-managed')){try{let response=await monitorAPI(new Request(u.origin+'/api/monitor/roads',{headers:request.headers}),await managedStorageEnvironment(env,{email:false}),backgroundRoadReports);if(!response.ok)return Response.json(await liveRoadFallback(ROADS,env.DB),{headers:{'Cache-Control':'private, no-store'}});return Response.json(await currentRoadReports(await response.json(),env.DB),{headers:{'Cache-Control':'private, no-store'}})}catch{return Response.json(await liveRoadFallback(ROADS,env.DB),{headers:{'Cache-Control':'private, no-store'}})}}if(u.pathname.startsWith('/api/')){let type=u.pathname.split('/')[2];if(!['storm-brief','storm-base','storm-mid','incidents','roads','weather','cameras','nevada-cameras','return-cameras','pass-weather','lane-closures','return-weather-80','return-weather-50','return-weather-valley','return-weather-lake','return-weather-rose','return-weather-kingsbury','return-weather-approach88','shuttle-timetable','mountaineer-schedule','snow','snow-stations','chain-points','mountain-forecast','snowfall-forecast','nevada-roads','radar-meta','lift-terrain','operations-news','atmosphere','pavement','local-plows','local-road-work','reno-road-work'].includes(type))return new Response('Not found',{status:404});const corridorWeather=type==='pass-weather'||['return-weather-80','return-weather-50','return-weather-valley','return-weather-lake','return-weather-rose','return-weather-kingsbury','return-weather-approach88'].includes(type);const refreshRequested=((request.headers.get('Cache-Control')||'').split(',').some(v=>/^(?:no-cache(?:\s*=.*)?|no-store|max-age\s*=\s*0)$/i.test(v.trim()))||/^no-cache$/i.test(request.headers.get('Pragma')||''));const explicitLiftRefresh=type==='lift-terrain'&&refreshRequested,explicitSnowRefresh=type==='snow'&&refreshRequested,explicitCorridorRefresh=corridorWeather&&refreshRequested,explicitPavementRefresh=type==='pavement'&&refreshRequested,explicitStormRefresh=['storm-brief','storm-base','storm-mid'].includes(type)&&refreshRequested;let cache,key=new Request(u.origin+'/api/'+type);try{cache=type==='local-plows'||explicitLiftRefresh||explicitSnowRefresh||explicitCorridorRefresh||explicitPavementRefresh||explicitStormRefresh?null:globalThis.caches?.default;let cached=cache&&await cache.match(key);if(cached)return cached}catch{cache=null}try{let payload=await data(type,env.DB,env.NEVADA_511_API_KEY,true,!!env.FACEBOOK_PAGE_ACCESS_TOKEN?.trim(),explicitLiftRefresh||explicitSnowRefresh||explicitStormRefresh),noStore=type==='local-plows'||explicitLiftRefresh||explicitSnowRefresh||explicitCorridorRefresh||explicitPavementRefresh||explicitStormRefresh||type==='pavement'&&(payload.directSourceAccess||payload.directInventory?.unavailableDistricts?.length)||corridorWeather&&(payload.passes||payload.points||[]).some(p=>p.unavailable||p.incomplete||p.archiveConstraint||!p.gridIssuedAt||p.gridRepresentationCheck&&p.gridRepresentationCheck.state!=='recovered')||type==='nevada-cameras'&&payload.unavailable||type==='mountain-forecast'&&(payload.reports?.some(r=>r.unavailable||r.stale||r.pointZoneMapping?.cached)||payload.warnings?.groups?.some(g=>g.unavailable))||type==='storm-brief'&&payload.avalancheCenter&&[payload.avalancheCenter.rating?.state==='current'?payload.avalancheCenter.rating.expiresAt:null,payload.avalancheCenter.warning?.state==='active'?payload.avalancheCenter.warning.expiresAt:null].some(t=>Number.isFinite(Date.parse(t))&&Date.parse(t)-Date.now()<=120000)||['storm-brief','storm-base','storm-mid'].includes(type)&&payload.reports?.some(r=>r.gridRead?.state!=='direct'||r.unavailable||r.stale);let result=Response.json(payload,{headers:{'Cache-Control':noStore?'no-store':'public, max-age='+(['snow-stations','mountain-forecast','snowfall-forecast'].includes(type)?600:['incidents','lift-terrain','operations-news'].includes(type)?60:120),'X-Content-Type-Options':'nosniff'}});if(cache&&ctx&&!noStore)ctx.waitUntil(Promise.resolve().then(()=>cache.put(key,result.clone())).catch(()=>{}));return result}catch(e){return Response.json({error:'Feed unavailable',detail:e.message},{status:502,headers:{'Cache-Control':'no-store'}})}}const nonce=scriptNonce();return protectDocument(new Response(ridgepopDocument(PAGE,u).replaceAll(SCRIPT_NONCE_MARK,nonce),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Ridgepop-Build':BUILD_ID,'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'}}),env,nonce)}catch(error){return serviceFailure(error)}}};

// Only already-public reports may be read by the external GitHub Pages UI.
const EXTERNAL_PUBLIC_PATHS=new Set(['/api/storm-accuracy','/api/storm-brief','/api/storm-base','/api/storm-mid','/api/incidents','/api/roads','/api/weather','/api/cameras','/api/nevada-cameras','/api/return-cameras','/api/pass-weather','/api/lane-closures','/api/return-weather-80','/api/return-weather-50','/api/return-weather-valley','/api/return-weather-lake','/api/return-weather-rose','/api/return-weather-kingsbury','/api/return-weather-approach88','/api/shuttle-timetable','/api/mountaineer-schedule','/api/snow','/api/snow-stations','/api/chain-points','/api/mountain-forecast','/api/snowfall-forecast','/api/nevada-roads','/api/radar-meta','/api/storm-radar-tile','/api/atmosphere','/api/pavement','/api/local-plows','/api/local-road-work','/api/reno-road-work','/api/lift-terrain','/api/operations-news','/api/monitor/roads','/api/monitor/resorts','/api/monitor/history','/api/monitor/latest','/api/monitor/status']);
export default {async fetch(request,env={},ctx){
 const url=new URL(request.url),path=url.pathname,picture=/^\/blog\/([a-z0-9-]{1,60})\.webp$/.exec(path)?.[1];
 if(url.hostname==='www.ridgepop.com'&&['GET','HEAD'].includes(request.method)){
  url.hostname='ridgepop.com';return Response.redirect(url.href,302);
 }
 if(path==='/api/ridgepop-ready'&&url.hostname==='ridgepop.com'&&request.method==='HEAD')
  return new Response(null,{status:204,headers:{'X-Ridgepop-Site':'ridgepop-v1','Cache-Control':'no-store'}});
 if(Object.hasOwn(BRAND_ASSETS,path))return brandAsset(path,request);
 if(path==='/robots.txt'||path==='/sitemap.xml'){
  if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD'}});
  const robots='User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /unsubscribe\nSitemap: https://ridgepop.com/sitemap.xml\n';
  const sitemap='<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://ridgepop.com/</loc></url></urlset>';
  return new Response(request.method==='HEAD'?null:path==='/robots.txt'?robots:sitemap,{headers:{'Content-Type':path==='/robots.txt'?'text/plain; charset=utf-8':'application/xml; charset=utf-8','Cache-Control':'public, max-age=3600','X-Content-Type-Options':'nosniff'}});
 }
 if(picture&&['GET','HEAD'].includes(request.method))return blogPicture(picture,request);
 if(/^\/api\/nevada-cameras(?:\/|$)/.test(path)){
  if(path!=='/api/nevada-cameras')return new Response('Not found',{status:404});
  if(!['GET','HEAD','OPTIONS'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD, OPTIONS'}});
 }
 if(/^\/api\/storm-(?:brief|base|mid)(?:\/|$)/.test(path)){
  if(!['/api/storm-brief','/api/storm-base','/api/storm-mid'].includes(path))return new Response('Not found',{status:404});
  if(!['GET','HEAD','OPTIONS'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD, OPTIONS'}});
 }
 if(path==='/api/email-session/logout'){if(request.method!=='POST'||(request.headers.get('Origin')&&request.headers.get('Origin')!==url.origin))return Response.json({error:'Method or origin not allowed'},{status:403});return Response.json({signedOut:true},{headers:{'Cache-Control':'private, no-store','Set-Cookie':emailSessionCookie()}})}
 if(path==='/api/subscription'&&!request.headers.has('X-Tahoe-Email-Token')&&!request.headers.has('Authorization')&&(!request.headers.get('Origin')||request.headers.get('Origin')===url.origin)){const token=emailSessionFromCookie(request);if(token){const h=new Headers(request.headers);h.set('Authorization','Bearer '+token);request=new Request(request,{headers:h})}}
 // Use an application header so browser proxies do not consume email access as platform Authorization.
 if(path==='/api/subscription'&&request.headers.has('X-Tahoe-Email-Token')){const headers=new Headers(request.headers);headers.set('Authorization','Bearer '+headers.get('X-Tahoe-Email-Token'));headers.delete('X-Tahoe-Email-Token');request=new Request(request,{headers})}
 const privateEmail=['/api/subscription','/api/email-access/request','/api/email-access/confirm'].includes(path),external=request.headers.get('Origin')==='https://cal2020.github.io'&&(EXTERNAL_PUBLIC_PATHS.has(path)||privateEmail);
 if(external&&request.method==='OPTIONS')return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':'https://cal2020.github.io','Access-Control-Allow-Methods':privateEmail?'GET, POST':'GET, HEAD','Access-Control-Allow-Headers':'Content-Type, Authorization, X-Tahoe-Email-Only, X-Tahoe-Email-Token, X-Tahoe-Ignore-Session','Vary':'Origin'}});
 if(['/api/storm-brief','/api/storm-base','/api/storm-mid','/api/nevada-cameras'].includes(path)&&request.method==='OPTIONS')return new Response(null,{status:204,headers:{Allow:'GET, HEAD, OPTIONS'}});
 if(!external||(!privateEmail&&!['GET','HEAD'].includes(request.method)))return siteHandler.fetch(request,env,ctx);
 const headers=new Headers(request.headers);for(const key of [...headers.keys()])if(key.startsWith('oai-')||key==='cookie'||(key==='authorization'&&!privateEmail))headers.delete(key);
 const response=await siteHandler.fetch(new Request(request,{headers}),env,ctx),out=new Headers(response.headers);out.set('Access-Control-Allow-Origin','https://cal2020.github.io');out.append('Vary','Origin');return new Response(response.body,{status:response.status,statusText:response.statusText,headers:out});
}};
