const enc = new TextEncoder();
const hex = data => Array.from(new Uint8Array(data), x => x.toString(16).padStart(2, '0')).join('');
export const random = length => hex(crypto.getRandomValues(new Uint8Array(length)));
export const hash = async text => hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
export function check(ok, status, message) {
  if (!ok) throw Object.assign(new Error(message), {status});
}

export function origins(env) {
  const vote = new URL(env.VOTE_ORIGIN), display = new URL(env.DISPLAY_ORIGIN);
  const local = vote.protocol === 'http:' && vote.hostname === '127.0.0.1'
    && display.protocol === 'http:' && display.hostname === 'localhost';
  check(vote.origin === env.VOTE_ORIGIN && display.origin === env.DISPLAY_ORIGIN
    && vote.hostname !== display.hostname && (local || (vote.protocol === 'https:' && display.protocol === 'https:')),
    503, '评测站和展示站须使用独立主机');
  check(env.SIGNING_KEY?.length >= 32 && /^[a-f0-9]{64}$/.test(env.OWNER_KEY_HASH || ''),
    503, '请配置服务密钥');
  check(env.ACCESS_MODE==='public' || (env.ACCESS_MODE==='invite' &&
    /^[a-f0-9]{64}$/.test(env.INVITE_KEY_HASH || '') && env.INVITE_KEY_HASH!==env.OWNER_KEY_HASH),
    503, '请配置访问方式与独立邀请码');
  return {vote, display, local};
}

export function json(value, status=200, headers={}) {
  return Response.json(value, {status, headers});
}

export async function body(request) {
  check(request.headers.get('Content-Type')?.split(';')[0].trim() === 'application/json',
    415, '仅支持 JSON');
  const reader = request.body?.getReader();
  check(reader, 400, '缺少请求内容');
  let size = 0, data = '';
  const decoder = new TextDecoder();
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.length;
    check(size <= 16384, 413, '请求内容过大');
    data += decoder.decode(value, {stream:true});
  }
  let obj;
  try { obj = JSON.parse(data + decoder.decode()); } catch { /* validated below */ }
  check(obj && typeof obj === 'object' && !Array.isArray(obj), 400, '请求格式错误');
  return obj;
}

async function mac(env, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SIGNING_KEY),
    {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

function equals(left, right) {
  if (typeof left !== 'string' || left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return !diff;
}

function cookieName(env, name) {
  if (env.VOTE_ORIGIN.startsWith('https:')) return '__Host-bench_' + name;
  return 'bench_' + new URL(env.VOTE_ORIGIN).port + '_' + name;
}
function getCookie(ctx, name) {
  const prefix = cookieName(ctx.env, name) + '=';
  const items = (ctx.request.headers.get('Cookie') || '').split(';').map(s=>s.trim()).filter(s=>s.startsWith(prefix));
  return items.length === 1 ? items[0].slice(prefix.length) : '';
}
function setCookie(ctx, name, value, seconds) {
  const path = ctx.local && name!=='invite' ? (name==='owner' ? '/api/admin' : '/api') : '/';
  ctx.cookies.push(`${cookieName(ctx.env,name)}=${value}; Path=${path}; HttpOnly; SameSite=Strict; Max-Age=${seconds}${ctx.local?'':'; Secure'}`);
}

export async function invited(ctx) {
  const pass=getCookie(ctx,'invite');
  if (!/^\d{13}\.[a-f0-9]{64}$/.test(pass)) return false;
  const [expires,signature]=pass.split('.');
  return +expires>Date.now() && equals(signature,await mac(ctx.env,`invite:${ctx.env.INVITE_KEY_HASH}:${expires}`));
}

export async function enter(ctx) {
  await limit(ctx,'INVITE_RATE');
  const {code}=await body(ctx.request);
  check(typeof code==='string' && code.length>=16 && equals(await hash(code),ctx.env.INVITE_KEY_HASH),
    403,'邀请码无效或已更换');
  const seconds=8*3600, expires=Date.now()+seconds*1000;
  const sig=await mac(ctx.env,`invite:${ctx.env.INVITE_KEY_HASH}:${expires}`);
  setCookie(ctx,'invite',`${expires}.${sig}`,seconds);
  return json({ok:true});
}

export async function limit(ctx, binding, scope='') {
  const source = ctx.request.headers.get('CF-Connecting-IP') || (ctx.local?'local':null);
  check(source && ctx.env[binding], 503, '限流服务不可用');
  const key = await mac(ctx.env, 'limit:' + binding + ':' + source + ':' + scope);
  const {success} = await ctx.env[binding].limit({key});
  check(success, 429, '请求过于频繁，请稍后再试');
}

async function ownerDigest(ctx, token) {
  return mac(ctx.env, 'owner:' + ctx.env.OWNER_KEY_HASH + ':' + token);
}
export async function login(ctx) {
  await limit(ctx, 'LOGIN_RATE');
  const {key} = await body(ctx.request);
  check(typeof key === 'string' && key.length >= 32 && equals(await hash(key),ctx.env.OWNER_KEY_HASH),
    401, '管理密钥无效');
  const token = random(32), db = ctx.env.DB, lifetime = 8 * 3600;
  await db.batch([
    db.prepare('DELETE FROM owner_sessions WHERE expires<=? OR digest=?')
      .bind(Date.now(), await ownerDigest(ctx, getCookie(ctx, 'owner'))),
    db.prepare('INSERT INTO owner_sessions VALUES (?,?)')
      .bind(await ownerDigest(ctx, token), Date.now()+lifetime*1000)
  ]);
  setCookie(ctx, 'owner', token, lifetime);
  return json({ok:true});
}
export async function owner(ctx, logout=false) {
  const token = getCookie(ctx, 'owner');
  check(/^[a-f0-9]{64}$/.test(token),401,'请先登录');
  const digest = await ownerDigest(ctx,token);
  if (logout) {
    await ctx.env.DB.prepare('DELETE FROM owner_sessions WHERE digest=?').bind(digest).run();
    setCookie(ctx, 'owner', '', 0);
    return;
  }
  const session = await ctx.env.DB.prepare('SELECT expires FROM owner_sessions WHERE digest=?').bind(digest).first();
  check(session && session.expires > Date.now(),401,'请重新登录');
}

export async function viewer(ctx, eventId, write) {
  const {env} = ctx;
  const value = getCookie(ctx, 'viewer');
  const [nonce,deadline,sig] = value.split('.');
  let token = nonce;
  if (!/^[a-f0-9]{64}\.\d{13}\.[a-f0-9]{64}$/.test(value) || +deadline<=Date.now() ||
      !equals(sig,await mac(env,`browser:${nonce}:${deadline}`))) {
    check(!write,409,'会话已过期，请刷新页面');
    const lifetime = 365*86400, end = Date.now()+lifetime*1000;
    token = random(32);
    setCookie(ctx, 'viewer', `${token}.${end}.${await mac(env,`browser:${token}:${end}`)}`,lifetime);
  }
  return mac(env,`viewer:${eventId}:${token}`);
}

// Verification grants a short session for one voter in one event. No challenge token is persisted.
export async function challenge(ctx, id) {
  const {env} = ctx;
  if (ctx.local) return;
  check(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET,503,'投票验证服务未配置');
  if (await verified(ctx,id)) return;
  return verifyAnswer(ctx,id);
}

export async function verified(ctx,id) {
  const pass = getCookie(ctx,'verified');
  const [expires, signature] = pass.split('.');
  return /^\d{13}\.[a-f0-9]{64}$/.test(pass) && +expires>Date.now()
      && equals(signature,await mac(ctx.env,`vote:${id}:${expires}`));
}

// A viewer ID is already a server-derived, event-local MAC. A changing IP must not
// reset this budget, and one busy reviewer must not consume another's allowance.
export async function sessionLimit(ctx, id, entry) {
  const binding = entry === undefined ? 'SESSION_RATE' : 'EDIT_RATE';
  check(ctx.env[binding], 503, '限流服务不可用');
  const key = entry === undefined ? id : await mac(ctx.env,`edit:${id}:${entry}`);
  const {success} = await ctx.env[binding].limit({key});
  check(success, 429, '提交较频繁，请在 1 分钟后重试');
}

async function verifyAnswer(ctx,id) {
  const {request,env} = ctx;
  const answer = request.headers.get('X-Turnstile-Token');
  if (!answer) return json({error:'请先通过投票验证',siteKey:env.TURNSTILE_SITE_KEY}, 403);
  check(answer.length<=2048,400,'验证信息无效');
  let result;
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method:'POST', body:new URLSearchParams({secret:env.TURNSTILE_SECRET, response:answer,
        remoteip:request.headers.get('CF-Connecting-IP')}), signal:AbortSignal.timeout(8000)
    });
    if (response.ok) result = await response.json();
  } catch { /* fail closed */ }
  check(result,503,'验证服务不可用，请稍后重试');
  check(result.success === true && result.hostname === ctx.vote.hostname && result.action === 'vote',
    403,'验证失败或已过期，请重新提交');
  const end = Date.now()+900000;
  setCookie(ctx, 'verified', `${end}.${await mac(env,`vote:${id}:${end}`)}`,900);
}
