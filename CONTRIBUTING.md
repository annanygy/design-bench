# 参与 DesignBench

[English](CONTRIBUTING_EN.md) · [本地体验](README.md) · [第三方许可](THIRD_PARTY.md)

欢迎改进题面、复测工具、界面和统计方法。请将代码贡献和参评作品分开。当前采用本地评测流程，尚未开放外部投稿渠道。

## 复现实验

1. 阅读[题面](challenges/headphones/brief.md)与[双组指令](runner/prompts/pair.md)，事先确定模型、客户端、技能版本、赛道、时间、素材和生图预算。
2. 每次运行使用独立上下文与作品目录。同一次对照的两组共用 `pair_id` 与 `repeat`。记录失败、重试、时间、实际用量和偏差。只做一次时应明确说明。
3. 把[登记模板](skill-registry/run.example.json)复制到作品目录外。按[登记规范](skill-registry/README.md)填写每组的来源、版本、校验值和授权。请保留版权声明。无法兼顾署名和匿名时，先更换资源或暂停该稿展示。
4. 用[复测工具](runner/README.md)检查并打包。只在个人电脑执行自己信任的页面。外来代码需要独立审查和无凭据的隔离环境。
5. 人工检查匿名 ZIP、报告、页面文字、注释、图片元数据、字体、音频和链接。真实作品、未揭晓身份、完整提示词、个人评价、凭据和本机路径不进入公开 Issue、PR、日志或截图。

## 修改框架

在 `design-bench` 自己的仓库根目录操作，先用 `git rev-parse --show-toplevel` 核对。一次变更解决一个问题，保留失败用例，使用临时数据库。涉及计票、题面或验收条件时，说明对已有数据和跨版本可比性的影响。

```sh
python3 -B -m unittest discover -s tests -v
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r runner/requirements.txt
python3 -m playwright install chromium
python3 -B tests/browser.py --demo
```

改动公开文件集合时，逐个审核并更新 [公开文件清单](tools/public-files.txt)。改动复测包还需同步 `tools/build_kit.py` 和 `tools/release.py` 中独立的文件清单。先按文件暂存，核对 `git diff --cached`，再运行发布检查。

```sh
git diff --cached --check
python3 -B tools/release.py
python3 -B tools/release.py --out dist/candidate
```

第二条检查暂存快照并隔离运行单元测试。第三条另跑浏览器回归，写入全新目录，仅在本地生成公开源码 ZIP、复测包和 SHA-256 清单。详见[维护说明](docs/验证与维护.md)。

## 提交说明

- 写明动机、复现步骤、改动范围、测试结果和未验证项。界面改动附合成样例的桌面与窄屏对照。
- 新依赖需列出来源、固定版本、授权和为何需要。引入第三方素材时分别说明展示、修改、再分发权限及署名方式。
- 保证有权按项目许可提交原创修改，第三方内容保留原许可。含敏感信息的问题请先脱敏。请勿在公开讨论中发送原始数据库或带身份的归档。
