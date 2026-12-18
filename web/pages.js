import { axes, details, coverLink, esc, icon, phaseText, quickRate } from './ui.js';
const intro = (title, sub) => `<div class="intro"><h1>${title}</h1><p>${sub}</p></div>`;
const dash = '—';
const fixed = num => num==null ? dash : num.toFixed(1);
const delta = num => num==null ? dash : (num>0?'+':'')+fixed(num);
const sameRound = '<a class="button primary" href="#blind">进入盲评 '+icon('arrow')+'</a>';

export function ranking(state, quick) {
  const {results,phase,entries,threshold} = state;
  const heading=intro('评测排行榜',state.online?esc(state.event.title):state.demo?'演示样例　／　模拟数据仅用于流程测试':'第 01 期　／　高端耳机官网　·　自由设计邀请展示');
  if (!results) return `<div class="bound doc">${heading}<section class="locked">
    ${icon('lock',36)}<h2>${phase==='paused'?phaseText(state):phase==='open'?'盲评进行中':'本期已封票，等待揭晓'}</h2>
    <p>${state.demo?'演示模式只提供个人结果。公开榜单需在正式场次封票并揭晓后查看。':`封票并统一揭晓后，这里会显示作品身份、快评偏好与深评成绩。<br>至少 ${threshold} 名有效评审参与的作品才会进入对应榜单。`}</p>
    <div class="actions">${phase==='open'?sameRound:''}<a href="#mine/quick" class="button light">我的快评结果</a><a href="#mine/deep" class="button light">我的深评结果</a></div>
    </section></div>`;
  const base=Object.values(results).find(r=>r.baseline);
  const value=r=>quick?quickRate(r):r.mean;
  const count=r=>quick?r.quickVoters:r.count;
  const valid=r=>count(r)>=threshold;
  const order=entries.map(e=>({...results[e.id],...e})).sort((a,b)=>Number(valid(b))-Number(valid(a)) || (value(b)??-1)-(value(a)??-1));
  const columns=quick?['偏好率','有效人数','胜 / 平 / 负','其中都喜欢']:['均分','有效人数','分数范围','AI 初评','较无技能'];
  const position=r=>valid(r)?order.findIndex(o=>value(o)===value(r))+1:dash;
  return `<div class="bound doc">${heading}
    <nav class="tabs"><a aria-current="${!quick}" href="#ranking">深度评分</a><a aria-current="${quick}" href="#ranking/quick">快速偏好</a></nav>
    <p class="footnote">每稿至少 ${threshold} 名有效评审，未达门槛的作品只展示参与人数与初评，不公布该模式的投票结果。${quick?'偏好率按胜场加一半平局除以有效场次计算。「都喜欢」和「难分高下」计为平局，跳过不计。':'满分 20 分。分数范围为实得最低至最高分。与无技能稿的均分差仅供参考，两稿均达门槛时才展示。'}</p>
    <div class="table-scroll" tabindex="0"><table>
      <thead><tr><th>名次</th><th>作品</th><th>设计方法</th>${columns.map(l=>`<th>${l}</th>`).join('')}</tr></thead>
      <tbody>${order.map(r=>`<tr>
      <td>${position(r)}</td><td>${coverLink(r)}</td><td>${esc(r.name)}</td>
      ${quick?`<td>${value(r)==null?dash:fixed(value(r))+'%'}</td><td>${count(r)}</td><td>${valid(r)?[r.wins,r.ties,r.losses].join(' / '):dash}</td><td>${r.both??dash}</td>`:
        `<td>${fixed(r.mean)}</td><td>${count(r)}</td><td>${r.low!=null?r.low+' – '+r.high:dash}</td><td>${r.score}</td><td>${!r.baseline && valid(r) && base && valid(base)?delta(r.mean-base.mean):dash}</td>`}
        </tr>`).join('')}</tbody></table></div>
    <p class="footnote">按匿名浏览器会话估计人数。${state.online?'':'本期每种方法只做了一稿，执行上下文和生图次数未严格统一。'}成绩只反映本次展示，无法推断模型或技能的平均收益。</p>
    <h2>AI 初评记录</h2><p>评审时已知设计方法。四项依次为${axes.join('、')}。</p>
    ${entries.map(e => {
      const r=results[e.id];
      return `<details><summary>作品 ${e.label}　${esc(r.name)}　${r.score} 分</summary><p>${r.parts.join(' / ')}　${esc(r.memo)}</p></details>`;
    }).join('')}</div>`;
}

const instruction='请先阅读 challenges/headphones/brief.md 和 runner/prompts/pair.md。用当前模型和独立上下文，分别完成无设计技能的基线稿与启用指定版本技能的实验稿。保持素材和时间规则一致，记录每次尝试。逐稿执行验收和打包，身份信息单独保存。';
export function join() {
  return `<div class="bound doc prose">${intro('用你的模型做同一道题','第一期开放自由设计复测。用自己的客户端生成作品，工具在本机验收，无需向 DesignBench 提供 API Key。')}
    <div class="actions"><a class="button primary" download href="/kit.zip">${icon('save')} 下载复测工具包</a>
    <a class="button light" download href="/brief.md">仅下载考题</a></div>
    <section><h2>先交给你的 AI</h2>
    <p>解压工具包，把目录交给你使用的编程助手。先指定要对比的技能及其版本，再发送下面的指令。</p>
    <blockquote id="prompt">${instruction}</blockquote>
    <button class="link" data-action="copy">${icon('copy',16)}复制指令</button></section>
    <section><h2>在本机验收</h2><p>按工具包内的 runner/README.md 准备 Python 和 Chromium。在解压目录运行以下命令，将 ./site 换成作品目录。只对可信的本地代码执行验收。</p>
    <pre>python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r runner/requirements.txt
python3 -m playwright install chromium
python3 runner/run.py check ./site --out ./results/check</pre></section>
    <section><h2>准备匿名作品包</h2><p>复制 skill-registry/run.example.json 为 run.json，填写本次运行记录。每份作品单独放在一个输出目录里。</p>
    <pre>python3 runner/run.py pack ./site --record ./run.json --out ./results/entry</pre>
    <p>检查 anonymous.zip 里的网页、图片和报告是否泄露身份，另行保管 private.json。目前由活动管理员接收并审核展示包，请勿在盲评期把身份记录和作品一起公开。</p></section>
    </div>`;
}

export function method(state) {
  return `<div class="bound doc prose">${intro('评测方法与实验记录',state.online?esc(state.event.title):state.demo?'演示样例　／　高端耳机官网':'第 01 期　／　高端耳机官网　·　'+phaseText(state))}
    ${state.demo?`<section><h2>体验评审流程</h2><p>本次演示使用 11 份程序生成的配色样例。每份使用相同的版式和四个章节，可切换设备、滚动长图并跳回页面。未提供试听和购物袋。演示分数只留在临时库。</p></section>`:`<section><h2>相同规格，${state.entries.length} 种设计</h2>
    <p>为虚构音频品牌「聆川 LYNORA」设计 H1 旗舰耳机官网。定价 3,299 元，40 mm 动圈、主动降噪、双设备连接与最长 32 小时降噪续航是统一条件。外观、配色、插画、图片和交互由各稿自行设计。</p>
    <p>每稿都能滚动、试听或交互，购物袋仅作演示，没有真实交易。桌面和手机预览分别以 1280 和 390 像素宽度呈现，模拟预览不等同于真机测试。</p>
    <a class="link" href="/brief.md" download>下载完整原题 ${icon('save',16)}</a></section>`}
    <section><h2>快速偏好与深度评分</h2>
    <p>任选一种方式提交一次，就能查看和导出该模式的个人结果。<a href="#mine/quick">快评结果</a>与<a href="#mine/deep">深评结果</a>分别保留，公开榜单在揭晓后开放。</p>
    <p>快评随机配对，左右顺序也随机。偏好一方计该方一胜，「都喜欢」和「难分高下」分别记录，计算偏好率时双方各得半分。跳过不计票，同一组合不会重复。</p>
    <p>深评可以直接给 0–20 分，或按下列四项各给 0–5 分。两种方式只计最后提交的一票。评语随提交保存在评分服务，未提交的输入只保存在当前浏览器。请勿填写隐私信息。</p>
    <dl class="rubric">${axes.map((a,i)=>`<div><dt>${a}</dt><dd>${details[i]}</dd></div>`).join('')}</dl>
    <p>同一浏览器通过匿名 Cookie 续评。清除 Cookie 或更换浏览器可以产生新身份。两种榜单独立统计，每份作品在相应模式下达到 ${state.threshold} 个有效会话才排名，同分并列。</p></section>
    ${state.online?`<section><h2>本场评测</h2><p>管理员在开放投票前审核作品，截止后锁定投票。仅在统一揭晓后显示作品身份和初评。短时间内连续投票等异常情况会交由人工复核。</p><a href="#join" class="link">获取复测工具</a></section>`:state.demo?`<section><h2>开展自己的复测</h2><p>演示数据仅描述样例的章节位置。要验证真实作品，下载考题与复测工具，在本机运行独立验收。</p><a class="link" href="#join">取得考题及复测工具 ${icon('arrow',16)}</a></section>`:`<section><h2>本期能说明什么</h2>
    <p>本期为自由设计邀请展示，每种方法只做一稿，部分作品共用购物袋、播放等代码。图像生成次数和执行上下文没有严格统一，也未逐稿登记精确模型版本。AI 初评时知道作品身份，揭晓后可与自己的评分对照。</p>
    <p>本期比较的是这 11 份成品。要判断技能带来的提升，还需固定模型、版本、素材与预算，分别在独立上下文重复生成基线稿和技能稿，并保留全部结果。</p></section>
    <section><h2>自动化验收记录</h2><p>离线 Chromium 在 320、360、390、430、768、900、1024、1280、1440 共九种宽度运行。11 稿共 99 组记录，检查了章节高度、横向溢出、图片解码及购物袋增减、重开和金额。个别作品的额外布局与性能检查仍有未通过项。</p>
    <p>原稿按文件 SHA-256 核对后导入。预览页适配了章节跳转与缩放，查看原始布局请从深评页另开实稿。</p>
    <p>下载包内的工具对 11 份匿名副本重新验收，报告按作品网址中的 12 位标识记录每个窗口的页面宽高、章节位置和购物袋结果。它不衡量审美质量。</p>
    <div class="actions"><a class="button light" download href="/validation.json">下载验收报告 ${icon('save',16)}</a><a class="link" href="#join">取得考题及复测工具 ${icon('arrow',16)}</a></div></section>`}
  </div>`;
}
