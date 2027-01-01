// Compare only explicitly published resort commentary labels and target dates.
// They are NOT exact accumulation intervals or geographically matched NWS grids.
const wfcSources={
 kirkwood:'https://www.kirkwood.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',
 heavenly:'https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',
 northstar:'https://www.northstarcalifornia.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx'
};
const wfcPT=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
const wfcDay=/^\d{4}-\d\d-\d\d$/;
const wfcDateValid=s=>typeof s==='string'&&wfcDay.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const wfcISO=s=>typeof s==='string'&&/Z$|[+-]\d\d:\d\d$/.test(s)&&Number.isFinite(Date.parse(s));
const wfcRange=s=>{
 const m=typeof s==='string'&&s.match(/^(\d{1,3}(?:\.\d+)?)\s*[-–]\s*(\d{1,3}(?:\.\d+)?)$/);
 return m&&+m[1]<=+m[2]?+m[1]+'–'+(+m[2]):null;
};
const wfcLabel=/^(?:daytime|overnight|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?: (?:overnight|night|morning|afternoon|daytime))?)$/i;
const wfcKey=a=>a.targetDate+'|'+a.period.toLowerCase();
function wfcCheck(row,at,id){
 if(!row||row.id!==id||row.source!==wfcSources[id])return null;
 const check=row.writtenCheck,checked=Date.parse(check?.checkedAt),receipt=Date.parse(at);
 if(!wfcISO(at)||!wfcISO(check?.checkedAt)||checked>receipt+60000||receipt-checked>600000)return null;
 return {checkedAt:check.checkedAt,status:check.status};
}
function wfcRead(row,at,id){
 const check=wfcCheck(row,at,id),n=row?.narrative,checked=Date.parse(check?.checkedAt);
 if(!check)return null;
 if(!['dated-snowfall','calendar-snowfall'].includes(check.status)||!Array.isArray(n?.amounts)||!n.amounts.length||n.amounts.length>32)return null;
 const calendar=check.status==='calendar-snowfall';
 if(calendar?(n.scope!=='calendar-targets'||n.issuedAt!=null||!wfcDateValid(n.reportDate)||n.station!=null):(!wfcISO(n.issuedAt)||n.scope==='calendar-targets'||Date.parse(n.issuedAt)>checked+60000))return null;
 const reportDate=calendar?n.reportDate:wfcPT.format(Date.parse(n.issuedAt));
 if(reportDate>wfcPT.format(checked))return null;
 const amounts=[],seen=new Set();
 for(const amount of n.amounts){
  if(!wfcDateValid(amount?.targetDate)||!wfcLabel.test(amount?.period||'')||!wfcRange(amount?.snow)||amount.targetDate<reportDate||Date.parse(amount.targetDate)-Date.parse(reportDate)>7*86400000)return null;
  const a={targetDate:amount.targetDate,period:amount.period,snow:wfcRange(amount.snow)};
  if(seen.has(wfcKey(a)))return null;seen.add(wfcKey(a));amounts.push(a);
 }
 return {checkedAt:check.checkedAt,issuedAt:n.issuedAt||null,reportDate,scope:calendar?'calendar-targets':'dated-commentary',amounts};
}
export function compareWrittenForecast(id,current,prior,receipt,previous,baseline,history=[]){
 if(!Object.hasOwn(wfcSources,id))return null;
 const from=wfcRead(prior,previous?.checkedAt,id),to=wfcRead(current,receipt?.checkedAt,id);
 const currentCheck=wfcCheck(current,receipt?.checkedAt,id);
 const common={source:wfcSources[id],from,to,currentCheck,matchedTargets:0,changes:[],added:[],removed:[]};
 if(!to)return {...common,state:currentCheck?.status==='empty'?'empty-commentary':'unverified-current'};
 // Keep a known same-clock discrepancy visible across repeated reads or a
 // missing intervening hour. The bounded existing receipt history is enough;
 // never count this older disagreement as a fresh transition.
 const earlier=[previous,...history].flatMap(h=>(h?.comparison?.rows||[]).filter(r=>r.id===id).map(r=>r.writtenForecastComparison)).filter(Boolean);
 const retained=to.issuedAt&&earlier.find(w=>w.source===wfcSources[id]&&w.state==='same-issue-dispute'&&w.to?.issuedAt&&Date.parse(w.to.issuedAt)===Date.parse(to.issuedAt)&&Date.parse(w.to.checkedAt)<Date.parse(to.checkedAt));
 if(retained)common.retainedDispute=retained.retainedDispute||{from:retained.from,to:retained.to,changes:retained.changes,added:retained.added,removed:retained.removed};
 if(!baseline||!from)return {...common,state:retained?'same-issue-dispute':'baseline-missing'};
 if(from.scope!==to.scope)return {...common,state:'scope-changed'};
 if(to.reportDate<from.reportDate||(to.issuedAt&&from.issuedAt&&Date.parse(to.issuedAt)<Date.parse(from.issuedAt)))return {...common,state:'older-publication'};
 const before=new Map(from.amounts.map(a=>[wfcKey(a),a])),after=new Map(to.amounts.map(a=>[wfcKey(a),a]));
 const sameIssue=!!to.issuedAt&&!!from.issuedAt&&Date.parse(to.issuedAt)===Date.parse(from.issuedAt);
 for(const [k,a] of after){
  const old=before.get(k);
  if(!old)common.added.push(a);
  else {common.matchedTargets++;if(old.snow!==a.snow)common.changes.push({targetDate:a.targetDate,period:a.period,from:old.snow,to:a.snow,kind:sameIssue?'same-issue-dispute':to.issuedAt?'new-publication':'issue-time-unverified'});}
 }
 for(const [k,a] of before)if(!after.has(k))common.removed.push(a);
 const differs=common.changes.length||common.added.length||common.removed.length;
 return {...common,state:(sameIssue&&differs||retained)?'same-issue-dispute':common.changes.length?'published-ranges-differ':common.added.length||common.removed.length?'target-set-changed':'same-published-ranges'};
}
