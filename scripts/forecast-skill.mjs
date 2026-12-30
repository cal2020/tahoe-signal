// Usage: node scripts/forecast-skill.mjs < matched-inputs.json
// Observations are explicit interval snowfall, never depth changes or report times.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const hour=3600000;
const valid=x=>Number.isFinite(x)&&x>=0;
const key=r=>JSON.stringify([r.id,r.band,r.key,r.station,r.elevationFt,Date.parse(r.start),Date.parse(r.end)]);
const location=r=>[r.id,r.band,r.key,r.station].every(x=>typeof x==='string'&&x.trim())&&valid(r.elevationFt)&&r.elevationFt>0&&Date.parse(r.start)<Date.parse(r.end);
const mean=a=>a.length?Number((a.reduce((s,x)=>s+x,0)/a.length).toFixed(3)):null;
export function score({forecasts,observations,leads=[6,24,72]},now=Date.now()){
 const groups=new Map(),skipped=[],seen=new Set(),inputs=new Map();
 for(const o of observations){
  if(o.metric!=='newSnowInches'||!location(o)||!valid(o.inches)||Date.parse(o.end)>now||!o.source){skipped.push({id:o.id,reason:'unverified measurement or interval'});continue}
  const k=key(o);
  if(inputs.has(k)&&inputs.get(k)?.inches!==o.inches)inputs.set(k,null);else inputs.set(k,o);
 }
 for(const [k,o] of inputs){
  if(!o){skipped.push({k,reason:'conflicting observations'});continue}
  const all=forecasts.filter(f=>location(f)&&key(f)===k&&valid(f.inches)&&Date.parse(f.issue)<=Date.parse(f.start)&&f.source)
   .sort((a,b)=>Date.parse(b.issue)-Date.parse(a.issue));
  for(const lead of new Set(leads.filter(valid))){
   const id=JSON.stringify([o.id,o.band,o.elevationFt,o.station,o.key,lead]);
   if(!groups.has(id))groups.set(id,{area:o.id,band:o.band,elevationFt:o.elevationFt,station:o.station,grid:o.key,leadHours:lead,missing:0,pairs:[]});
   const g=groups.get(id),fit=all.filter(f=>Date.parse(f.issue)<=Date.parse(o.start)-lead*hour),f=fit[0];
   const prior=f&&fit.find(x=>Date.parse(x.issue)<Date.parse(f.issue));
   const conflict=v=>v&&fit.some(x=>Date.parse(x.issue)===Date.parse(v.issue)&&[x.inches,x.low,x.high].join()!==[v.inches,v.low,v.high].join());
   if(!f||conflict(f)){g.missing++;continue}
   const interval=valid(f.low)&&valid(f.high)&&f.low<=f.high;
   g.pairs.push({start:o.start,end:o.end,issue:f.issue,observed:o.inches,forecast:f.inches,source:f.source,observationSource:o.source,error:f.inches-o.inches,priorError:prior&&!conflict(prior)?prior.inches-o.inches:null,hit:interval?Number(f.low<=o.inches&&o.inches<=f.high):null,width:interval?f.high-f.low:null});
   seen.add(k);
  }
 }
 return {unpairedObservations:inputs.size-seen.size,skipped,groups:[...groups.values()].map(g=>{
  const p=g.pairs,both=p.filter(x=>x.priorError!==null),ranges=p.filter(x=>x.hit!==null);
  return {...g,n:p.length,bias:mean(p.map(x=>x.error)),meanAbsoluteError:mean(p.map(x=>Math.abs(x.error))),intervals:ranges.length,hitRate:mean(ranges.map(x=>x.hit)),width:mean(ranges.map(x=>x.width)),matchedPrior:both.length,currentMAEOnPairs:mean(both.map(x=>Math.abs(x.error))),priorMAEOnPairs:mean(both.map(x=>Math.abs(x.priorError)))};
 })};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(score(JSON.parse(readFileSync(0,'utf8'))),null,2));
