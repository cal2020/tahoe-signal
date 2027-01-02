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
