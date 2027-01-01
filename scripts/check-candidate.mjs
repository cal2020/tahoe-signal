// Read-only comparison of an already-built worker with independently fetched
// public listings. No deployed URL, database, account, or notification binding.
// Run npm run build first, then node scripts/check-candidate.mjs.
import {pathToFileURL} from 'node:url';
import {checkLiveCheckpointAgreement} from './live-checkpoint-agreement.mjs';
import {checkLiveNevadaAgreement} from './live-nevada-agreement.mjs';
import {checkLiveNevadaSignAgreement} from './live-nevada-sign-agreement.mjs';
import {checkLiveNevadaWeatherAgreement} from './live-nevada-weather-agreement.mjs';
import {checkLiveDirectRWIS} from './live-nevada-rwis-agreement.mjs';
import {checkLivePatrolAgreement} from './live-nevada-patrol-agreement.mjs';
import {checkLiveSnowAgreement} from './live-snow-agreement.mjs';
import {checkLiveOperationsAgreement} from './live-operations-agreement.mjs';
import {checkLiveGridAgreement} from './live-grid-agreement.mjs';
import {checkLivePavementAgreement} from './live-pavement-agreement.mjs';
import {checkLivePavementAlternates} from './live-pavement-alternates.mjs';
const origin='https://candidate.invalid';
const publicPaths=new Set(['/api/version','/api/pavement','/api/chain-points','/api/nevada-roads','/api/snow','/api/lift-terrain','/api/storm-base','/api/storm-mid','/api/storm-brief']);
const comparisons=[['checkpoints',checkLiveCheckpointAgreement,'checkpoint-source-agreement-verified'],['nevada',checkLiveNevadaAgreement,'nevada-listing-agreement-verified'],['nevadaSigns',checkLiveNevadaSignAgreement,'nevada-sign-listing-agreement-verified'],['nevadaWeather',checkLiveNevadaWeatherAgreement,'nevada-weather-listing-verified'],['nevadaDirectRWIS',checkLiveDirectRWIS,'direct-rwis-agreement-verified'],['nevadaPatrol',({fetcher,origin,clock})=>checkLivePatrolAgreement({fetcher,base:origin,now:clock}),'patrol-listing-agreement-verified'],['snow',checkLiveSnowAgreement,'snow-listing-agreement-verified'],['operations',checkLiveOperationsAgreement,'operations-listing-agreement-verified'],['grid',checkLiveGridAgreement,'grid-source-agreement-verified'],['pavement',checkLivePavementAgreement,'pavement-coverage-verified'],['pavementAlternates',checkLivePavementAlternates,'alternate-listing-agreement-verified']];
export function readOnlyCandidateFetcher(worker,sourceFetch=fetch){
 return async (url,options={})=>{
  const p=new URL(url);
  if((options.method||'GET').toUpperCase()!=='GET'||options.body!=null)throw Error('Candidate comparison is read-only');
  if(p.origin===origin){
   if(!publicPaths.has(p.pathname)||p.search||p.hash)throw Error('Only public comparison endpoints are allowed');
   return worker.fetch(new Request(url,{method:'GET',headers:options.headers}),{});
  }
  if(p.protocol!=='https:')throw Error('Only HTTPS public source reads are allowed');
  return sourceFetch(url,options);
 };
}
export async function checkCandidate({worker,sourceFetch=fetch,clock=Date.now}={}){
 const startedAt=new Date(clock()).toISOString(),fetcher=readOnlyCandidateFetcher(worker,sourceFetch),results={};
 const version=await (await fetcher(origin+'/api/version')).json();
 // Sequential independent comparisons avoid a large simultaneous burst of
 // official source requests. Each gate has its own real retrieval clock.
 for(const [name,check] of comparisons){
  try{results[name]=await check({fetcher,origin,clock})}catch(e){results[name]={status:'comparison-unavailable',error:String(e.message)}}
 }
 const matched=comparisons.filter(([name,,result])=>results[name]?.status===result).length;
 return {candidateBuild:version.build??null,startedAt,checkedAt:new Date(clock()).toISOString(),status:version.build&&matched===comparisons.length?'candidate-listing-agreement-verified':'candidate-listing-agreement-incomplete',matched,total:comparisons.length,scope:'Local built worker only, with no persistent archive. Exact source listing agreement does not establish freshness, travel safety, physical ski access, deployment, or full Storm Watch acceptance.',results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {default:worker}=await import('../dist/server/index.js');
 const result=await checkCandidate({worker});console.log(JSON.stringify(result));if(result.status!=='candidate-listing-agreement-verified')process.exitCode=1;
}
