// Independent official WSW text product. A UGC expiry is the bulletin's
// validity limit, NOT the VTEC hazard end. Never promote a past issue to
// current coverage or map a county/office to a resort without its point zone.
const WSW_HOUR=3600000;
const wswISO=t=>new Date(t).toISOString();
const wswMonths=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const wswEvents={'BZ.W':'Blizzard Warning','WS.W':'Winter Storm Warning','WS.A':'Winter Storm Watch','WW.Y':'Winter Weather Advisory','SQ.W':'Snow Squall Warning','LE.W':'Lake Effect Snow Warning','HS.W':'Heavy Snow Warning'};
const wswActiveActions=new Set(['NEW','CON','EXT','EXA','EXB','UPG','COR']);
const wswTerminalActions=new Set(['CAN','EXP','UPG']);
export const winterBulletinURL=(office,version=1)=>'https://forecast.weather.gov/product.php?site='+office+'&issuedby='+office+'&product=WSW&format=CI&version='+version+'&glossary=0';
function wswExactUTC(y,m,d,h,min){
 const t=Date.UTC(y,m,d,h,min),v=new Date(t);
 return v.getUTCFullYear()===y&&v.getUTCMonth()===m&&v.getUTCDate()===d&&v.getUTCHours()===h&&v.getUTCMinutes()===min?t:NaN;
}
function wswVtecTime(s){
 if(s==='000000T0000Z')return null;
 const m=s.match(/^(\d\d)(\d\d)(\d\d)T(\d\d)(\d\d)Z$/);
 return m?wswExactUTC(2000+ +m[1],+m[2]-1,+m[3],+m[4],+m[5]):NaN;
}
function wswUgcExpiry(s,issue){
 const d=new Date(issue),m=s.match(/^(\d\d)(\d\d)(\d\d)$/);
 if(!m)return NaN;
 for(let delta=0;delta<=1;delta++){
  const month=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+delta,1));
  const t=wswExactUTC(month.getUTCFullYear(),month.getUTCMonth(),+m[1],+m[2],+m[3]);
  if(t>issue&&t-issue<=48*WSW_HOUR)return t;
 }
 return NaN;
}
function wswZones(s){
 const tokens=s.split('-'),set=new Set();let prefix=null;
 for(let token of tokens){
  const code=token.match(/^([A-Z]{2}Z)(.*)$/);if(code){prefix=code[1];token=code[2]}
  const range=token.match(/^(\d{3})(?:>(\d{3}))?$/);
  if(!prefix||!range)return null;
  const lo=+range[1],hi=+(range[2]||range[1]);if(hi<lo||hi-lo>100)return null;
  for(let n=lo;n<=hi;n++)set.add(prefix+String(n).padStart(3,'0'));
 }
 return set;
}
function wswProductText(raw){
 if(typeof raw!=='string'||raw.length>300000)return '';
 const pre=[...raw.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi)];
 if(pre.length===1)return pre[0][1].replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&nbsp;/g,' ').replace(/&#(?:10|13);/g,'\n').replace(/&gt;/g,'>').replace(/&lt;/g,'<');
 return !/<html\b|<pre\b/i.test(raw)?raw:'';
}
export function parseWinterBulletin(raw,office,zone,now,{version=1,historical=false}={}){
 if(!Number.isInteger(version)||version<1||version>12||(!historical&&version!==1)||!['REV','STO'].includes(office)||!(/^[A-Z]{2}Z\d{3}$/).test(zone))return null;
 const text=wswProductText(raw).replace(/\r/g,'').trim();
 // Match the WMO transmission clock against the explicit local issue date.
 const h=text.match(new RegExp('(?:^|\\n)WWUS\\d{2} K'+office+' (\\d{6})(?: [A-Z]{3})?\\s*\\nWSW'+office+'\\s*\\n'));
 const d=text.match(/National Weather Service[^\n]*\n\s*(\d{1,4}) (AM|PM) (PST|PDT) \w{3} (\w{3}) (\d{1,2}) (\d{4})\b/);
 if(!h||!d)return null;
 const clock=d[1].padStart(4,'0'),hour=+clock.slice(0,2),min=+clock.slice(2);
 if(hour<1||hour>12||min>59||!wswMonths.includes(d[4]))return null;
 const issue=wswExactUTC(+d[6],wswMonths.indexOf(d[4]),+d[5],hour%12+(d[2]==='PM'?12:0),min)+(d[3]==='PST'?8:7)*WSW_HOUR;
 if(!Number.isFinite(issue)||issue>now+300000||now-issue>(historical?14*24:48)*WSW_HOUR)return null;
 const t=new Date(issue),clockUTC=[t.getUTCDate(),t.getUTCHours(),t.getUTCMinutes()].map(n=>String(n).padStart(2,'0')).join('');
 if(clockUTC!==h[1])return null;
 const records=[];
 for(const segment of text.split(/^\$\$\s*$/m)){
  const ugc=segment.match(/(?:^|\n)\s*([A-Z]{2}Z\d{3}(?:[\dA-Z>\-]|\n(?=[A-Z]{2}Z\d{3}|\d{3}[- >]))*?)-(\d{6})-\s*\n(?=\/O\.)/);
  if(!ugc)continue;
  const scoped=wswZones(ugc[1].replace(/\n/g,''));if(!scoped?.has(zone))continue;
  const expires=wswUgcExpiry(ugc[2],issue);if(!Number.isFinite(expires))continue;
  const rest=segment.slice(ugc.index+ugc[0].length),lines=rest.split('\n');
  const mixed=lines.filter(l=>/^\/O\.(?:NEW|CON|EXT|EXA|EXB|COR)\./.test(l)).length>1;
  for(const line of lines){
   if(!line.trim().startsWith('/'))break;
   const v=line.trim().match(/^\/O\.([A-Z]{3})\.(K[A-Z]{3})\.([A-Z]{2}\.[A-Z])\.(\d{4})\.(\d{6}T\d{4}Z)-(\d{6}T\d{4}Z)\/$/);
   if(!v||v[2]!=='K'+office||!wswEvents[v[3]])continue;
   const onset=wswVtecTime(v[5]),end=wswVtecTime(v[6]);
   if(!Number.isFinite(end)||onset!==null&&(!Number.isFinite(onset)||onset>=end))continue;
   const description=rest.replace(/^(?:\/[^\n]*\n)+/,'').replace(/\n\s*&&\s*$/,'').trim().slice(0,4500);
   records.push({event:wswEvents[v[3]],id:[v[2],v[3],v[4]].join('.'),action:v[1],sent:wswISO(issue),onset:onset===null?null:wswISO(onset),ends:wswISO(end),expires:wswISO(expires),source:winterBulletinURL(office,version),version,zone,office,description,mixed,current:!historical&&wswActiveActions.has(v[1])&&!wswTerminalActions.has(v[1])&&expires>now&&end>now,terminal:wswTerminalActions.has(v[1])});
  }
 }
 return {office,zone,issuedAt:wswISO(issue),records};
}
// Reject duplicates with materially different bounds and later CAP revisions
// (including cancellations). A WSW is independent caution evidence, not proof
// that the whole CAP feed works.
export function selectWinterBulletins(products,cap,now){
 const groups=new Map();
 for(const product of products.filter(Boolean))for(const r of product.records){
  const rows=groups.get(r.id)||[];rows.push(r);groups.set(r.id,rows);
 }
 const current=[],prior=[];
 for(const rows of groups.values()){
  const latest=rows.map(r=>r.sent).sort().at(-1),same=rows.filter(r=>r.sent===latest);
  if(same.some(r=>r.terminal)||new Set(same.map(r=>JSON.stringify([r.action,r.onset,r.ends,r.expires,r.description]))).size!==1)continue;
  const r=same[0],capNew=cap.some(p=>Array.isArray(p?.parameters?.VTEC)&&p.parameters.VTEC.some(v=>String(v).includes('.'+r.id+'.'))&&(
   Date.parse(p.sent)>Date.parse(r.sent)||Date.parse(p.sent)===Date.parse(r.sent)&&(
    p.parameters.VTEC.some(v=>new RegExp('^/O\\.(CAN|EXP|UPG)\\.'+r.id.replaceAll('.','\\.')+'\\.').test(v))||
    (Number.isFinite(Date.parse(p.ends))&&Date.parse(p.ends)!==Date.parse(r.ends))
   )));
  if(capNew||Date.parse(r.ends)<=now||!wswActiveActions.has(r.action))continue;
  if(r.current)current.push(r);else prior.push(r);
 }
 current.sort((a,b)=>((!a.onset||Date.parse(a.onset)<=now?4:0)+(/Warning$/.test(a.event)?3:/Advisory$/.test(a.event)?2:1))-((!b.onset||Date.parse(b.onset)<=now?4:0)+(/Warning$/.test(b.event)?3:/Advisory$/.test(b.event)?2:1)));
 return {current:current.reverse(),prior};
}

// A historical NEW text bulletin is regional, never a verified point-grid
// original or a current alert. Match the exact event ID, zone and pre-onset
// issue. Strip separately named hazard clauses instead of mixing their totals.
export function originalWinterOutlook(products,reference,zone,now){
 const id=reference?.id,office=id?.slice(1,4);
 if(!/^K(?:REV|STO)\.[A-Z]{2}\.[A-Z]\.\d{4}$/.test(id??'')||!Number.isFinite(Date.parse(reference.sent))||!Number.isFinite(Date.parse(reference.end))||Date.parse(reference.end)<=now)return null;
 const candidates=[];
 for(const p of products.filter(Boolean))for(const r of p.records){
  if(r.id!==id||r.zone!==zone||r.office!==office||r.event!==reference.event||r.action!=='NEW'||!r.onset||Date.parse(r.sent)>Date.parse(r.onset)||Date.parse(r.sent)>Date.parse(reference.sent)||Date.parse(r.onset)>=Date.parse(reference.end)||Date.parse(reference.sent)>Date.parse(r.ends)+48*WSW_HOUR)continue;
  // Require agreement with a separately verified original CAP window, if one exists.
  if(reference.originalStart&&reference.originalStart!==r.onset||reference.originalEnd&&reference.originalEnd!==r.ends||reference.originalSent&&reference.originalSent!==r.sent)return null;
  if(reference.startVerified&&reference.start!==r.onset)return null;
  if(!(Date.parse(p.capturedAt)>=Date.parse(r.sent)&&Date.parse(p.capturedAt)<=now))return null;
  const sections=[...r.description.matchAll(/(?:^|\n)\s*\* WHAT\.\.\.([\s\S]*?)(?=\n\s*\* [A-Z]|$)/g)];
  const areas=[...r.description.matchAll(/(?:^|\n)\s*\* WHERE\.\.\.([\s\S]*?)(?=\n\s*\* [A-Z]|$)/g)];
  if(sections.length!==1||areas.length!==1)return null;
  const full=sections[0][1].replace(/\s+/g,' ').trim(),area=areas[0][1].replace(/\s+/g,' ').trim();
  const labels=[...full.matchAll(/\bFor the ((?:Winter Storm|Winter Weather|Blizzard|Snow Squall|Heavy Snow|Lake Effect Snow|Ice Storm|Freezing Rain|High Wind) (?:Warning|Advisory|Watch)),\s*/gi)];
  let what=full,scope='full-what-section';
  if(labels.length){
   const matches=labels.map((x,i)=>({x,i})).filter(({x})=>x[1].toLowerCase()===r.event.toLowerCase());
   if(matches.length!==1)return null;
   const {x,i}=matches[0];what=full.slice(x.index+x[0].length,labels[i+1]?.index??full.length).trim();scope='named-event-clause';
  }else if(r.mixed)return null;
  if(!area||area.length>1600||!what||what.length>1500)return null;
  candidates.push({id,zone,office,version:r.version,source:r.source,sourceKind:'WSW-archive',event:r.event,sent:r.sent,start:r.onset,end:r.ends,area,what,scope,preOnset:true,capturedAt:p.capturedAt});
 }
 // Version indices shift as new bulletins are issued. Same original text
 // captured at a different archive index is not a disagreement.
 const unique=new Map(candidates.map(o=>[JSON.stringify([o.sent,o.start,o.end,o.area,o.what,o.scope]),o]));
 return unique.size===1?[...unique.values()][0]:null;
}
// Persist bounded official historical products per office. Do not retry
// every point or every page load. Keep the original issue after archive
// indices roll over, independently of the live warning validity.
export function winterOriginReader(db,fetchText,now){
 if(!fetchText)return null;
 const reads=new Map();
 async function pages(office){
  const key='wsw-origin-pages:'+office;
  let saved=[];
  try{const row=await db?.prepare('SELECT payload,observed FROM evidence_cache WHERE cache_key=?').bind(key).first();
   const payload=JSON.parse(row?.payload??'[]');
   if(Array.isArray(payload))saved=payload.filter(p=>typeof p.raw==='string'&&p.raw.length<=30000&&Number.isInteger(p.version)&&p.version>=1&&p.version<=12&&Date.parse(p.capturedAt)<=now&&now-Date.parse(p.capturedAt)<14*24*WSW_HOUR).slice(0,32);
   if(Number.isFinite(Date.parse(row?.observed))&&now>=Date.parse(row.observed)&&now-Date.parse(row.observed)<WSW_HOUR)return saved;
  }catch{}
  const fresh=(await Promise.all(Array.from({length:8},(_,i)=>i+1).map(async version=>{
   try{const raw=wswProductText(await fetchText(winterBulletinURL(office,version)));
    if(!raw||raw.length>30000||!raw.includes('/O.NEW.K'+office+'.'))return null;
    return {raw,version,capturedAt:wswISO(now)};
   }catch{return null}
  }))).filter(Boolean);
  const merged=[...new Map([...fresh,...saved].reverse().map(p=>[p.raw,p])).values()].reverse().slice(0,32);
  try{await db?.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed WHERE excluded.observed>=evidence_cache.observed`).bind(key,JSON.stringify(merged),wswISO(now)).run()}catch{}
  return merged;
 }
 return async(reference,zone)=>{
  const office=reference?.id?.slice(1,4);
  if(!['REV','STO'].includes(office)||!/^https:\/\/api\.weather\.gov\/zones\/forecast\/[A-Z]{2}Z\d{3}$/.test(zone??''))return null;
  if(!reads.has(office))reads.set(office,pages(office));
  const code=zone.split('/').at(-1),archive=await reads.get(office);
  return originalWinterOutlook(archive.map(p=>{const validated=parseWinterBulletin(p.raw,office,code,now,{version:p.version,historical:true});return validated?{...validated,capturedAt:p.capturedAt}:null}),reference,code,now);
 };
}
