"""Build the Cloudflare static root from an explicit source allowlist only."""
from pathlib import Path
import shutil
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))
from tools.build_kit import BRIEF, build
from tools.demo import PUBLIC_UI

ADMIN = ('index.html', 'admin.js', 'admin.css')


def build_assets(output):
    output.mkdir(exist_ok=True)
    (output/'admin').mkdir()
    files = {name: ROOT/'web'/name for name in PUBLIC_UI}
    files.update({'admin/'+name: HERE/'admin'/name for name in ADMIN})
    charts = HERE/'node_modules/echarts'
    files.update({'admin/echarts.min.js': charts/'dist/echarts.min.js',
                  'admin/echarts-LICENSE.txt': charts/'LICENSE',
                  'admin/echarts-NOTICE.txt': charts/'NOTICE',
                  'admin/zrender-LICENSE.txt': HERE/'node_modules/zrender/LICENSE',
                  'admin/tslib-LICENSE.txt': HERE/'node_modules/tslib/LICENSE.txt',
                  'brief.md': ROOT/BRIEF})
    for name, path in files.items():
        if not path.is_file() or path.resolve()!=path:
            raise ValueError(f'Missing or linked asset: {name}. Run npm ci in online/ first.')
        (output/name).write_bytes(path.read_bytes())
    # These also apply to directly served public JS, CSS and icons on the scoring host.
    (output/'_headers').write_text(
        "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n"
        "  X-Robots-Tag: noindex, nofollow\n  Cross-Origin-Resource-Policy: same-origin\n")
    (output/'kit.zip').write_bytes(build())
    print(f'Built {len(files)+1} assets without pilot or private files')


if __name__ == '__main__':
    target = HERE/'.assets'
    if target.is_symlink():
        sys.exit('Refusing to replace a symlink')
    with tempfile.TemporaryDirectory(dir=HERE) as tmp:
        new = Path(tmp)/'assets'
        build_assets(new)
        if target.exists():
            target.rename(Path(tmp)/'old')
        new.rename(target)
