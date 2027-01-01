// Independent, bounded check of the two public relay archive files.
// This records publication and retrieval clocks, not a current road or lift
// condition; the previous month never repairs a current-month coverage gap.
import {pathToFileURL} from 'node:url';
const names=['January','February','March','April','May','June','July','August','September','October','November','December'];
const sources={heavenly:'https://lists.merlins.org/archives/hvconditions/',kirkwood:'https://lists.merlins.org/archives/kwconditions/'};
const local=at=>Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'numeric',day:'numeric'}).formatToParts(new Date(at)).filter(p=>p.type!=='literal').map(p=>[p.type,Number(p.value)]));
const month=at=>{const l=local(at);return l.year+'-'+names[l.month-1]};
const previous=at=>{const l=local(at);return (l.month===1?l.year-1:l.year)+'-'+names[(l.month+10)%12]};
export async function checkRelayArchives({fetcher=fetch,clock=Date.now}={}){
 const now=clock(),target=month(now),prior=previous(now);
 async function read(root,m){
  const source=root+m+'.txt',base={source,month:m};
  try{
   const resp=await fetcher(source,{cache:'no-store',headers:{'cache-control':'no-cache',accept:'text/plain, application/octet-stream, */*'},signal:AbortSignal.timeout(12000)});
   const checkedAt=new Date(clock()).toISOString();
   if(!resp.ok)return {...base,checkedAt,state:'source-unavailable',httpStatus:resp.status};
   const text=await resp.text();
   if(!text.trim())return {...base,checkedAt,state:'empty-archive'};
   if(text.length>2500000)return {...base,checkedAt,state:'report-invalid'};
   const messages=text.split(/^From .+\d{4}\r?$/m).flatMap(s=>{
    const boundary=s.search(/\r?\n\r?\n/);if(boundary<0||!s.slice(boundary).trim())return [];
    const head=s.slice(0,boundary),date=head.match(/^Date:[ \t]*(.+)$/mi)?.[1],id=head.match(/^Message-ID:[ \t]*(.+)$/mi)?.[1];
    if(!date||!id||!Number.isFinite(Date.parse(date)))return [];
    return [Date.parse(date)];
   });
   if(!messages.length)return {...base,checkedAt,state:'report-invalid'};
   const usable=messages.filter(t=>t<=now+60000&&month(t)===m);
   return usable.length?{...base,checkedAt,state:'report-read',postCount:Math.min(usable.length,500),latestPublishedAt:new Date(Math.max(...usable)).toISOString()}: {...base,checkedAt,state:'no-current-month-posts'};
  }catch{return {...base,checkedAt:new Date(clock()).toISOString(),state:'source-unavailable'}}
 }
 const resorts=await Promise.all(Object.entries(sources).map(async ([id,root])=>{
  const current=await read(root,target);
  const rollover=local(now).day<=2&&(['empty-archive','no-current-month-posts'].includes(current.state)||current.state==='source-unavailable'&&[404,410].includes(current.httpStatus));
  return {id,current,...(rollover?{previousArchive:await read(root,prior)}:{})};
 }));
 const verified=resorts.filter(r=>r.current.state==='report-read').length;
 return {status:verified===resorts.length?'relay-current-month-listings-read':'relay-current-month-coverage-incomplete',scope:'Independent public relay archive date and availability check; prior month is historical only; not confirmation of current access or parking.',checkedAt:new Date(clock()).toISOString(),verified,total:resorts.length,resorts};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const r=await checkRelayArchives();console.log(JSON.stringify(r));if(r.verified!==r.total)process.exitCode=1;
}
