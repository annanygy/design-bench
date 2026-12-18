// D1 owns the private archive ID, member offsets and approval state. KV stores
// immutable binary chunks. Changing the chunk size requires a new key prefix.
export const LIMIT = 24 * 1024 * 1024;
export const CHUNK = 2 * 1024 * 1024;
const part = (key,index) => `v1/${key}/${index}`;

export async function discardArchive(kv,keys) {
  // A failed write can still have reached KV. These keys must never be reused.
  const results=await Promise.allSettled(keys.map(async key=>kv.delete(key)));
  if (results.some(result=>result.status==='rejected')) console.error('Incomplete KV archive cleanup');
}

export async function storeArchive(kv,key,bytes) {
  if (!bytes.length || bytes.length>LIMIT) throw new RangeError('Invalid archive size');
  const keys=[];
  try {
    for (let start=0; start<bytes.length; start+=CHUNK) {
      const name=part(key,keys.length);
      keys.push(name);
      const chunk=bytes.subarray(start,start+CHUNK);
      await kv.put(name,chunk.buffer.slice(chunk.byteOffset,chunk.byteOffset+chunk.byteLength));
    }
    return keys;
  } catch {
    await discardArchive(kv,keys);
    throw Object.assign(new Error('展示包写入失败，请检查 KV 免费额度后重试'),{status:503});
  }
}

// A private named cache, never caches.default. Only cache bytes belonging to one
// approved file, clipped at the same boundaries as KV. Even a one-byte Range
// request fetches at most the KV blocks it needed before. Immutable archive IDs
// invalidate old bytes without caching the D1 visibility decision or URL tokens.
export async function memberCache(ctx,origin,key,start,size) {
  if (!ctx?.waitUntil || !globalThis.caches?.open) return null;
  try {
    const cache=await caches.open('designbench-members-v1');
    const material=new TextEncoder().encode(JSON.stringify([key,start,size]));
    const digest=await crypto.subtle.digest('SHA-256',material);
    const id=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    return {cache,ctx,start,end:start+size,base:origin+'/.member-cache/'+id+'/'};
  } catch {
    return null; // Cache support is optional; KV remains authoritative.
  }
}

async function segment(kv,key,index,member) {
  const blockStart=index*CHUNK;
  const from=member ? Math.max(0,member.start-blockStart) : 0;
  const to=member ? Math.min(CHUNK,member.end-blockStart) : CHUNK;
  const url=member && member.base+index;
  if (member) {
    try {
      const hit=await member.cache.match(url);
      if (hit?.status===200) {
        const bytes=new Uint8Array(await hit.arrayBuffer());
        if (bytes.length===to-from) return {bytes,from};
      }
    } catch { /* cache errors should not interrupt a vote */ }
  }
  const block=await kv.get(part(key,index),'arrayBuffer');
  if (!block || (member && block.byteLength<to)) return null;
  const bytes=new Uint8Array(block).subarray(from,to);
  if (member) {
    const store=async()=>{
      const response=new Response(bytes,{headers:{
        'Cache-Control':'public, max-age=1800','Content-Type':'application/octet-stream'
      }});
      await member.cache.put(url,response);
    };
    member.ctx.waitUntil(store().catch(()=>{}));
  }
  return {bytes,from};
}

export async function readRange(kv,key,start,length,member=null) {
  const end=start+length;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) ||
      start<0 || length<1 || end>LIMIT || (member && (start<member.start || end>member.end)))
    throw new RangeError('Invalid archive range');
  const result=new Uint8Array(length);
  for (let pos=start; pos<end;) {
    const index=Math.floor(pos/CHUNK);
    const offset=pos%CHUNK, count=Math.min(CHUNK-offset,end-pos);
    const block=await segment(kv,key,index,member);
    // A new key may still be propagating. Never serve a partial or padded file.
    if (!block || block.bytes.length<offset-block.from+count) return null;
    result.set(block.bytes.subarray(offset-block.from,offset-block.from+count),pos-start);
    pos+=count;
  }
  return result;
}
