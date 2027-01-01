import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../dist/server/index.js';
const get=(path,method='GET',host='ridgepop.com')=>worker.fetch(new Request('https://'+host+path,{method}),{},{waitUntil(){}});
const file=name=>readFileSync(new URL('../assets/icon/'+name,import.meta.url));
const bytes=async response=>Buffer.from(await response.arrayBuffer());
const paths={
 '/apple-touch-icon.png':['apple-touch-icon.png','image/png'],
 '/favicon.ico':['favicon.ico','image/x-icon'],
 '/tahoe-icon.svg':['tahoe-icon.svg','image/svg+xml'],
 '/ridgepop-mark.svg':['ridgepop-mark.svg','image/svg+xml'],
 '/ridgepop-192.png':['ridgepop-192.png','image/png'],
 '/ridgepop-512.png':['ridgepop-512.png','image/png'],
 '/ridgepop-maskable-512.png':['ridgepop-maskable-512.png','image/png'],
 '/ridgepop-share-v1.png':['ridgepop-share.png','image/png'],
};
test('all brand assets are public, correctly typed, byte-exact, HEAD-safe and identical on legacy hosts',async()=>{
 for(const [path,[name,type]] of Object.entries(paths)){
  for(const host of ['ridgepop.com','tahoe-signal.escape4242.chatgpt.site']){
   const r=await get(path+'?v=powder-pop-1','GET',host);assert.equal(r.status,200,path);assert.equal(r.headers.get('Content-Type'),type);assert.ok((await bytes(r)).equals(file(name)),path+' does not match the approved asset');
   const h=await get(path,'HEAD',host);assert.equal(h.status,200);assert.equal((await bytes(h)).length,0);assert.equal(h.headers.get('Content-Type'),type);
  }
  assert.equal((await get(path,'POST')).status,405);
 }
 const page=await(await get('/')).text(),named=[...page.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g)].map(m=>m[1].split('?')[0]);
 const manifest=await(await get('/tahoe.webmanifest')).json();
 for(const path of [...named,...manifest.icons.map(i=>i.src)])assert.ok(paths[path],path);
 assert.ok(manifest.icons.some(i=>i.sizes==='192x192'&&i.purpose==='any'));assert.ok(manifest.icons.some(i=>i.sizes==='512x512'&&i.purpose==='any'));assert.ok(manifest.icons.some(i=>i.sizes==='512x512'&&i.purpose==='maskable'));
 assert.equal(manifest.id,'/');assert.equal(manifest.start_url,'/#overview');
});
test('raster dimensions, opacity and favicon sizes are correct',()=>{
 for(const [name,w,h] of [['apple-touch-icon.png',180,180],['ridgepop-192.png',192,192],['ridgepop-512.png',512,512],['ridgepop-maskable-512.png',512,512],['ridgepop-share.png',1200,630]]){
  const png=file(name);assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[w,h],name);
  assert.ok([2,3].includes(png[25]),name+' must be opaque');assert.equal(png.includes(Buffer.from('tRNS')),false)
 }
 const ico=file('favicon.ico'),sizes=Array.from({length:ico.readUInt16LE(4)},(_,i)=>ico[6+16*i]).sort((a,b)=>a-b);assert.deepEqual(sizes,[16,32,48]);
});
test('the approved Powder Pop mountain and sparkle have a simplified small-tab rendition',()=>{
 const svg=file('tahoe-icon.svg').toString();
 assert.match(svg,/\.s\{display:none\}@media\(max-width:47px\)\{\.s\{display:inline\}\.l\{display:none\}\}/);
 assert.match(svg,/<g class="l">/);assert.match(svg,/<g class="s">/);assert.doesNotMatch(svg,/<script|href=|on\w+=/);
 const mark=file('ridgepop-mark.svg').toString();assert.match(mark,/#c5eb7d/);assert.match(mark,/#d8f8ff/);assert.match(mark,/#173a2d/);assert.doesNotMatch(mark,/<script|href=|on\w+=/);
});
test('brand lockups, motion accessibility, SEO and unfurl metadata stay consistent',async()=>{
 for(const host of ['ridgepop.com','tahoe-signal.escape4242.chatgpt.site']){
  const page=await(await get('/','GET',host)).text();
  assert.equal((page.match(/src="\/ridgepop-mark.svg"/g)||[]).length,2);
  assert.match(page,/class="brand-name">ridge<b>pop<\/b>/);
  assert.match(page,/prefers-reduced-motion:reduce[^}]*brand-mark/);
  assert.match(page,/classList.add\('brand-popping'\)/);
  assert.match(page,/rel="canonical" href="https:\/\/ridgepop.com\//);
  assert.match(page,/property="og:url" content="https:\/\/ridgepop.com\//);
  assert.match(page,/property="og:image" content="https:\/\/ridgepop.com\/ridgepop-share-v1.png"/);
  assert.match(page,/name="twitter:card" content="summary_large_image"/);
  assert.match(page,/property="og:image:width" content="1200"/);assert.match(page,/property="og:image:height" content="630"/);
  const ld=JSON.parse(page.match(/<script[^>]*type="application\/ld\+json">([^<]+)<\/script>/)[1]);assert.equal(ld['@graph'][0].name,'Ridgepop');assert.equal(ld['@graph'][1].logo.url,'https://ridgepop.com/ridgepop-512.png');
  const labs=await(await get('/labs/','GET',host)).text();assert.match(labs,/class="ridgepop-wordmark">ridge<b>pop/);assert.match(labs,/href="https:\/\/ridgepop.com\//);
 }
 const robots=await(await get('/robots.txt')).text(),sitemap=await(await get('/sitemap.xml')).text();assert.match(robots,/Sitemap: https:\/\/ridgepop.com\/sitemap.xml/);assert.match(robots,/Disallow: \/api\//);assert.match(sitemap,/<loc>https:\/\/ridgepop.com\/<\/loc>/);
});
