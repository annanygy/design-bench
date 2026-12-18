"""Run the exact downloadable tool in a clean directory on the 11 local exhibits."""

import argparse
from hashlib import sha256
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]


def check(work):
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        with ZipFile(ROOT / 'web/kit.zip') as kit:
            kit.extractall(root)
        def generated(_, names):
            return [name for name in names if re.fullmatch(r'preview\.html|[md](?:-full|\d+)\.jpg', name)]
        shutil.copytree(work, root / 'site', ignore=generated)
        run = subprocess.run([sys.executable, '-B', 'runner/run.py', 'check', 'site', '--out', 'result'],
                             cwd=root, text=True, capture_output=True, timeout=180)
        if run.returncode:
            print(work.name, run.stdout, run.stderr, flush=True)
            return None
        report = json.loads((root / 'result/report.json').read_bytes())
        ok = (report['passed'] and len(report['checks']) == 9 and
              all([step['quantity'] for step in row['cart']] == [1, 2, 1, 1, 0]
                  for row in report['checks']))
        print(work.name, 'passed' if ok else 'bad report', flush=True)
        if not ok:
            return None
        # Publish technical outcomes only. The order and private records are never exported.
        return {
            'id': work.name,
            'chromium': report['chromium'],
            'checks': [{key: row[key] for key in ('viewport', 'motion', 'width', 'height',
                        'chapters', 'images', 'cart', 'errors')} for row in report['checks']],
        }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--jobs', type=int, default=2)
    parser.add_argument('--export', action='store_true', help='Refresh web/validation.json after a full pass')
    args = parser.parse_args()
    works = sorted(p for p in (ROOT / 'web/exhibits').iterdir() if p.is_dir())
    if len(works) != 11:
        sys.exit('Expected the full pilot set')
    with ThreadPoolExecutor(max_workers=args.jobs) as executor:
        reports = list(executor.map(check, works))
        passed = sum(item is not None for item in reports)
        if args.export and passed == len(works):
            public = {
                'kit_sha256': sha256((ROOT / 'web/kit.zip').read_bytes()).hexdigest(),
                'brief_sha256': sha256((ROOT / 'web/brief.md').read_bytes()).hexdigest(),
                'challenge': 'headphones', 'track': 'free', 'reports': reports,
            }
            (ROOT / 'web/validation.json').write_text(json.dumps(public, indent=2) + '\n', encoding='utf-8')
        print(f'{passed}/{len(works)} works passed at all nine sizes')
        sys.exit(passed != len(works))
