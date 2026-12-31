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
