// Ski-day observations are samples of the operator's inventory, never a
// reconstruction of unsampled hours or a promise of access tomorrow.
const skiPT=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
function localSkiTime(ms){
 const {year,month,day,hour,minute}=Object.fromEntries(skiPT.formatToParts(ms).map(k=>[k.type,k.value]));
 return {date:year+'-'+month+'-'+day,minute:Number(hour)*60+Number(minute)};
}
function skiCount(open,total){
 if(!Number.isInteger(open)||!Number.isInteger(total)||open<0||total<=0||open>total)return null;
 return {open,total,percent:Math.round(100*open/total)};
}
export function skiSample(r,now){
 const time=Date.parse(r?.issuedAt),check=Date.parse(r?.observedAt);
 if(r?.unavailable||!r?.lifts?.length||![time,check].every(Number.isFinite)||check>now+60000||time>check+60000||check-time>7200000||now-check>600000)return null;
 const t=localSkiTime(time);
 if(t.date!==localSkiTime(now).date||t.minute<510||t.minute>=960)return null;
 const lifts=r.lifts.some(l=>!l.status||l.status==='Unknown')?null:skiCount(r.lifts.filter(l=>l.status==='Open').length,r.lifts.length);
 const trails=r.terrain&&!r.terrain.unknown?skiCount(r.terrain.open,r.terrain.total):null;
 return {id:r.id,date:t.date,issuedAt:r.issuedAt,observedAt:r.observedAt,lifts,trails,held:r.lifts.filter(l=>l.status==='Hold').length,source:r.source};
}
export function skiRollup(samples,key){
 const list=samples.map(s=>s?.[key]).filter(Boolean);
 const value=skiCount(list.reduce((a,v)=>a+v.open,0),list.reduce((a,v)=>a+v.total,0));
 return value&&{...value,resorts:list.length};
}
export function summarizeSkiDay(reports,history,now){
 const {date,minute}=localSkiTime(now),inDay=minute>=510&&minute<960;
 const yesterday=localSkiTime(now-86400000).date;
 const current=reports.map(r=>skiSample(r,now)).filter(Boolean);
 const rows=[...history,...current].filter(s=>s&&[date,yesterday].includes(s.date)&&Date.parse(s.issuedAt)<=now+60000);
 const day=minute<510?yesterday:date;
 const display=[],days={};
 for(const report of reports){
  const own=rows.filter(s=>s.id===report.id&&s.date===day&&s.lifts).sort((a,b)=>a.issuedAt.localeCompare(b.issuedAt));
  const latest=own.at(-1)||null;
  const high=own.reduce((a,s)=>!a||s.lifts.open>=a.lifts.open?s:a,null);
  const live=current.find(s=>s.id===report.id);
  const shown=inDay?live:high;
  if(shown)display.push(shown);
  days[report.id]={date:day,inDay,high,latest,shown:shown||null,samples:new Set(own.map(s=>s.issuedAt)).size};
 }
 return {days,overall:{date:day,inDay,lifts:skiRollup(display,'lifts'),trails:skiRollup(display,'trails'),represented:display.length}};
}
export async function withSkiDay(db,feed,now=Date.now()){
 let history=[],archive=false;
 const earliest=localSkiTime(now-86400000).date,today=localSkiTime(now).date;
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
   return old?{...r,previousReport:old}:r;
  })};
 }catch{return {...feed,historyHours:null}}
}
