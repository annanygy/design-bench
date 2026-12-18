import { $, $$, esc, icon, iconButton, logo, notify, phaseText } from './ui.js';
import { home, handleHome, choose } from './home.js';
import { ranking, join, method } from './pages.js';
import { mine, exportCsv } from './personal.js';
import { Studio } from './studio.js';

const context = {slide:0,filter:'all',device:'desktop'};
const pages = {home:'首页',blind:'匿名盲评',ranking:'排行榜',join:'参与测试',method:'评测方法'};
let state, studio, route, generation=0, pending=false;

function verify(sitekey) {
  const dialog=document.createElement('dialog');
  dialog.className='verify';
  dialog.innerHTML='<h2>确认本次投票</h2><div></div><button class="quiet">取消</button>';
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve,reject)=>{
    let widget;
    const timeout=setTimeout(()=>reject(new Error('验证超时，请重试')),120000);
    dialog.onclose=()=>{
      clearTimeout(timeout);
      if(widget!=null) window.turnstile?.remove(widget);
      dialog.remove();
      reject(new Error('本次投票未提交'));
    };
    $('button',dialog).onclick=()=>dialog.close();
    const fail=code=>reject(new Error(/^(300|600)\d{3}$/.test(code)
      ? '未通过人机验证，本次未计票。请手动重试。'
      : '验证失败，本次未计票。请检查网络后重试。'));
    function renderWidget() {
      try {
        widget=window.turnstile.render($('div',dialog),{
          sitekey,action:'vote',callback:resolve,'error-callback':fail,'expired-callback':fail,
          size:innerWidth<380?'compact':'normal'
        });
      } catch {fail();}
    }
    if(window.turnstile) renderWidget();
    else {
      const script=document.createElement('script');
      script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.onload=()=>{if(dialog.open) renderWidget();};
      script.onerror=fail;
      document.head.append(script);
    }
  }).finally(()=>dialog.close());
}
async function api(action='state',data,answer) {
  const event=state?.event?.id || new URLSearchParams(location.search).get('event');
  const query=event?'?event='+encodeURIComponent(event):'';
  const response=await fetch('/api/'+action+query,data?{
    method:'POST',
    headers:{'Content-Type':'application/json','X-DesignBench':'1',...(answer?{'X-Turnstile-Token':answer}:{})},
    body:JSON.stringify(data)
  }:{cache:'no-store'});
  // Rate or quota errors at the edge can be HTML, not JSON. Never auto-replay
  // an unconfirmed ballot or replace the editor and its unsaved text.
  if(response.status===429) throw new Error(data
    ? '提交暂时受限，请保留此页，1 分钟后再试。'
    : '访问暂时受限，请稍后再试。');
  const body=await response.json().catch(()=>null);
  if(!body) throw new Error('服务暂时不可用，请稍后重试。');
  if(response.status===401 && body.invite) {
    if(data) throw new Error('内测会话已过期，请刷新后重新输入邀请码');
    return body;
  }
  if(data && !answer && response.status===403 && body.siteKey) {
    const current=generation;
    const token=await verify(body.siteKey);
    if(current!==generation) throw new Error('页面已切换，未提交投票');
    return api(action,data,token);
  }
  if(!response.ok) throw new Error(body.error || '服务未响应，请刷新重试');
  if(body.online && !body.event) return body;
  body.entries.forEach((entry,i)=>{
    entry.label=String.fromCharCode(65+i);
    entry.demo=body.demo;
    entry.origin=body.displayOrigin;
  });
  return body;
}
function invite() {
  $('#app').innerHTML=`<main class="invite">
    <form id="invite-form">
      ${logo}<h1>设计盲评内测</h1>
      <label for="code">邀请码</label>
      <input id="code" type="password" required maxlength="128" autocomplete="off" spellcheck="false">
      <p role="alert">请填写组织者提供的邀请码。</p>
      <button class="button primary" type="submit">进入评测 ${icon('arrow')}</button>
    </form></main>`;
  const form=$('#invite-form'),input=$('#code'),button=$('button',form);
  form.onsubmit=async e=>{
    e.preventDefault();
    button.disabled=true;
    try {
      const result=await fetch('/api/enter',{method:'POST',
        headers:{'Content-Type':'application/json','X-DesignBench':'1'},
        body:JSON.stringify({code:input.value.trim()})});
      const data=await result.json();
      if(!result.ok || data.ok!==true) throw new Error(data.error || '请重试');
      input.value='';
      await refresh();
    } catch(error) {
      $('p',form).textContent=error.message;
      input.select();
    } finally {
      button.disabled=false;
    }
  };
}
function eventBar() {
  const {event,events}=state;
  if(!event) return '';
  const date=event.deadline?new Date(event.deadline).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'}):'';
  return `<div class="event-bar"><div class="bound">
    <select id="event-picker" aria-label="切换评测活动">${events.map(e=>`<option value="${e.id}" ${e.id===event.id?'selected':''}>${esc(e.title)}</option>`).join('')}</select>
    <span>${phaseText(state)}${date && ['open','paused'].includes(state.phase)?' · 截止 '+date:''}</span>
  </div></div>`;
}
function shell(content) {
  return `<header class="header">
    <div class="bound navline">${logo}
    <nav id="nav" aria-label="主导航">${Object.entries(pages).map(([slug,label])=>`<a href="#${slug}" ${route===slug?'aria-current="page"':''}>${label}</a>`).join('')}</nav>
    <a href="#mine" class="my" ${route==='mine'?'aria-current="page"':''}>${icon('vote',17)}我的结果</a>
    ${iconButton('menu','menu','导航菜单','aria-expanded="false" aria-controls="nav"')}
    </div>
    </header>
    ${state.demo?'<p class="demo-note">演示模式 · 仅含合成样例，停止服务后清除临时评分</p>':''}
    ${eventBar()}<main>${content}</main>
    <footer class="bound"><strong>DesignBench</strong><span>设计盲评实验${state.online?'':' · 本地版'}</span><a href="#method">评测方法</a><a href="#join">参与测试</a></footer>`;
}
function render() {
  $('#notice').classList.remove('visible');
  studio?.destroy();
  studio=null;
  if(state.invite) return invite();
  const [path,arg]=location.hash.slice(1).split('/');
  route=Object.hasOwn(pages,path)||['quick','deep','mine'].includes(path)?path:'home';
  const title=pages[route]||({quick:'快速盲评',deep:'深度盲评',mine:'我的结果'})[route];
  document.title=title+(state.demo?' · 演示':'')+' · DesignBench';
  if(state.online && !state.event) {
    $('#app').innerHTML=shell(route==='join'?join():`<div class="bound doc"><section class="empty">
      <h1>投票暂未开放</h1><p>你可以先下载考题和工具，用自己的模型做同一道题。</p>
      <div class="actions"><a class="button primary" href="/kit.zip" download>${icon('save')} 下载复测工具包</a><a class="button light" href="#join">怎么测试</a></div>
      <button data-action="retry" class="link">刷新投票状态</button>
    </section></div>`);
    return;
  }
  if(state.event) history.replaceState(null,'','?event='+state.event.id+location.hash);
  if(route==='quick' || route==='deep') studio=new Studio(state,route==='quick',arg,submit);
  else {
    const view={home:()=>home(state,context),blind:()=>choose(state),
      ranking:()=>ranking(state,arg==='quick'),mine:()=>mine(state,arg),method:()=>method(state),join};
    $('#app').innerHTML=shell(view[route]());
  }
  window.scrollTo(0,0);
}
async function refresh() {
  const current=++generation;
  try {
    const data=await api();
    if(current!==generation) return;
    state=data;
    render();
  } catch(error) {
    console.error(error);
    if(current===generation) $('#app').innerHTML=`<main class="bound doc">${logo}<section class="empty">
      <h2>载入失败</h2><p>${esc(error.message)}</p><div class="actions"><button data-action="retry" class="button primary">重试</button><a class="button light" href="/">返回首页</a></div></section></main>`;
  }
}
async function submit(action,payload) {
  if(pending) return;
  pending=true;
  const current=++generation;
  const main=$('.studio');
  main.setAttribute('aria-busy','true');
  main.inert=true;
  try {
    const data=await api(action,payload);
    if(current!==generation) return;
    state=data;
    studio.saved(state,action,payload);
  } catch(error) {
    notify(error.message || '提交失败，请重试');
    if(current===generation && /封票|刷新/.test(error.message)) await refresh();
  } finally {
    pending=false;
    main.inert=false;
    main.removeAttribute('aria-busy');
  }
}
function toggleMenu(show) {
  $('#nav')?.classList.toggle('show',show);
  $('[data-action="menu"]')?.setAttribute('aria-expanded',String(show));
}
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-action]');
  const action=button?.dataset.action;
  if(!studio && action!=='menu') toggleMenu(false);
  if(!action) return;
  if(action==='retry') return refresh();
  if(action==='menu') return toggleMenu(!$('#nav').classList.contains('show'));
  if(action==='csv') return exportCsv(state,button.dataset.kind);
  if(action==='copy') {
    try {
      await navigator.clipboard.writeText($('#prompt').textContent);
      notify('指令已复制');
    } catch {
      window.getSelection().selectAllChildren($('#prompt'));
      notify('已选中指令，请手动复制');
    }
    return;
  }
  if(studio) studio.action(action,button);
  else if(route==='home') handleHome(action,button,state,context);
});
document.addEventListener('change',e=>{
  if(e.target.id==='event-picker') location.assign('/?event='+encodeURIComponent(e.target.value));
  if(e.target.matches('select[data-pane]')) studio?.swap(e.target);
});
document.addEventListener('input',e=>{
  if(e.target.id==='memo') studio?.action('memo');
});
window.addEventListener('message',e=>{
  if(studio && e.data?.type==='review-escape' && $$('.viewport iframe').some(f=>f.contentWindow===e.source)) studio.escape();
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape') {toggleMenu(false);studio?.escape();return;}
  if(!studio || pending || studio.quick || e.metaKey || e.altKey || e.ctrlKey ||
    e.target.matches('textarea,input,select') || $('.drawer-in')) return;
  if(['ArrowLeft','ArrowRight'].includes(e.key)) {
    e.preventDefault();
    studio.action(e.key==='ArrowLeft'?'prev':'next');
  }
});
window.addEventListener('hashchange',refresh);
refresh();
