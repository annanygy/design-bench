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

export async function readRange(kv,key,start,length) {
  const end=start+length;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) ||
      start<0 || length<1 || end>LIMIT) throw new RangeError('Invalid archive range');
  const result=new Uint8Array(length);
  for (let pos=start; pos<end;) {
    const index=Math.floor(pos/CHUNK);
    const offset=pos%CHUNK, count=Math.min(CHUNK-offset,end-pos);
    const block=await kv.get(part(key,index),'arrayBuffer');
    // A new key may still be propagating. Never serve a partial or padded file.
    if (!block || block.byteLength<offset+count) return null;
    result.set(new Uint8Array(block,offset,count),pos-start);
    pos+=count;
  }
  return result;
}
