// Run all independent public 511 comparisons in one audit session. A real
// provider denial is shared; each check retains its own attempts, scope, and
// unknown denominator. Independent non-511 audit steps still run separately.
import {createNevadaAuditSession} from './nevada-audit-reader.mjs';
import {checkLiveNevadaAgreement} from './live-nevada-agreement.mjs';
import {checkLiveNevadaWeatherAgreement} from './live-nevada-weather-agreement.mjs';
import {checkLiveNevadaSignAgreement} from './live-nevada-sign-agreement.mjs';
import {pathToFileURL} from 'node:url';
const checks=[
 ['segments-and-closures','nevada-listing-agreement-verified',checkLiveNevadaAgreement],
 ['weather-stations','nevada-weather-listing-verified',checkLiveNevadaWeatherAgreement],
 ['message-signs','nevada-sign-listing-agreement-verified',checkLiveNevadaSignAgreement]
];
export async function checkLiveNevadaPublicAudit({fetcher=fetch,origin,clock=Date.now}={}){
 const session=createNevadaAuditSession(clock),reports=[];
 for(const [check,requiredStatus,run] of checks){
  let result;
  try{result=await run({fetcher,origin,clock,session})}
  catch(error){result={status:'audit-execution-error',checkedAt:new Date(clock()).toISOString(),error:error?.name||'Error',accessBlocked:session.blocked()}}
  reports.push({auditCheck:check,requiredStatus,...result});
 }
 return reports;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const reports=await checkLiveNevadaPublicAudit();
 for(const report of reports)console.log(JSON.stringify(report));
 if(reports.some(report=>report.status!==report.requiredStatus))process.exitCode=1;
}
