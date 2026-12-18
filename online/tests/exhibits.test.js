import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {upload,display,previewUrl,reviewBase} from '../exhibits.js';
import {CHUNK, LIMIT, memberCache, readRange, storeArchive} from '../kv.js';
import gateway from '../gateway.js';

function sample() {
  const dir=mkdtempSync(join(tmpdir(),'designbench-archive-'));
  try {
    const prepare=fileURLToPath(new URL('../prepare.py',import.meta.url));
    execFileSync('python3',['-B',prepare,'--demo','--out',dir]);
    return readFileSync(join(dir,'demo-1.zip'));
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
}
const archive=sample();
const event={id:'one',phase:'draft'};
function form(bytes=archive) {
  const data=new FormData();
  data.set('file',new File([bytes],'display.zip'));
  data.set('name','Hidden method');
  data.set('parts','[5,5,4,3]');
  data.set('memo','Private note');
  data.set('baseline','0');
  return data;
}
function setup(t) {
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  for (const suffix of ['0001_core','0002_packages'])
    sql.exec(readFileSync(new URL('../migrations/'+suffix+'.sql',import.meta.url),'utf8'));
  sql.prepare("INSERT INTO events VALUES (?,'Sample','draft',NULL,1)").run(event.id);
  const objects=new Map();
  const env={
    DISPLAY_ORIGIN:'https://entries.example',VOTE_ORIGIN:'https://vote.example',
    SIGNING_KEY:crypto.randomUUID(),
    EXHIBIT_RATE:{limit:async()=>({success:true})},
    DB:{
      prepare(text) {
        const stmt=sql.prepare(text);
        return {bind:(...args)=>({
          first:()=>stmt.get(...args), run:()=>({meta:stmt.run(...args)})
        })};
      },
      async batch(stmts) {
        sql.exec('BEGIN');
        try {
          const results=stmts.map(s=>s.run());
          sql.exec('COMMIT');
          return results;
        } catch (err) {
          sql.exec('ROLLBACK');
          throw err;
        }
      }
    },
    FILES:{
      async put(key,bytes) {
        assert.ok(bytes instanceof ArrayBuffer && bytes.byteLength<=CHUNK);
        assert.ok(!objects.has(key));
        objects.set(key,bytes);
      },
      async delete(key) {objects.delete(key);},
      async get(key,type) {
        assert.equal(type,'arrayBuffer');
        return objects.get(key)??null;
      }
    }
  };
  return {sql,env,objects,fetch:(url,init,ctx)=>display(new Request(url,init),env,ctx)};
}

function edge(t) {
  const previous=Object.getOwnPropertyDescriptor(globalThis,'caches');
  t.after(()=>{
    if (previous) Object.defineProperty(globalThis,'caches',previous);
    else delete globalThis.caches;
  });
  const entries=new Map(), pending=[];
  const cache={
    async put(key,res) { entries.set(key,new Uint8Array(await res.arrayBuffer())); },
    async match(key) { if (entries.has(key)) return new Response(entries.get(key)); }
  };
  const open=async name=>{
    assert.equal(name,'designbench-members-v1');
    return cache;
  };
  Object.defineProperty(globalThis,'caches',{value:{open},configurable:true});
  return {cache,entries,waitUntil:p=>pending.push(p),flush:()=>Promise.all(pending)};
}

test('warm file cache is gated by every signature and D1 decision; previews stay separate',async t=>{
  const {sql,env,fetch}=setup(t), ctx=edge(t);
  env.ACCESS_MODE='invite';
  env.INVITE_KEY_HASH='a'.repeat(64);
  const {id}=await upload(env,event,form());
  sql.exec("UPDATE events SET phase='open'; UPDATE entries SET status='approved'");
  const link=await reviewBase(env,id)+'d0.svg';
  const get=t.mock.method(env.FILES,'get');
  const first=await fetch(link,{},ctx);
  const body=new Uint8Array(await first.arrayBuffer());
  await ctx.flush();
  assert.equal(get.mock.callCount(),1);
  assert.equal(ctx.entries.size,1);
  const [[key,bytes]]=[...ctx.entries];
  assert.doesNotMatch(key,/review|preview|\.zip/);
  assert.deepEqual(bytes,body);
  const later=Date.now()+500;
  const clock=t.mock.method(Date,'now',()=>later);
  const next=await reviewBase(env,id);
  const res=await fetch(next+'d0.svg?variant=2',{headers:{Range:'bytes=-17'}},ctx);
  assert.equal(res.status,206);
  assert.equal(res.headers.get('cache-control'),'private, no-store');
  assert.ok(res.headers.get('content-security-policy').includes(next));
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()),body.slice(-17));
  assert.equal(get.mock.callCount(),1);
  const matches=t.mock.method(ctx.cache,'match');
  assert.equal((await fetch(next+'d0.svg',{method:'HEAD'},ctx)).status,200);
  assert.equal((await fetch(next+'d0.svg',{headers:{Range:'bytes=999999-'}},ctx)).status,416);
  assert.equal((await fetch(new URL('./d0.svg',await previewUrl(env,id)),{},ctx)).status,200);
  assert.equal(get.mock.callCount(),2);
  env.INVITE_KEY_HASH='b'.repeat(64);
  assert.equal((await fetch(link,{},ctx)).status,404);
  env.INVITE_KEY_HASH='a'.repeat(64);
  sql.exec("UPDATE entries SET status='rejected'");
  assert.equal((await fetch(link,{},ctx)).status,404);
  sql.exec("UPDATE entries SET status='approved'; UPDATE events SET phase='draft'");
  assert.equal((await fetch(link,{},ctx)).status,404);
  sql.exec("UPDATE events SET phase='open'");
  clock.mock.mockImplementation(()=>later+3601000);
  assert.equal((await fetch(link,{},ctx)).status,404);
  assert.equal(matches.mock.callCount(),0);
});

test('cross-block Range warms only intersecting member bytes and survives cache faults',async t=>{
  const {env}=setup(t),ctx=edge(t);
  const data=new Uint8Array(2*CHUNK+15);
  data.set([11,12,13,14],CHUNK-2);
  await storeArchive(env.FILES,'sample',data);
  const get=t.mock.method(env.FILES,'get');
  const start=CHUNK-100, size=CHUNK+103;
  const member=await memberCache(ctx,env.DISPLAY_ORIGIN,'sample',start,size);
  const read=(offset,length)=>readRange(env.FILES,'sample',offset,length,member);
  assert.deepEqual(await read(CHUNK-1,2),data.slice(CHUNK-1,CHUNK+1));
  await ctx.flush();
  assert.equal(get.mock.callCount(),2);
  assert.deepEqual([...ctx.entries.values()].map(v=>v.length),[100,CHUNK]);
  assert.deepEqual(await read(start,size),data.slice(start,start+size));
  assert.equal(get.mock.callCount(),3);
  await ctx.flush();
  assert.deepEqual(await read(CHUNK-2,4),data.slice(CHUNK-2,CHUNK+2));
  assert.equal(get.mock.callCount(),3);
  await assert.rejects(read(start-1,1),RangeError);
  await assert.rejects(read(start+size,1),RangeError);
  ctx.cache.match=async()=>new Response(new Uint8Array(2));
  ctx.cache.put=async()=>{throw new Error('cache unavailable');};
  assert.deepEqual(await read(start,5),data.slice(start,start+5));
  ctx.cache.match=async()=>{throw new Error('cache unavailable');};
  assert.deepEqual(await read(start,5),data.slice(start,start+5));
  await ctx.flush();
  assert.equal(get.mock.callCount(),5);
});

test('display throttling blocks before the gateway forwards or a direct host touches D1',async t=>{
  const {env,fetch}=setup(t);
  const {id}=await upload(env,event,form());
  const url=await previewUrl(env,id);
  const db=t.mock.method(env.DB,'prepare');
  const keys=[];
  env.EXHIBIT_RATE.limit=async({key})=>{keys.push(key);return {success:false};};
  const headers={'CF-Connecting-IP':'192.0.2.1'};
  for (const response of [
    await fetch(url,{headers}),
    await gateway.fetch(new Request(url,{headers}),env),
    await gateway.fetch(new Request(url,{headers:{'CF-Connecting-IP':'192.0.2.2'}}),env)
  ]) {
    assert.equal(response.status,429);
    assert.equal(response.headers.get('Retry-After'),'60');
    assert.equal(response.headers.get('Cache-Control'),'no-store');
  }
  assert.equal(keys[0],keys[1]);
  assert.notEqual(keys[0],keys[2]);
  assert.match(keys[0],/^[0-9a-f]{64}$/);
  env.EXHIBIT_RATE.limit=async()=>{throw new Error('unavailable');};
  assert.equal((await fetch(url,{headers})).status,503);
  assert.equal(db.mock.callCount(),0);
});

test('KV reads only the required chunks, including unaligned binary ranges', async t=>{
  const {env:{FILES},objects}=setup(t);
  const data=new Uint8Array(CHUNK*2+19).subarray(13);
  data.set([11,12,13,14],CHUNK-2);
  data.set([21,22,23,24],2*CHUNK-2);
  const keys=await storeArchive(FILES,'one',data);
  assert.equal(keys.length,3);
  const spy=t.mock.method(FILES,'get');
  assert.deepEqual(await readRange(FILES,'one',CHUNK+7,3),data.slice(CHUNK+7,CHUNK+10));
  assert.deepEqual(spy.mock.calls.map(c=>c.arguments[0]),[keys[1]]);
  assert.deepEqual(await readRange(FILES,'one',CHUNK-2,CHUNK+6),data.slice(CHUNK-2,CHUNK*2+4));
  assert.equal(await readRange(FILES,'one',2*CHUNK-2,9),null);
  objects.delete(keys[1]);
  assert.equal(await readRange(FILES,'one',CHUNK-1,3),null);
  await assert.rejects(readRange(FILES,'one',LIMIT-1,2),RangeError);
});

test('Failed KV writes leave no index or partial archive, committed D1 data survives a lost response', async t=>{
  const {env,objects,sql,fetch}=setup(t);
  const put=env.FILES.put;
  env.FILES.put=async (key,bytes)=>{
    await put(key,bytes);
    if (objects.size===2) throw new Error('lost response');
  };
  await assert.rejects(storeArchive(env.FILES,'one',new Uint8Array(CHUNK+1)),{status:503});
  assert.equal(objects.size,0);
  env.FILES.put=async ()=>{ throw new Error('quota'); };
  await assert.rejects(upload(env,event,form()),{status:503});
  assert.equal(sql.prepare('SELECT count(*) AS n FROM entries').get().n,0);
  env.FILES.put=put;
  const batch=env.DB.batch;
  env.DB.batch=async stmts=>{ await batch(stmts); throw new Error('lost response'); };
  const {id}=await upload(env,event,form());
  const url=await previewUrl(env,id);
  assert.equal((await fetch(url)).status,200);
  objects.clear();
  const get=t.mock.method(env.FILES,'get');
  assert.equal((await fetch(url,{method:'HEAD'})).status,200);
  assert.equal(get.mock.callCount(),0);
  for (const fail of [false,true]) {
    if (fail) env.FILES.get=async ()=>{throw new Error('read limit');};
    const res=await fetch(url);
    assert.equal(res.status,503);
    assert.equal(res.headers.get('Retry-After'),'60');
    assert.equal(res.headers.get('Cache-Control'),'no-store');
    assert.equal(res.body,null);
  }
});

test('D1 gates publication and signed preview is short-lived and entry-specific', async t=>{
  const {env,sql,fetch}=setup(t);
  const {id}=await upload(env,event,form());
  assert.match(id,/^[a-f0-9]{12}$/);
  const base=env.DISPLAY_ORIGIN+'/exhibits/'+id+'/';
  assert.equal((await fetch(base+'preview.html')).status,404);
  const url=await previewUrl(env,id);
  const preview=await fetch(url);
  assert.equal(preview.status,200);
  assert.match(preview.headers.get('cache-control'),/no-store/);
  assert.match(preview.headers.get('content-security-policy'),/sandbox allow-scripts;/);
  assert.doesNotMatch(preview.headers.get('content-security-policy'),/allow-same-origin/);
  assert.equal(preview.headers.get('referrer-policy'),'no-referrer');
  const markup=await preview.text();
  assert.match(markup,/review-chapter/);
  assert.doesNotMatch(markup,/Hidden method|Private note/);
  assert.equal((await fetch(new URL('./d0.svg',url))).status,200);
  const other=await upload(env,event,form());
  assert.equal((await fetch(url.replace('/'+id+'/', '/'+other.id+'/'))).status,404);
  assert.equal((await fetch(url.replace(/\/preview\/\d+\./,'/preview/1000000000000.'))).status,404);
  sql.exec("UPDATE events SET phase='open'");
  assert.equal((await fetch(base+'index.html')).status,404);
  sql.exec("UPDATE entries SET status='approved'");
  assert.equal((await fetch(base+'index.html')).status,200);
  sql.exec("UPDATE entries SET status='rejected'");
  assert.equal((await fetch(base+'index.html')).status,404);
});

test('display serves bounded GET and HEAD ranges and no sensitive paths', async t=>{
  const {env,sql,fetch}=setup(t);
  const {id}=await upload(env,event,form());
  sql.exec("UPDATE entries SET status='approved'");
  const base=env.DISPLAY_ORIGIN+'/exhibits/'+id+'/';
  assert.equal((await fetch(base+'index.html')).status,404);
  sql.exec("UPDATE events SET phase='closed'");
  const url=base+'m-full.svg';
  const res=await fetch(url);
  const bytes=new Uint8Array(await res.arrayBuffer());
  assert.equal(res.status,200);
  assert.equal(res.headers.get('cache-control'),'private, no-store');
  assert.match(res.headers.get('content-type'),/image\/svg/);
  assert.ok(bytes.length>300);
  assert.equal((await fetch(url,{method:'HEAD'})).body,null);
  for (const [range,want] of [['bytes=10-26',bytes.slice(10,27)],['bytes=-9',bytes.slice(-9)],
      ['bytes=200-',bytes.slice(200)],['bytes=3-999999',bytes.slice(3)]]) {
    const slice=await fetch(url,{headers:{Range:range}});
    assert.equal(slice.status,206);
    assert.deepEqual(new Uint8Array(await slice.arrayBuffer()),want);
  }
  assert.equal((await fetch(url,{headers:{Range:'bytes=999999-'}})).status,416);
  for (const file of ['manifest.json','private.json','report.json','other.html','../index.html','.env','missing.js'])
    assert.equal((await fetch(base+file)).status,404);
  assert.equal((await fetch(url.replace(env.DISPLAY_ORIGIN,env.VOTE_ORIGIN))).status,404);
  assert.equal((await fetch(url,{method:'POST'})).status,404);
});

test('malformed exhibits, duplicate fields and a lost draft race are rejected without stale storage', async t=>{
  const {env,sql,objects}=setup(t);
  const tampered=Buffer.from(archive);
  tampered[150]^=1;
  const renamed=Buffer.from(archive.toString('latin1').replaceAll('d0.svg','../svg'),'latin1');
  for (const data of [archive.subarray(0,100),tampered,renamed]) {
    await assert.rejects(upload(env,event,form(data)),{status:400});
  }
  const extra=form();
  extra.append('file',new File(['abc'],'private.json'));
  await assert.rejects(upload(env,event,extra),{status:400});
  assert.equal(objects.size,0);
  sql.exec("UPDATE events SET phase='open'");
  await assert.rejects(upload(env,event,form()),{status:409});
  assert.equal(objects.size,0);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM entries').get().n,0);
});

test('Invite links require an approved exhibit and cannot be reused for owner previews', async t=>{
  const {env,sql,fetch}=setup(t);
  env.ACCESS_MODE='invite';
  env.INVITE_KEY_HASH='a'.repeat(64);
  const {id}=await upload(env,event,form());
  const base=await reviewBase(env,id);
  assert.equal((await fetch(base+'index.html')).status,404);
  assert.equal((await fetch(base.replace('/review/','/preview/')+'index.html')).status,404);
  assert.equal((await fetch(await previewUrl(env,id))).status,200);
  sql.exec("UPDATE events SET phase='open'; UPDATE entries SET status='approved'");
  const link=base+'index.html';
  const page=await fetch(link);
  assert.equal(page.status,200);
  assert.match(page.headers.get('Cache-Control'),/private, no-store/);
  assert.equal((await fetch(env.DISPLAY_ORIGIN+'/exhibits/'+id+'/index.html')).status,404);
  env.INVITE_KEY_HASH='b'.repeat(64);
  assert.equal((await fetch(link)).status,404);
  env.INVITE_KEY_HASH='a'.repeat(64);
  const later=Date.now()+3601000;
  t.mock.method(Date,'now',()=>later);
  assert.equal((await fetch(link)).status,404);
});
