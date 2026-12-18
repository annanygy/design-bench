"""Build an isolated synthetic round using only framework source and original SVGs."""

from hashlib import sha256
import json
from pathlib import Path

from .build_kit import BRIEF, ROOT, build


# Listing these files explicitly keeps local exhibits, reports and extra files out.
PUBLIC_UI = (
    'index.html', 'mark.svg', 'base.css', 'studio.css', 'app.js', 'home.js',
    'long-view.js', 'pages.js', 'personal.js', 'rating.js', 'studio.js', 'ui.js',
)
PALETTES = (
    ('海雾', '#dae8eb', '#123044', '#2f7c88'),
    ('晚霞', '#3b213e', '#fff2dc', '#ff8466'),
    ('苔原', '#d7e8b2', '#162b20', '#548248'),
    ('黑胶', '#17171a', '#efeff0', '#dda769'),
    ('杏仁', '#f6e6d1', '#3f3630', '#cc7046'),
    ('极光', '#0a383e', '#cefff5', '#4fc7a5'),
    ('薄藤', '#e6e2ff', '#34265b', '#8f69db'),
    ('远山', '#25344c', '#f2f6ff', '#85bbff'),
    ('朱砂', '#f6d4cb', '#752824', '#ec6243'),
    ('深海', '#182085', '#eff4fd', '#9bafff'),
    ('银灰', '#e3e5e6', '#202124', '#858c93'),
)
CHAPTERS = (
    ('聆川 H1', '头戴式无线耳机', '¥ 3,299'),
    ('声场', '40 mm 动圈', '从鼓点到弦音，听清每一层。'),
    ('静听', '主动降噪', '给通勤路上的自己一点安静。'),
    ('续航', '最长 32 小时', '带上喜欢的歌，从清晨到深夜。'),
)
SIZES = (('d', 1280, 800), ('m', 390, 844))


def chapter(palette, index, width, height):
    name, paper, ink, accent = palette
    if index % 2:
        ink, paper = paper, ink
    title, subtitle, copy = CHAPTERS[index]
    mobile = width == 390
    margin = 28 if mobile else 80
    center = '195 505' if mobile else '880 400'
    art = (
        '<path d="M-172 65V0a172 172 0 0 1 344 0v65" fill="none" stroke-width="26"/>'
        '<rect x="-193" y="0" width="94" height="175" rx="44" transform="rotate(12 -146 87)"/>'
        '<rect x="99" y="0" width="94" height="175" rx="44" transform="rotate(-12 146 87)"/>',
        '<g fill="none" stroke-width="18"><circle r="160"/><circle r="123"/>'
        '<circle r="86"/></g><circle r="56"/>',
        ''.join(f'<path d="M{x} {-h}V{h}" stroke-width="14" stroke-linecap="round"/>'
                for x, h in zip(range(-150, 151, 30), (14, 36, 88, 40, 120, 64, 140, 84, 24, 60, 16))),
        '<g fill="none" stroke-width="16" stroke-linecap="round">'
        '<circle r="154" stroke-dasharray="830 140" transform="rotate(-90)"/>'
        '<path d="M0 -92V0L64 42"/></g>',
    )[index]
    return f"""<g fill="{ink}" font-family="sans-serif">
      <rect width="{width}" height="{height}" fill="{paper}"/>
      <g transform="translate({center}) scale({.67 if mobile else 1.24})">
        <circle r="236" fill="{accent}" opacity=".19"/>
        <circle r="214" fill="none" stroke="{accent}" stroke-width="2"/>
        <g fill="{ink}" stroke="{ink}">{art}</g>
      </g>
      <text x="{margin}" y="{54 if mobile else 76}" font-weight="700"
          font-size="{14 if mobile else 20}" letter-spacing="2">LYNORA　/　演示样例</text>
      <text x="{margin}" y="{165 if mobile else 385}" font-size="{54 if mobile else 100}"
          font-weight="700">{title}</text>
      <text x="{margin}" y="{212 if mobile else 458}" font-size="{24 if mobile else 40}">{subtitle}</text>
      <text x="{margin}" y="{252 if mobile else 535}" font-size="{17 if mobile else 26}">{copy}</text>
      <text x="{margin}" y="{height-50}" font-size="{16 if mobile else 22}">{name}</text>
      <text x="{width-margin}" y="{height-50}" font-size="{16 if mobile else 22}"
          text-anchor="end">0{index+1} / 0{len(CHAPTERS)}</text>
    </g>"""


def svg(width, height, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
            f'viewBox="0 0 {width} {height}">{body}</svg>')


def exhibit(folder, palette):
    folder.mkdir()
    sections = ''.join(
        f'<picture data-chapter><source media="(max-width: 699px)" srcset="m{i}.svg">'
        f'<img src="d{i}.svg" alt="{title} · {subtitle} · {copy}"></picture>'
        for i, (title, subtitle, copy) in enumerate(CHAPTERS)
    )
    html = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>DesignBench 演示样例</title>
    <style>html {scrollbar-width:none} body {margin:0} picture,img {display:block;width:100%}</style>
    <body>""" + sections + """
    <script>
    addEventListener('message', event => {
      if (event.source !== parent || event.data?.type !== 'review-chapter') return;
      const index = event.data.index;
      if (Number.isInteger(index)) document.querySelectorAll('[data-chapter]')[index]?.scrollIntoView();
    });
    </script></body></html>"""
    for name in ('index.html', 'preview.html'):
        (folder / name).write_text(html, encoding='utf-8')

    # The long viewer uses the same geometry as the actual chapter images.
    layouts = []
    for prefix, width, height in SIZES:
        layers = []
        offsets = []
        for i in range(len(CHAPTERS)):
            body = chapter(palette, i, width, height)
            (folder / f'{prefix}{i}.svg').write_text(svg(width, height, body), encoding='utf-8')
            offsets.append(i * height)
            layers.append(f'<g transform="translate(0 {i*height})">{body}</g>')
        full_height = height * len(CHAPTERS)
        full = svg(width, full_height, ''.join(layers))
        (folder / f'{prefix}-full.svg').write_text(full, encoding='utf-8')
        layouts.append(dict(viewport=[width, height], width=width, height=full_height, chapters=offsets))
    return layouts


def build_demo(destination: Path) -> None:
    """Create a disposable web root and a separate demonstration manifest in an empty directory."""
    root = Path(destination)
    if root.is_symlink() or (root.exists() and (not root.is_dir() or any(root.iterdir()))):
        raise ValueError('演示目录必须为新目录或空目录')
    web = root / 'web'
    web.mkdir(parents=True)
    (web / 'exhibits').mkdir()
    (root / 'private').mkdir(mode=0o700)

    for name in PUBLIC_UI:
        source = ROOT / 'web' / name
        if source.resolve() != source or not source.is_file() or source.stat().st_nlink != 1:
            raise ValueError(f'Unsafe or missing UI file: {name}')
        (web / name).write_bytes(source.read_bytes())
    kit = build()
    brief = (ROOT / BRIEF).read_bytes()
    (web / 'kit.zip').write_bytes(kit)
    (web / 'brief.md').write_bytes(brief)

    records, reports = [], []
    for i, palette in enumerate(PALETTES):
        key = sha256(f'designbench-demo-{i}'.encode()).hexdigest()[:12]
        layouts = exhibit(web / 'exhibits' / key, palette)
        reports.append(dict(id=key, checks=layouts))
        records.append(dict(id=key, name=f'演示配色 · {palette[0]}', chapters=[c[0] for c in CHAPTERS],
                            parts=[3, 3, 3, 3], score=12, baseline=i == 0, memo='模拟分数，仅用于演示。'))
    manifest = root / 'private' / 'round.json'
    manifest.write_text(json.dumps(records, ensure_ascii=False), encoding='utf-8')
    # Only layout metadata. There are no browser acceptance results for synthetic artwork.
    report = dict(demo=True, reports=reports, kit_sha256=sha256(kit).hexdigest(),
                  brief_sha256=sha256(brief).hexdigest())
    (web / 'validation.json').write_text(json.dumps(report), encoding='utf-8')
