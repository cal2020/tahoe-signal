import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../docs/storm-watch-scenario-disposition.md', import.meta.url), 'utf8');
const checkpoint = readFileSync(new URL('../docs/storm-watch-scenario-checkpoint-2027-01-02.md', import.meta.url), 'utf8');
const idRows = (text, column) => text.split('\n').filter(line=>/^\| [WRSFLDOAUI]\d{2} \|/.test(line)).map(line=>{const fields=line.split('|');return {id:fields[1].trim(),baseline:fields[column].trim()};});
test('compact checkpoint retains all 96 unique original IDs and baseline dispositions', () => {
  const original = idRows(source, 3);
  const recovered = idRows(checkpoint, 2);
  assert.equal(original.length, 96);
  assert.equal(new Set(original.map(row=>row.id)).size, 96);
  assert.deepEqual(recovered, original);
});
test('checkpoint distinguishes explicitly recovered historical evidence from unresolved row assignments', () => {
  const table = checkpoint.split('\n').filter(line=>/^\| [WRSFLDOAUI]\d{2} \|/.test(line));
  const counts = {
    full: table.filter(line=>line.includes('| Historical full (')).length,
    v304: table.filter(line=>line.includes('| v304 evidence:')).length,
    scoped: table.filter(line=>line.includes('| Historical scoped (')).length,
    baseline: table.filter(line=>line.includes('| Baseline retained |')).length,
  };
  assert.deepEqual(counts, { full: 23, v304: 3, scoped: 2, baseline: 68 });
  assert.match(checkpoint, /25 full original acceptance, 5 scoped, 66 partial/);
  assert.match(checkpoint, /exact production-build gate \*\*failed\*\*/);
  assert.match(checkpoint, /no proof that this candidate was deployed/);
  assert.match(checkpoint, /do not silently assign missing statuses/);
});

test('recovered v209 crosswalk retains the exact historical 96-row classification without filling truncated v315 cells', () => {
  const text=readFileSync(new URL('../docs/storm-watch-v209-v315-extracted-index.csv',import.meta.url),'utf8').trimEnd();
  const [header,...rows]=text.split('\n');
  assert.equal(header,'id,v209_exact_disposition,v209_source_build,v315_exact_extracted_disposition,v315_source_build');
  const parsed=rows.map(row=>row.split(','));
  assert.ok(parsed.every(row=>row.length===5));
  assert.deepEqual(parsed.map(row=>row[0]),idRows(source,3).map(row=>row.id));
  const scoped='Scoped controlled replay pass carried forward; no full independent original live acceptance',partial='Partial; original acceptance not fully verified';
  assert.deepEqual(parsed.filter(row=>row[1]===scoped).map(row=>row[0]),['W16','W18','R08','R10','R11','S01','S02','S03','F01','F02','F04','F07','L06','D05','D06','A05','A07']);
  assert.equal(parsed.filter(row=>row[1]===partial).length,79);
  assert.ok(parsed.every(row=>row[2]==='35b6da40f662'));
  assert.deepEqual(parsed.filter(row=>row[3]===partial&&row[4]==='fd91befb9f5d').map(row=>row[0]),['W01','W02','W03','W04','W05','W06']);
  assert.equal(parsed.filter(row=>row[3]===''&&row[4]==='').length,90);
  assert.match(checkpoint,/a blank v315 cell means not recovered, never a new partial or pass/);
});

test('complete v315 recovery preserves every exact historic row disposition and separates all v358 scoped evidence',()=>{
 const text=readFileSync(new URL('../docs/storm-watch-v315-complete-index.csv',import.meta.url),'utf8').trimEnd();
 // Original content fields contain commas and escaped quotes; parse them
 // rather than splitting on commas or inferring a disposition from a prefix.
 const parseLine=line=>{const cells=[];let value='',quoted=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'){if(quoted&&line[i+1]==='"'){value+='"';i++}else quoted=!quoted;}else if(c===','&&!quoted){cells.push(value);value='';}else value+=c;}assert.equal(quoted,false);cells.push(value);return cells;};
 const [header,...lines]=text.split(/\r?\n/),columns=parseLine(header),rows=lines.map(l=>{const values=parseLine(l);assert.equal(values.length,columns.length);return Object.fromEntries(columns.map((key,i)=>[key,values[i]]));});
 assert.equal(rows.length,96);assert.deepEqual(rows.map(r=>r.ID),idRows(source,3).map(r=>r.id));assert.ok(rows.every(r=>r['Original scenario']&&r['v315 scenario evidence']&&r['v315 build']==='fd91befb9f5d'));
 const count=prefix=>rows.filter(r=>r['v315 acceptance disposition'].startsWith(prefix)).length;
 assert.deepEqual([count('FULL PASS'),count('Scoped'),count('Partial')],[25,5,66]);
 assert.ok(rows.every(r=>r['v358 full scenario reverified in this sweep']==='No full original scenario verdict assigned from this cross-cutting sweep'));
 assert.match(checkpoint,/b813c822ec659825d3ca3ee7b05bcef26409219971f0d84f6bc153dfb0d746a9/);
});

test('v361 exact-build replay checkpoint keeps all original IDs, selected test-level proof and no new scenario promotion',()=>{
 const csv=readFileSync(new URL('../docs/storm-watch-v361-replay-crosswalk.csv',import.meta.url),'utf8').trimEnd();
 const parse=line=>{const cells=[];let val='',q=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'){if(q&&line[i+1]==='"'){val+='"';i++;}else q=!q;}else if(c===','&&!q){cells.push(val);val='';}else val+=c;}assert.equal(q,false);return cells.concat(val);};
 const [header,...lines]=csv.split(/\r?\n/),keys=parse(header),rows=lines.map(l=>{const vals=parse(l);assert.equal(vals.length,keys.length);return Object.fromEntries(keys.map((k,i)=>[k,vals[i]]));});
 assert.deepEqual(rows.map(r=>r.ID),idRows(source,3).map(r=>r.id));
 const count=p=>rows.filter(r=>r['Historical v315 disposition'].startsWith(p)).length;
 assert.deepEqual([count('FULL PASS'),count('Scoped'),count('Partial')],[25,5,66]);
 assert.equal(rows.filter(r=>Number(r['v361 explicit controlled test count'])>0).length,38);
 assert.ok(rows.every(r=>r['v361 fresh full original acceptance verdict'].startsWith('Not promoted')));
 const f=rows.find(r=>r.ID==='F01');
 assert.match(f['v361 controlled test evidence (selected, not full scenario proof)'],/identical retransmissions, gaps and revised amounts/);
 assert.doesNotMatch(f['v361 controlled test evidence (selected, not full scenario proof)'],/truck-only/);
 assert.match(rows.find(r=>r.ID==='W01')['v361 scoped independent check (not full scenario proof)'],/zero qualifying area-days/);
 assert.match(rows.find(r=>r.ID==='R10')['v361 scoped independent check (not full scenario proof)'],/0\/12 usable/);
});
