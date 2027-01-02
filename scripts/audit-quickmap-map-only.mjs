// Read the one public QuickMap listing once. No production API, alerts, credentials,
// IDs, names, coordinates, or individual incident headers are written to the log.
import {readQuickMapIncidents,scopedQuickMapCandidates} from '../worker/chp.js';
const now=Date.now();
const result=await readQuickMapIncidents(fetch,now);
const candidates=scopedQuickMapCandidates(result.rows,result.check,[],new Map(),new Set(),now);
const counts={};
for(const i of candidates){const key=[i.road,i.scope,i.direction].join(':');counts[key]=(counts[key]||0)+1}
console.log(JSON.stringify({source:result.check,strictScopedCandidateCounts:counts,scope:'Direct public QuickMap read using candidate parser; no primary dispatch comparison or independent lane status. Zero candidates does not establish absence.'},null,2));
