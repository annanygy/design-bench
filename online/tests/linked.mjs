import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {randomBytes} from 'node:crypto';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {upload,reviewBase,previewUrl} from '../exhibits.js';

// Run from online/ after npm run check:bundle. No external accounts or existing D1 state.
function sample() {
  const dir=mkdtempSync(join(tmpdir(),'bench-link-'));
  try {
    execFileSync('python3',['-B','prepare.py','--demo','--out',dir]);
    return readFileSync(join(dir,'demo-1.zip'));
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
}

const key=()=>randomBytes(32).toString('hex');
const bindings={ACCESS_MODE:'invite',DISPLAY_GATEWAY:'1',OWNER_KEY_HASH:key(),INVITE_KEY_HASH:key(),SIGNING_KEY:key(),
  VOTE_ORIGIN:'https://vote.example.org',DISPLAY_ORIGIN:'https://show.example.net'};
const mf=new Miniflare(convertV4MiniflareOptions({cf:false,ip:'127.0.0.1',workers:[
 {name:'gateway',modules:true,scriptPath:'gateway.js',compatibilityDate:'2026-05-01',
  ratelimits:{EXHIBIT_RATE:{namespace_id:'44500',simple:{limit:1200,period:60}}},
  bindings:{DISPLAY_ORIGIN:bindings.DISPLAY_ORIGIN},serviceBindings:{REVIEWS:'main'}},
 {name:'main',modules:true,scriptPath:'.build/worker.js',compatibilityDate:'2026-05-01',
  bindings,d1Databases:['DB'],kvNamespaces:['FILES']}]}));
try{
 const DB=await mf.getD1Database('DB','main'),FILES=await mf.getKVNamespace('FILES','main');
 const env={...bindings,DB,FILES};
 const proxy=await mf.getWorker('gateway');
 const unit=await mf.getWorker('main');
 const sql=['0001_core','0002_packages','0003_sessions','0004_pause'].map(n=>readFileSync('migrations/'+n+'.sql','utf8')).join('\n').replace(/--.*$/gm,'').split(';').filter(s=>s.trim());
 await DB.batch(sql.map(s=>DB.prepare(s)));
 await DB.prepare("INSERT INTO events (id,title,created) VALUES ('test','test',1)").run();
 const form=new FormData();
 form.set('name','trial'); form.set('parts','[2,2,2,2]');
 form.set('file',new File([sample()],'demo.zip'));
 const {id}=await upload(env,{id:'test',phase:'draft'},form);
 const link=await reviewBase(env,id)+'index.html';
 const preview=await previewUrl(env,id);
 const call=async(url,init)=>proxy.fetch(url,{...init,headers:{'CF-Connecting-IP':'192.0.2.1',...init?.headers}});
 assert.equal((await call(preview)).status,200);
 assert.equal((await call(link)).status,404);
 await DB.batch([DB.prepare("UPDATE entries SET status='approved'"),DB.prepare("UPDATE events SET phase='open'")]);
 const ready=await call(link);
 assert.equal(ready.status,200);
 const html=new Uint8Array(await ready.arrayBuffer());
 assert.match(new TextDecoder().decode(html),/data-chapter/);
 // Remove only the synthetic archive in this disposable Miniflare instance.
 // Once waitUntil completes, the range can only succeed via our named cache.
 const sampleKeys=(await FILES.list()).keys;
 assert.equal(sampleKeys.length,1);
 await FILES.delete(sampleKeys[0].name);
 let slice;
 for(let retry=0;retry<20;retry++){
   slice=await call(link,{headers:{Range:'bytes=0-11'}});
   if(slice.status!==503)break;
   await new Promise(resolve=>setTimeout(resolve,50));
 }
 assert.equal(slice.status,206);
 assert.deepEqual(new Uint8Array(await slice.arrayBuffer()),html.slice(0,12));
 await DB.prepare("UPDATE entries SET status='rejected'").run();
 assert.equal((await call(link)).status,404);
 for(const path of ['/exhibits/'+id+'/index.html','/admin/','/api/admin/events','/api/state','/'])assert.equal((await call(bindings.DISPLAY_ORIGIN+path)).status,404);
 assert.equal((await unit.fetch(bindings.VOTE_ORIGIN+'/api/state')).status,401);
 console.log('Two linked Workers: owner preview, draft denial, signed exhibit, cached byte ranges, revocation and anonymous denial passed');
} finally{await mf.dispose()}
