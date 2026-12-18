"""Check run metadata and freeze a small, self-contained offline website."""

from hashlib import sha256
from html.parser import HTMLParser
import io
import json
import math
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


TEXT = {'.html', '.css', '.js', '.mjs', '.svg', '.txt'}
MEDIA = {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.ico', '.mp3',
         '.ogg', '.wav', '.m4a', '.mp4', '.webm', '.woff2', '.woff', '.ttf', '.otf'}
MAX_BYTES = 100 * 1024 * 1024
SENSITIVE = re.compile(
    r'/(?:Users|home|private/tmp|var/folders|tmp)/|[a-z]:[\\/]+Users[\\/]|'
    r'-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[a-z0-9_-]{18,}|'
    r'\b(?:ghp_|github_pat_)[a-z0-9_]{20,}|\bBearer\s+\S{12,}|'
    r'\b(?:api[_-]?key|access[_-]?token|password)\s*["\']?\s*[:=]\s*\S+',
    re.I,
)
IDENTITY = re.compile(
    r'(?<![a-z0-9])(?:openai|openclaw|codex|claude|chatgpt|gpt|gemini|deepseek|qwen|kimi|glm|'
    r'frontend-design|skill|design-taste-frontend|ui-ux-pro-max)(?![a-z0-9])|'
    r'无技能|匿名编号|初评|<meta\s+name=["\']author["\']',
    re.I,
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def encoded(data):
    return (json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False) + '\n').encode()


def digest(blob):
    return sha256(blob).hexdigest()


def load_record(path):
    require(path.stat().st_size < 1_000_000, '请精简登记文件至 1 MB 以内')
    data = json.loads(path.read_text(encoding='utf-8-sig'))
    template = Path(__file__).resolve().parents[1] / 'skill-registry' / 'run.example.json'
    fields = json.loads(template.read_text(encoding='utf-8')).keys()
    require(isinstance(data, dict) and data.keys() == fields, '登记字段应与 run.example.json 一致')
    require(not SENSITIVE.search(encoded(data).decode()), '登记表疑似含本机路径或凭据')

    def string(value):
        return isinstance(value, str) and value.strip()

    def named(value, keys):
        return isinstance(value, dict) and value.keys() == keys and all(map(string, value.values()))

    require(isinstance(data['pair_id'], str) and re.fullmatch('[a-zA-Z0-9_-]{1,64}', data['pair_id']),
            '请填写有效的 pair_id')
    require(type(data['repeat']) is int and data['repeat'] > 0, 'repeat 须为正整数')
    require(named(data['model'], {'name', 'version'}), '请填写模型名称和版本')
    skill = data['skill']
    if skill is not None:
        require(named(skill, {'name', 'source', 'version', 'sha256'})
                and re.fullmatch('[A-Fa-f0-9]{64}', skill['sha256']), '请填写技能来源、版本与校验值')
    require(string(data['client']) and string(data['budget']), '请填写客户端和预算')
    minutes = data['duration_minutes']
    require(type(minutes) in (int, float) and math.isfinite(minutes) and minutes > 0,
            'duration_minutes 须大于 0')
    for key in ('prompts', 'asset_sources'):
        require(isinstance(data[key], list) and all(map(string, data[key])), f'{key} 请填写文本列表')
    count = data['image_count']
    require(type(count) is int and count == len(data['prompts']), '请为每次生图登记一条提示词')
    require(string(data['image_model']) if count else data['image_model'] is None,
            '请核对生图模型和次数')
    require(data['asset_sources'], '请填写素材来源与许可，自制也须注明')
    require(isinstance(data['deviations'], str), 'deviations 请填写文本')
    return data


class Links(HTMLParser):
    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if value and key in {'href', 'xlink:href', 'src', 'action', 'formaction', 'poster'}:
                url = unquote(value).strip().replace('\\', '/')
                parts = urlsplit(url)
                require(parts.scheme in ('', 'data') and not url.startswith('/')
                        and '..' not in parts.path.split('/'), '网页引用了外部路径或非本地链接')


def snapshot(site: Path, record=None, run=None):
    require(site.is_dir() and not site.is_symlink(), '请选择真实的作品目录')
    require(not record or not record.resolve().is_relative_to(site.resolve()), '请把登记表移出作品目录')
    # Custom models and skills need not appear on our list. Check declared names too.
    names = {part['name'].strip().casefold() for part in (run['model'], run['skill']) if part} if run else set()

    def identified(value):
        folded = value.casefold()
        return IDENTITY.search(value) or any(name in folded for name in names if len(name) >= 3)

    files = {}
    used = 0
    for item in sorted(site.rglob('*')):
        name = item.relative_to(site).as_posix()
        require(not item.is_symlink(), '作品内不能有符号链接')
        require(not item.name.startswith('.') and '\\' not in name
                and ':' not in name and name.isprintable(), '请移除隐藏文件或特殊文件名')
        if item.is_dir():
            continue
        require(item.is_file() and item.stat().st_nlink == 1, '作品只能包含普通文件，不能有硬链接')
        ext = item.suffix.lower()
        license_file = re.fullmatch(r'(?:[\w.-]*[-_.])?(?:license|licence|ofl|notice)(?:\.txt)?', item.name, re.I)
        require(ext in MEDIA or (ext in TEXT and ext != '.txt') or license_file,
                '请检查文件类型，仅保留静态网页、媒体、字体和许可文件')
        used += item.stat().st_size
        require(used <= MAX_BYTES and len(files) < 500, '作品须在 100 MiB、500 个文件以内')
        require(not identified(name), '文件名疑似含模型或技能身份')
        blob = item.read_bytes()
        if ext in TEXT or license_file:
            text = blob.decode('utf-8-sig')
            require(not SENSITIVE.search(text), f'{name} 疑似含本机路径或凭据')
            require(not identified(text), f'{name} 疑似含作者、模型或技能身份')
            if ext in {'.html', '.svg'}:
                parser = Links()
                parser.feed(text)
                parser.close()
        files[name] = blob
    require('index.html' in files, '作品根目录缺少 index.html')
    return files


def archive(files, report):
    """Use only the validated bytes. No paths, mtimes or ownership from the source tree."""
    stream = io.BytesIO()
    with ZipFile(stream, 'w') as package:
        for name, blob in files.items():
            package.writestr(ZipInfo('site/' + name), blob, compress_type=ZIP_DEFLATED)
        package.writestr(ZipInfo('report.json'), report, compress_type=ZIP_DEFLATED)
    return stream.getvalue()
