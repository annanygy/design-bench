"""Check account-wide Cloudflare Free usage without calling the voting site."""
import argparse
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from http.client import HTTPSConnection, HTTPException
import json
import os
import re
import subprocess
import time

if __package__:
    from . import staging
else:
    import staging

# UTC day, all scripts, databases and namespaces. Do not group by visitor.
QUERY = """
query Usage($id: string!, $day: Date!) {
  viewer {
    accounts(filter: {accountTag: $id}) {
      workersInvocationsAdaptive(filter: {date: $day}, limit: 1) {sum {requests}}
      d1AnalyticsAdaptiveGroups(filter: {date: $day}, limit: 1) {sum {rowsRead rowsWritten}}
      kvOperationsAdaptiveGroups(filter: {date: $day}, limit: 100) {
        dimensions {actionType}
        sum {requests}
      }
    }
  }
}
"""
LIMITS = {
    'requests': ('Workers 调用', 100_000),
    'read': ('KV 读取', 100_000),
    'write': ('KV 写入', 1_000),
    'delete': ('KV 删除', 1_000),
    'list': ('KV 列表', 1_000),
    'rowsRead': ('D1 读取行', 5_000_000),
    'rowsWritten': ('D1 写入行', 100_000),
}


def project_token():
    env = staging.environment(staging.PRIVATE)
    env['WRANGLER_WRITE_LOGS'] = 'false'
    result = subprocess.run([staging.CLI, 'auth', 'token', '--json'], cwd=staging.HERE, env=env,
                            stdin=subprocess.DEVNULL, capture_output=True, check=True, timeout=30)
    auth = json.loads(result.stdout)
    if auth['type'] != 'oauth' or not auth['token']:
        raise ValueError
    return auth['token']


def api(token, endpoint, payload=None):
    # A fixed TLS host and no redirect following. Never print API or Wrangler errors.
    client = HTTPSConnection('api.cloudflare.com', timeout=15)
    try:
        client.request('GET' if payload is None else 'POST', '/client/v4/'+endpoint,
                       None if payload is None else json.dumps(payload),
                       {'Authorization': 'Bearer '+token, 'Content-Type': 'application/json'})
        response = client.getresponse()
        if response.status != 200:
            raise ValueError
        result = json.load(response)
        if result.get('errors'):
            raise ValueError
        return result
    finally:
        client.close()


def usage(day):
    pin = (staging.PRIVATE/'beta'/'account.sha256').read_text().strip()
    if not re.fullmatch('[a-f0-9]{64}', pin):
        raise ValueError
    token = project_token()
    account, = [row['id'] for row in api(token, 'accounts')['result']
                if sha256(row['id'].encode()).hexdigest() == pin]
    data = api(token, 'graphql', {'query': QUERY, 'variables': {'id': account, 'day': day}})
    stats, = data['data']['viewer']['accounts']
    counts = {}
    for group, fields in [('workersInvocationsAdaptive', ('requests',)),
                          ('d1AnalyticsAdaptiveGroups', ('rowsRead', 'rowsWritten'))]:
        if stats.get(group):
            row, = stats[group]
            for field in fields:
                counts[field] = row['sum'].get(field)
    for row in stats.get('kvOperationsAdaptiveGroups') or []:
        action = row['dimensions']['actionType']
        if action in ('read', 'write', 'delete', 'list'):
            counts[action] = row['sum'].get('requests')
    return counts


def level(count, limit):
    if type(count) is not int or count < 0:
        return '未知'
    if count >= limit:
        return '达到参考上限'
    if count * 10 >= limit * 9:
        return '紧急'
    if count * 10 >= limit * 7:
        return '预警'
    return '正常'


def check():
    now = datetime.now(timezone.utc)
    print(f'\n{now.astimezone(timezone(timedelta(hours=8))):%F %T} 北京时间 · 当日账号汇总 · 08:00 重置')
    try:
        counts = usage(now.date().isoformat())
    except (OSError, HTTPException, subprocess.SubprocessError, ValueError, TypeError, KeyError, AttributeError):
        print('查询失败，请核对项目授权、账号和网络。')
        counts = {}
    alert = False
    for field, (label, limit) in LIMITS.items():
        value = counts.get(field)
        status = level(value, limit)
        if status == '未知':
            print(f'{label}  未知（未返回统计） / {limit:,}')
        else:
            print(f'{label}  {value:,} / {limit:,}  {value/limit:.1%}  {status}')
            alert |= status != '正常'
    if alert:
        print('\a请核对用量趋势和异常会话。此工具不会自动暂停或限制投票。')
    if alert or not counts:
        print('Cloudflare 控制台  https://dash.cloudflare.com/')
    return 1 if not counts else 0


def main():
    parser = argparse.ArgumentParser(description='只读检查 Cloudflare Free 当日用量')
    parser.add_argument('--watch', action='store_true', help='在前台每 5 分钟检查一次，按 Ctrl+C 结束')
    args = parser.parse_args()
    print('70% 预警，90% 紧急。分析数据可能延迟或采样，内部调用等会影响估算。请以控制台为准。')
    print('https://dash.cloudflare.com/')
    if args.watch:
        print('每 5 分钟自动检查，按 Ctrl+C 停止。')
    while True:
        code = check()
        if not args.watch:
            return code
        time.sleep(300)


if __name__ == '__main__':
    os.umask(0o077)
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print('已停止检查。')
