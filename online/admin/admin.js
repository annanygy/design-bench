'use strict';

const $ = selector => document.querySelector(selector);
const $$ = selector => document.querySelectorAll(selector);
const modal = $('#modal');
const apiRoot = '/api/admin';
const phases = {draft:'草稿', open:'投票中', paused:'已暂停', closed:'已封票', revealed:'已揭晓'};
const statuses = {pending:'待审核', approved:'已通过', rejected:'已驳回'};
const axes = ['产品设计', '网页设计', '商业合理性', '完整体验'];
const slowAfter = 120000, stopAfter = 300000;
let lastActivity = Date.now(), lastPoll = 0;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g,
  ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]));
const localTime = value => new Date(value).toLocaleString('zh-CN',
  {year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const eventPath = id => '/events/' + encodeURIComponent(id);
const fixed = value => value == null ? '—' : value.toFixed(1);
let events = [], detail, displayOrigin, chart, tab, noticeTimer, pollTimer;
let metric = 'deep', version = 0, writing = false, loading = false;

function notice(message) {
  clearTimeout(noticeTimer);
  $('#message').textContent = message;
  noticeTimer = setTimeout(() => $('#message').textContent = '', 3000);
}

function show(view) {
  for (const id of ['auth', 'workspace', 'failure', 'loading']) $('#'+id).hidden = id !== view;
  $('#session').hidden = view !== 'workspace';
}

function signOut(reason = '') {
  ++version;
  clearTimeout(pollTimer);
  loading = false;
  if (modal.open) modal.close();
  chart?.dispose();
  chart = detail = displayOrigin = undefined;
  events = [];
  for (const id of ['modal','events','event-switch','event-head','totals','entries','results','anomalies','sync','error','message']) {
    const element = $('#'+id);
    markup.delete(element);
    element.replaceChildren();
  }
  for (const link of $$('#stats a[download]')) link.removeAttribute('href');
  $('#detail').hidden = true;
  $('#login').reset();
  $('#login [role=alert]').textContent = reason;
  show('auth');
  $('#key').focus();
}

async function api(path, data) {
  const options = {credentials:'same-origin', cache:'no-store'};
  if (data !== undefined) {
    options.method = 'POST';
    options.headers = {'X-DesignBench':'1'};
    if (data instanceof FormData) options.body = data;
    else {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(data);
    }
  }
  try {
    const response = await fetch(apiRoot + path, options);
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) {
      throw Object.assign(new Error(body?.error || '请求失败，请刷新后重试。'), {status:response.status});
    }
    return body;
  } catch (error) {
    if (error.status) throw error;
    throw new Error('无法连接评分服务，请检查网络后重试。');
  }
}

// A write supersedes any outstanding read. An older poll must never replace a new selection.
function schedulePoll() {
  clearTimeout(pollTimer);
  if (document.hidden || $('#workspace').hidden) return;
  const idle = Date.now()-lastActivity;
  if (idle >= stopAfter) {
    $('#sync').textContent = '闲置中，自动刷新已暂停';
    return;
  }
  const interval = idle >= slowAfter ? 60000 : 15000;
  pollTimer = setTimeout(() => {
    const idleNow = Date.now()-lastActivity;
    if (document.hidden || modal.open || writing || loading || idleNow >= stopAfter ||
        (idleNow >= slowAfter && Date.now()-lastPoll < 60000)) schedulePoll();
    else refresh(undefined, true);
  }, Math.min(interval, stopAfter-idle));
}

function resumePolling(force = false) {
  const idle = Date.now()-lastActivity;
  lastActivity = Date.now();
  if (document.hidden || $('#workspace').hidden || writing || loading) return;
  if (!force && idle < slowAfter) return;
  if (!modal.open && (force || Date.now()-lastPoll >= 15000)) refresh(undefined,true);
  else schedulePoll();
}

async function refresh(id = detail?.event.id, background = false) {
  if (!background) lastActivity = Date.now();
  lastPoll = Date.now();
  const current = ++version;
  loading = true;
  $('#refresh').setAttribute('aria-busy','true');
  try {
    const index = await api('/events');
    if (current !== version) return;
    const next = index.events.find(e => e.id === id) || index.events[0];
    const nextDetail = next ? await api(eventPath(next.id)) : null;
    if (current !== version) return;
    const changed = detail?.event.id !== next?.id;
    events = index.events;
    displayOrigin = index.displayOrigin;
    detail = nextDetail;
    if (changed) {
      tab = detail?.event.phase === 'draft' ? 'entries' : 'stats';
      metric = 'deep';
    }
    $('#error').textContent = '';
    $('#sync').textContent = new Date().toLocaleTimeString('zh-CN',{hour12:false}) + ' 已更新';
    show('workspace');
    render();
    if (changed && !background) window.scrollTo(0,0);
  } catch (error) {
    if (current !== version) return;
    if (error.status === 401) signOut($('#workspace').hidden ? '' : '登录已过期，请重新登录。');
    else if (!$('#workspace').hidden) {
      $('#error').textContent = error.message + ' 当前保留上次加载的数据。';
      $('#event-switch').value = detail?.event.id || '';
    } else {
      $('#failure p').textContent = error.message;
      show('failure');
    }
  } finally {
    if (current === version) {
      loading = false;
      $('#refresh').setAttribute('aria-busy','false');
      schedulePoll();
    }
  }
}

async function save(path, data, message) {
  if (writing) return;
  writing = true;
  ++version;
  loading = false;
  clearTimeout(pollTimer);
  const login = path === '/login';
  const feedback = login ? $('#login [role=alert]') : modal.open ? $('dialog [role=alert]') : $('#error');
  const lock = modal.open ? modal : login ? $('#login') : $('#workspace');
  feedback.textContent = '';
  const button = lock.querySelector('button[type=submit]') || (login && $('#login-submit'));
  const label = button?.textContent;
  lock.inert = true;
  $('#session').inert = true;
  if (button) button.textContent = data instanceof FormData ? '正在上传…' : '正在提交…';
  try {
    const result = await api(path, data);
    if (path === '/logout') {
      signOut();
      return;
    }
    if (login) $('#login').reset();
    if (modal.open) modal.close();
    if (message) notice(message);
    if (path.endsWith('/phase') && data.phase === 'open') tab = 'stats';
    await refresh(path === '/events' ? result.id : undefined);
  } catch (error) {
    if (!login && error.status === 401) signOut('登录已过期，请重新登录。');
    else {
      feedback.textContent = error.message;
      if (login) $('#key').value = '';
      if (feedback === $('#error')) feedback.scrollIntoView({block:'center'});
    }
  } finally {
    lock.inert = false;
    $('#session').inert = false;
    if (button) button.textContent = label;
    if (login && !$('#auth').hidden) $('#key').focus();
    writing = false;
    $('#refresh').setAttribute('aria-busy','false');
    schedulePoll();
  }
}

// Avoid replacing focused controls or resetting native scroll positions on an unchanged poll.
const markup = new WeakMap();
function replace(selector, html) {
  const element = $(selector);
  if (element.firstChild && markup.get(element) === html) return;
  markup.set(element,html);
  element.innerHTML = html;
}

function render() {
  $('#event-count').textContent = events.length;
  replace('#events',events.map(e => `<button data-event="${escapeHtml(e.id)}" aria-current="${e.id===detail?.event.id}">
    <b>${escapeHtml(e.title)}</b><small>${phases[e.phase]}　${localTime(e.created).split(' ')[0]}</small>
  </button>`).join(''));
  replace('#event-switch',events.map(e =>
    `<option value="${escapeHtml(e.id)}">${escapeHtml(e.title)} · ${phases[e.phase]}</option>`
  ).join(''));
  $('#event-switch').hidden = !events.length;
  $('#blank').hidden = !!detail;
  $('#detail').hidden = !detail;
  if (!detail) {
    $('#blank').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16v15H4zM8 3h8v5H8zM8 13h8M8 17h5"/></svg>
      <h1>创建第一场盲评</h1><p>创建活动后就能上传作品，预览并审核通过后再开放投票。</p>
      <button class="primary" data-action="create">创建第一场活动</button>`;
    return;
  }
  const {event, entries, anomalies} = detail;
  $('#event-switch').value = event.id;
  const pending = entries.filter(e => e.status === 'pending').length;
  const approved = entries.filter(e => e.status === 'approved').length;
  const expired = event.deadline != null && event.deadline <= Date.now();
  const allowOpen = approved >= 2 && approved <= 20 && !pending && !expired;
  const path = '/?event='+encodeURIComponent(event.id);
  const paused = event.phase==='paused';
  const voting = paused || event.phase==='open';
  const next = voting?['closed','封票']:{draft:['open','开启投票'],closed:['revealed','统一揭晓']}[event.phase];
  replace('#event-head',`<div class="row">
    <div class="event-title"><h1>${escapeHtml(event.title)}</h1>
      <p class="sub">${event.deadline ? '截止时间　'+localTime(event.deadline) : '未设置自动截止时间'}
      ${voting || event.phase==='draft'?'<button id="edit" class="button link">编辑活动</button>':''}</p></div>
    <div class="actions">
      ${event.phase!=='draft'?`<a class="button" href="${path}" target="_blank" rel="noopener noreferrer">
      查看前台<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M6 5h13v13"/></svg></a>`:''}
      ${voting?`<button id="pause" data-paused="${!paused}" class="${paused?'primary':'button'}">${paused?'恢复投票':'暂停投票'}</button>`:''}
      ${next?`<button id="phase" data-phase="${next[0]}" class="${voting?'warn':'primary'}"
        ${event.phase==='draft'&&!allowOpen?'disabled':''}>${next[1]}</button>`:''}
    </div>
    </div>
    ${event.phase==='draft'&&!allowOpen?`<p class="hint">${expired?'请更新已过期的截止时间。':''}${pending?'请先处理全部待审作品。':''}${approved<2?'至少通过 2 份作品才能开启投票。':''}</p>`:''}
    ${paused?'<p class="hint">投票已暂停，作品仍可浏览。原截止时间继续生效。</p>':''}
    <ol class="steps" aria-label="活动阶段">${['draft',paused?'paused':'open','closed','revealed'].map((key,i,steps) => {
      const current = steps.indexOf(event.phase);
      return `<li ${i===current?'class="current" aria-current="step"':i<current?'class="past"':''}>${phases[key]}</li>`;
    }).join('')}</ol>`);
  $('#pending').textContent = pending || '';
  $('#flagged').textContent = anomalies.filter(a=>!a.excluded).length || '';
  for (const type of ['csv','json']) {
    $('#export-'+type).href = apiRoot + eventPath(event.id) + '/export?format=' + type;
  }
  showPanel(tab);
}

function showPanel(name) {
  tab = name;
  for (const button of $$('[data-tab]')) {
    const active = name === button.dataset.tab;
    button.setAttribute('aria-current',String(active));
    $('#'+button.dataset.tab).hidden = !active;
  }
  if (tab === 'entries') renderEntries();
  if (tab === 'stats') renderStats();
  if (tab === 'anomalies') renderAnomalies();
}

function previewAddress(row) {
  try {
    const url = new URL(row.previewUrl, displayOrigin);
    if (row.previewUrl && ['http:','https:'].includes(url.protocol) && url.origin !== location.origin &&
        url.origin === new URL(displayOrigin).origin) {
      return url.href;
    }
  } catch {}
  return null;
}

function renderEntries() {
  const {entries, event} = detail;
  const draft = event.phase === 'draft';
  const approved = entries.filter(e => e.status === 'approved');
  const baseline = approved.find(e => e.baseline);
  const addresses = new Map(entries.map(e => [e.id,previewAddress(e)]));
  replace('#entries',`<div class="row"><div><h2>作品审核</h2>
      <p class="sub">共 ${entries.length} 份，已通过 ${approved.length} 份${draft && entries.length>=20?'，已达上传上限':''}</p></div>
      ${draft?`<button id="upload" class="primary" ${entries.length>=20?'disabled':''}>上传作品</button>`:''}</div>
    ${!entries.length?'<p class="empty">尚未上传作品。请用 online/prepare.py 生成展示包后上传。</p>':''}
    ${entries.map(e => {
      const id = escapeHtml(e.id);
      const conflict = e.baseline && baseline && baseline.id !== e.id;
      return `<article class="entry">
        <div class="summary">
          <h3><span class="entry-tag ${e.status}">${statuses[e.status]}</span>${escapeHtml(e.name)}${e.baseline?'　（无技能基线）':''}</h3>
          <p class="sub">AI 初评 ${e.parts.reduce((a,b)=>a+b,0)} / 20　${axes.map((axis,i)=>axis+' '+e.parts[i]).join('　')}</p>
          ${e.memo?`<p class="sub">${escapeHtml(e.memo)}</p>`:''}
          ${draft && conflict?'<p class="sub">已有基线作品，请先驳回原基线再通过此稿。</p>':''}
        </div>
        <div class="actions">${addresses.get(e.id)?`<a class="button" data-action="preview" data-id="${id}"
            target="_blank" rel="noopener noreferrer">预览</a>`:'<span class="hint">预览地址不可用</span>'}
          ${draft && e.status!=='rejected'?`<button class="warn" data-action="reject" data-id="${id}">驳回</button>`:''}
          ${draft && e.status!=='approved'?`<button class="primary" data-action="approve" data-id="${id}" ${conflict?'disabled':''}>通过</button>`:''}
        </div>
      </article>`;
    }).join('')}`);
  // The server rotates signatures on each poll. Refresh links without losing keyboard focus.
  for (const link of $$('#entries [data-action=preview]')) link.href = addresses.get(link.dataset.id);
}

function renderAnomalies() {
  const {anomalies,event} = detail;
  const locked = event.phase === 'revealed';
  replace('#anomalies',`<div class="row"><div><h2>异常复核</h2>
    <p class="sub">${locked?'活动已揭晓，复核结果已锁定。':'命中两项以上规则的会话优先复核。标记不会自动扣票，人工排除会同时移除该会话的快评和深评统计。'}</p></div></div>
    ${!anomalies.length?'<p class="empty">暂无异常会话</p>':''}
    ${anomalies.map(a => `<article class="flag">
      <div class="summary"><h3><span class="entry-tag ${a.excluded?'rejected':''}">${a.excluded?'已排除':'计票中'}</span>${a.priority&&!a.excluded&&!locked?'<span class="entry-tag rejected">优先复核</span>':''}${escapeHtml(a.reason)}</h3>
        <p class="sub">会话 ${escapeHtml(a.id)}　快评 ${a.quickCount} 组　深评 ${a.deepCount} 份</p></div>
      ${locked?'':`<button class="${a.excluded?'':'warn'}" data-action="${a.excluded?'restore':'exclude'}" data-id="${escapeHtml(a.id)}">${a.excluded?'恢复计票':'排除会话'}</button>`}
    </article>`).join('')}`);
}

function preference(row) {
  const n = row.wins + row.ties + row.losses;
  return n ? 100 * (row.wins + row.ties / 2) / n : null;
}

function renderStats() {
  const {stats} = detail;
  const rows = Object.values(stats.results);
  const counters = [
    ['有效深评',stats.deepCount,stats.deepVoters+' 个会话'],
    ['有效快评',stats.quickCount,stats.quickVoters+' 个会话'],
    ['跳过组合',stats.skipped,'不计入快评'],
    ['入选作品',rows.length,'共 '+detail.entries.length+' 份']
  ];
  replace('#totals',counters.map(([key,value,sub]) =>
    `<div><dt>${key}</dt><dd>${value.toLocaleString('zh-CN')}</dd><small>${sub}</small></div>`
  ).join(''));
  for (const button of $$('[data-metric]')) {
    button.setAttribute('aria-pressed',String(metric===button.dataset.metric));
  }
  const quick = metric === 'quick';
  const value = quick ? preference : row => row.mean;
  rows.sort((a,b) => (value(b) ?? -1) - (value(a) ?? -1));
  const ranked = rows.filter(row => value(row) != null);
  const el = $('#chart');
  const empty = $('#chart-empty');
  const ready = ranked.length && window.echarts;
  el.hidden = !ready;
  empty.hidden = !!ready;
  if (!ranked.length) empty.textContent = '暂无有效'+(quick?'快评':'深评')+'，收到投票后将自动更新。';
  else if (!window.echarts) empty.textContent = '图表未能加载，汇总数据见下表。';
  else {
    el.style.height = (Math.max(ranked.length*37,94)+48)+'px';
    if (!chart) chart = echarts.init(el);
    chart.resize();
    const longest = Math.max(...ranked.map(row => Array.from(row.name)
      .reduce((w,ch)=>w+(ch.charCodeAt(0)<128?8:14),8)));
    const width = Math.min(220,Math.round(el.clientWidth*.32),longest);
    chart.setOption({
      animation:false,
      grid:{left:width+8,right:58,top:6,bottom:32},
      xAxis:{type:'value',min:0,max:quick?100:20,interval:quick?25:5,
        axisLabel:{formatter:quick?'{value}%':'{value}',color:'#606779',fontSize:11,hideOverlap:true},
        splitLine:{lineStyle:{color:'#e8ebf2'}}},
      yAxis:{type:'category',inverse:true,data:ranked.map(r=>r.name),
        axisTick:{show:false},axisLine:{show:false},
        axisLabel:{color:'#313849',width,overflow:'truncate',interval:0,fontSize:13}},
      tooltip:{trigger:'axis',renderMode:'richText',confine:true,axisPointer:{type:'shadow'},
        valueFormatter:num=>fixed(num)+(quick?'%':' 分')},
      series:[{
        name:quick?'快评偏好率':'深评均分',type:'bar',barMaxWidth:16,
        data:ranked.map(value),itemStyle:{color:'#294bfd',borderRadius:[0,4,4,0]},
        label:{show:true,position:'right',distance:8,color:'#283447',fontWeight:500,
          formatter:row=>fixed(row.value)+(quick?'%':'')}
      }]
    },{notMerge:true});
  }
  replace('#results',rows.length?`<table aria-label="各作品汇总数据">
    <thead><tr><th>模型与技能</th><th>深评人数</th><th>深评均分</th><th>分数范围</th>
      <th>快评人数</th><th>偏好率</th><th>胜 / 平 / 负</th><th>其中都喜欢</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><td>${escapeHtml(r.name)}</td><td>${r.count}</td>
      <td>${fixed(r.mean)}</td><td>${r.low==null?'—':r.low+' – '+r.high}</td>
      <td>${r.quickVoters}</td><td>${preference(r)==null?'—':fixed(preference(r))+'%'}</td>
      <td>${[r.wins,r.ties,r.losses].join(' / ')}</td><td>${r.both}</td></tr>`).join('')}</tbody>
    </table>`:'<p class="empty">暂无已通过的作品</p>');
}

function formDialog(id, heading, fields, buttonId, buttonLabel, submit, danger = false) {
  if (modal.open || writing) return;
  modal.innerHTML = `<h2 id="dialog-title">${heading}</h2>
    <form id="${id}">
      ${fields}<p role="alert"></p>
      <div class="actions">
        <button type="button" id="cancel">取消</button>
        <button class="${danger?'danger':'primary'}" type="submit" id="${buttonId}">${buttonLabel}</button>
      </div>
    </form>`;
  $('#cancel').onclick = () => modal.close();
  modal.querySelector('form').onsubmit = event => {
    event.preventDefault();
    const error = submit();
    if (typeof error === 'string') $('dialog [role=alert]').textContent = error;
  };
  modal.showModal();
}

function eventForm(create) {
  const current = !create && detail.event;
  const local = current?.deadline && new Date(current.deadline);
  const date = local ? new Date(+local - local.getTimezoneOffset()*60000).toISOString().slice(0,16) : '';
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  formDialog('event-form',create?'创建活动':'编辑活动',
    `<div><label for="title">活动名称</label>
       <input id="title" type="text" required maxlength="80" value="${escapeHtml(current?.title)}"></div>
     <div><label for="deadline">投票截止时间 <small>选填</small></label>
       <input id="deadline" type="datetime-local" value="${date}">
       <p class="hint">本地时区 ${escapeHtml(zone)}。到期自动封票，留空可手动封票。</p>
     </div>`,
    'save-event',create?'创建活动':'保存修改',() => {
      const title = $('#title').value.trim();
      const input = $('#deadline').value;
      const deadline = input ? new Date(input).getTime() : null;
      if (!title) return '请填写活动名称。';
      if (input && !(deadline > Date.now())) return '请选择未来的截止时间。';
      save(create?'/events':eventPath(current.id),{title,deadline},create?'活动已创建':'活动已更新');
    });
}

function uploadForm() {
  const path = eventPath(detail.event.id);
  formDialog('entry-form','上传作品',
    `<div><label for="file">展示包</label>
      <input id="file" type="file" required accept=".zip,application/zip">
      <p class="hint">选择由 online/prepare.py 生成的 ZIP，最大 24 MiB。</p></div>
    <div><label for="name">模型与技能 <small>揭晓后公开</small></label>
      <input id="name" required maxlength="120" placeholder="模型版本、技能名称和版本"></div>
    <label class="check"><input type="checkbox" id="baseline">设为无技能基线</label>
    <fieldset><legend>AI 初评 <small>每项 0 到 5 分</small></legend>
      <div class="scores">${axes.map((label,i)=>`<label>${label}
        <input id="part-${i}" type="number" inputmode="numeric" min="0" max="5" step="1" required></label>`).join('')}</div>
    </fieldset>
    <div><label for="memo">初评说明 <small>选填，揭晓后公开</small></label>
      <textarea id="memo" maxlength="500" rows="3"></textarea></div>`,
    'save-entry','上传作品',() => {
      const file = $('#file').files[0];
      const name = $('#name').value.trim();
      if (!file || !file.size || !file.name.toLowerCase().endsWith('.zip')) return '请选择有效的 ZIP 展示包。';
      if (file.size > 24*1024*1024) return '展示包超过 24 MiB，请精简后上传。';
      if (!name) return '请填写模型与技能。';
      const form = new FormData();
      form.set('file',file);
      form.set('name',name);
      form.set('baseline',$('#baseline').checked?'1':'0');
      form.set('parts',JSON.stringify(axes.map((_,i)=>$('#part-'+i).valueAsNumber)));
      form.set('memo',$('#memo').value.trim());
      save(path+'/entries',form,'作品已上传，请预览后审核');
    });
}

function ask(heading, text, action, submit, danger = false) {
  formDialog('confirmation',heading,`<p>${escapeHtml(text)}</p>`,'confirm',action,submit,danger);
}

function changePhase(phase) {
  const {event,entries,anomalies} = detail;
  const n = entries.filter(e=>e.status==='approved').length;
  const excluded = anomalies.filter(a=>a.excluded).length;
  const options = {
    open:['开启投票',`将开放 ${n} 份作品。开启后无法再审核或替换作品，也不能返回草稿。`],
    closed:['封票','封票后将停止接收投票和改分，身份与排名继续保密。封票后无法重新开启。'],
    revealed:['统一揭晓',`将公开作品身份、AI 初评与符合人数门槛的排名。已排除 ${excluded} 个异常会话。揭晓后无法撤回或修改复核结果。`]
  };
  const [label,warning] = options[phase];
  ask(label+'？',`「${event.title}」${warning}`,'确认'+label,
    () => save(eventPath(event.id)+'/phase',{phase},'活动已更新为「'+phases[phase]+'」'),phase!=='open');
}

function setPaused(paused) {
  const {event} = detail;
  const label = paused?'暂停投票':'恢复投票';
  const message = paused?'暂停快评、深评和改分。已提交的票会保留，作品仍可浏览。可在封票或截止前恢复。'
    :'重新接受快评、深评和改分。已提交的票和截止时间保持不变。';
  ask(label+'？',`「${event.title}」${message}`,'确认'+label,
    () => save(eventPath(event.id)+'/pause',{paused},paused?'已暂停投票':'已恢复投票'));
}

function review(id, approve) {
  const entry = detail.entries.find(row=>row.id===id);
  if (!entry) return;
  const path = eventPath(detail.event.id)+'/review';
  const submit = () => save(path,{id,status:approve?'approved':'rejected'},approve?'作品已通过':'作品已驳回');
  if (approve) submit();
  else ask('驳回作品？',`「${entry.name}」将不参与盲评。开启投票前仍可重新审核。`,'确认驳回',submit,true);
}

function moderate(id, excluded) {
  const path = eventPath(detail.event.id)+'/moderate';
  const action = excluded?'排除会话':'恢复计票';
  ask(action+'？',`会话 ${id} 的全部快评与深评将${excluded?'移出':'重新纳入'}统计。`,
    '确认'+action,() => save(path,{id,excluded},excluded?'该会话已排除':'已恢复计票'),excluded);
}

$('#login').onsubmit = event => {
  event.preventDefault();
  save('/login',{key:$('#key').value});
};
$('#logout').onclick = () => save('/logout',{});
$('#retry').onclick = () => refresh();
$('#refresh').onclick = () => refresh();
$('#event-switch').onchange = event => refresh(event.target.value);
$('#create').onclick = () => eventForm(true);
modal.addEventListener('cancel',event => { if (writing) event.preventDefault(); });
modal.addEventListener('close',() => { if (!modal.open) modal.replaceChildren(); });

$('#workspace').addEventListener('click',event => {
  const button = event.target.closest('button');
  if (!button || writing) return;
  const {action,id,phase} = button.dataset;
  if (button.dataset.event) return refresh(button.dataset.event);
  if (button.dataset.tab) return showPanel(button.dataset.tab);
  if (button.dataset.metric) { metric = button.dataset.metric; return renderStats(); }
  if (action === 'create') return eventForm(true);
  if (button.id === 'edit') return eventForm(false);
  if (button.id === 'upload') return uploadForm();
  if (button.id === 'phase') return changePhase(phase);
  if (button.id === 'pause') return setPaused(button.dataset.paused==='true');
  if (action === 'approve' || action === 'reject') return review(id,action==='approve');
  if (action === 'exclude' || action === 'restore') moderate(id,action==='exclude');
});
new ResizeObserver(() => {
  const width = $('#chart').clientWidth;
  if (chart && width && width!==chart.getWidth()) renderStats();
}).observe($('#chart'));
for (const type of ['click','keydown','wheel','touchstart','pointermove']) {
  document.addEventListener(type,() => resumePolling(),{passive:true});
}
document.addEventListener('visibilitychange',() => {
  if (document.hidden) clearTimeout(pollTimer);
  else resumePolling(true);
});
refresh();
