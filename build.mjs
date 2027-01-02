import fs from 'node:fs';
import {createCameraAnalysis} from './scripts/camera-analysis.mjs';
import {createHash} from 'node:crypto';
import {readPictures,withPosts} from './scripts/blog.mjs';
import {migrationFiles} from './scripts/migration-artifact.mjs';
// Test processes rebuild concurrently. Never expose a truncated module to import().
function publishFile(path, data){
 const temporary=path+'.'+process.pid+'.tmp';
 try{fs.writeFileSync(temporary,data);fs.renameSync(temporary,path)}
 finally{fs.rmSync(temporary,{force:true})}
}
fs.mkdirSync('dist/server',{recursive:true});
fs.mkdirSync('dist/.openai',{recursive:true});
// Every script element carries a mark that the Worker replaces with a fresh nonce
// on each response. The page has two executable scripts and one inert structured-data script.
const NONCE_MARK='__TAHOE_SCRIPT_NONCE__';
function markScripts(html){
 for(const [tag,marked] of [['<head><script>','<head><script nonce="'+NONCE_MARK+'">'],['<script type="module">','<script nonce="'+NONCE_MARK+'" type="module">'],['<script type="application/ld+json">','<script nonce="'+NONCE_MARK+'" type="application/ld+json">']]){
  if(html.split(tag).length!==2)throw Error('Expected exactly one '+tag+' in app.html');
  html=html.replace(tag,()=>marked);
 }
 if(html.split(NONCE_MARK).length!==4||/\son[a-z]+="/.test(html.slice(0,html.indexOf('<script nonce="'+NONCE_MARK+'" type="module">'))))throw Error('app.html must have three marked scripts and no inline event handlers');
 return html;
}
const page=markScripts(withPosts(fs.readFileSync('app.html','utf8').replace('/*__CAMERA_ANALYSIS__*/null',()=>'('+createCameraAnalysis.toString()+')()'))).replace('__TAHOE_TOPO__','data:image/jpeg;base64,'+fs.readFileSync('assets/tahoe-usgs-topo.jpg').toString('base64'));
const cleanModule=s=>s.replace(/^import .* from '\.\/.*\.js';\n/gm,'').replace(/^export \{[^}]+\};\n/gm,'');
const moduleFiles=['worker/storm-radar.js','worker/storm-trip-monitor.js','worker/alternate-storm-gauge.js','worker/storm-accuracy.js','worker/cnrfc-hourly-gauge.js','worker/cnrfc-quality-controlled.js','worker/native-radar.js','worker/raw-mrms.js','worker/storm-radar-monitor.js','worker/road-scope.js','worker/lane-closures.js','worker/travel-times.js','worker/road-policy.js','worker/road-snapshot.js','worker/incident-links.js','worker/nevada-patrol.js','worker/nevada-rwis.js','worker/nevada-monitor-receipt.js','worker/nevada-closure-receipt.js','worker/local-plows.js','worker/local-road-work.js','worker/hourly-road-history.js','worker/nws-alert-scope.js','worker/nws-winter-bulletin.js','worker/nws-point-receipts.js','worker/pass-weather.js','worker/local-weather.js','worker/shuttle.js','worker/camera-source.js','worker/nevada-cameras.js','worker/chp.js','worker/forecast-ranges.js','worker/written-snow.js','worker/written-forecast-comparison.js','worker/resort-commentary-advisory.js','worker/source-check.js','worker/snow.js','worker/rwis-delimited.js','worker/observations.js','worker/mountain-observations.js','worker/road-evidence.js','worker/cocorahs.js','worker/cssl.js','worker/ski-outlook.js','worker/mountain-weather-revisions.js','worker/storms.js','worker/forecast-grid-archive.js','worker/forecast-grid-conflicts.js','worker/avalanche-center.js','worker/forecast-history.js','worker/relay-lifts.js','worker/camera-receipt.js','worker/operation-watch-status.js','worker/ski-day.js','worker/d1-budget.js','worker/schema-maintenance.js','worker/storage-migration.js','worker/scheduler.js','worker/storage-runtime.js','worker/storage-control.js','worker/resorts.js','worker/vail-receipts.js','worker/lift-terrain.js','worker/facebook-operations.js','worker/subscriptions.js','worker/email-access.js','worker/delivery.js','worker/monitor.js','worker/push.js'];
// The flat bundle strips import declarations. Fail the build rather than
// publish a handler whose imported module was forgotten in this list.
for(const f of [...moduleFiles,'worker/index.js']){
 for(const match of fs.readFileSync(f,'utf8').matchAll(/^import .* from '\.\/(.*\.js)';$/gm)){
  if(!moduleFiles.includes('worker/'+match[1]))throw Error('Missing bundled module '+match[1]+' imported by '+f);
 }
}
const modules=moduleFiles.map(f=>cleanModule(fs.readFileSync(f,'utf8'))).join('\n');
// Content hash of the shipped source, so production can be compared with this checkout.
const pictures=JSON.stringify(readPictures());
const brandFiles={'/ridgepop-mark.svg':['ridgepop-mark.svg','image/svg+xml'],'/tahoe-icon.svg':['tahoe-icon.svg','image/svg+xml'],'/apple-touch-icon.png':['apple-touch-icon.png','image/png'],'/favicon.ico':['favicon.ico','image/x-icon'],'/ridgepop-192.png':['ridgepop-192.png','image/png'],'/ridgepop-512.png':['ridgepop-512.png','image/png'],'/ridgepop-maskable-512.png':['ridgepop-maskable-512.png','image/png'],'/ridgepop-share-v1.png':['ridgepop-share.png','image/png']};
const brandAssets=JSON.stringify(Object.fromEntries(Object.entries(brandFiles).map(([path,[file,type]])=>[path,{type,base64:fs.readFileSync('assets/icon/'+file).toString('base64')}])));
const labs=fs.readFileSync('labs.html','utf8');
// Migration bytes and the binding manifest are part of the deployment, not
// an incidental copy step. Include them in production identity.
const migrationArtifact=migrationFiles('drizzle');
const hostingManifest=fs.readFileSync('.openai/hosting.json');
const buildId=createHash('sha256').update(modules).update(pictures).update(brandAssets).update(labs).update(fs.readFileSync('worker/index.js')).update(page).update(hostingManifest).update(JSON.stringify(migrationArtifact.map(([path,bytes])=>[path,createHash('sha256').update(bytes).digest('hex')]))).digest('hex').slice(0,12);
publishFile('dist/build-id.txt',buildId+'\n');
const server=modules+'\n'+fs.readFileSync('worker/index.js','utf8').replace(/^import .* from '\.\/.*\.js';\n/gm,'').replace('"__PAGE__"',()=>JSON.stringify(page.replaceAll('__RIDGEPOP_APP_BUILD__',buildId))).replace('"__BUILD_ID__"',JSON.stringify(buildId)).replace('"__BLOG_PICTURES__"',()=>pictures).replace('"__BRAND_ASSETS__"',()=>brandAssets).replace('"__LABS_PAGE__"',()=>JSON.stringify(labs));
publishFile('dist/server/index.js',server);
publishFile('dist/.openai/hosting.json',hostingManifest);
for(const [file,bytes] of migrationArtifact){
 const target='dist/.openai/drizzle/'+file;fs.mkdirSync(target.slice(0,target.lastIndexOf('/')),{recursive:true});publishFile(target,bytes);
}
console.log('Built Ridgepop Worker '+buildId);

// Prepared direct-Cloudflare background runner; Sites deployment is unchanged.
fs.mkdirSync('dist/background',{recursive:true});
const feedSource=fs.readFileSync('worker/index.js','utf8').split('const ROADS=')[1].split('const siteHandler=')[0];
const background=modules+'\nconst ROADS='+feedSource+'\n'+fs.readFileSync('cloudflare/import.mjs','utf8')+'\n'+fs.readFileSync('cloudflare/worker.mjs','utf8');
publishFile('dist/background/index.js',background);
