"""Browser regression tests for continuous screenshots. No votes are submitted."""

from playwright.sync_api import expect


def check_long_view(page, base, screenshots):
    page.set_default_timeout(5500)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    report = page.request.get(base + 'validation.json').json()
    sizes = {(work['id'], row['viewport'][0]): row for work in report['reports']
             for row in work['checks'] if row['viewport'][0] in (1280, 390)}
    assert len(sizes) == 22
    example = max((key for key, width in sizes if width == 1280), key=lambda key: sizes[key, 1280]['height'])
    find = page.locator

    def press(action):
        find(f'button[data-action="{action}"]:visible').first.click()

    def photo(name):
        if screenshots:
            screenshots.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=screenshots / (name + '.jpg'), quality=92, animations='disabled')

    def inspect(width, count=1):
        panels = find('.long:visible')
        expect(panels).to_have_count(count)
        rows = panels.evaluate_all("""async panels=>{
          await Promise.all(panels.flatMap(p=>[...p.querySelectorAll('img')].map(img=>img.decode())));
          await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
          return panels.map(p=>{
            const body=p.querySelector('.long-body'), scroll=p.querySelector('.long-scroll');
            const paper=scroll.querySelector('img'), map=p.querySelector('.long-map');
            const box=p.querySelector('.long-window').getBoundingClientRect();
            const area=map.getBoundingClientRect(), h=body.clientHeight;
            const width=p.classList.contains('mobile')?Math.min(390,h*.36):Math.min(1280,h);
            const gap=parseFloat(getComputedStyle(body).columnGap);
            return {key:p.parentNode.dataset.id, w:paper.naturalWidth,h:paper.naturalHeight,
              same:paper.src===map.querySelector('img').src,
              scaleError:Math.abs(scroll.offsetWidth-Math.min(width,body.clientWidth-area.width-gap)),
              mapError:Math.abs(area.width-Math.min(body.clientWidth*.28,h*paper.naturalWidth/paper.naturalHeight)),
              fits:area.height<=h+1 && area.width>0 && body.scrollWidth<=body.clientWidth+1 &&
                scroll.scrollWidth<=scroll.clientWidth+1 && p.scrollHeight<=p.clientHeight+1,
              heightError:Math.abs(box.height-area.height*scroll.clientHeight/scroll.scrollHeight),
              topError:Math.abs(box.top-area.top-area.height*scroll.scrollTop/scroll.scrollHeight)};
          });
        }""")
        for row in rows:
            capture = sizes[row['key'], width]
            assert row['same'] and (row['w'],row['h']) == (width,capture['height']), row
            assert row['fits'] and max(row[k] for k in ('scaleError','mapError','heightError','topError')) < 2, (page.viewport_size,row)
        return [r['key'] for r in rows]

    def jump(canvas, width):
        key = canvas.get_attribute('data-id')
        item = sizes[key, width]
        fraction = (item['chapters'][2]+150)/item['height']
        rect = canvas.locator('.long-map').bounding_box()
        page.mouse.click(rect['x']+rect['width']/2, rect['y']+fraction*rect['height'])
        # A press inside the blue window starts a drag without re-centering.
        # The intended chapter must be visible, even on shorter demonstration pages.
        area = canvas.locator('.long-scroll').bounding_box()
        image = canvas.locator('.long-paper img').bounding_box()
        target = image['y'] + fraction * image['height']
        assert area['y'] <= target < area['y'] + area['height'], (target, area)
        page.mouse.click(image['x']+image['width']/2, target)
        live = find(f'.canvas[data-id="{key}"] iframe')
        expect(live).to_be_visible()
        chapter = live.content_frame.locator('[data-chapter]').nth(2)
        chapter.wait_for()
        chapter.evaluate("""el=>new Promise((resolve,reject)=>{
          const start=performance.now();
          function tick() {
            const y=el.getBoundingClientRect().top;
            if(y>=-5 && y<165) resolve();
            else if(performance.now()-start>3000) reject(Error('Chapter offset '+y));
            else requestAnimationFrame(tick);
          }
          tick();
        })""")
        expect(find('[data-action="live"]')).to_have_attribute('aria-pressed','true')

    page.goto(base + '#deep/' + example, wait_until='networkidle')
    press('long')
    ids = find('.strip button').evaluate_all('buttons=>buttons.map(b=>b.dataset.id)')
    assert len(ids) == 11
    for device, width in [('desktop',1280),('mobile',390)]:
        press(device)
        for key in ids:
            find(f'.strip button[data-id="{key}"]').click()
            assert inspect(width) == [key]
            if key == example:
                photo('restored-'+device)
            rect = find('.long-map').bounding_box()
            x, y = rect['x']+rect['width']/2, rect['y']+rect['height']/2
            scroll = find('.long-scroll')
            page.mouse.click(x,y)
            assert scroll.evaluate('s=>Math.abs((s.scrollTop+s.clientHeight/2)/s.scrollHeight-.5)<.02')
            page.mouse.down()
            page.mouse.move(x, rect['y']+rect['height']+15, steps=3)
            page.mouse.up()
            assert scroll.evaluate('s=>s.scrollHeight-s.scrollTop-s.clientHeight<2')
            inspect(width)
            jump(find('.canvas'),width)
            press('long')
            inspect(width)
            assert scroll.evaluate('s=>s.scrollTop>0')
        print('Full images, drag, chapter jump and return passed:',device,len(ids),flush=True)

    press('desktop')
    find(f'.strip button[data-id="{ids[0]}"]').click()
    find('[data-point="12"]').click()
    find('#memo').fill('保留长图草稿')
    press('dual')
    pair = inspect(1280,2)
    left = find('.long-scroll').first
    before = left.evaluate('s=>s.scrollTop')
    find('.long-scroll').last.evaluate('s=>s.scrollTop=s.scrollHeight')
    inspect(1280,2)
    assert left.evaluate('s=>s.scrollTop') == before
    jump(find('.canvas').last,1280)
    assert page.url.endswith(pair[1])
    expect(find('.strip [aria-current=true]')).to_have_attribute('data-id',pair[1])
    expect(find('.drawer-in')).to_have_count(0)
    press('dual')
    find(f'.strip button[data-id="{ids[0]}"]').click()
    expect(find('#memo')).to_have_value('保留长图草稿')
    expect(find('#total')).to_have_text('12')
    press('long')
    press('expand')
    inspect(1280)
    press('expand')

    for w,h in [(1440,940),(1024,768),(961,740),(761,985),(561,800),(456,820),
                (390,844),(360,740),(320,640),(844,390)]:
        page.set_viewport_size(dict(width=w,height=h))
        for device,width in [('mobile',390),('desktop',1280)]:
            press(device)
            inspect(width)
            if w==390 and width==390:
                photo('restored-narrow')
            press('dual')
            inspect(width,2)
            press('dual')
    print('Deep side-by-side selection, draft and 40 responsive layouts passed',flush=True)

    page.set_viewport_size(dict(width=1440,height=940))
    page.goto(base+'#quick',wait_until='networkidle')
    press('long')
    for device,width in [('desktop',1280),('mobile',390)]:
        press(device)
        pair = inspect(width,2)
        if width == 1280:
            photo('restored-quick')
        press('focus')
        assert inspect(width) == pair[:1]
        press('focus')
        assert inspect(width,2) == pair
        jump(find('.canvas').last,width)
        expect(find('.ballot')).to_be_visible()
        press('long')
        assert inspect(width,2) == pair
    page.set_viewport_size(dict(width=390,height=844))
    inspect(390,2)
    photo('restored-quick-narrow')
    assert not errors, errors[:4]
    print('Quick pairs, focus and correct live frame passed',flush=True)
