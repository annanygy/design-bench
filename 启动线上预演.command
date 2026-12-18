#!/bin/zsh
set -eu
cd -- "${0:A:h}/online"
admin_url='http://127.0.0.1:8787/admin/'
if curl --noproxy '*' -fsS --max-time 2 "$admin_url" 2>/dev/null | grep -q '评测管理 · DesignBench'; then
  exec open "$admin_url"
fi
if [[ ! -x node_modules/.bin/wrangler ]]; then
  print '请先进入 online 目录，按 README.md 安装依赖。'
  exit 1
fi
print "服务启动后打开 $admin_url"
exec python3 -B local.py
