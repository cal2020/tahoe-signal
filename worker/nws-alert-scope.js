// NWS CAP envelope and narrative can disagree. Only recognize the explicit
// aviation/weather zone list before WHAT, not incidental geography later in
// the bulletin. Preserve both rather than declaring the point hazard valid.
export function avalancheScopeConflict(alert){
 if(!/avalanche/i.test(alert?.event||''))return null;
 const normalized=s=>String(s).toUpperCase().replace(/^([A-Z]{2})-([0-9]{3})$/,'$1Z$2');
 const metadata=[...new Set((Array.isArray(alert.geocode?.UGC)?alert.geocode.UGC:[]).map(normalized).filter(z=>/^[A-Z]{2}Z\d{3}$/.test(z)))];
 const header=String(alert.description||'').split(/\*\s*WHAT\b/i)[0];
 if(!/following areas:/i.test(header))return null;
 const list=header.split(/following areas:/i).at(-1);
 const narrative=[...new Set([...list.matchAll(/\b[A-Z]{2}(?:Z|-)\d{3}\b/g)].map(m=>normalized(m[0])))];
 return metadata.length&&narrative.length&&!metadata.some(z=>narrative.includes(z))?{metadataZones:metadata,narrativeZones:narrative}:null;
}
