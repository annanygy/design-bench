export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const icons = {
  next:'M9 5l7 7-7 7', prev:'M15 5l-7 7 7 7', arrow:'M3 12h17m-7-7 7 7-7 7',
  up:'M5 19 19 5M6 5h13v13', down:'M5 9l7 7 7-7',
  close:'M5 5l14 14M5 19 19 5', menu:'M3 6h18M3 12h18M3 18h18',
  desktop:'M4 3h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM12 17v4m-4 0h8',
  mobile:'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2ZM11 18.5h2',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  live:'M3 3h18v18H3zM3 8h18M6 5.5h.1M9 5.5h.1M10 11.5l3 7 1.2-2.8L17 14z',
  sheet:'M5 2h14v20H5zM9 7h6m-6 4h6m-6 4h4',
  compare:'M3 5h7v14H3zM14 5h7v14h-7z',
  expand:'M3 9V3h6m6 0h6v6m0 6v6h-6M3 15v6h6',
  reload:'M20 10a8 8 0 1 0 0 5M20 4v6h-6',
  tick:'M4 12l5 5L20 6', save:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  quick:'M13.5 2 4 14h7L10 22l10-13h-7z',
  sliders:'M3 7h3m4 0h11M3 17h11m4 0h3M6 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  vote:'M4 5h3m10 0h3v16H4V5m4-2h8v4H8zM8 14l3 3 5-6',
  heart:'M12 21C10 19 2 14 2 8a5.2 5.2 0 0 1 10-2 5.2 5.2 0 0 1 10 2c0 6-8 11-10 13Z',
  skip:'M4 4l12 8-12 8zM20 4v16', tie:'M4 9h16M4 15h16',
  lock:'M4 10h16v11H4zM7 10V7a5 5 0 0 1 10 0v3m-5 5v2',
  phones:'M3 15v-3a9 9 0 0 1 18 0v3M3 14q0-2 2-2h2v9H5q-2 0-2-2zM21 14q0-2-2-2h-2v9h2q2 0 2-2z',
  copy:'M9 8h12v13H9zM5 16H3V3h12v2', back:'M21 12H4m7-7-7 7 7 7',
};
export function icon(name, size=18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" focusable="false" aria-hidden="true"
    fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
}
export function iconButton(action, name, label, extra='') {
  return `<button class="icon-btn" data-action="${action}" title="${label}" aria-label="${label}" ${extra}>${icon(name)}</button>`;
}
export const logo = '<a class="logo" href="#home"><img src="/mark.svg" width="36" height="33" alt="">DesignBench</a>';
export const axes = ['产品设计','网页设计','商业合理性','完整体验'];
export const details = ['外观、用料和细节能否让你相信这是一件真实产品？','每一屏的文字、图片和动效是否清楚、有节奏？','看完后，你能说出它为什么值 3,299 元吗？','从浏览、试听到加入和移出购物袋，操作顺畅吗？'];
export const entryUrl = (entry, path='index.html') =>
  (entry.base || (entry.origin || '') + '/exhibits/' + entry.id + '/') + path;
export const cover = (entry, device='desktop', chapter=0) => entryUrl(entry, (device==='mobile'?'m':'d') + chapter + (entry.demo || entry.ext==='svg'?'.svg':'.jpg'));
export const gradeCount = state => Object.keys(state.ratings).length;
export const phaseText = state => ({open:'盲评中', paused:'投票已暂停', closed:'已封票', revealed:'已揭晓'})[state.phase];
export function deviceControl(device) {
  return `<div class="segments devices" role="group" aria-label="预览设备">${['desktop','mobile'].map((type,i) => {
    const label = i ? '手机' : '桌面';
    return `<button data-action="${type}" title="${label}预览" aria-label="${label}预览" aria-pressed="${type===device}">${icon(type,17)}<span>${label}</span></button>`;
  }).join('')}</div>`;
}
export function nextId(state, current) {
  const index = state.entries.findIndex(e => e.id===current);
  const order = state.entries.slice(index+1).concat(state.entries.slice(0,index+1));
  return (order.find(e => !state.ratings[e.id]) || order[0]).id;
}
let timer;
export function notify(message) {
  const el = $('#notice');
  el.textContent = message;
  el.classList.add('visible');
  clearTimeout(timer);
  timer = setTimeout(() => el.classList.remove('visible'), 2000);
}

export const quickRate = r => {
  if(r.wins==null) return null;
  const n=r.wins+r.losses+r.ties;
  return n ? 100*(r.wins+r.ties/2)/n : null;
};
export const coverLink = e => `<a class="small-cover" href="#deep/${e.id}"><img src="${cover(e)}" alt="">作品 ${e.label}</a>`;

export function csvButton(kind,compact=false) {
  const label='导出'+({quick:'快评记录',preference:'偏好榜',deep:'深评'})[kind]+' CSV';
  return `<button class="${compact?'quiet':'button light'}" data-action="csv" data-kind="${kind}" aria-label="${label}" title="${label}">${icon('save',16)}${compact?'导出':label}</button>`;
}
