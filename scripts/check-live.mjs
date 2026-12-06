import assert from 'node:assert/strict';
const origin='https://tahoe-signal.escape4242.chatgpt.site';
async function read(path){let r=await fetch(origin+path,{signal:AbortSignal.timeout(30000)});assert.equal(r.status,200,path);return r.json()}
const [status,resorts,weather,cameras,subscription]=await Promise.all([read('/api/monitor/status'),read('/api/monitor/resorts'),read('/api/weather'),read('/api/cameras'),read('/api/subscription')]);
assert.equal(subscription.signedIn,false);assert.equal(subscription.preferences,undefined);assert.equal(subscription.email,undefined);
const signupDenied=await fetch(origin+'/api/subscription',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({consent:true,enabled:true}),signal:AbortSignal.timeout(10000)});assert.equal(signupDenied.status,401,'Signup requires platform identity');
assert.ok(weather.periods?.length>0&&Number.isFinite(weather.periods[0].temperature),'NWS forecast must contain a real temperature');
assert.ok(cameras.cameras?.length>0,'Caltrans must return Tahoe cameras');
assert.equal(status.canManage,false);assert.equal(status.email.recipient,undefined);assert.equal(status.settings.enabled,true);
assert.equal(status.lastScheduledRun.status,'ok');assert.ok(Date.now()-Date.parse(status.lastScheduledRun.started)<600000,'Scheduled check overdue');
for(const id of ['heavenly','kirkwood','palisades','northstar']){let r=resorts.resorts.find(r=>r.id===id);assert.ok(r?.lifts?.total>0,id+' lift feed');assert.equal(r.liftStale,false,id+' stale lift feed');assert.ok(status.settings.resorts.includes(id),id+' subscription');}
let denied=await fetch(origin+'/api/monitor/run',{method:'POST',signal:AbortSignal.timeout(10000)});assert.equal(denied.status,403,'Public visitors must not start checks or emails');
console.log(JSON.stringify({status:'passed',scheduledAt:status.lastScheduledRun.started,resorts:resorts.resorts.map(r=>({id:r.id,lifts:r.lifts.total,observed:r.liftObservedAt})),publicWrite:'denied',forecastPeriods:weather.periods.length,cameras:cameras.cameras.length}));
