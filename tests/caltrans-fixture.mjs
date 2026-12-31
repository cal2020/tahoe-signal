export function datedBulletin(body,now=new Date()){
 const f=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'long',day:'numeric',hour:'numeric',minute:'2-digit',hour12:true}),p=Object.fromEntries(f.formatToParts(now).map(x=>[x.type,x.value]));
 return '<p>Latest reported as of '+p.month+' '+p.day+', '+p.year+' at '+p.hour+':'+p.minute+' '+p.dayPeriod+'.</p>'+body;
}
