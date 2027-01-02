// Read-only comparison of an already-built worker with independently fetched
// public listings. No deployed URL, database, account, or notification binding.
// Run npm run build first, then node scripts/check-candidate.mjs.
// --forecast-only checks both quantitative snowfall and seven-day outlook
// fields and served-page choice replay with the same NWS responses, without re-reading 511.
// --resorts-only checks official numeric snow and detailed lift/trail listings.
// --corridor-only checks each of four Mt. Rose reference forecasts and alerts.
// --pavement-only retains both gates but requires the coordinated pavement audit
// to supply a publisher-guarded Worker transport.
// Each direct comparison keeps its own source and application publication clocks.
import {pathToFileURL} from 'node:url';
import {readFile} from 'node:fs/promises';
import {checkLiveCheckpointAgreement} from './live-checkpoint-agreement.mjs';
import {checkLiveNevadaAgreement} from './live-nevada-agreement.mjs';
import {createNevadaAuditSession} from './nevada-audit-reader.mjs';
import {checkLiveNevadaSignAgreement} from './live-nevada-sign-agreement.mjs';
import {checkLiveNevadaWeatherAgreement} from './live-nevada-weather-agreement.mjs';
import {checkLiveDirectRWIS} from './live-nevada-rwis-agreement.mjs';
import {checkLivePatrolAgreement} from './live-nevada-patrol-agreement.mjs';
import {checkLiveSnowAgreement} from './live-snow-agreement.mjs';
import {checkLiveOperationsAgreement} from './live-operations-agreement.mjs';
import {checkLiveGridAgreement} from './live-grid-agreement.mjs';
import {checkCapturedSkiChoice} from './ski-choice-replay.mjs';
import {checkRoseRoute} from './live-rose-route-agreement.mjs';
import {checkLivePavementAgreement} from './live-pavement-agreement.mjs';
import {checkLivePavementAlternates} from './live-pavement-alternates.mjs';
const origin='https://candidate.invalid';
const deferredPavement=new Set(['pavement','pavementAlternates']);
const deferredNevada=new Set(['nevada','nevadaSigns','nevadaWeather','nevadaDirectRWIS','nevadaPatrol']);
const publicPaths=new Set(['/','/api/version','/api/pavement','/api/chain-points','/api/snow','/api/lift-terrain','/api/storm-base','/api/storm-mid','/api/storm-brief','/api/return-weather-rose']);
const comparisons=[['checkpoints',checkLiveCheckpointAgreement,'checkpoint-source-agreement-verified'],['nevada',checkLiveNevadaAgreement,'nevada-listing-agreement-verified'],['nevadaSigns',checkLiveNevadaSignAgreement,'nevada-sign-listing-agreement-verified'],['nevadaWeather',checkLiveNevadaWeatherAgreement,'nevada-weather-listing-verified'],['nevadaDirectRWIS',checkLiveDirectRWIS,'direct-rwis-agreement-verified'],['nevadaPatrol',({fetcher,origin,clock})=>checkLivePatrolAgreement({fetcher,base:origin,now:clock}),'patrol-listing-agreement-verified'],['snow',checkLiveSnowAgreement,'snow-listing-agreement-verified'],['operations',checkLiveOperationsAgreement,'operations-listing-agreement-verified'],['grid',checkLiveGridAgreement,'grid-source-agreement-verified'],['roseCorridor',checkRoseRoute,'rose-route-agreement-verified'],['pavement',({fetcher,origin,clock,pavementSession})=>checkLivePavementAgreement({fetcher,origin,clock,pavementSession}),'pavement-coverage-verified'],['pavementAlternates',checkLivePavementAlternates,'alternate-listing-agreement-verified']];
export function readOnlyCandidateFetcher(worker,sourceFetch=fetch){
 return async (url,options={})=>{
  const p=new URL(url);
  if((options.method||'GET').toUpperCase()!=='GET'||options.body!=null)throw Error('Candidate comparison is read-only');
  if(p.origin===origin){
   if(!publicPaths.has(p.pathname)||p.search||p.hash)throw Error('Only public comparison endpoints are allowed');
   return worker.fetch(new Request(url,{method:'GET',headers:options.headers}),{});
  }
  if(['www.nvroads.com','prod-nv.ibi511.com'].includes(p.hostname))throw Error('Nevada 511 requires a verified shared provider pause');
  if(p.protocol!=='https:')throw Error('Only HTTPS public source reads are allowed');
  return sourceFetch(url,options);
 };
}
export async function checkCandidate({worker,sourceFetch=fetch,clock=Date.now,profile='all',expectedBuild=null,wait,pavementSession=null}={}){
 if(!['all','forecast','resorts','corridor','pavement'].includes(profile))throw Error('Unknown candidate comparison profile');
 const selected=profile==='forecast'?comparisons.filter(([name])=>name==='grid'):profile==='resorts'?comparisons.filter(([name])=>['snow','operations'].includes(name)):profile==='corridor'?comparisons.filter(([name])=>name==='roseCorridor'):profile==='pavement'?comparisons.filter(([name])=>['pavement','pavementAlternates'].includes(name)):comparisons;
 const gates=[...selected.map(([name,,status])=>[name,status]),...(selected.some(([name])=>name==='grid')?[['skiOutlook','ski-outlook-source-agreement-verified'],['skiChoice','ski-choice-replay-verified']]:[])];
 const startedAt=new Date(clock()).toISOString(),fetcher=readOnlyCandidateFetcher(worker,sourceFetch),results={},session=createNevadaAuditSession(clock);
 const versionResponse=await fetcher(origin+'/api/version'),version=versionResponse.ok?await versionResponse.json():{};
 const candidateBuild=version.build??null,buildVerified=typeof candidateBuild==='string'&&/^[a-f0-9]{12}$/.test(candidateBuild)&&(expectedBuild===null||candidateBuild===expectedBuild);
 if(!buildVerified)return {candidateBuild,expectedBuild,buildVerified,profile,startedAt,checkedAt:new Date(clock()).toISOString(),status:'candidate-build-unverified',matched:0,total:gates.length,results};
 // Sequential independent comparisons avoid a large simultaneous burst of
 // official source requests. Each gate has its own real retrieval clock.
 for(const [name,check] of selected){
  // The unbound worker would bypass the independent auditor's persisted 511
  // pause. Keep the gates visible and incomplete; use the guarded live
  // comparison and captured NDOT replay instead.
  if(deferredNevada.has(name)){results[name]={status:'comparison-deferred-provider-pause-unverified',error:'Unbound candidate cannot verify the shared Nevada 511 pause. Use the guarded live audit and captured NDOT replay.'};continue}
  if(deferredPavement.has(name)&&!pavementSession){results[name]={status:'comparison-deferred-provider-pause-unverified',error:'Use the coordinated pavement audit, which guards the compiled worker transport and independent comparators with the same publisher pauses.'};continue}
  try{
   let capture=null;
   const result=await check({fetcher,origin,clock,session,pavementSession,...(name==='grid'?{onSkiCapture:c=>{capture=c}}:{}),...(wait?{wait}:{})});
   if(name==='grid'){
    const {skiOutlook,...grid}=result;results.grid=grid;results.skiOutlook=skiOutlook??{status:'comparison-unavailable',error:'No independent outlook result'};
    results.skiChoice=await checkCapturedSkiChoice({capture,fetcher,origin,buildBefore:candidateBuild,localCandidate:true});
   }else results[name]=result;
  }catch(e){results[name]={status:'comparison-unavailable',error:String(e.message)};if(name==='grid'){results.skiOutlook={status:'comparison-unavailable',error:'Grid/outlook comparison failed'};results.skiChoice={status:'comparison-unavailable',error:'No captured independent decision input'}}}
 }
 const matched=gates.filter(([name,status])=>results[name]?.status===status).length;
 return {candidateBuild,expectedBuild,buildVerified,profile,startedAt,checkedAt:new Date(clock()).toISOString(),status:matched===gates.length?'candidate-listing-agreement-verified':'candidate-listing-agreement-incomplete',matched,total:gates.length,scope:'Local built worker only, with no persistent archive. '+(profile==='resorts'?'Official numeric snow and named lift/trail inventories verified separately, with exact publication issues. ':profile==='corridor'?'Four independently checked Mt. Rose corridor reference forecasts and alerts; exact hourly and grid publication clocks. ':profile==='pavement'?'Known direct pavement stations and alternate distributor/quarantine agreement are separate gates; missing observations remain unknown. ': 'Grid listing, seven-day weather fields and isolated served-page ranking are separate gates; unknown source fields remain unknown. '+(profile==='all'?'Five Nevada gates deferred because the unbound candidate cannot verify shared provider pauses. ':''))+'No proof of physical ski access, travel safety, archive persistence, production deployment, or full Storm Watch acceptance.',results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2);if(args.length>1||args.length&&!['--forecast-only','--resorts-only','--corridor-only','--pavement-only'].includes(args[0]))throw Error('Usage: node scripts/check-candidate.mjs [--forecast-only|--resorts-only|--corridor-only|--pavement-only]');
 const {default:worker}=await import('../dist/server/index.js');
 const expectedBuild=(await readFile(new URL('../dist/build-id.txt',import.meta.url),'utf8')).trim();
 const result=await checkCandidate({worker,expectedBuild,profile:args[0]==='--forecast-only'?'forecast':args[0]==='--resorts-only'?'resorts':args[0]==='--corridor-only'?'corridor':args[0]==='--pavement-only'?'pavement':'all'});console.log(JSON.stringify(result));if(result.status!=='candidate-listing-agreement-verified')process.exitCode=1;
}
