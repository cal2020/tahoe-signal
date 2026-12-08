import fs from 'node:fs';
const site='https://tahoe-signal.escape4242.chatgpt.site';
let html=fs.readFileSync('app.html','utf8');
// Public reads go to the same durable backend without credentials. Subscription
// changes stay on its original origin, where existing sessions remain private.
const bootstrap=`<script>const nativeFetch=window.fetch.bind(window);window.fetch=(input,options={})=>{if(typeof input==='string'&&input.startsWith('/api/')){if(input==='/api/subscription')return Promise.resolve(new Response(JSON.stringify({signedIn:false,signInUrl:'${site}/#alerts'}),{headers:{'Content-Type':'application/json'}}));return nativeFetch('${site}'+input,{...options,credentials:'omit'});}return nativeFetch(input,options)};</script>`;
html=html.replace('<head>','<head>'+bootstrap).replace('href="/signin-with-chatgpt?return_to=%2F%23alerts"','href="'+site+'/#alerts"').replace('Continue with ChatGPT</a>','Manage email alerts</a>').replace('Continue with ChatGPT to use your account email. No new password or email verification message is needed.','Manage your private subscription on our existing alert service. Your saved choices and email delivery continue there.').replace('href="/alerts"','href="#alerts"');
// Preserve normal anchor fallbacks on the GitHub Pages project subpath.
html=html.replaceAll('href="/"','href="#overview"').replaceAll('href="/sources"','href="#sources"');
html=html.replace(/href="\/(roads|mountains|sources|alerts|history|cameras|weather)"/g,'href="#$1"');
html=html.replace('<body>','<body>'+['overview','roads','mountains','sources','alerts','history','cameras','weather'].map(id=>'<span hidden id="'+id+'"></span>').join(''));
fs.mkdirSync('dist/public' ,{recursive:true});fs.writeFileSync('dist/public/index.html',html);
console.log('Built public GitHub Pages dashboard');
