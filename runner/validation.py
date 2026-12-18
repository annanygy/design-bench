"""Shared checks for H1 submissions. No layout or identity assumptions."""

from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory

from package import require


SIZES = [(1280, 800), (390, 844), (320, 640), (360, 740), (430, 932),
         (768, 1024), (900, 680), (1024, 768), (1440, 900)]
PRICE = 3299


def check_cart(page, log):
    from playwright.sync_api import expect

    def element(name):
        return page.locator(f'[data-{name}]').first

    def check(count):
        # Keep a short allowance for cart animations and delayed totals.
        money = re.compile(rf'^\s*(?:¥|￥|RMB|CNY)?\s*(?:{count * PRICE}|{count * PRICE:,})'
                           r'(?:\.00?)?\s*元?\s*$')
        expect(element('count')).to_be_visible(timeout=2000)
        expect(element('count')).to_have_text(str(count), timeout=2000)
        expect(element('total')).to_be_visible(timeout=2000)
        expect(element('total')).to_have_text(money, timeout=2000)
        log.append({'quantity': count, 'cny': count * PRICE})

    cart = element('cart')
    shop = element('shop')
    shop.click()
    if shop.get_attribute('data-add') is None:
        element('add').click()
    if not cart.is_visible():
        element('bag').click()
    cart.wait_for(state='visible')
    check(1)
    element('plus').click()
    check(2)
    element('minus').click()
    check(1)
    element('close').click()
    cart.wait_for(state='hidden')
    element('bag').click()
    cart.wait_for(state='visible')
    check(1)
    element('minus').click()
    page.wait_for_timeout(400)
    if not cart.is_visible():
        element('bag').click()
    cart.wait_for(state='visible')
    if element('count').is_visible():
        check(0)
    else:
        require(re.search(r'空|没有|还没|未添加|暂无|0\s*件', cart.inner_text()), '没有明确的空袋状态')
        if element('total').is_visible():
            expect(element('total')).to_have_text(re.compile(r'^\s*(?:¥|￥|RMB|CNY)?\s*0(?:\.00?)?\s*元?\s*$'), timeout=2000)
        log.append({'quantity': 0, 'state': 'empty'})
    element('close').click()
    cart.wait_for(state='hidden')


def inspect(browser, url, width, height):
    from playwright.sync_api import Error

    motion = 'no-preference' if width in (1280, 390) else 'reduce'
    context = browser.new_context(offline=True, locale='zh-CN', reduced_motion=motion,
                                  viewport={'width': width, 'height': height})
    page = context.new_page()
    page.set_default_timeout(4500)
    errors = []
    result = {'viewport': [width, height], 'motion': motion, 'errors': errors, 'cart': []}

    def flag(reason):
        if reason not in errors:
            errors.append(reason)

    def check_request(request):
        if not request.url.startswith(('file:', 'data:', 'blob:')):
            flag('存在非本地请求')

    def failed(request):
        if request.resource_type != 'media' or request.failure != 'net::ERR_ABORTED':
            flag(f'资源加载失败（{request.resource_type}）')

    context.on('request', check_request)
    context.on('requestfailed', failed)
    context.on('page', lambda _: flag('出现额外窗口'))
    page.on('pageerror', lambda _: flag('脚本执行异常'))
    page.on('websocket', lambda _: flag('存在 WebSocket 连接'))
    page.on('console', lambda msg: flag('控制台报错') if msg.type == 'error' else None)
    stage = '打开首页'
    try:
        page.goto(url)
        page.wait_for_function('document.fonts.status === "loaded"')
        page.wait_for_timeout(1100 if motion == 'no-preference' else 120)
        stage = '检查章节'
        result.update(page.evaluate("""() => ({
            width: document.documentElement.scrollWidth,
            height: document.documentElement.scrollHeight,
            chapters: [...document.querySelectorAll('[data-chapter]')]
                .filter(el => el.checkVisibility() && el.getBoundingClientRect().height > 0)
                .map(el => Math.round(el.getBoundingClientRect().top + scrollY))
        })"""))
        require(result['width'] <= width, '页面横向溢出')
        require(len(result['chapters']) >= 4, '有效章节少于四个')
        require(width < 1024 or result['height'] >= height * 3.5, '桌面正文不足 3.5 屏')

        stage = '检查滚动与图片'
        for y in [*result['chapters'][1:], result['height']]:
            page.evaluate('y => scrollTo({top:y, behavior:"instant"})', y)
            page.wait_for_timeout(120)
        # Lazy images can be initialised by intersection observers on scroll.
        result['images'] = page.evaluate("""async () => {
            const imgs = [...document.images];
            for (const img of imgs) img.loading = 'eager';
            return Promise.race([
                Promise.all(imgs.map(img => img.decode())).then(() => imgs.length),
                new Promise((_, fail) => setTimeout(() => fail(Error()), 4500))
            ]);
        }""")
        require(page.evaluate('document.documentElement.scrollWidth <= innerWidth'), '滚动后横向溢出')
        require(not page.evaluate("""Array.from(document.querySelectorAll("video,audio"))
            .some(el => !el.paused && !el.muted && el.volume > 0)"""), '发现自动播放的有声音频')
        require(not page.evaluate(r"""Array.from(document.querySelectorAll("a[href],area[href]"))
            .some(el => /^(?:https?:|\/\/|mailto:|tel:|javascript:)/i.test(el.getAttribute("href").trim()))"""),
                '存在非本地链接')
        page.evaluate('scrollTo({top:0, behavior:"instant"})')
        stage = '检查选购入口和购物袋'
        check_cart(page, result['cart'])
    except (Error, AssertionError) as exc:
        # Never copy stack traces, absolute paths, page text or source excerpts to the report.
        flag(f'{stage}未通过（{type(exc).__name__}）')
    except ValueError as exc:
        flag(str(exc))
    finally:
        context.close()
    print(f'{width}×{height}  ' + ('、'.join(errors) if errors else '通过'), flush=True)
    return result


def validate(files):
    from playwright.sync_api import sync_playwright

    with TemporaryDirectory(prefix='bench-') as folder, sync_playwright() as app:
        root = Path(folder)
        for name, blob in files.items():
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(blob)
        url = (root / 'index.html').as_uri()
        args = ['--use-mock-keychain'] if sys.platform == 'darwin' else []
        browser = app.chromium.launch(headless=True, args=args)
        try:
            runs = [inspect(browser, url, w, h) for w, h in SIZES]
            return {'chromium': browser.version, 'checks': runs,
                    'passed': all(not item['errors'] for item in runs)}
        finally:
            browser.close()
