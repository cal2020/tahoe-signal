// This function is embedded into both public builds. It has no runtime imports.
// Keep pixels on the viewer's device. File modification time is never presented
// as shutter time. These cues must not feed routing, alerts or control status.
export function createCameraAnalysis(){
 const history=new Map(), maxAge=5*60000;
 const stamp=t=>new Date(t).toLocaleString('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'})+' PT';
 let observer;
 function accepts(url){
  try{
   const u=new URL(url);
   return !u.username&&!u.password&&!u.hash&&(u.origin==='https://cwwp2.dot.ca.gov'&&/^\/data\/d(?:3|4|10)\/cctv\/image\/[\w.-]+\/[\w.-]+\.jpe?g$/i.test(u.pathname)||u.origin==='https://www.nvroads.com'&&/^\/map\/Cctv\/\d+$/.test(u.pathname)&&!u.search);
  }catch{return false}
 }
 function inspect(url,modified,rgba,now=Date.now()){
  const receipt=text=>text+' · Frame checked '+stamp(now)+' · Capture time unverified; file time is not capture time.';
  const at=Date.parse(modified);
  if(!accepts(url)||!Number.isFinite(at)||at>now+30000)return receipt('File time unavailable or invalid. Comparison skipped.');
  const parsed=new URL(url),key=parsed.origin+parsed.pathname, previous=history.get(key);
  const label='File updated '+stamp(at)+' · ';
  if(now-at>maxAge)return receipt(label+'over 5 minutes old. Comparison skipped.');
  if(previous&&previous.at>at)return receipt(label+'older than the previous file. Comparison skipped.');
  if(!rgba||rgba.length!==96*54*4)return receipt(label+'image analysis unavailable.');
  const pixels=new Uint8Array(rgba.length/4), hist=new Uint16Array(256);
  // Sparse red highlights can identify a view worth a closer look. Reflection,
  // signs, lights, signals and artifacts cannot be distinguished reliably.
  const redBands=new Set();
  let redCount=0;
  for(let j=0;j<pixels.length;j++){
   const i=4*j;
   pixels[j]=(54*rgba[i]+183*rgba[i+1]+19*rgba[i+2])>>8;
   hist[pixels[j]]++;
   if(rgba[i]>=135&&rgba[i]-Math.max(rgba[i+1],rgba[i+2])>=55){
    redBands.add(Math.floor(j/(96*5)));redCount++;
   }
  }
  // Measure central image contrast, excluding the brightest/darkest 5%.
  const quantile=f=>{let n=0;for(let i=0;i<256;i++){n+=hist[i];if(n>=pixels.length*f)return i}};
  const low=quantile(.05),high=quantile(.95),median=quantile(.5);
  const tone=median<28?'Very dark image':median>230?'Very bright image':high-low<40?'Low image contrast':'Distinct light and dark areas';
  const quality=redCount>=6&&redCount<=160&&redBands.size>=2?tone+' · Multiple bright red areas. Check the image for queues or signals':tone;
  if(previous?.at===at)return receipt(label+quality+'. No newer file timestamp; image may be frozen. Check the source overlay.');
  let comparison='';
  if(previous&&at-previous.at<=maxAge&&at-previous.at>=15000){
   let changed=0,identical=true;
   for(let i=0;i<pixels.length;i++){const delta=Math.abs(pixels[i]-previous.pixels[i]);if(delta>=30)changed++;if(delta!==0)identical=false}
   comparison=' · '+(changed===0?'No large pixel changes':(changed*100/pixels.length<1?'<1':String(Math.round(changed*100/pixels.length)))+'% of sampled pixels changed')+' since '+stamp(previous.at);
   // Unchanged sampled brightness is not proof of a frozen camera: a quiet
   // scene can look identical. A newer file time is not shutter-time proof.
   if(identical)comparison+=' · Sampled image unchanged; camera may be frozen. Check the source overlay';
  }
  for(const [path,frame] of history)if(now-frame.at>maxAge)history.delete(path);
  if(history.size>=100)history.delete(history.keys().next().value);
  history.set(key,{at,pixels});
  return receipt(label+quality+comparison+'.');
 }
 function readPixels(img){
  const w=img.naturalWidth,h=img.naturalHeight;
  if(w<120||h<90)return null;
  const canvas=document.createElement('canvas');
  canvas.width=96;canvas.height=54;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  // Ignore the border where Caltrans often places changing text and clocks.
  ctx.drawImage(img,.08*w,.15*h,.84*w,.7*h,0,0,96,54);
  return ctx.getImageData(0,0,96,54).data;
 }
 async function sample(img){
  const url=img.dataset.frame;
  const note=img.closest('.camera')?.querySelector('[data-camera-analysis]');
  if(!img.isConnected||!url||!note)return;
  note.textContent='Checking image and file time… Capture time unverified.';
  let objectURL;
  try{
   if(!accepts(url))throw Error('Unsupported camera');
   const response=await fetch(url,{credentials:'omit',mode:'cors',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(9000)});
   if(!response.ok||!/^image\/jpeg\b/i.test(response.headers.get('Content-Type')||'')||Number(response.headers.get('Content-Length'))>3000000)throw Error('Unexpected camera response');
   const blob=await response.blob();
   if(!img.isConnected)return;
   if(!blob.size||blob.size>3000000)throw Error('Invalid image');
   objectURL=URL.createObjectURL(blob);
   img.loading='eager';
   img.src=objectURL;
   await img.decode();
   if(!img.isConnected)return;
   note.textContent=inspect(url,response.headers.get('Last-Modified'),readPixels(img));
  }catch{
   if(!img.isConnected)return;
   note.textContent='Image analysis unavailable. Capture time unverified; check the source overlay.';
   if(!objectURL)img.src=url;
  }finally{
   if(objectURL)URL.revokeObjectURL(objectURL);
  }
 }
 function watch(images){
  observer?.disconnect();
  if(typeof IntersectionObserver==='function'){
   observer=new IntersectionObserver(entries=>{
    for(const entry of entries)if(entry.isIntersecting){
     observer.unobserve(entry.target);sample(entry.target);
    }
   });
   images.forEach(img=>observer.observe(img));
  }else images.forEach(img=>{img.src=img.dataset.frame;const note=img.closest('.camera')?.querySelector('[data-camera-analysis]');if(note)note.textContent='Image analysis unavailable in this browser. Capture time unverified.'});
 }
 // Sort only the same highway, never a nearer camera on a crossing road.
 function nearIncident(incident,cameras,getMiles){
  if(!incident?.point||!Array.isArray(cameras))return [];
  return cameras.filter(c=>String(c.inService)==='true'&&String(c.location?.route).replace(/\D/g,'')===incident.road)
   .map(c=>({c,distance:getMiles(incident.point,{lat:Number(c.location.latitude),lon:Number(c.location.longitude)})}))
   .filter(x=>Number.isFinite(x.distance)&&x.distance>=0&&x.distance<=5)
   .sort((a,b)=>a.distance-b.distance).slice(0,6);
 }
 function inspectImage(img,sourceURL,modified){try{return inspect(sourceURL,modified,readPixels(img))}catch{return 'Image quality unavailable. Capture time unverified; check the source overlay.'}}
 return {inspect,inspectImage,accepts,watch,nearIncident,sample};
}
