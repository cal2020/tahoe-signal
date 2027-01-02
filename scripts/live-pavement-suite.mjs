// Coordinate the live direct/alternate and compiled candidate comparisons.
// Only the isolated CLI process temporarily wraps global fetch for the built
// worker. Independent direct reads use the original transport, not worker
// responses; both share the same publisher request guard and refusal ledger.
import {pathToFileURL} from 'node:url';
import {readFile,writeFile,rename,appendFile,lstat} from 'node:fs/promises';
import {createPavementAuditSession,normalizePavementPause} from './pavement-audit-session.mjs';
import {PUBLIC_ORIGIN} from './live-site-origin.mjs';
import {checkLivePavementAgreement} from './live-pavement-agreement.mjs';
import {checkLivePavementAlternates} from './live-pavement-alternates.mjs';
import {checkCandidate} from './check-candidate.mjs';
export async function readPavementAuditPause(file,{restoreFailed=false,cacheExpected=false,clock=Date.now}={}){
 if(restoreFailed)return {state:'restore-failed',pauseStateUnverified:true};
 if(!file)return {state:'session-only'};
 try{
  const info=await lstat(file);
  if(!info.isFile()||info.size>8192)throw Error('Invalid receipt file');
  const raw=JSON.parse(await readFile(file,'utf8'));
  if(!Array.isArray(raw)||raw.length>3)throw Error('Invalid receipt list');
  const priorDenials=raw.map(r=>normalizePavementPause(r,clock()));
  if(priorDenials.some(r=>!r)||new Set(priorDenials.map(r=>r.provider)).size!==priorDenials.length)throw Error('Invalid receipt');
  return {state:'restored',priorDenials};
 }catch(error){
  if(error?.code==='ENOENT'&&!cacheExpected)return {state:'no-cached-receipt'};
  return {state:error?.code==='ENOENT'?'restored-file-missing':'unverified',pauseStateUnverified:true};
 }
}
export async function writePavementAuditPause(file,session){
 if(!file||!session.changed())return false;
 await writeFile(file+'.tmp',JSON.stringify(session.receipts())+'\n',{mode:0o600});
 await rename(file+'.tmp',file);return true;
}
export async function checkCoordinatedPavement({fetcher=fetch,origin=PUBLIC_ORIGIN,clock=Date.now,pavementSession=createPavementAuditSession(clock),pauseState='session-only',loadWorker,expectedBuild}={}){
 const reports=[];
 const capture=async (auditCheck,requiredStatus,run)=>{
  let result;
  try{result=await run()}catch(error){result={status:'audit-execution-error',error:error?.name||'Error',checkedAt:new Date(clock()).toISOString()}}
  reports.push({auditCheck,requiredStatus,...result,auditPauseState:pauseState,publisherPauses:pavementSession.receipts(),unverifiedProviders:pavementSession.unverified()});
 };
 // A paused publisher must not trigger repeated requests to the production
 // aggregate route. Retain the original application snapshot in that case.
 let snapshot=null;
 const liveFetch=async(input,options)=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(url.href!==origin+'/api/pavement')return fetcher(input,options);
  if(snapshot&&['direct','iem','madis'].some(p=>pavementSession.restriction(p)))return snapshot.clone();
  const response=await fetcher(input,options);
  if(response.ok)snapshot=response.clone();
  return response;
 };
 await capture('direct','pavement-coverage-verified',()=>checkLivePavementAgreement({fetcher:liveFetch,origin,clock,pavementSession}));
 await capture('alternates','alternate-listing-agreement-verified',()=>checkLivePavementAlternates({fetcher:liveFetch,origin,clock,pavementSession}));
 await capture('candidate','candidate-listing-agreement-verified',async()=>{
  // This CLI runs a real compiled local Worker. The wrapper filters its
  // outbound provider requests even if it has no production D1 binding.
  const previous=globalThis.fetch;
  try{
   globalThis.fetch=pavementSession.wrap(fetcher);
   const worker=await loadWorker();
   return await checkCandidate({worker,sourceFetch:fetcher,clock,profile:'pavement',expectedBuild,pavementSession});
  }finally{globalThis.fetch=previous}
 });
 return reports;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2),idx=args.indexOf('--pause-file'),file=idx<0?null:args[idx+1];
 if(idx>=0&&!file)throw Error('Missing pause file');
 const loaded=await readPavementAuditPause(file,{restoreFailed:args.includes('--pause-state-unavailable'),cacheExpected:args.includes('--pause-cache-expected')});
 const session=createPavementAuditSession(Date.now,loaded);
 const expectedBuild=(await readFile(new URL('../dist/build-id.txt',import.meta.url),'utf8')).trim();
 const reports=await checkCoordinatedPavement({pavementSession:session,pauseState:loaded.state,expectedBuild,loadWorker:async()=>(await import('../dist/server/index.js')).default});
 for(const report of reports)console.log(JSON.stringify(report));
 let written=false;
 try{written=await writePavementAuditPause(file,session)}catch{console.error('Pavement audit pause could not be saved');process.exitCode=1}
 if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,'new_denial='+String(written)+'\n');
 if(loaded.pauseStateUnverified||reports.some(r=>r.status!==r.requiredStatus))process.exitCode=1;
}
