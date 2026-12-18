"""Prepare two invite-only Workers. No remote provisioning or deployment in this script."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import tomllib
from uuid import UUID

HERE = Path(__file__).resolve().parent
CLI = HERE/'node_modules/.bin/wrangler'
PRIVATE = HERE.parent/'private'/'cloudflare-staging'
SCOPES = ('account:read','user:read','workers_kv:write','workers_scripts:write',
          'd1:write','challenge-widgets.write')


def environment(home):
    if home.is_symlink() or home.parent.is_symlink():
        raise ValueError('Refusing linked storage')
    home.mkdir(exist_ok=True, parents=True, mode=0o700)
    if home.stat().st_mode & 0o077:
        raise ValueError('Cloudflare storage must be owner-only')
    # Keep the project's OAuth profile, logs and preferences outside of global Wrangler.
    env = {k:v for k,v in os.environ.items() if not k.startswith(('CLOUDFLARE_', 'CF_', 'WRANGLER_'))}
    env.update(HOME=str(home), XDG_CONFIG_HOME=str(home), WRANGLER_LOG_PATH=str(home/'logs'),
               CLOUDFLARE_AUTH_USE_KEYRING='false',
               WRANGLER_SEND_METRICS='false',WRANGLER_HIDE_BANNER='true',
               WRANGLER_NO_UPDATE_CHECK='true',CLOUDFLARE_CF_FETCH_ENABLED='false')
    if sys.platform=='darwin' and Path('/etc/ssl/cert.pem').is_file():
        env.setdefault('NODE_EXTRA_CA_CERTS','/etc/ssl/cert.pem')
    return env


def configs(subdomain, database_id, site_key, namespace_id, *, link_event=None):
    if not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?',subdomain):
        raise ValueError('Expected a workers.dev account label')
    if not re.fullmatch(r'[a-zA-Z0-9_-]{16,100}',site_key):
        raise ValueError('Expected the public Turnstile site key')
    if not UUID(database_id).version:
        raise ValueError('Expected the staging database UUID')
    if not re.fullmatch(r'[0-9a-f]{32}',namespace_id):
        raise ValueError('Expected the KV namespace ID')
    main = tomllib.loads((HERE/'wrangler.toml').read_text())
    root = 'designbench-beta'
    media = root+'-exhibits'
    origin = f'https://{root}.{subdomain}.workers.dev'
    display = f'https://{media}.{subdomain}.workers.dev'
    main.update(name=root, workers_dev=True, preview_urls=False,
                vars=dict(ACCESS_MODE='invite',VOTE_ORIGIN=origin,DISPLAY_ORIGIN=display,
                          TURNSTILE_SITE_KEY=site_key))
    if link_event is not None:
        if not re.fullmatch(r'[0-9a-f]{20}', link_event):
            raise ValueError('Expected one event ID for link access')
        main['vars']['LINK_EVENT_ID'] = link_event
    main['d1_databases'][0].update(database_name=root,database_id=str(UUID(database_id)))
    main['kv_namespaces'][0]['id']=namespace_id
    for index, binding in enumerate(main['ratelimits'],1):
        binding['namespace_id']=str(45000+index)
    # Only the split-host deployment can bypass the Worker for public UI files.
    # Keep HTML, downloads, the API and every private route behind their existing checks.
    public_ui = ('mark.svg','app.js','home.js','long-view.js','pages.js','personal.js',
                 'rating.js','studio.js','ui.js','base.css','studio.css',
                 'admin/admin.css','admin/admin.js','admin/echarts.min.js')
    main['assets']['run_worker_first'] = ['/*', *('!/'+path for path in public_ui)]
    media_limit = next(item for item in main['ratelimits'] if item['name']=='EXHIBIT_RATE')
    main['ratelimits'].remove(media_limit)
    main['vars']['DISPLAY_GATEWAY']='1'
    gateway=dict(ratelimits=[media_limit],main='gateway.js',name=media,workers_dev=True,preview_urls=False,
                 compatibility_date=main['compatibility_date'],send_metrics=False,
                 vars=dict(DISPLAY_ORIGIN=display),services=[dict(binding='REVIEWS',service=root)])
    return main, gateway


def login():
    print('请在浏览器登录 Cloudflare 并查看本次授权。完成后可关闭该网页。',flush=True)
    result=subprocess.run([CLI,'login','--scopes',*SCOPES],cwd=HERE,env=environment(PRIVATE),
                          capture_output=True,text=True)
    if result.returncode:
        msg=result.stdout+result.stderr
        if 'Timed out' in msg:
            sys.exit('本次登录已超时，请再次启动授权。')
        if 'EADDRINUSE' in msg:
            sys.exit('本机登录回调端口已占用，请等待上一次登录结束。')
        sys.exit('登录未完成，未创建或部署云资源。')
    print('已完成项目专用授权，尚未部署。')


def check():
    subprocess.run([sys.executable,'-B','build.py'],cwd=HERE,check=True)
    with tempfile.TemporaryDirectory(prefix='bench-config-') as tmp:
        home = Path(tmp).resolve()
        env=environment(home)
        for config in configs('sample', '12345678-1234-4234-8234-123456789abc','example-site-key','a'*32):
            with tempfile.NamedTemporaryFile(dir=HERE,prefix='.cf-dry-',suffix='.jsonc',mode='w') as cfg:
                json.dump(config,cfg)
                cfg.flush()
                subprocess.run([CLI,'deploy','--dry-run','--config',cfg.name,
                                '--outdir',home/config['name']],env=env,cwd=HERE,check=True)


if __name__=='__main__':
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['check','login'])
    args=parser.parse_args()
    if args.action=='login':
        login()
    else:
        check()
