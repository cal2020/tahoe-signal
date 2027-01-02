import test from 'node:test';
import assert from 'node:assert/strict';
import {liveBrowserRequestAllowed,liveBrowserPageBuild,liveBrowserLayoutOK,liveBrowserSmoke} from '../scripts/live-browser-smoke.mjs';
test('live browser smoke is restricted to same-origin public GET/HEAD reads and unique exact app build',()=>{
 const origin='https://ridgepop.com';
 for(const method of ['GET','HEAD'])assert.equal(liveBrowserRequestAllowed(origin+'/api/pavement',method),true);
 for(const method of ['POST','DELETE','PUT'])assert.equal(liveBrowserRequestAllowed(origin+'/api/subscribe',method),false);
 for(const url of ['https://www.nvroads.com/','https://ridgepop.com.example.com/','http://ridgepop.com/','invalid'])assert.equal(liveBrowserRequestAllowed(url,'GET'),false);
 assert.equal(liveBrowserPageBuild('const ridgepopPageBuild="50123fe0f5ee";'),'50123fe0f5ee');
 assert.equal(liveBrowserPageBuild('const ridgepopPageBuild="50123fe0f5ee";const ridgepopPageBuild="50123fe0f5ee";'),null);
 assert.equal(liveBrowserPageBuild('No app'),null);
});
test('live browser smoke does not accept layout overflow, wrong viewport, missing active view or failed browser launch',async()=>{
 assert.equal(liveBrowserLayoutOK({viewport:390,scrollWidth:391,active:true},390),true);
 for(const data of [{viewport:390,scrollWidth:392,active:true},{viewport:1280,scrollWidth:1280,active:true},{viewport:390,scrollWidth:390,active:false}])assert.equal(liveBrowserLayoutOK(data,390),false);
 const r=await liveBrowserSmoke({expectedBuild:'50123fe0f5ee',chromium:{launch:async()=>{throw Error('browser not installed')}}});
 assert.equal(r.status,'live-browser-smoke-incomplete');assert.deepEqual(r.issues,['browser-launch-or-navigation-failed']);assert.equal(r.checks.length,0);
});
