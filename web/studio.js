import { $, $$, icon, iconButton, logo, esc, gradeCount, nextId, deviceControl, cover, entryUrl, notify, csvButton } from './ui.js';
import { Editor } from './rating.js';
import { longPreview, mountLong } from './long-view.js';

const external = e => `<a href="${entryUrl(e)}" class="icon-btn" target="_blank" rel="noopener noreferrer" title="在新窗口打开作品 ${e.label}" aria-label="在新窗口打开作品 ${e.label}">${icon('up')}</a>`;
const artwork = e => `作品 ${e.label}`;
function options(entries, selected) {
  return entries.map(e=>`<option value="${e.id}" ${e.id===selected.id?'selected':''}>${artwork(e)}</option>`).join('');
}
function adjustFrame(el) {
  const frame=$('iframe',el);
  if (!frame || !el.clientWidth || !el.clientHeight) return;
  const mobile=el.dataset.device==='mobile';
  const w=mobile?390:1280, h=mobile?844:800;
  const scale=Math.min(el.clientWidth/w,el.clientHeight/h);
  frame.style.width=w+'px';
  frame.style.height=Math.floor(el.clientHeight/scale)+'px';
  frame.style.transform=`translateX(-50%) scale(${scale})`;
}
function preview(e,device,view) {
  if(view==='grid') return `<div class="chapters ${device}">${e.chapters.map((title,i)=>
    `<button data-action="jump" data-id="${e.id}" data-number="${i}">
      <img loading="lazy" src="${cover(e,device,i)}" alt=""><span>${i+1}　${esc(title)} ${icon('up',14)}</span>
    </button>`).join('')}</div>`;
  if(view==='long') return longPreview(e,device);
  return `<div class="viewport" data-device="${device}"><iframe title="${artwork(e)} 互动预览" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${entryUrl(e,'preview.html')}"></iframe></div>`;
}
export class Studio {
  constructor(state, quick, id, submit) {
    this.state=state;
    this.quick=quick;
    this.submit=submit;
    this.entries=state.entries;
    this.device=innerWidth<720?'mobile':'desktop';
    this.view='live';
    this.dual=quick;
    this.expanded=false;
    this.focused=null;
    this.index=this.entries.findIndex(e=>e.id===(id||nextId(state)));
    if(this.index<0) this.index=0;
    this.selected=this.entries[this.index];
    this.other=this.neighbor(1);
    this.longPositions=new Map();
    this.longFit=new WeakMap();
    this.observer=new ResizeObserver(items=>items.forEach(({target})=>{
      const fit=this.longFit.get(target);
      if(fit) fit();
      else adjustFrame(target);
    }));
    if(quick) {
      this.pair=(state.pair||[]).map(key=>this.find(key));
      this.selected=this.pair[0];
    }
    this.render();
  }
  destroy() { this.observer.disconnect(); }
  neighbor(step) {return this.entries[(this.index+step+this.entries.length)%this.entries.length];}
  find(id) {return this.entries.find(e=>e.id===id);}
  history() {
    if(!this.quick) history.replaceState(null,'','#deep/'+this.selected.id);
  }
  choose(e) {
    if(!e || this.quick) return;
    if(this.dual) {
      if(!this.pair.includes(e)) this.pair[this.pair.indexOf(this.selected)]=e;
      this.other=this.pair.find(x=>x!==e);
    }
    this.selected=e;
    this.index=this.entries.indexOf(e);
    if(this.other===e) this.other=this.neighbor(1);
    this.history();
    this.render();
  }
  render() {
    this.observer.disconnect();
    const {quick,state,entries,selected,dual}=this;
    if(quick && !selected) {
      const paused=state.phase==='paused';
      $('#app').innerHTML=`<div class="bound doc">${logo}<section class="locked">
        ${icon(paused?'lock':'tick',32)}<h1>${paused?'投票已暂停':state.phase==='open'?'已看完本期所有组合':'本期快评已结束'}</h1>
        <p>你投了 ${state.quickCount} 组，跳过 ${state.skipped} 组。</p>
        ${paused?'<div class="actions"><button class="button light" data-action="retry">刷新投票状态</button><a href="#deep" class="link">浏览作品</a></div>':''}
        <div class="actions"><a class="button primary" href="#mine/quick">快评结果</a>${state.quickHistory?.length?csvButton('quick'):''}</div></section></div>`;
      return;
    }
    if(!quick) {
      this.editor=new Editor(state,selected);
      this.history();
    }
    const count=gradeCount(state);
    const title=quick?'快速盲评':'深度盲评';
    const info=quick?`已投 ${state.quickCount} 组`:`${count} / ${entries.length} 已评`;
    $('#app').innerHTML=`<main class="studio ${quick?'quick':'deep'} ${dual?'dual':''} ${this.expanded?'expanded':''}">
      <header class="studio-top">
        ${logo}<a class="exit" href="#home" aria-label="返回首页">${icon('back')}</a>
        <h1>${title}</h1><span class="status">${info}</span>
        <div class="push"></div><a class="quiet" href="#blind">切换模式</a>
        <a class="quiet" href="#mine/${quick?'quick':'deep'}">${icon('vote',16)} ${quick?'快评':'深评'}结果</a>
        ${(quick?state.quickHistory?.length:count)?csvButton(quick?'quick':'deep',true):''}
      </header>
      ${quick?'':`<nav class="strip" style="--count:${entries.length}" aria-label="选择作品">${entries.map(e=>`<button data-action="select" data-id="${e.id}" aria-label="作品 ${e.label}" aria-current="${e===selected}">
        <img loading="lazy" alt="" src="${cover(e)}"><b>${e.label}</b>${state.ratings[e.id]?`<small>${icon('tick',13)}</small>`:''}</button>`).join('')}</nav>`}
      <div class="bench">
        <section class="workspace">
          <div class="tools">
            <b>${quick?'你更喜欢哪一份？':artwork(selected)}</b>
            ${deviceControl(this.device)}
            <div class="segments views" role="group" aria-label="浏览方式">
              ${[['live','实稿','live'],['grid','全览','grid'],['long','完整长图','sheet']].map(([name,title,sym])=>
              `<button data-action="${name}" aria-pressed="${this.view===name}" title="${title}" aria-label="${title}">${icon(sym,16)}<span>${title}</span></button>`).join('')}
            </div>
            <div class="tool-end">
              ${quick?'':`<button data-action="dual" aria-pressed="${dual}" aria-label="双稿对照" title="双稿对照">${icon('compare',17)}<span>${dual?'单稿':'双稿'}</span></button>`}
              ${!dual?external(selected):''}
              ${iconButton('expand',this.expanded?'close':'expand',this.expanded?'退出放大':'放大预览')}
            </div>
          </div>
          <div class="canvases"></div>
        </section>
        ${quick?'':`<button class="shade" data-action="fold" aria-label="关闭评分面板"></button><aside class="grading">${this.editor.html()}</aside>`}
      </div>
      ${quick?this.choices():`<div class="turn">
        <button data-action="prev">${icon('prev',16)} 上一份</button>
        <button class="button primary" data-action="grade">${selected.label} 稿 · ${state.phase==='paused'?'投票已暂停':state.phase!=='open'?'查看评分':state.ratings[selected.id]?'修改评分':'打分'}</button>
        <button data-action="next">下一份 ${icon('next',16)}</button></div>`}
    </main>`;
    this.panels();
    if(!quick) {
      this.editor.update();
      $('.strip [aria-current="true"]').scrollIntoView({block:'nearest',inline:'nearest'});
    }
  }
  panels(jump) {
    this.observer.disconnect();
    const list=this.dual?this.pair:[this.selected];
    $('.canvases').innerHTML=list.map((e,i)=>`<div class="canvas ${this.focused && this.focused!==e.id?'conceal':''}" data-id="${e.id}">
      ${this.dual?`<div class="canvas-head">
        ${this.quick?`<b>${i?'右':'左'} · ${artwork(e)}</b>`:`<select data-pane="${i}" aria-label="更换${i?'右':'左'}稿">${options(this.entries,e)}</select>
          <button data-action="target" data-id="${e.id}" aria-pressed="${this.selected===e}">${this.selected===e?'正在评':'评 '+e.label}</button>`}
        <div class="push"></div>
        ${this.quick?iconButton('focus',this.focused?'compare':'expand',this.focused?'恢复双稿':'单看作品 '+e.label,`data-id="${e.id}"`):''}
        ${external(e)}</div>`:''}
      ${preview(e,this.device,this.view)}
    </div>`).join('');
    for(const panel of $$('.long')) {
      const entry=this.find(panel.parentNode.dataset.id);
      const fit=mountLong(panel,entry,this.longPositions,(id,n)=>this.showChapter(id,n));
      const scroll=$('.long-scroll',panel);
      if(scroll) {
        this.longFit.set(scroll,fit);
        this.observer.observe(scroll);
      }
    }
    for(const el of $$('.viewport')) {
      adjustFrame(el);
      this.observer.observe(el);
      if(jump && el.parentNode.dataset.id===jump.id) {
        const f=$('iframe',el);
        f.addEventListener('load',()=>f.contentWindow?.postMessage({type:'review-chapter',index:jump.n},'*'),{once:true});
      }
    }
  }
  showChapter(id,n) {
    const previous=this.view;
    if(!this.quick && previous==='long' && id!==this.selected.id) this.setTarget(id);
    this.view='live';
    for(const b of $$('.views button')) b.setAttribute('aria-pressed',String(b.dataset.action==='live'));
    this.panels({id,n});
    $(`.views [data-action="${previous}"]`).focus({preventScroll:true});
  }
  setTarget(id) {
    this.selected=this.find(id);
    this.index=this.entries.indexOf(this.selected);
    this.other=this.pair.find(e=>e!==this.selected);
    this.history();
    this.editor=new Editor(this.state,this.selected);
    $('.grading').innerHTML=this.editor.html();
    this.editor.update();
    $('.tools b').textContent=artwork(this.selected);
    for(const b of $$('.strip button')) b.setAttribute('aria-current',String(b.dataset.id===id));
    $('.strip [aria-current="true"]').scrollIntoView({block:'nearest',inline:'nearest'});
    for(const b of $$('[data-action="target"]')) {
      b.setAttribute('aria-pressed',String(b.dataset.id===id));
      b.textContent=b.dataset.id===id?'正在评':'评 '+this.find(b.dataset.id).label;
    }
    $('[data-action="grade"]').textContent=this.selected.label+' 稿 · 评分';
  }
  choices() {
    return `<div class="ballot">
      <button class="button primary left" data-action="vote" data-choice="left">更喜欢 ${this.pair[0].label}</button>
      <div>${[['both','heart','都喜欢'],['tie','tie','难分高下'],['skip','skip','跳过']].map(([value,symbol,label])=>
       `<button data-action="vote" data-choice="${value}">${icon(symbol,17)} ${label}</button>`).join('')}</div>
      <button class="button primary right" data-action="vote" data-choice="right">更喜欢 ${this.pair[1].label}</button>
    </div>`;
  }
  swap(select) {
    const n=+select.dataset.pane, e=this.find(select.value);
    const original=this.pair[n];
    if(e===this.pair[1-n]) this.pair.reverse();
    else {
      this.pair[n]=e;
      if(this.selected===original) this.selected=e;
    }
    this.choose(this.selected);
  }
  escape() {
    if($('.studio.drawer-in')) this.action('fold');
    else if(this.focused) this.action('focus');
    else if(this.expanded) this.action('expand');
    else if(this.view!=='live') this.action('live');
  }
  action(action,button) {
    const studio=$('.studio');
    if(!studio) return;
    const data=button?.dataset;
    switch(action) {
      case 'jump':this.showChapter(data.id,Number(data.number));break;
      case 'desktop': case 'mobile':
        if(this.device!==action){this.device=action;this.render();}
        break;
      case 'grid': case 'live': case 'long':
        if(this.view!==action){this.view=action;this.render();}
        break;
      case 'focus':
        this.focused=this.focused?null:data.id;
        for(const el of $$('.canvas')) {
          const hide=!!this.focused && this.focused!==el.dataset.id;
          el.classList.toggle('conceal',hide);
          if(hide) $('iframe',el)?.contentWindow.postMessage({type:'review-hide'},'*');
          $('[data-action="focus"]',el).outerHTML=iconButton('focus',this.focused?'compare':'expand',
            this.focused?'恢复双稿':'单看作品 '+this.find(el.dataset.id).label,`data-id="${el.dataset.id}"`);
        }
        break;
      case 'expand':
        this.expanded=!this.expanded;
        studio.classList.toggle('expanded',this.expanded);
        $('[data-action="expand"]').outerHTML=iconButton('expand',this.expanded?'close':'expand',this.expanded?'退出放大':'放大预览');
        break;
      case 'dual':
        this.dual=!this.dual;
        if(this.dual) this.pair=[this.selected,this.other];
        this.render();
        break;
      case 'select':this.choose(this.find(data.id));break;
      case 'target':
        this.setTarget(data.id);
        this.action('grade');
        break;
      case 'next': case 'prev':this.choose(this.neighbor(action==='next'?1:-1));break;
      case 'grade':studio.classList.add('drawer-in');$('[data-action="fold"]', $('.grading')).focus();break;
      case 'fold':studio.classList.remove('drawer-in');$('[data-action="grade"]').focus();break;
      case 'vote':this.submit('quick',{pair:this.state.pair,choice:data.choice});break;
      case 'submit':this.submit('rating',this.editor.payload(this.device));break;
      default:this.editor?.change(action,button);
    }
  }
  saved(state, action, payload) {
    this.state=state;
    this.entries=state.entries;
    this.focused=null;
    if(action==='quick') {
      this.longPositions.clear();
      this.pair=(state.pair||[]).map(id=>this.find(id));
      this.selected=this.pair[0];
      this.render();
      // Avoid transferring the second click of a double click to the next pair.
      const choices=$$('.ballot button');
      for(const b of choices) b.disabled=true;
      setTimeout(()=>{for(const b of choices) b.disabled=false;},400);
      notify(payload.choice==='skip'?'已跳过，不计票':'偏好已记录');
    } else {
      notify(artwork(this.selected)+' 已提交 '+payload.score+' 分');
      if(gradeCount(state)===this.entries.length) location.hash='mine/deep';
      else {
        this.dual=false;
        this.other=this.find(this.selected.id);
        this.choose(this.find(nextId(state,payload.id)));
      }
    }
  }
}
