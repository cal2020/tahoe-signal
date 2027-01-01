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
 for(const [segmentIndex,segment] of text.split(/^\$\$\s*$/m).entries()){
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
   records.push({segmentIndex,event:wswEvents[v[3]],id:[v[2],v[3],v[4]].join('.'),action:v[1],sent:wswISO(issue),onset:onset===null?null:wswISO(onset),ends:wswISO(end),expires:wswISO(expires),source:winterBulletinURL(office,version),version,zone,office,description,mixed,current:!historical&&wswActiveActions.has(v[1])&&!wswTerminalActions.has(v[1])&&expires>now&&end>now,terminal:wswTerminalActions.has(v[1])});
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
  candidates.push({id,zone,office,version:p.productId?null:r.version,source:p.productId?'https://api.weather.gov/products/'+p.productId:r.source,sourceKind:p.productId?'WSW-product':'WSW-archive',...(p.productId?{productId:p.productId}:{}),event:r.event,sent:r.sent,start:r.onset,end:r.ends,area,what,scope,preOnset:true,capturedAt:p.capturedAt});
 }
 // Version indices shift as new bulletins are issued. Same original text
 // captured at a different archive index is not a disagreement.
 const unique=new Map(candidates.sort((a,b)=>Number(!!a.productId)-Number(!!b.productId)).map(o=>[JSON.stringify([o.sent,o.start,o.end,o.area,o.what,o.scope]),o]));
 return unique.size===1?[...unique.values()][0]:null;
}
// Exact predecessor: a same-zone, same-segment official cancellation and
// expansion into the current winter warning. Never equate the two hazards or
// use predecessor snow amounts for point-grid scoring.
export function precedingWinterOutlook(products,reference,zone,now){
 if(!reference?.id||reference.event!=='Winter Storm Warning'||!Number.isFinite(Date.parse(reference.sent))||!(Date.parse(reference.end)>now))return null;
 const pairs=[];
 for(const p of products.filter(Boolean)){
  if(!p.productId||!UUID.test(p.productId))continue;
  for(const current of p.records.filter(r=>r.id===reference.id&&r.zone===zone&&['EXA','EXB'].includes(r.action)&&r.event===reference.event&&r.ends===reference.end&&Date.parse(r.sent)<=Date.parse(reference.sent))){
   const predecessors=p.records.filter(r=>r.segmentIndex===current.segmentIndex&&r.zone===zone&&r.office===current.office&&r.action==='CAN'&&r.event==='Blizzard Warning'&&r.ends===current.ends);
   if(predecessors.length!==1)continue;
   const prev=predecessors[0],prior=originalWinterOutlook(products,{id:prev.id,event:prev.event,sent:prev.sent,end:prev.ends},zone,now);
   if(!prior?.productId||!(Date.parse(prior.start)<Date.parse(current.sent)&&Date.parse(current.sent)<Date.parse(prior.end)))continue;
   // A later NEW or explicit cancellation of the newly expanded warning
   // before the observed current issue invalidates this historical linkage.
   if(products.filter(Boolean).some(q=>q.records.some(r=>r.id===reference.id&&r.zone===zone&&['NEW','CAN','EXP','UPG'].includes(r.action)&&Date.parse(r.sent)>Date.parse(current.sent)&&Date.parse(r.sent)<=Date.parse(reference.sent))))continue;
   pairs.push({...prior,transition:{source:'https://api.weather.gov/products/'+p.productId,productId:p.productId,sent:current.sent,zone,fromId:prev.id,fromEvent:prev.event,toId:current.id,toEvent:current.event,action:current.action,end:current.ends,capturedAt:p.capturedAt}});
  }
 }
 const unique=new Map(pairs.map(p=>[JSON.stringify(p),p]));return unique.size===1?[...unique.values()][0]:null;
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const productURL=id=>'https://api.weather.gov/products/'+id;
const accessDenied=e=>[401,403,429,451].includes(e?.status)||/Source returned (401|403|429|451)\b/.test(e?.message||'');
const validProductMeta=(p,office,now)=>p&&UUID.test(p.id??'')&&p['@id']===productURL(p.id)&&p.issuingOffice==='K'+office&&p.productCode==='WSW'&&/^WWUS\d{2}$/.test(p.wmoCollectiveId??'')&&Date.parse(p.issuanceTime)<=now&&now-Date.parse(p.issuanceTime)<7*24*WSW_HOUR;
function checkedProduct(raw,meta,office,now){
 if(!raw||raw.id!==meta.id||raw['@id']!==meta['@id']||raw.issuingOffice!==meta.issuingOffice||raw.productCode!=='WSW'||raw.wmoCollectiveId!==meta.wmoCollectiveId||Date.parse(raw.issuanceTime)!==Date.parse(meta.issuanceTime)||typeof raw.productText!=='string'||raw.productText.length>30000)return null;
 const text=wswProductText(raw.productText);
 if(!text)return null;
 // Validate WMO/date/office independently of the selected point zone.
 const p=parseWinterBulletin(text,office,'CAZ000',now,{historical:true});
 if(!p||Date.parse(p.issuedAt)!==Date.parse(meta.issuanceTime)||!text.includes(meta.wmoCollectiveId+' K'+office+' '))return null;
 return {raw:text,productId:meta.id,issuanceTime:p.issuedAt,capturedAt:wswISO(now)};
}
// Persist bounded official historical products per office. Structured UUID
// products are preferred over rolling HTML indices, which are not permanent.
export function winterOriginReader(db,fetchText,now,fetchJSON=null){
 if(!fetchText&&!fetchJSON)return null;
 const reads=new Map();
 async function pages(office){
  const key='wsw-origin-pages:'+office;
  let saved=[];
  try{const row=await db?.prepare('SELECT payload,observed FROM evidence_cache WHERE cache_key=?').bind(key).first();
   const payload=JSON.parse(row?.payload??'[]'),pages=Array.isArray(payload)?payload:payload?.pages;
   if(Array.isArray(pages))saved=pages.filter(p=>typeof p.raw==='string'&&p.raw.length<=30000&&(UUID.test(p.productId??'')&&Number.isFinite(Date.parse(p.issuanceTime))||Number.isInteger(p.version)&&p.version>=1&&p.version<=12)&&Date.parse(p.capturedAt)<=now&&now-Date.parse(p.capturedAt)<14*24*WSW_HOUR).slice(0,32);
   if(Number.isFinite(Date.parse(row?.observed))&&now>=Date.parse(row.observed)&&now-Date.parse(row.observed)<WSW_HOUR&&(!fetchJSON||payload?.structuredAttempted===true))return saved;
  }catch{}
  let fresh=[],structured=false,denied=false;
  if(fetchJSON)try{
   const d=await fetchJSON('https://api.weather.gov/products/types/WSW/locations/'+office),rows=d?.['@graph'];
   if(Array.isArray(rows)&&rows.length<=100&&rows.every(p=>validProductMeta(p,office,now))&&new Set(rows.map(p=>p.id)).size===rows.length){
    structured=true;
    // At most 12 UUID reads per office and only once/hour. Reuse stored
    // immutable validated revisions; no per-point historical traffic.
    const candidates=rows.sort((a,b)=>Date.parse(b.issuanceTime)-Date.parse(a.issuanceTime)).slice(0,12);
    for(let i=0;i<candidates.length&&!denied;i+=4){
     const results=await Promise.all(candidates.slice(i,i+4).map(async meta=>{
      const old=saved.find(p=>p.productId===meta.id&&Date.parse(p.issuanceTime)===Date.parse(meta.issuanceTime));
      if(old)return old;
      try{return checkedProduct(await fetchJSON(meta['@id']),meta,office,now)}catch(e){if(accessDenied(e))denied=true;return null}
     }));
     fresh.push(...results.filter(Boolean));
    }
   }
  }catch(e){if(accessDenied(e))denied=true}
  if(!structured&&!denied&&fetchText)fresh=(await Promise.all(Array.from({length:8},(_,i)=>i+1).map(async version=>{
   try{const raw=wswProductText(await fetchText(winterBulletinURL(office,version)));
    if(!raw||raw.length>30000||!raw.includes('/O.NEW.K'+office+'.'))return null;
    return {raw,version,capturedAt:wswISO(now)};
   }catch{return null}
  }))).filter(Boolean);
  const keyFor=p=>p.productId?'uuid:'+p.productId:'raw:'+p.raw;
  const merged=[...new Map([...fresh,...saved].reverse().map(p=>[keyFor(p),p])).values()].reverse().slice(0,32);
  try{await db?.prepare(`INSERT INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,observed=excluded.observed WHERE excluded.observed>=evidence_cache.observed`).bind(key,JSON.stringify({pages:merged,structuredAttempted:!!fetchJSON}),wswISO(now)).run()}catch{}
  return merged;
 }
 return async(reference,zone,{includePredecessor=false}={})=>{
  const office=reference?.id?.slice(1,4);
  if(!['REV','STO'].includes(office)||!/^https:\/\/api\.weather\.gov\/zones\/forecast\/[A-Z]{2}Z\d{3}$/.test(zone??''))return null;
  if(!reads.has(office))reads.set(office,pages(office));
  const code=zone.split('/').at(-1),archive=await reads.get(office);
  const parsed=archive.map(p=>{const validated=parseWinterBulletin(p.raw,office,code,now,{version:p.version??1,historical:true});return validated&&(!p.productId||Date.parse(p.issuanceTime)===Date.parse(validated.issuedAt))?{...validated,capturedAt:p.capturedAt,productId:p.productId}:null});
  const original=originalWinterOutlook(parsed,reference,code,now);
  return includePredecessor?{original,preceding:precedingWinterOutlook(parsed,reference,code,now)}:original;
 };
}
