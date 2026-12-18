# DesignBench 本地复测工具

第一期用同一道 [聆川 H1 官网题](../challenges/headphones/brief.md) 做自由设计。你用自己的模型完成作品。工具只在本地检查网页和打包，不要求模型 API Key，也不会代为上传或执行技能。

## 准备

需要 Python 3.11 或更高版本。解压后进入能看到 `runner/`、`challenges/`、`skill-registry/` 的目录。以下命令使用 macOS 或 Linux 终端。Windows 可用 `py -3` 创建环境，在 PowerShell 用 `.venv\Scripts\Activate.ps1` 激活后使用 `python`。

```sh
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r runner/requirements.txt
python3 -m playwright install chromium
python3 runner/run.py --help
```

安装依赖和 Chromium 需要联网，验收阶段使用本地文件与浏览器的离线模式。**只在日常电脑上检查你自己制作、已经信任的作品。** 工具会执行网页里的 JavaScript。对外来投稿，组织者需要另行审查文件，并在无凭据、无外网且资源受限的一次性隔离环境里重跑。

## 生成两组作品

按[双组指令](prompts/pair.md)分开执行无技能组和指定技能组。每组产物放在独立的目录中。下面以其中一组 `site/` 为例。保留失败结果，两组分别使用新输出目录。

- 目录顶层有 `index.html`。所有依赖使用相对路径，离线打开即可体验。
- 源码使用 UTF-8。只放静态网页、图片、音视频、字体与许可文本，如 `LICENSE`、`OFL.txt` 或 `font-license.txt`。上限为 500 个文件、未压缩 100 MiB。
- 把实验记录和开发文件留在目录外。工具会拒绝隐藏文件（含 .DS_Store）、符号链接、硬链接、外部网页引用及部分明显的作者、模型、技能、凭据或本机路径。请保留必须署名的版权与许可，遇到披露冲突时改用可兼容的资源。

## 验收

```sh
python3 runner/run.py check ./site --out ./results/check
```

程序把作品快照复制到临时目录，在 9 个独立 Chromium 上下文里验证。1280×800 和 390×844 使用正常动效，320、360、430、768、900、1024、1440 像素宽使用减少动态偏好。

| 项目 | 核对内容 |
| --- | --- |
| 离线运行 | 页面链接、实际发生的非本地请求、资源加载、控制台错误、脚本异常 |
| 结构 | 至少 4 个可见章节，宽度 ≥1024 时正文至少 3.5 屏，首尾无横向溢出 |
| 浏览 | 滚动到各章节，解码 img 图片，检查选购前是否有带声音的媒体在播放 |
| 购物袋 | 加购、加至 2、减至 1、关袋重开仍有 1、减至 0，按每件 3299 元核对金额或空袋状态 |

页面控件需要按[题面](../challenges/headphones/brief.md)标记 `data-*` 属性，数量和金额元素只填写对应数值，可带人民币符号及千位分隔。验收报告记录作品各文件及题面的 SHA-256、浏览器版本、视口、章节位置、购物袋和错误。退出码 0 表示通过，1 表示浏览器验收失败且已保存报告，2 表示输入、环境或文件错误。已存在的输出目录不会被覆盖。

## 登记和打包

按[登记说明](../skill-registry/README.md)填写真实数据。两组使用各自的私有记录。

```sh
cp skill-registry/run.example.json run.json
# 填好 run.json 后运行下一条命令
python3 runner/run.py pack ./site --record ./run.json --out ./results/entry
```

`pack` 会重新验收同一份快照，可以直接运行。通过后在指定目录生成三份文件。

| 文件 | 用途 |
| --- | --- |
| `anonymous.zip` | 仅含 site/ 和 report.json。人工复核后可交给组织者盲评 |
| `report.json` | 与包内报告完全相同，用于核对实际作品和运行结果 |
| `private.json` | 只供内部保管，含登记信息和匿名 ZIP 的 SHA-256，便于揭晓时核对 |

**不要公开 run.json、private.json 或整个 results/ 目录。** 请在交稿前人工复查包内文件名、源码、素材元数据、授权、可见文本和交互。自动检查可能漏掉隐蔽身份、动态触发的外链或违规内容，也可能误报。浏览器检查未验证所有按钮、真实移动设备、全部素材版权、实验隔离和生成过程。它不评价设计美感，也不能证明某技能有效。
