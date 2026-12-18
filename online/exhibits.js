// Only the organizer's offline preparer runs exhibit code or decompresses ZIPs.
// Workers accept a narrow ZIP_STORED profile and serve individual member ranges.
import {LIMIT,storeArchive,discardArchive,readRange,memberCache} from './kv.js';
import {exhibitLimit} from './gateway.js';
const TTL = 10 * 60 * 1000;
const REVIEW_TTL = 60 * 60 * 1000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal:true});
const types = {
  html:'text/html; charset=utf-8', css:'text/css; charset=utf-8',
  js:'text/javascript; charset=utf-8', mjs:'text/javascript; charset=utf-8',
  svg:'image/svg+xml', jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png',
  webp:'image/webp', avif:'image/avif', gif:'image/gif', ico:'image/x-icon',
  woff:'font/woff', woff2:'font/woff2', otf:'font/otf', ttf:'font/ttf',
  mp3:'audio/mpeg', ogg:'audio/ogg', wav:'audio/wav', m4a:'audio/mp4',
  mp4:'video/mp4', webm:'video/webm',
};
const hex = buffer => [...new Uint8Array(buffer)].map(x=>x.toString(16).padStart(2,'0')).join('');
const identity = /(?:^|[^a-z0-9])(?:openai|openclaw|codex|claude|chatgpt|gpt|gemini|deepseek|qwen|kimi|glm|frontend-design|skill|design-taste-frontend|ui-ux-pro-max)(?![a-z0-9])|无技能|匿名编号|初评|<meta\s+name=["']author["']/i;
const sensitive = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{18,}|\bBearer\s+\S{12,}|\b(?:api[_-]?key|access[_-]?token|secret[_-]?key|password)["']?\s*[:=]\s*\S+|\/(?:Users|home|private\/tmp|var\/folders|tmp)\/|[a-z]:[\\/]+Users[\\/]/i;

function check(ok, message='展示包无效，请使用 online/prepare.py 重新生成', status=400) {
  if (!ok) throw Object.assign(new Error(message), {status});
}

function contentType(name) {
  if (name === 'index.html' || name === 'preview.html') return types.html;
  if (/(?:^|\/)(?:[\w.-]*[-_.])?(?:license|licence|ofl|notice)(?:\.txt)?$/i.test(name))
    return 'text/plain; charset=utf-8';
  const ext = name.split('.').pop().toLowerCase();
  return name.includes('.') && ext !== 'html' && Object.hasOwn(types, ext) ? types[ext] : null;
}

function validName(name) {
  const segments = name.split('/');
  return segments.length <= 12 && encoder.encode(name).length <= 240 &&
    segments.every(s=>/^[\p{L}\p{N}_@+-][\p{L}\p{N}_@+. -]*$/u.test(s) &&
      !/[ .]$/.test(s) && !/^(?:private|results|identity|run)$/i.test(s)) &&
    !identity.test(name);
}

// Cross-check the local headers against a contiguous central directory. No
// comments, extra fields, encrypted data, descriptors, ZIP64 or directory entries.
function readIndex(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = at => view.getUint16(at, true);
  const u32 = at => view.getUint32(at, true);
  const end = data.length - 22;
  check(end >= 0 && u32(end)===0x06054b50 && u32(end+4)===0 && !u16(end+20));
  const count = u16(end+10), directory = u32(end+16);
  check(count > 0 && count <= 564 && count === u16(end+8) && directory+u32(end+12)===end);
  const files = Object.create(null), seen = new Set();
  let offset=0, central=directory, manifest, digestEnd;
  for (let i=0; i<count; i++) {
    check(central+46<=end && u32(central)===0x02014b50 && !u32(central+30) &&
      !u16(central+34) && (u32(central+38)>>>28)===0 && u32(central+42)===offset);
    const size=u32(central+20), n=u16(central+28), flags=u16(central+8);
    check(central+46+n<=end && n>0 && n<=240 && size>0 && size===u32(central+24) &&
      !(flags & ~0x800) && !u16(central+10));
    const start=offset+30+n;
    check(start+size<=directory && u32(offset)===0x04034b50 && u16(offset+6)===flags &&
      !u16(offset+8) && u32(offset+14)===u32(central+16) && u32(offset+18)===size &&
      u32(offset+22)===size && u16(offset+26)===n && !u16(offset+28));
    const name=decoder.decode(data.subarray(offset+30,start));
    check(name===decoder.decode(data.subarray(central+46,central+46+n)) &&
      validName(name) && !seen.has(name.toLowerCase()), '展示包包含无效路径、身份线索或重名文件');
    seen.add(name.toLowerCase());
    if (i===count-1) {
      check(name==='manifest.json' && size<=8192);
      manifest=JSON.parse(decoder.decode(data.subarray(start,start+size)));
      digestEnd=offset;
    } else {
      const mime=contentType(name);
      check(mime, '仅允许单页静态作品、图片、音视频、字体及许可声明');
      if (mime.startsWith('text/') || mime===types.svg) {
        const text=decoder.decode(data.subarray(start,start+size));
        check(!identity.test(text) && !sensitive.test(text), '展品中检测到身份或私有资料线索');
      }
      files[name]=[start,size];
    }
    offset=start+size;
    central+=46+n;
  }
  check(central===end && offset===directory && files['index.html'] && files['preview.html']);
  return {files,manifest,digestEnd};
}

async function inspect(data) {
  const {files, manifest, digestEnd}=readIndex(data);
  const sha=await crypto.subtle.digest('SHA-256',data.subarray(0,digestEnd));
  check(manifest?.schema===1 && manifest.sha256===hex(sha), '展示包校验失败');
  const {ext,layouts}=manifest;
  check(['jpg','svg'].includes(ext) && Array.isArray(layouts) && layouts.length===2);
  const count=layouts[0]?.chapters?.length;
  check(count>=4 && count<=30);
  const checks=[['d',1280,800],['m',390,844]].map(([prefix,w,h],i)=>{
    const {width,height,viewport,chapters}=layouts[i];
    check(width===w && Number.isInteger(height) && height>=h && height<=32000 &&
      Array.isArray(viewport) && viewport[0]===w && viewport[1]===h && Array.isArray(chapters) &&
      chapters.length===count && chapters.every((v,j)=>Number.isInteger(v) && v>=0 &&
        v<height && (!j || v>chapters[j-1]) && files[prefix+j+'.'+ext]) && files[prefix+'-full.'+ext],
      '长图、章节或截图数据不匹配');
    return {width,height,viewport:[w,h],chapters};
  });
  const chapters=Array.from({length:count},(_,i)=>'第 '+(i+1)+' 章');
  return {files,chapters,layouts:checks,ext};
}

export async function upload(env,event,form) {
  check(event.phase==='draft','仅草稿活动可以上传作品',409);
  const allowed=['file','name','parts','memo','baseline'];
  for (const key of form.keys()) check(allowed.includes(key) && form.getAll(key).length===1, '上传字段重复或未知');
  const file=form.get('file'), name=form.get('name'), memo=form.get('memo')??'', baseline=form.get('baseline')??'0';
  check(file && typeof file.arrayBuffer==='function' && file.size>0 && file.size<=LIMIT, '请选择不超过 24 MiB 的展示包');
  check(typeof name==='string' && name.trim() && name.length<=120 && typeof memo==='string' &&
    memo.length<=500 && !/[\0]/.test(name+memo) && ['0','1'].includes(baseline), '请核对作品身份、初评和基线设置');
  let parts;
  try { parts=JSON.parse(form.get('parts')); } catch { check(false, '请填写四项初评'); }
  check(Array.isArray(parts) && parts.length===4 && parts.every(v=>Number.isInteger(v)&&v>=0&&v<=5),
    '初评须为四个 0 至 5 的整数');
  const data=new Uint8Array(await file.arrayBuffer());
  let report;
  try { report=await inspect(data); }
  catch (e) { if (e.status===400) throw e; check(false); }

  const {files,chapters,layouts,ext}=report;
  const id=hex(crypto.getRandomValues(new Uint8Array(6)));
  const key='entries/'+crypto.randomUUID()+'.zip';
  // Each attempt writes to fresh keys. Publish the D1 index only after all writes.
  const keys=await storeArchive(env.FILES,key,data);
  try {
    const [entry]=await env.DB.batch([
      env.DB.prepare(`INSERT INTO entries
        (id,event_id,name,status,chapters,layouts,ext,parts,memo,baseline,created)
        SELECT ?,id,?,'pending',?,?,?,?,?,?,? FROM events
        WHERE id=? AND phase='draft' AND (SELECT count(*) FROM entries WHERE event_id=events.id)<20`)
        .bind(id,name.trim(),JSON.stringify(chapters),JSON.stringify(layouts),ext,
          JSON.stringify(parts),memo,Number(baseline),Date.now(),event.id),
      env.DB.prepare(`INSERT INTO packages(entry_id,object_key,files)
        SELECT id,?,? FROM entries WHERE id=? AND event_id=?`)
        .bind(key,JSON.stringify(files),id,event.id)
    ]);
    check(entry.meta.changes===1,'活动已开启或已达 20 份作品上限',409);
  } catch (e) {
    // A lost D1 response does not prove rollback. Never delete a referenced object.
    const saved=await env.DB.prepare('SELECT entry_id FROM packages WHERE object_key=?').bind(key).first();
    if (saved?.entry_id===id) return {id};
    if (!saved) await discardArchive(env.FILES,keys);
    throw e;
  }
  return {id};
}

async function sign(env,id,expires,kind) {
  check(typeof env.SIGNING_KEY==='string' && env.SIGNING_KEY.length>=32,'预览签名未配置',503);
  const key=await crypto.subtle.importKey('raw',encoder.encode(env.SIGNING_KEY),
    {name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  const scope=kind==='review'?'review:'+env.INVITE_KEY_HASH:'preview';
  return {key,message:encoder.encode('exhibit-'+scope+':'+id+':'+expires)};
}

async function signedBase(env,id,kind) {
  const expires=Date.now()+(kind==='preview'?TTL:REVIEW_TTL);
  const {key,message}=await sign(env,id,expires,kind);
  const mac=hex(await crypto.subtle.sign('HMAC',key,message));
  return `${env.DISPLAY_ORIGIN}/${kind}/${expires}.${mac}/${id}/`;
}

export async function previewUrl(env,id) {
  return await signedBase(env,id,'preview')+'preview.html';
}

export const reviewBase=(env,id)=>signedBase(env,id,'review');

async function authorize(env,id,expires,mac,kind) {
  const now=Date.now();
  if (+expires<=now || +expires>now+(kind==='preview'?TTL:REVIEW_TTL)) return false;
  const {key,message}=await sign(env,id,expires,kind);
  const bytes=Uint8Array.from(mac.match(/../g),s=>parseInt(s,16));
  return crypto.subtle.verify('HMAC',key,bytes,message);
}

function range(header,size) {
  if (!header) return {offset:0,length:size};
  const m=/^bytes=(\d{0,12})-(\d{0,12})$/.exec(header);
  if (!m || (!m[1] && !m[2])) return null;
  const offset=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
  const last=m[1] && m[2]?Math.min(size-1,Number(m[2])):size-1;
  return offset<=last ? {offset,length:last-offset+1} : null;
}

function missing() {
  return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
}

export async function display(request,env,executionCtx) {
  if (!['GET','HEAD'].includes(request.method)) return missing();
  const url=new URL(request.url);
  if (url.origin!==env.DISPLAY_ORIGIN || url.origin===env.VOTE_ORIGIN) return missing();
  const path=/^\/(exhibits|(preview|review)\/(\d{13})\.([0-9a-f]{64}))\/([0-9a-f]{12})\/(.+)$/.exec(url.pathname);
  if (!path) return missing();
  const [,prefix,kind,expires,mac,id,encodedName]=path;
  if (kind!=='preview' && (env.ACCESS_MODE==='invite') !== (kind==='review')) return missing();
  let name;
  try { name=decodeURIComponent(encodedName); } catch { return missing(); }
  if (!validName(name) || !contentType(name)) return missing();
  if (env.DISPLAY_GATEWAY!=='1') {
    const blocked=await exhibitLimit(request,env);
    if (blocked) return blocked;
  }
  const preview=kind==='preview';
  if (kind && !await authorize(env,id,expires,mac,kind)) return missing();

  const item=await env.DB.prepare(`SELECT p.object_key, json_extract(p.files,?) AS member
    FROM packages p JOIN entries e ON e.id=p.entry_id JOIN events a ON a.id=e.event_id
    WHERE e.id=? AND (?=1 OR (e.status='approved' AND a.phase IN ('open','closed','revealed')))`)
    .bind('$."'+name+'"',id,Number(preview)).first();
  if (!item?.member) return missing();
  const [start,size]=JSON.parse(item.member);
  const requested=request.headers.get('Range');
  const selected=range(requested,size);
  if (!selected) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
  const {offset,length}=selected;
  const base=`${env.DISPLAY_ORIGIN}/${prefix}/${id}/`;
  const policy=`sandbox allow-scripts; default-src 'none'; frame-ancestors ${env.VOTE_ORIGIN}; `+
    `form-action 'none'; base-uri 'none'; script-src ${base} 'unsafe-inline'; style-src ${base} 'unsafe-inline'; `+
    `font-src ${base} data:; img-src ${base} data: blob:; media-src ${base} data: blob:`;
  const headers=new Headers({
    'Content-Type':contentType(name),'Content-Length':String(length),'Accept-Ranges':'bytes',
    'Cache-Control':'private, no-store',
    'X-Robots-Tag':'noindex, nofollow',
    'Content-Security-Policy':policy,'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
    'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()',
    'Access-Control-Allow-Origin':'*','Cross-Origin-Resource-Policy':'cross-origin'
  });
  if (requested) headers.set('Content-Range',`bytes ${offset}-${offset+length-1}/${size}`);
  const response={status:requested?206:200,headers};
  if (request.method==='HEAD') return new Response(null,response);
  try {
    // Recheck both authorization and D1 before any cache lookup. Owner-only
    // previews never enter this cache. The current CSP is always rebuilt above.
    const cache=preview ? null : await memberCache(executionCtx,env.DISPLAY_ORIGIN,item.object_key,start,size);
    const bytes=await readRange(env.FILES,item.object_key,start+offset,length,cache);
    if (bytes) return new Response(bytes,response);
  } catch {
    console.error('KV exhibit read failed');
  }
  return new Response(null,{status:503,headers:{'Cache-Control':'no-store','Retry-After':'60'}});
}
