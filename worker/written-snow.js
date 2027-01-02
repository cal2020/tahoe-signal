// Northstar's dated report precedes the operations and forecast sections.
// Do not infer an observation time, a snow stake, or a 12-hour amount from "overnight".
const writtenSnowDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
const writtenSnowHeader=/\b(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2})(?:st|nd|rd|th)?,? (20\d{2})(?: (?:at )?(\d{1,2}):(\d\d) ([AP]M) (P[SD]T))?(?: (?:Reporting )?Station: (Summit reporting|Summit|Base|Mid-mountain))? (?=Snowfall in the past )/gi;
const writtenSnowLabel=/Snowfall in the past (12 hours?|24 hours?|7 days?)\s*:\s*(\d{1,3}(?:\.\d+)?\s*(?:inch(?:es)?\b|["″])|[-–—]|n\/a\b)\s*/iy;
function northstarHeader(match){
 const [,month,day,year,hour,minute,ampm,zone,station]=match;
 const date=new Date(month+' '+day+', '+year+' UTC');
 if(!Number.isFinite(+date)||date.getUTCDate()!==Number(day))return null;
 const reportDate=date.toISOString().slice(0,10);
 let issuedAt=null;
 if(hour){
  if(Number(hour)<1||Number(hour)>12||Number(minute)>59)return null;
  const h=Number(hour)%12+(/^p/i.test(ampm)?12:0),offset=/PST/i.test(zone)?8:7;
  const at=+date+(h+offset)*3600000+Number(minute)*60000;
  const local=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hour:'2-digit',hourCycle:'h23'}).format(at);
  if(writtenSnowDate.format(at)!==reportDate||Number(local)!==h)return null;
  issuedAt=new Date(at).toISOString();
 }
 return {reportDate,issuedAt,station:station||null};
}

function northstarDifferences(written,widget){
 const differences=[];
 const t=Date.parse(widget?.issuedAt);
 const widgetDate=Number.isFinite(t)?writtenSnowDate.format(t):null;
 for(const station of widget?.stations||[]){
  for(const field of ['last12','last24','last7']){
   const value=station?.[field];
   if(written[field]===null||value==null||value===''||Number(written[field])===Number(value))continue;
   let reason='unmatched';
   if(widgetDate&&widgetDate!==written.reportDate)reason='different-date';
   else if(written.station&&station.name&&station.name!=='Resort reporting station'){
    const key=name=>name.toLowerCase().replace(/ reporting$/,'');
    if(key(written.station)!==key(station.name))reason='different-station';
    else if(written.issuedAt&&Date.parse(written.issuedAt)===t&&Number.isFinite(Number(value)))reason='conflict';
   }
   differences.push({field,written:written[field],widget:String(value),widgetStation:station.name||null,widgetIssuedAt:widget.issuedAt||null,reason});
  }
 }
 return differences;
}

// A dated heading and undated prose can disagree even without a widget. Do not
// treat them as matching station/window observations, or choose one as truth.
export function writtenSnowPageDifference(w){
 const dated=w?.last24,undated=w?.narrative?.last24;
 const valid=v=>typeof v==='number'?Number.isFinite(v)&&v>=0:typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(w?.reportDate||'')||!valid(dated)||!valid(undated)||Number(dated)===Number(undated))return null;
 return {field:'last24',dated:String(dated),reportDate:w.reportDate,issuedAt:w.issuedAt||null,station:w.station||null,undated:String(undated),reason:'date-or-station-unverified'};
}

export function northstarWrittenSnow(html,widget=null,now=Date.now()){
 if(typeof html!=='string'||!Number.isFinite(+now))return null;
 const text=html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
  .replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&quot;|&#34;/gi,'"').replace(/\s+/g,' ').replace(/(\d)\s+(st|nd|rd|th)\b/gi,'$1$2').trim();
 const matches=[...text.matchAll(writtenSnowHeader)];
 if(matches.length!==1)return null;
 const match=matches[0],header=northstarHeader(match),today=writtenSnowDate.format(+now);
 if(!header||header.reportDate>today||Date.parse(header.issuedAt)>+now+300000)return null;
 const data={...header,previousDay:header.reportDate<today,last12:null,last24:null,last7:null};
 const fields=new Set();
 writtenSnowLabel.lastIndex=match.index+match[0].length;
 let row;
 while((row=writtenSnowLabel.exec(text))){
  const field='last'+parseInt(row[1],10);
  if(fields.has(field))return null;
  fields.add(field);
  data[field]=row[2].match(/^\d+(?:\.\d+)?/)?.[0]??null;
  // A publisher may qualify a rolling amount with separate named stations
  // before the next labelled period. Keep those amounts separate and consume
  // only the exact recognized parenthetical, never arbitrary prose.
  const qualifier=text.slice(writtenSnowLabel.lastIndex).match(/^\(\s*(\d{1,3}(?:\.\d+)?) inches? at the summit and (\d{1,3}(?:\.\d+)?) inches? at mid-mountain\s*\)\s*/i);
  if(qualifier){
   data.stationAmounts=[...(data.stationAmounts||[]),{field,station:'Summit',inches:qualifier[1]},{field,station:'Mid-mountain',inches:qualifier[2]}];
   writtenSnowLabel.lastIndex+=qualifier[0].length;
  }
 }
 if(!fields.size)return null;
 // This is a provisional narrative, separate from the individual lift feed.
 const section=text.slice(match.index+match[0].length).split(/\bMountain Operations &(?:amp;)? Terrain\b/i);
 if(section.length===2){
  const summary=section[1].split(/\b(?:Snow Conditions|Weather Forecast|Village Events)\b/i)[0];
  const entries=[...summary.matchAll(/\bCurrently there are (\d{1,3}) of (\d{1,3}) trails and (\d{1,3}) of (\d{1,3}) lifts open\. These figures are provisional\b/gi)];
  if(entries.length===1){
   const [t,n,l,m]=entries[0].slice(1).map(Number);
   if(n>0&&m>0&&t<=n&&l<=m)data.operations={trails:{open:t,total:n},lifts:{open:l,total:m},provisional:true};
  }
 }
 // The source also publishes prose which can lag the dated header. Capture only
 // an explicit 24-hour snowfall statement, preserving its unknown date/station.
 const prose=[...text.matchAll(/\bVariable overall snow conditions are in play[–—-]including (\d{1,3}(?:\.\d+)?) inches of 24-hour snowfall, (?:a )?\d{1,3}(?:\.\d+)?-inch base, and \d{1,3}(?:\.\d+)? inches for the season[–—-]so ride with care/gi)];
 const narrative=prose.length===1?{last24:prose[0][1],text:prose[0][0],reportDate:null,issuedAt:null,station:null,scope:'undated prose'}:null;
 const narrativeDifferences=narrative?(widget?.stations||[]).filter(s=>s.last24!=null&&s.last24!==''&&Number(s.last24)!==Number(narrative.last24)).map(s=>({field:'last24',written:narrative.last24,widget:String(s.last24),widgetStation:s.name||null,widgetIssuedAt:widget?.issuedAt||null,reason:'undated-narrative'})):[];
 const pageDifference=writtenSnowPageDifference({...data,narrative});
 return {...data,differences:northstarDifferences(data,widget),...(narrative?{narrative,narrativeDifferences}:{}),...(pageDifference?{pageDifference}:{})};
}

// The Northstar commentary supplies calendar targets, not a publication clock.
// Anchor the target year in the verified date heading and the explicit Today
// weekday/month/day; do not use the download date as the forecast's issue date.
export function northstarWrittenForecast(html,now=Date.now()){
 const w=northstarWrittenSnow(html,null,now);
 if(!w?.reportDate)return null;
 const text=html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
  .replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&ndash;|&#8211;/gi,'–').replace(/&mdash;|&#8212;/gi,'—').replace(/\s+/g,' ');
 const sections=text.split(/\bSnow Conditions & Weather Forecast\b/i);
 if(sections.length!==2)return null;
 const section=sections[1].split(/\bVillage Events(?: & Holiday Programming)?\b/i);
 if(section.length!==2)return null;
 const heading=/\b(Today|Tomorrow|Looking Ahead)\s*\((Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s*([A-Za-z]+)\.?\s+(\d{1,2})(?:\s*[–—-][^)]{0,80})?\)\s*:/gi;
 const headings=[...section[0].matchAll(heading)];
 if(!headings.length||headings[0][1].toLowerCase()!=='today'||new Set(headings.map(h=>h[1].toLowerCase())).size!==headings.length)return null;
 const anchor=Date.parse(w.reportDate+'T00:00:00Z'),months=['january','february','march','april','may','june','july','august','september','october','november','december'],weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
 const amounts=[],seen=new Set();
 for(let i=0;i<headings.length;i++){
  const h=headings[i],relation=h[1].toLowerCase();
  const month=months.findIndex(m=>h[3].toLowerCase()===m||h[3].toLowerCase()===m.slice(0,3));
  if(month<0)return null;
  const offsets=relation==='today'?[0]:relation==='tomorrow'?[1]:[2,3,4,5,6,7];
  const matches=offsets.map(n=>new Date(anchor+n*86400000)).filter(d=>d.getUTCMonth()===month&&d.getUTCDate()===Number(h[4])&&weekdays[d.getUTCDay()].toLowerCase()===h[2].toLowerCase());
  if(matches.length!==1)return null;
  const targetDate=matches[0].toISOString().slice(0,10);
  if(seen.has(targetDate))return null;seen.add(targetDate);
  const body=section[0].slice(h.index+h[0].length,headings[i+1]?.index??section[0].length);
  for(const [period,pattern] of [['Daytime',/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*inches of daytime (?:snow|accumulation)\b/gi],['Overnight',/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*inches(?: of snow)? overnight\b/gi]]){
   const entries=[...body.matchAll(pattern)];
   if(entries.length!==1||Number(entries[0][1])>Number(entries[0][2]))continue;
   amounts.push({targetDate,period,snow:entries[0][1]+'–'+entries[0][2]});
  }
 }
 if(!amounts.length)return null;
 return {issuedAt:null,reportDate:w.reportDate,amounts,scope:'calendar-targets',station:null};
}
