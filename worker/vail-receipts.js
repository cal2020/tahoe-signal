import {RESORTS,resortLiftIsCurrent,liftStatus} from './resorts.js';

// This is a short-lived, public-source receipt, not a source proxy, an
// independent corroboration, or another scheduled check. Store the exact
// legacy parser output, not HTML or private transport details.
export const VAIL_RECEIPT_KEY='resorts:vail-official-receipts:v1';
const vailReceiptIds=['heavenly','kirkwood','northstar'];
const vailReceiptValidId=id=>vailReceiptIds.includes(id);
const vailReceiptClock=x=>Date.parse(x);
const vailReceiptValidReceipt=r=>{
 if(!r||!vailReceiptValidId(r.id)||r.source!==RESORTS[r.id].liftSource||!Number.isFinite(vailReceiptClock(r.observedAt)))return false;
 const p=r.report,l=p?.lifts;
 if(!p||!Number.isFinite(vailReceiptClock(p.issuedAt))||vailReceiptClock(p.issuedAt)>vailReceiptClock(r.observedAt)+60000||!Array.isArray(l)||!l.length||l.length>200)return false;
 if(l.some(x=>!x||typeof x.id!=='string'||!x.id||['undefined','null'].includes(x.id)||typeof x.name!=='string'||!x.name||typeof x.rawStatus!=='string'||x.status!==liftStatus(x.rawStatus)))return false;
 if(new Set(l.map(x=>x.id)).size!==l.length)return false;
 return p.total===l.length&&p.open===l.filter(x=>x.status==='Open').length&&p.holds===l.filter(x=>x.status==='On-Hold').length;
};
const vailReceiptRecent=(r,now)=>vailReceiptValidReceipt(r)&&resortLiftIsCurrent(r.report.issuedAt,r.observedAt,now);
const vailReceiptPayloadSize=x=>new TextEncoder().encode(x).length;
const vailReceiptCleanLedger=raw=>{
 const entries=JSON.parse(raw??'[]');
 if(!Array.isArray(entries)||entries.length>vailReceiptIds.length||new Set(entries.map(r=>r?.id)).size!==entries.length||entries.some(r=>!vailReceiptValidReceipt(r)))throw Error('Invalid Vail receipt ledger');
 return entries;
};
async function vailReceiptCurrent(db){
 const row=await db.prepare('SELECT payload FROM evidence_cache WHERE cache_key=?').bind(VAIL_RECEIPT_KEY).first();
 return {payload:row?.payload??null,entries:vailReceiptCleanLedger(row?.payload)};
}
export async function readRecentVailReceipts(db,now=Date.now()){
 if(!db)return [];
 try{return (await vailReceiptCurrent(db)).entries.filter(r=>!r.disputed&&vailReceiptRecent(r,now))}catch{return []}
}
// A newer network read cannot replace a newer publication with an older
// cached page. Differing parsed data within one issue is explicitly withheld
// from sharing until a later issue arrives. All updates use a CAS guard so
// two overlapping public/scheduled requests cannot roll one another back.
function vailReceiptMerge(entries,incoming,now){
 const next=new Map(entries.map(r=>[r.id,r]));
 for(const receipt of incoming){
  if(!vailReceiptRecent(receipt,now))continue;
  const r={id:receipt.id,source:receipt.source,observedAt:receipt.observedAt,report:receipt.report};
  const old=next.get(r.id),issued=vailReceiptClock(r.report.issuedAt),at=vailReceiptClock(r.observedAt);
  if(old){
   const oldIssued=vailReceiptClock(old.report.issuedAt),oldAt=vailReceiptClock(old.observedAt);
   if(issued<oldIssued)continue;
   if(issued===oldIssued){
    if(old.disputed)continue;
    if(JSON.stringify(old.report)!==JSON.stringify(r.report)){
     next.set(r.id,{...old,disputed:true,conflictingObservedAt:r.observedAt});continue;
    }
    if(at<=oldAt)continue;
   }else if(at<=oldAt)continue;
  }
  next.set(r.id,r);
 }
 return vailReceiptIds.flatMap(id=>next.has(id)?[next.get(id)]:[]);
}
export async function recordVailReceipts(db,incoming,now=Date.now()){
 if(!db||!Array.isArray(incoming)||!incoming.some(r=>vailReceiptRecent(r,now)))return false;
 for(let attempt=0;attempt<3;attempt++)try{
  const {payload:before,entries}=await vailReceiptCurrent(db),after=JSON.stringify(vailReceiptMerge(entries,incoming,now));
  if(after===before)return true;
  if(vailReceiptPayloadSize(after)>250000)return false;
  const stamp=new Date(now).toISOString();
  const stmt=before===null?db.prepare('INSERT OR IGNORE INTO evidence_cache(cache_key,payload,observed) VALUES(?,?,?)').bind(VAIL_RECEIPT_KEY,after,stamp):db.prepare('UPDATE evidence_cache SET payload=?,observed=? WHERE cache_key=? AND payload=?').bind(after,stamp,VAIL_RECEIPT_KEY,before);
  if((await stmt.run()).meta?.changes===1)return true;
 }catch{return false}
 return false;
}
