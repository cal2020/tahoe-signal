// Independent official WSW text product. A UGC expiry is the bulletin's
// validity limit, NOT the VTEC hazard end. Never promote a past issue to
// current coverage or map a county/office to a resort without its point zone.
const WSW_HOUR=3600000;
const wswISO=t=>new Date(t).toISOString();
const wswMonths=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const wswEvents={'BZ.W':'Blizzard Warning','WS.W':'Winter Storm Warning','WS.A':'Winter Storm Watch','WW.Y':'Winter Weather Advisory','SQ.W':'Snow Squall Warning','LE.W':'Lake Effect Snow Warning','HS.W':'Heavy Snow Warning'};
const wswActiveActions=new Set(['NEW','CON','EXT','EXA','EXB','UPG','COR']);
const wswTerminalActions=new Set(['CAN','EXP','UPG']);
export const winterBulletinURL=office=>'https://forecast.weather.gov/product.php?site='+office+'&issuedby='+office+'&product=WSW&format=CI&version=1&glossary=0';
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
export function parseWinterBulletin(raw,office,zone,now){
 if(!['REV','STO'].includes(office)||!(/^[A-Z]{2}Z\d{3}$/).test(zone))return null;
 const text=wswProductText(raw).replace(/\r/g,'').trim();
 // Match the WMO transmission clock against the explicit local issue date.
 const h=text.match(new RegExp('(?:^|\\n)WWUS\\d{2} K'+office+' (\\d{6})(?: [A-Z]{3})?\\s*\\nWSW'+office+'\\s*\\n'));
 const d=text.match(/National Weather Service[^\n]*\n\s*(\d{1,4}) (AM|PM) (PST|PDT) \w{3} (\w{3}) (\d{1,2}) (\d{4})\b/);
 if(!h||!d)return null;
 const clock=d[1].padStart(4,'0'),hour=+clock.slice(0,2),min=+clock.slice(2);
 if(hour<1||hour>12||min>59||!wswMonths.includes(d[4]))return null;
 const issue=wswExactUTC(+d[6],wswMonths.indexOf(d[4]),+d[5],hour%12+(d[2]==='PM'?12:0),min)+(d[3]==='PST'?8:7)*WSW_HOUR;
 if(!Number.isFinite(issue)||issue>now+300000||now-issue>48*WSW_HOUR)return null;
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
   records.push({event:wswEvents[v[3]],id:[v[2],v[3],v[4]].join('.'),action:v[1],sent:wswISO(issue),onset:onset===null?null:wswISO(onset),ends:wswISO(end),expires:wswISO(expires),source:winterBulletinURL(office),zone,office,description,mixed,current:wswActiveActions.has(v[1])&&!wswTerminalActions.has(v[1])&&expires>now&&end>now,terminal:wswTerminalActions.has(v[1])});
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
