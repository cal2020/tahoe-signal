// Structured editorial facts, compared separately from measured wind, opening
// decisions, and official direction/segment highway restrictions.
const resortEditorialSource='https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx';
const resortEditorialFlags=['heavySnowExpected','delaysExpected','liftPreparation','baseAccessAdvisory'];
const resortEditorialFields=['forecastWind',...resortEditorialFlags];
const resortEditorialISO=v=>typeof v==='string'&&/Z$|[+-]\d\d:\d\d$/.test(v)&&Number.isFinite(Date.parse(v));
function resortEditorialRead(r,at){
 const a=r?.resortAdvisory,check=r?.writtenCheck;
 if(r?.id!=='heavenly'||r.source!==resortEditorialSource||a?.scope!=='resort-commentary'||!resortEditorialISO(at)||!resortEditorialISO(a.issuedAt)||!resortEditorialISO(a.checkedAt)||!resortEditorialISO(check?.checkedAt)||Date.parse(a.checkedAt)!==Date.parse(check.checkedAt)||Date.parse(a.issuedAt)>Date.parse(a.checkedAt)+60000||Date.parse(a.checkedAt)>Date.parse(at)+60000||Date.parse(at)-Date.parse(a.checkedAt)>600000)return null;
 const validRange=v=>Array.isArray(v)&&v.length===2&&v.every(n=>Number.isInteger(n)&&n>=0&&n<=200)&&v[0]<=v[1];
 const wind=a.forecastWind,forecastWind=validRange(wind?.windMph)&&validRange(wind?.gustMph)&&wind.gustMph[0]>=wind.windMph[0]?{windMph:wind.windMph,gustMph:wind.gustMph}:null;
 const facts={...(forecastWind?{forecastWind}:{}),...Object.fromEntries(resortEditorialFlags.filter(k=>a[k]===true).map(k=>[k,true]))};
 return Object.keys(facts).length?{issuedAt:a.issuedAt,checkedAt:a.checkedAt,...facts}:null;
}
export function compareResortAdvisory(id,current,prior,receipt,previous,baseline,history=[]){
 if(id!=='heavenly')return null;
 const from=resortEditorialRead(prior,previous?.checkedAt),to=resortEditorialRead(current,receipt?.checkedAt);
 const base={source:resortEditorialSource,from,to,changes:[]};
 if(!to)return {...base,state:'current-note-unverified'};
 const earlier=[previous,...history].flatMap(h=>(h?.comparison?.rows||[]).filter(r=>r.id===id).map(r=>r.resortAdvisoryComparison)).filter(Boolean);
 const retained=earlier.find(w=>w.source===resortEditorialSource&&w.state==='same-issue-dispute'&&Date.parse(w.to?.issuedAt)===Date.parse(to.issuedAt)&&Date.parse(w.to?.checkedAt)<Date.parse(to.checkedAt));
 if(retained)base.retainedDispute=retained.retainedDispute||{from:retained.from,to:retained.to,changes:retained.changes};
 if(!baseline||!from)return {...base,state:retained?'same-issue-dispute':'baseline-missing'};
 if(Date.parse(to.issuedAt)<Date.parse(from.issuedAt))return {...base,state:'older-publication'};
 const sameIssue=Date.parse(to.issuedAt)===Date.parse(from.issuedAt);
 for(const field of resortEditorialFields){
  const a=from[field]??null,b=to[field]??null;
  if(JSON.stringify(a)!==JSON.stringify(b))base.changes.push({field,from:a,to:b,kind:sameIssue?'same-issue-dispute':a===null?'newly-stated':b===null?'no-longer-stated':'different-published-claim'});
 }
 return {...base,state:retained||sameIssue&&base.changes.length?'same-issue-dispute':base.changes.length?'published-note-differs':'same-published-facts'};
}
