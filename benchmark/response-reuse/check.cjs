'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const {once}=require('node:events');
const {jsonSnapshot,encodedJSON}=require('./snapshot.cjs');
const request=(port,path,method='GET',headers={})=>new Promise((ok,fail)=>{
 const req=http.request({host:'127.0.0.1',port,path,method,headers,agent:false},ok);
 req.on('error',fail);req.end();
});
async function read(res){const out=[];for await (const c of res)out.push(c);return Buffer.concat(out);}
async function test(framework){
 const app=require(framework)(),fast=framework==='fastify';
 const before=JSON.stringify({value:'abé😀'.repeat(900000)});
 const data=Buffer.from(before), cache=encodedJSON(data);data.fill(0);
 const value={id:1,note:'漢😀\ud800'}, dynamic=jsonSnapshot(value);
 const initial=JSON.stringify(value);value.id=2;
 let finishes=0,closes=0;
 app.get('/cached',(req,reply)=>{const raw=fast?reply.raw:reply;
  raw.once('finish',()=>finishes++);raw.once('close',()=>closes++);cache.send(reply);});
 app.get('/normal',(req,reply)=>{reply.type('application/json').send(before);});
 app.get('/state',(req,reply)=>{dynamic.send(reply);});
 if(fast)await app.listen({host:'127.0.0.1',port:0});
 const server=fast?app.server:app.listen(0,'127.0.0.1');
 if(!fast)await once(server,'listening');
 const port=server.address().port;
 try {
  assert.equal((await read(await request(port,'/state'))).toString(),initial);
  assert.throws(()=>dynamic.replace(1n));assert.throws(()=>dynamic.replace(undefined));
  assert.equal((await read(await request(port,'/state'))).toString(),initial);
  dynamic.replace(value);
  assert.equal((await read(await request(port,'/state'))).toString(),JSON.stringify(value));
  const normal=await request(port,'/normal');
  assert.equal((await read(normal)).toString(),before);
  const held=await request(port,'/cached');held.pause();
  for(const h of ['content-type','content-length','etag'])assert.equal(held.headers[h],normal.headers[h]);
  const head=await request(port,'/cached','HEAD');
  assert.equal(head.headers['content-length'],normal.headers['content-length']);
  assert.equal((await read(head)).length,0);
  if(!fast){
   const conditional=await request(port,'/cached','GET',{'If-None-Match':normal.headers.etag});
   assert.equal(conditional.statusCode,304);assert.equal((await read(conditional)).length,0);
  }
  const abort=await request(port,'/cached');abort.destroy();
  cache.replace('{"new":true}');assert.throws(()=>cache.replace(null));
  const responses=await Promise.all(Array.from({length:12},()=>request(port,'/cached').then(read)));
  assert.ok(responses.every(x=>x.toString()==='{"new":true}'));
  assert.equal((await read(held)).toString(),before);
  await new Promise(r=>setTimeout(r,100));
  assert.equal(closes,fast?15:16);assert.ok(finishes===closes-1||finishes===closes);
  console.log(framework,'passed',finishes,closes);
 } finally {server.closeAllConnections();if(fast)await app.close();else server.close();}
}
(async()=>{for(const f of ['fastify','express'])await test(f)})().catch(e=>{console.error(e);process.exitCode=1});
