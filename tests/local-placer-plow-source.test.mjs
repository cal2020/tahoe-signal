import test from 'node:test';
import assert from 'node:assert/strict';
import {page,plain} from './page-harness.mjs';

test('W04/D08 Placer Find My Plow link is scoped to local North Lake approaches, never a pavement or highway reading',async()=>{
 const p=page();await p.settle();
 const sites=(...args)=>plain(p.run('localPlowSites(...'+JSON.stringify(args)+').map(x=>x.id)'));
 assert.ok(sites().includes('placer'));
 for(const args of [['northstar','village',['80','267'],'west'],['palisades','valley',['89'],'truckee'],['rose','main',['267','28','SR-28','SR-431'],'west'],['heavenly','ca',['89'],'tahoe-city'],['heavenly','ca',['28','50'],'kings-beach']])assert.ok(sites(...args).includes('placer'),JSON.stringify(args));
 for(const args of [['heavenly','stage',['US-50','SR-207'],'carson'],['rose','main',['I-580','SR-431'],'reno'],['kirkwood','village',['88'],'west']])assert.ok(!sites(...args).includes('placer'),JSON.stringify(args));
 const north=p.run('localPlowMarkup("northstar","village",["80","267"],"west")');
 assert.match(north,/Unincorporated Placer County \/ North Lake Tahoe, CA/);
 assert.match(north,/County-maintained local roads only, not incorporated cities or state highways/);
 assert.match(north,/current routes, pavement and clearance unverified by Ridgepop/);
 assert.match(north,/https:\/\/www\.placer\.ca\.gov\/11208\/Find-My-Plow/);
 assert.match(north,/Official Find My Plow map information/);
 assert.doesNotMatch(p.run('localPlowMarkup("rose","main",["I-580","SR-431"],"reno")'),/Find My Plow/);
});
