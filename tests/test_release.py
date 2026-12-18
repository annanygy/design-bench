"""The public source and the smaller participant kit have independent boundaries."""

from io import BytesIO
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from zipfile import ZipFile

from tools import build_kit, release


class ReleaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = release.ROOT
        names = (root / release.MANIFEST).read_text(encoding='utf-8').splitlines()
        cls.files = {name: (root / name).read_bytes() for name in names}

    def test_archive_is_exact_and_repeatable(self):
        release.audit(self.files)
        first = release.source_archive(self.files)
        self.assertEqual(first, release.source_archive(dict(reversed(list(self.files.items())))))
        with ZipFile(BytesIO(first)) as archive:
            self.assertEqual(set(archive.namelist()), {'design-bench/' + f for f in self.files})
            self.assertTrue(archive.getinfo('design-bench/启动.command').external_attr >> 16 & 0o100)
            self.assertTrue(archive.getinfo('design-bench/启动线上预演.command').external_attr >> 16 & 0o100)
            for name, data in self.files.items():
                self.assertEqual(archive.read('design-bench/' + name), data)

    def test_private_files_rejected_even_if_added_to_list(self):
        for name in ('web/exhibits/example/site.js', 'private/notes.md', 'run.json', 'private.json',
                     'web/validation.json', 'votes.sqlite3-wal', 'web/kit.zip', 'docs/素材清单.md',
                     'font.woff2', 'site/index.html', '.env.dev', '../escape.md',
                     'online/wrangler.production.toml', 'online/.wrangler/storage',
                     'online/.dev.vars', 'online/.assets/admin/admin.js', 'online/.npmrc',
                     'online/.cf-trial.jsonc'):
            with self.subTest(name=name):
                unsafe = {**self.files, name:b'example'}
                unsafe[release.MANIFEST] += (name+'\n').encode()
                with self.assertRaises(ValueError):
                    release.audit(unsafe)
        with self.assertRaisesRegex(ValueError, 'allowlist'):
            release.audit({**self.files, 'extra.md':b'unreviewed'})

    def test_invalid_content_and_links(self):
        for value in ('ghp_' + 'x'*32, 'api_key=' + 't'*16, '/Users/' + 'example/project',
                      json.dumps({'id':'a'*12, 'name':'private'}),
                      '[bad](../private/record.md)', 'binary\0bytes'):
            with self.subTest(kind=value[:3]), self.assertRaises(ValueError):
                release.audit({**self.files, 'README.md':value.encode()})
        template = json.loads(self.files[release.TEMPLATE])
        template['model']['name'] = 'unpublished model'
        with self.assertRaisesRegex(ValueError, 'registration template'):
            release.audit({**self.files, release.TEMPLATE:json.dumps(template).encode()})

    def test_online_credentials_and_dependency_sources(self):
        for variable in ['TURNSTILE_SECRET', 'SIGNING_KEY', 'OWNER_KEY_HASH', 'INVITE_KEY_HASH','CLOUDFLARE_API_TOKEN']:
            with self.assertRaisesRegex(ValueError, 'Potential secret'):
                release.audit({**self.files, 'online/wrangler.toml':(variable+' = "'+'x'*32+'"').encode()})
        for field, value in [('resolved','https://example.org/not-approved.tgz'), ('integrity','')]:
            lock = json.loads(self.files[release.LOCK])
            lock['packages']['node_modules/echarts'][field] = value
            with self.assertRaisesRegex(ValueError, 'tarball origin'):
                release.audit({**self.files, release.LOCK:json.dumps(lock).encode()})

    def test_kit_is_restricted_to_approved_source(self):
        kit = build_kit.build()
        release.check_kit(kit, self.files)
        with self.assertRaisesRegex(ValueError, 'differs'):
            release.check_kit(kit, {**self.files, 'LICENSE':b'different'})
        bad = BytesIO(kit)
        with ZipFile(bad,'a') as archive:
            archive.writestr('private.json', '{}')
        with self.assertRaisesRegex(ValueError, 'members'):
            release.check_kit(bad.getvalue(), self.files)

    def test_git_index_ignores_private_data_and_rejects_forced_adds(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            def git(*args):
                subprocess.run(['git',*args], cwd=root, check=True, capture_output=True)

            git('init', '-q')
            (root / '.gitignore').write_bytes(self.files['.gitignore'])
            (root / 'private').mkdir()
            secret = root / 'private/round.json'
            secret.write_text('{}')
            git('add','.')
            self.assertEqual(set(release.snapshot(root)), {'.gitignore'})
            git('add','-f','private/round.json')
            with self.assertRaisesRegex(ValueError, 'Private'):
                release.snapshot(root)
            git('rm','-q','--cached','private/round.json')
            (root / 'linked.md').symlink_to(secret)
            git('add','linked.md')
            with self.assertRaisesRegex(ValueError, 'mode'):
                release.snapshot(root)
