"""Exercise a fresh local Worker and disposable D1/KV state without cloud credentials."""
import argparse
from contextlib import contextmanager
from datetime import datetime, timedelta
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from urllib.error import HTTPError

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def service(root, invite=False):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    origin = f'http://127.0.0.1:{port}'
    process = subprocess.Popen([sys.executable, '-B', 'local.py', '--port', str(port),
                                '--temporary', root, *(['--invite'] if invite else [])],
                               cwd=ROOT, start_new_session=True)
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        for _ in range(240):
            if process.poll() is not None:
                raise RuntimeError('Worker stopped before the test')
            try:
                with opener.open(origin+'/api/state', timeout=1) as res:
                    if not invite and json.load(res) == {'online':True, 'events':[]}:
                        break
            except HTTPError as e:
                if invite and e.code==401 and json.load(e).get('invite'):
                    break
            except OSError:
                pass
            time.sleep(.25)
        else:
            raise TimeoutError('Local Worker did not return a fresh database')
        yield origin, f'http://localhost:{port}'
    finally:
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGINT)
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()


def check(browser, origin, display, folder, screenshots, invite=False):
    owner = browser.new_page(viewport={'width':1440, 'height':960})
    visitor = browser.new_page(viewport={'width':1366, 'height':920})
    errors = []
    for page in (owner, visitor):
        page.set_default_timeout(8000)
        page.on('pageerror', lambda e: errors.append(e.name))
    admin = owner.request
    guest = visitor.request
    headers = {'Origin':origin, 'X-DesignBench':'1'}
    events = origin+'/api/admin/events'

    def shot(page, name):
        if screenshots:
            screenshots.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=screenshots/(name+'.png'), full_page=True)

    def submit(page, selector, status=200):
        with page.expect_response(lambda r:r.request.method=='POST') as res:
            page.locator(selector).click()
        assert res.value.status == status, (selector, res.value.status)
        return res.value.json()

    def confirm(selector):
        owner.locator(selector).click()
        submit(owner, '#confirm')
        expect(owner.locator('dialog')).not_to_be_visible()

    def post(url, data, status=200, client=admin):
        response = client.post(url, data=data, headers=headers)
        assert response.status == status, (response.status, status)
        return response.json()

    assert guest.get(events).status == 401
    assert guest.get(display+'/api/state').status == 404
    assert guest.get(display+'/admin/').status == 404
    assert guest.get(origin+'/validation.json').status == 404
    assert guest.post(events, data={}, headers={**headers, 'Origin':display}).status == 403
    post(origin+'/api/admin/login', {'key':'invalid'}, 401, guest)
    if invite:
        visitor.set_viewport_size({'width':390,'height':844})
        visitor.goto(origin+'/')
        visitor.locator('#code').wait_for()
        shot(visitor,'invitation')
        assert guest.get(origin+'/api/state').status==401
        assert guest.get(origin+'/kit.zip').status==403
        visitor.locator('#code').fill('wrong')
        submit(visitor,'#invite-form button',403)
        visitor.locator('#code').fill((folder/'service/online-invite.key').read_text().strip())
        submit(visitor,'#invite-form button')
        expect(visitor.locator('main h1')).to_have_text('投票暂未开放')
        assert guest.get(origin+'/kit.zip').status==200
        visitor.set_viewport_size({'width':1366,'height':920})
    owner.goto(origin+'/admin/')
    owner.locator('#key').wait_for()
    # Keep the generated owner key out of logs, traces and screenshots.
    owner.locator('#key').fill((folder/'service/online-owner.key').read_text().strip())
    submit(owner, '#login-submit')
    owner.locator('#create').click()
    owner.locator('#title').fill('高端耳机官网 · 自由设计')
    uid = submit(owner, '#save-event', 201)['id']
    path = events+'/'+uid
    state = origin+'/api/state?event='+uid
    public = origin+'/?event='+uid
    rating = origin+'/api/rating?event='+uid
    quick = origin+'/api/quick?event='+uid
    owner.locator('#edit').click()
    owner.locator('#deadline').fill((datetime.now()+timedelta(days=2)).strftime('%Y-%m-%dT%H:%M'))
    submit(owner, '#save-event')
    assert admin.get(path).json()['event']['deadline']
    assert guest.get(state).status == 404
    assert guest.get(origin+'/api/state').json()['events'] == []
    post(path+'/phase', {'phase':'open'}, 409)
    ids = []
    for i in range(5):
        owner.locator('#upload').click()
        owner.locator('#file').set_input_files(folder/f'samples/demo-{i%3+1}.zip')
        owner.locator('#name').fill(f'实验组 {i+1} · '+('设计技能' if i else '无技能'))
        if not i:
            owner.locator('#baseline').check()
        for j in range(4):
            owner.locator(f'#part-{j}').fill(str(4+i%2))
        owner.locator('#memo').fill('统一初评说明')
        key = submit(owner, '#save-entry', 201)['id']
        ids.append(key)
        selector = f'[data-id="{key}"]'
        if not i:
            preview = owner.locator('[data-action=preview]'+selector).get_attribute('href')
            assert preview.startswith(display+'/preview/') and guest.get(preview).status == 200
            assert guest.get(f'{display}/exhibits/{key}/index.html').status == 404
        if i<4:
            submit(owner, '[data-action=approve]'+selector)
        else:
            post(path+'/phase', {'phase':'open'}, 409)
            confirm('[data-action=reject]'+selector)
    confirm('#phase[data-phase=open]')
    expect(owner.locator('#stats')).to_be_visible()
    assert guest.get(f'{display}/exhibits/{ids[-1]}/index.html').status == 404
    post(path+'/review', {'id':ids[-1], 'status':'approved'}, 409)
    print('Owner-only activity, review, host isolation and opening passed', flush=True)

    visitor.goto(public)
    expect(visitor.locator('.gallery a')).to_have_count(4)
    raw = guest.get(state)
    assert '实验组' not in raw.text() and '统一初评说明' not in raw.text()
    before = raw.json()
    assert before['results'] is None and len(before['entries']) == 4
    visitor.goto(public+'#quick')
    expect(visitor.locator('iframe')).to_have_count(2)
    assert visitor.locator('iframe').first.get_attribute('src').startswith(
        display+('/review/' if invite else '/exhibits/'))
    if invite:
        assert guest.get(f'{display}/exhibits/{ids[0]}/index.html').status==404
        assert guest.get(before['entries'][0]['base']+'index.html').status==200
    # Simulate only the external widget and the server's initial challenge.
    # The retry must reach the real local voting endpoint exactly once.
    attempts = []

    def prompt(route):
        token = route.request.headers.get('x-turnstile-token')
        attempts.append(bool(token))
        if token:
            route.continue_()
        else:
            route.fulfill(status=403,json={'siteKey':'test-widget'})

    visitor.route('https://challenges.cloudflare.com/**',lambda route:route.fulfill(
        content_type='application/javascript',body="""
        const challenges = ['600010','300010'];
        window.turnstile = {
          render(el, opts) {
            if(challenges.length) {
              opts['error-callback'](challenges.shift());
              return 1;
            }
            if(opts.sitekey==='test-widget' && opts.action==='vote') opts.callback('test-answer');
            return 1;
          },
          remove() {}
        };"""))
    visitor.route('**/api/quick?*',prompt)
    for _ in range(2):
        with visitor.expect_response(lambda r:r.url==quick and r.status==403):
            visitor.locator('[data-choice=left]').click()
        expect(visitor.locator('#notice')).to_contain_text('未通过人机验证，本次未计票')
        expect(visitor.locator('.studio')).not_to_have_attribute('aria-busy','true')
        assert attempts==[False] and guest.get(state).json()['quickCount']==0
        attempts.clear()
    with visitor.expect_response(lambda r:r.url==quick and r.status==200) as submitted:
        visitor.locator('[data-choice=left]').click()
    after = submitted.value.json()
    visitor.unroute('**/api/quick?*',prompt)
    assert attempts==[False,True]
    assert after['quickCount'] == 1 and not after['ratings']
    post(quick, {'pair':before['pair'], 'choice':'left'}, 409, guest)
    visitor.goto(public+'#mine/quick')
    with visitor.expect_download() as csv:
        visitor.locator('[data-kind=quick]').click()
    assert '我的选择' in csv.value.path().read_text()
    visitor.goto(public+'#deep/'+ids[0])
    visitor.locator('[data-action=long]').click()
    expect(visitor.locator('.long-info')).to_contain_text('1280 ×')
    visitor.locator('.long-map').click()
    visitor.locator('.long-paper').click()
    expect(visitor.locator('iframe')).to_have_attribute('sandbox','allow-scripts')
    visitor.frame_locator('iframe').locator('[data-chapter]').first.wait_for()
    visitor.locator('[data-point="18"]').click()
    visitor.locator('#memo').fill('评论只给本人')
    # A quota rejection may be non-JSON. Never lose text or automatically retry.
    visitor.route('**/api/rating?*',lambda route:route.fulfill(status=429,body='Throttled'), times=1)
    with visitor.expect_response(lambda r:r.url==rating and r.status==429):
        visitor.locator('[data-action=submit]').click()
    expect(visitor.locator('#notice')).to_contain_text('提交暂时受限')
    expect(visitor.locator('#memo')).to_have_value('评论只给本人')
    assert guest.get(state).json()['ratings']=={}
    # Exercise a pause from a stale editor, with separate guest/owner sessions.
    assert guest.post(path+'/pause',headers=headers,data={'paused':True}).status==401
    confirm('#pause[data-paused=true]')
    submit(visitor, '[data-action=submit]', 409)
    expect(visitor.locator('.grading')).to_contain_text('投票已暂停')
    paused = guest.get(state).json()
    assert paused['phase']=='paused' and paused['ratings']=={} and paused['quickCount']==1
    post(quick, {'pair':after['pair'],'choice':'tie'}, 409, guest)
    visitor.frame_locator('iframe').locator('[data-chapter]').first.wait_for()
    confirm('#pause[data-paused=false]')
    visitor.locator('[data-action=retry]').click()
    expect(visitor.locator('#memo')).to_have_value('评论只给本人')
    assert guest.get(state).json()['pair']==after['pair']
    after = submit(visitor, '[data-action=submit]')
    assert after['ratings'][ids[0]]['score'] == 18
    for _ in range(5):
        after = post(quick, {'pair':after['pair'], 'choice':'tie'}, client=guest)
    assert after['quickCount']==6
    other = browser.new_context()
    if invite:
        assert other.request.get(state).status==401
        post(origin+'/api/enter',{'code':(folder/'service/online-invite.key').read_text().strip()},
             client=other.request)
    assert other.request.get(state).json()['ratings']=={}
    for i, key in enumerate(ids[:4]):
        ballot = {'id':key, 'score':16-i, 'parts':None, 'device':'mobile',
                  'mode':'direct', 'memo':''}
        after = post(rating, ballot, client=other.request)
    assert after['quickCount']==0
    other.close()
    owner.bring_to_front()
    expect(owner.locator('#flagged')).to_have_text('1', timeout=18000)
    expect(owner.locator('#chart canvas')).to_be_visible()
    shot(owner, 'stats')
    owner.set_viewport_size({'width':390, 'height':844})
    owner.wait_for_function("""() => {
        const chart = document.querySelector('#chart');
        return chart.clientWidth <= 390 && chart.querySelector('canvas').clientWidth === chart.clientWidth;
    }""")
    assert owner.evaluate('document.documentElement.scrollWidth<=innerWidth')
    shot(owner, 'mobile')
    owner.set_viewport_size({'width':1440, 'height':960})
    owner.locator('[data-tab=anomalies]').click()
    confirm('[data-action=exclude]')
    detail = admin.get(path).json()
    assert detail['stats']['deepCount']==4 and detail['stats']['quickCount']==0
    flag = detail['anomalies'][0]['id']
    confirm('[data-action=restore]')
    owner.locator('[data-tab=stats]').click()
    for fmt in ('csv','json'):
        with owner.expect_download() as output:
            owner.locator('#export-'+fmt).click()
        text = output.value.path().read_text(encoding='utf-8-sig')
        assert ids[0] in text and all(value not in text for value in ['实验组','评论只给本人',flag])
        if fmt=='json':
            assert json.loads(text)['deepCount']==5 and json.loads(text)['quickCount']==6
    print('Isolated votes, duplicates, long preview, ECharts, polling, moderation and exports passed',flush=True)
    confirm('#phase[data-phase=closed]')
    assert guest.get(state).json()['results'] is None
    post(rating, ballot, 409, guest)
    confirm('#phase[data-phase=revealed]')
    post(path+'/moderate', {'id':flag, 'excluded':True}, 409)
    results = guest.get(state).json()['results']
    assert results[ids[0]]['mean'] is None and results[ids[0]]['name'].startswith('实验组')
    assert '实验组' in admin.get(path+'/export?format=csv').text()
    visitor.goto(public+'#ranking')
    expect(visitor.locator('main')).to_contain_text('实验组')
    # The table may scroll sideways, but the artwork label must fit inside its own cell.
    for mode, heading in [('deep', '深度评分'), ('quick', '快速偏好')]:
        visitor.get_by_role('link', name=heading, exact=True).click()
        expect(visitor.locator('.table-scroll thead')).to_contain_text(
            '均分' if mode=='deep' else '偏好率')
        covers = visitor.locator('.table-scroll .small-cover')
        expect(covers).to_have_count(4)
        visitor.wait_for_function("""() => [...document.querySelectorAll('.table-scroll img')]
            .every(img => img.complete && img.naturalWidth > 0)""")
        for width in (390, 720, 1366):
            visitor.set_viewport_size({'width':width, 'height':844})
            assert covers.evaluate_all("""links => links.every(link =>
                link.scrollWidth <= link.clientWidth + 1 &&
                link.getBoundingClientRect().right <= link.closest('td').getBoundingClientRect().right + 1
            )"""), (mode, width, 'artwork label overlaps the next column')
            assert visitor.evaluate('document.documentElement.scrollWidth<=innerWidth')
            if width==390:
                shot(visitor, 'ranking-'+mode)
    assert guest.get(path+'/export?format=json').status==401

    # A second event expires by the database clock without waiting for cron.
    another = post(events, {'title':'限时盲评'}, 201)['id']
    new = events+'/'+another
    for i in (1,2):
        data = {'file':{'name':'demo.zip','mimeType':'application/zip',
                        'buffer':(folder/f'samples/demo-{i}.zip').read_bytes()},
                'name':f'方法 {i}', 'parts':'[4,4,4,4]'}
        upload = admin.post(new+'/entries', headers=headers, multipart=data)
        assert upload.status==201
        post(new+'/review', {'id':upload.json()['id'], 'status':'approved'})
    post(new+'/phase', {'phase':'open'})
    second = origin+'/api/state?event='+another
    fresh = guest.get(second).json()
    assert fresh['quickCount']==0 and fresh['ratings']=={} and len(fresh['events'])==2
    post(new, {'title':'限时盲评', 'deadline':int(time.time()*1000)+900})
    time.sleep(1.1)
    assert guest.get(second).json()['phase']=='closed'
    post(origin+'/api/quick?event='+another, {'pair':fresh['pair'],'choice':'both'}, 409, guest)
    post(new, {'title':'禁止重开'}, 409)
    submit(owner, '#logout')
    assert admin.get(events).status == 401
    assert not errors, errors
    print('Manual and timed close, reveal, cross-event isolation and logout passed',flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--screenshots', type=Path)
    parser.add_argument('--invite',action='store_true')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='bench-worker-') as tmp:
        folder = Path(tmp)
        subprocess.run([sys.executable, '-B', 'prepare.py', '--demo', '--out', folder/'samples'],
                       cwd=ROOT, check=True)
        with service(folder/'service',args.invite) as origins, sync_playwright() as pw:
            browser = pw.chromium.launch()
            try:
                check(browser, *origins, folder, args.screenshots, args.invite)
            finally:
                browser.close()


if __name__ == '__main__':
    main()
