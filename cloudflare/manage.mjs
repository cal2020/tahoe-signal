import fs from 'node:fs';
import crypto from 'node:crypto';
process.stdin.setRawMode?.(true);process.stdin.setEncoding('utf8');
console.log('Ready for private deployment JSON on stdin (input hidden).');
let config=await new Promise((resolve,reject)=>{let line='';process.stdin.on('data',c=>{line+=c;let end=line.search(/[\r\n]/);if(end>=0){process.stdin.pause();try{resolve(JSON.parse(line.slice(0,end)))}catch(e){reject(e)}}})});
const account='f0190511ab635dd7f7609e3935be29ca',name='tahoe-signal-monitor',statePath='cloudflare/deployment.json';
let state=fs.existsSync(statePath)?JSON.parse(fs.readFileSync(statePath,'utf8')):{accountId:account,workerName:name};
function persist(){fs.writeFileSync(statePath,JSON.stringify(state,null,2)+'\n')}
async function api(path,method='GET',body){let r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+path,{method,headers:{Authorization:'Bearer '+config.token,...(body instanceof FormData?{}:{'Content-Type':'application/json'})},...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(60000)});let d=await r.json();if(!r.ok||d.success===false)throw Error(path+' returned '+r.status+' (codes '+(d.errors||[]).map(e=>e.code).join(',')+')');return d.result}
async function query(sql,params=[]){return api('/d1/database/'+state.databaseId+'/query','POST',{sql,params})}
async function call(path,method='GET',body){let r=await fetch(state.url+path,{method,headers:{Authorization:'Bearer '+config.serviceToken,'Content-Type':'application/json','oai-authenticated-user-id':'owner-service'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(90000)});let d=await r.json();if(!r.ok)throw Error('Backend returned '+r.status+': '+(d.error||''));return d}
try{
if(config.action==='provision'){
 if(!state.databaseId){let dbs=await api('/d1/database?name='+name),db=dbs.find(d=>d.name===name);if(!db)db=await api('/d1/database','POST',{name,primary_location_hint:'wnam'});state.databaseId=db.uuid;persist()}
 await query('CREATE TABLE IF NOT EXISTS tahoe_migrations(name TEXT PRIMARY KEY)');
 for(let file of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()){let result=await query('SELECT name FROM tahoe_migrations WHERE name=?',[file]);if(result[0].results.length)continue;let sql=fs.readFileSync('drizzle/'+file,'utf8');await query(sql);await query('INSERT INTO tahoe_migrations(name) VALUES(?)',[file])}
 let subdomain=await api('/workers/subdomain');state.url='https://'+name+'.'+subdomain.subdomain+'.workers.dev';persist();console.log(JSON.stringify(state));
}else if(config.action==='deploy'){
 let source=fs.readFileSync('dist/background/index.js','utf8'),form=new FormData();let metadata={main_module:'index.js',compatibility_date:'2026-11-27',bindings:[{type:'plain_text',name:'MONITOR_ENGINE',text:'cloudflare-cron'},{type:'d1',name:'DB',id:state.databaseId},...Object.entries({MONITOR_SERVICE_TOKEN:config.serviceToken,RESEND_API_KEY:config.resendKey,ALERT_FROM_EMAIL:'Tahoe Signal <tahoe@huckfinn.ai>',ALERT_TO_EMAIL:'escape@gmail.com'}).map(([name,text])=>({type:'secret_text',name,text}))]};form.append('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}));form.append('index.js',new Blob([source],{type:'application/javascript+module'}),'index.js');let deployed=await api('/workers/scripts/'+name,'PUT',form);await api('/workers/scripts/'+name+'/subdomain','POST',{enabled:true,previews_enabled:false});state.sourceCommit=config.sourceCommit;state.artifactSha256=crypto.createHash('sha256').update(source).digest('hex');state.deployedAt=new Date().toISOString();state.workerVersion=deployed.id||deployed.etag||null;persist();console.log(JSON.stringify({deployed:true,...state}));
}else if(config.action==='schedule'){
 let schedule=await api('/workers/scripts/'+name+'/schedules','PUT',[{cron:'* * * * *'}]);state.cron='* * * * *';persist();console.log(JSON.stringify(schedule));
}else if(config.action==='status'){
 let status=await call('/api/monitor/status');console.log(JSON.stringify(status));
}else if(config.action==='run'){
 console.log(JSON.stringify(await call('/api/monitor/run','POST')));
}else if(config.action==='test'){
 console.log(JSON.stringify(await call('/api/monitor/test-email','POST',{requestId:config.requestId})));
}else if(config.action==='receipt'){
 console.log(JSON.stringify((await query('SELECT id,state,provider_id,error FROM email_outbox WHERE id=?',['test-'+config.requestId]))[0].results));
}else if(config.action==='schedule-status'){
 console.log(JSON.stringify(await api('/workers/scripts/'+name+'/schedules')));
}else throw Error('Unknown action');
}catch(e){console.error(e.message);process.exitCode=1}finally{config=null;process.stdin.setRawMode?.(false)}
