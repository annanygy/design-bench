# DesignBench · 设计盲评

[English](README_EN.md) · [贡献指南](CONTRIBUTING.md) · [许可核查](THIRD_PARTY.md)

**同一道考题，11 份 AI 设计。你愿意为哪一款耳机花 3,299 元？**

| 我想做什么 | 从这里开始 |
| --- | --- |
| 用自己的 AI 试一试 | [下载复测工具包](https://designbench-beta.designbench-29960a.workers.dev/kit.zip) · [查看考题](challenges/headphones/brief.md) · [复制双组指令](runner/prompts/pair.md) |
| 给作品投票 | [快速盲评](https://designbench-beta.designbench-29960a.workers.dev/#quick) · [深度盲评](https://designbench-beta.designbench-29960a.workers.dev/#deep) |

**第一期已开放投票，无需注册或邀请码。** 快速盲评每次比较两份作品，深度盲评可以逐份按 20 分制打分。任选一种即可参与，个人结果可分别导出。

请按页面体验独立判断，揭晓前不要查找或分享作品来源。品牌、商品和交易均为虚构，试听仅演示网页交互。

## 用自己的模型复测

1. 解压工具包，在你平常用的 AI 编程客户端中打开文件夹。把[题面](challenges/headphones/brief.md)和[双组指令](runner/prompts/pair.md)中对应的一段发给 AI。
2. 在独立上下文里分别生成无技能基线稿和指定技能版本的实验稿。控制条件相同，保留失败与重试记录。自选客户端和模型，工具无需 API Key。
3. 按[工具说明](runner/README.md)安装 Playwright 和 Chromium，验收自己信任的静态网页。把[登记模板](skill-registry/run.example.json)复制到作品目录外填写。两组分别打包。

```sh
python3 -B runner/run.py check ./site --out ./results/check
python3 -B runner/run.py pack ./site --record ./run.json --out ./results/entry
```

验收覆盖 9 种视口、离线加载、章节和购物袋。它衡量交付完整性，美感由评审判断。`anonymous.zip` 仍须人工核对身份线索与许可。`private.json` 和 `run.json` 仅供内部保管。工具不会自动上传，目前不接收公开投稿。

## 在本机体验

使用 Python 3.11 或更高版本。在包含本文件的目录运行以下命令。评审站只依赖 Python 标准库。

```sh
python3 -B backend/server.py --demo
```

打开 [演示首页](http://127.0.0.1:8766/)。公开源码会在临时目录生成 **11 份配色样例**，用来体验评分、长图和导出。样例版式相同，没有真实试听和购物袋，也不代表模型成绩。按 Control+C 停止服务，临时评分库随即清除。浏览器中的未提交草稿仍可能保留。端口冲突时加 `--port 8767`。

| 我想做什么 | 操作 |
| --- | --- |
| [快速盲评](http://127.0.0.1:8766/#quick) | 比较随机两稿，选一稿、都喜欢、难分高下或跳过。每组只出现一次，共 55 组 |
| [深度盲评](http://127.0.0.1:8766/#deep) | 给出 0–20 分，或按产品、网页、商业、体验各给 0–5 分，可写评语、改分、双稿对照 |
| [快评结果](http://127.0.0.1:8766/#mine/quick) | 投一组即可导出偏好榜和逐组记录。平局各得半分，跳过仅保留记录。组内作品按匿名编号展示 |
| [深评结果](http://127.0.0.1:8766/#mine/deep) | 提交一份即可导出总分、分项、评语与预览设备。草稿不计票 |

两种模式独立参加。评审页顶部有本模式的结果和 CSV 导出入口。切换桌面或手机预览后，可点「完整长图」，在左侧缩略图上点选或拖动蓝框定位，点击右侧大图回到对应实稿章节。

## 运行线上服务与管理后台

进入 [online](online/README.md)，使用 Node.js 22.19+ 和 Python 3.11+。执行 `npm ci --ignore-scripts`、`python3 -B prepare.py --demo --out local-packages` 和 `npm run dev`，在[管理后台](http://127.0.0.1:8787/admin/)用本机生成的 `private/online-owner.key` 登录。创建活动、上传展示包、审核并开放投票后，可在[评分站](http://127.0.0.1:8787/)体验。

后台支持截止时间、ECharts 实时统计、异常会话复核、暂停与恢复投票、封票、统一揭晓与汇总导出。默认在本机模拟 Workers、D1 和 Workers KV。线上评分使用两个独立的 `workers.dev` 地址，按免费方案配置 Turnstile。组织者可在本机查看用量提醒。详见[操作与部署清单](online/README.md)。

## 已持有首期本地资料

第一期是 11 份真实官网的自由设计评测。公开源码不附带这些作品、身份表、AI 初评、验收数据或投票。拥有完整本地资料时，运行 `python3 -B backend/server.py` 并打开 [首期首页](http://127.0.0.1:8765/)。macOS 双击 `启动.command` 可打开本地版，纯源码目录会启动演示。

- 浏览器用匿名 Cookie 续评，编号随会话随机。请保持相同的主机名、数据库路径和浏览器。清除 Cookie 会创建新会话。该方式无法保证一人一票。
- 个人结果随时可查。封票后停止修改，揭晓后才显示身份与大众榜。每稿在对应模式下需至少 5 个有效会话才排名。详见[后端与场次管理](backend/README.md)。
- 每种方法只有一稿，部分执行上下文和生图预算不同，部分模型版本没有完整记录。结果只反映本期样本，不能推断技能的平均效果。

## 开发与许可

`web/` 与 `backend/` 提供本机评审界面和 SQLite 服务。`challenges/`、`runner/` 和 `skill-registry/` 提供开放题目、验收脚本和登记格式。仓库使用独立的 `.git`，请从此目录执行 Git 操作。

```sh
python3 -B -m unittest discover -s tests -v
python3 -B tools/release.py
```

第二条命令检查独立 Git 仓库的暂存快照，并从只含公开文件的临时解压目录复测。源码 ZIP 用户可直接运行第一条。完整浏览器验证、离线打包和本机数据边界见[验证与发布](docs/验证与维护.md)。

框架和复测工具采用 [MIT](LICENSE)。第三方字体、动画库、技能、展品和媒体各有独立授权，详见[第三方核查](THIRD_PARTY.md)。请勿共享本地项目目录或直接对外部署本机服务。
