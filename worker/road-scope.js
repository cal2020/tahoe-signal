import {bulletinClockPrefix,splitCaltransNoticeLines} from './road-policy.js';
// Caltrans headings cover hundreds of miles; classify individual notices, not headings.
// Preserve unknown locations for safety, and do not treat an omitted notice as proof of an open road.
const outsideTahoe=/\b(?:West Sacramento|Sacramento|Yolo|Solano|Vacaville|Fairfield|Davis|Vallejo|Richmond|Oakland|San Francisco|Bay Bridge|Carquinez|Crockett|Berkeley|Emeryville|Plumas|Shasta|Siskiyou|Crescent Mills|Greenville|Graeagle|Canyon Dam|Bartle|Dead Horse Summit|Lake Almanor|Quincy|Sierra\/Plumas|Jct of SR 36|Jct of SR 299)\b/i;
const inTahoe=/\b(?:Truckee|Donner|Nyack|Baxter|Gold Run|Applegate|Colfax|Reno|Mogul|Meyers|Twin Bridges|Echo Summit|Pollock Pines|Placerville|Kirkwood|Peddler Hill|Picketts|Carson Pass|Hope Valley|Olympic Valley|Bliss State Park|Kings Beach|Tahoe|El Dorado|Alpine Co|Placer Co|Nevada Co)\b/i;
const beginsNotice=/^(?:\*\*For (?:Eastbound|Westbound|Northbound|Southbound) Traffic:|Chains? (?:are|or snow tires|or traction)|(?:Is |Remains )?closed\b|(?:Is )?reopened\b|There (?:is|are)\b|(?:All |The )?(?:eastbound|westbound|northbound|southbound)\b|(?:All |The )?trucks?\b|One[- ]way\b|No traffic restrictions\b|Please research\b|Motorists\b|Traffic\b|(?:Lane|Long[- ]term|Intermittent)\b|A (?:road|lane|high wind|wind|traffic)\b)/i;
// Classify clause by clause: one notice can reopen one place and close another.
// Only a clause whose own subject is a connector, ramp, roadside facility or
// numbered lane is local. Anything less certain stays a highway closure.
// "All lanes and ramps are closed" is one subject: "and" only starts a new clause after a verb.
// A very long line gets the simple split, because looking back from every "and" takes too long there.
const noticeClauses=line=>String(line).split(String(line).length>1500?/;\s*|\s+-\s+|\s+(?:but|however|and|while|except that)\s+/i:/;\s*|\s+-\s+|\s+(?:but|however|while|except that)\s+|(?<=\b(?:is|are|was|were|be|has|have|will|remains?|closed|reopened|held|reduced|required)\b.*)\s+and\s+/i);
const limitedVehicles=/\b(?:trucks?|tractor[- ](?:semi)?trailers?|semi[- ]?trucks?|commercial vehicles?|high[- ]profile vehicles?|oversi[zs]e[d]? vehicles?|vehicles? (?:with trailers|towing|over \d[\d,]*(?:\.\d+)?)|trailers?|recreational vehicles?|rvs?|buses)\b/i;
const classBan=c=>limitedVehicles.test(c)&&/\b(?:prohibited|banned|not (?:permitted|allowed)|must (?:exit|stop|turn)|no (?:vehicles? (?:over \d[\d,]*|towing)|trucks?|trailers?|commercial vehicles?|high[- ]profile vehicles?))\b/i.test(c);
const closedClause=/\b(?:[NEWS]B|(?:east|west|north|south)bound|lanes?|ramps?|shoulder|connector|(?:I|SR|US)[- ]?\d+)\s+closed\b|\b(?:is|are|remains?) closed\b|\bclosed (?:to|from|at|between|near|in both directions|until)\b|^(?:all lanes|road|highway|mainline|(?:I|US|SR)[- ]?\d+) closed\b/i;
// An explicit tractor/trailer ban is not a passenger-car mainline closure.
const vehicleClause=c=>{
 if(/\b(?:all traffic|all vehicles(?! (?:towing|with trailers|over \d))|passenger (?:cars|vehicles)|except|only open to|other than)\b/i.test(c)||c.match(/\bclosed\b/gi)?.length!==1)return false;
 const target=c.split(/\bclosed\s+(?:(?:east|west|north|south)bound\s+)?to\s+/i)[1];
 return !!target&&/^(?:(?:all|eastbound|westbound|northbound|southbound|single|dual|drive|axle|commercial|large|heavy)\s+)*(?:tractor|trucks?|semi|commercial|high[- ]profile|oversi[zs]e|vehicles? (?:with trailers|towing|over \d[\d,]*(?:\.\d+)?)|trailers?|recreational vehicles?|rvs?|buses)/i.test(target)&&limitedVehicles.test(target);
};
const wrappedRoadPredicate=(line,current)=>/^is (?:closed|reopened)\b/i.test(line)&&!(/^Is (?:closed|reopened)\b/.test(line)&&(/^(?:No traffic restrictions|Please research|There (?:is|are))\b/i.test(current)||/\b(?:is|are|remains?)\s+(?:closed|reopened|being held|required|reduced|prohibited|screened)|\bclosed (?:from|to|at|between)\b/i.test(current)));
const unresolvedTemplate=c=>/\((?:direction|location|county|reason|route|time|date)\)|\{\{[^}]+\}\}/i.test(c);
const localFacility=/^(?:(?!(?:from|at|to|near|of|between|via|past|beyond|by|before|after|traffic|highway|interstate|freeway|closed)\b)\S+\s+){0,6}?(?:connectors?|(?:on|off)[- ]?ramps?|ramps?|rest areas?|vista points?|turnouts?|weigh stations?|inspection stations?|parking lots?|shoulders?|chain (?:installation|removal|control) areas?)\b/i;
const numberedLane=/^(?:the\s+)?(?:(?:east|west|north|south)bound\s+)?(?:number\s+)?(?:\d|one|two|right|left|center|middle)\s+(?:(?:east|west|north|south)bound\s+|right\s+|left\s+|center\s+)?lanes?\b/i;
// Every part of a shared subject has to be local, or only a name in front of the last one: "The Donner Summit and
// Gold Run rest areas" is local, "All lanes and ramps", "I 80 and the ramps" and "I 80 including all ramps" are not.
const roadItself=/\b(?:lanes?|traffic|highway|road|roadway|freeway|interstate|route|mainline)\b|^(?!the (?:I|US|SR)[- ]?\d+$).*\b(?:I|US|SR)[- ]?\d/i;
const localSubject=s=>{if(/\b(?:including|with|plus|as well as)\b/i.test(s))return false;const parts=s.replace(/\b(on|off) (?:and|&) (on|off)\b/gi,'$1/$2').replace(/,\s*exit \w+\s*(?:,|$)/gi,' ').trim().split(/\s*(?:,|&|\band\b)\s*/i).filter(Boolean),last=parts[parts.length-1]||'',local=p=>localFacility.test(p)||numberedLane.test(p),named=!/^(?:the|all|both|connectors?|(?:on|off)?[- ]?ramps?)\b/i.test(last);return local(last)&&parts.every(p=>local(p)||/^(?:the\s+)?(?:east|west|north|south)bound$/i.test(p)||named&&!roadItself.test(p))};
// Two closures in one clause can include the highway itself, so that is not local either.
const localClause=c=>closedClause.test(c)&&c.match(/\bclosed\b/gi).length===1&&localSubject(c.slice(0,c.search(/\b(?:(?:is|are|remains?) )?closed\b/i)));
// A clause that still states a closure or a requirement is active, even if it also gives a reopening time.
const activeClause=/\b(?:is|are|remains?) closed\b|^\W*closed\b|\bare required\b/i;
const resolvedClause=c=>!activeClause.test(c)&&(/\bno longer\b/i.test(c)||(/\breopened\b/i.test(c)&&!/reopened\s+(?:to|with)\b|one[- ]way|controlled/i.test(c)));
const seasonalLine=/(?:for the winter|seasonal closure|closed for (?:the )?season)/i;
export const isLocalClosure=line=>{const closed=noticeClauses(line).filter(c=>closedClause.test(c)&&!resolvedClause(c));return closed.length>0&&closed.every(localClause)};
export function routeStatus(input){
 const lines=splitCaltransNoticeLines(input).flatMap(line=>line.split(/\.\s+(?=(?:the (?:rest area|office)|no traffic restrictions|chains are|is closed)\b)/i)).filter(l=>!unresolvedTemplate(l)&&!/^\s*(?:the )?office (?:is )?closed\b(?!.*(?:traffic|highway|road|lanes?|routes?)\b)/i.test(l)),live=lines.flatMap(noticeClauses).filter(c=>!resolvedClause(c)),report=live.join('\n');
 if(live.some(c=>/\b(?:no through traffic|(?:open only to|(?:access|traffic|travel) restricted to) (?:local traffic|residents|emergency vehicles)|(?:open|access) to (?:local traffic|residents|emergency vehicles) only|(?:all traffic|all vehicles|through traffic) (?:is |are )?(?:prohibited|not permitted)|(?:highway|road|mainline) (?:is )?impassable)\b/i.test(c)&&!/(?:ramp|connector|turnout|rest area)\b/i.test(c)))return 'closure';
 if(lines.filter(l=>!seasonalLine.test(l)).flatMap(noticeClauses).some(c=>closedClause.test(c)&&!resolvedClause(c)&&!localClause(c)&&!vehicleClause(c)))return 'closure';
 if(/\b(?:chains?|traction (?:devices?|tires?)|snow tires?)\b(?:(?!\b(?:not?|no longer)\b)[^.;\n]){0,60}?\brequired\b|chain control/i.test(report))return 'chains';
 if(live.some(c=>localClause(c)||vehicleClause(c)||classBan(c))||/advisory|traffic control|controlled traffic|one[- ]way traffic|traffic is being held|reduced to (?:\d|one|two) lanes?|trucks are required|construction|restricted|not recommended|not verified|for the winter|seasonal closure|closed for (?:the )?season/i.test(report))return 'advisory';
 return /no traffic restrictions/i.test(report)?'clear':'report';
}
// SR-89's bulletin runs far north of Tahoe. Only remove an explicitly
// north-only location or two known northern endpoints. A notice reaching
// Truckee or an unknown endpoint stays visible for safety.
const north89Location=/^(?:\d+(?:\.\d+)?\s*(?:mi|miles?)\s+north of Truckee|Sierraville|(?:the\s+)?Sierra\/Plumas Co Line)(?:\s*\([^)]*\))?$/i;
function northOnly89Notice(text){
 const location=String(text).split(/\s+-\s+/)[0].trim();
 const range=location.match(/\bfrom\s+(.+?)\s+to\s+(.+)$/i)||location.match(/\bbetween\s+(.+?)\s+and\s+(.+)$/i);
 if(range)return north89Location.test(range[1].trim())&&north89Location.test(range[2].trim());
 const point=location.match(/\bat\s+(.+)$/i);
 return !!point&&north89Location.test(point[1].trim());
}
export function scopedRoadReport(id,body){
 const blocks=String(body).split(/(?=\[(?:IN|BUSINESS|CAPITAL))/i).filter(Boolean);
 const accepted=[],seen=new Set();let omitted=0, ambiguous=0, inForce='';
 for(const block of blocks){
  let title=block.match(/^\[([^\]]+)\]/)?.[1]||'';
  if(title&&!/sierra|lake tahoe|northern california/i.test(title)){omitted++;continue}
  const rest=block.replace(/^\[[^\]]+\]\s*/,'');
  let direction='',notices=[],current='';
  for(let line of splitCaltransNoticeLines(rest).map(l=>l.trim()).filter(Boolean)){
   const dir=line.match(/^(\*\*For (?:Eastbound|Westbound|Northbound|Southbound) Traffic:)\s*/i);
   if(dir){if(current)notices.push({direction,text:current});current='';direction=dir[1];line=line.slice(dir[0].length);if(!line)continue}
   // Caltrans wraps notices mid-sentence (e.g. a Sacramento connector on one line,
   // 'is closed ...' on the next). A lowercase predicate continues that notice.
   if((beginsNotice.test(line)||/^The /.test(line)&&(localFacility.test(line)||numberedLane.test(line)))&&current&&!wrappedRoadPredicate(line,current)){notices.push({direction,text:current});current=''}
   current+=(current?' ':'')+line;
  }
  if(current)notices.push({direction,text:current});
  let shownDirection='';
  for(const item of notices){
   const s=item.text;
   // A route-crossing notice can contain both nearby and distant places; retain
   // such notices for manual verification rather than hiding a relevant restriction.
   if((outsideTahoe.test(s)&&!inTahoe.test(s))||(id==='89'&&northOnly89Notice(s))){omitted++;continue}
   // Caltrans currently lists one SR-89-only chain segment under I-80.
   if(id==='80'&&/Bliss State Park/i.test(s)){omitted++;continue}
   if(/^Please research chain control/i.test(s))continue;
   if(unresolvedTemplate(s)){ambiguous++;continue}
   // A previously split construction predicate has no verified geographic location.
   if(/^(?:is )?closed from \d{3,4} hrs/i.test(s)&&!inTahoe.test(s)){ambiguous++;continue} // source-wide boilerplate
   if(outsideTahoe.test(s)&&inTahoe.test(s)){ambiguous++;if(!['closure','chains'].includes(routeStatus(s))&&!classBan(s))continue}
   // A duplicated same-direction notice is not another restriction.
   // Opposite directions remain separate even when the wording is identical.
   const key=JSON.stringify([namedTahoeRange(s)?'':title.toLowerCase(),item.direction.toLowerCase(),noticeTextKey(s)]);
   if(seen.has(key))continue;
   seen.add(key);
   // An area without a traffic heading must not inherit the direction of the area before it.
   if(!item.direction&&inForce&&title){accepted.push('['+title+']');inForce=''}
   if(item.direction!==shownDirection&&item.direction){accepted.push(item.direction);shownDirection=inForce=item.direction}
   accepted.push(s);
  }
 }
 if(!accepted.length&&!omitted&&!ambiguous)return {report:'No usable highway bulletin. Verify with Caltrans.',status:'unavailable',omitted,ambiguous};
 const report=accepted.join('\n')||'No Tahoe segment restriction is verified from this report. Check the full official source and QuickMap.';
 return {report:ambiguous?report+'\nSome mixed-region notices were not verified for Tahoe; check the full official source.':report,status:routeStatus(report+((ambiguous||!accepted.length&&omitted)?' not verified':'')),omitted,ambiguous};
}
// Downstream return notices are not resort-access restrictions. Preserve only
// named corridor locations on I-80 and US-50, including explicit directions.
export function scopedReturnReport(id,body){
 if(!['80','50'].includes(id))return null;
 const matched=/\b(?:West Sacramento|Sacramento|Yolo|Solano|Vacaville|Fairfield|Davis|Vallejo|Roseville|Auburn|Carquinez|Cordelia|Rancho Cordova|Folsom|El Dorado Hills|Placerville|Reed Ave|Yolo\/Napa)\b/i;
 const unrelated=/\b(?:Richmond|Oakland|Berkeley|Emeryville|San Francisco|Bay Bridge)\b/i;
 const lines=[],seen=new Set();let direction='',notice='';
 function flush(){
  if(matched.test(notice)&&!unrelated.test(notice)&&!unresolvedTemplate(notice)){
   const line=(direction?direction+' ':'')+notice,key=line.replace(/\s+/g,' ').trim().toLowerCase();
   if(!seen.has(key)){seen.add(key);lines.push(line)}
  }
  notice='';
 }
 for(const raw of splitCaltransNoticeLines(body).flatMap(line=>line.split(/(?=\[(?:IN|BUSINESS|CAPITAL))/i))){
  let s=raw.trim();
  if(/^\[/.test(s)){flush();direction='';s=s.replace(/^\[[^\]]+\]\s*/, '')}
  const heading=s.match(/^(\*\*For (?:Eastbound|Westbound|Northbound|Southbound) Traffic:)\s*/i);
  if(heading){flush();direction=heading[1];s=s.slice(heading[0].length)}
  if(!s)continue;
  if((beginsNotice.test(s)||/^The |^(?:I|US|SR)[- ]?\d+ /i.test(s)&&!/(?:of|at|from|to|near|on)$/i.test(notice))&&!wrappedRoadPredicate(s,notice))flush();
  notice+=(notice?' ':'')+s;
 }
 flush();
 // A full regional negative is affirmative evidence only when all required
 // mainline sections are present and explicit. Never borrow Business 80's
 // or Capital City Freeway's all-clear, or infer one from absent notices.
 const regions=String(body).split(/(?=\[(?:IN|BUSINESS|CAPITAL))/i).map(s=>s.trim()).filter(s=>/^\[IN /i.test(s));
 const expected=id==='80'?[/^\[IN THE SAN FRANCISCO BAY AREA - SOLANO CO\]/i,/^\[IN THE NORTHERN CALIFORNIA AREA & SIERRA NEVADA\]/i]:[/^\[IN THE SACRAMENTO VALLEY & THE LAKE TAHOE BASIN\]/i];
 if(!lines.length&&regions.length===expected.length&&expected.every(re=>regions.some(s=>re.test(s)))&&regions.every(s=>/^\[[^\]]+\]\s*No traffic restrictions are reported for this area\.?$/i.test(s))){
  return {report:'No traffic restrictions are reported for all covered mainline regions.',status:'clear',allRegionsChecked:true};
 }
 return {report:lines.join('\n')||'No geographically matched downstream bulletin notice. Verify Caltrans and CHP; not an all-clear.',status:lines.length?routeStatus(lines.join('\n')):'report'};
}

// The monitor combines CHP and Caltrans. Keep CHP tickets in their own UI.
export function archivedValleyNotice(row){
 const prefix='Caltrans downstream bulletin · ';
 if(!row?.report?.startsWith(prefix)||row.status==='unavailable')return null;
 const report=row.report.slice(prefix.length).split(/\n(?:CHP |Incomplete CHP |Prior incident unverified)/)[0].trim();
 return report?{report,status:routeStatus(report),fetchedAt:row.observed}:null;
}

export const roadStatusWords={hold:'traffic held',clear:'no restrictions',chains:'chain controls',closure:'closure reported',advisory:'advisory',report:'report updated',unavailable:'unavailable'};
// Names a closed connector, ramp or lane and what is left of the highway, such as
// "westbound SR 20 connector closed, westbound I-80 reduced to one lane". Every mention of a closure
// has to be understood; otherwise this returns '' and the general status word stays.
// app.html holds the same rule, because the page cannot import this file.
export function localRoadPhrase(report,label,status=routeStatus(report)){
 if(!['chains','advisory','report'].includes(status)||String(report||'').includes(bulletinClockPrefix))return '';
 const shut=[],lanes=[],back=[],freed=[],other=new Set();let heading='',held=false;
 for(const line of String(report||'').split('\n')){
  if(line.length>1500)return '';
  const direction=line.match(/^\*\*For (\w+bound) Traffic:/i);if(direction||/^\s*\[/.test(line)){heading=direction?direction[1].toLowerCase()+' ':'';continue}
  for(const [i,raw] of line.split(/;\s*|\s+-\s+/).entries()){
   const part=raw.replace(/\s*\([^)]*\)|\s+\/[^/\d][^/]*\/(?!\S)|\s+(?:at|as of|since) \d{3,4} hrs on [\d/]+|\s+until further notice|\s+to all traffic/gi,'').replace(/\s+/g,' ').replace(/,\s*(exit \w+)\s*(?:,|(?= (?:is|are|remains?) ))/i,' ($1)').trim();
   const place=part.match(/^(?:the |all )?((?:(?!\b(?:is|are|but|while|however)\b).)+) (?:is|are|remains?) (closed|reopened|no longer closed)( at (?!\d)[^,]+)?$/i),lane=part.match(/^(?:the |all )?(?:(\w+bound) )?traffic is (no longer )?reduced to (1|one|2|two) lanes?(?: (?:at|near|from|between)(?: (?!(?:\d+ )?hrs\b|each\b|until\b|daily\b)\S+)+)?$/i);
   if(place&&localSubject(part.slice(0,part.indexOf(place[1])+place[1].length))){
    const name=((/bound\b.*\b(?:connector|ramp|area|point|lane)/i.test(place[1])?'':heading)+place[1].replace(/^(?:\w+bound|connectors?|(?:on|off)?[- ]?ramps?|number|right|left|center|middle|one|two)\b/i,w=>w.toLowerCase())).replace(/^(\w+bound) (connectors?|(?:on|off)?[- ]?ramps?) to (?:\1 )?((?:I|US|SR)[- ]\d+)$/i,'$1 $3 $2'),ended=!/^closed$/i.test(place[2]);
    (ended?back:shut).push(name+(ended?' reopened':' closed')+(place[3]||''));
   }else if(/\b(?:expected|estimated|will|to be)\b.*\breopen/i.test(part)&&!/\bclos/i.test(part))continue;
   else if(/\bclos(?:ed?|ure|ing)\b|\breopen/i.test(part))return '';
   else if(lane)(lane[2]?freed:lanes).push((lane[1]?lane[1].toLowerCase()+' ':heading)+label+(lane[2]?' no longer':'')+' reduced to '+(/^(?:1|one)$/i.test(lane[3])?'one lane':'two lanes'));
   else if(/traffic is being held/i.test(part))held=true;
   else if(!part||/^(?:no traffic restrictions|please research)/i.test(part)||/\bno longer\b(?!.*\b(?:but|however|while|and)\b)/i.test(part))continue;
   else if(/^chains?\b|\bchain control/i.test(part)){if(status!=='chains')other.add('chain notice')}
   else if((i||/^(?:due to|motorists|expect|use|to)\b/i.test(part))&&!/\b(?:required|held|controlled|advisory|restricted|prohibited|reduced to|one[- ]way)\b/i.test(part))continue;
   else other.add(/\btrucks?\b|commercial vehicle/i.test(part)?'truck restrictions':'other notices');
  }
 }
 if(!shut.length&&!back.length)return '';
 const some=(list,word)=>{const all=[...new Set(list)],n=all.length-2;return n>0?[...all.slice(0,2),n+' more local '+word+(n===1?'':'s')]:all};
 const phrase=[held&&'traffic held',status==='chains'&&'chain controls',...some(shut,'closure'),...new Set(lanes),...some(back,'reopening'),...new Set(freed),...other].filter(Boolean).join(', ');
 return phrase.length>300?'':phrase; // it has to fit an email subject
}
// The earlier wording is spelled out only when a local closure ended without a word about it, so its end does not read as the highway reopening.
export function roadChangeWords(before,after,label,oldReport,report){
 const word=s=>roadStatusWords[s]||s||'unknown',ended=['clear','report'],now=localRoadPhrase(report,label),was=!now&&ended.includes(after)&&!ended.includes(before)&&localRoadPhrase(oldReport,label);
 return (now||word(after))+' (was '+(was||word(before))+')';
}
export function oneWayControl(report,status){
 if(status!=='advisory')return '';
 for(const row of String(report||'').split('\n')){
  if(row.includes(bulletinClockPrefix)||/^(?:CHP |Prior |Caltrans QuickMap)|\b(?:ended|lifted|removed|cancelled|canceled|no longer|will be|scheduled|from [0-9]+ hrs|all lanes (?:are )?open|unrestricted|both lanes (?:are )?open)\b/i.test(row))continue;
  const match=row.match(/\b(?:1|one)[ -]way (?:controlled traffic|traffic control)\b/i);
  if(!match)continue;
  const where=row.slice(match.index+match[0].length).match(/^\s+(?:is in effect )?at\s+([A-Za-z0-9 .’'/-]{1,60}?)(?=\s*(?:\(| - | at \d{3,4} hrs|$))/i);
  return 'One-way traffic control'+(where?' at '+where[1].trim():'');
 }
 return '';
}
export function roadAlertSummary(report,status){
 const vehicleConflict=String(report||'').split('\n')[0];
 if(vehicleConflict?.includes(' · Lane/vehicle reports differ · treat blockage as constraint'))return vehicleConflict.slice(0,205);
 // A planned restriction is relevant travel news, but not a closure alert.
 const planned=String(report||'').match(/^NV 511 planned #\d+ · (.+?) · https:/m)?.[1];
 if(planned&&status!=='closure'&&status!=='hold')return planned.slice(0,205);
 const quick=String(report||'').match(/^Caltrans QuickMap · (.+)$/m)?.[1];
 if(quick)return quick.slice(0,205);
 const incident=String(report||'').match(/^CHP [A-Z0-9]+ · (.+?) · https:/m)?.[1];
 const control=oneWayControl(report,status);
 if(control)return control+(incident?' · CHP incident':'');
 if(incident)return (status==='advisory'?'':(roadStatusWords[status]||'Check route')+' · ')+'CHP · '+incident.slice(0,155);
 return '';
}
export function roadSubject(e,label){const summary=roadAlertSummary(e.report,e.new_status);if(summary)return summary;const local=localRoadPhrase(e.report,label);return e.old_status===e.new_status?'Report updated'+(local&&': '+local):roadChangeWords(e.old_status,e.new_status,label,e.old_report,e.report)}
// Caltrans adds, drops and rephrases "at 1019 hrs on 12/24/26" while a restriction stands. That is not news if the
// time had already passed at the previous check. A different time, a later one, or a planned one is.
// A named physical range is not a regional summary: adjacent regions can
// publish an identical range. Match explicit named endpoints, not a county
// alone, an unnamed "this area", or a time range.
function namedTahoeRange(s){
 if(!/^(?:Chains?\b|(?:Is |Remains )?closed\b|(?:Is )?reopened\b|There (?:is|are)\b|(?:All |The )?(?:eastbound|westbound|northbound|southbound|trucks?)\b|One[- ]way\b|Traffic\b|(?:Lane|Long[- ]term|Intermittent)\b)/i.test(s))return false;
 const location=s.replace(/\([^)]*\)/g,'').split(/\s+-\s+/)[0].trim();
 const range=location.match(/\bfrom\s+(.+?)\s+to\s+(.+)$/i)||location.match(/\bbetween\s+(.+?)\s+and\s+(.+)$/i);
 return !!range&&!/^\d{1,4}\s*(?:hrs?|am|pm)\b/i.test(range[1])&&/\b(?:Truckee|Donner|Nyack|Baxter|Gold Run|Applegate|Colfax|Reno|Mogul|Meyers|Twin Bridges|Echo Summit|Pollock Pines|Placerville|Kirkwood|Peddler Hill|Picketts|Carson Pass|Hope Valley|Olympic Valley|Bliss State Park|Kings Beach|Tahoe)\b/i.test(range[1]+' '+range[2]);
}
const noticeTextKey=s=>s.replace(/\s+/g,' ').trim().toLowerCase();
const startTime=/\s*\b(?:at|as of|since|effective(?: at| as of)?)\s+(\d{3,4})\s*hrs?\s+on\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})/gi,plannedTime=/\b(?:expected|estimated|scheduled|anticipated|will|to be|until(?! further notice)|till|next update)\b|\b(?:from|to|thru|through|between)\s+\d{1,4}(?:\s*hrs|\/)/i;
const flatReport=s=>String(s||'').replace(/^\[[^\]\n]*\]$/gm,'').replace(/\s+/g,' ').trim(),two=n=>n.padStart(2,'0');
function pacificClock(value){const at=new Date(value??NaN);if(!Number.isFinite(+at))return '';const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'2-digit',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(at).map(x=>[x.type,x.value]));return p.year+p.month+p.day+p.hour+p.minute}
function timedNotices(report,seen){
 const notices=[];
 for(const n of String(report||'').replace(/^\[[^\]\n]*\]\n?/gm,'').split(/\n|;\s*|\s+-\s+/)){
  const times=[],text=flatReport(plannedTime.test(n)?n:n.replace(startTime,(all,hour,month,day,year)=>{const time=year.slice(-2)+two(month)+two(day)+hour.padStart(4,'0');if(time>seen)return all;times.push(time);return ''})).toLowerCase();
  if(text)notices.push({text,times});else notices.at(-1)?.times.push(...times); // a time in a segment of its own belongs to the notice before it
 }
 return notices;
}
// Treat removal of an exact duplicate physical-range line as a formatting
// correction rather than a new travel hazard. Do not collapse directions,
// generic region-wide notices, or text that differs in time or restriction.
function withoutRepeatedRanges(report){
 const seen=new Set();let heading='';
 return String(report||'').split('\n').filter(raw=>{
  const s=raw.trim(),dir=s.match(/^(\*\*For (?:Eastbound|Westbound|Northbound|Southbound) Traffic:)\s*(.*)$/i);
  if(dir){heading=dir[1].toLowerCase();return true}
  if(/^\[/.test(s)){heading='';return true}
  if(!namedTahoeRange(s))return true;
  const key=JSON.stringify([heading,noticeTextKey(s)]);
  if(seen.has(key))return false;
  seen.add(key);return true;
 }).join('\n');
}
export function sameRoadReport(before,after,observed){
 before=withoutRepeatedRanges(before);after=withoutRepeatedRanges(after);
 if(flatReport(before)===flatReport(after))return true;const seen=pacificClock(observed),old=timedNotices(before,seen),next=timedNotices(after,seen);
 return old.length===next.length&&next.every((n,i)=>n.text===old[i].text&&(!n.times.length||!old[i].times.length||n.times.join()===old[i].times.join()));
}
export function pacificStamp(value){const at=new Date(value??NaN);return Number.isFinite(+at)?at.toLocaleString('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})+' PT':'not supplied'}

// Highway pages publish their own Pacific as-of time. A successful HTTP
// read can be a stale cached copy; never date a restriction by retrieval.
export function bulletinPublishedAt(text,now=Date.now()){
 const m=String(text).match(/latest reported as of (?:[A-Za-z]+,\s*)?([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+(\d{4})\s+at\s+(\d{1,2}):(\d{2})\s*(AM|PM)\b/i);
 if(!m)return null;
 const month=['january','february','march','april','may','june','july','august','september','october','november','december'].indexOf(m[1].toLowerCase()),day=Number(m[2]),year=Number(m[3]),h=Number(m[4]),minute=Number(m[5]);
 if(month<0||day<1||day>31||h<1||h>12||minute>59)return null;
 const hour=h%12+(m[6].toUpperCase()==='PM'?12:0),wall=Date.UTC(year,month,day,hour,minute);
 const formatter=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',hourCycle:'h23'});
 for(const offset of [7,8]){
  const at=wall+offset*3600000,v=Object.fromEntries(formatter.formatToParts(at).map(x=>[x.type,Number(x.value)]));
  // In the fall-back repeated hour use the earlier possible timestamp.
  if(v.year===year&&v.month===month+1&&v.day===day&&v.hour===hour&&v.minute===minute&&at<=now+120000)return new Date(at).toISOString();
 }
 return null;
}
