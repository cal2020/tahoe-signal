import {readRoseSourceReceipt,readResortReport} from './source-check.js';
import {northstarWrittenSnow,northstarWrittenForecast} from './written-snow.js';
// Official measured snowfall only. Missing values remain unknown, never zero.
const SNOW_VAIL={kirkwood:'https://www.kirkwood.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',heavenly:'https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',northstar:'https://www.northstarcalifornia.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx'};
const SNOW_PAL='https://www.palisadestahoe.com/mountain-information/mountain-report';
const SNOW_ROSE='https://skirose.com/feed/snow-report-xml';
const SNOW_ROSE_PAGE='https://skirose.com/snow-report/';
// Preserve a published number/range or trace, but reject impossible ranges
// and date-only or ambiguous local observations rather than guessing.
const snowVal=v=>{
 const s=String(v??'').trim().replace(/&quot;|&#34;|["″]/g,'');
 if(/^(?:trace|t)$/i.test(s))return 'Trace';
 const upper=s.match(/^<\s*(\d+(?:\.\d+)?|\.\d+)$/);
 if(upper)return Number.isFinite(+upper[1])?'<'+Number(upper[1]):null;
 const m=s.match(/^(\d+(?:\.\d+)?|\.\d+)(?:\s*[-–]\s*(\d+(?:\.\d+)?|\.\d+))?$/);
 return m&&Number.isFinite(+m[1])&&(!m[2]||Number.isFinite(+m[2])&&+m[2]>=+m[1])?(m[1].startsWith('.')?'0':'')+s.replace(/([-–]\s*)\./g,(_,sep)=>sep+'0.'):null;
};
// Keep explicit invalid fields distinguishable from omitted or unpublished ones.
function snowStationInput(meta,raw){
 const station={...meta},measurementErrors=[];
 for(const [key,value] of Object.entries(raw)){
  station[key]=snowVal(value);
  if(station[key]===null&&value!=null&&!/^(?:\s*|[-–—]+|n\/?a|not (?:reported|available|published)|null)$/i.test(String(value).trim()))measurementErrors.push(key);
 }
 return measurementErrors.length?{...station,measurementErrors}:station;
}
// Canonical comparison only. Raw publisher values and station metadata
// remain in receipts. A trace or upper bound is a published measurement,
// not zero; range punctuation, field order and missing nulls are immaterial.
export function publishedSnowValue(value){
 const v=snowVal(value);
 if(v===null||v==='Trace'||v.startsWith('<'))return v;
 const numbers=v.split(/\s*[-–]\s*/).map(Number);
 return numbers[0]===numbers.at(-1)?String(numbers[0]):numbers.join('-');
}
// The Palisades publisher includes the measuring elevation in each station's
// exact name. Only accept an explicitly labelled, feet-qualified suffix.
// Retain old station keys when the new field is redundant with the name.
export function embeddedSnowStationElevation(station){
 const m=String(station?.name??'').match(/^(?:Palisades|Alpine)\b.+,\s*el\.\s*(\d{4,5})\s*(?:['′]|ft\.?|feet)\s*$/i);
 const feet=m?Number(m[1]):null;
 return feet>=1000&&feet<=20000?feet:null;
}
export function comparableSnowStationElevation(station){
 const embedded=embeddedSnowStationElevation(station);
 return embedded!==null&&station?.elevationFt===embedded?null:station?.elevationFt??null;
}
export const snowStationIdentity=s=>JSON.stringify([s?.name,comparableSnowStationElevation(s),s?.locationsNote??null]);
export const snowStationWatchLabel=s=>[s?.name,Number.isFinite(comparableSnowStationElevation(s))?comparableSnowStationElevation(s)+' ft':'',s?.locationsNote||''].filter(Boolean).join(' · ');
const snowMeasurementFields=new Set(['newSnow','overnight','sinceLiftsClosed','last12','last24','last48','last72','last4','last5','last6','last7','storm','base','summit','season']);
export function snowStationsFingerprint(stations){
 if(!Array.isArray(stations))return null;
 const rows=stations.map(station=>JSON.stringify(Object.fromEntries(Object.keys(station).filter(key=>key!=='vailWidgetFields'&&(key!=='elevationFt'||comparableSnowStationElevation(station)!==null)).sort().flatMap(key=>{
  const v=snowMeasurementFields.has(key)?publishedSnowValue(station[key]):station[key];
  return v==null||v===''?[]:[[key,v]];
 }))));
 return JSON.stringify(rows.sort());
}
const snowClockPT=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export function snowTime(s){
 const value=String(s??'').replace(/^Updated:?\s*/i,'').replace(/ at /i,' ').trim();
 if(!value)return null;
 // ISO timestamps (Palisades) carry the explicit source offset; Vail and
 // Rose use printed month/day/year clocks, and Rose may omit the zone.
 const iso=value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i);
 const local=value.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)\s*(PST|PDT|Z|[+-]\d{2}:?\d{2})?$/i);
 let year,month,day,hour,minute,second,millisecond=0,zone;
 if(iso){
  year=+iso[1];month=+iso[2];day=+iso[3];hour=+iso[4];minute=+iso[5];second=+(iso[6]||0);millisecond=+(iso[7]||0)*1000;zone=iso[8];
 }else if(local){
  const names=['january','february','march','april','may','june','july','august','september','october','november','december'];
  month=names.findIndex(n=>n===local[1].toLowerCase()||n.slice(0,3)===local[1].toLowerCase())+1;
  year=+local[3];day=+local[2];const h=+local[4];if(h<1||h>12)return null;
  hour=h%12+(local[7].toUpperCase()==='PM'?12:0);minute=+local[5];second=+(local[6]||0);zone=local[8];
 }else return null;
 if(year<1900||year>9999||month<1||month>12||day<1||day>31||hour>23||minute>59||second>59)return null;
 const rough=Date.UTC(year,month-1,day,hour,minute,second,millisecond);
 const calendar=new Date(rough);if(calendar.getUTCFullYear()!==year||calendar.getUTCMonth()!==month-1||calendar.getUTCDate()!==day)return null;
 if(zone){
  zone=zone.toUpperCase();
  if(zone==='Z')return calendar.toISOString();
  if(zone==='PST'||zone==='PDT')return new Date(rough+(zone==='PST'?8:7)*3600000).toISOString();
  const z=zone.match(/^([+-])(\d{2}):?(\d{2})$/);
  if(!z||+z[2]>23||+z[3]>59)return null;
  return new Date(rough-(z[1]==='+'?1:-1)*(+z[2]*60+Number(z[3]))*60000).toISOString();
 }
 // Only a unique Pacific wall-clock match is evidence. Spring-forward
 // missing times and fall-back duplicate times cannot establish an issue.
 const possible=[7,8].map(h=>rough+h*3600000).filter(t=>{
  const p=Object.fromEntries(snowClockPT.formatToParts(t).map(x=>[x.type,x.value]));
  return +p.year===year&&+p.month===month&&+p.day===day&&+p.hour===hour&&+p.minute===minute&&+p.second===second;
 });
 return possible.length===1?new Date(possible[0]).toISOString():null;
}
function snowEntry(id,source,issuedAt,stations,extra={}){if(!issuedAt||Date.parse(issuedAt)>Date.now()+300000||!stations.length)throw Error('Source lacks timestamp or measuring station');return {id,source,issuedAt,observedAt:new Date().toISOString(),stale:Date.now()-Date.parse(issuedAt)>12*3600000,previousDay:new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(issuedAt))!==new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),stations,...extra}}
// Resort forecast widget and dated editorial snow forecast are distinct from measured snow.
function snowPlain(html){return String(html||'').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/&#39;|&apos;/g,"'").replace(/&quot;|&#34;/gi,'"').replace(/&ndash;|&#8211;/gi,'–').replace(/&mdash;|&#8212;/gi,'—').replace(/\s+/g,' ').trim()}
function vailJSON(html,key){try{const m=html.match(new RegExp('FR\\.'+key+'\\s*=\\s*(\\[[^\\n]+\\]);'));return m?JSON.parse(m[1]):[]}catch{return []}}
const forecastPT=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
const forecastMonths=['january','february','march','april','may','june','july','august','september','october','november','december'];
const forecastWeekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const dateStamp=(y,m,d)=>{const at=new Date(Date.UTC(y,m,d));return at.getUTCFullYear()===y&&at.getUTCMonth()===m&&at.getUTCDate()===d?at.toISOString().slice(0,10):null};
const hasZone=v=>typeof v==='string'&&/(?:Z|[+-]\d{2}:?\d{2}|P[SD]T)$/i.test(v);
// A date-only widget target is already a calendar date, not UTC midnight.
// A zone-less midnight target likewise supplies only a calendar day.
function widgetTarget(v){
 if(typeof v!=='string')return null;
 const calendar=v.match(/^(\d{4})-(\d\d)-(\d\d)(?:T00:00(?::00(?:\.0+)?)?)?$/);
 if(calendar)return dateStamp(+calendar[1],+calendar[2]-1,+calendar[3]);
 if(!hasZone(v)||!Number.isFinite(Date.parse(v)))return null;
 const prefix=v.match(/^(\d{4})-(\d\d)-(\d\d)/);
 if(prefix&&!dateStamp(+prefix[1],+prefix[2]-1,+prefix[3]))return null;
 return forecastPT.format(new Date(v));
}
// Resolve omitted calendar year only when the printed weekday and local clock
// independently agree. Never roll a future publication back one year merely
// because its month/day is ahead of the current date.
function editorialIssue(date,now){
 if(!date)return null;
 const [,weekday,month,day,explicitYear,clock]=date;
 const m=forecastMonths.findIndex(n=>n===month.toLowerCase()||n.slice(0,3)===month.toLowerCase()),today=forecastPT.format(now),year=+today.slice(0,4);
 if(m<0)return null;
 const thisStamp=dateStamp(year,m,+day);
 const years=explicitYear?[+explicitYear]:thisStamp&&thisStamp>today?[year-1]:[year];
 for(const y of years){
  const stamp=dateStamp(y,m,+day);
  if(!stamp||forecastWeekdays[new Date(stamp+'T12:00:00Z').getUTCDay()].toLowerCase()!==weekday.toLowerCase())continue;
  const issuedAt=snowTime(month+' '+day+', '+y+' '+clock);
  if(!issuedAt||Date.parse(issuedAt)>+now+300000||forecastPT.format(new Date(issuedAt))!==stamp)continue;
  const rawClock=clock.match(/^(\d{1,2}):(\d\d)\s*([AP]M)$/i);
  if(!rawClock||+rawClock[1]<1||+rawClock[1]>12||+rawClock[2]>59)continue;
  const expected=(+rawClock[1]%12+(/^P/i.test(rawClock[3])?12:0))*60+Number(rawClock[2]);
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(issuedAt)).map(p=>[p.type,p.value]));
  if(Number(parts.hour)*60+Number(parts.minute)!==expected)continue;
  return issuedAt;
 }
 return null;
}
// A qualifier before or after a range supplies its target period. Additional
// ranges inherit "inches" only in the same explicit forecast sentence.
function editorialAmounts(body,issuedAt){
 const result=[],sourceDate=forecastPT.format(new Date(issuedAt)),anchor=Date.parse(sourceDate+'T00:00:00Z');
 const day='(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)';
 const period='(?:overnight|tonight|'+day+'(?:\\s+(?:night|morning|afternoon|daytime))?)';
 const beforePeriod=new RegExp('\\b('+period+')\\b','gi'),afterPeriod=new RegExp('^\\s*(?:of\\s+(?:new\\s+)?snow\\s+|(?:of\\s+)?(?:accumulation|snowfall)\\s+|(?:expected|possible)\\s+|on\\s+)?('+period+')\\b','i');
 const intent=/\b(?:expect(?:ed|ing)?|forecast|possible|predict(?:ed)?|anticipat(?:e|ed))\b/i;
 const absolute=label=>{
  if(/^(?:overnight|tonight)$/i.test(label))return sourceDate;
  const weekday=forecastWeekdays.findIndex(d=>label.toLowerCase().startsWith(d.toLowerCase()));
  const a=new Date(anchor),offset=(weekday-a.getUTCDay()+7)%7;
  return new Date(anchor+offset*86400000).toISOString().slice(0,10);
 };
 for(const para of String(body||'').matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)){
  // Split only at sentence punctuation, not decimals.
  const sentences=snowPlain(para[1]).split(/(?<=[.!?])\s+(?=[A-Z])/);
  for(const sentence of sentences){
   const ranges=[...sentence.matchAll(/(\d+(?:\.\d+)?)\s*(?:to|[-–])\s*(\d+(?:\.\d+)?)\s*(inches?\b|["″])?/gi)];
   let previousEnd=0,priorInches=false,priorForecast=false;
   for(let i=0;i<ranges.length;i++){
    const range=ranges[i],prefix=sentence.slice(previousEnd,range.index),suffix=sentence.slice(range.index+range[0].length,ranges[i+1]?.index??sentence.length);
    previousEnd=range.index+range[0].length;
    const after=afterPeriod.exec(suffix),following=after?.[1]||null;
    const preceding=[...prefix.matchAll(beforePeriod)].at(-1)?.[1]||null;
    const additional=/\banother\s*$/i.test(prefix);
    const explicit=!!range[3],inherit=!explicit&&additional&&priorInches&&priorForecast&&!!following;
    const continuation=/^\s*(?:and|plus)\s*(?:another\s*)?$/i.test(prefix);
    const expected=intent.test(prefix)||/^\s*(?:of\s+(?:new\s+)?snow\s+)?(?:expected|possible)\b/i.test(suffix)||((additional||continuation)&&priorForecast);
    if(!expected||(!explicit&&!inherit)||!Number.isFinite(+range[1])||+range[1]>+range[2]){priorInches=false;priorForecast=false;continue}
    let label=following||preceding;if(!label){priorInches=false;priorForecast=false;continue}
    const combinedNight=preceding&&following&&/^(?:overnight|tonight)$/i.test(following)&&forecastWeekdays.some(d=>preceding.toLowerCase()===d.toLowerCase());
    if(combinedNight)label=preceding+' overnight';
    // Contradictory immediate labels are not the same target. A follow-up
    // "another" may explicitly introduce a new target after its own range.
    if(preceding&&following&&!additional&&!combinedNight&&preceding.toLowerCase()!==following.toLowerCase()&&!(/^(?:tonight|overnight)$/i.test(preceding)&&/^(?:tonight|overnight)$/i.test(following)))continue;
    const normalized=/^(?:overnight|tonight)$/i.test(label)?'Overnight':label[0].toUpperCase()+label.slice(1);
    result.push({period:normalized,snow:range[1]+'–'+range[2],targetDate:absolute(normalized)});
    if(after)previousEnd+=after[0].length;
    priorInches=explicit||inherit;priorForecast=true;
   }
  }
 }
 return [...new Map(result.map(a=>[JSON.stringify(a),a])).values()];
}
function vailCommentary(html){
 html=String(html||'').replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
 // Restrict commentary to its own container, including nested divs. A missing
 // section is not proof that the resort published nothing.
 const openings=[...html.matchAll(/<div\b[^>]*class="[^"]*\bresort_commentary__body\b[^"]*"[^>]*>/gi)];
 if(openings.length>1)return null;
 const opening=openings[0];
 let body=null;
 if(opening){
  const rest=html.slice(opening.index+opening[0].length,opening.index+opening[0].length+200000);
  let depth=1;
  for(const tag of rest.matchAll(/<\/?div\b[^>]*>/gi)){depth+=tag[0][1]==='/'?-1:1;if(!depth){body=rest.slice(0,tag.index);break;}}
 }
 if(body!==null)body=body.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
 return body;
}
function vailEditorialHeadings(body){
 const headings=[...String(body||'').matchAll(/<(h[1-6]|p|strong)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(m=>snowPlain(m[2]).replace(/(\d)\s+(st|nd|rd|th)\b/gi,'$1'));
 const datePattern=/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\s+at\s+(\d{1,2}:\d{2}\s*[AP]M)$/i;
 const numericPattern=/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?\s*\|\s*(\d{1,2}:\d{2}\s*[AP]M)$/i;
 const dates=[...new Map(headings.map(h=>{
  const numeric=h.match(numericPattern);
  if(!numeric)return h.match(datePattern);
  const [,weekday,m,d,y,clock]=numeric;
  if(+m<1||+m>12)return null;
  return [h,weekday,forecastMonths[+m-1],d,y,clock];
 }).filter(Boolean).map(m=>[JSON.stringify(m.slice(1).map(v=>v?.toLowerCase()??null)),m])).values()];
 return {headings,date:dates.length===1?dates[0]:null,ambiguousClock:dates.length>1};
}


// A dated Heavenly powder report may give a measured rolling amount with
// only a calendar-date heading. Retain the written report independently:
// a publication day is not an issue clock, stake, or accumulation cutoff.
export function heavenlyWrittenSnow(html,now=new Date(),widget=null){
 const body=vailCommentary(html),{headings,date,ambiguousClock}=vailEditorialHeadings(body);
 if(body===null||ambiguousClock||!Number.isFinite(+now))return null;
 const today=forecastPT.format(now),issuedAt=editorialIssue(date,now);
 if(date&&!issuedAt)return null;
 const calendar=headings.map(h=>h.match(/^(\d{1,2})\/(\d{1,2})\/(20\d{2})\s+Heavenly Powder Report(?:\s*:|$)/i)).filter(Boolean);
 const stamps=calendar.map(m=>dateStamp(+m[3],+m[1]-1,+m[2]));
 if(stamps.some(d=>!d||d>today)||new Set(stamps).size>1)return null;
 const reportDate=issuedAt?forecastPT.format(new Date(issuedAt)):stamps[0];
 if(!reportDate||stamps.some(d=>d!==reportDate))return null;
 // Inline tag boundaries may split a word (e.g. <strong>i</strong>nches).
 const text=snowPlain(body.replace(/<\/?(?:span|strong|b|em|i)\b[^>]*>/gi,''));
 const morning=[...text.matchAll(/\b(?:we(?:'|’)ve|we have) woken up to (?:an incredible )?(\d{1,3}(?:\.\d+)?) inches? of fresh snow\b/gi)];
 const rolling=[...text.matchAll(/\b(?:we(?:'|’)ve|we have) (?:scored|received|recorded) (\d{1,3}(?:\.\d+)?)\s*(?:inches?\b|["″])\s+of fresh (?:powder|snow)\s+(?:in|over)\s+the (?:last|past) 48 hours\b/gi)];
 if(morning.length>1||rolling.length>1||(!issuedAt||!morning.length)&&!rolling.length)return null;
 const differences=[];
 if(rolling.length){
  const v=rolling[0][1],at=Date.parse(widget?.issuedAt),widgetDate=Number.isFinite(at)?forecastPT.format(at):null;
  for(const station of widget?.stations||[]){
   if(!/^\d+(?:\.\d+)?$/.test(String(station.last48??''))||Number(station.last48)===Number(v))continue;
   differences.push({field:'last48',written:v,widget:String(station.last48),widgetStation:station.name||null,widgetIssuedAt:widget.issuedAt||null,reason:widgetDate&&widgetDate!==reportDate?'different-date':'unmatched'});
  }
 }
 return {reportDate,issuedAt,station:null,previousDay:reportDate<today,...(issuedAt&&morning.length?{morningFresh:morning[0][1]}:{}),...(rolling.length?{last48:rolling[0][1]}:{}),differences};
}
// A dated resort editorial note may contain valuable qualitative weather and
// access guidance even when no snowfall range is printed. Extract only the
// explicit forecast/advisory forms; never classify a highway checkpoint or
// a named lift status from unscoped resort prose.
function heavenlyAdvisory(body,issuedAt,now){
 if(!body||!issuedAt)return null;
 const text=snowPlain(body.replace(/<\/?(?:span|strong|b|em|i)\b[^>]*>/gi,''));
 const wind=[...text.matchAll(/(?:^|[.!?]\s+)heavy snowfall is expected to continue throughout the day,\s*along with strong winds of (\d{1,3})\s*[-–—]\s*(\d{1,3})\s*mph and gusts reaching (\d{1,3})\s*[-–—]\s*(\d{1,3})\s*mph\b/gi)];
 const values=wind.length===1?wind[0].slice(1).map(Number):null;
 const forecastWind=values&&values[0]<=values[1]&&values[2]<=values[3]&&values[3]<=200&&values[1]<=200&&values[2]>=values[0]?{windMph:values.slice(0,2),gustMph:values.slice(2)}:null;
 const heavySnowExpected=/(?:^|[.!?]\s+)heavy snowfall is expected to continue throughout the day\b/i.test(text);
 const delaysExpected=/(?:^|[.!?]\s+)guests should anticipate delays and challenging travel conditions\b/i.test(text);
 const liftPreparation=/(?:^|[.!?]\s+)our mountain teams are working hard to dig out lifts and prepare the mountain\b/i.test(text);
 const baseAccessAdvisory=/(?:^|[.!?]\s+)at this time, all roads leading to Heavenly(?:'|’)s base areas require chains or 4WD (?:w\/|with) snow tires\b/i.test(text);
 if(!forecastWind&&!heavySnowExpected&&!delaysExpected&&!liftPreparation&&!baseAccessAdvisory)return null;
 return {issuedAt,checkedAt:now.toISOString(),scope:'resort-commentary',previousDay:forecastPT.format(new Date(issuedAt))<forecastPT.format(now),...(forecastWind?{forecastWind}:{}),...(heavySnowExpected?{heavySnowExpected:true}:{}),...(delaysExpected?{delaysExpected:true}:{}),...(liftPreparation?{liftPreparation:true}:{}),...(baseAccessAdvisory?{baseAccessAdvisory:true}:{})};
}
// Northstar's heading identifies a calendar date, not an issue clock.
// Keep provisional plans and the undated page preface separate from actual lifts.
function northstarAdvisory(body,now){
 if(!body)return null;
 const date=northstarWrittenSnow(body,null,+now);
 if(!date?.reportDate)return null;
 const text=snowPlain(body).replace(/(\d)\s+(st|nd|rd|th)\b/gi,'$1$2');
 const header=[...text.matchAll(/\bWeather & Snowfall\s+(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s+[A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2}\s+(?=Snowfall in the past )/gi)];
 if(header.length!==1||new Date(date.reportDate+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'long',timeZone:'UTC'}).toLowerCase()!==header[0][1].toLowerCase())return null;
 const prefix=text.slice(0,header[0].index);
 const split=text.slice(header[0].index+header[0][0].length).split(/\bMountain Operations & Terrain\b/i);
 if(split.length!==2)return null;
 const blocks=split[1].split(/\bSnow Conditions & Weather Forecast\b/i);
 if(blocks.length!==2)return null;
 const plan=blocks[0];
 const list=(pattern)=>{
  const matches=[...plan.matchAll(pattern)];
  if(matches.length!==1)return null;
  const items=matches[0][1].split(/,\s*(?:and\s+)?|\s+and\s+/i).map(x=>x.trim());
  return items.length>0&&items.length<=30&&new Set(items).size===items.length&&items.every(x=>/^[A-Za-z0-9][A-Za-z0-9 .'-]{0,60}$/.test(x))?items.sort():null;
 };
 const provisionalOpenings=/\bOpening & Status:\s*Terrain and lift openings are provisional and storm-dependent\b/i.test(plan);
 const priorityLifts=provisionalOpenings?list(/\bfrontside priorities \(such as ([^)]+)\) targeted first as safety work clears\b/gi):null;
 const scheduledLifts=provisionalOpenings?list(/\bScheduled \/ Featured Lifts \(when cleared\):\s*([^.]+)\s*\./gi):null;
 // The publisher distinguishes the featured list from additional lifts that are only possible.
 const tentative=scheduledLifts?list(/\bScheduled \/ Featured Lifts \(when cleared\):\s*[^.]+\s*\.\s+([A-Za-z0-9][A-Za-z0-9 ,'-]+?) are possible but not guaranteed\s*\./gi):null;
 const possibleLifts=tentative&&!tentative.some(n=>scheduledLifts.some(p=>p.toLowerCase()===n.toLowerCase()))?tentative:null;
 const learningCarpetsClosed=/\bLearning Terrain:\s*No Carpets will be open today for learning terrain\s*\./i.test(plan);
 const terrainParksClosed=/\bTerrain Parks:\s*Closed while crews dig out and rebuild features after the storm\s*\./i.test(plan);
 const undatedAvalancheWork=/\bOur Mountain Operations teams are actively working to clear lifts, downed trees, and trails for the safety of our guests, alongside ongoing avalanche control work\s*\./i.test(prefix);
 const undatedWindHoldRisk=/\bExpect delays, wind holds, and dynamic openings throughout the day\s*[–—-]/i.test(prefix);
 if(!provisionalOpenings&&!learningCarpetsClosed&&!terrainParksClosed&&!undatedAvalancheWork&&!undatedWindHoldRisk)return null;
 return {scope:'resort-calendar-operations',reportDate:date.reportDate,issuedAt:null,checkedAt:now.toISOString(),previousDay:date.previousDay,...(provisionalOpenings?{provisionalOpenings:true}:{}),...(priorityLifts?{priorityLifts}:{}),...(scheduledLifts?{scheduledLifts}:{}),...(possibleLifts?{possibleLifts}:{}),...(learningCarpetsClosed?{learningCarpetsClosed:true}:{}),...(terrainParksClosed?{terrainParksClosed:true}:{}),...(undatedAvalancheWork?{undatedAvalancheWork:true}:{}),...(undatedWindHoldRisk?{undatedWindHoldRisk:true}:{})};
}
export function parseVailForecast(html,now=new Date(),id=null){
 const f=vailJSON(html,'forecasts')[0],location=vailJSON(html,'locations')[0];
 const days=(f?.ForecastData||[]).flatMap(x=>{const targetDate=widgetTarget(x.Date);return targetDate?[{date:x.Date,targetDate,snowDay:snowVal(x.SnowFallDayStandard),snowNight:snowVal(x.SnowFallNightStandard),weather:x.WeatherShortDescription||null}]:[]});
 const realTime=v=>hasZone(v)&&Number.isFinite(Date.parse(v))&&Date.parse(v)>Date.UTC(2000,0,1)&&Date.parse(v)<=+now+300000?new Date(v).toISOString():null;
 // CurrentUpdated / LastCached identify update and cache clocks, not a verified forecast issue.
 const widget=days.length?{days,elevation:snowVal(location?.ElevationStandard),issuedAt:null,sourceUpdatedAt:realTime(f.CurrentUpdated),sourceCachedAt:realTime(f.LastCached),observedAt:now.toISOString()}:null;
 const body=vailCommentary(html);
 const {headings,date}=vailEditorialHeadings(body);
 // A date in "forecast for tomorrow" is the forecast's target, not its
 // publication timestamp. In particular do not turn an old forecast into a
 // current one just because it was retrieved today.
 const target=headings.map(h=>h.match(/^Forecast for (?:tomorrow|today)\b[^.]{0,80}?(\d{1,2})\/(\d{1,2})\/(20\d{2})$/i)).find(Boolean);
 let targetDate=null;
 if(target){
  const d=new Date(Date.UTC(+target[3],+target[1]-1,+target[2]));
  if(d.getUTCMonth()===+target[1]-1&&d.getUTCDate()===+target[2])targetDate=d.toISOString().slice(0,10);
 }
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const issuedAt=editorialIssue(date,now);
 const amounts=issuedAt?editorialAmounts(body,issuedAt):[];
 const calendar=id==='northstar'?northstarWrittenForecast(html,+now):null;
 const narrative=calendar||(issuedAt&&amounts.length?{issuedAt,amounts}:null);
 const writtenCheck={checkedAt:now.toISOString(),status:calendar?'calendar-snowfall':body===null?'section-unverified':!snowPlain(body)?'empty':narrative?'dated-snowfall':targetDate?'target-date':'no-dated-snowfall',targetDate,previousPeriod:!!targetDate&&targetDate<today,...(calendar?{targetDates:[...new Set(calendar.amounts.map(a=>a.targetDate))]}:{})};
 const advisory=id==='heavenly'?heavenlyAdvisory(body,issuedAt,now):id==='northstar'?northstarAdvisory(body,now):null;
 return {widget,narrative,writtenCheck,...(advisory?{advisory}:{})};
}
// The public widget uses explicit visibility switches. Embedded values are
// not measurements published to skiers when their field is hidden.
function vailObject(html,key){
 const matches=[...String(html).matchAll(new RegExp('FR\\.'+key+'\\s*=\\s*','g'))];
 if(matches.length!==1)throw Error('Official '+key+' missing or ambiguous');
 const start=matches[0].index+matches[0][0].length;
 if(html[start]!=='{')throw Error('Invalid official '+key);
 let depth=0,quoted=false,escaped=false;
 for(let i=start;i<html.length;i++){
  const c=html[i];
  if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue}
  if(c==='"'){quoted=true;continue}
  if(c==='{')depth++;
  if(c==='}'&&!--depth)return JSON.parse(html.slice(start,i+1));
 }
 throw Error('Incomplete official '+key);
}
function vailNightLabel(html,settings){
 const classify=value=>{
  const label=snowPlain(value).toLowerCase();
  if(/^12\s*[- ]?\s*(?:hr|hour)s?\.?\s+snow(?:fall)?$/.test(label))return 'last12';
  if(/^overnight\s+snow(?:fall)?$/.test(label))return 'overnight';
  return null;
 };
 const key=classify(settings.TwelveHrSnowfallLabel);
 const contexts=[...html.matchAll(/FR\.snowReportContext\s*=\s*\{([\s\S]{0,6000}?)\};/g)];
 if(contexts.length){
  const labels=[...contexts[0][1].matchAll(/(?:^|[,\n])\s*['"]?OvernightSnowfall['"]?\s*:\s*(['"])(.*?)\1/g)];
  if(contexts.length!==1||labels.length!==1||classify(labels[0][2])!==key)return null;
 }
 return key;
}
export function parseVailSnow(html,id){
 const d=vailObject(html,'snowReportData'),settings=vailObject(html,'snowReportSettings');
 if(settings.HideSnowReport!==false)throw Error(settings.HideSnowReport===true?'Official snow report hidden':'Official snow report visibility unverified');
 const raw={},vailWidgetFields={};
 const take=(field,flag,source)=>{
  const visibility=settings[flag];
  vailWidgetFields[field]=visibility===true?'published':visibility===false?'publisher-hidden':'visibility-unverified';
  raw[field]=visibility===true?d[source]?.Inches:null;
 };
 for(const [field,flag,source] of [['last24','Show24Hr','TwentyFourHourSnowfall'],['last48','Show48Hr','FortyEightHourSnowfall'],['last7','Show7Day','SevenDaySnowfall'],['base','BaseDepth','BaseDepth'],['season','ShowTotalSeasonSnowfall','CurrentSeason']])take(field,flag,source);
 const night=vailNightLabel(html,settings);
 raw.overnight=null;raw.last12=null;raw.storm=null;
 vailWidgetFields.overnight='not-published';vailWidgetFields.last12='not-published';
 if(night)take(night,'Show12Hr','OvernightSnowfall');
 else if(settings.Show12Hr!==false)vailWidgetFields.overnight=vailWidgetFields.last12='window-unverified';
 // No public storm metric exists in the inspected Vail widget mapping.
 vailWidgetFields.storm=d.StormTotal!=null?'visibility-unverified':'not-published';
 const summit=settings.UseSummitSnowReadings===true,report=snowEntry(id,SNOW_VAIL[id],snowTime(d.LastUpdatedText),[snowStationInput({name:summit?'Summit reporting':'Resort reporting station',locationsNote:summit?'Summit snow readings; separate base station not supplied':'Measuring elevation not supplied',vailWidgetFields},raw)],{forecast:parseVailForecast(html,new Date(),id)});
 if(id==='northstar')report.writtenSnow=northstarWrittenSnow(html,report);
 if(id==='heavenly')report.writtenSnow=heavenlyWrittenSnow(html,new Date(),report);
 return report;
}
// Earlier parsers treated an embedded 12h field as overnight and assumed
// an embedded storm field was visible. Preserve the stored receipt, but
// do not publish those unsupported interpretations as historical snowfall.
export function qualifyLegacyVailSnow(report,source=report?.source){
 if(!report||!Object.values(SNOW_VAIL).includes(source))return report;
 const stations=report.stations?.map(s=>{
  if(s.vailWidgetFields)return s;
  const vailWidgetFields={legacy:"unverified"};const copy={...s};
  for(const key of ['overnight','last12','storm']){
   if(copy[key]!=null)vailWidgetFields[key]='legacy-visibility-unverified';
   copy[key]=null;
  }
  return {...copy,vailWidgetFields};
 });
 const qualify=r=>qualifyLegacyVailSnow(r,r?.source||source);
 return {...report,...(stations?{stations}:{}),...(report.sameStampRevisions?{sameStampRevisions:report.sameStampRevisions.map(qualify)}:{}),...(report.previousReport?{previousReport:qualify(report.previousReport)}:{}),...(report.newerReport?{newerReport:qualify(report.newerReport)}:{}),...(report.historicalRevisions?{historicalRevisions:report.historicalRevisions.map(h=>({...h,latest:qualify(h.latest),earlier:(h.earlier||[]).map(qualify)}))}:{})};
}
export function parsePalisadesSnow(data){const r=data.Resorts?.find(x=>x.Name==='Palisades Tahoe'),d=r?.SnowReport;if(!d)throw Error('Official snow report unavailable');const stations=Object.values(d).filter(v=>v&&typeof v==='object'&&typeof v.Name==='string'&&/^(Palisades|Alpine)\b/.test(v.Name)).map(v=>snowStationInput({name:v.Name,...(embeddedSnowStationElevation({name:v.Name})!==null?{elevationFt:embeddedSnowStationElevation({name:v.Name})}:{})},{sinceLiftsClosed:v.SinceLiftsClosedIn,last72:v.Last72HoursIn,last24:v.Last24HoursIn,last48:v.Last48HoursIn,last7:v.Last7DaysIn,base:v.BaseIn}));return ['palisades','alpine'].map(id=>{if(!stations.some(v=>v.name.toLowerCase().startsWith(id)))return {id,source:SNOW_PAL,unavailable:true,stations:[]};return snowEntry(id,SNOW_PAL,snowTime(d.LastUpdate),stations.filter(v=>v.name.toLowerCase().startsWith(id)),{combinedTotals:{storm:snowVal(d.StormTotalIn),season:snowVal(d.SeasonTotalIn),baseRange:snowVal(d.SnowBaseRangeIn),note:'Palisades Tahoe combined resort report, not individual mountain or station totals'},terrain:palAreaTerrain(r,id),parking:(r.ParkingLots||[]).filter(p=>p.Name&&p.Status).filter(p=>id==='alpine'?/Alpine Lots|Deer Park/i.test(p.Name):/Village at Palisades/i.test(p.Name)).map(p=>({name:p.Name,status:p.Status,note:p.Price&&p.Price!=='0'?p.Price:null})),parkingIssuedAt:snowTime(r.LastUpdate||data.LastUpdate),parkingTimestampNote:'Official lot status; source does not supply a lot-specific update time or a count of available spaces.'})})}
function palAreaTerrain(r,id){
 const names=id==='palisades'?['Palisades Peak','Emigrant Peak','High Camp','Granite Peak','Snow King Peak','KT Peak']:['Summit Peak','Scott/Lakeview Peak','Sherwood Bowl'];
 const areas=(r.MountainAreas||[]).filter(a=>names.includes(a.Name)),lifts=[...new Map(areas.flatMap(a=>(a.Lifts||[]).map(l=>[String(l.Id),{name:l.Name,status:l.Status,area:a.Name}]))).values()];
 if(!areas.length)return null;
 const total=areas.every(a=>Number.isInteger(a.TotalTrailsCount))?areas.reduce((n,a)=>n+a.TotalTrailsCount,0):null,open=areas.every(a=>Number.isInteger(a.OpenTrailsCount))?areas.reduce((n,a)=>n+a.OpenTrailsCount,0):null;
 return {lifts,openTrails:open,totalTrails:total,note:'Published ski-area trail counts and lift states; scheduled lifts are not open.'};
}
function roseTag(xml,name){return xml.match(new RegExp('<'+name+'>([^<]*)</'+name+'>','i'))?.[1]?.trim()||''}
// The XML supplies no duration for New_Snow. Keep it out of rolling totals.
export function parseRoseSnow(xml){if(!/<Skirose>/i.test(xml))throw Error('Invalid Mt Rose XML');const liftsRaw=xml.match(/<Lift_Status>([\s\S]*?)<\/Lift_Status>/i)?.[1]||'',lifts=[...liftsRaw.matchAll(/<([A-Za-z_]+)>([^<]*)<\/\1>/g)].map(m=>({name:m[1].replace(/_/g,' '),status:m[2].trim()}));return snowEntry('rose',SNOW_ROSE,snowTime(roseTag(xml,'Updated_Time')),[snowStationInput({name:'Official resort snow report'},{newSnow:roseTag(xml,'New_Snow'),last24:null,storm:roseTag(xml,'Storm_Total'),base:roseTag(xml,'Base_Depth'),season:roseTag(xml,'Season_Total')})],{lifts,current:{temperature:roseTag(xml,'Temperature'),weather:roseTag(xml,'Weather'),wind:roseTag(xml,'Base'),windDirection:roseTag(xml,'Basedirection')},chutes:{status:roseTag(xml,'Chutes_Gates_Status'),notes:roseTag(xml,'Chutes_Gates_Notes')},terrainParks:[...(xml.match(/<Terrain_Parks>([\s\S]*?)<\/Terrain_Parks>/i)?.[1]||'').matchAll(/<([A-Za-z_]+)>([^<]*)<\/\1>/g)].map(m=>({name:m[1].replace(/_/g,' '),status:m[2].trim()})),parking:[['Main lot','Main_Lot_Parking'],['Winters Creek','Winters_Creek_Parking']].flatMap(([name,tag])=>{const matches=[...xml.matchAll(new RegExp('<'+tag+'>([^<]*)</'+tag+'>','gi'))],status=matches.length===1?matches[0][1].trim():null;return status&&/^(Open|Closed|Full|Sold out|TBD|Unknown)$/i.test(status)?[{name,status}]:[]})})}
// Rose publishes lot rows and a separately untimed Mountain Notes block.
const roseParkingNames={'Main Lot Parking':'Main lot','Winters Creek Parking':'Winters Creek'};
function roseParkingPage(html){
 const body=String(html||'').replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
 const rows=[...body.matchAll(/<div\b[^>]*class="[^"]*\bcolumn-parking-name\b[^"]*"[^>]*>[\s\S]{0,500}?<div\b[^>]*class="[^"]*\brose-name\b[^"]*"[^>]*>([\s\S]{0,120}?)<\/div>[\s\S]{0,240}?<div\b[^>]*class="[^"]*\bcolumn-parking-status\b[^"]*"[^>]*>([\s\S]{0,250}?)<\/div>/gi)].flatMap(m=>{
  const name=roseParkingNames[snowPlain(m[1])],status=snowPlain(m[2]);
  return name&&/^(Open|Closed|Full|Sold out|TBD|Unknown)$/i.test(status)?[{name,status}]:[];
 });
 const parking=Object.values(roseParkingNames).flatMap(name=>{const matches=rows.filter(p=>p.name===name);return matches.length===1?matches:[]});
 const notes=[...body.matchAll(/<div\b[^>]*id="mountain-notes"[^>]*>[\s\S]{0,300}?<h3\b[^>]*>Mountain Notes<\/h3>[\s\S]{0,500}?<div\b[^>]*class="[^"]*\bflex-cell\b[^"]*"[^>]*>([\s\S]{0,3000}?)<\/div>/gi)];
 const note=notes.length===1&&/\bWinters Creek Parking TBD\.\s*Will depend on NDOT Progress tonight\./i.test(snowPlain(notes[0][1]))?{lot:'Winters Creek',state:'pending',dependsOn:'NDOT progress',targetDate:null,issuedAt:null}:null;
 return {...(parking.length?{parking}:{}),...(note?{parkingNote:note}:{})};
}
function roseParkingEvidence(reports){
 const sources=reports.map(r=>({source:r.source,reportIssuedAt:r.issuedAt||null,checkedAt:r.checkedAt||r.observedAt||null,unavailable:!!r.unavailable,parking:r.parking||[],...(r.parkingNote?{note:r.parkingNote}:{})}));
 const valid=sources.filter(s=>!s.unavailable&&s.parking.length&&Number.isFinite(Date.parse(s.reportIssuedAt)));
 const newest=valid.map(s=>s.reportIssuedAt).sort().at(-1)||null,latest=valid.filter(s=>s.reportIssuedAt===newest);
 const names=[...new Set(latest.flatMap(s=>s.parking.map(p=>p.name)))],parking=names.map(name=>{
  const entries=latest.flatMap(s=>s.parking.filter(p=>p.name===name).map(p=>({source:s.source,status:p.status})));
  const distinct=new Set(entries.map(p=>p.status.toLowerCase().trim()));
  return distinct.size===1?{name,status:entries[0].status}:{name,status:'Disputed',sourceStates:entries};
 });
 return {parking,parkingIssuedAt:newest,parkingCheckedAt:latest.map(s=>s.checkedAt).sort().at(-1)||null,parkingSources:sources,parkingTimestampNote:'Lot-specific update times and available spaces are not published.',...(sources.find(s=>s.note)?{parkingNote:{...sources.find(s=>s.note).note,source:SNOW_ROSE_PAGE,checkedAt:sources.find(s=>s.note).checkedAt}}:{})};
}
// Read the dated official page independently of the XML. Ignore unrelated
// numbers in forecasts, lift notices and the untimed page body.
export function parseRosePageSnow(html){
 const cards=[...String(html||'').matchAll(/<div\b[^>]*class="[^"]*weather-card summary-stat[^"]*"[^>]*>([\s\S]{0,4500}?)<div\b[^>]*class="weather-updated"[^>]*>([\s\S]*?)<\/div>/gi)];
 if(cards.length!==1)throw Error('Dated Mt. Rose snow card unavailable');
 const [_,body,date]=cards[0],values={};
 const fields={'New Snow':'newSnow','Storm Total':'storm','Base Depth':'base','Season Total':'season'};
 for(const match of body.matchAll(/<h2\b[^>]*class="stat"[^>]*>([\s\S]*?)<\/h2>\s*<p\b[^>]*class="subtitle"[^>]*>([\s\S]*?)<\/p>/gi)){
  const field=fields[snowPlain(match[2])];if(!field)continue;
  if(Object.hasOwn(values,field))throw Error('Duplicate snow statistic');
  values[field]=snowVal(snowPlain(match[1]).replace(/&#8211;|&ndash;/g,'–'));
 }
 if(Object.keys(values).length!==4)throw Error('Incomplete Mt. Rose snow card');
 const issuedAt=snowTime(snowPlain(date).replace(/^Updated:\s*/i,''));
 return snowEntry('rose',SNOW_ROSE_PAGE,issuedAt,[{name:'Official resort snow report',last24:null,...values}],roseParkingPage(html));
}
async function fetchRoseSnow(fetchText){
 const read=async(source,parser)=>{
  const {ok,text:body,checkedAt,observedAt,attempts,transportFailure,httpStatus}=await readRoseSourceReceipt(fetchText,source);
  if(!ok)return {id:'rose',source,unavailable:true,reason:'source-unavailable',checkedAt,attempts,...(transportFailure?{transportFailure}:{}),...(httpStatus?{httpStatus}:{}),stations:[]};
  try{const report=parser(body);return {...report,observedAt,checkedAt,attempts}}
  catch{return {id:'rose',source,unavailable:true,reason:'dated-report-unverified',checkedAt,attempts,stations:[],...(source===SNOW_ROSE_PAGE?roseParkingPage(body):{})}}
 };

 const reports=await Promise.all([read(SNOW_ROSE,parseRoseSnow),read(SNOW_ROSE_PAGE,parseRosePageSnow)]);
 const count=r=>Object.values(r.stations?.[0]||{}).filter(v=>v!=null).length;
 const valid=reports.filter(r=>!r.unavailable).sort((a,b)=>Date.parse(b.issuedAt)-Date.parse(a.issuedAt)||count(b)-count(a));
 const primary=valid[0]||reports[0],alternate=valid[1];
 return {...primary,...roseParkingEvidence(reports),officialSnowSources:reports.map(r=>({source:r.source,issuedAt:r.issuedAt||null,observedAt:r.observedAt||null,checkedAt:r.checkedAt||null,attempts:r.attempts??null,unavailable:!!r.unavailable,...(r.reason?{reason:r.reason}:{}),...(r.transportFailure?{transportFailure:r.transportFailure}:{}),...(r.httpStatus?{httpStatus:r.httpStatus}:{}),stations:r.stations})),
  ...(alternate&&alternate.issuedAt===primary.issuedAt&&snowStationsFingerprint(alternate.stations)!==snowStationsFingerprint(primary.stations)?{sameStampRevisions:[{...alternate,alternateSource:true}]}:{}),
  ...(alternate&&Date.parse(alternate.issuedAt)<Date.parse(primary.issuedAt)?{previousReport:alternate}:{})};
}
export async function fetchSnowReports(fetchText,readSource=null){
 const read=url=>readSource?readSource(url):fetchText(url);
 const fail=(id,source,check)=>({id,source,unavailable:true,stations:[],snowCheck:check});
 const entries=await Promise.all([...Object.entries(SNOW_VAIL).map(async([id,url])=>{
  let html;
  const result=await readResortReport(()=>read(url),body=>{html=body;return parseVailSnow(body,id)});
  if(result.ok)return [{...result.report,observedAt:result.observedAt,snowCheck:result.check}];
  const report=fail(id,url,result.check);
  if(html){report.forecast=parseVailForecast(html,new Date(result.check.checkedAt),id);if(id==='northstar')report.writtenSnow=northstarWrittenSnow(html);if(id==='heavenly')report.writtenSnow=heavenlyWrittenSnow(html,new Date(result.check.checkedAt));}
  else report.forecast={writtenCheck:{status:'source-unavailable',checkedAt:result.check.checkedAt}};
  return [report];
 }), (async()=>{
  const config=await readResortReport(()=>read('https://v4.mtnfeed.com/resorts/palisades-tahoe.json'),text=>{
   const c=JSON.parse(text);if(!c.resortIds?.includes(61)||!c.bearerToken)throw Error('Invalid configuration');
   const u=new URL('https://mtnpowder.com/feed/v3.json');u.searchParams.set('bearer_token',c.bearerToken);u.searchParams.append('resortId[]','61');return u.href;
  });
  if(!config.ok)return ['palisades','alpine'].map(id=>fail(id,SNOW_PAL,{...config.check,state:config.check.state==='report-invalid'?'configuration-invalid':'configuration-unavailable'}));
  const result=await readResortReport(()=>read(config.report),text=>parsePalisadesSnow(JSON.parse(text)));
  return result.ok?result.report.map(r=>({...r,...(!r.unavailable?{observedAt:result.observedAt}:{}),snowCheck:r.unavailable?{...result.check,state:'report-invalid'}:result.check})):['palisades','alpine'].map(id=>fail(id,SNOW_PAL,result.check));
 })(), fetchRoseSnow(fetchText).then(r=>[r])]);
 return {reports:entries.flat(),retrievedAt:new Date().toISOString()};
}
