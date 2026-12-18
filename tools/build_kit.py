"""Package only the public, model-neutral benchmark files."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
BRIEF = 'challenges/headphones/brief.md'
KIT = (BRIEF, 'runner/README.md', 'runner/prompts/pair.md', 'runner/requirements.txt',
       'runner/run.py', 'runner/package.py', 'runner/validation.py',
       'skill-registry/README.md', 'skill-registry/run.example.json', 'LICENSE')


def build():
    buffer = BytesIO()
    with ZipFile(buffer, 'w') as bundle:
        for name in KIT:
            source = ROOT / name
            if source.resolve() != source or not source.is_file():
                raise ValueError(f'Missing or unsafe path: {name}')
            bundle.writestr(ZipInfo(name), source.read_bytes(), compress_type=ZIP_DEFLATED)
    return buffer.getvalue()


if __name__ == '__main__':
    data = build()
    (ROOT / 'web/kit.zip').write_bytes(data)
    (ROOT / 'web/brief.md').write_bytes((ROOT / BRIEF).read_bytes())
    print('kit.zip', len(data), sha256(data).hexdigest())
