// Shared with app.html; the parity regression prevents drift.
// The archived public relay provides uncertainty, never confirmed lift service.
export function kirkwoodRelayLiftConflicts(r,feed,now=Date.now()){
 if(r?.id!=='kirkwood'||!Array.isArray(r.lifts)||feed?.id!=='kirkwood')return [];
 const source=feed.relay?.source,issued=Date.parse(r.issuedAt),checked=Date.parse(feed.relay?.observedAt);
 if(!/^https:\/\/lists\.merlins\.org\/archives\/kwconditions\/\d{4}-[A-Za-z]+\.txt$/.test(source||'')||!Number.isFinite(issued)||!Number.isFinite(checked)||issued>now||checked>now)return [];
 const day=t=>new Date(t).toLocaleDateString('en-US',{timeZone:'America/Los_Angeles'}),latest=new Map();
 // An earlier relevant published update remains contradictory even if the
 // relay refresh fails. Neither an aged check nor silence proves resolution.
 for(const p of feed.posts||[]){
  const at=Date.parse(p.publishedAt),observed=Date.parse(p.observedAt);
  if(p.source!==source||!p.categories?.includes('lifts')||!Number.isFinite(at)||!Number.isFinite(observed)||at<issued||at>checked||observed<at||observed>now||day(at)!==day(now))continue;
  const lines=String(p.text||'').replace(/\\n|\r\n?/g,'\n').replace(/(\b(?:Update|Alert|Report|Notice|Conditions)|[.!?])n(?=[A-Z0-9])/g,'$1\n').split('\n');
  if(!/^Kirkwood\s+Conditions\b/i.test(lines[0]||''))continue;
  for(const line of lines.slice(1)){
   const m=line.trim().match(/^Chair\s+(\d{1,2})\s+(?:(?:is now|is|remains)\s+(OPEN|CLOSED(?: for the day)?|on (?:a )?(?:WIND |SNOW SAFETY )?HOLD)|has been placed on (?:a )?((?:WIND |SNOW SAFETY )?HOLD))(?:\s+(?:with|w\/)\s+(?:NO ETO|an? \d{1,2}(?::\d{2})?\s*(?:AM|PM) ETO))?[.!]?$/i);
   if(!m)continue;
   const matches=r.lifts.filter(l=>new RegExp('^#'+Number(m[1])+'(?:\\s|$)').test(l.name||''));
   if(matches.length!==1)continue;
   const l=matches[0],said=(m[2]||m[3]).toLowerCase(),status=said==='open'?'Open':said.startsWith('closed')?'Closed':'Hold',key=String(l.id),prior=latest.get(key);
   if(!prior||at>prior.at)latest.set(key,{lift:l,at,values:new Set([status]),publishedAt:p.publishedAt,source});
   else if(at===prior.at)prior.values.add(status);
  }
 }
 return [...latest.values()].filter(x=>x.values.size>1||![...x.values].some(v=>v===x.lift.status||v==='Closed'&&x.lift.status==='Closed for day')).map(x=>({id:String(x.lift.id),name:x.lift.name,officialStatus:x.lift.reportedStatus||x.lift.status,officialIssuedAt:r.issuedAt,relayStatus:[...x.values].sort().join(' / '),publishedAt:x.publishedAt,source:x.source,checkedAt:feed.relay.observedAt}));
}
