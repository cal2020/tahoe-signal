// CSSL manually measures at 8 AM PST. The homepage rolls some widget values
// at midnight even when its update badge still refers to yesterday.
const csslSource='https://cssl.berkeley.edu/';
const csslStation='Central Sierra Snow Lab, Soda Springs';
const csslHour=3600000;
const csslMonths=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export function parseCssl(text,now=Date.now()){
 const empty={source:csslSource,station:csslStation,checkedAt:new Date(now).toISOString(),unavailable:true};
 if(typeof text!=='string'||text.length>1500000)return empty;
 // Next.js opens head scripts before the content, so remove script blocks
 // rather than using its raw serialized components as measured snowfall.
 const visible=text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<!--[\s\S]*?-->/g,'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
 const m=visible.match(/\b(Updated Today|No Update Today) Snowfall data last updated ([A-Z][a-z]{2}) (\d{1,2}), (\d{1,2}):(\d{2}) (AM|PM) PST\b/);
 if(!m||!/Snowfall values are manually measured at 8am PST/i.test(visible))return empty;
 // The public header omits year. Match it to a non-null point in its own
 // dated cumulative snowfall chart, but never derive new snow from the chart.
 const raw=text.replace(/\\"/g,'"').match(/"snowfallData":(\[[^\]]+\])/);
 let dates=[];try{dates=JSON.parse(raw?.[1]||'[]').filter(r=>/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&typeof r.current==='number'&&Number.isFinite(r.current)).map(r=>r.date).sort()}catch{}
 const date=dates.at(-1);
 if(!date)return empty;
 const [year,month,day]=date.split('-').map(Number);
 if(csslMonths[month-1]!==m[2]||day!==+m[3]||+m[4]<1||+m[4]>12||+m[5]>59)return empty;
 const published=Date.UTC(year,month-1,day,+m[4]%12+(m[6]==='PM'?12:0)+8,+m[5]);
 const measured=Date.UTC(year,month-1,day,16);
 if(!Number.isFinite(published)||published>now||published<measured||now-published>14*24*csslHour)return empty;
 const r={...empty,unavailable:false,publishedAt:new Date(published).toISOString(),measuredAt:new Date(measured).toISOString()};
 const todayPst=new Date(now-8*csslHour).toISOString().slice(0,10);
 if(m[1]!=='Updated Today'||todayPst!==date)return {...r,previousDay:true,measurements:null};
 const values=['24-Hour Snowfall','48-Hour Snowfall','7-Day Snowfall','24-Hour Snowfall SWE'].map(label=>{
  const matches=[...visible.matchAll(new RegExp('\\b'+label+' (\\d+(?:\\.\\d+)?) in\\b','g'))];
  return matches.length===1&&Number.isFinite(+matches[0][1])?+matches[0][1]:null;
 });
 const [last24,last48,last7,swe24]=values;
 if([last24,last48,last7].every(v=>v===null))return {...r,measurements:null};
 // Heights are cumulative snowfall windows, not total snowpack. Reject
 // contradictory rolling values rather than choose a lower number.
 if(last24!==null&&last48!==null&&last24>last48||last48!==null&&last7!==null&&last48>last7)return {...r,disputed:true,measurements:null};
 return {...r,measurements:{last24,last48,last7,swe24},windows:{last24:new Date(measured-24*csslHour).toISOString(),last48:new Date(measured-48*csslHour).toISOString(),last7:new Date(measured-168*csslHour).toISOString()}};
}
export async function fetchCssl(fetchText,now=Date.now()){
 try{return parseCssl(await fetchText(csslSource),now)}catch{return parseCssl(null,now)}
}
