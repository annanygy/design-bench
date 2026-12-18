"""Preflight and privacy regression tests. No browser or network required."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys
import tempfile
import unittest
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'runner'))
from package import archive, encoded, load_record, snapshot
from validation import SIZES


class RunnerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.site = self.root / 'site'
        self.site.mkdir()
        self.html = self.site / 'index.html'
        self.html.write_text('<title>H1</title><a href="#buy">选购</a>', encoding='utf-8')
        self.record = self.root / 'run.json'
        self.data = json.loads((ROOT / 'skill-registry' / 'run.example.json').read_text(encoding='utf-8'))
        self.data.update(model={'name': 'private-test-model', 'version': 'v1'},
                         budget='20 min', duration_minutes=18, client='fixture', asset_sources=['自制'])
        self.record.write_bytes(encoded(self.data))

    def test_snapshot_stays_frozen_and_anonymous(self):
        (self.site / 'fonts').mkdir()
        (self.site / 'fonts' / 'OFL.txt').write_text('Credit', encoding='utf-8')
        files = snapshot(self.site, self.record)
        report = encoded({'files': {name: sha256(blob).hexdigest() for name, blob in files.items()}})
        self.html.write_text('private-test-model', encoding='utf-8')
        package = archive(files, report)
        self.assertEqual(package, archive(files, report))
        with ZipFile(BytesIO(package)) as z:
            self.assertEqual(set(z.namelist()), {'site/index.html', 'site/fonts/OFL.txt', 'report.json'})
            self.assertEqual(z.read('report.json'), report)
            self.assertEqual(z.read('site/index.html'), files['index.html'])
            for info in z.infolist():
                self.assertEqual(info.date_time[:3], (1980, 1, 1))
                self.assertNotIn(b'private-test-model', z.read(info))
                self.assertNotIn(str(self.root).encode(), z.read(info))

    def test_hidden_metadata_credentials_and_executables(self):
        for name in ['.env', 'private.json', 'provenance.txt', 'photo.exe', 'prompt.md', 'codex.js']:
            with self.subTest(name=name):
                bad = self.site / name
                bad.write_bytes(b'')
                with self.assertRaises(ValueError):
                    snapshot(self.site)
                bad.unlink()

    def test_symlinks_and_hardlinks(self):
        link = self.site / 'app.js'
        link.symlink_to(self.record)
        with self.assertRaises(ValueError):
            snapshot(self.site)
        link.unlink()
        link.hardlink_to(self.record)
        with self.assertRaises(ValueError):
            snapshot(self.site)

    def test_inline_private_or_external_values(self):
        for bad in ('<a href="https://example.invalid">', '<img src="//example.invalid">',
                    '<img src="file:///etc/test.png">', '<a href="%2e%2e/photo.jpg">',
                    f'<!-- /Users/{self.root.name}/path -->', f'api_key="{self.root.name}"', '<!-- taste-skill -->',
                    '<meta name="author" content="Sample">'):
            with self.subTest(value=bad):
                self.html.write_text(bad, encoding='utf-8')
                with self.assertRaises(ValueError):
                    snapshot(self.site)

    def test_private_record_and_skill_version(self):
        self.assertEqual(load_record(self.record), self.data)
        self.data['skill'] = {'name': 'sample', 'version': 'v3', 'source': 'fixture', 'sha256': 'a' * 64}
        self.record.write_bytes(encoded(self.data))
        self.assertEqual(load_record(self.record), self.data)
        self.data['skill']['sha256'] = 'not-a-hash'
        self.record.write_bytes(encoded(self.data))
        with self.assertRaises(ValueError):
            load_record(self.record)
        with self.assertRaises(ValueError):
            snapshot(self.site, self.html)

    def test_declared_model_name_in_css(self):
        (self.site / 'site.css').write_bytes(b'/* private-test-model */')
        with self.assertRaises(ValueError):
            snapshot(self.site, self.record, load_record(self.record))

    def test_record_rejects_invalid_fields(self):
        for field, bad in [('repeat', True), ('duration_minutes', -1), ('image_count', 2),
                           ('budget', ''), ('asset_sources', []), ('model', 'no-version'),
                           ('prompts', ['missing count']), ('api_key', 'test-value')]:
            with self.subTest(field=field):
                self.record.write_bytes(encoded({**self.data, field: bad}))
                with self.assertRaises(ValueError):
                    load_record(self.record)

    def test_nine_viewports(self):
        self.assertEqual(sorted(w for w, _ in SIZES), [320, 360, 390, 430, 768, 900, 1024, 1280, 1440])


if __name__ == '__main__':
    unittest.main()
