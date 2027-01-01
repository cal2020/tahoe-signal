import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {migrationFiles,verifyMigrationArtifact} from '../scripts/migration-artifact.mjs';

test('fresh Worker build emits the exact complete migration journal and all SQL and metadata bytes',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ridgepop-build-clean-'));
 try{
  for(const file of ['assets','blog','.openai','drizzle','worker','scripts','cloudflare','app.html','labs.html'])fs.symlinkSync(path.resolve(file),path.join(dir,file));
  execFileSync(process.execPath,[path.resolve('build.mjs')],{cwd:dir});
  const files=migrationFiles('drizzle'),sql=files.filter(([p])=>p.endsWith('.sql'));
  assert.ok(sql.length>=10);
  assert.equal(verifyMigrationArtifact('drizzle',path.join(dir,'dist/.openai/drizzle')),files.length);
  assert.equal(files.length,2*sql.length+1);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test('missing, unexpected and changed migration files make release validation fail',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ridgepop-migrations-'));
 try{
  fs.cpSync('drizzle',path.join(dir,'copy'),{recursive:true});
  const copy=path.join(dir,'copy'),file=path.join(copy,'0010_clumsy_siren.sql');
  assert.equal(verifyMigrationArtifact('drizzle',copy),migrationFiles('drizzle').length);
  const before=fs.readFileSync(file);fs.rmSync(file);
  assert.throws(()=>verifyMigrationArtifact('drizzle',copy),/differs from journal/);
  fs.writeFileSync(file,before);fs.appendFileSync(file,'\n-- invalid changed bytes\n');
  assert.throws(()=>verifyMigrationArtifact('drizzle',copy),/byte mismatch/);
  fs.writeFileSync(file,before);fs.writeFileSync(path.join(copy,'9999_extra.sql'),'-- unexpected');
  assert.throws(()=>verifyMigrationArtifact('drizzle',copy),/differs from journal/);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
