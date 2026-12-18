import { $, icon, iconButton, axes, esc, details } from './ui.js';

const blank = () => ({mode:'direct',direct:null,split:[null,null,null,null],memo:''});
const total = draft => draft.mode==='direct' ? draft.direct :
  draft.split.includes(null) ? null : draft.split.reduce((a,b)=>a+b,0);
const same = (draft,vote) => !!vote && draft.mode===vote.mode && total(draft)===vote.score &&
  draft.memo===vote.memo && (vote.mode==='direct'||draft.split.every((n,i)=>n===vote.parts[i]));
const valid = (x,n) => x===null || (Number.isInteger(x) && x>=0 && x<=n);
const local = new Map();
function loadDraft(key, vote) {
  let draft = local.get(key);
  try { draft = JSON.parse(localStorage.getItem(key)) || draft; } catch {}
  if (draft && ['direct','split'].includes(draft.mode) && valid(draft.direct,20) &&
      Array.isArray(draft.split) && draft.split.length===4 && draft.split.every(x=>valid(x,5)) &&
      typeof draft.memo==='string' && draft.memo.length<=500) return draft;
  return startingVote(vote);
}
function startingVote(vote) {
  const empty=blank();
  if (vote) {
    empty.mode=vote.mode;
    empty.memo=vote.memo;
    if (vote.parts) empty.split=[...vote.parts];
    else empty.direct=vote.score;
  }
  return empty;
}
function numbers(axis, max, value) {
  const label=axis===-1?'总分':axes[axis];
  return `<div class="numbers" role="group" aria-label="${label}">${Array.from({length:max+1},(_,i)=>
    `<button data-action="point" data-axis="${axis}" data-point="${i}" aria-label="${label} ${i} 分" aria-pressed="${value===i}">${i}</button>`).join('')}</div>`;
}
export class Editor {
  constructor(state, entry) {
    this.key='designbench.v1.'+state.draftKey+'.'+entry.id;
    this.entry=entry;
    this.vote=state.ratings[entry.id];
    this.draft=loadDraft(this.key,this.vote);
    this.open=state.phase==='open';
    this.paused=state.phase==='paused';
    this.stored=true;
  }
  html() {
    const d=this.draft;
    const title=`<div class="grade-title"><h2>作品 ${this.entry.label}</h2>${iconButton('fold','close','收起评分')}</div>`;
    const label=this.vote ? '更新评分':'提交评分';
    if(this.paused) return title+`<p>投票已暂停，仍可浏览作品。</p>
      <p>${this.vote?'已提交　'+this.vote.score+' / 20':'本稿未提交评分'}</p>
      <button class="button light" data-action="retry">刷新投票状态</button>`;
    if(!this.open) return title+`<p>本期已封票</p><p>${this.vote?'我的评分　'+this.vote.score+' / 20':'本稿未评分'}</p><a class="link" href="#ranking">查看评测榜 ${icon('arrow')}</a>`;
    return `${title}<div class="grade-line"><div><div class="saved" role="status"></div></div>
    <div><strong id="total"></strong> / 20</div></div>
    <div class="segments switch-grade">${['direct','split'].map((mode,i)=>`<button data-action="${mode}" aria-pressed="${d.mode===mode}">${i?'分项打分':'直接打分'}</button>`).join('')}</div>
    <div id="numbers"></div>
    <div class="memo-top"><label for="memo">评语 <small>选填</small></label><button data-action="reset">重置草稿</button></div>
    <textarea id="memo" maxlength="500" placeholder="哪些细节说服了你？" rows="3">${esc(d.memo)}</textarea>
    <div class="grade-bottom"><button class="button primary" data-action="submit">${label} ${icon('arrow')}</button>
    <small>提交后可改分，封票后锁定</small></div>`;
  }
  update(redraw=true) {
    if (!this.open) return;
    const d=this.draft, score=total(d);
    const unchanged=same(d,this.vote);
    const empty=d.direct===null && d.split.every(x=>x===null) && !d.memo;
    $('.saved').textContent=unchanged?'已提交':!this.stored?'无法保存草稿':empty?(this.vote?'已提交 '+this.vote.score+' 分':'待评分'):'草稿已存本机';
    $('#total').textContent=score??'—';
    $('[data-action="submit"]').disabled=score===null || unchanged;
    if(!redraw) return;
    for(const mode of ['direct','split']) {
      $(`[data-action="${mode}"]`).setAttribute('aria-pressed',String(mode===d.mode));
    }
    $('#numbers').innerHTML=d.mode==='direct'?`<p>为整体体验打分</p>${numbers(-1,20,d.direct)}<div class="scale"><span>不满意</span><span>非常满意</span></div>`:
      axes.map((a,i)=>`<div class="criterion" title="${details[i]}">${a}</div>${numbers(i,5,d.split[i])}`).join('');
  }
  change(action,button) {
    if (!this.open) return;
    const d=this.draft;
    if(action==='point') {
      const i=+button.dataset.axis, x=+button.dataset.point;
      if(i===-1) d.direct=d.direct===x?null:x;
      else d.split[i]=d.split[i]===x?null:x;
    } else if(action==='memo') d.memo=$('#memo').value;
    else if(action==='direct'||action==='split') d.mode=action;
    else if(action==='reset') {
      Object.assign(d,startingVote(this.vote));
      $('#memo').value=d.memo;
    } else return;
    local.set(this.key,d);
    try { localStorage.setItem(this.key,JSON.stringify(d)); this.stored=true; } catch { this.stored=false; }
    this.update(action!=='memo');
    if (action==='point') $(`[data-axis="${button.dataset.axis}"][data-point="${button.dataset.point}"]`).focus({preventScroll:true});
  }
  payload(device) {
    const {mode,memo,split}=this.draft;
    return {id:this.entry.id,mode,score:total(this.draft),parts:mode==='direct'?null:split,memo,device};
  }
}
