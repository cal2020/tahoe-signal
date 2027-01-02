// Run all independent public 511 comparisons in one audit session. A real
// provider denial is shared; each check retains its own attempts, scope, and
// unknown denominator. Independent non-511 audit steps still run separately.
import {createNevadaAuditSession,normalizeNevadaAuditPause} from './nevada-audit-reader.mjs';
import {checkLiveNevadaAgreement} from './live-nevada-agreement.mjs';
import {checkLiveNevadaWeatherAgreement} from './live-nevada-weather-agreement.mjs';
import {checkLiveNevadaSignAgreement} from './live-nevada-sign-agreement.mjs';
import {pathToFileURL} from 'node:url';
import {readFile,writeFile,rename,appendFile,lstat} from 'node:fs/promises';
const checks=[
 ['segments-and-closures','nevada-listing-agreement-verified',checkLiveNevadaAgreement],
 ['weather-stations','nevada-weather-listing-verified',checkLiveNevadaWeatherAgreement],
 ['message-signs','nevada-sign-listing-agreement-verified',checkLiveNevadaSignAgreement]
];
export async function checkLiveNevadaPublicAudit({fetcher=fetch,origin,clock=Date.now,session=createNevadaAuditSession(clock),pauseState='session-only'}={}){
 const reports=[];
 for(const [check,requiredStatus,run] of checks){
  let result;
  try{result=await run({fetcher,origin,clock,session})}
  catch(error){result={status:'audit-execution-error',checkedAt:new Date(clock()).toISOString(),error:error?.name||'Error',accessBlocked:session.blocked()}}
  reports.push({auditCheck:check,requiredStatus,...result,auditPauseState:pauseState});
 }
 return reports;
}
// The CI cache contains only a sanitized refusal receipt. It never contains
// source rows, credentials or raw response headers; invalid storage cannot
// establish permission to re-query a potentially paused publisher.
export async function readNevadaAuditPause(file,clock=Date.now){
 try{
  const info=await lstat(file);
  if(!info.isFile()||info.size>4096)return {state:'invalid',priorDenial:null,pauseStateUnverified:true};
  const value=normalizeNevadaAuditPause(JSON.parse(await readFile(file,'utf8')),clock());
  if(!value)return {state:'invalid',priorDenial:null,pauseStateUnverified:true};
  return {state:Date.parse(value.retryAt)>clock()?'restored-active':'restored-expired',priorDenial:value,pauseStateUnverified:false};
 }catch(error){
  return error?.code==='ENOENT'?{state:'no-cached-receipt',priorDenial:null,pauseStateUnverified:false}:{state:'unreadable',priorDenial:null,pauseStateUnverified:true};
 }
}
export async function writeNevadaAuditPause(file,session,clock=Date.now){
 if(!session.newDenial())return false;
 const value=normalizeNevadaAuditPause(session.blocked(),clock());
 if(!value)return false;
 await writeFile(file+'.tmp',JSON.stringify(value)+'\n',{mode:0o600});
 await rename(file+'.tmp',file);return true;
}
export async function resolveNevadaAuditPause({file,seed,restoreFailed=false,cacheExpected=false,clock=Date.now}={}){
 let loaded=restoreFailed?{state:'restore-failed',pauseStateUnverified:true}:file?await readNevadaAuditPause(file,clock):{state:'session-only'};
 if(loaded.state==='no-cached-receipt'&&cacheExpected)loaded={state:'restored-file-missing',pauseStateUnverified:true};
 // Independently observed pre-cache refusal seeds the first run only.
 // Its original clock is immutable; it expires without extending itself.
 if(loaded.state==='no-cached-receipt'&&seed){
  const initial=await readNevadaAuditPause(seed,clock);
  loaded=initial.priorDenial?{...initial,state:initial.state==='restored-active'?'historical-seed-active':'historical-seed-expired'}:{state:'historical-seed-unverified',pauseStateUnverified:true};
 }
 return loaded;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2),i=args.indexOf('--pause-file'),file=i<0?null:args[i+1],seedIndex=args.indexOf('--pause-seed'),seed=seedIndex<0?null:args[seedIndex+1];
 if(i>=0&&!file||seedIndex>=0&&!seed)throw Error('Missing audit pause file');
 const loaded=await resolveNevadaAuditPause({file,seed,restoreFailed:args.includes('--pause-state-unavailable'),cacheExpected:args.includes('--pause-cache-expected')});
 const session=createNevadaAuditSession(Date.now,loaded);
 const reports=await checkLiveNevadaPublicAudit({session,pauseState:loaded.state});
 for(const report of reports)console.log(JSON.stringify(report));
 let written=false;
 if(file)try{written=await writeNevadaAuditPause(file,session)}catch{console.error('Independent audit pause receipt could not be saved');process.exitCode=1}
 if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,'new_denial='+String(written)+'\n');
 if(reports.some(report=>report.status!==report.requiredStatus)||loaded.pauseStateUnverified)process.exitCode=1;
}
