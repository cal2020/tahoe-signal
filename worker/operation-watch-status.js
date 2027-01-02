// Keep named operational qualifications separate from open/closed counts.
// Only exact publisher labels are watchable; arbitrary notes do not prove an opening.
export function operationLimitedService(l){
 return l?.status==='Open'&&/\b(?:partial(?:ly)?|limited|mid[\s_-]?station|open to mid|foot[\s_-]?passengers?|pedestrians?|download[\s_-]?only|scenic[\s_-]?only|sightseeing[\s_-]?only|no skiing)\b/i.test(String(l.rawStatus||''));
}
export function operationWatchStatus(l){
 if(!l||l.sourceConflict||l.relayLiftConflict||l.facebookClosure)return null;
 const raw=typeof l.rawStatus==='string'?l.rawStatus.trim().toLowerCase().replace(/[\s_-]+/g,' '):'';
 if(l.status==='Open'&&operationLimitedService(l))return 'Open · limited service (full access unverified)';
 if(['Open','Hold','Delayed','Scheduled','Weather risk','Closed','Closed for day'].includes(l.status))return l.status;
 if(l.status!=='Unknown')return null;
 if(['avalanche mitigation','avalanche mitigation in progress','avalanche control','avalanche control in progress'].includes(raw))return 'Reported avalanche mitigation (opening unverified)';
 if(['limited opening','partial opening','partially open','limited access','partial access','open to mid station only'].includes(raw))return 'Reported limited opening (extent unverified)';
 return null;
}
