import { $, icon, iconButton, cover, deviceControl, nextId, phaseText, gradeCount } from './ui.js';

const pad = num => String(num).padStart(2,'0');
function spotlight(entries, index) {
  const n = entries.length;
  const active = entries[index];
  return `<div class="deck">
    <img aria-hidden="true" src="${cover(entries[(index+n-1)%n])}" alt="">
    <img aria-hidden="true" src="${cover(entries[(index+1)%n])}" alt="">
    <a href="#deep/${active.id}" aria-label="体验作品 ${active.label}"><img src="${cover(active)}" alt="作品 ${active.label} 桌面首屏" fetchpriority="high"></a>
  </div>
  <div class="browse">
    ${iconButton('prev-slide','prev','上一张')}
    <span aria-live="polite">${pad(index+1)} <span>/</span> ${pad(n)}</span>
    ${iconButton('next-slide','next','下一张')}
  </div>`;
}

export function home(state, ctx) {
  const entries = state.entries, open = state.phase==='open';
  const rated = gradeCount(state);
  const deep = nextId(state);
  const done = rated === entries.length;
  return `<section class="hero">
    <div class="bound lead">
      <div class="pitch">
        <div class="edition"><span>${icon('phones',17)} ${state.demo?'演示':state.online?'盲评':'第 01 期'}</span><i></i>高端耳机官网</div>
        <h1>你愿意为哪款耳机<br>花 <span>3,299</span> 元？</h1>
        <p>${state.demo?'用同一版式的不同配色体验盲评。<br>可试用双稿对照、长图和个人结果导出。':`同一道考题，${entries.length} 份 AI 设计。<br>先体验真实网页，再揭晓每份设计背后的方法。`}</p>
        <div class="actions">
        ${state.phase==='paused'?'<button class="button primary" data-action="retry">刷新投票状态</button>':
          open && state.pair ? `<a class="button primary" href="#quick">${icon('quick',20)}${state.quickCount?'继续快评':'快速盲评'}</a>` :
          `<a class="button primary" href="#${open?'mine/quick':'ranking'}">${open?'快评结果':'查看评测榜'} ${icon('arrow')}</a>`}
        <a class="button light" href="#deep/${deep}">${icon('sliders',20)}${open?(done?'回看评分':rated?'继续深评':'深度盲评'):'浏览作品'}</a>
        </div>
      </div>
      <div id="spotlight" role="group" aria-label="作品轮播">${spotlight(entries,ctx.slide)}</div>
    </div>
  </section>
  <section class="bound shelf" id="works">${shelf(state,ctx)}</section>`;
}
function shelf(state,ctx) {
  const rated = gradeCount(state), n = state.entries.length;
  const entries = state.entries.filter(e => ctx.filter==='all' || Boolean(state.ratings[e.id])===(ctx.filter==='rated'));
  return `<div class="shelf-head">
    <h2>本期作品 <small>${n}</small></h2>
    <div class="filters" role="group" aria-label="筛选作品">
      ${[['all','全部'],['unrated','待评 '+(n-rated)],['rated','已评 '+rated]].map(([key,label])=>`<button data-action="filter" data-value="${key}" aria-pressed="${ctx.filter===key}">${label}</button>`).join('')}
    </div>
    ${deviceControl(ctx.device)}
  </div>
  <div class="gallery ${ctx.device}">
    ${entries.map((e,i)=>`<a class="exhibit" href="#deep/${e.id}">
        <img src="${cover(e,ctx.device)}" loading="${i<4?'eager':'lazy'}" alt="作品 ${e.label} 首页">
        <div><strong>作品 ${e.label}</strong>${state.ratings[e.id]?`<span class="my-points">${state.ratings[e.id].score} / 20</span>`:`<span>${e.chapters.length} 个章节</span>`}${icon('up',17)}</div>
      </a>`).join('')}
  </div>
  ${entries.length?'':`<section class="empty"><h3>${ctx.filter==='rated'?'还没有提交过深度评分':'已完成全部深度评分'}</h3>
    <a class="button light" href="#${rated?'mine/deep':'deep'}">${rated?'查看深评结果':'进入深度盲评'}</a></section>`}`;
}
export function handleHome(action, button, state, ctx) {
  if (action.endsWith('-slide')) {
    const n=state.entries.length;
    ctx.slide = (ctx.slide + (action==='next-slide'?1:-1) + n)%n;
    $('#spotlight').innerHTML=spotlight(state.entries,ctx.slide);
  } else if (['filter','mobile','desktop'].includes(action)) {
    if (action==='filter') ctx.filter=button.dataset.value;
    else ctx.device=action;
    $('#works').innerHTML=shelf(state,ctx);
  } else return;
  $(`[data-action="${action}"]${action==='filter'? '[aria-pressed="true"]' : ''}`)?.focus({preventScroll:true});
}
export function choose(state) {
  const n=state.entries.length, count = gradeCount(state);
  return `<div class="bound doc">
    <div class="intro"><p>${state.demo?'演示样例':state.online?'设计盲评':'第 01 期'}　／　高端耳机官网　·　${phaseText(state)}</p>
    <h1>选择盲评方式</h1><p>任选一种就能查看和导出个人结果。作品编号在这个浏览器里保持不变。</p></div>
    <section class="choose">
    ${[true,false].map(quick => {
      const pair=(quick && state.pair ? state.pair.map(id=>state.entries.find(e=>e.id===id)):state.entries);
      const entry=state.entries.find(e=>e.id===nextId(state));
      const label=quick?(state.phase==='paused'?'快评已暂停':state.phase!=='open'?'投票已结束':!state.pair?'全部组合已看完':state.quickCount?'继续快评':'开始快评'):(state.phase!=='open'?'浏览作品':count?'继续深评':'开始深评');
      const url=quick?'quick':'deep/'+entry.id;
      return `<article>
      <a class="choose-images" href="#${url}">${(quick?pair.slice(0,2):[entry]).map(e=>`<img src="${cover(e)}" alt="作品 ${e.label}">`).join('')}</a>
      <h2>${quick?'快速盲评':'深度盲评'}</h2>
      <p>${quick?'每次随机对比两份官网，选出更喜欢的一份。可以随时停下，已投的组合不会重复。':'逐份浏览作品。可以直接给出 0–20 分，也可以分四项打分并写下评语。'}</p>
      <div class="actions"><a class="button ${quick?'primary':'light'}" href="#${url}">${label} ${icon('arrow')}</a><span>${quick?'已投 '+state.quickCount+' 组':'已评 '+count+' / '+n+' 份'}</span>
      <a class="link" href="#mine/${quick?'quick':'deep'}">${quick?'快评':'深评'}结果与导出 ${icon('next',15)}</a></div>
      </article>`;
    }).join('')}</section>
    <p class="footnote">${state.demo?'样例仅演示评审流程，不含试听与购买交互。':'品牌、产品与交易均为虚构。试听用于演示交互，不能反映真实音质或降噪性能。'}<a href="#method">了解评测方法</a></p>
  </div>`;
}
