import { axes, coverLink, csvButton, esc, gradeCount, icon, nextId, quickRate } from './ui.js';

const dash = '—';
const fixed = num => num==null ? dash : num.toFixed(1);
const avg = items => items.length ? items.reduce((a,b)=>a+b,0)/items.length : null;
function summaryFigure(title,value,unit='') {
  return `<div><dt>${title}</dt><dd>${value}<small>${unit}</small></dd></div>`;
}

function deepView(state) {
  const {results, entries, ratings, phase} = state;
  const rated=entries.filter(e=>ratings[e.id]).sort((a,b)=>ratings[b.id].score-ratings[a.id].score);
  const scores=rated.map(e=>ratings[e.id].score);
  const splits=rated.flatMap(e=>ratings[e.id].parts?[ratings[e.id].parts]:[]);
  const top=rated.filter(e=>ratings[e.id].score===scores[0]);
  const enough=e=>results && results[e.id].count>=state.threshold;
  const publicGap=avg(rated.filter(enough).map(e=>Math.abs(ratings[e.id].score-results[e.id].mean)));
  const aiGap=results?avg(rated.map(e=>Math.abs(ratings[e.id].score-results[e.id].score))):null;
  return `<dl class="figures">
      ${summaryFigure('深评作品',rated.length,' / '+entries.length)}
      ${summaryFigure('我的平均分',fixed(avg(scores)),' / 20')}
      ${results ? summaryFigure('与大众平均相差',fixed(publicGap),' 分')+summaryFigure('与 AI 平均相差',fixed(aiGap),' 分') : summaryFigure('分项评分',splits.length,' 份')+summaryFigure('直接打分',rated.length-splits.length,' 份')}
    </dl>
    <p class="highlight">${top.length>1?'并列最高分':'已评最高分'}　<b>${top.map(e=>'作品 '+e.label).join('、')}</b>　${scores[0]} 分</p>
    ${splits.length ? `<div class="parts-chart"><p>你给出的分项均分（${splits.length} 份）</p>${axes.map((a,i)=>{
      const score=avg(splits.map(parts=>parts[i]));
      return `<div>${a}<meter min="0" max="5" value="${score}"></meter>${fixed(score)}</div>`;
    }).join('')}</div>`:''}
    <p class="footnote">${results?'差值按每份作品的绝对分差取平均。大众均分包含你的评分，仅比较达到样本门槛的作品。':'揭晓后可查看与大众、AI 初评的差异。'}</p>
    <div class="rating-list">${rated.map(e=>{
      const row=ratings[e.id], ref=results?.[e.id];
      return `<article>${coverLink(e)}
        <div><strong>${row.score} / 20</strong><span>${row.mode==='direct'?'直接打分':row.parts.join(' / ')} · ${row.device==='desktop'?'桌面':'手机'}预览</span>
        ${row.memo?`<p>${esc(row.memo)}</p>`:''}
        ${ref?`<p>大众均分 ${enough(e)?fixed(ref.mean):'样本不足'}　AI 初评 ${ref.score}　${esc(ref.name)}</p>`:''}</div>
        <a class="link" href="#deep/${e.id}">${phase==='open'?'修改':'回看'} ${icon('next',15)}</a></article>`;
    }).join('')}</div>`;
}

function deepRows(state) {
  const rows=[['作品','评分方式','总分',...axes,'评语','预览设备',...(state.results?['设计方法','AI 初评']:[])]];
  for (const e of state.entries) {
    const r=state.ratings[e.id];
    if(!r) continue;
    const ref=state.results?.[e.id];
    rows.push([e.label,r.mode==='direct'?'直接':'分项',r.score,...(r.parts||['','','','']),r.memo,r.device,...(ref?[ref.name,ref.score]:[])]);
  }
  return rows;
}

export function exportCsv(state,kind) {
  const rows=kind==='deep'?deepRows(state):quickRows(state,kind);
  if(rows.length<=1) return;
  const name={quick:'快评记录',preference:'快评偏好榜',deep:'深度评分'}[kind];
  const quote = v => {
    const s=String(v);
    return '"'+(/^\s*[=+@-]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
  };
  const file=new Blob(['\ufeff',rows.map(row=>row.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(file);
  a.download='DesignBench-'+(state.event?.id||'01')+'-'+name+'.csv';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}

// A match stores an unordered pair. Use this session's labels for both the report and CSV.
function quickReport(state) {
  const entries=new Map(state.entries.map(e=>[e.id,{...e,wins:0,ties:0,losses:0,both:0}]));
  const history=state.quickHistory.map(({a,b,outcome},i)=>{
    const pair=[entries.get(a),entries.get(b)].sort((x,y)=>x.label.localeCompare(y.label));
    if(outcome!=='skip') {
      for(const e of pair) {
        if(outcome==='tie' || outcome==='both') {
          e.ties++;
          if(outcome==='both') e.both++;
        } else if(outcome===e.id) e.wins++;
        else e.losses++;
      }
    }
    const choice={tie:'难分高下',both:'都喜欢',skip:'跳过'}[outcome] || '更喜欢 '+entries.get(outcome).label;
    return {number:i+1,pair,choice,outcome};
  });
  const ranked=[...entries.values()].filter(e=>e.wins+e.ties+e.losses>0);
  for(const e of ranked) e.rate=quickRate(e);
  ranked.sort((a,b)=>b.rate-a.rate);
  ranked.forEach((e,i)=>e.rank=i && ranked[i-1].rate===e.rate?ranked[i-1].rank:i+1);
  return {history,ranked};
}

const percent = value => value==null ? dash : fixed(value)+'%';
function quickRows(state,kind) {
  const {history,ranked}=quickReport(state);
  const results=state.results;
  if(kind==='preference') return [
    ['名次','作品','偏好率','有效场次','胜','平','负','平局中都喜欢',...(results?['设计方法','大众偏好率']:[])],
    ...ranked.map(e=>[e.rank,e.label,percent(e.rate),e.wins+e.ties+e.losses,e.wins,e.ties,e.losses,e.both,
      ...(results?[results[e.id].name,percent(quickRate(results[e.id]))]:[])])
  ];
  return [
    ['组次','作品一','作品二','我的选择',...(results?['作品一设计方法','作品二设计方法']:[])],
    ...history.map(({number,pair,choice})=>[number,...pair.map(e=>e.label),choice,...(results?pair.map(e=>results[e.id].name):[])])
  ];
}

function quickView(state) {
  const {results,quickAgreement,quickCount,skipped}=state;
  const {history,ranked}=quickReport(state);
  const both=history.filter(row=>row.outcome==='both').length;
  const ties=history.filter(row=>row.outcome==='tie').length;
  const decided=quickCount-both-ties;
  const leaders=ranked.filter(e=>e.rank===1);
  const {agreed,compared}=quickAgreement||{};
  return `<dl class="figures">
    ${summaryFigure('有效快评',quickCount,' 组')}
    ${summaryFigure('选出一稿',decided,' 组')}
    ${summaryFigure('都喜欢',both,' 组')}
    ${summaryFigure('难分高下',ties,' 组')}
    ${summaryFigure('跳过',skipped,' 组')}
    ${results?summaryFigure('与大众一致率',compared?percent(100*agreed/compared):dash):''}
  </dl>
  ${decided && leaders.length<ranked.length?`<p class="highlight">偏好率最高　<b>${leaders.map(e=>'作品 '+e.label).join('、')}</b>　${percent(leaders[0].rate)}</p>`:''}
  ${results?`<p class="footnote">${compared?`可比较的 ${compared} 组中，你有 ${agreed} 组与多数人选择相同。`:'目前没有可比较的组合。'}每组须有你和至少 ${state.threshold} 位其他评审各选出一稿。其他评审票数相同时，该组不计入一致率。</p>`:''}
  ${ranked.length?`<section>
    <div class="report-heading"><h2>我的偏好榜</h2>${csvButton('preference')}</div>
    <p class="report-note">每胜一场得 1 分，选择「都喜欢」或「难分高下」时两稿各得半分。偏好率为得分除以有效场次，跳过不计。</p>
    <div class="preference-list">${ranked.map(e=>`<article>
      <span class="rank">${e.rank}</span>${coverLink(e)}
      <span class="record">${e.wins} 胜　${e.ties} 平　${e.losses} 负</span>
      <meter min="0" max="100" value="${e.rate}" aria-label="作品 ${e.label} 偏好率"></meter>
      <strong>${percent(e.rate)}</strong>
      ${results?`<small>${esc(results[e.id].name)}　大众偏好率 ${percent(quickRate(results[e.id]))}</small>`:''}
    </article>`).join('')}</div>
  </section>`:'<p class="highlight">已跳过的组合可以导出，暂时没有有效快评。</p>'}
  <section>
    <h2>逐组记录</h2>
    <p class="report-note">按提交顺序排列，每组作品按匿名编号展示。</p>
    <table class="history"><thead><tr><th>组次</th><th>作品一</th><th>作品二</th><th>我的选择</th></tr></thead>
      <tbody>${history.map(({number,pair,choice})=>`<tr><td>${number}</td>${pair.map(e=>`<td>${coverLink(e)}</td>`).join('')}<td>${choice}</td></tr>`).join('')}</tbody>
    </table>
  </section>`;
}

export function mine(state,kind) {
  const deepCount=gradeCount(state), pairs=state.quickCount+state.skipped;
  const quick=kind==='quick' || (kind!=='deep' && !deepCount && pairs>0);
  const label=quick?'快评':'深评';
  const count=quick?pairs:deepCount;
  const more=state.phase==='open' && (quick?state.pair:deepCount<state.entries.length);
  const href=quick?'#quick':'#deep/'+nextId(state);
  const available=!quick || state.quickHistory?.length===pairs;
  return `<div class="bound doc personal">
    <div class="intro"><h1>我的结果</h1><p>${quick?'偏好榜只计有效快评，逐组记录包含跳过的组合。':'深评按总分排序，只导出已提交的评分和评语。'}</p></div>
    <nav class="tabs" aria-label="个人结果">
      <a href="#mine/quick" aria-current="${quick}">快评结果 · ${state.quickCount} 组</a>
      <a href="#mine/deep" aria-current="${!quick}">深评结果 · ${deepCount} 份</a>
    </nav>
    <div class="actions">
      ${more?`<a class="button primary" href="${href}">${count?'继续':'开始'}${label} ${icon('arrow')}</a>`:''}
      ${count && available?csvButton(quick?'quick':'deep'):''}
      ${state.results?`<a class="button light" href="#ranking${quick?'/quick':''}">查看${label}排行榜</a>`:''}
    </div>
    ${!count?`<section class="empty"><h2>还没有${label}记录</h2><p>${more?`提交一次${label}后即可查看和导出。`:'本期投票已结束。'}</p></section>`:
      !available?'<p>请重新启动本地评分服务并刷新页面，以读取已有快评记录。</p>':
      quick?quickView(state):deepView(state)}
    <p class="footnote">结果只对当前匿名会话可见。清除 Cookie 或更换浏览器会开启新会话。</p>
  </div>`;
}
