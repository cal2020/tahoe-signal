import fs from 'node:fs';
// The blog's posts are in blog/posts.json, newest first, and their pictures in blog/pictures.
// A post that names a screen, a picture or a block the app does not have stops the build.
const here=path=>new URL('../blog/'+path,import.meta.url);
const SCREENS=/^(?:overview|roads|mountains|plan|lifts|cameras|history|alerts|sources|weather|(?:lifts|resort)\/(?:heavenly|kirkwood|northstar|palisades|alpine|rose))$/;
const TEXT=['p','h','small','icon'];
function webpSize(name){
 const file=fs.readFileSync(here('pictures/'+name+'.webp'));
 if(file.toString('latin1',0,4)!=='RIFF'||file.toString('latin1',12,16)!=='VP8 ')throw Error('blog/pictures/'+name+'.webp is not a plain WebP picture');
 return {width:file.readUInt16LE(26)&0x3fff,height:file.readUInt16LE(28)&0x3fff};
}
function block(b,where){
 const kind=Object.keys(b)[0],text=v=>typeof v==='string'&&v.trim().length>0;
 if(TEXT.includes(kind)&&text(b[kind]))return b;
 if(kind==='steps'&&Array.isArray(b.steps)&&b.steps.length&&b.steps.every(text))return b;
 if(kind==='go'&&SCREENS.test(b.go)&&text(b.label)&&text(b.note))return b;
 if(kind==='picture'&&/^[a-z0-9-]+$/.test(b.picture)&&text(b.alt))return {...b,...webpSize(b.picture)};
 throw Error(where+': cannot show '+JSON.stringify(b).slice(0,120));
}
export function checkPosts(posts){
 const slugs=new Set();let before='9999-12-31';
 return posts.map(post=>{
  const where='blog/posts.json, '+post.slug;
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(post.slug||'')||post.slug.length>80||slugs.has(post.slug))throw Error(where+': the slug must be new, short and in small letters');slugs.add(post.slug);
  if(!/^\d{4}-\d\d-\d\d$/.test(post.date||'')||!Number.isFinite(Date.parse(post.date))||post.date>before)throw Error(where+': posts need a date and are listed newest first');before=post.date;
  if(!post.title?.trim()||!post.summary?.trim()||!post.body?.length)throw Error(where+': a post needs a title, a summary and a body');
  return {...post,body:post.body.map(b=>block(b,where))};
 });
}
export const readPosts=()=>checkPosts(JSON.parse(fs.readFileSync(here('posts.json'),'utf8')));
export const readPictures=()=>Object.fromEntries(fs.readdirSync(here('pictures/')).filter(f=>f.endsWith('.webp')).sort().map(f=>[f.slice(0,-5),fs.readFileSync(here('pictures/'+f)).toString('base64')]));
// "<" is written as an escape so that no text in a post can end the page's script.
export const withPosts=html=>{
 if(html.split('"__BLOG_POSTS__"').length!==2)throw Error('app.html must hold the posts once');
 return html.replace('"__BLOG_POSTS__"',()=>JSON.stringify(readPosts()).replaceAll('<','\\u003c'));
};
