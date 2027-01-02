// Adjacent NWS grid forecast checks, not measured weather or operating limits.
// Keep whole exact ski-day windows, compare only the same grid and height,
// and never turn a missing field or same-clock conflict into a revision.
const mountainWeatherTools=(()=>{
const minute=60000,time=v=>Date.parse(v);
const fields={
 dayTemperature:['dayStart','dayEnd',5,32],
 nightTemperature:['nightStart','dayStart',5,32],
 dayGust:['dayStart','dayEnd',10,40],
 nightGust:['nightStart','dayStart',10,40],
 snowLevel:['dayStart','dayEnd',1000,'elevation'],
 nightSnowLevel:['nightStart','dayStart',1000,'elevation'],
 morningCloud:['dayStart','morningEnd',25],
 morningTemperature:['dayStart','morningEnd',5,32],
 middayTemperature:['morningEnd','middayEnd',5,32],
 afternoonTemperature:['middayEnd','dayEnd',5,32],
 middayCloud:['morningEnd','middayEnd',25],
 afternoonCloud:['middayEnd','dayEnd',25],
 morningWeather:['dayStart','morningEnd'],
 middayWeather:['morningEnd','middayEnd'],
 afternoonWeather:['middayEnd','dayEnd'],
 dayWeather:['dayStart','dayEnd'],
 nightWeather:['nightStart','dayStart'],
 refreezePossible:['nightStart','dayStart']
};
const range=v=>v&&Number.isFinite(v.min)&&Number.isFinite(v.max)&&v.min<=v.max;
const types=v=>Array.isArray(v)&&v.every(t=>typeof t==='string'&&/^[a-z_]{1,45}$/.test(t));
const value=(field,v)=>field==='refreezePossible'?(typeof v==='boolean'?v:null):field.endsWith('Weather')?(types(v)?[...new Set(v)].sort():null):range(v)?{min:v.min,max:v.max}:null;
function mountainWeatherSnapshot(r,checkedAt){
 const checked=time(checkedAt),issued=time(r?.issuedAt);
 if(!r||r.stale||r.unavailable||r.olderResponseAt||r.gridDisputes?.length||r.gridRead?.state!=='direct'||!(issued<=checked&&checked-issued<=12*3600000)||!Number.isFinite(r.gridElevationFt)||r.gridElevationFt<=0||!Array.isArray(r.skiOutlook?.days))return null;
 const grid=[r.office,r.x,r.y].join('/'),source=r.source;
 if(!/^(REV|STO)\/\d+\/\d+$/.test(grid)||source!=='https://api.weather.gov/gridpoints/'+r.office+'/'+r.x+','+r.y)return null;
 const rows=[];
 for(const d of r.skiOutlook.days){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(d?.date||''))continue;
  for(const [field,[a,b]] of Object.entries(fields)){
   const start=time(d[a]),end=time(d[b]);
   if(!(checked<=start&&start<end&&end-start<=16*3600000))continue;
   const v=value(field,d[field]);
   rows.push({date:d.date,field,start:new Date(start).toISOString(),end:new Date(end).toISOString(),value:v});
  }
 }
 const keys=rows.map(key);if(new Set(keys).size!==keys.length)return null;
 return {id:r.id,band:r.band,grid,elevationFt:r.gridElevationFt,source,issuedAt:new Date(issued).toISOString(),checkedAt,rows};
}
const key=r=>JSON.stringify([r.date,r.field,r.start,r.end]);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function material(field,a,b,height){
 const [,,delta,threshold]=fields[field];
 if(delta===undefined)return !same(a,b);
 const cut=threshold==='elevation'?height:threshold;
 const crossing=Number.isFinite(cut)&&['min','max'].some(k=>(a[k]>=cut)!==(b[k]>=cut));
 // Above freezing is strictly >32 F (32 itself is not thaw).
 const thaw=threshold===32&&['min','max'].some(k=>(a[k]>32)!==(b[k]>32));
 return crossing||thaw||Math.abs(a.min-b.min)>=delta||Math.abs(a.max-b.max)>=delta;
}
function compareMountainWeather(current,prior,previousComparison,checkedAt){
 const checked=time(checkedAt);
 const aligned=current&&prior&&current.id===prior.id&&current.band===prior.band&&current.grid===prior.grid&&current.elevationFt===prior.elevationFt;
 const retained=(previousComparison?.recent||[]).filter(c=>time(c.checkedAt)<=checked&&checked-time(c.checkedAt)<=75*minute&&time(c.end)>checked);
 const conflicts=(previousComparison?.conflicts||[]).filter(c=>time(c.end)>checked&&(!current||current.source===c.source&&current.elevationFt===c.elevationFt&&time(current.issuedAt)<=time(c.issuedAt)));
 const base={state:conflicts.length?'disputed':'unverified',compared:0,missing:0,byDate:{},changes:[],recent:retained,conflicts,previousCheckedAt:prior?.checkedAt??null};
 if(!aligned||!(checked-time(prior.checkedAt)>0&&checked-time(prior.checkedAt)<=30*minute)||time(current.issuedAt)<time(prior.issuedAt))return base;
 const old=new Map(prior.rows.map(r=>[key(r),r])),windowKey=r=>JSON.stringify([r.date,r.start,r.end]),oldWindows=new Set(prior.rows.map(windowKey)),oldDates=new Set(prior.rows.map(r=>r.date)),changes=[],byDate={};let compared=0,missing=0;
 for(const r of current.rows){
  const p=old.get(key(r));if(time(r.start)<checked||!p&&!oldWindows.has(windowKey(r))&&!oldDates.has(r.date))continue;
  const date=byDate[r.date]||(byDate[r.date]={compared:0,missing:0});
  if(!p||r.value===null||p.value===null){missing++;date.missing++;continue}
  compared++;date.compared++;
  if(same(r.value,p.value))continue;
  const dispute=time(current.issuedAt)===time(prior.issuedAt);
  if(!dispute&&!material(r.field,p.value,r.value,current.elevationFt))continue;
  changes.push({...r,from:p.value,to:r.value,kind:dispute?'same-issue-dispute':'revision',issuedAt:current.issuedAt,previousIssuedAt:prior.issuedAt,checkedAt,previousCheckedAt:prior.checkedAt,source:current.source,elevationFt:current.elevationFt});
 }
 const unique=list=>[...new Map(list.map(c=>[JSON.stringify([key(c),c.kind,c.previousIssuedAt,c.issuedAt,c.from,c.to]),c])).values()];
 const active=[...new Map([...conflicts,...changes.filter(c=>c.kind==='same-issue-dispute')].map(c=>[JSON.stringify([key(c),c.issuedAt,c.source,c.elevationFt]),c])).values()];
 const recentAll=unique([...retained,...changes]);const recent=recentAll.slice(-224),truncated=recentAll.length>224;
 const state=active.length?'disputed':!compared?'unverified':missing?'partial':changes.length?'changed':'no-material-revision-in-matched-fields';
 return {state,compared,missing,byDate,changes,recent,truncated,conflicts:active,previousCheckedAt:prior.checkedAt};
}

return {mountainWeatherSnapshot,compareMountainWeather};
})();
export const mountainWeatherSnapshot=mountainWeatherTools.mountainWeatherSnapshot;
export const compareMountainWeather=mountainWeatherTools.compareMountainWeather;
