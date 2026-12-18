"""Audit the Git index, exercise a source-only extraction, optionally write local ZIPs."""

import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import posixpath
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = 'tools/public-files.txt'
TEMPLATE = 'skill-registry/run.example.json'
PACKAGE = 'online/package.json'
LOCK = 'online/package-lock.json'
LAUNCHERS = {'启动.command', '启动线上预演.command'}
# A separate boundary from the kit builder. Expanding the kit requires deliberate review here.
KIT = {
    'LICENSE', 'challenges/headphones/brief.md', 'runner/README.md', 'runner/package.py',
    'runner/prompts/pair.md', 'runner/requirements.txt', 'runner/run.py', 'runner/validation.py',
    'skill-registry/README.md', TEMPLATE,
}
PRIVATE = re.compile(
    r'(^|/)(?:\.wrangler[^/]*|\.cf-[^/]*|node_modules|\.assets|\.build|\.dev\.vars[^/]*|local-packages|'
    r'wrangler\.production\.toml|\.npmrc)(/|$)|'
    r'(^|/)(private|results|site|dist|exhibits|\.git|\.env[^/]*|private\.json|round\.json|'
    r'run\.json|report\.json|validation\.json|素材清单\.md)(/|$)|'
    r'\.(?:sqlite.*|db.*|zip|csv|woff2?|ttf|otf|mp3|jpe?g|webp|png|pem|key|log)$', re.I)
SENSITIVE = re.compile(
    r'\b(?:SIGNING_KEY|TURNSTILE_SECRET|OWNER_KEY_HASH|INVITE_KEY_HASH|CLOUDFLARE_API_TOKEN)["\x27]?\s*[:=]\s*["\x27]?[A-Za-z0-9_-]{20,}|'
    r'-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{18,}|'
    r'\b(?:api[_-]?key|access[_-]?token|password|secret[_-]?key)["\']?\s*[:=]\s*["\']?[\w/+.-]{8,}|'
    r'\bBearer\s+[A-Za-z0-9._/-]{12,}|(?:/(?:Users|home)/|[A-Z]:[\\/]Users[\\/])[\w.-]+[/\\]|'
    r'"(?:viewer|draftKey|quickHistory|anonymous_zip_sha256)"\s*:\s*["\[]|'
    r'"id"\s*:\s*"[a-f0-9]{12}"|data:(?:font|audio|image)/[^;\s]+;base64,', re.I)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def git(root, *args):
    return subprocess.check_output(['git', *args], cwd=root)


def snapshot(root):
    require(Path(git(root, 'rev-parse', '--show-toplevel').decode().strip()).resolve() == root,
            'Run in the independent DesignBench Git repository.')
    require(not git(root, 'diff', '--name-only', '-z'), 'Unstaged changes. Review and stage them first.')
    require(not git(root, 'ls-files', '--others', '--exclude-standard', '-z'),
            'Untracked files. Review git status before packaging.')
    files = {}
    for entry in git(root, 'ls-files', '--stage', '-z').split(b'\0'):
        if not entry:
            continue
        meta, raw = entry.split(b'\t', 1)
        mode, oid, stage = meta.decode().split()
        name = raw.decode()
        require(stage == '0' and mode == ('100755' if name in LAUNCHERS else '100644'),
                f'Unexpected mode or unmerged file: {name}')
        require(not PRIVATE.search(name), f'Private or generated path: {name}')
        files[name] = git(root, 'cat-file', 'blob', oid)
    return files


def audit_dependencies(files):
    package = json.loads(files[PACKAGE])
    lock = json.loads(files[LOCK])
    require(package['private'] is True and package['name'] == 'design-bench-online'
            and set(package['dependencies']) == {'echarts'}
            and set(package['devDependencies']) == {'wrangler'}, 'Review online dependencies')
    packages = lock['packages']
    require(lock['lockfileVersion'] == 3 and packages[''] == {
        key:package[key] for key in ('name','engines','dependencies','devDependencies')
    }, 'Update the npm lockfile')
    for name, version in (package['dependencies'] | package['devDependencies']).items():
        require(re.fullmatch(r'\d+\.\d+\.\d+', version)
                and packages['node_modules/'+name]['version'] == version, 'Pin exact versions')
    for name, meta in packages.items():
        if name:
            require(name.startswith('node_modules/') and re.fullmatch(
                r'https://registry\.npmjs\.org/[@\w./+-]+\.tgz', meta.get('resolved',''))
                and re.fullmatch(r'sha512-[A-Za-z0-9+/]{86}==', meta.get('integrity','')),
                'Check npm tarball origin or integrity')


def audit(files):
    require(MANIFEST in files, 'Missing source allowlist')
    expected = files[MANIFEST].decode().splitlines()
    require(len(expected) == len(set(expected)), 'Duplicate source allowlist entry')
    mismatch = set(files).symmetric_difference(expected)
    require(not mismatch, 'Check source allowlist: ' + ', '.join(sorted(mismatch)))
    require(KIT.union({'README.md', 'README_EN.md', 'CONTRIBUTING.md', 'CONTRIBUTING_EN.md',
                       'THIRD_PARTY.md', 'tools/release.py', '.github/workflows/check.yml',
                       PACKAGE, LOCK, 'online/worker.js', 'online/wrangler.toml'}) <= files.keys(),
            'Missing required public file')
    for name, content in files.items():
        require(not PRIVATE.search(name) and name == posixpath.normpath(name)
                and not name.startswith(('/', '../')) and '\\' not in name and ':' not in name,
                f'Unsafe path: {name}')
        require(name in (TEMPLATE, PACKAGE, LOCK) or not name.endswith('.json'), f'Unexpected metadata: {name}')
        require(b'\0' not in content and len(content) <= 500_000, f'Binary or oversized: {name}')
        text = content.decode('utf-8')
        require(not SENSITIVE.search(text), f'Potential secret, local path or private record in {name}')
        if name.endswith('.md'):
            for link in re.findall(r'\]\(([^()\s]+)\)', text):
                if link.startswith(('https://', 'http://', '#')):
                    continue
                path = posixpath.normpath(posixpath.join(posixpath.dirname(name), link.split('#')[0]))
                require(path in files, f'Invalid local link in {name}: {path}')
    audit_dependencies(files)
    require(json.loads(files[TEMPLATE]) == {
        'pair_id':'pair-001', 'repeat':1, 'model':{'name':'', 'version':''}, 'client':'',
        'skill':None, 'budget':'', 'duration_minutes':0, 'image_model':None, 'image_count':0,
        'prompts':[], 'asset_sources':[], 'deviations':''
    }, 'Private values or unknown fields in the public registration template')


def source_archive(files):
    output = BytesIO()
    with ZipFile(output, 'w') as bundle:
        for name, data in sorted(files.items()):
            info = ZipInfo('design-bench/' + name)
            info.create_system = 3
            info.external_attr = (0o100755 if name in LAUNCHERS else 0o100644) << 16
            bundle.writestr(info, data, compress_type=ZIP_DEFLATED)
    return output.getvalue()


def check_kit(data, files):
    with ZipFile(BytesIO(data)) as kit:
        require(len(kit.namelist()) == len(KIT) and set(kit.namelist()) == KIT, 'Unexpected kit members')
        for name in KIT:
            require(kit.read(name) == files[name], f'Kit differs from reviewed source: {name}')


def verify(files, browser):
    audit(files)
    source = source_archive(files)
    with TemporaryDirectory(prefix='designbench-check-') as folder:
        with ZipFile(BytesIO(source)) as bundle:
            bundle.extractall(folder)
        root = Path(folder) / 'design-bench'
        require(all((root / name).read_bytes() == data for name, data in files.items()),
                'Source archive readback failed')

        def run(*args):
            subprocess.run([sys.executable, '-B', *args], cwd=root, check=True)

        run('-m', 'unittest', 'discover', '-s', 'tests', '-q')
        if browser:
            run('tests/browser.py', '--demo')
        run('tools/build_kit.py')
        kit = (root / 'web/kit.zip').read_bytes()
        check_kit(kit, files)
        require((root / 'web/brief.md').read_bytes() == files['challenges/headphones/brief.md'],
                'Downloaded brief differs from source')
    return {'design-bench-source.zip': source, 'kit.zip': kit}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, help='Write to a new directory after browser checks')
    args = parser.parse_args()
    try:
        if args.out:
            require(not args.out.exists(), 'Output already exists. Choose a new directory.')
        files = snapshot(ROOT)
        archives = verify(files, bool(args.out))
        hashes = ''.join(f'{sha256(data).hexdigest()}  {name}\n' for name, data in archives.items())
        if args.out:
            args.out.mkdir(parents=True, exist_ok=False)
            for name, data in archives.items():
                (args.out / name).write_bytes(data)
            (args.out / 'SHA256SUMS').write_bytes(hashes.encode())
        print(f'Checked {len(files)} public source files and {len(KIT)} kit files.')
        print(hashes, end='')
        print('Local checks only. Pilot exhibits and private records excluded.')
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f'Release check failed: {exc}\n')


if __name__ == '__main__':
    main()
