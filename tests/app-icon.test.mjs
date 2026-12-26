import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../dist/server/index.js';
const get=(path,method='GET')=>worker.fetch(new Request('https://tahoe.example'+path,{method}),{},{waitUntil(){}});
const file=name=>readFileSync(new URL('../assets/icon/'+name,import.meta.url));
const bytes=async response=>Buffer.from(await response.arrayBuffer());

test('every icon the page and the manifest name is served as the file in assets/icon',async()=>{
 const icons=[['/apple-touch-icon.png','apple-touch-icon.png','image/png'],['/favicon.ico','favicon.ico','image/x-icon']];
 for(const [path,name,type] of icons){const r=await get(path);assert.equal(r.status,200,path);assert.equal(r.headers.get('Content-Type'),type);assert.ok((await bytes(r)).equals(file(name)),path+' is not the file in assets/icon')}
 const svg=await get('/tahoe-icon.svg');assert.equal(svg.headers.get('Content-Type'),'image/svg+xml');assert.equal(await svg.text(),file('tahoe-icon.svg').toString().trim());
 const page=readFileSync(new URL('../app.html',import.meta.url),'utf8'),named=[...page.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g)].map(m=>m[1]);
 const manifest=await (await get('/tahoe.webmanifest')).json();
 assert.deepEqual([...new Set([...named,...manifest.icons.map(i=>i.src)])].sort(),['/apple-touch-icon.png','/tahoe-icon.svg']);
});
test('the touch icon is 180 px and opaque, and the favicon holds the three tab sizes',()=>{
 const png=file('apple-touch-icon.png');assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[180,180]);
 assert.ok([2,3].includes(png[25]),'no alpha channel: iPhones paint transparent parts black');assert.equal(png.includes(Buffer.from('tRNS')),false);
 const ico=file('favicon.ico'),sizes=Array.from({length:ico.readUInt16LE(4)},(_,i)=>ico[6+16*i]).sort((a,b)=>a-b);assert.deepEqual(sizes,[16,32,48]);
});
test('a small tab shows the simple drawing and a large icon the full one',()=>{
 const svg=file('tahoe-icon.svg').toString();
 assert.match(svg,/\.s\{display:none\}@media\(max-width:47px\)\{\.s\{display:inline\}\.l\{display:none\}\}/);
 assert.match(svg,/<g class="l">/);assert.match(svg,/<g class="s">/);assert.doesNotMatch(svg,/<script|href=|on\w+=/);
});
