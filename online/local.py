"""Run separate local Workers storage on loopback. No Cloudflare account required."""
import argparse
from hashlib import sha256
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
CLI = HERE/'node_modules/.bin/wrangler'


def secret(path):
    if path.is_symlink():
        raise ValueError('Refusing a linked local key')
    if not path.exists():
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as stream:
            stream.write(secrets.token_hex(32)+'\n')
    if not path.is_file() or path.stat().st_mode & 0o077:
        raise ValueError('Only the owner may read the local key file')
    text = path.read_text().strip()
    if len(text)!=64 or any(c not in '0123456789abcdef' for c in text):
        raise ValueError('Expected a 32-byte hex key')
    return text


def run(root, storage, port, invite=False):
    os.umask(0o077)
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    if root.is_symlink() or storage.is_symlink() or storage.parent.is_symlink():
        raise ValueError('Refusing linked storage')
    owner = root/'online-owner.key'
    digest = sha256(secret(owner).encode()).hexdigest()
    signing = secret(root/'online-signing.key')
    env = {**os.environ, 'WRANGLER_SEND_METRICS':'false', 'WRANGLER_LOG_PATH':str(storage/'logs'),
           'WRANGLER_NO_UPDATE_CHECK':'true','WRANGLER_HIDE_BANNER':'true',
           'CLOUDFLARE_CF_FETCH_ENABLED':'false'}
    subprocess.run([sys.executable, '-B', 'build.py'], cwd=HERE, check=True)
    common = ['--local','--persist-to',str(storage)]
    subprocess.run([CLI, 'd1','migrations','apply','DB',*common,'--force'], cwd=HERE, env=env, check=True)
    with tempfile.TemporaryDirectory(prefix='designbench-vars-') as tmp:
        file = Path(tmp)/'.env'
        values=f'OWNER_KEY_HASH={digest}\nSIGNING_KEY={signing}\n'
        if invite:
            code = secret(root/'online-invite.key')
            values += f'INVITE_KEY_HASH={sha256(code.encode()).hexdigest()}\n'
        file.write_text(values)
        print(f'本机管理入口 http://127.0.0.1:{port}/admin/\n本机所有者密钥保存在 {owner}', flush=True)
        subprocess.run([CLI,'dev',*common,'--ip','127.0.0.1','--port',str(port),
                        '--inspector-port','0','--env-file',str(file),
                        '--var','ACCESS_MODE:'+('invite' if invite else 'public'),
                        '--var',f'VOTE_ORIGIN:http://127.0.0.1:{port}',
                        '--var',f'DISPLAY_ORIGIN:http://localhost:{port}',
                        '--no-show-interactive-dev-session','--log-level','warn'],
                       cwd=HERE,env=env,check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port',type=int,default=8787)
    parser.add_argument('--temporary',type=Path, help='New directory for an isolated integration test')
    parser.add_argument('--invite',action='store_true',help='Require an invitation for an isolated trial')
    args = parser.parse_args()
    if args.invite and not args.temporary:
        parser.error('Use a fresh --temporary directory for invitation testing')
    if not 1024 <= args.port < 65536:
        parser.error('Choose a port from 1024 to 65535')
    try:
        if args.temporary:
            root=args.temporary.resolve()
            root.mkdir(mode=0o700)
            run(root,root/'storage',args.port,args.invite)
        else:
            run(HERE.parent/'private',HERE/'.wrangler/state',args.port)
    except KeyboardInterrupt:
        pass
