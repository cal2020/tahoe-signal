import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../dist/server/index.js';
import {checkPosts,readPosts,withPosts} from '../scripts/blog.mjs';
import {page,plain} from './page-harness.mjs';
const site='https://tahoe.example',get=(path,method='GET')=>worker.fetch(new Request(site+path,{method}),{},{waitUntil(){}});
const file=path=>readFileSync(new URL('../'+path,import.meta.url)),posts=readPosts(),app=file('app.html').toString();
const post=(more={})=>({slug:'one',date:'2026-12-26',title:'One',summary:'First',body:[{p:'Text'}],...more});
const words=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
// The harness reads app.html before the build, so a test names the posts it wants to see.
const blog=(options={},list=posts)=>page({now:'2026-12-26T18:00:00Z',posts:list,...options});

test('every post is complete, and every button leads to a screen the app has',()=>{
 assert.ok(posts.length>=6);
 for(const p of posts)for(const b of p.body){
  if(b.go){const [view,detail]=b.go.split('/');assert.ok(app.includes('id="view-'+({resort:'mountains',weather:'overview'}[view]||view)+'"'),b.go);if(view==='lifts'&&detail)assert.match(app,new RegExp('const liftAreas=\\{[^\\n]*\\b'+detail+':'),b.go)}
  if(b.picture){assert.equal(b.width,720,b.picture);assert.ok(b.height>300);assert.ok(b.alt.length>30,b.picture+' needs a description')}
 }
 assert.equal(posts.filter(p=>p.pin).length,1);
});
test('a post that the app cannot show stops the build',()=>{
 const refused=[[post({slug:'Has Spaces'})],[post(),post()],[post({date:'2026-12-25'}),post({slug:'two'})],[post({date:'2026-13-45'})],[post({body:[]})],[post({body:[{go:'nowhere',label:'Open',note:'Tap'}]})],[post({body:[{go:'lifts/heavenly',label:'Open'}]})],[post({body:[{video:'x'}]})],[post({body:[{picture:'missing',alt:'A picture that is not there'}]})],[post({body:[{picture:'planner'}]})],[post({body:[{p:'  '}]})]];
 for(const list of refused)assert.throws(()=>checkPosts(list),undefined,JSON.stringify(list).slice(0,120));
 assert.equal(checkPosts([post(),post({slug:'two',date:'2026-12-25'})]).length,2);
});
test('the build puts the posts into the page and nothing in them can end the script',async()=>{
 const html=await (await get('/')).text();assert.ok(!html.includes('__BLOG_POSTS__'));for(const p of posts)assert.ok(html.includes('"slug":"'+p.slug+'"'),p.slug);
 assert.equal(withPosts('x "__BLOG_POSTS__" y').includes('<'),false);assert.throws(()=>withPosts('no place for them'));
});

test('blog addresses open the blog, and a post keeps its own address',async()=>{
 for(const [path,to] of [['/blog','#blog'],['/blog/','#blog'],['/blog/'+posts[0].slug,'#blog/'+posts[0].slug]]){const r=await get(path);assert.equal(r.status,302,path);assert.equal(r.headers.get('Location'),site+'/'+to)}
});
test('the pictures are served whole to every address of the app, and nothing else is',async()=>{
 for(const b of posts.flatMap(p=>p.body).filter(b=>b.picture)){
  const r=await get('/blog/'+b.picture+'.webp');assert.equal(r.status,200,b.picture);assert.equal(r.headers.get('Content-Type'),'image/webp');assert.equal(r.headers.get('Cross-Origin-Resource-Policy'),'cross-origin');
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(file('blog/pictures/'+b.picture+'.webp')),b.picture);
  const head=await get('/blog/'+b.picture+'.webp','HEAD');assert.equal(head.status,200);assert.equal((await head.arrayBuffer()).byteLength,0);
 }
 for(const name of ['missing','constructor','tostring'])assert.equal((await get('/blog/'+name+'.webp')).status,404,name);
});

test('the overview names the newest posts until the blog is opened',()=>{
 const p=blog({now:'2026-12-30T23:00:00Z'}),strip=p.elements.get('blogStrip');
 assert.equal(strip.hidden,false);assert.ok(words(strip.innerHTML).startsWith('What’s new '+posts[0].title+', and '+(posts.length-1)+' more'));assert.match(strip.innerHTML,/href="#blog"/);
 p.run("navigate('blog')");assert.equal(strip.hidden,true);
 assert.equal(blog({stored:Object.fromEntries(p.storage)}).elements.get('blogStrip').hidden,true,'the next visit stays quiet');
});
test('reading one post leaves the others in the line, and the last one opens directly',()=>{
 const p=blog({},checkPosts([post(),post({slug:'two',title:'Two',date:'2026-12-25'})])),strip=p.elements.get('blogStrip');
 p.run("navigate('blog/one')");assert.equal(strip.hidden,false);assert.match(words(strip.innerHTML),/^What’s new Two/);assert.match(strip.innerHTML,/href="#blog\/two"/);
});
test('hiding the line is remembered, a new post brings it back, and old posts never do',()=>{
 const first=checkPosts([post()]),p=blog({},first),strip=p.elements.get('blogStrip');
 for(const fn of strip.handlers.click)fn({target:{closest:s=>s==='[data-blog-hide]'?{}:null}});assert.equal(strip.hidden,true);
 const stored=Object.fromEntries(p.storage);
 assert.equal(blog({stored},checkPosts([post({slug:'newer',title:'Newer'}),...first])).elements.get('blogStrip').hidden,false);
 assert.equal(blog({now:'2027-02-20T18:00:00Z'}).elements.get('blogStrip').hidden,true,'after 45 days a post is no longer new');
 for(const broken of ['{}','"x"','null','[1'])assert.equal(blog({stored:{'ts-blogSeen':broken}}).elements.get('blogStrip').hidden,false,'a damaged record must not stop the page');
});

test('the list shows every post, the pinned one first',()=>{
 const p=blog();p.run("navigate('blog')");const html=p.elements.get('blogBody').innerHTML;
 for(const x of posts)assert.ok(html.includes('href="#blog/'+x.slug+'"'),x.slug);
 assert.equal([...html.matchAll(/href="#blog\/([^"]+)"/g)][0][1],posts.find(x=>x.pin).slug);assert.match(words(html),/December 26, 2026 Tahoe Signal is at HuckFinn\.ai\/tahoe/);
});
test('a post shows its text, its pictures with their size, and its buttons',()=>{
 const p=blog();p.run("navigate('blog/plan-a-ski-day-around-parking')");const html=p.elements.get('blogBody').innerHTML;
 assert.match(html,/<h1 id="blogHeading" tabindex="-1">Plan a ski day around parking<\/h1>/);assert.match(html,/<a class="btn" href="#lifts\/heavenly">Plan a day at Heavenly<\/a>/);
 assert.match(html,/<img src="https:\/\/tahoe-signal\.escape4242\.chatgpt\.site\/blog\/planner\.webp" alt="[^"]{30,}" width="720" height="1266" loading="lazy"/);
 assert.equal((html.match(/<figure>/g)||[]).length,3);
});
test('an unknown post opens the list instead of an empty page',()=>{
 const p=blog();for(const slug of ['no-such-post','','constructor','<img src=x>']){p.run('navigate('+JSON.stringify('blog/'+slug)+')');assert.match(p.elements.get('blogBody').innerHTML,/<h1 id="blogHeading" tabindex="-1">Blog<\/h1>/,slug)}
});
test('text in a post is shown as text',()=>{
 const p=blog({},[post({title:'<b>1</b>',summary:'"<i>"',body:[{p:'<script>1</script>'},{steps:['<u>a</u>']},{go:'roads',label:'<s>',note:'&'}]})]);
 p.run("navigate('blog/one')");const html=p.elements.get('blogBody').innerHTML;assert.doesNotMatch(html,/<(?:b|i|script|u|s)>/);assert.match(html,/&lt;script&gt;1&lt;\/script&gt;/);assert.doesNotMatch(p.elements.get('blogStrip').innerHTML,/<b>1/);
});
test('sharing a post copies the address of that post',async()=>{
 const p=blog();p.run("navigate('blog/snow-in-inches-first')");
 for(const fn of p.elements.get('blogBody').handlers.click)fn({target:{closest:s=>s==='[data-blog-share]'?{dataset:{blogShare:'snow-in-inches-first'}}:null}});await p.settle();
 assert.deepEqual(p.shared,[p.run('PUBLIC_SHARE_URL')+'#blog/snow-in-inches-first']);
});
test('Back returns to the line where the reader left the post',()=>{
 const p=blog(),slug='plan-a-ski-day-around-parking',jumps=p.scrolls;p.run("navigate('blog/"+slug+"')");
 p.at({hash:'#blog/'+slug,scrollY:1480});for(const fn of p.elements.get('blogBody').handlers.click)fn({target:{closest:s=>s==='.blog-try a'?{}:null}});
 p.run("navigate('lifts/heavenly')");p.run("navigate('blog/"+slug+"')");assert.deepEqual(plain(jumps.at(-1)),{top:1480,behavior:'instant'});
 p.run("navigate('blog/"+slug+"')");assert.equal(jumps.at(-1).top,0,'opened again from the list, a post starts at the top');
});
test('a page without posts shows no line and no error',()=>{
 const p=page();p.run("navigate('blog')");assert.equal(p.elements.get('blogStrip').hidden,true);
});

test('skier guide compares original, measured and remaining windows, and archived Heavenly value discloses the same-time conflict',()=>{
 const guide=posts.find(p=>p.title==='Pick your powder day'),archived=posts.find(p=>p.title.startsWith('Dec 29, 11 AM PT'));
 const p=blog();p.run('navigate('+JSON.stringify('blog/'+guide.slug)+')');assert.match(words(p.elements.get('blogBody').innerHTML),/first saved full-storm forecast.*measured storm total.*still forecast to fall.*elevation and dates.*without adding overlapping periods/);
 p.run('navigate('+JSON.stringify('blog/'+archived.slug)+')');assert.match(words(p.elements.get('blogBody').innerHTML),/Heavenly’s same Dec 29, 6:43 AM report showed 0″ instead of 4″.*overnight and 24-hour snow.*neither is a verified correction/);
});
