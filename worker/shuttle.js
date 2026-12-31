// Public, printed timetable, not a vehicle location or confirmation of daily service.
export const HEAVENLY_SHUTTLE_SOURCE='https://www.skiheavenly.com/explore-the-resort/about-the-resort/getting-here-and-parking.aspx';
const shuttleHeaders=['Transit Center','Boulder Lodge','Stagecoach Lodge','Boulder Lodge (Return)'];
const shuttleClean=s=>s.replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/\s+/g,' ').trim();
export function parseKingsburyTimetable(html){
 const candidates=[...String(html).matchAll(/<table\b[^>]*>([\s\S]*?)<\/table\s*>/gi)].map(m=>[...m[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)].map(r=>[...r[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]\s*>/gi)].map(c=>shuttleClean(c[1])))).filter(rows=>rows[0]?.join('|')===shuttleHeaders.join('|'));
 if(candidates.length!==1)return null;
 const raw=candidates[0].slice(1);
 if(raw.length<2||raw.length>100)return null;
 const rows=[];
 // The source lists unmarked 12-hour times in daytime sequence. Reject
 // unexpected format or ambiguity; never treat a printed time as a live ride.
 for(const row of raw){
  if(row.length!==4)return null;
  const times=[];
  for(let i=0;i<4;i++){
   const m=/^(1[0-2]|[1-9]):([0-5]\d)$/.exec(row[i]);if(!m)return null;
   let t=Number(m[1])%12*60+Number(m[2]);
   const floor=Math.max(i?times[i-1]+1:360,rows.length?rows.at(-1)[i]+1:360);
   while(t<floor)t+=720;
   if(t>21*60||i&&t-times[i-1]>90||rows.length&&t-rows.at(-1)[i]>120||!rows.length&&!i&&t>9*60)return null;
   times.push(t);
  }
  rows.push(times);
 }
 return rows;
}
export async function fetchShuttleTimetable(read,now=Date.now()){
 const retrievedAt=new Date(now).toISOString();
 try{
  const rows=parseKingsburyTimetable(await read(HEAVENLY_SHUTTLE_SOURCE));
  if(rows)return {retrievedAt,source:HEAVENLY_SHUTTLE_SOURCE,kind:'printed-timetable',route:'Kingsbury',dateConfirmed:false,liveServiceConfirmed:false,clockInferred:true,stops:shuttleHeaders,rows};
 }catch{}
 return {retrievedAt,source:HEAVENLY_SHUTTLE_SOURCE,unavailable:true,dateConfirmed:false,liveServiceConfirmed:false};
}

// Mountaineer publishes a season-specific on-demand service window, not a
// timetable of individual vehicles. Scope the extraction to the displayed
// three-column schedule and reject a changed/ambiguous layout conservatively.
export const MOUNTAINEER_SCHEDULE_SOURCE='https://www.mountaineertransit.org/schedule';
export const MOUNTAINEER_FAQ_SOURCE='https://www.mountaineertransit.org/faq';
function scheduleText(html){
 return shuttleClean(String(html).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ').replace(/&#39;|&#x27;|&apos;|[‘’]/gi,"'").replace(/&amp;/gi,'&').replace(/&ndash;|&mdash;|[–—]/gi,'-').replace(/[\u200b\ufeff]/g,' '));
}
function scheduleDate(month,day,year){
 const months=['january','february','march','april','may','june','july','august','september','october','november','december'],i=months.indexOf(month.toLowerCase()),y=Number(year),d=Number(day);
 if(i<0||!Number.isInteger(y)||y<2000||y>2100||d<1||d>31)return null;
 const date=new Date(Date.UTC(y,i,d));return date.getUTCMonth()===i&&date.getUTCDate()===d?date.toISOString().slice(0,10):null;
}
function scheduleClock(value){
 const m=/^(1[0-2]|[1-9])(?::([0-5]\d))?\s*(am|pm)$/i.exec(value);
 return m?Number(m[1])%12*60+Number(m[2]||0)+(m[3].toLowerCase()==='pm'?720:0):NaN;
}
export function parseMountaineerSchedule(html){
 const text=scheduleText(html),sections=[...text.matchAll(/Winter (\d{4})[-/](\d{2}) Operating Schedule ([A-Za-z]+) (\d{1,2}), (\d{4})\s*-\s*([A-Za-z]+) (\d{1,2}), (\d{4}) (.{1,1300}?) IMPORTANT NOTE!/gi)];
 if(sections.length!==1)return null;
 const [,season,next,startMonth,startDay,startYear,endMonth,endDay,endYear,body]=sections[0],first=scheduleDate(startMonth,startDay,startYear),last=scheduleDate(endMonth,endDay,endYear);
 if(!first||!last||startYear!==season||Number(endYear)!==Number(season)+1||endYear.slice(-2)!==next||Date.parse(last)-Date.parse(first)>240*86400000||first>season+'-12-31'||last<endYear+'-01-01')return null;
 // The source places its three column headings together, then the three
 // corresponding hours. Require all three ordered blocks, including each
 // distinct New Year's Eve exception, before reading the cross-valley hours.
 const match=/^Olympic Valley Alpine Meadows Between the two valleys Daily \d{1,2}(?::\d{2})?am\s*-\s*\d{1,2}(?::\d{2})?pm Also: New Year's Eve \d{1,2}(?::\d{2})?pm\s*-\s*\d{1,2}(?::\d{2})?am Thurs\s*-\s*Monday \d{1,2}(?::\d{2})?am\s*-\s*\d{1,2}(?::\d{2})?pm Also: Tues & Wednesday .{1,330}? New Year's Eve \d{1,2}(?::\d{2})?pm\s*-\s*\d{1,2}(?::\d{2})?am Daily (\d{1,2}(?::\d{2})?pm)\s*-\s*(\d{1,2}(?::\d{2})?pm) Also: New Year's Eve (\d{1,2}(?::\d{2})?pm)\s*-\s*(\d{1,2}(?::\d{2})?am) Use the Base to Base Gondola\b/i.exec(body);
 if(!match||!text.includes('Operating Schedule is subject to change without notice'))return null;
 const [opens,closes,extraStart,extraEnd]=match.slice(1).map(scheduleClock);
 if(![opens,closes,extraStart,extraEnd].every(Number.isFinite)||opens>=closes||closes!==extraStart||extraEnd<=0||extraEnd>360)return null;
 return {seasonStart:first,seasonEnd:last,opens,closes,exception:{date:season+'-12-31',closes:1440+extraEnd}};
}
export async function fetchMountaineerSchedule(read,now=Date.now()){
 const retrievedAt=new Date(now).toISOString();
 const common={retrievedAt,source:MOUNTAINEER_SCHEDULE_SOURCE,faq:MOUNTAINEER_FAQ_SOURCE,liveServiceConfirmed:false,rideConfirmed:false};
 try{
  const data=parseMountaineerSchedule(await read(MOUNTAINEER_SCHEDULE_SOURCE));
  if(data)return {...common,kind:'published-service-window',...data};
 }catch{}
 return {...common,unavailable:true};
}
