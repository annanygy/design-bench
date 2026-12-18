// The second workers.dev hostname holds no database, KV, owner or signing credentials.
// The review service revalidates every signed path and the current moderation state.
export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(url.origin!==env.DISPLAY_ORIGIN || !['GET','HEAD'].includes(request.method) ||
       !/^\/(preview|review)\//.test(url.pathname)) {
      return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
    }
    const headers=new Headers();
    if(request.headers.has('Range')) headers.set('Range',request.headers.get('Range'));
    return env.REVIEWS.fetch(new Request(url,{method:request.method,headers,redirect:'manual'}));
  }
};
