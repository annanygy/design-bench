# 本地评分服务

公开源码运行 `python3 -B backend/server.py --demo`，打开[合成样例](http://127.0.0.1:8766/)。样例和票库在临时目录生成，响应标有 `demo: true`。演示模式只支持启动服务，停止后丢弃临时库。下述持久化管理命令仅适用于持有首期本地资料的环境。

在 `design-bench/` 目录使用 Python 3.11 或更高版本。服务只依赖标准库，读取已导入的 `private/round.json` 和 `web/`。默认将匿名会话、深评、评语、快评和封票状态写入 `private/votes.sqlite3`。仅监听本机回环地址。

```sh
python3 backend/server.py
```

打开 [本地评分网站](http://127.0.0.1:8765/)。需要换端口时传入 `--port 8766`，指定另一份数据库时传入 `--db private/demo.sqlite3`。请勿用通用目录服务器暴露整个项目。

## 管理本轮

服务运行时可在另一个终端查看统计。统计输出含尚未揭晓的身份与 AI 初评，应留在本机。若服务启动时指定了 `--db`，管理命令也须指定同一个文件。

```sh
python3 backend/server.py stats
```

封票和揭晓是两个独立的本地操作。状态只允许向前切换，演练时请单独指定测试库。

| 管理命令 | 转换 | 行为 |
| --- | --- | --- |
| `python3 backend/server.py close` | open → closed | 停止接收评分，个人记录仍可导出，身份和汇总结果继续隐藏 |
| `python3 backend/server.py reveal` | closed → revealed | 在本地评分站显示作品身份、初评和汇总结果 |

管理命令不通过 HTTP 提供。变更后请刷新网页。已有库会校验作品清单指纹，清单变更需另用新库。保留原清单和数据库才能复查原轮次。

## 接口与计票

- `GET /api/state` 获取匿名 Cookie 和当前状态。作品顺序、快速配对顺序与左右位置按会话随机分配，刷新不变。状态含个人已提交的评分、下一对作品、有效快评与跳过次数。揭晓前返回 `results: null`。浏览器草稿按独立的 `draftKey` 区分会话。
- `ratings` 和 `quickHistory` 仅返回本会话的记录，分开查看和导出。快评历史按提交顺序返回 `a`、`b` 和 `outcome`。作品对按 ID 存储，未记录投票时的左右位置。`outcome` 是被选中的作品 ID 或 `both`、`tie`、`skip`。旧库直接可用。
- `quickAgreement` 在揭晓前为 null。揭晓后，`compared` 为本人选出一稿、另外至少 5 个会话也选出一稿且其他人的票数未打平的组合数。`agreed` 为其中与多数人选择相同的组合数。没有可比组合时不计算一致率。
- `POST /api/rating` 接收 `id`、`mode`、`score`、`parts`、`memo`、`device`。直接评分用 `direct` 和 `parts: null`，分项用 `split` 和四个 0–5 整数，总分为 0–20 整数并须与分项一致。评语上限 500 个字符。设备为 `desktop` 或 `mobile`，表示提交时的预览模式。同一会话对同一作品重复提交只更新原票。
- `POST /api/quick` 接收当前 `pair` 及 `choice`。左右选择为 `left`、`right`，共同喜欢和难分高下用 `both`、`tie`，跳过用 `skip`。跳过后本会话不再重复该对。每对仅能提交一次，旧配对和并发重复提交返回 409。
- 两个写接口都需要当前 Cookie、`Content-Type: application/json` 与 `X-DesignBench: 1`。成功时返回同一结构的完整状态。失败时返回非 2xx 状态码和中文 `error` 字段。

揭晓后，每稿深评的 `count`、`mean`、`low`、`high` 分别表示有效会话数、均分、实得最低与最高分。无分数时后三项为 null。快评的 `wins`、`losses`、`ties` 为胜、负、平场次，`both` 计入 `ties`。跳过不进入场次和人数。快评人数 `quickVoters` 按参加过该作品有效对局的不同会话计。网站仅为达到相应模式 5 个有效会话的作品排名。未达门槛时，对应模式只展示有效人数，接口也不提供该模式的汇总分数或胜负细节。管理命令仍可查看各稿的完整汇总。

## 边界和测试

- 匿名 Cookie 使用 HttpOnly、SameSite=Strict 和 /api 路径，服务只保存令牌摘要。清除 Cookie、切换主机名或更换浏览器可产生新会话。服务按数据库绝对路径区分 Cookie。演练库与正式库互不覆盖，移动数据库后请使用原路径来恢复匿名会话。仅适用于本地体验，不能保证一人一票。
- 浏览器仅可访问列出的前端文件、下载资料、登记过的作品目录中的指定类型及上述接口。拒绝符号链接和硬链接。作品页启用 CSP 沙箱，允许加载本稿的模块、字体和媒体。文件类型检查无法代替授权及内容审核。公开接收第三方代码前，应将展品与评分服务部署在独立来源，并另行设计身份校验、限流和隐私策略。
- 测试使用临时目录、独立 SQLite 和随机回环端口，不写入默认库。

```sh
python3 -B -m unittest discover -s tests -p test_backend.py -v
```
