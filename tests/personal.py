"""Exercise both personal reports in separate browser sessions on an isolated round."""

import csv
from playwright.sync_api import expect


def check_personal(browser, base, store, screenshots):
    errors = []
    quick, deep = [browser.new_page(locale='zh-CN', viewport=dict(width=1280, height=900))
                   for _ in range(2)]
    for page in (quick, deep):
        page.set_default_timeout(5000)
        page.on('pageerror', lambda err: errors.append(str(err)))

    def exported(page, kind):
        with page.expect_download() as pending:
            page.locator(f'[data-action="csv"][data-kind="{kind}"]').click()
        download = pending.value
        title = {'quick': '快评记录', 'preference': '快评偏好榜', 'deep': '深度评分'}[kind]
        assert download.suggested_filename == f'DesignBench-01-{title}.csv'
        with download.path().open(encoding='utf-8-sig', newline='') as file:
            return list(csv.reader(file))

    def check_layout(page, name):
        for w in (320, 360, 390, 400, 540, 720, 751, 960, 1024, 1280):
            page.set_viewport_size(dict(width=w, height=844))
            overflow = page.evaluate("""() => [...document.querySelectorAll(
                'body,.studio-top,.personal,.preference-list article,.history,.tabs'
            )].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)""")
            assert not overflow, (name, w, overflow)
            if screenshots and w in (390,1280):
                screenshots.mkdir(exist_ok=True, parents=True)
                page.screenshot(path=screenshots / f'{name}-{w}.jpg', quality=90, animations='disabled')

    quick.goto(base + '#blind')
    quick.locator('.choose [href="#mine/quick"]').click()
    expect(quick.locator('.empty')).to_contain_text('还没有快评记录')
    quick.locator('.personal [href="#quick"]').click()
    quick.locator('[data-choice="skip"]').click()
    assert exported(quick, 'quick')[1][-1] == '跳过'
    quick.locator('.studio-top [href="#mine/quick"]').click()
    expect(quick.locator('.history tbody tr')).to_have_count(1)
    expect(quick.locator('.preference-list')).to_have_count(0)
    quick.locator('.personal [href="#quick"]').click()
    with quick.expect_response(lambda r: r.url.endswith('/api/quick')) as response:
        quick.locator('[data-choice="left"]').click()
    state = response.value.json()
    assert state['ratings'] == {} and state['quickCount'] == 1
    labels = {e['id']: chr(65+i) for i,e in enumerate(state['entries'])}
    winner = labels[state['quickHistory'][1]['outcome']]
    expect(quick.locator('.status')).to_have_text('已投 1 组')
    check_layout(quick, 'quick-tools')
    quick.locator('.studio-top [href="#mine/quick"]').click()
    expect(quick.locator('.preference-list article')).to_have_count(2)
    expect(quick.locator('.preference-list article').first).to_contain_text('作品 ' + winner)
    assert exported(quick, 'preference')[1][1:4] == [winner, '100.0%', '1']
    assert exported(quick, 'quick')[2][-1] == '更喜欢 ' + winner
    quick.locator('.tabs [href="#mine/deep"]').click()
    expect(quick.locator('.empty')).to_contain_text('还没有深评记录')
    expect(quick.locator('[data-action="csv"]')).to_have_count(0)

    # Exercise the real completion screen. The test server is backed by a temporary SQLite file.
    api = quick.request
    for i in range(53):
        choice = ['both', 'tie', 'right'][i] if i < 3 else 'left'
        response = api.post(base+'api/quick', headers={'X-DesignBench':'1'},
                            data={'pair':state['pair'], 'choice':choice})
        assert response.ok
        state = response.json()
    assert state['pair'] is None and state['ratings'] == {}
    quick.goto(base+'#quick')
    expect(quick.locator('.locked')).to_contain_text('54 组，跳过 1 组')
    history = exported(quick,'quick')
    assert history[0] == ['组次','作品一','作品二','我的选择'] and len(history)==56
    for i,row in enumerate(state['quickHistory'], 1):
        outcome = row['outcome']
        choice = {'tie':'难分高下', 'both':'都喜欢', 'skip':'跳过'}.get(outcome)
        assert history[i] == [str(i), *sorted([labels[row['a']],labels[row['b']]]),
                              choice or '更喜欢 '+labels[outcome]]
    quick.locator('.locked [href="#mine/quick"]').click()
    expect(quick.locator('.history tbody tr')).to_have_count(55)
    expect(quick.locator('.preference-list article')).to_have_count(11)
    stats = exported(quick,'preference')
    assert sum(int(r[3]) for r in stats[1:]) == 108
    assert [sum(int(r[i]) for r in stats[1:]) for i in (4,5,6,7)] == [52,4,52,2]
    assert '与大众一致率' not in quick.locator('.figures').inner_text()
    check_layout(quick, 'quick-result')
    print('Quick-only: skip, first winner, 55 pairs, complete history and ranking CSV passed',flush=True)

    deep.goto(base+'#deep')
    deep.locator('[data-point="0"]').click()
    deep.locator('#memo').fill('仅本人的深评')
    expect(deep.locator('[data-action="csv"]')).to_have_count(0)
    deep.locator('[data-action="submit"]').click()
    expect(deep.locator('.status')).to_have_text('1 / 11 已评')
    check_layout(deep, 'deep-tools')
    scores = exported(deep,'deep')
    assert len(scores)==2 and scores[1][2]=='0' and scores[1][7]=='仅本人的深评'
    assert '设计方法' not in scores[0] and '我的选择' not in scores[0]
    deep.locator('.studio-top [href="#mine/deep"]').click()
    expect(deep.locator('.rating-list strong')).to_have_text('0 / 20')
    expect(deep.locator('.highlight')).to_contain_text('已评最高分')
    assert exported(deep,'deep') == scores
    check_layout(deep, 'deep-result')
    deep.locator('.tabs [href="#mine/quick"]').click()
    expect(deep.locator('.empty')).to_contain_text('还没有快评记录')
    expect(deep.locator('[data-action="csv"]')).to_have_count(0)
    print('Deep-only: no drafts exported, zero score, memo, separate results and session isolation passed',flush=True)

    store.manage('close')
    quick.reload()
    assert exported(quick,'quick') == history
    deep.goto(base+'#mine/deep')
    assert exported(deep,'deep') == scores
    store.manage('reveal')
    quick.reload()
    expect(quick.locator('.figures')).to_contain_text('与大众一致率')
    expect(quick.locator('.personal')).to_contain_text('目前没有可比较的组合')
    assert exported(quick,'quick')[0][-1] == '作品二设计方法'
    assert exported(quick,'preference')[1][-1] == '—'
    deep.reload()
    assert exported(deep,'deep')[0][-1] == 'AI 初评'
    assert not errors, errors[:3]
    quick.close()
    deep.close()
    print('Independent exports after close and reveal, anonymous labels and sample thresholds passed',flush=True)
