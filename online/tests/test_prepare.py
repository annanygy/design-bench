"""Offline tests for the organizer's anonymous.zip → exhibit.zip pipeline."""

from io import BytesIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile, ZIP_STORED

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from online import prepare
from runner.package import archive, digest, encoded


HTML = b"""<!doctype html><meta charset=utf-8>
<style>body{margin:0}section{height:100vh}</style><body>
<section data-chapter>One</section>
<section data-chapter style="background:blue">Two</section>
<section data-chapter style="background:green">Three</section>
<section data-chapter style="background:black">Four<img alt=""></section>
<script>addEventListener("scroll", () => {
    document.images[0].src = document.createElement("canvas").toDataURL();
}, {once:true});</script>
</body>"""


def anonymous(html=HTML, **changes):
    report = dict(schema=1, passed=True, challenge='headphones', track='free',
                  brief_sha256=digest((prepare.ROOT / 'challenges/headphones/brief.md').read_bytes()),
                  files={'index.html': digest(html)})
    report.update(changes)
    return archive({'index.html': html}, encoded(report))


class Prepare(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.zip = root / 'anonymous.zip'
        self.site = root / 'site'
        self.site.mkdir()

    def test_invalid_before_execution(self):
        for blob in [anonymous(passed=False), anonymous(brief_sha256='0' * 64),
                     anonymous(files={}), anonymous(HTML + b'<!-- Claude -->')]:
            with self.subTest(), TemporaryDirectory() as tmp:
                self.zip.write_bytes(blob)
                with self.assertRaises(ValueError):
                    prepare.unpack(self.zip, Path(tmp).resolve())

    def test_reject_stray_private_reserved_and_escaping_members(self):
        for member in ['private.json', 'site/preview.html', 'site/../outside.js', 'site/d1.jpg']:
            with self.subTest(member=member), TemporaryDirectory(dir=self.site) as tmp:
                blob = BytesIO(anonymous())
                with ZipFile(blob, 'a') as bundle:
                    bundle.writestr(member, b'not for upload')
                self.zip.write_bytes(blob.getvalue())
                with self.assertRaises(ValueError):
                    prepare.unpack(self.zip, Path(tmp).resolve())
                self.assertFalse((self.site / 'outside.js').exists())

    def test_real_chromium_captures_each_viewport_and_chapter(self):
        self.zip.write_bytes(anonymous())
        files = prepare.unpack(self.zip, self.site)
        layouts = prepare.capture(self.site, files)
        out = self.zip.with_name('display.zip')
        prepare.pack(files, layouts, 'jpg', out)
        with ZipFile(out) as bundle:
            self.assertIsNone(bundle.testzip())
            self.assertTrue(all(f.compress_type == ZIP_STORED for f in bundle.infolist()))
            self.assertNotIn('report.json', bundle.namelist())
            self.assertEqual(bundle.read('index.html'), HTML)
            self.assertIn(b'review-chapter', bundle.read('preview.html'))
            manifest = json.loads(bundle.read('manifest.json'))
            self.assertEqual(manifest['sha256'], digest(out.read_bytes()[:bundle.getinfo('manifest.json').header_offset]))
            for (prefix, width, height), layout in zip(prepare.SIZES, manifest['layouts'], strict=True):
                self.assertEqual(layout, dict(width=width, height=4*height, viewport=[width, height],
                                              chapters=[i*height for i in range(4)]))
                chapters = {bundle.read(f'{prefix}{i}.jpg') for i in range(4)}
                self.assertEqual(len(chapters), 4)
                for blob, h in [(bundle.read(prefix+'-full.jpg'), 4*height), *[(b, height) for b in chapters]]:
                    # Chromium emits baseline JPEG; SOF0 encodes two big-endian dimensions.
                    at = blob.index(b'\xff\xc0') + 5
                    self.assertEqual(blob[at:at+4], h.to_bytes(2, 'big') + width.to_bytes(2, 'big'))
