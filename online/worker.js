import {admin, events} from './administration.js';
import {display, reviewBase} from './exhibits.js';
import {voteState, requireOpen} from './voting.js';
import {check, body, challenge, json, limit, origins, viewer, verified, sessionLimit, invited, enter} from './security.js';

// GitHub links stay stable across rounds. A visitor never receives a site-wide invite.
const hasFeaturedEvent=env=>/^[a-f0-9]{20}$/.test(env.LINK_EVENT_ID || '');

async function api(ctx,url) {
  const {request,env} = ctx, post=request.method==='POST';
  const origin=request.headers.get('Origin');
  check(post || request.method==='GET',405,'请求方法无效');
  check((!origin && !post) || origin===env.VOTE_ORIGIN,403,'仅允许本站请求');
  check(['same-origin','none',null].includes(request.headers.get('Sec-Fetch-Site')),403,'仅允许本站请求');
  if (post) check(request.headers.get('X-DesignBench')==='1',403,'缺少请求标记');
  if (url.pathname.startsWith('/api/admin/')) return admin(ctx,url);
  const action=url.pathname.slice(5);
  const requested=url.searchParams.get('event');
  let linkOnly=false;
  if (env.ACCESS_MODE==='invite') {
    if (post && action==='enter') return enter(ctx);
    const landing=!post && action==='state' && requested===null;
    const exact=requested===env.LINK_EVENT_ID && url.searchParams.getAll('event').length===1;
    linkOnly=hasFeaturedEvent(env) && (landing || exact);
    if (!linkOnly && !await invited(ctx))
      return json({invite:true,error:'请先输入内测邀请码'},401);
  }
  check(post?['rating','quick'].includes(action):action==='state',404,'接口不存在');
  // Only a signed, current grant earns the shared-network allowance. Count
  // invalid sessions against the unverified budget before touching D1.
  let identity;
  if (post) {
    if (/^[a-f0-9]{20}$/.test(requested)) {
      try { identity=await viewer(ctx,requested,true); }
      catch (error) {
        if (error.status!==409) throw error;
      }
    }
    const trusted=identity && (ctx.local || await verified(ctx,identity));
    await limit(ctx,trusted?'VERIFIED_RATE':'VOTE_RATE');
    check(identity,409,'会话已过期，请刷新页面');
    await sessionLimit(ctx,identity);
  } else await limit(ctx,'BROWSE_RATE');
  const list=await events(env.DB,{only:linkOnly ? env.LINK_EVENT_ID : null});
  const event=requested?list.find(e=>e.id===requested):list[0];
  if (!event && !requested && !post) return json({events:[],online:true});
  check(event && (!post || requested),404,'活动尚未开放或不存在');
  identity ??= await viewer(ctx,event.id,false);
  let data;
  if (post) {
    requireOpen(event.phase);
    const challengeResponse=await challenge(ctx,identity);
    if (challengeResponse) return challengeResponse;
    data=await body(request);
    if (action==='rating') {
      check(typeof data.id==='string' && /^[a-f0-9]{12}$/.test(data.id),400,'未知作品');
      await sessionLimit(ctx,identity,data.id);
    }
  }
  const state=await voteState(env.DB,event,identity,action,data);
  if (env.ACCESS_MODE==='invite') {
    await Promise.all(state.entries.map(async e=>{ e.base=await reviewBase(env,e.id); }));
  }
  return json({...state,event,events:list,online:true,displayOrigin:env.DISPLAY_ORIGIN});
}

async function route(ctx) {
  const {request,env,vote,display:show}=ctx;
  const url=new URL(request.url);
  // Never fall back to the main site's static assets or API on the untrusted host.
  if (url.origin===show.origin) return display(request,env,ctx.execution);
  check(url.origin===vote.origin,404,'未知站点');
  if (url.pathname.startsWith('/api/')) return api(ctx,url);
  check(['GET','HEAD'].includes(request.method),405,'请求方法无效');
  if (env.ACCESS_MODE==='invite' &&
      !/^\/(?:|admin\/?|(?:admin\/)?[\w.-]+\.(?:js|html|css|svg|txt))$/.test(url.pathname)) {
    check(['/kit.zip','/brief.md'].includes(url.pathname),404,'未找到文件');
    // Only the public brief and runner are independent of the voting window.
    check(hasFeaturedEvent(env) || await invited(ctx),403,'仅限受邀用户');
  }
  if (url.pathname==='/') url.pathname='/index.html';
  if (['/admin','/admin/'].includes(url.pathname)) url.pathname='/admin/index.html';
  const asset=await env.ASSETS.fetch(new Request(url, {method:request.method}));
  const headers=new Headers(asset.headers);
  headers.set('Referrer-Policy','no-referrer');
  headers.set('Content-Security-Policy',
    `default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; `+
    `script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; `+
    `frame-src ${show.origin} https://challenges.cloudflare.com; img-src 'self' ${show.origin} data: blob:; connect-src 'self'`);
  headers.set('X-Content-Type-Options','nosniff');
  headers.set('Cache-Control',env.ACCESS_MODE==='invite'?'private, no-store':'no-cache');
  if (env.ACCESS_MODE==='invite') headers.set('X-Robots-Tag','noindex, nofollow');
  return new Response(asset.body,{status:asset.status,headers});
}

export default {
  async fetch(request,env,execution) {
    const ctx={request,env,execution,cookies:[]};
    let response;
    try {
      Object.assign(ctx,origins(env));
      response=await route(ctx);
      if (!new URL(request.url).pathname.startsWith('/api/')) return response;
    } catch (error) {
      const known=Number.isInteger(error.status) && error.status>=400 && error.status<600;
      if (!known) console.error('DesignBench request failed',error.name);
      response=json({error:known?error.message:'服务暂时不可用，请稍后重试'},known?error.status:500);
    }
    const headers=new Headers(response.headers);
    for (const value of ctx.cookies) headers.append('Set-Cookie',value);
    headers.set('Cache-Control','no-store');
    headers.set('Cross-Origin-Resource-Policy','same-origin');
    headers.set('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
    headers.set('X-Content-Type-Options','nosniff');
    if (response.status===429 || response.status===503) headers.set('Retry-After','60');
    return new Response(response.body,{status:response.status,headers});
  },
  async scheduled(_controller,env) {
    await env.DB.batch([
      env.DB.prepare("UPDATE events SET phase='closed' WHERE phase='open' AND deadline<=?").bind(Date.now()),
      env.DB.prepare('DELETE FROM owner_sessions WHERE expires<=?').bind(Date.now())
    ]);
  }
};
