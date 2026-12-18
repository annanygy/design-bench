import { $, cover, notify } from './ui.js';

// These are the actual chapter offsets measured at each capture width. The
// on-screen chapter labels alone don't describe the different section heights.
let reports;
async function chapterAt(entry, image, fraction) {
  if (!entry.layouts && !reports) {
    reports=fetch('/validation.json').then(response=>{
      if (!response.ok) throw new Error('长图章节记录加载失败');
      return response.json();
    }).then(data=>new Map(data.reports.map(r=>[r.id,r.checks])))
      .catch(error=>{ reports=null; throw error; });
  }
  const checks=entry.layouts || (await reports).get(entry.id);
  const capture=checks?.find(c=>c.viewport[0]===image.naturalWidth &&
    c.width===image.naturalWidth && c.height===image.naturalHeight);
  if (!capture || capture.chapters.length!==entry.chapters.length) {
    throw new Error('长图与章节记录不匹配');
  }
  const y=fraction*capture.height;
  return Math.max(0,capture.chapters.findLastIndex(top=>top<=y));
}

export function longPreview(entry,device) {
  const src=cover(entry,device,'-full');
  const name='作品 '+entry.label;
  return `<div class="long ${device}">
    <div class="long-body">
      <div class="long-map" title="点击或拖动定位" aria-hidden="true">
        <img src="${src}" alt="" draggable="false"><div class="long-window"></div>
      </div>
      <div class="long-scroll" role="region" aria-label="${name} 完整长图" tabindex="0">
        <button class="long-paper" aria-label="在${name}实稿中查看对应章节">
          <img src="${src}" alt="${name} 长图" draggable="false">
        </button>
      </div>
    </div>
    <div class="long-info"><span></span><span>拖动左图定位<span>　·　点击大图进入实稿</span></span></div>
  </div>`;
}

export function mountLong(panel,entry,positions,jump) {
  const map=$('.long-map',panel), box=$('.long-window',map);
  const scroll=$('.long-scroll',panel), paper=$('.long-paper',scroll), image=$('img',paper);
  const key=image.src;
  function update() {
    const {scrollTop,scrollHeight,clientHeight}=scroll;
    if (!clientHeight || !image.naturalWidth) return;
    const max=scrollHeight-clientHeight;
    const top=Math.max(0,Math.min(max,scrollTop));
    if (max>0) positions.set(key,top/max);
    box.style.height=(100*clientHeight/scrollHeight)+'%';
    box.style.top=(100*top/scrollHeight)+'%';
  }
  function fit() {
    if (!scroll.clientHeight || !image.naturalWidth) return;
    scroll.scrollTop=(positions.get(key) || 0)*(scroll.scrollHeight-scroll.clientHeight);
    update();
  }
  function loaded() {
    const {naturalWidth:w,naturalHeight:h}=image;
    if (!w || !h) {
      panel.textContent='长图未能加载，请切换到实稿或全览。';
      return;
    }
    map.style.setProperty('--ratio',w/h);
    $('.long-info span',panel).textContent=w+' × '+h;
    fit();
  }
  if (image.complete) loaded();
  else image.onload=image.onerror=loaded;
  scroll.onscroll=update;

  // Preserve the point under the pointer when grabbing the box. A click
  // elsewhere centers the requested part of the image in the large pane.
  let grab=0;
  function move(event) {
    const bounds=map.getBoundingClientRect();
    if (bounds.height) scroll.scrollTop=(event.clientY-bounds.top)/bounds.height*scroll.scrollHeight-grab;
    update();
  }
  map.onpointerdown=event=>{
    if (event.button!==0 || !event.isPrimary) return;
    map.setPointerCapture(event.pointerId);
    const rect=box.getBoundingClientRect();
    grab=rect.height && event.clientY>=rect.top && event.clientY<=rect.bottom
      ? (event.clientY-rect.top)/rect.height*scroll.clientHeight : scroll.clientHeight/2;
    move(event);
  };
  map.onpointermove=event=>{
    if (map.hasPointerCapture(event.pointerId)) move(event);
  };
  paper.onclick=async event=>{
    const rect=image.getBoundingClientRect();
    if (!rect.height || !image.naturalHeight) return;
    const y=event.detail ? event.clientY-rect.top : scroll.scrollTop+scroll.clientHeight/2;
    let index;
    try {
      index=await chapterAt(entry,image,y/rect.height);
    } catch (error) {
      if (panel.isConnected) notify(error.message+'，请从全览进入对应章节');
      return;
    }
    if (panel.isConnected && panel.clientWidth) jump(entry.id,index);
  };
  return fit;
}
