// The second workers.dev hostname holds no database, KV, owner or signing credentials.
// The review service revalidates every signed path and the current moderation state.
// Apply this guard at the first hop only. Never forward the visitor's address or
// rely on CF-Connecting-IP surviving a service binding.
export async function exhibitLimit(request,env) {
  const headers={'Cache-Control':'no-store','Retry-After':'60'};
  try {
    const source=request.headers.get('CF-Connecting-IP') || 'unknown';
    const material=new TextEncoder().encode('media:'+Math.floor(Date.now()/86400000)+':'+source);
    const digest=await crypto.subtle.digest('SHA-256',material);
    const key=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    const {success}=await env.EXHIBIT_RATE.limit({key});
    return success ? null : new Response(null,{status:429,headers});
  } catch {
    return new Response(null,{status:503,headers});
  }
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(url.origin!==env.DISPLAY_ORIGIN || !['GET','HEAD'].includes(request.method) ||
       !/^\/(preview|review)\//.test(url.pathname)) {
      return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
    }
    const blocked=await exhibitLimit(request,env);
    if (blocked) return blocked;
    const headers=new Headers();
    if(request.headers.has('Range')) headers.set('Range',request.headers.get('Range'));
    return env.REVIEWS.fetch(new Request(url,{method:request.method,headers,redirect:'manual'}));
  }
};
