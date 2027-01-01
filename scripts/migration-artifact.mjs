import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

// Require the source journal's exact ordered tags, SQL files and snapshots.
// No silent subset: deployment must retain the existing D1 migration history.
export function migrationFiles(directory){
 const journal=JSON.parse(fs.readFileSync(path.join(directory,'meta/_journal.json'),'utf8'));
 assert.equal(journal.dialect,'sqlite','Expected SQLite migration journal');
 assert.ok(Array.isArray(journal.entries)&&journal.entries.length>0,'Migration journal empty');
 const tags=journal.entries.map(e=>e.tag);
 assert.ok(tags.every(tag=>typeof tag==='string'&&/^\d{4}_[a-z0-9_]+$/.test(tag)),'Invalid migration tag');
 assert.equal(new Set(tags).size,tags.length,'Duplicate migration tag');
 const files=[...tags.map(t=>t+'.sql'),...tags.map(t=>'meta/'+t.slice(0,4)+'_snapshot.json'),'meta/_journal.json'].sort();
 const disk=[...fs.readdirSync(directory,{withFileTypes:true}).filter(x=>x.isFile()).map(x=>x.name),...fs.readdirSync(path.join(directory,'meta'),{withFileTypes:true}).filter(x=>x.isFile()&&!x.name.endsWith('.tmp')).map(x=>'meta/'+x.name)].filter(f=>!f.endsWith('.tmp')).sort();
 assert.deepEqual(disk,files,'Migration directory differs from journal');
 return files.map(file=>[file,fs.readFileSync(path.join(directory,file))]);
}
export function verifyMigrationArtifact(source,artifact){
 const expected=migrationFiles(source),actual=migrationFiles(artifact);
 assert.equal(actual.length,expected.length,'Migration artifact count mismatch');
 for(let i=0;i<expected.length;i++){
  assert.equal(actual[i][0],expected[i][0],'Migration artifact path mismatch');
  assert.ok(actual[i][1].equals(expected[i][1]),'Migration artifact byte mismatch: '+expected[i][0]);
 }
 return actual.length;
}
