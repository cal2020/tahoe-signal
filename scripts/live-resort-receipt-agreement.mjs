// Reconcile legacy alert inventory with current ski-area detail reports.
// A shared source publication is not proof of a shared retrieval or a current
// observation. Palisades legacy inventory covers both ski areas.
import {pathToFileURL} from 'node:url';
const scopes={heavenly:['heavenly'],kirkwood:['kirkwood'],northstar:['northstar'],palisades:['palisades','alpine']};
const status=s=>s==='Hold'||s==='On-Hold'?'Hold':s==='Closed for day'||s==='Closed'?'Closed':s;
const tidy=s=>typeof s==='string'?s.replace(/\s+/g,' ').trim():null;
function index(rows){
 const result=new Map(),conflicts=[];
 for(const row of rows){
  if(typeof row.id!=='string'||!row.id||typeof row.name!=='string'||!row.name||typeof row.status!=='string'){conflicts.push('invalid-row');continue}
  const facts={name:row.name.trim(),status:status(row.status),raw:tidy(row.rawStatus),sourceConflict:row.sourceConflict===true},prior=result.get(row.id);
  if(prior&&(prior.name!==facts.name||prior.status!==facts.status||prior.raw!==facts.raw||prior.sourceConflict!==facts.sourceConflict))conflicts.push(row.id);
  else result.set(row.id,facts);
 }
 return {result,conflicts};
}
// Legacy alerts deliberately collapse non-operating-risk labels into Unknown;
// require the exact raw source text before accepting that known classification difference.
function riskEquivalent(a,b){return a.status==='Unknown'&&a.raw!==null&&a.raw===b.raw&&((b.status==='Weather risk'&&/^Anticipated Weather Impact$/i.test(a.raw))||(b.status==='Delayed'&&/^(?:Delayed|Delay|Opening Delayed|Delayed Opening)$/i.test(a.raw)))}
export function compareResortReceipts(legacy,modern){
 const results=[];
 for(const [id,areas] of Object.entries(scopes)){
  const l=legacy?.resorts?.find(r=>r.id===id),reports=areas.map(area=>modern?.reports?.find(r=>r.id===area)),old=l?.lifts;
  const row={id,scope:areas,legacyScope:l?.liftScope??null,legacyIssued:old?.issuedAt??null,legacyObserved:l?.liftObservedAt??null,legacyStale:l?.liftStale??null,legacyCheck:l?.liftRefreshCheck??l?.liftCheck??null,modernIssues:reports.map(r=>r?.issuedAt??null),modernObserved:reports.map(r=>r?.observedAt??null),modernChecks:reports.map(r=>r?.operationCheck??null)};
  if(!Array.isArray(old?.lifts)||!old.lifts.length||reports.some(r=>!r||r.unavailable||!Array.isArray(r.lifts)||!r.lifts.length)){results.push({...row,state:'unavailable'});continue}
  const a=index(old.lifts),b=index(reports.flatMap(r=>r.lifts)),missing=[...a.result.keys()].filter(id=>!b.result.has(id)),extra=[...b.result.keys()].filter(id=>!a.result.has(id)),classificationDifferences=[],factsDisagree=[],rawDifferences=[],differenceDetails=[],publisherDisputes=[];
  for(const [id,old] of a.result){const detail=b.result.get(id);if(!detail)continue;
   if(old.sourceConflict||detail.sourceConflict)publisherDisputes.push(id);
   if(old.name!==detail.name||old.raw!==detail.raw||old.status!==detail.status){if(!riskEquivalent(old,detail))differenceDetails.push({id,legacy:old,detail});}
   if(old.name!==detail.name){factsDisagree.push(id);continue}
   if(old.raw&&detail.raw&&old.raw!==detail.raw)rawDifferences.push(id);
   if(old.status!==detail.status){if(riskEquivalent(old,detail))classificationDifferences.push({id,legacy:old.status,detail:detail.status,raw:old.raw});else factsDisagree.push(id)}
  }
  const sameIssue=Number.isFinite(Date.parse(row.legacyIssued))&&row.modernIssues.every(t=>t===row.legacyIssued),sameReceipt=Number.isFinite(Date.parse(row.legacyObserved))&&row.modernObserved.every(t=>t===row.legacyObserved),sameInventory=!missing.length&&!extra.length&&!a.conflicts.length&&!b.conflicts.length,sameStatus=sameInventory&&!factsDisagree.length&&!classificationDifferences.length,sameFacts=sameInventory&&!factsDisagree.length&&!rawDifferences.length;
  const state=!sameInventory?'inventory-disagreement':!sameFacts?'status-disagreement':!sameIssue?'different-source-issue':publisherDisputes.length?'source-disputed':l.liftStale?'historical':'matched-source-issue-and-facts';
  results.push({...row,legacyCount:a.result.size,modernCount:b.result.size,sameIssue,sameReceipt,sameInventory,sameStatus,sameFacts,classificationDifferences,rawDifferences,differenceDetails,publisherDisputes,missing,extra,factsDisagree,conflicts:[...a.conflicts,...b.conflicts],state});
 }
 return {scope:'Legacy combined Palisades versus both Olympic Valley and Alpine Meadows modern lists, comparison of named lift IDs and broad status classes, exact raw status when available, and explicitly disclosed risk-label classifications. Separate issue, receipt and freshness; no proof of actual operations.',matched:results.filter(r=>r.state==='matched-source-issue-and-facts').length,total:results.length,results};
}
export async function checkLiveResortReceipts(origin='https://ridgepop.com',fetcher=fetch){
 const read=async path=>{const r=await fetcher(origin+'/api/'+path,{signal:AbortSignal.timeout(25000),cache:'no-store'});if(!r.ok)throw Error('HTTP '+r.status);return r.json()};
 const version=await read('version'),legacy=await read('monitor/resorts'),modern=await read('lift-terrain'),monitor=await read('monitor/latest');
 let buildAfter=null;try{buildAfter=(await read('version'))?.build??null}catch{}
 const buildStable=!!version?.build&&buildAfter===version.build,comparison=compareResortReceipts(legacy,modern);
 return {status:!buildStable?'resort-receipt-build-unverified':comparison.matched===comparison.total?'resort-receipt-agreement-verified':'resort-receipt-agreement-incomplete',checkedAt:new Date().toISOString(),build:version?.build??null,buildAfter,buildStable,...comparison,monitorFinished:monitor.lastRun?.finished,gaps:monitor.lastRun?.resortGaps,checks:monitor.lastRun?.resortSourceChecks};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2);if(args.some(x=>x!=='--require-complete')||args.length>1)throw Error('Unknown resort receipt audit option');
 const result=await checkLiveResortReceipts();console.log(JSON.stringify(result));
 if(!result.buildStable||args.includes('--require-complete')&&result.status!=='resort-receipt-agreement-verified')process.exitCode=1;
}
