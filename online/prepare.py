"""Produce a reviewable, uncompressed exhibit archive. No upload or credentials."""

import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import stat
import sys
from tempfile import TemporaryDirectory
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from runner.package import require, snapshot
from tools.demo import PALETTES, SIZES, exhibit

MAX_BYTES = 24 * 1024 * 1024
MAX_CHAPTERS = 30
# The listener is added only to the iframe version. The original site is preserved.
BRIDGE = """<script>
(() => {
  if (window === parent) return;
  addEventListener('message', event => {
    if (event.source !== parent) return;
    if (event.data?.type === 'review-hide') {
      document.querySelectorAll('video,audio').forEach(el => el.pause());
      return;
    }
    if (event.data?.type !== 'review-chapter' || !Number.isInteger(event.data.index)) return;
    const chapters = [...document.querySelectorAll('[data-chapter]')].filter(
      el => el.checkVisibility() && el.getBoundingClientRect().height > 0);
    const node = chapters[event.data.index];
    if (!node) return;
    const header = document.querySelector('header');
    const offset = header && ['sticky','fixed'].includes(getComputedStyle(header).position)
      ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
    scrollTo({top: scrollY + node.getBoundingClientRect().top - offset, behavior:'instant'});
  });
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.defaultPrevented) parent.postMessage({type:'review-escape'}, '*');
  });
})();
</script>"""


def safe_path(name):
    parts = name.split('/')
    return (len(name.encode()) <= 240 and len(parts) <= 12 and
            all(re.fullmatch(r'[\w@+-][\w@+. -]*', p) and not p.endswith((' ', '.'))
                and p.lower() not in {'private', 'results', 'run', 'identity'} for p in parts))


def unpack(source, site):
    """Read only runner output. Check names, sizes and digests before opening any HTML."""
    require(source.is_file() and source.stat().st_size <= MAX_BYTES, '输入 ZIP 最大为 24 MiB')
    seen, used, report = set(), 0, None
    with ZipFile(source) as archive:
        require(len(archive.infolist()) <= 501, '作品最多 500 个文件')
        for info in archive.infolist():
            key = info.filename
            mode = stat.S_IFMT(info.external_attr >> 16)
            require(info.orig_filename == key and mode in (0, stat.S_IFREG) and
                    info.compress_type in (ZIP_STORED, ZIP_DEFLATED) and not info.flag_bits & 1,
                    '仅支持未加密的普通文件')
            require(key.casefold() not in seen, 'ZIP 成员重名')
            seen.add(key.casefold())
            used += info.file_size
            require(used <= MAX_BYTES, '解压后超过 24 MiB')
            if key == 'report.json':
                require(info.file_size <= 1024 * 1024, '验收报告过大')
                report = json.loads(archive.read(info))
                continue
            require(key.startswith('site/') and safe_path(key[5:]), '请上传 runner 的匿名包，检查资源路径')
            require(not re.fullmatch(r'preview\.html|[md](?:-full|\d+)\.(?:jpg|svg)', key[5:], re.I),
                    '作品包含评审预览保留文件名')
            target = site / key[5:]
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open('xb') as output:
                output.write(archive.read(info))

    require(isinstance(report, dict) and report.get('schema') == 1 and report.get('passed') is True
            and report.get('challenge') == 'headphones' and report.get('track') == 'free',
            '缺少通过验收的首期报告')
    brief = (ROOT / 'challenges/headphones/brief.md').read_bytes()
    require(report.get('brief_sha256') == sha256(brief).hexdigest(), '题面版本不匹配')
    files = snapshot(site)
    require(report.get('files') == {key: sha256(blob).hexdigest() for key, blob in files.items()},
            '匿名包内容与报告中的 SHA-256 不符')
    require(all(not key.lower().endswith('.html') or key == 'index.html' for key in files),
            '当前仅支持单页作品')
    return files


def capture(site, files):
    from playwright.sync_api import sync_playwright

    source = files['index.html'].decode('utf-8-sig')
    end = source.lower().rfind('</body>')
    html = source[:end] + BRIDGE + source[end:] if end >= 0 else source + BRIDGE
    files['preview.html'] = html.encode()
    layouts = []
    with sync_playwright() as pw:
        args = ['--use-mock-keychain'] if sys.platform == 'darwin' else []
        browser = pw.chromium.launch(headless=True, args=args)
        for prefix, width, height in SIZES:
            context = browser.new_context(viewport={'width':width, 'height':height},
                                          offline=True, locale='zh-CN', reduced_motion='reduce')
            page = context.new_page()
            page.set_default_timeout(10000)
            try:
                page.goto((site / 'index.html').as_uri())
                page.wait_for_function("document.fonts.status === 'loaded'")
                positions = """() => [...document.querySelectorAll('[data-chapter]')]
                    .filter(el=>el.checkVisibility() && el.getBoundingClientRect().height>0)
                    .map(el=>Math.round(el.getBoundingClientRect().top+scrollY))"""
                offsets = page.evaluate(positions)
                require(4 <= len(offsets) <= MAX_CHAPTERS, '展示包需要 4 至 30 个可见章节')
                # An intersection observer may only populate src on first scroll.
                for y in [*offsets, page.evaluate('document.documentElement.scrollHeight'), 0]:
                    page.evaluate("y=>scrollTo({top:y, behavior:'instant'})", y)
                    page.wait_for_timeout(140)
                page.evaluate("for (const img of document.images) img.loading = 'eager'")
                page.wait_for_function('Array.from(document.images).every(i=>i.complete && i.naturalWidth)')
                page.wait_for_function("document.fonts.status === 'loaded'")
                offsets = page.evaluate(positions)
                w,h = page.evaluate('() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]')
                require(w == width and height <= h <= 32000 and offsets == sorted(set(offsets))
                        and 0 <= offsets[0] and offsets[-1] < h, '请核对溢出、页面高度与章节位置')
                layouts.append(dict(viewport=[width, height], width=w, height=h, chapters=offsets))
                def image(**opts):
                    # Clip coordinates refer to the whole document, including chapters below the fold.
                    return page.screenshot(type='jpeg', quality=87, animations='disabled', full_page=True, **opts)
                files[prefix+'-full.jpg'] = image()
                for i,top in enumerate(offsets):
                    files[f'{prefix}{i}.jpg'] = image(clip=dict(x=0, y=min(top,h-height), width=w, height=height))
            finally:
                context.close()
        browser.close()
    return layouts


def pack(files, layouts, ext, out):
    require(4 <= len(layouts[0]['chapters']) == len(layouts[1]['chapters']) <= MAX_CHAPTERS,
            '请核对桌面与手机可见章节数量，两端必须相同且为 4 至 30 个')
    require(sum(map(len, files.values())) <= MAX_BYTES, '展品与截图合计超过 24 MiB，请优化后再试')
    stream = BytesIO()
    with ZipFile(stream, 'w', compression=ZIP_STORED) as bundle:
        for key, blob in sorted(files.items()):
            require(safe_path(key) and len(blob), '资源文件名不受支持或内容为空')
            bundle.writestr(ZipInfo(key), blob)
        # Digest the exact stored bytes, including local headers and filenames.
        data = dict(schema=1, ext=ext, layouts=layouts, sha256=sha256(stream.getvalue()).hexdigest())
        bundle.writestr(ZipInfo('manifest.json'), json.dumps(data).encode())
    require(stream.tell() <= MAX_BYTES, '展示包超过 24 MiB')
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open('xb') as f:
        f.write(stream.getvalue())
    print(out, stream.tell(), 'bytes')


def demos(out):
    with TemporaryDirectory() as tmp:
        for i,palette in enumerate(PALETTES[:3], 1):
            site = Path(tmp) / str(i)
            layouts = exhibit(site, palette)
            pack({p.name: p.read_bytes() for p in site.iterdir()}, layouts, 'svg', out / f'demo-{i}.zip')


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('source', type=Path, nargs='?', help='由 runner 生成的 anonymous.zip')
    cli.add_argument('--trusted', action='store_true', help='已人工审查并信任该网页，允许离线执行 JS')
    cli.add_argument('--demo', action='store_true', help='生成 3 份合成样例 ZIP，无需浏览器依赖')
    cli.add_argument('--out', type=Path, required=True, help='新 ZIP 路径，演示模式下指定目录')
    args = cli.parse_args()
    if args.demo and (args.source or args.trusted):
        cli.error('演示模式不接收外部作品')
    if not args.demo and (not args.source or not args.trusted):
        cli.error('预处理会执行网页 JS。仅限已审查的可信作品，需指定 anonymous.zip 及 --trusted')
    try:
        if args.demo:
            demos(args.out)
            return
        require(args.out.suffix.lower() == '.zip' and not args.out.exists(), '请指定未使用的 ZIP 路径')
        with TemporaryDirectory() as tmp:
            site = Path(tmp).resolve()
            files = unpack(args.source, site)
            from playwright.sync_api import Error
            try:
                layouts = capture(site, files)
            except Error:
                cli.error('离线截图失败，请确认 Chromium 已安装，检查页面资源、动效与章节坐标')
            pack(files, layouts, 'jpg', args.out)
    except ImportError:
        cli.error('请先安装 runner/requirements.txt 和 Chromium')
    except (OSError, ValueError, BadZipFile, RuntimeError) as exc:
        cli.error(str(exc))


if __name__ == '__main__':
    main()
