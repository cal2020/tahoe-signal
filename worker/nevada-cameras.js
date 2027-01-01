// Public Nevada 511 text-report camera directory; not the key-gated developer API.
const origin='https://www.nvroads.com',source=origin+'/cctv';
export const NV_CAMERA_ROUTES=['I-80','US-50','SR-431','SR-207','SR-28','I-580','SR-88'];
const idOf=r=>String(r?.id??'');
function cameraRow(r){
 if(r?.state!=='Nevada'||r.region!=='Reno'||!/^\d+$/.test(idOf(r))||typeof r.roadway!=='string')return null;
 const m=/^POINT \((-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)\)$/.exec(r.latLng?.geography?.wellKnownText||'');
 if(!m||r.latLng.geography.coordinateSystemId!==4326)return null;
 const lon=Number(m[1]),lat=Number(m[2]),name=r.roadway.trim().replace(/\s+/g,' ');
 // Match the primary road, not a road name mentioned at an intersection. Limit
 // to the west Reno/Tahoe/Carson approaches used by Ridgepop's road groups.
 const match=/^(I|US|SR)[ -]?(80|580|50|431|207|28|88)(?=\b|@)/i.exec(name);
 if(!match||/\b(?:test|training)\b/i.test(name))return null;
 const route=match[1].toUpperCase()+'-'+match[2];
 const bounds={ 'I-80':[39.47,39.56,-120.01,-119.73], 'I-580':[39.12,39.54,-119.86,-119.71], 'US-50':[38.94,39.18,-120.01,-119.76], 'SR-431':[39.24,39.43,-120.01,-119.72], 'SR-207':[38.92,39.00,-119.96,-119.76], 'SR-28':[39.08,39.27,-120.02,-119.88], 'SR-88':[38.84,38.96,-119.83,-119.72] }[route];
 if(!bounds||lat<bounds[0]||lat>bounds[1]||lon<bounds[2]||lon>bounds[3])return null;
 const direction=/^(?:Northbound|Southbound|Eastbound|Westbound|North|South|East|West)$/i.test(r.direction||'')?r.direction:null;
 const id=idOf(r),image=(Array.isArray(r.images)?r.images:[]).find(i=>i?.imageUrl==='/map/Cctv/'+id&&String(i.id)===id);
 const sourceStatus=r.visible===false||image?.disabled===true||image?.blocked===true?'disabled':r.visible===true&&image?.disabled===false&&image?.blocked===false?'listed':'unknown';
 return {id,route,name:name.slice(0,200),lat,lon,direction,sourceStatus,sourceURL:origin+'/map#camera-'+id,imageURL:sourceStatus==='listed'?origin+'/map/Cctv/'+id:null,observedAt:null,imageFreshness:'unknown'};
}
export function normalizeNevadaCameras(rows,retrievedAt){
 const cameras=rows.map(cameraRow).filter(Boolean).sort((a,b)=>NV_CAMERA_ROUTES.indexOf(a.route)-NV_CAMERA_ROUTES.indexOf(b.route)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
 return {source,retrievedAt,unavailable:false,directoryComplete:true,scope:'Reno dispatch region, named Tahoe/Reno/Carson approach corridors; test cameras excluded',statewideCount:rows.length,regionCount:rows.filter(r=>r?.region==='Reno').length,groups:NV_CAMERA_ROUTES.map(route=>({route,count:cameras.filter(c=>c.route===route).length})),cameras};
}
export async function fetchNevadaCameras(fetchJSON,clock=()=>Date.now()){
 const failure=()=>({source,checkedAt:new Date(clock()).toISOString(),retrievedAt:null,unavailable:true,directoryComplete:false,statewideCount:null,regionCount:null,groups:NV_CAMERA_ROUTES.map(route=>({route,count:null})),cameras:[]});
 try{
  const page=async start=>{const url=new URL(origin+'/List/GetData/Cameras');url.searchParams.set('query',JSON.stringify({columns:[],order:[],start,length:100,search:{value:''}}));url.searchParams.set('lang','en');return fetchJSON(url.href)};
  const first=await page(0),total=first?.recordsFiltered;
  if(!Number.isSafeInteger(total)||total<1||total>1000||first.recordsTotal!==total)throw Error('Unverified statewide inventory');
  const pages=[first];
  // Bounded parallel batches, with count and ID agreement across all pages.
  for(let start=100;start<total;start+=300){const offsets=[start,start+100,start+200].filter(n=>n<total);pages.push(...await Promise.all(offsets.map(page)))}
  const rows=[],ids=new Set();
  for(const p of pages){if(p?.recordsFiltered!==total||p.recordsTotal!==total||!Array.isArray(p.data)||p.data.length!==Math.min(100,total-rows.length))throw Error('Partial Nevada camera inventory');for(const r of p.data){const id=idOf(r);if(!/^\d+$/.test(id)||ids.has(id)||String(r.DT_RowId??id)!==id)throw Error('Unstable Nevada camera inventory');rows.push(r);ids.add(id)}}
  if(rows.length!==total||!rows.some(r=>r.region==='Reno'))throw Error('Incomplete Nevada camera inventory');
  return normalizeNevadaCameras(rows,new Date(clock()).toISOString());
 }catch{return failure()}
}

// Byte-gate the official image route. A listed ID is not proof of a valid
// picture, and the source sometimes returns an HTTP 200 PNG error graphic.
// Only a bounded JPEG with a resolved image structure is admitted; not a
// guarantee that the JPEG is live, distinct, or actually shows the road.
function cameraJPEGDimensions(b){
 if(b.length<32||b[0]!==255||b[1]!==216||b.at(-2)!==255||b.at(-1)!==217)return null;
 let dim=null;
 for(let i=2;i+4<=b.length;){
  if(b[i++]!==255)return null;while(b[i]===255)i++;
  const marker=b[i++];
  if(marker===218){if(!dim||i+2>=b.length)return null;const n=b[i]*256+b[i+1];return n>=6&&i+n<b.length-2?dim:null}
  if(marker===0||marker===216||marker===217||marker>=208&&marker<=215)return null;
  if(i+2>b.length)return null;const n=b[i]*256+b[i+1];if(n<2||i+n>b.length-2)return null;
  if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)){
   if(dim||n<11)return null;const height=b[i+3]*256+b[i+4],width=b[i+5]*256+b[i+6],components=b[i+7];
   if(b[i+2]!==8||width<1||height<1||width>4096||height>4096||![1,3,4].includes(components)||n!==8+3*components)return null;dim={width,height};
  }
  i+=n;
 }
 return null;
}
async function boundedCameraImage(r){
 const max=3000000,declared=Number(r.headers.get('content-length')||0);
 if(declared>max)throw Error('Oversized camera image');
 const reader=r.body?.getReader();if(!reader)throw Error('Missing image body');
 const parts=[];let length=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>max)throw Error('Oversized camera image');parts.push(value)}}
 catch(error){try{await reader.cancel()}catch{}throw error}
 const bytes=new Uint8Array(length);let pos=0;for(const part of parts){bytes.set(part,pos);pos+=part.length}
 return bytes;
}
export async function nevadaCameraImageResponse(request,readDirectory,fetcher=fetch,clock=()=>Date.now()){
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Ridgepop-Camera-Capture-Time':'unknown'};
 const fail=(state,status=502,more={})=>new Response(request.method==='HEAD'?null:'Nevada camera image unverified',{status,headers:{...headers,...more,'X-Ridgepop-Camera-State':state}});
 if(!['GET','HEAD'].includes(request.method))return fail('method-not-allowed',405,{Allow:'GET, HEAD'});
 const u=new URL(request.url),id=u.searchParams.get('id');
 if(u.pathname!=='/api/nevada-camera-image'||[...u.searchParams.keys()].length!==1||u.searchParams.getAll('id').length!==1||!/^\d{1,9}$/.test(id||''))return fail('invalid-id',400);
 let d;try{d=await readDirectory()}catch{return fail('directory-unavailable')}
 const age=clock()-Date.parse(d?.retrievedAt);
 if(d?.directoryComplete!==true||d.unavailable!==false||!Number.isFinite(age)||age<0||age>5*60000||!Array.isArray(d.cameras))return fail('directory-unavailable');
 const c=d.cameras.find(c=>c.id===id);
 if(!c||!NV_CAMERA_ROUTES.includes(c.route)||c.sourceStatus!=='listed'||c.imageURL!==origin+'/map/Cctv/'+id)return fail('not-listed',404);
 const identity={'X-Ridgepop-Camera-ID':id,'X-Ridgepop-Camera-Directory-At':d.retrievedAt};
 let r;try{r=await fetcher(c.imageURL,{redirect:'manual',signal:AbortSignal.timeout(9000),headers:{Accept:'image/jpeg'}})}catch{return fail('transport-error',502,identity)}
 const receipt={...identity,'X-Ridgepop-Camera-Source-Status':String(r.status)};
 if(!r.ok){try{await r.body?.cancel()}catch{}return fail('source-http',502,receipt)}
 const kind=(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
 if(kind!=='image/jpeg'){try{await r.body?.cancel()}catch{}return fail('unverified-format',502,{...receipt,'X-Ridgepop-Camera-Source-Format':kind==='image/png'?'image/png':'other'})}
 try{
  const bytes=await boundedCameraImage(r),dim=cameraJPEGDimensions(bytes);
  if(!dim)return fail('invalid-jpeg',502,receipt);
  const received=clock(),modified=Date.parse(r.headers.get('last-modified')),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  return new Response(request.method==='HEAD'?null:bytes,{headers:{...headers,...receipt,'Content-Type':'image/jpeg','X-Ridgepop-Camera-State':'jpeg-received','X-Ridgepop-Camera-Received':new Date(received).toISOString(),'X-Ridgepop-Camera-SHA256':hash,'X-Ridgepop-Camera-Width':String(dim.width),'X-Ridgepop-Camera-Height':String(dim.height),...(Number.isFinite(modified)&&modified<=received+30000?{'Last-Modified':new Date(modified).toUTCString()}: {})}});
 }catch{return fail('invalid-jpeg',502,receipt)}
}
