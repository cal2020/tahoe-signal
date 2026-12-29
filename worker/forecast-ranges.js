// NWS point forecast periods are independent of the quantitative snowfall grid.
// A point can have a different location, elevation, issue time and time window.
export function nwsRangeTime(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value))return NaN;
 const day=value.slice(0,10),date=new Date(day+'T00:00Z');
 return Number.isFinite(+date)&&date.toISOString().startsWith(day)?Date.parse(value):NaN;
}

function nwsRangePeriod(period){
 const {name,startTime,endTime,detailedForecast}=period||{};
 const result={name,startTime,endTime,wording:null,lowInches:null,highInches:null};
 if(!(nwsRangeTime(startTime)<nwsRangeTime(endTime))||typeof detailedForecast!=='string')return result;
 const sentences=detailedForecast.trim().replace(/\s+/g,' ').split(/(?<=[.!?])\s+/).filter(s=>/\bnew snow accumulation\b/i.test(s));
 if(sentences.length!==1)return result;
 result.wording=sentences[0];
 // Reject totals, one-sided or approximate amounts and location qualifiers.
 // Keep the wording so the actual statement remains available for inspection.
 const normalized=result.wording.replace(/^New snow accumulation of between (\d{1,3}(?:\.\d{1,2})?) and /i,'New snow accumulation of $1 to ');
 const m=normalized.match(/^New snow accumulation of (\d{1,3}(?:\.\d{1,2})?)(?: to |\s*[-–]\s*)(\d{1,3}(?:\.\d{1,2})?) (inches|inch|feet|foot)(?: possible| expected)?\.?$/i);
 if(!m||Number(m[1])>Number(m[2]))return result;
 const inches=n=>Math.round(Number(n)*100)*(/^f/i.test(m[3])?12:1)/100;
 return {...result,lowInches:inches(m[1]),highInches:inches(m[2])};
}

export function publishedSnowRanges(properties,now=Date.now()){
 const issuedAt=properties?.updateTime,t=nwsRangeTime(issuedAt),e=properties?.elevation;
 const gridElevationFt=Number.isFinite(e?.value)&&e.value>0?(e.unitCode==='wmoUnit:m'?Math.round(e.value/0.3048):e.unitCode==='wmoUnit:ft'?Math.round(e.value):null):null;
 const stale=!Number.isFinite(t)||t>+now+300000||+now-t>12*3600000;
 const result={issuedAt:Number.isFinite(t)?issuedAt:null,gridElevationFt,stale,unavailable:true,periods:[]};
 if(stale||!Number.isFinite(gridElevationFt)||!Array.isArray(properties?.periods))return result;
 // Reject ambiguous point periods before the UI can show them separately.
 // Keep elapsed periods for exact sums, but never show a wholly expired feed.
 const periods=properties.periods.map(nwsRangePeriod).sort((a,b)=>nwsRangeTime(a.startTime)-nwsRangeTime(b.startTime));
 let previousEnd=-Infinity;
 for(const p of periods){
  const start=nwsRangeTime(p.startTime),end=nwsRangeTime(p.endTime);
  if(!(start<end)||start<previousEnd)return result;
  previousEnd=end;
 }
 return previousEnd>+now?{...result,unavailable:false,periods}:result;
}

// Sum the endpoints of consecutive published ranges from a single forecast.
// This is a sum of period bounds, without a statistical confidence level.
export function sumPublishedSnowRanges(forecast,startTime,endTime){
 const start=nwsRangeTime(startTime),end=nwsRangeTime(endTime);
 if(!(start<end)||forecast?.stale!==false||forecast.unavailable||!Number.isFinite(forecast.gridElevationFt)||
    !Number.isFinite(nwsRangeTime(forecast.issuedAt))||!Array.isArray(forecast.periods))return null;
 let cursor=start,low=0,high=0,periodCount=0;
 for(const period of forecast.periods){
  const from=nwsRangeTime(period?.startTime),to=nwsRangeTime(period?.endTime);
  if(!(from<to))return null;
  if(to<=start||from>=end)continue;
  const {lowInches,highInches}=period;
  if(from!==cursor||to>end||!Number.isFinite(lowInches)||!Number.isFinite(highInches)||lowInches<0||highInches<lowInches)return null;
  cursor=to;periodCount++;
  low+=Math.round(lowInches*100);high+=Math.round(highInches*100);
 }
 return cursor===end?{startTime,endTime,lowInches:low/100,highInches:high/100,periodCount,
  issuedAt:forecast.issuedAt,gridElevationFt:forecast.gridElevationFt}:null;
}

// Pick one continuous future point-forecast comparison window per elevation.
// Maximize the number of participating resorts, then the duration. Individual
// sums must exactly span that window. This is independent of any alert window.
export function comparableSnowRanges(reports,now){
 const bounds=new Map();
 for(const {snowRanges:f} of reports){
  if(f?.unavailable||f?.stale)continue;
  const periods=f.periods.filter(p=>nwsRangeTime(p.startTime)>=now);
  for(let i=0;i<periods.length;i++){
   const startTime=periods[i].startTime;
   for(let j=i;j<periods.length;j++){
    const endTime=periods[j].endTime;
    if(!sumPublishedSnowRanges(f,startTime,endTime))break;
    const start=nwsRangeTime(startTime),end=nwsRangeTime(endTime),key=start+'/'+end;
    const row=bounds.get(key)||{start,end,count:0};
    row.count++;
    bounds.set(key,row);
   }
  }
 }
 const best=[...bounds.values()].filter(r=>r.count>1).sort((a,b)=>b.count-a.count||(b.end-b.start)-(a.end-a.start)||a.start-b.start)[0];
 if(!best)return null;
 const startTime=new Date(best.start).toISOString(),endTime=new Date(best.end).toISOString();
 return {startTime,endTime,rows:reports.map(r=>({id:r.id,range:sumPublishedSnowRanges(r.snowRanges,startTime,endTime)}))};
}
