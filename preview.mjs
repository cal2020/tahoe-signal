import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import worker from './dist/server/index.js';
fs.mkdirSync('.sites-runtime',{recursive:true});
const sql=new DatabaseSync('.sites-runtime/local-preview.sqlite');
sql.exec('CREATE TABLE IF NOT EXISTS local_migrations(name TEXT PRIMARY KEY)');
for(let file of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql'))){if(!sql.prepare('SELECT name FROM local_migrations WHERE name=?').get(file)){sql.exec(fs.readFileSync('drizzle/'+file,'utf8'));sql.prepare('INSERT INTO local_migrations(name) VALUES(?)').run(file)}}
const DB={prepare(query){return {bind(...args){return {async run(){let r=sql.prepare(query).run(...args);return {meta:{changes:r.changes}}},async first(){return sql.prepare(query).get(...args)||null},async all(){return {results:sql.prepare(query).all(...args)}}}}}},async batch(statements){sql.exec('BEGIN');try{let results=[];for(let s of statements)results.push(await s.run());sql.exec('COMMIT');return results}catch(e){sql.exec('ROLLBACK');throw e}}};
http.createServer(async(req,res)=>{try{if(req.url==='/deployment-source'){res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});res.end(fs.readFileSync('dist/background/index.js'));return}if(req.url==='/deployment-migration'){res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});res.end(fs.readFileSync('drizzle/0002_daffy_whiplash.sql'));return}let chunks=[];for await(let c of req)chunks.push(c);let headers=new Headers(req.headers);headers.set('oai-authenticated-user-id','local-preview-user');let r=await worker.fetch(new Request('http://localhost:4173'+req.url,{method:req.method,headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})}),{DB});res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}catch(e){res.writeHead(500);res.end(e.message)}}).listen(4173,'127.0.0.1',()=>console.log('Local: http://localhost:4173'));
