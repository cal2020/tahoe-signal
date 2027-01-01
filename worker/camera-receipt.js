// A received JPEG is not a confirmed camera observation. Only record bounded
// structural metadata and a SHA-256 of the exact bytes; never retain imagery,
// equate HTTP/file timestamps with capture time, or estimate snow depth.
const MAX_BYTES=3_000_000, MAX_PIXELS=24_000_000;
export function jpegStructure(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<100||bytes.length>MAX_BYTES||bytes[0]!==255||bytes[1]!==216)return null;
 let i=2, dimensions=null,scan=false,entropy=false,scanBytes=0;
 while(i<bytes.length){
  if(entropy){
   if(bytes[i++]!==255){scanBytes++;continue}
   while(bytes[i]===255)i++;
   const marker=bytes[i];
   if(marker===0||marker>=208&&marker<=215){i++;scanBytes++;continue}
   if(!scanBytes)return null;
   i--;entropy=false;
  }
  if(bytes[i++]!==255)return null;
  while(bytes[i]===255)i++;
  const m=bytes[i++];
  if(m===217)return dimensions&&scan&&i===bytes.length?dimensions:null;
  if(!m||m===216||m===1||m>=208&&m<=215||i+2>bytes.length)return null;
  const size=bytes[i]*256+bytes[i+1],end=i+size;
  if(size<2||end>bytes.length)return null;
  if([192,193,194].includes(m)){
   if(dimensions||size<11||bytes[i+2]!==8)return null;
   const height=bytes[i+3]*256+bytes[i+4],width=bytes[i+5]*256+bytes[i+6],components=bytes[i+7];
   if(![1,3,4].includes(components)||size!==8+3*components||width<120||height<90||width*height>MAX_PIXELS)return null;
   dimensions={width,height};
  }
  if(m===218){
   if(!dimensions||size<8)return null;
   const components=bytes[i+2];
   if(components<1||components>4||size!==6+2*components)return null;
   scan=true;entropy=true;scanBytes=0;
  }
  i=end;
 }
 return null;
}
export async function stakeImageReceipt(response){
 if(!response?.ok||response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='image/jpeg'||Number(response.headers.get('content-length'))>MAX_BYTES||!response.body)return null;
 const reader=response.body.getReader(),chunks=[];let length=0;
 try{
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   length+=value.length;
   if(length>MAX_BYTES){await reader.cancel();return null}
   chunks.push(value);
  }
 }finally{reader.releaseLock()}
 const bytes=new Uint8Array(length);let at=0;
 for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length}
 const structure=jpegStructure(bytes);
 if(!structure)return null;
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 return {...structure,bytes:length,sha256:hash,state:'jpeg-structure-checked'};
}
const validImage=r=>r?.listed===true&&r.pageState!=='unavailable'&&r.imageReceived===true&&r.imageEvidence?.state==='jpeg-structure-checked'&&/^[a-f0-9]{64}$/.test(r.imageEvidence.sha256)&&r.snapshot==='https://player.brownrice.com/snapshot/'+r.id+'snowstake';
export function compareStakeImages(rows,previous,slot){
 const prevAt=Date.parse(previous?.slot),now=Date.parse(slot);
 const adjacent=Number.isFinite(now)&&now-prevAt===3600000;
 const unique=(arr,id)=>{const hits=Array.isArray(arr)?arr.filter(x=>x?.id===id):[];return hits.length===1?hits[0]:null};
 const fits=(row,at)=>Number.isFinite(Date.parse(row?.checkedAt))&&Date.parse(row.checkedAt)>=at&&Date.parse(row.checkedAt)<at+3600000;
 return (Array.isArray(rows)?rows:[]).map(r=>{
  if(!['kirkwood','northstar'].includes(r.id)||!validImage(r))return r;
  const old=unique(previous?.cameras,r.id);
  if(unique(rows,r.id)!==r||!adjacent||!validImage(old)||!fits(old,prevAt)||!fits(r,now)||Date.parse(r.checkedAt)<=Date.parse(old.checkedAt))return {...r,imageComparison:{state:'not-compared'}};
  return {...r,imageComparison:{state:r.imageEvidence.sha256===old.imageEvidence.sha256?'identical-bytes':'different-bytes',previousCheckedAt:old.checkedAt}};
 });
}
