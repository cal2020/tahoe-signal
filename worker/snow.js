import {northstarWrittenSnow,northstarWrittenForecast} from './written-snow.js';
// Official measured snowfall only. Missing values remain unknown, never zero.
const SNOW_VAIL={kirkwood:'https://www.kirkwood.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',heavenly:'https://www.skiheavenly.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx',northstar:'https://www.northstarcalifornia.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx'};
const SNOW_PAL='https://www.palisadestahoe.com/mountain-information/mountain-report';
const SNOW_ROSE='https://skirose.com/feed/snow-report-xml';
const SNOW_ROSE_PAGE='https://skirose.com/snow-report/';
const snowVal=v=>{const s=String(v??'').trim().replace(/&quot;|"/g,'');if(/^(?:trace|t)$/i.test(s))return 'Trace';if(/^<\s*(?:\d+(?:\.\d+)?|\.\d+)$/.test(s))return s.replace(/\s/g,'');return /^(?:\d+(?:\.\d+)?)(?:\s*[-–]\s*\d+(?:\.\d+)?)?$/.test(s)?s:null};
export function snowTime(s){const date=String(s??'').replace(/^Updated\s*/i,'').replace(/ at /,' ').trim();if(!date)return null;let t=Date.parse(date);if(!/(?:[+-]\d{2}:?\d{2}|Z|P[SD]T)$/i.test(date)){const rough=new Date(date+' UTC');if(!Number.isFinite(+rough))return null;const zone=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',timeZoneName:'shortOffset'}).formatToParts(rough).find(x=>x.type==='timeZoneName')?.value;const offset=Number(zone?.replace('GMT',''));if(!Number.isFinite(offset))return null;t=+rough-offset*3600000}return Number.isFinite(t)?new Date(t).toISOString():null}
function snowEntry(id,source,issuedAt,stations,extra={}){if(!issuedAt||Date.parse(issuedAt)>Date.now()+300000||!stations.length)throw Error('Source lacks timestamp or measuring station');return {id,source,issuedAt,observedAt:new Date().toISOString(),stale:Date.now()-Date.parse(issuedAt)>12*3600000,previousDay:new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(issuedAt))!==new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),stations,...extra}}
// Resort forecast widget and dated editorial snow forecast are distinct from measured snow.
function snowPlain(html){return String(html||'').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/\s+/g,' ').trim()}
function vailJSON(html,key){try{const m=html.match(new RegExp('FR\\.'+key+'\\s*=\\s*(\\[[^\\n]+\\]);'));return m?JSON.parse(m[1]):[]}catch{return []}}
export function parseVailForecast(html,now=new Date(),id=null){
 const f=vailJSON(html,'forecasts')[0],location=vailJSON(html,'locations')[0];
 const days=(f?.ForecastData||[]).filter(x=>Number.isFinite(Date.parse(x.Date))).map(x=>({date:x.Date,snowDay:snowVal(x.SnowFallDayStandard),snowNight:snowVal(x.SnowFallNightStandard),weather:x.WeatherShortDescription||null}));
 const realTime=v=>Number.isFinite(Date.parse(v))&&Date.parse(v)>Date.UTC(2000,0,1)&&Date.parse(v)<=+now+300000?v:null;
 const widget=days.length?{days,elevation:snowVal(location?.ElevationStandard),issuedAt:realTime(f.CurrentUpdated)||realTime(f.LastCached),observedAt:now.toISOString()}:null;
 // Restrict commentary to its own container, including nested divs. A missing
 // section is not proof that the resort published nothing.
 const opening=html.match(/<div\b[^>]*class="[^"]*\bresort_commentary__body\b[^"]*"[^>]*>/i);
 let body=null;
 if(opening){
  const rest=html.slice(opening.index+opening[0].length,opening.index+opening[0].length+200000);
  let depth=1;
  for(const tag of rest.matchAll(/<\/?div\b[^>]*>/gi)){depth+=tag[0][1]==='/'?-1:1;if(!depth){body=rest.slice(0,tag.index);break;}}
 }
 const headings=[...String(body||'').matchAll(/<(h[1-6]|p|strong)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(m=>snowPlain(m[2]).replace(/(\d)\s+(st|nd|rd|th)\b/gi,'$1'));
 const datePattern=/^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?\s+at\s+(\d{1,2}:\d{2}\s*[AP]M)$/i;
 const date=headings.map(h=>h.match(datePattern)).find(Boolean);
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
 let issuedAt=null;
 if(date){const year=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric'}).format(now));issuedAt=snowTime(date[1]+' '+date[2]+', '+year+' '+date[3]);if(Date.parse(issuedAt)>+now+300000)issuedAt=snowTime(date[1]+' '+date[2]+', '+(year-1)+' '+date[3]);}
 const amounts=[];
 if(issuedAt){for(const para of body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)){
  const text=snowPlain(para[1]);const match=text.match(/(?:expect(?:ed)?|forecast|possible|predict(?:ed)?)[^.!?]{0,70}?(\d+(?:\.\d+)?)\s*(?:to|[-–])\s*(\d+(?:\.\d+)?)\s*inches/i);
  if(!match)continue;const before=text.slice(0,match.index+match[0].length);let period=before.match(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s*:/i)?.[1]||(/overnight|tonight/i.test(before)?'Overnight':null);if(period)amounts.push({period,snow:match[1]+'–'+match[2]});
 }}
 const calendar=id==='northstar'?northstarWrittenForecast(html,+now):null;
 const narrative=calendar||(issuedAt&&amounts.length?{issuedAt,amounts}:null);
 const writtenCheck={checkedAt:now.toISOString(),status:calendar?'calendar-snowfall':body===null?'section-unverified':!snowPlain(body)?'empty':narrative?'dated-snowfall':targetDate?'target-date':'no-dated-snowfall',targetDate,previousPeriod:!!targetDate&&targetDate<today,...(calendar?{targetDates:[...new Set(calendar.amounts.map(a=>a.targetDate))]}:{})};
 return {widget,narrative,writtenCheck};
}
export function parseVailSnow(html,id){const m=html.match(/FR\.snowReportData\s*=\s*(\{[^\n]+\});/);if(!m)throw Error('Snow report data not supplied');const d=JSON.parse(m[1]),s=html.match(/FR\.snowReportSettings\s*=\s*(\{[^\n]+\});/);const settings=s?JSON.parse(s[1]):{};const report=snowEntry(id,SNOW_VAIL[id],snowTime(d.LastUpdatedText),[{name:settings.UseSummitSnowReadings?'Summit reporting':'Resort reporting station',locationsNote:settings.UseSummitSnowReadings?'Summit snow readings; separate base station not supplied':'Measuring elevation not supplied',overnight:snowVal(d.OvernightSnowfall?.Inches),last24:snowVal(d.TwentyFourHourSnowfall?.Inches),last48:snowVal(d.FortyEightHourSnowfall?.Inches),last7:snowVal(d.SevenDaySnowfall?.Inches),base:snowVal(d.BaseDepth?.Inches),season:snowVal(d.CurrentSeason?.Inches),storm:snowVal(d.StormTotal?.Inches)}],{forecast:parseVailForecast(html,new Date(),id)});
 if(id==='northstar')report.writtenSnow=northstarWrittenSnow(html,report);
 return report;
}
export function parsePalisadesSnow(data){const r=data.Resorts?.find(x=>x.Name==='Palisades Tahoe'),d=r?.SnowReport;if(!d)throw Error('Official snow report unavailable');const stations=Object.values(d).filter(v=>v&&typeof v==='object'&&typeof v.Name==='string'&&/^(Palisades|Alpine)\b/.test(v.Name)).map(v=>({name:v.Name,sinceLiftsClosed:snowVal(v.SinceLiftsClosedIn),last72:snowVal(v.Last72HoursIn),last24:snowVal(v.Last24HoursIn),last48:snowVal(v.Last48HoursIn),last7:snowVal(v.Last7DaysIn),base:snowVal(v.BaseIn)}));return ['palisades','alpine'].map(id=>{if(!stations.some(v=>v.name.toLowerCase().startsWith(id)))return {id,source:SNOW_PAL,unavailable:true,stations:[]};return snowEntry(id,SNOW_PAL,snowTime(d.LastUpdate),stations.filter(v=>v.name.toLowerCase().startsWith(id)),{combinedTotals:{storm:snowVal(d.StormTotalIn),season:snowVal(d.SeasonTotalIn),baseRange:snowVal(d.SnowBaseRangeIn),note:'Palisades Tahoe combined resort report, not individual mountain or station totals'},terrain:palAreaTerrain(r,id),parking:(r.ParkingLots||[]).filter(p=>p.Name&&p.Status).filter(p=>id==='alpine'?/Alpine Lots|Deer Park/i.test(p.Name):/Village at Palisades/i.test(p.Name)).map(p=>({name:p.Name,status:p.Status,note:p.Price&&p.Price!=='0'?p.Price:null})),parkingTimestampNote:'Official lot status; source does not supply a lot-specific update time or a count of available spaces.'})})}
function palAreaTerrain(r,id){
 const names=id==='palisades'?['Palisades Peak','Emigrant Peak','High Camp','Granite Peak','Snow King Peak','KT Peak']:['Summit Peak','Scott/Lakeview Peak','Sherwood Bowl'];
 const areas=(r.MountainAreas||[]).filter(a=>names.includes(a.Name)),lifts=[...new Map(areas.flatMap(a=>(a.Lifts||[]).map(l=>[String(l.Id),{name:l.Name,status:l.Status,area:a.Name}]))).values()];
 if(!areas.length)return null;
 const total=areas.every(a=>Number.isInteger(a.TotalTrailsCount))?areas.reduce((n,a)=>n+a.TotalTrailsCount,0):null,open=areas.every(a=>Number.isInteger(a.OpenTrailsCount))?areas.reduce((n,a)=>n+a.OpenTrailsCount,0):null;
 return {lifts,openTrails:open,totalTrails:total,note:'Published ski-area trail counts and lift states; scheduled lifts are not open.'};
}
function roseTag(xml,name){return xml.match(new RegExp('<'+name+'>([^<]*)</'+name+'>','i'))?.[1]?.trim()||''}
// The XML supplies no duration for New_Snow. Keep it out of rolling totals.
export function parseRoseSnow(xml){if(!/<Skirose>/i.test(xml))throw Error('Invalid Mt Rose XML');const liftsRaw=xml.match(/<Lift_Status>([\s\S]*?)<\/Lift_Status>/i)?.[1]||'',lifts=[...liftsRaw.matchAll(/<([A-Za-z_]+)>([^<]*)<\/\1>/g)].map(m=>({name:m[1].replace(/_/g,' '),status:m[2].trim()}));return snowEntry('rose',SNOW_ROSE,snowTime(roseTag(xml,'Updated_Time')),[{name:'Official resort snow report',newSnow:snowVal(roseTag(xml,'New_Snow')),last24:null,storm:snowVal(roseTag(xml,'Storm_Total')),base:snowVal(roseTag(xml,'Base_Depth')),season:snowVal(roseTag(xml,'Season_Total'))}],{lifts,current:{temperature:roseTag(xml,'Temperature'),weather:roseTag(xml,'Weather'),wind:roseTag(xml,'Base'),windDirection:roseTag(xml,'Basedirection')},chutes:{status:roseTag(xml,'Chutes_Gates_Status'),notes:roseTag(xml,'Chutes_Gates_Notes')},terrainParks:[...(xml.match(/<Terrain_Parks>([\s\S]*?)<\/Terrain_Parks>/i)?.[1]||'').matchAll(/<([A-Za-z_]+)>([^<]*)<\/\1>/g)].map(m=>({name:m[1].replace(/_/g,' '),status:m[2].trim()})),parking:[{name:'Main lot',status:roseTag(xml,'Main_Lot_Parking')},{name:'Winters Creek',status:roseTag(xml,'Winters_Creek_Parking')}].filter(p=>p.status)})}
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
 return snowEntry('rose',SNOW_ROSE_PAGE,issuedAt,[{name:'Official resort snow report',last24:null,...values}]);
}
async function fetchRoseSnow(fetchText){
 const read=async(source,parser)=>{try{return parser(await fetchText(source))}catch{return {id:'rose',source,unavailable:true,stations:[]}}};
 const reports=await Promise.all([read(SNOW_ROSE,parseRoseSnow),read(SNOW_ROSE_PAGE,parseRosePageSnow)]);
 const count=r=>Object.values(r.stations?.[0]||{}).filter(v=>v!=null).length;
 const valid=reports.filter(r=>!r.unavailable).sort((a,b)=>Date.parse(b.issuedAt)-Date.parse(a.issuedAt)||count(b)-count(a));
 const primary=valid[0]||reports[0],alternate=valid[1];
 return {...primary,officialSnowSources:reports.map(r=>({source:r.source,issuedAt:r.issuedAt||null,unavailable:!!r.unavailable,stations:r.stations})),
  ...(alternate&&alternate.issuedAt===primary.issuedAt?{sameStampRevisions:[{...alternate,alternateSource:true}]}:{}),
  ...(alternate&&Date.parse(alternate.issuedAt)<Date.parse(primary.issuedAt)?{previousReport:alternate}:{})};
}
export async function fetchSnowReports(fetchText){
 const fail=(id,source)=>({id,source,unavailable:true,stations:[]});
 const entries=await Promise.all([...Object.entries(SNOW_VAIL).map(async([id,url])=>{
  let html;
  try{html=await fetchText(url);return [parseVailSnow(html,id)]}
  catch{
   const report=fail(id,url);
   if(html){report.forecast=parseVailForecast(html,new Date(),id);if(id==='northstar')report.writtenSnow=northstarWrittenSnow(html);}else report.forecast={writtenCheck:{status:'source-unavailable',checkedAt:new Date().toISOString()}};
   return [report];
  }
 }), (async()=>{try{const c=JSON.parse(await fetchText('https://v4.mtnfeed.com/resorts/palisades-tahoe.json'));if(!c.resortIds?.includes(61)||!c.bearerToken)throw Error();const u=new URL('https://mtnpowder.com/feed/v3.json');u.searchParams.set('bearer_token',c.bearerToken);u.searchParams.append('resortId[]','61');return parsePalisadesSnow(JSON.parse(await fetchText(u.href)))}catch{return [fail('palisades',SNOW_PAL),fail('alpine',SNOW_PAL)]}})(), fetchRoseSnow(fetchText).then(r=>[r])]);
 return {reports:entries.flat(),retrievedAt:new Date().toISOString()};
}
