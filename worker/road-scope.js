// Caltrans headings cover hundreds of miles; classify individual notices, not headings.
// Preserve unknown locations for safety, and do not treat an omitted notice as proof of an open road.
const outsideTahoe=/\b(?:West Sacramento|Sacramento|Yolo|Solano|Vacaville|Fairfield|Davis|Vallejo|Richmond|Oakland|San Francisco|Bay Bridge|Carquinez|Crockett|Berkeley|Emeryville|Plumas|Shasta|Siskiyou|Crescent Mills|Greenville|Graeagle|Canyon Dam|Bartle|Dead Horse Summit|Lake Almanor|Quincy|Sierra\/Plumas|Jct of SR 36|Jct of SR 299)\b/i;
const inTahoe=/\b(?:Truckee|Donner|Nyack|Baxter|Gold Run|Applegate|Colfax|Reno|Mogul|Meyers|Twin Bridges|Echo Summit|Pollock Pines|Placerville|Kirkwood|Peddler Hill|Picketts|Carson Pass|Hope Valley|Olympic Valley|Bliss State Park|Kings Beach|Tahoe|El Dorado|Alpine Co|Placer Co|Nevada Co)\b/i;
const beginsNotice=/^(?:\*\*For (?:Eastbound|Westbound|Northbound|Southbound) Traffic:|Chains? (?:are|or snow tires|or traction)|(?:Is |Remains )?closed\b|There (?:is|are)\b|(?:All |The )?(?:eastbound|westbound|northbound|southbound)\b|(?:All |The )?trucks?\b|One[- ]way\b|No traffic restrictions\b|Please research\b|Motorists\b|Traffic\b|(?:Lane|Long[- ]term|Intermittent)\b|A (?:road|lane|high wind|wind|traffic)\b)/i;
export function routeStatus(report){const active=String(report).split('\n').filter(line=>!/(?:for the winter|seasonal closure|closed for (?:the )?season)/i.test(line)).join('\n');return /\bis closed\b|closed to all|closed from|closed at/i.test(active)?'closure':/chains are required|chains or snow tires are required|chain control/i.test(report)?'chains':/advisory|traffic control|traffic is being held|trucks are required|construction|restricted|not recommended|not verified|for the winter|seasonal closure|closed for (?:the )?season/i.test(report)?'advisory':/no traffic restrictions/i.test(report)?'clear':'report'}
export function scopedRoadReport(id,body){
 const blocks=String(body).split(/(?=\[(?:IN|BUSINESS|CAPITAL))/i).filter(Boolean);
 const accepted=[];let omitted=0, ambiguous=0;
 for(const block of blocks){
  let title=block.match(/^\[([^\]]+)\]/)?.[1]||'';
  if(title&&!/sierra|lake tahoe|northern california/i.test(title)){omitted++;continue}
  const rest=block.replace(/^\[[^\]]+\]\s*/,'');
  let direction='',notices=[],current='';
  for(let line of rest.split(/\n+/).map(l=>l.trim()).filter(Boolean)){
   const dir=line.match(/^(\*\*For (?:Eastbound|Westbound|Northbound|Southbound) Traffic:)\s*/i);
   if(dir){if(current)notices.push({direction,text:current});current='';direction=dir[1];line=line.slice(dir[0].length);if(!line)continue}
   // Caltrans wraps notices mid-sentence (e.g. a Sacramento connector on one line,
   // 'is closed ...' on the next). A lowercase predicate continues that notice.
   if(beginsNotice.test(line)&&current&&!/^is closed\b/.test(line)){notices.push({direction,text:current});current=''}
   current+=(current?' ':'')+line;
  }
  if(current)notices.push({direction,text:current});
  let shownDirection='';
  for(const item of notices){
   const s=item.text;
   // A route-crossing notice can contain both nearby and distant places; retain
   // such notices for manual verification rather than hiding a relevant restriction.
   if((outsideTahoe.test(s)&&!inTahoe.test(s))||(id==='89'&&/Sierra\/Plumas Co Line/i.test(s))){omitted++;continue}
   // Caltrans currently lists one SR-89-only chain segment under I-80.
   if(id==='80'&&/Bliss State Park/i.test(s)){omitted++;continue}
   if(/^Please research chain control/i.test(s))continue;
   // A previously split construction predicate has no verified geographic location.
   if(/^(?:is )?closed from \d{3,4} hrs/i.test(s)&&!inTahoe.test(s)){ambiguous++;continue} // source-wide boilerplate
   if(outsideTahoe.test(s)&&inTahoe.test(s)){ambiguous++;continue}
   if(item.direction!==shownDirection&&item.direction){accepted.push(item.direction);shownDirection=item.direction}
   accepted.push(s);
  }
 }
 const report=accepted.join('\n')||(omitted||ambiguous?'No Tahoe segment restriction is verified from this report. Check the full official source and QuickMap.':'No traffic restrictions are reported for this area.');
 return {report:ambiguous?report+'\nSome mixed-region notices were not verified for Tahoe; check the full official source.':report,status:routeStatus(report+((ambiguous||!accepted.length&&omitted)?' not verified':'')),omitted,ambiguous};
}
