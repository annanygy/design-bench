# DesignBench 线上服务与管理后台

这套服务用同一份 [Worker](worker.js) 处理评测站和独立展示站。默认在本机运行，使用 Wrangler 的 D1 与 Workers KV 模拟环境。旧版 Python 服务、首期 SQLite 投票库和本服务各自独立。

## 从干净源码启动

在 `online/` 目录操作。需要 Python 3.11 及以上和 Node.js 22.19 及以上，推荐 Node.js 24。首次安装依赖需要网络。本机运行不需要 Cloudflare 账号。

```sh
npm ci --ignore-scripts --no-audit --no-fund
python3 -B prepare.py --demo --out local-packages
npm run dev
```

在 macOS 上安装依赖后，也可双击仓库根目录的 `启动线上预演.command` 启动或重新打开管理入口。原有 `启动.command` 仍打开 Python 本地版。

1. 打开[管理后台](http://127.0.0.1:8787/admin/)，从仓库根目录的 `private/online-owner.key` 复制本机管理密钥。仅此密钥可登录，没有注册或默认密码。密钥文件只允许当前系统用户访问。不要复制 `online-signing.key` 到登录框。
2. 点「创建活动」，设置公开名称与可选截止时间。按浏览器本地时区录入。标题对投票者可见，请避开身份提示。
3. 上传至少两份 `local-packages/demo-*.zip`，填入演示用的模型与技能、四项初评、可选说明。样例只供验收。实际录入时，身份、四项分数和初评说明会在揭晓后公开。不要写私人备注。
4. 在「作品审核」逐份检查匿名预览，通过或驳回。最多上传 20 份，须完成全部审核，至少通过两份，通过的无技能基线至多一份。开放投票后作品名单固定。驳回的稿件不会进入前台。
5. 点击「开启投票」，用无痕窗口打开[评分站](http://127.0.0.1:8787/)。可复制指定活动的 `?event=…` 链接。快评和深评各自提交、看结果、导出。展品从 `http://localhost:8787` 读取，该主机没有评分或管理接口。
6. 返回「实时统计」查看 ECharts 和明细。后台在可见且未编辑时每 15 秒刷新，闲置 2 分钟后降为每分钟一次，闲置 5 分钟或隐藏页面后停止。返回或操作页面可恢复，也可手动刷新。可切换深评均分、快评偏好率。CSV 与 JSON 是去标识汇总，不含个人投票、个人评语、审核编号和登录信息。揭晓前还会隐藏作品身份和 AI 初评。
7. 遇到异常可先用「暂停投票」，已提交的票和原截止时间不变，作品仍可浏览。在截止或封票之前可恢复投票。核对异常后手动封票，或等待截止。到期瞬间按数据库时钟拒绝写入，无需等待定时任务。封票后仍能复核。**确认统一揭晓后不可撤回，复核结果也随之锁定**。每份作品在对应模式达到 5 个有效会话才公布该项统计和排名。

按 Control+C 停止，再执行 `npm run dev` 可继续使用本机数据。端口冲突时用 `npm run dev -- --port 8788`，评测站须用 `127.0.0.1` 打开。首次启动在 `private/` 创建两份本地随机密钥，存储位于 `online/.wrangler/state/`。备份时将这些资料单独加密保存，排除 Git、源码包和静态资源。更换管理密钥可使旧管理会话失效。更换签名密钥也会使匿名身份失效，评测中请保持不变。

## 接收真实作品

目前题型为高端耳机官网自由设计。作者用[复测工具](../runner/README.md)生成匿名包，另行保管身份记录。先在隔离环境审查网页、资源授权、作者标识、外链和脚本。**仅对已经信任的作品执行下面的转换**。哈希和格式检查无法证明代码安全，预处理会在离线 Chromium 内执行网页脚本。陌生投稿请使用一次性隔离环境，避免挂载真实数据和凭据。

```sh
python3 -m pip install -r ../runner/requirements.txt
python3 -m playwright install chromium
python3 -B prepare.py ../results/entry/anonymous.zip --trusted --out local-packages/entry.zip
```

后台接收转换后的展示包。转换工具检查题面哈希、验收状态与文件哈希，为 1280 和 390 两种视口生成全长图、缩略图和章节定位数据。支持单页静态作品，4–30 章，每包最多 24 MiB。服务端复核 ZIP 目录、路径、资源类型、身份线索和布局数据。未审核或驳回作品只能通过 10 分钟内有效的单稿签名链接预览。请将链接视为临时凭证，勿外传，避免记录完整 URL。

## 计票与权限

- 管理密钥须为高熵随机值。服务端只配置其 SHA-256 摘要。登录后用 HttpOnly 会话，8 小时失效，退出立即撤销。管理页面可以打开登录框，管理数据及操作均需验证。掌握密钥的人可执行全部管理操作。
- 线上通过 [Turnstile 服务端校验](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)核对成功状态、主机名和 `vote` 动作。通过后仅当前匿名身份在当前活动获 15 分钟有效期。缺少验证配置时拒绝投票。只有指定的双回环 HTTP 站点跳过验证。
- [限流绑定](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)按不同用途分开计数。每 60 秒按来源限制登录 6 次、未获验证通行的提交请求 60 次、已验证提交请求 360 次、读取活动状态 180 次、展示请求 1,200 次。另按每场匿名会话限制提交请求 60 次，其中同稿深评最多 12 次。请求包括重试。限流后保留当前选择或草稿供手动重试。各边缘节点分别计数，更新期间可能多放行少量请求。精确去重由 D1 负责。匿名身份使用有签名的浏览器 Cookie，期限 365 天，每场派生独立编号。D1 不保存原始 IP。清理 Cookie、切换设备或更换出口会影响判定，无法保证一人一票。
- 同一会话与活动每对稿件只能提交一次。深评按作品更新，改分不增加票数，内容完全相同的重试不更新评分行。10 秒内连续 5 组有效快评、20 秒内连续 5 份深评、至少 5 份深评全部同分均会标记。命中多个条件时优先复核。管理员可排除或恢复该会话在当前活动的全部投票。保留原始记录，标记本身不会扣票。
- 展示站仅提供审核允许的单个资源。D1 持有索引和审核结果。评分 Worker 每次核验权限和审核状态后，才复用已批准文件在当前节点的[短时缓存](https://developers.cloudflare.com/workers/runtime-apis/cache/)。仅缓存单个文件在块内的部分，最长 30 分钟。管理预览绕过缓存，缓存不可用时回退私有 [Workers KV](https://developers.cloudflare.com/kv/)。配合 iframe 沙箱、独立源、CSP、同源请求校验和主机限定 Cookie。请保留人工审核。

## 邀请制预发布

免费内测使用 [Cloudflare 提供的 workers.dev 地址](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)，供试用的评分站与作品展示站各用一个主机。正式域名需单独核对域名归属、DNS 占用和授权范围。默认配置只提供受邀访问，登录框、评测界面脚本及公开依赖声明可加载。

- 运行 `python3 -B staging.py check`，用占位参数检查两份配置，执行两次本地 dry-run。若要由组织者授权，使用 `python3 -B staging.py login` 在官方浏览器页面完成 [Wrangler OAuth](https://developers.cloudflare.com/workers/wrangler/commands/general/)。凭据和日志隔离到 `private/cloudflare-staging/`，不提交。授权会允许工具管理该账号的相关资源，项目目录隔离不限制云端账号权限。
- 授权只申请账号与用户读取、Worker 脚本、KV、D1 和 Turnstile 管理权限。授权后在控制台确认目标账号是 Workers Free，并核对可用额度、Workers 子域及资源重名情况。若套餐不明确、要求绑卡或订阅，停止操作。保持内测与生产的数据库、KV 命名空间和四项密钥独立。为内测专建 D1 `designbench-beta`、私有 KV 命名空间 `designbench-beta-private` 和仅登记评分主机的 [Turnstile Free](https://developers.cloudflare.com/turnstile/plans/) 组件。
- [配置生成器](staging.py) 的 `configs` 接受 Workers 子域标签、D1 UUID、公开站点键和 32 位十六进制 KV 命名空间 ID，生成评分和展示两份配置。使用 `online/.cf-*.jsonc` 临时配置，不可把真实参数写回示例。评分 Worker `designbench-beta` 先应用迁移、绑定密钥并部署。展示 Worker `designbench-beta-exhibits` 只通过 [Service Binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/http/) 转交带签名的只读路径及音视频范围，不绑定数据库、KV 或密钥。关闭预览别名。
- 内测 `ACCESS_MODE=invite`。生成与管理密钥无关的高熵邀请码，至少 16 个字符，建议 32 个随机字节。将其无换行 UTF-8 文本的小写 SHA-256 摘要配置为 `INVITE_KEY_HASH`。默认匿名访问须先输入邀请码，边缘限流阈值为同一来源每分钟 10 次。邀请码只通过表单提交，登录态保存 8 小时。内测入口与投票 Turnstile 分开校验。管理入口仍需独立管理密钥。
- 如需让 GitHub 读者直接参加某一期，保持 `ACCESS_MODE=invite`，在生成配置时传入 `link_event` 参数，将该场 20 位小写十六进制 ID 写入评分站的 `LINK_EVENT_ID`。启用后，任何人都可下载公开题面及复测包。未受邀访客只能看到指定场次，草稿不显示，其他场次仍需原邀请码。网站的 `/#quick`、`/#deep` 入口随活动状态更新。开放投票前须确认参评作品可公开展示。移除该变量并重新部署即可恢复全站邀请码要求，已有的短时作品链接按原时限过期。
- 受邀者获取的作品链接属于临时凭据，1 小时内可被持有者访问，失效后刷新评测页。更换邀请码摘要会撤销旧邀请会话和普通评审链接。审核预览链接有效期为 10 分钟。不要记录、转发或在外部系统缓存这两类地址。未签名的普通作品路径在内测中关闭。
- 先上传合成样例。在两台设备验证未受邀访问、错误邀请码、管理权限隔离、有效和重复验证、双域隔离、重复投票、封票和导出。首期作品的授权审核与服务验证分开完成，不自动同步旧版稿件和选票。

### 免费额度与同步

- 按账户核算 [KV 额度](https://developers.cloudflare.com/kv/platform/pricing/)。免费存储为 1 GB，每日最多读 10 万个键，写、删和列举各 1,000 次。每包按 2 MiB 分块，24 MiB 的包最多写 12 个键。上传时使用新键，写完才提交 D1 索引。写入失败时尝试清理，超额后等待额度恢复，切勿升级套餐。
- 新分块在其他地区[可能延迟 60 秒以上](https://developers.cloudflare.com/kv/concepts/how-kv-works/)。已授权的读取遇到分块缺失时返回不可缓存的 503，请稍后重试。不要重复上传或绕开审核。展示域不提供存储列表或整包下载。
- [Workers Free](https://developers.cloudflare.com/workers/platform/pricing/) 每天最多 10 万次动态请求，每次 CPU 时间上限 10 毫秒。两个独立 Worker 的配置只让明确列出的公开脚本、样式和图标[直接走静态托管](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)。网页入口、验证、下载及作品仍经过 Worker。独立展示入口先限流再转交评分服务。单 Worker 双主机配置须保持全部路径优先执行 Worker。已进入 Worker 的请求即使被限流也可能计入额度。请从小型合成包开始验证，记录各端实际用量，本机能上传的大小不保证云端能处理。超额时缩小内测范围或暂缓测试。
- 评审、会话、去重和票数仍在 [D1](https://developers.cloudflare.com/d1/platform/pricing/)。每日行读取和行写入额度分别为 500 万和 10 万。记录实际用量时应包含索引更新和管理后台轮询。

### 本机用量提醒

在组织者已授权的机器上，使用项目专属 Wrangler 配置。将目标 Cloudflare 账号 ID 的 UTF-8 字符串（不含换行）的 SHA-256 小写十六进制摘要保存在私有目录 `private/cloudflare-staging/beta/account.sha256`。工具只匹配此账号，并使用当前授权查询汇总。不要把访问凭据放进前端、命令行参数或公共仓库。

在仓库根目录运行 `python3 -B online/quota.py`。追加 `--watch` 可每 5 分钟在终端检查，按 Ctrl+C 结束。达到 70% 提醒，90% 紧急，100% 提示达到参考上限。日用量按账号汇总，北京时间 08:00 重置。[分析数据](https://developers.cloudflare.com/analytics/graphql-api/)可能有采样和延迟，内部调用、其他项目等会影响估算。缺失指标显示未知，请对照 Cloudflare 控制台。监控不常驻云端，不自动暂停投票。建议在大范围分享前开启监控，优先复核异常，必要时暂停并在恢复后检查票数。

## 云端接入清单

以下只描述经授权后如何配置。开发和 CI 都不会创建云资源或发布。请在独立预发布环境先验证真实主机与防刷配置。

1. 从审核后的源码快照准备 GitHub 仓库，遵循[发布检查](../docs/验证与维护.md)。不推送本机私有资料和未经检查的历史。不要把仓库根目录、`web/` 或 `.wrangler/` 当作公开静态目录。
2. 准备两个独立 HTTPS 主机，推荐使用不同注册域名。将 [生产模板](wrangler.production.toml.example) 复制为忽略文件 `wrangler.production.toml`，把两个 [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) 与对应的 `VOTE_ORIGIN`、`DISPLAY_ORIGIN` 同步替换，源地址末尾不加斜杠。保留 `workers_dev = false`、`preview_urls = false` 和 [`run_worker_first = true`](https://developers.cloudflare.com/workers/static-assets/binding/)，避免静态文件绕过展示域隔离。
3. 配置专用 [D1](https://developers.cloudflare.com/d1/worker-api/d1-database/) 名称与 UUID、私有 KV 命名空间 ID、八个独立的限流命名空间。确认部署账号的额度与费用。Turnstile 仅允许评分域名，在模板填公开站点键。
4. 为生产环境另生成至少 32 字节的随机管理密钥，采用 64 字符十六进制文本，并安全保管。用无换行 UTF-8 文本计算其小写 SHA-256 摘要作为 `OWNER_KEY_HASH`。另生成独立的随机 `SIGNING_KEY`。生产模板默认要求邀请码。将独立的 `INVITE_KEY_HASH`、上述两项和 `TURNSTILE_SECRET` 只写入 Worker Secrets，不进配置文件、日志、前端或 Git。切勿复用本机值。生产配置下的应用须在密钥齐全后才可用。
5. 在 `online/` 运行 `npm run build` 和 `npx wrangler deploy --dry-run --config wrangler.production.toml` 检查绑定。正式变更时单独审批远端 D1 迁移、密钥配置和部署，全程显式选择生产配置。迁移目录为 [migrations](migrations/0001_core.sql)，按编号应用。旧环境升级时先应用 0004_pause.sql，为原活动添加默认关闭的暂停开关，再部署展示入口和评分服务。定时任务每 5 分钟整理已到期的活动和管理会话。
6. 真实验收应覆盖 Turnstile 有效、失败与重放，跨域请求、拒绝未审稿、缓存策略、HTTPS Cookie、KV 跨块读取与音频拖动、定时封票、备份恢复以及预期并发下的成本。只在展品分发许可单独通过后开放评测。

## 验证

```sh
npm test
python3 -B -m unittest discover -s tests -v
npm run check:bundle
node tests/linked.mjs
npm run test:browser
python3 -B staging.py check
python3 -B tests/browser.py --invite
```

Python 展示包检查和浏览器集成测试需要上面的 Playwright 环境。集成测试创建临时所有者、D1、KV 和一次性端口，服务端和投票写入使用本地 Worker，外部 Turnstile 使用模拟响应。`python3 -B tests/pilot.py` 仅供持有 11 份本地展品与验证资料的维护者使用，会在临时库中用占位身份回归展示流程。CI 只使用合成样例。
