import test from 'node:test';
import assert from 'node:assert/strict';
import {origins, viewer, challenge, limit, sessionLimit, random, hash, owner, login, invited} from '../security.js';
import gateway from '../gateway.js';
import worker from '../worker.js';

const settings = {
  ACCESS_MODE:'public',
  VOTE_ORIGIN:'https://vote.example.org', DISPLAY_ORIGIN:'https://display.example.net',
  SIGNING_KEY:random(32), OWNER_KEY_HASH:random(32), TURNSTILE_SITE_KEY:'widget',
  TURNSTILE_SECRET:random(32)
};
function make(headers={},env=settings) {
  return {env, ...origins(env), cookies:[],
    request:new Request(env.VOTE_ORIGIN+'/api/quick',{headers:{'CF-Connecting-IP':'192.0.2.1',...headers}})};
}
const firstCookie = ctx => ctx.cookies[0].split(';')[0];
const status = code => e=>e.status===code;

test('The only HTTP exception is the local preview. Unknown hosts cannot reach static files',async()=>{
  assert.equal(origins(settings).local,false);
  assert.equal(origins({...settings,VOTE_ORIGIN:'http://127.0.0.1:8787',DISPLAY_ORIGIN:'http://localhost:8787'}).local,true);
  for(const overrides of [{DISPLAY_ORIGIN:'http://example.org'},{VOTE_ORIGIN:'http://127.0.0.1:8787'},
    {DISPLAY_ORIGIN:settings.VOTE_ORIGIN+':9443'},{SIGNING_KEY:''},{OWNER_KEY_HASH:''}]) {
    assert.throws(()=>origins({...settings,...overrides}),status(503));
  }
  assert.equal((await worker.fetch(new Request('https://example.com/admin/'),settings)).status,404);
  for (const headers of [{}, {Origin:settings.VOTE_ORIGIN}, {Origin:settings.DISPLAY_ORIGIN,'X-DesignBench':'1'},
    {Origin:settings.VOTE_ORIGIN,'Sec-Fetch-Site':'cross-site','X-DesignBench':'1'}]) {
    const r=await worker.fetch(new Request(settings.VOTE_ORIGIN+'/api/admin/login',{method:'POST',headers}),settings);
    assert.equal(r.status,403);
    assert.equal(r.headers.get('cache-control'),'no-store');
  }
});

test('Viewer identity is signed, scoped to an event and required for writes',async()=>{
  const c=make();
  const id=await viewer(c,'event1',false);
  assert.match(c.cookies[0],/^__Host-bench_viewer=.*HttpOnly; SameSite=Strict; Max-Age=31536000; Secure$/);
  const cookie=firstCookie(c);
  assert.equal(await viewer(make({cookie}),'event1',true),id);
  assert.notEqual(await viewer(make({cookie}),'event2',true),id);
  for (const value of ['',cookie+'1',cookie+'; '+cookie]) {
    await assert.rejects(viewer(make({cookie:value}),'event1',true),status(409));
  }
});

test('Rate limits fail closed, hide addresses and apply before login or voting',async()=>{
  const keys=[];
  const block={limit:async({key})=>{keys.push(key);return {success:false};}};
  const env={...settings,LOGIN_RATE:block,VOTE_RATE:block};
  await assert.rejects(limit(make(),'LOGIN_RATE'),status(503));
  await assert.rejects(login(make({},env)),status(429));
  const req=new Request(settings.VOTE_ORIGIN+'/api/quick',{method:'POST',
    headers:{Origin:settings.VOTE_ORIGIN,'X-DesignBench':'1','CF-Connecting-IP':'192.0.2.1'}});
  const res=await worker.fetch(req,env);
  assert.equal(res.status,429);
  assert.equal(res.headers.get('retry-after'),'60');
  assert.match(keys[0],/^[a-f0-9]{64}$/);
  assert.notEqual(keys[0],keys[1]);
});

test('Siteverify requires success, vote action and the scoring host. Clearance is per identity and expires',async t=>{
  await assert.rejects(challenge(make({}, {...settings,TURNSTILE_SECRET:''}),'me'),status(503));
  const result=await challenge(make(),'me');
  assert.equal(result.status,403);
  assert.equal((await result.json()).siteKey,'widget');
  const token=random(16);
  const headers={'X-Turnstile-Token':token};
  const good={success:true, action:'vote',hostname:'vote.example.org'};
  let reply;
  const calls=t.mock.method(globalThis,'fetch',async (url,opts)=>{
    if(!reply) throw Error('offline');
    return Response.json(reply);
  });
  for (const problem of [null,{success:false},{action:'login'},{hostname:'display.example.net'}]) {
    reply=problem && {...good,...problem};
    const c=make(headers);
    await assert.rejects(challenge(c,'me'),status(problem?403:503));
    assert.deepEqual(c.cookies,[]);
  }
  reply=good;
  const c=make(headers);
  await challenge(c,'me');
  const [url,options]=calls.mock.calls.at(-1).arguments;
  assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  assert.equal(options.body.get('response'),token);
  assert.equal(options.body.get('secret'),settings.TURNSTILE_SECRET);
  const cookie=firstCookie(c);
  assert.equal(await challenge(make({cookie}),'me'),undefined);
  assert.equal((await challenge(make({cookie}),'someone else')).status,403);
  const later=Date.now()+901000;
  t.mock.method(Date,'now',()=>later);
  assert.equal((await challenge(make({cookie}),'me')).status,403);
});

test('Owner sessions are revocable, expire and cannot survive rotating the owner key',async t=>{
  const key=random(32), db=new Map();
  const env={...settings,OWNER_KEY_HASH:await hash(key),LOGIN_RATE:{limit:async()=>({success:true})},
    DB:{prepare(sql){return {bind(...args){return {
      run:()=>sql.startsWith('DELETE') ? db.delete(args.at(-1)) : db.set(...args),
      first:()=>({expires:db.get(args[0])})
    };}};}, batch:all=>all.forEach(q=>q.run())}};
  const ctx=make({},env);
  ctx.request=new Request(env.VOTE_ORIGIN+'/api/admin/login',{method:'POST',
    headers:{'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify({key})});
  await login(ctx);
  const cookie=firstCookie(ctx);
  assert.equal(db.size,1);
  assert.ok(!cookie.includes([...db.keys()][0]));
  await owner(make({cookie},env));
  await assert.rejects(owner(make({cookie},{...env,OWNER_KEY_HASH:random(32)})),status(401));
  const end=Date.now()+8*3600000;
  const clock=t.mock.method(Date,'now',()=>end);
  await assert.rejects(owner(make({cookie},env)),status(401));
  clock.mock.restore();
  await owner(make({cookie},env),true);
  await assert.rejects(owner(make({cookie},env)),status(401));
});

test('Invite mode fails closed, only the dedicated code works and rotated access is revoked',async()=>{
  const code=random(24);
  const env={...settings,ACCESS_MODE:'invite',INVITE_KEY_HASH:await hash(code),
    INVITE_RATE:{limit:async()=>({success:true})}};
  for(const overrides of [{ACCESS_MODE:''},{INVITE_KEY_HASH:''},{INVITE_KEY_HASH:env.OWNER_KEY_HASH}]) {
    assert.throws(()=>origins({...env,...overrides}),status(503));
  }
  const origin=env.VOTE_ORIGIN;
  const admit=value=>worker.fetch(new Request(origin+'/api/enter',{method:'POST',headers:{
    Origin:origin,'X-DesignBench':'1','Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'
  },body:JSON.stringify({code:value})}),env);
  assert.equal((await admit('invalid')).status,403);
  assert.equal((await worker.fetch(new Request(origin+'/api/state'),env)).status,401);
  const response=await admit(code);
  assert.equal(response.status,200);
  const header=response.headers.get('set-cookie');
  assert.ok(!header.includes(code));
  const cookie=header.split(';')[0];
  assert.equal(await invited(make({cookie},env)),true);
  assert.equal(await invited(make({cookie},{...env,INVITE_KEY_HASH:random(32)})),false);
  assert.equal((await worker.fetch(new Request(origin+'/api/admin/events',{headers:{cookie}}),env)).status,401);
});

test('The workers.dev exhibit gateway only forwards signed paths and Range, never credentials',async()=>{
  const origin=settings.DISPLAY_ORIGIN;
  let upstream;
  const env={DISPLAY_ORIGIN:origin,EXHIBIT_RATE:{limit:async()=>({success:true})},REVIEWS:{fetch:r=>{upstream=r; return new Response(null,{status:206});}}};
  const send=(path,method='GET')=>gateway.fetch(new Request(origin+path,{method,
    headers:{'CF-Connecting-IP':'192.0.2.1',Cookie:'unrelated=1',Authorization:'unrelated',Range:'bytes=13-'}}),env);
  for (const path of ['/api/state','/admin/','/','/exhibits/a/b','/review/../api/state']) {
    assert.equal((await send(path)).status,404);
  }
  assert.equal((await send('/review/sample','POST')).status,404);
  assert.equal(upstream,undefined);
  assert.equal((await send('/review/sample')).status,206);
  assert.equal(upstream.url,origin+'/review/sample');
  assert.deepEqual([...upstream.headers],[['range','bytes=13-']]);
});

test('shared IP: sessions and works have independent budgets, moving networks cannot reset them',async()=>{
  const buckets=new Map();
  const once={limit:async({key})=>{
    assert.match(key,/^[a-f0-9]{64}$/);
    const success=!buckets.has(key);
    buckets.set(key,true);
    return {success};
  }};
  const env={...settings,SESSION_RATE:once,EDIT_RATE:once};
  const first=make({},env), peer=make({},env);
  const alice=await viewer(first,'round',false), bob=await viewer(peer,'round',false);
  await sessionLimit(first,alice);
  await sessionLimit(peer,bob);
  await sessionLimit(first,alice,'a');
  await assert.rejects(sessionLimit(first,alice,'a'),status(429));
  await sessionLimit(peer,bob,'a');
  await sessionLimit(first,alice,'b');
  await assert.rejects(sessionLimit(make({'CF-Connecting-IP':'192.0.2.2'},env),alice),status(429));
  await assert.rejects(sessionLimit(make(),alice),status(503));
});

test('only a valid event grant can enter the verified bucket, throttling precedes D1',async t=>{
  const bucket=[];
  const rate=(name,success)=>({limit:async()=>{bucket.push(name);return {success};}});
  const env={...settings, VOTE_RATE:rate('normal',false),VERIFIED_RATE:rate('verified',true),
    SESSION_RATE:rate('session',false),DB:{prepare(){assert.fail('must not query D1');}}};
  const event='a'.repeat(20);
  const initial=make({},env),id=await viewer(initial,event,false);
  const solved=make({'X-Turnstile-Token':random(16)},env);
  t.mock.method(globalThis,'fetch',async()=>Response.json({success:true,action:'vote',hostname:initial.vote.hostname}));
  await challenge(solved,id);
  const cookie=firstCookie(initial)+'; '+firstCookie(solved);
  const call=(e,c)=>worker.fetch(new Request(settings.VOTE_ORIGIN+'/api/quick?event='+e,
    {method:'POST',headers:{Origin:settings.VOTE_ORIGIN,'X-DesignBench':'1','CF-Connecting-IP':'192.0.2.1',Cookie:c}}),env);
  for(const [e,c] of [[event,cookie],['b'.repeat(20),cookie],[event,cookie+'0'],[event,firstCookie(initial)]]) {
    const result=await call(e,c);
    assert.equal(result.status,429);
    assert.equal(result.headers.get('Retry-After'),'60');
  }
  assert.deepEqual(bucket,['verified','session','normal','normal','normal']);
});
