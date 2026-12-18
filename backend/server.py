"""DesignBench local HTTP entry point and offline round administration."""

import argparse
from hashlib import sha256
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import TemporaryDirectory
from urllib.parse import unquote

if __package__:
    from .store import Problem, Store
else:
    from store import Problem, Store

ROOT = Path(__file__).resolve().parents[1]
if not __package__:
    sys.path.insert(0, str(ROOT))
from tools.demo import PUBLIC_UI, build_demo

WEB = ROOT / 'web'
PUBLIC_FILES = {*PUBLIC_UI, 'kit.zip', 'brief.md', 'validation.json'}
EXHIBIT_TYPES = {'.html', '.css', '.js', '.svg', '.jpg', '.png', '.webp', '.mp3', '.woff2', '.ttf', '.txt'}
MAX_BODY = 16384

SITE_POLICY = (
    "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; "
    "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; form-action 'none'"
)


def exhibit_policy(origin, key):
    # Opaque sandbox origins need explicit resource URLs, including module scripts.
    source = f'{origin}/exhibits/{key}/'
    return (
        "sandbox allow-scripts; default-src 'none'; form-action 'none'; frame-ancestors 'self'; "
        f"script-src {source} 'unsafe-inline'; style-src {source} 'unsafe-inline'; "
        f"img-src {source} data: blob:; font-src {source} data:; "
        f"media-src {source} data: blob:; base-uri {source}"
    )


def parse_range(header, size):
    match = re.fullmatch(r'bytes=(\d{0,16})-(\d{0,16})', header)
    if not match or not any(match.groups()) or not size:
        raise Problem(416, '请求范围无效')
    first, last = match.groups()
    start = int(first) if first else max(0, size - int(last))
    end = min(size - 1, int(last)) if first and last else size - 1
    if start > end:
        raise Problem(416, '请求范围超出文件大小')
    return start, end


class Handler(BaseHTTPRequestHandler):
    server_version = 'DesignBench'
    sys_version = ''
    timeout = 15

    def log_message(self, *args):
        # Do not retain IP addresses, request targets or cookie values.
        pass

    def _headers(self, status, length, mime):
        self.send_response(status)
        self.send_header('Content-Length', str(length))
        self.send_header('Content-Type', mime)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')

    def _json(self, payload, status=200, token=None):
        if self.server.demo and status == 200:
            payload = {**payload, 'demo': True}
        data = json.dumps(payload, ensure_ascii=False).encode()
        self._headers(status, len(data), 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
        if token:
            self.send_header('Set-Cookie',
                             f'{self.server.cookie_name}={token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=31536000')
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(data)

    def _token(self):
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get('Cookie', ''))
        except CookieError:
            return None
        name = self.server.cookie_name
        return cookies[name].value if name in cookies else None

    def _read_json(self):
        if self.headers.get_content_type() != 'application/json':
            raise Problem(415, '仅支持 JSON 请求')
        lengths = self.headers.get_all('Content-Length', [])
        if ('Transfer-Encoding' in self.headers or len(lengths) != 1
                or not re.fullmatch(r'[0-9]{1,9}', lengths[0])):
            raise Problem(400, '请提供有效的请求长度')
        size = int(lengths[0])
        if size > MAX_BODY:
            raise Problem(413, '请求内容过长')
        try:
            data = self.rfile.read(size)
            if len(data) != size:
                raise ValueError()
            obj = json.loads(data.decode('utf-8'))
            if not isinstance(obj, dict):
                raise ValueError()
            # Reject escaped unpaired surrogates before writing to SQLite.
            json.dumps(obj, ensure_ascii=False).encode()
            return obj
        except (ValueError, RecursionError):
            raise Problem(400, '请求内容格式错误') from None

    def _api(self, path):
        if (self.headers.get('Origin', self.origin) != self.origin
                or self.headers.get('Sec-Fetch-Site', 'same-origin') not in ('same-origin', 'none')):
            raise Problem(403, '仅允许本站请求')
        store = self.server.store
        token = self._token()
        if self.command == 'GET' and path == '/api/state':
            session = store.issue_session(token)
            self._json(store.state(session), token=session if session != token else None)
        elif self.command == 'POST' and path in ('/api/rating', '/api/quick'):
            if self.headers.get('X-DesignBench') != '1':
                raise Problem(403, '请求校验失败')
            body = self._read_json()
            self._json(store.state(token, path.removeprefix('/api/'), body))
        else:
            raise Problem(404, '接口不存在')

    def _static(self, path):
        parts = ('index.html' if path == '/' else path[1:]).split('/')
        if any(not p or p.startswith('.') or '\\' in p or '\0' in p for p in parts):
            raise Problem(404, '文件不存在')
        exhibit = parts[0] == 'exhibits'
        if exhibit:
            if (len(parts) < 3 or parts[1] not in self.server.store.entries
                    or Path(parts[-1]).suffix.lower() not in EXHIBIT_TYPES):
                raise Problem(404, '作品不存在')
        elif len(parts) != 1 or parts[0] not in PUBLIC_FILES:
            raise Problem(404, '文件不存在')
        root = self.server.web
        file = root
        try:
            for part in parts:
                file /= part
                if file.is_symlink():
                    raise Problem(404, '文件不存在')
            if not file.is_file() or file.stat().st_nlink != 1 or not file.resolve().is_relative_to(root):
                raise Problem(404, '文件不存在')
            size = file.stat().st_size
        except OSError:
            raise Problem(404, '文件不存在') from None
        mime = mimetypes.guess_type(file.name)[0] or 'application/octet-stream'
        if mime.startswith('text/'):
            mime += '; charset=utf-8'
        partial = 'Range' in self.headers
        start, end = parse_range(self.headers['Range'], size) if partial else (0, size - 1)
        self._headers(206 if partial else 200, end - start + 1, mime)
        self.send_header('Accept-Ranges', 'bytes')
        if partial:
            self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        if exhibit:
            # Public fonts, ES modules and media must load inside opaque sandbox frames.
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Content-Security-Policy', exhibit_policy(self.origin, parts[1]))
            self.send_header('Cache-Control', 'public, max-age=600')
        else:
            self.send_header('Content-Security-Policy', SITE_POLICY)
            self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        if self.command != 'HEAD':
            with file.open('rb') as stream:
                stream.seek(start)
                left = end - start + 1
                while left > 0:
                    chunk = stream.read(min(65536, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)

    def _dispatch(self):
        try:
            host = self.headers.get('Host', '').lower()
            port = self.server.server_port
            if host not in (f'127.0.0.1:{port}', f'localhost:{port}'):
                raise Problem(403, '请使用本地地址')
            self.origin = 'http://' + host
            path = unquote(self.path.split('?', 1)[0])
            if not path.startswith('/'):
                raise Problem(400, '请求路径错误')
            if path.startswith('/api/'):
                self._api(path)
            elif self.command in ('GET', 'HEAD'):
                self._static(path)
            else:
                raise Problem(405, '不支持此操作')
        except Problem as problem:
            self._json({'error': str(problem)}, problem.status)
        except sqlite3.Error:
            self._json({'error': '评分库暂不可用，请稍后重试'}, 503)
        except (BrokenPipeError, ConnectionResetError):
            pass  # A preview closed before its last resource finished transferring.

    do_GET = do_HEAD = do_POST = _dispatch


def make_server(store, port, web=WEB, *, demo=False):
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.demo = demo
    server.web = web.resolve()
    server.store = store
    # Browsers share cookies across ports. Keep a separate session for a practice database.
    suffix = sha256(str(store.path.resolve()).encode()).hexdigest()[:12]
    server.cookie_name = 'db_viewer_' + suffix
    return server


def serve(args, root, db):
    manifest = root / 'private' / 'round.json'
    if not manifest.is_file():
        raise ValueError('缺少首期私有清单。公开源码可运行 python3 -B backend/server.py --demo')
    store = Store(db, manifest)
    if args.command != 'serve':
        print(json.dumps(store.manage(args.command), ensure_ascii=False, indent=2))
        return
    with make_server(store, args.port, root / 'web', demo=args.demo) as server:
        url = f'http://127.0.0.1:{server.server_port}/'
        if args.demo:
            print('演示样例 · 关闭服务后临时评分库会清除')
        print(f'DesignBench {url}   按 Control+C 停止服务', flush=True)
        if args.open:
            import webbrowser
            webbrowser.open(url)
        server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description='DesignBench 本地评分服务')
    parser.add_argument('command', choices=['serve', 'stats', 'close', 'reveal'],
                        default='serve', nargs='?', help='启动服务、统计、封票或揭晓')
    parser.add_argument('--port', type=int, help='本地端口，默认 8765，演示模式 8766')
    parser.add_argument('--demo', action='store_true', help='用临时目录和合成样例演示，不访问首期票库')
    parser.add_argument('--db', type=Path,
                        help='本轮数据库文件，默认 private/votes.sqlite3')
    parser.add_argument('--open', action='store_true', help='启动后打开本机浏览器')
    args = parser.parse_args()
    if args.demo and (args.db is not None or args.command != 'serve'):
        parser.error('--demo 仅用于临时演示，不能指定数据库或管理命令')
    if args.port is None:
        args.port = 8766 if args.demo else 8765
    if not 0 <= args.port <= 65535:
        parser.error('端口须为 0 到 65535')
    if args.db is None:
        args.db = ROOT / 'private' / 'votes.sqlite3'
    if args.db.resolve().is_relative_to(WEB.resolve()):
        parser.error('评分库需保存在 web 目录之外')
    if args.command != 'serve' and not args.db.is_file():
        parser.error('指定的评分库不存在，请先启动服务')
    try:
        if args.demo:
            with TemporaryDirectory(prefix='designbench-demo-') as folder:
                root = Path(folder)
                build_demo(root)
                serve(args, root, root / 'private' / 'demo.sqlite3')
        else:
            serve(args, ROOT, args.db)
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError, sqlite3.Error) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
