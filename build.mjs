import fs from 'node:fs';
fs.mkdirSync('dist/server',{recursive:true});
fs.mkdirSync('dist/.openai',{recursive:true});
const page=fs.readFileSync('app.html','utf8');
const server=fs.readFileSync('worker/resorts.js','utf8')+'\n'+fs.readFileSync('worker/monitor.js','utf8').replace(/^import .* from '\.\/.*\.js';\n/gm,'')+'\n'+fs.readFileSync('worker/index.js','utf8').replace(/^import .* from '\.\/.*\.js';\n/gm,'').replace('"__PAGE__"',JSON.stringify(page));
fs.writeFileSync('dist/server/index.js',server);
fs.copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
console.log('Built Tahoe Signal Worker');

// Prepared direct-Cloudflare background runner; Sites deployment is unchanged.
fs.mkdirSync('dist/background',{recursive:true});
const feedSource=fs.readFileSync('worker/index.js','utf8').split('const ROADS=')[1].split('export default')[0];
const background=fs.readFileSync('worker/resorts.js','utf8')+'\n'+fs.readFileSync('worker/monitor.js','utf8').replace(/^import .* from '\.\/.*\.js';\n/gm,'')+'\nconst ROADS='+feedSource+'\n'+fs.readFileSync('cloudflare/import.mjs','utf8')+'\n'+fs.readFileSync('cloudflare/worker.mjs','utf8');
fs.writeFileSync('dist/background/index.js',background);
