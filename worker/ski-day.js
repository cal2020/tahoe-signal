// Ski-day observations are samples of the operator's inventory, never a
// reconstruction of unsampled hours or a promise of access tomorrow.
const skiPT=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
function localSkiTime(ms){
 const {year,month,day,hour,minute}=Object.fromEntries(skiPT.formatToParts(ms).map(k=>[k.type,k.value]));
 return {date:year+'-'+month+'-'+day,minute:Number(hour)*60+Number(minute)};
}
const calendarShift=(date,days)=>{const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)};
function skiCount(open,total){
 if(!Number.isInteger(open)||!Number.isInteger(total)||open<0||total<=0||open>total)return null;
 return {open,total,percent:Math.round(100*open/total)};
}
export function skiSample(r,now){
 const time=Date.parse(r?.issuedAt),check=Date.parse(r?.observedAt);
 if(r?.unavailable||(!r?.lifts?.length&&!r?.terrain)||![time,check].every(Number.isFinite)||check>now+60000||time>check+60000||check-time>7200000||now-check>600000)return null;
 const t=localSkiTime(time);
 if(t.date!==localSkiTime(now).date||t.minute<510||t.minute>=960)return null;
 const inventory=r.lifts||[],lifts=inventory.some(l=>!l.status||l.status==='Unknown')?null:skiCount(inventory.filter(l=>l.status==='Open').length,inventory.length);
 const trails=r.terrain&&!r.terrain.unknown?skiCount(r.terrain.open,r.terrain.total):null;
 return {id:r.id,date:t.date,issuedAt:r.issuedAt,observedAt:r.observedAt,lifts,trails,openLiftIds:inventory.filter(l=>l.status==='Open'&&l.id!=null).map(l=>String(l.id)),held:inventory.filter(l=>l.status==='Hold').length,source:r.source};
}
export function skiRollup(samples,key){
 const list=samples.map(s=>s?.[key]).filter(Boolean);
 const value=skiCount(list.reduce((a,v)=>a+v.open,0),list.reduce((a,v)=>a+v.total,0));
 return value&&{...value,resorts:list.length};
}
export function summarizeSkiDay(reports,history,now){
 const {date,minute}=localSkiTime(now),inDay=minute>=510&&minute<960;
 const yesterday=calendarShift(date,-1);
 const current=reports.map(r=>skiSample(r,now)).filter(Boolean);
 const rows=[...history,...current].filter(s=>s&&[date,yesterday].includes(s.date)&&Date.parse(s.issuedAt)<=now+60000);
 const day=minute<510?yesterday:date;
 const display=[],days={};
 for(const report of reports){
  const own=rows.filter(s=>s.id===report.id&&s.date===day&&(s.lifts||s.trails)).sort((a,b)=>a.issuedAt.localeCompare(b.issuedAt));
  const latest=own.filter(s=>s.lifts).at(-1)||own.at(-1)||null;
  const high=own.filter(s=>s.lifts).reduce((a,s)=>!a||s.lifts.open>=a.lifts.open?s:a,null)||own.at(-1)||null;
  const terrainHigh=own.filter(s=>s.trails).reduce((a,s)=>!a||s.trails.open>=a.trails.open?s:a,null);
  const live=current.find(s=>s.id===report.id);
  const prior=rows.filter(s=>s.id===report.id&&s.date<date&&s.lifts?.open>0).sort((a,b)=>b.date.localeCompare(a.date)||b.lifts.open-a.lifts.open||b.issuedAt.localeCompare(a.issuedAt))[0]||null;
  const shown=inDay?live:high;
  if(shown)display.push(shown);else if(!inDay&&terrainHigh)display.push(terrainHigh);
  days[report.id]={date:day,inDay,high,terrainHigh,latest,previousOperating:prior,shown:shown||null,samples:new Set(own.map(s=>s.issuedAt)).size};
 }
 // A common five-minute observation bucket measures simultaneous coverage,
 // independently of the sum of individual mountain peaks.
 const buckets=new Map();for(const s of rows.filter(s=>s.date===day)){const b=Math.floor(Date.parse(s.observedAt)/300000)*300000;if(!Number.isFinite(b))continue;const group=buckets.get(b)||new Map();group.set(s.id,s);buckets.set(b,group)}
 const combined=[...buckets].map(([at,group])=>({at:new Date(at).toISOString(),lifts:skiRollup([...group.values()],'lifts'),trails:skiRollup([...group.values()],'trails')}));
 const peak=key=>combined.filter(s=>s[key]).sort((a,b)=>b[key].resorts-a[key].resorts||b[key].open-a[key].open)[0]||null;
 const liftRows=rows.filter(s=>s.date===day&&Array.isArray(s.openLiftIds));const distinct=new Set(liftRows.flatMap(s=>s.openLiftIds.map(id=>(['palisades','alpine'].includes(s.id)?'palisades':s.id)+':'+id)));
 return {days,overall:{date:day,inDay,lifts:skiRollup(display,'lifts'),trails:skiRollup(display,'trails'),represented:display.length,simultaneous:{lifts:peak('lifts'),trails:peak('trails')},distinctLifts:liftRows.length?{open:distinct.size,resorts:new Set(liftRows.map(s=>s.id)).size}:null}};
}
// Keep the observational archive intact. Operational access comes from dated
// resort notices, never from assuming a zero lift sample means a day closure.
export function withOperatingAccess(feed,ops,now=Date.now()){
 const date=localSkiTime(now).date,closures=(ops?.closures||[]).filter(c=>c.date===date),closed=new Set(closures.flatMap(c=>c.areas));
 const ids=['heavenly','kirkwood','northstar','palisades','alpine','rose'],areas=ids.map(id=>({id,state:closed.has(id)?'closed':'not-confirmed',notice:closures.find(c=>c.areas.includes(id))||null}));
 const access={date,closed:areas.filter(a=>a.state==='closed').length,total:ids.length,allClosed:areas.every(a=>a.state==='closed'),areas,rawInventory:true};
 return {...feed,closures:ops?.closures||[],plans:ops?.plans||[],overall:{...feed.overall,access},reports:feed.reports.map(r=>({...r,operatingAccess:areas.find(a=>a.id===r.id)||null}))};
}
export async function withSkiDay(db,feed,now=Date.now()){
 let history=[],archive=false;
 const today=localSkiTime(now).date,earliest=calendarShift(today,-1);
 if(db)try{
  const rows=await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key >= ? AND cache_key < ? ORDER BY cache_key DESC LIMIT 220').bind('ski:'+earliest,'ski:'+today+';').all();
  history=rows.results.flatMap(r=>JSON.parse(r.payload));archive=true;
 }catch{}
 const {days,overall}=summarizeSkiDay(feed.reports,history,now);
 return {...feed,reports:feed.reports.map(r=>({...r,skiDay:days[r.id]})),overall,archive};
}
export async function captureSkiDay(db,load,now=Date.now()){
 const {date,minute}=localSkiTime(now);
 if(!db||minute<510||minute>964||minute%5!==0)return {state:'idle'};
 const feed=await load(),stamp=Date.parse(feed.retrievedAt);
 if(!Number.isFinite(stamp))return {state:'unavailable'};
 const rows=feed.reports.map(r=>skiSample(r,stamp)).filter(Boolean);
 if(!rows.length)return {state:'unavailable'};
 const key='ski:'+date+':'+String(minute).padStart(4,'0');
 await db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind(key,JSON.stringify(rows),feed.retrievedAt).run();
 if(minute===600)await db.prepare("DELETE FROM evidence_cache WHERE cache_key >= 'ski:' AND cache_key < ?").bind('ski:'+localSkiTime(now-45*86400000).date).run();
 return {state:rows.length===6?'ok':'partial',count:rows.length};
}

// Every hourly sample carries its own source time and original reporting
// windows. A failed poll creates an explicit gap, never a synthetic reading.
export async function archiveSnowHour(db,feed,now=Date.now()){
 const slot=new Date(now).toISOString().slice(0,13);
 if(!db)return {state:'unavailable'};
 const rows=feed.reports.map(r=>({id:r.id,source:r.source,issuedAt:r.issuedAt||null,
  unavailable:!!r.unavailable,observedAt:r.observedAt||null,stations:r.stations||[],
  writtenSnow:r.writtenSnow||null,narrative:r.forecast?.narrative||null}));
 const list=[db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind('snow:'+slot,JSON.stringify(rows),feed.retrievedAt)];
 if(slot.endsWith('T08'))list.push(db.prepare("DELETE FROM evidence_cache WHERE cache_key >= 'snow:' AND cache_key < ?").bind('snow:'+new Date(now-45*86400000).toISOString().slice(0,13)));
 await db.batch(list);
 return {state:rows.some(r=>r.unavailable)?'partial':'ok'};
}
export async function withSnowHistory(db,feed,now=Date.now()){
 if(!db)return feed;
 try{
  const result=await db.prepare('SELECT payload,observed FROM evidence_cache WHERE cache_key>=? AND cache_key<? ORDER BY cache_key DESC LIMIT 48').bind('snow:'+new Date(now-48*3600000).toISOString().slice(0,13),'snow;').all();
  const history=result.results.flatMap(x=>JSON.parse(x.payload));
  return {...feed,historyHours:result.results.length,reports:feed.reports.map(r=>{
   const old=history.find(p=>p.id===r.id&&!p.unavailable&&p.stations?.length&&Date.parse(p.issuedAt)<=now&&Date.parse(p.issuedAt)>now-48*3600000&&(!r.issuedAt||Date.parse(p.issuedAt)<Date.parse(r.issuedAt)));
   const revisions=history.filter(p=>p.id===r.id&&!p.unavailable&&p.issuedAt&&p.issuedAt===r.issuedAt&&p.stations?.length&&JSON.stringify(p.stations)!==JSON.stringify(r.stations));
   const unique=[...new Map(revisions.map(p=>[JSON.stringify(p.stations),p])).values()];
   const groups=new Map();for(const p of history.filter(p=>p.id===r.id&&!p.unavailable&&p.issuedAt&&p.issuedAt!==r.issuedAt&&p.stations?.length)){const g=groups.get(p.issuedAt)||[];g.push(p);groups.set(p.issuedAt,g)}
   const historicalRevisions=[...groups].flatMap(([issuedAt,rows])=>{const sorted=rows.sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt));const latest=sorted[0],earlier=[...new Map(sorted.slice(1).filter(p=>JSON.stringify(p.stations)!==JSON.stringify(latest.stations)).map(p=>[JSON.stringify(p.stations),p])).values()];return earlier.length?[{issuedAt,latest,earlier}]:[]}).slice(0,4);
   return {...r,...(old?{previousReport:old}:{}),...(unique.length?{sameStampRevisions:unique}: {}),...(historicalRevisions.length?{historicalRevisions}:{})};
  })};
 }catch{return {...feed,historyHours:null}}
}
