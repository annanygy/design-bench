"""Use throwaway databases with local exhibits, or --demo with only public source."""

import argparse
from hashlib import sha256
import re
from pathlib import Path
import sys
import tempfile
import threading
from zipfile import ZipFile
from io import BytesIO

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.server import make_server
from backend.store import Store
from tools.build_kit import KIT, build
from tools.demo import build_demo
from long_view import check_long_view
from personal import check_personal


def exercise(page, store, base, screenshots, demo):
    page.set_default_timeout(6500)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda msg: errors.append(msg.text[:230]) if msg.type == 'error' else None)
    page.on('request', lambda req: errors.append('Unexpected network origin')
            if req.url.startswith(('http:', 'https:')) and not req.url.startswith(base) else None)
    locate = page.locator

    def action(key):
        locate(f'button[data-action="{key}"]:visible').first.click()

    def visit(path, selector):
        page.goto(base + '#' + path, wait_until='networkidle')
        locate(selector).first.wait_for()

    def frame_edges():
        bounds = locate('.viewport:visible').evaluate_all("""els => els.map(el => {
          const area = el.getBoundingClientRect();
          const frame = el.firstElementChild.getBoundingClientRect();
          return [frame.left-area.left,area.right-frame.right,frame.top-area.top,area.bottom-frame.bottom];
        })""")
        assert bounds and all(abs(l-r)<1 and min(l,r,t,b)>-1 and max(t,b)<2
                              for l,r,t,b in bounds), ('Frame placement', bounds)

    def ready():
        # Hash navigation has no new main-document load event. Check each new frame itself.
        for iframe in locate('iframe').all():
            target = iframe.content_frame.locator('[data-chapter]').first
            target.wait_for()
            target.evaluate("""async el=>{
                await document.fonts.ready;
                for(const img of el.querySelectorAll('img[src]')) await img.decode();
            }""")
        frame_edges()
        page.wait_for_timeout(900)  # Let initial hero transitions settle for the review capture.

    def photo(name):
        if screenshots:
            screenshots.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=screenshots / (name + '.jpg'), quality=90, animations='disabled')

    def widths(name):
        for w, h in [(320,640),(360,800),(390,844),(540,740),(720,900),(960,850),
                     (1024,768),(1280,800),(1440,940),(844,390)]:
            page.set_viewport_size(dict(width=w,height=h))
            issues = page.evaluate("""() => {
              const issues=[];
              for(const node of document.querySelectorAll(
                'body, .studio, .studio-top, .tools, .ballot, .canvas-head, .turn, .shelf-head, .navline, .grading, .doc, .grade-bottom, .bench')) {
                if(node.clientWidth && node.scrollWidth > node.clientWidth + 1)
                  issues.push([node.className,node.scrollWidth,node.clientWidth])
              }
              return issues;
            }""")
            assert not issues, (name,w,issues)
        page.set_viewport_size(dict(width=1440,height=940))

    visit('home','.gallery')
    expect(locate('.gallery a')).to_have_count(11)
    expect(locate('.demo-note')).to_have_count(1 if demo else 0)
    order = locate('.gallery a').evaluate_all('els=>els.map(e=>e.hash)')
    action('next-slide')
    assert locate('.deck a').get_attribute('href') == order[1]
    action('prev-slide')
    action('mobile')
    expect(locate('.gallery.mobile img').first).to_have_attribute('src', re.compile(r'm0\.svg$' if demo else r'm0\.jpg$'))
    action('desktop')
    widths('home')
    print('Homepage, carousel, device previews and responsive widths passed',flush=True)
    visit('blind','.choose')
    widths('blind')
    page.get_by_text('开始快评', exact=True).click()
    expect(locate('iframe')).to_have_count(2)
    ready()
    photo('quick')
    widths('quick')
    action('mobile')
    page.set_viewport_size(dict(width=390,height=844))
    action('focus')
    expect(locate('.canvas:visible')).to_have_count(1)
    action('focus')
    expect(locate('.canvas:visible')).to_have_count(2)
    ready()
    photo('quick-small')
    for i,choice in enumerate(['both','tie','left','right','skip']):
        pair = page.evaluate("async()=> (await fetch('/api/state')).json()")['pair']
        with page.expect_response(lambda r: r.url.endswith('/api/quick')) as resp:
            locate(f'[data-choice="{choice}"]').click()
        after=resp.value.json()
        assert resp.value.ok and after['pair']!=pair and after['quickCount']==min(i+1,4)
        assert after['ratings']=={} and after['results'] is None
        expect(locate('.canvases .canvas').first).to_have_attribute('data-id',after['pair'][0])
    assert after['skipped'] == 1
    print('All quick choices passed',flush=True)
    page.set_viewport_size(dict(width=1440,height=940))
    visit('deep','.strip')
    assert page.url.endswith(order[0])
    visit('home','.gallery')
    assert order == locate('.gallery a').evaluate_all('els=>els.map(e=>e.hash)')
    locate('.gallery a').first.click()
    expect(locate('#total')).to_have_text('—')
    current=order[0].split('/')[1]
    expect(locate('iframe')).to_have_attribute('sandbox','allow-scripts')
    ready()
    photo('deep')
    widths('deep')
    action('long')
    expect(locate('.long-map img')).to_be_visible()
    expect(locate('.long-window')).to_be_visible()
    expect(locate('.long-paper img')).to_be_visible()
    expect(locate('.long-info')).to_contain_text('1280 ×')
    locate('.long-map').click()
    assert locate('.long-scroll').evaluate('e=>Math.abs((e.scrollTop+e.clientHeight/2)/e.scrollHeight-.5)<.02')
    photo('long-desktop')
    action('grid')
    locate('.chapters button').nth(2).click()
    expect(locate('iframe')).to_have_count(1)
    frame=page.frame_locator('iframe')
    frame.locator('[data-chapter]').first.wait_for()
    expect(frame.locator('[data-chapter]').nth(2)).to_be_in_viewport()
    action('expand')
    expect(locate('.expanded')).to_be_visible()
    page.keyboard.press('Escape')
    expect(locate('.expanded')).to_have_count(0)
    locate('[data-point="0"]').click()
    expect(locate('#total')).to_have_text('0')
    action('split')
    locate('[data-axis="0"][data-point="3"]').click()
    expect(locate('[data-action="submit"]')).to_be_disabled()
    memo='=1+1 <b>好</b>, "quote"\n第二行'
    locate('#memo').fill(memo)
    page.reload(wait_until='networkidle')
    expect(locate('#memo')).to_have_value(memo)
    expect(locate('[data-axis="0"][data-point="3"]')).to_have_attribute('aria-pressed','true')
    action('direct')
    expect(locate('#total')).to_have_text('0')
    action('split')
    for axis in [1,2,3]:
        locate(f'[data-axis="{axis}"][data-point="5"]').click()
    expect(locate('#total')).to_have_text('18')
    with page.expect_response(lambda r:r.url.endswith('/api/rating')) as resp:
        action('submit')
    vote=resp.value.json()['ratings'][current]
    assert vote['parts']==[3,5,5,5] and vote['memo']==memo and vote['score']==18
    expect(locate('.strip small')).to_have_count(1)
    action('dual')
    expect(locate('.canvas')).to_have_count(2)
    widths('dual')
    other=locate('.canvas').last.get_attribute('data-id')
    locate('[data-action="target"]').last.click()
    expect(locate('.grading')).to_be_visible()
    assert page.url.endswith(other)
    assert locate('.grading h2').inner_text() == '作品 A'
    action('fold')
    action('dual')
    locate('.strip button').first.click()
    action('reset')
    expect(locate('#total')).to_have_text('18')
    expect(locate('#memo')).to_have_value(memo)
    locate('[data-axis="0"][data-point="4"]').click()
    locate('[data-axis="1"][data-point="4"]').click()
    expect(locate('#total')).to_have_text('18')
    expect(locate('[data-action="submit"]')).to_be_enabled()
    action('direct')
    locate('[data-axis="-1"][data-point="19"]').click()
    action('submit')
    expect(locate('.status')).to_have_text('1 / 11 已评')
    visit('mine','.rating-list article')
    expect(locate('.rating-list p').first).to_have_text(memo)
    expect(locate('.rating-list p b')).to_have_count(0)
    expect(locate('.rating-list strong')).to_have_text('19 / 20')
    with page.expect_download() as export:
        action('csv')
    csv=export.value.path().read_text(encoding='utf-8-sig')
    assert "'=1+1" in csv and '设计方法' not in csv
    locate('.tabs [href="#mine/quick"]').click()
    expect(locate('.history tbody tr')).to_have_count(5)
    with page.expect_download() as export:
        locate('[data-kind="quick"]').click()
    quick_csv=export.value.path().read_text(encoding='utf-8-sig')
    assert len(quick_csv.splitlines())==6 and '我的选择' in quick_csv
    assert '评分方式' not in quick_csv and '1+1' not in quick_csv
    locate('.tabs [href="#mine/deep"]').click()
    expect(locate('.rating-list strong')).to_have_text('19 / 20')
    assert store.manage('stats')['deepCount']==1
    print('Draft persistence, chapter jump, split and zero grades, edit, escape and CSV passed',flush=True)
    for path,selector in [('mine','.rating-list'),('join','#prompt'),('method','.rubric'),('ranking','.locked')]:
        visit(path,selector)
        widths(path)
    archive=page.request.get(base+'kit.zip').body()
    assert archive==build()
    report=page.request.get(base+'validation.json').json()
    assert report['kit_sha256']==sha256(archive).hexdigest()
    assert report['brief_sha256']==sha256(page.request.get(base+'brief.md').body()).hexdigest()
    assert {x['id'] for x in report['reports']}==set(store.entries)
    if demo:
        assert report['demo'] and all(len(x['checks'])==2 and
              {c['width'] for c in x['checks']}=={390,1280} for x in report['reports'])
        visit('method','.rubric')
        expect(locate('a[href="/validation.json"]')).to_have_count(0)
    else:
        assert not report.get('demo')
        assert all(len(x['checks'])==9 and not any(c['errors'] for c in x['checks']) for x in report['reports'])
    with ZipFile(BytesIO(archive)) as kit:
        assert set(kit.namelist())==set(KIT)
        assert kit.read('challenges/headphones/brief.md')==page.request.get(base+'brief.md').body()
    page.set_viewport_size(dict(width=390,height=844))
    visit('deep','.turn')
    expect(locate('.viewport')).to_have_attribute('data-device','mobile')
    frame_edges()
    action('grade')
    locate('[data-point="15"]').click()
    photo('grade-small')
    action('submit')
    expect(locate('.status')).to_have_text('2 / 11 已评')
    visit('mine','.rating-list')
    assert '手机预览' in locate('.rating-list').inner_text()
    print('Phone submission and downloadable kit passed',flush=True)

    # Only the local, disposable database is used to exercise the reveal gate.
    for i in range(4):
        token=store.issue_session(None)
        store.state(token,'rating',dict(id=current,score=10+i,parts=None,mode='direct',memo='private',device='desktop'))
    store.manage('close')
    visit('ranking','.locked')
    assert '已封票' in locate('.locked').inner_text()
    visit('deep','.turn')
    action('grade')
    expect(locate('[data-action="submit"]')).to_have_count(0)
    store.manage('reveal')
    visit('ranking','table')
    expect(locate('tbody tr')).to_have_count(11)
    expect(locate('tbody tr:first-child td:first-child')).to_have_text('1')
    expect(locate('tbody tr:nth-child(2) td:first-child')).to_have_text('—')
    assert '13.0' in locate('tbody tr:first-child').inner_text()
    assert 'private' not in locate('body').inner_text()
    widths('ranking')
    page.get_by_text('快速偏好',exact=True).click()
    expect(locate('thead')).to_contain_text('偏好率')
    assert 'null' not in locate('tbody').inner_text()
    assert 'NaN' not in locate('tbody').inner_text()
    visit('mine','.rating-list')
    assert '与大众平均相差' in locate('.figures').inner_text()
    assert '6.0' in locate('.figures').inner_text()
    print('Close, reveal, threshold, ranking and own differences passed',flush=True)
    assert not errors, errors[:10]


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--demo',action='store_true',help='Use only the synthetic public fixtures')
    parser.add_argument('--screenshots',type=Path)
    args=parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        root=Path(tmp)/'demo' if args.demo else ROOT
        if args.demo:
            build_demo(root)
        store=Store(Path(tmp)/'browser.db',root/'private/round.json')
        with make_server(store,0,root/'web',demo=args.demo) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            browser=pw.chromium.launch(headless=True,args=['--use-mock-keychain'])
            try:
                personal=Store(Path(tmp)/'personal.db',root/'private/round.json')
                with make_server(personal,0,root/'web',demo=args.demo) as reports:
                    threading.Thread(target=reports.serve_forever,daemon=True).start()
                    try:
                        check_personal(browser,f'http://127.0.0.1:{reports.server_port}/',personal,args.screenshots)
                    finally:
                        reports.shutdown()
                page=browser.new_page(viewport=dict(width=1440,height=940),locale='zh-CN')
                base=f'http://127.0.0.1:{server.server_port}/'
                review=browser.new_page(viewport=dict(width=1440,height=940),locale='zh-CN')
                check_long_view(review,base,args.screenshots)
                review.close()
                exercise(page,store,base,args.screenshots,args.demo)
            finally:
                browser.close()
                server.shutdown()


if __name__=='__main__':
    main()
