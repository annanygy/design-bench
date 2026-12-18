"""A clean source checkout can serve a round without any pilot material."""

from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree

from backend.store import Store
from tools import build_kit, demo


class DemoTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.web = self.root / 'web'

    def test_demo_geometry_and_session(self):
        demo.build_demo(self.root)
        report = json.loads((self.web / 'validation.json').read_bytes())
        self.assertIs(report['demo'], True)
        self.assertEqual(len(report['reports']), 11)
        store = Store(self.root / 'private' / 'test.db', self.root / 'private' / 'round.json')
        session = store.issue_session(None)
        state = store.state(session)
        self.assertEqual(len(state['entries']), 11)
        self.assertIsNone(state['results'])
        self.assertEqual(state['ratings'], {})
        self.assertEqual(set(store.entries), {r['id'] for r in report['reports']})
        for row in report['reports']:
            folder = self.web / 'exhibits' / row['id']
            self.assertEqual((folder / 'preview.html').read_bytes(), (folder / 'index.html').read_bytes())
            self.assertIn('演示', store.entries[row['id']]['name'])
            self.assertEqual(len(row['checks']), 2)
            for layout in row['checks']:
                self.assertEqual(set(layout), {'viewport', 'width', 'height', 'chapters'})
                width, height = layout['viewport']
                prefix = {1280: 'd', 390: 'm'}[width]
                n = len(store.entries[row['id']]['chapters'])
                self.assertGreaterEqual(n, 4)
                self.assertEqual(layout['chapters'], [i * height for i in range(n)])
                self.assertEqual(layout['width'], width)
                self.assertEqual(layout['height'], n * height)
                for part in [*range(n), '-full']:
                    svg = ElementTree.parse(folder / f'{prefix}{part}.svg').getroot()
                    self.assertEqual(int(svg.attrib['width']), width)
                    self.assertEqual(int(svg.attrib['height']), n * height if part == '-full' else height)

    def test_only_approved_inputs_are_used(self):
        checkout = self.root / 'source'
        for name in [*build_kit.KIT, *('web/' + f for f in demo.PUBLIC_UI)]:
            target = checkout / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((demo.ROOT / name).read_bytes())
        with patch.object(demo, 'ROOT', checkout), patch.object(build_kit, 'ROOT', checkout):
            demo.build_demo(self.root / 'clean')
            for name in ['private/round.json', 'web/exhibits/unreviewed/index.html',
                         'web/validation.json', 'web/extra.js', 'web/kit.zip', 'web/brief.md']:
                target = checkout / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text('do not copy', encoding='utf-8')
            demo.build_demo(self.root / 'local')

        def hashes(folder):
            return {p.relative_to(folder): sha256(p.read_bytes()).hexdigest()
                    for p in folder.rglob('*') if p.is_file()}
        self.assertEqual(hashes(self.root / 'clean'), hashes(self.root / 'local'))
        with self.assertRaises(ValueError):
            demo.build_demo(checkout)
        self.assertEqual((checkout / 'private/round.json').read_bytes(), b'do not copy')


if __name__ == '__main__':
    unittest.main()
