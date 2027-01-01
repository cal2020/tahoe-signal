import fs from 'node:fs';
import {createCameraAnalysis} from './camera-analysis.mjs';
import {withPosts} from './blog.mjs';
const site='https://tahoe-signal.escape4242.chatgpt.site';
const brand='https://ridgepop.com';
let html=withPosts(fs.readFileSync('app.html','utf8').replace('/*__CAMERA_ANALYSIS__*/null',()=>'('+createCameraAnalysis.toString()+')()')).replace('__TAHOE_TOPO__','data:image/jpeg;base64,'+fs.readFileSync('assets/tahoe-usgs-topo.jpg').toString('base64'));
// Public reads go to the same durable backend without credentials. Subscription
// changes stay on its original origin, where existing sessions remain private.
// Private email links and phone notifications belong to the main site, so this copy says where they are.
const bootstrap=`<script>window.tahoePublicCopy=true;document.documentElement.classList.add('public-copy')</script><script>const nativeFetch=window.fetch.bind(window);window.fetch=(input,options={})=>{if(typeof input==='string'&&input.startsWith('/api/'))return nativeFetch('${site}'+input,{...options,credentials:'omit'});return nativeFetch(input,options)};</script>`;
html=html.replace('<head>','<head>'+bootstrap).replace('href="/alerts"','href="#alerts"');
// Preserve normal anchor fallbacks on the GitHub Pages project subpath.
html=html.replaceAll('href="/"','href="#overview"').replaceAll('href="/sources"','href="#sources"');
html=html.replace(/href="\/(roads|mountains|sources|alerts|history|cameras|weather)"/g,'href="#$1"');
html=html.replace('<body>','<body>'+['overview','roads','mountains','sources','alerts','history','cameras','weather','blog'].map(id=>'<span hidden id="'+id+'"></span>').join(''));
html=html.replace(/(href|src)="\/(tahoe\.webmanifest|privacy|apple-touch-icon\.png|favicon\.ico|tahoe-icon\.svg|ridgepop-mark\.svg|ridgepop-192\.png)(?=[?"])/g,'$1="'+brand+'/$2');
fs.mkdirSync('dist/public' ,{recursive:true});fs.writeFileSync('dist/public/index.html',html);
console.log('Built public GitHub Pages dashboard');
