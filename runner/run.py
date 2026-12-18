"""Portable DesignBench CLI. This tool never calls a model or uploads a submission."""

import argparse
from pathlib import Path
import sys

from package import archive, digest, encoded, load_record, require, snapshot
from validation import validate


ROOT = Path(__file__).resolve().parents[1]


def main(argv=None):
    cli = argparse.ArgumentParser(description='DesignBench · 聆川 H1 自由设计，限可信本地作品')
    commands = cli.add_subparsers(dest='command', required=True)
    for name, help_text in [('check', '离线验收'), ('pack', '验收并生成匿名 ZIP 与私有登记文件')]:
        command = commands.add_parser(name, help=help_text)
        command.add_argument('site', type=Path, help='含 index.html 的作品目录')
        command.add_argument('--out', type=Path, required=True, help='作品之外尚不存在的输出目录')
        if name == 'pack':
            command.add_argument('--record', type=Path, required=True, help='私有实验登记 JSON')
    args = cli.parse_args(argv)
    try:
        out = args.out
        require(not out.resolve().is_relative_to(args.site.resolve()), '输出目录须在作品目录之外')
        require(not out.exists(), '输出目录已存在，请改用新目录，保留已有结果')
        run = load_record(args.record) if args.command == 'pack' else None
        files = snapshot(args.site, getattr(args, 'record', None), run)
        brief = ROOT / 'challenges' / 'headphones' / 'brief.md'
        report = {'schema': 1, 'challenge': 'headphones', 'track': 'free',
                  'brief_sha256': digest(brief.read_bytes()),
                  'files': {name: digest(blob) for name, blob in files.items()}}
        try:
            from playwright.sync_api import Error
        except ImportError:
            cli.error('请先安装 runner/requirements.txt 和 Chromium')
        try:
            report.update(validate(files))
        except Error as exc:
            cli.error(f'无法运行浏览器，请检查 Playwright 和 Chromium 安装。{exc}')
        out.mkdir(mode=0o700, parents=True)
        payload = encoded(report)
        (out / 'report.json').write_bytes(payload)
        if not report['passed']:
            print('未通过，已保存 report.json。未生成投稿包。', file=sys.stderr)
            return 1
        if run:
            bundle = archive(files, payload)
            private = {'schema': 1, 'anonymous_zip_sha256': digest(bundle), 'run': run}
            (out / 'private.json').write_bytes(encoded(private))
            (out / 'anonymous.zip').write_bytes(bundle)
            print('已生成 anonymous.zip。请人工复核，private.json 仅限内部保管。')
        else:
            print('已保存 report.json。')
        return 0
    except (ValueError, OSError, OverflowError) as exc:
        cli.error(str(exc))


if __name__ == '__main__':
    raise SystemExit(main())
