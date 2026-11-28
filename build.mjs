import fs from 'node:fs';
fs.mkdirSync('dist/server',{recursive:true});
fs.mkdirSync('dist/.openai',{recursive:true});
const page=fs.readFileSync('app.html','utf8');
const server=fs.readFileSync('worker/monitor.js','utf8')+'\n'+fs.readFileSync('worker/index.js','utf8').replace("import {monitorAPI,mcpEndpoint} from './monitor.js';",'').replace('"__PAGE__"',JSON.stringify(page));
fs.writeFileSync('dist/server/index.js',server);
fs.copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
console.log('Built Tahoe Signal Worker');
