# 第三方资源与分发边界 · Third-party review

核查日期为 2026-12-15。范围包括公开源码、复测包和本机首期副本。下表不提供作品编号与设计方法之间的对应关系。逐文件证据和私有映射由本地维护者保管。

**本次可打包的内容**是 [MIT](LICENSE) 授权的原创评测框架、文档、题面、测试、合成演示生成器与复测工具。打包流程排除首期展品、截图、字体、音频、生图文件、技能实现、浏览器二进制和真实评测数据。源码检查通过不能自动批准展品发布。

## 管理后台依赖

[npm 锁文件](online/package-lock.json) 固定依赖版本和校验值。源码 ZIP 不含 `node_modules` 与构建产物。后台使用 Apache ECharts 6.1.0，构建时复制 npm 包内的原版浏览器脚本、[Apache 2.0 许可](https://github.com/apache/echarts/blob/master/LICENSE)和 [NOTICE](https://github.com/apache/echarts/blob/master/NOTICE)。同时在 `/admin/` 下提供 zrender 6.1.0 的 [BSD-3-Clause 许可](https://github.com/ecomfe/zrender/blob/master/LICENSE)与 [tslib 许可](https://github.com/microsoft/tslib/blob/main/LICENSE.txt)。Wrangler 4.173.1 仅在开发与打包阶段使用。更新依赖时复核协议、分发声明和锁文件。

## 资源逐项处理

| 资源与依据 | 网页使用和再分发判断 | 本次处理 |
| --- | --- | --- |
| [Host Grotesk](https://github.com/google/fonts/blob/main/ofl/hostgrotesk/OFL.txt) 1.003，Regular、Medium | Host Grotesk Project Authors，SIL OFL 1.1。可在符合 OFL 条件时嵌入及随软件分发 | 两个字体文件匹配来源记录，所附声明与上游一致。保留本地 |
| [JetBrains Mono](https://github.com/google/fonts/blob/main/ofl/jetbrainsmono/OFL.txt) 2.211，Regular | JetBrains Mono Project Authors，SIL OFL 1.1 | 字体文件匹配来源记录，所附声明与上游一致。保留本地 |
| [Noto Sans SC](https://github.com/google/fonts/blob/main/ofl/notosanssc/OFL.txt) 2.004-H2 | Adobe，SIL OFL 1.1。保留名称为 Source。字体内声明与所附许可相符 | 所附文本与上游一致。公开前追溯具体子集的制作过程和保留名称合规性 |
| [Cabinet Grotesk](https://www.fontshare.com/fonts/cabinet-grotesk) 1.000，Regular、Bold | Indian Type Foundry，适用 [ITF FFL 2.0](https://www.fontshare.com/licenses/itf-ffl) 第 1、2 节。许可方允许在自有站点自托管，限制提供字体给第三方、仓库再分发和未经书面同意的修改或转换 | 两份 WOFF2 的取得与处理链未完整确认。禁止进入源码和下载包。公开展示前由使用者向官方取得合规原件或换用授权明确的字体 |
| [GSAP 与 ScrollTrigger 3.13.0](https://github.com/greensock/GSAP/tree/3.13.0/dist) | [GSAP 标准许可](https://gsap.com/community/standard-license/) 第 I–III 节允许在通常的网站和应用场景中使用，要求保留权属声明，并限制与 Webflow 竞争的可视化动画构建工具 | 两份脚本与官方版本逐字节一致，保留 GreenSock 版权头。没有将许可解释为一般性的库文件再分发权，不在源码或复测包内附送 |
| [Taste Skill v2.5.1](https://github.com/Leonxlnx/taste-skill/releases/tag/v2.5.1) | [上游 MIT 许可](https://github.com/Leonxlnx/taste-skill/blob/f6b76575f949707b4e3c37cd86cb44b0b98643e8/LICENSE)，版权归 2026 Leonxlnx。允许复制、修改和分发，副本或实质部分须随附原版权与许可声明 | 17 份原始 JS/CSS 匹配固定版本，另有打包和修改版本。已单独留存上游许可。未把该代码或映射放进公开包。未来若提供展品，须让完整许可随代码交付并评估署名与盲评冲突 |
| 其余技能、媒体和展品 | 其余作品未发现与本机技能文件完全相同的脚本，无法排除改写或嵌入的片段。媒体还涉及生成来源、商标、肖像和音频等权利 | 不随框架发布。按作品单独审核，未取得必要许可时保持隔离 |

[OFL 1.1 全文](https://openfontlicense.org/open-font-license-official-text/)要求随字体保留版权和许可、字体及其衍生版本继续使用该许可、遵守保留名称约束，且不得单独售卖字体。转换、删减字形等可能构成修改。每次分发前重新确认实际来源、文件版本和当时适用的条款。

## 预发布复核补充

2026-12-16 按实际首期副本复核 286 个文件。素材清单、制作记录、私有校验值和含身份线索的许可副本不进发布包。现有结论只适用于已经核对的本机版本。

- Noto Sans SC 子集与 [Google Fonts 官方完整字体](https://github.com/google/fonts/tree/main/ofl/notosanssc)的 333 个编码字符分别按 100、400、900 三个字重对照，999 组轮廓和字宽一致，所附 OFL 匹配。保留声明，原始子集生成参数仍待归档。
- 涉及 MIT 代码的作品单独制作了带完整许可的本机候选副本，未替换待审原稿。展示前须检查权属声明与盲评之间的影响。Cabinet Grotesk 仍需补充取得和转换依据，或更换字体。
- 五首独立 MP3 与承载两条音轨的脚本可以从本机制作脚本重现。51 张主要媒体图有制作资料，部分图的提示记录不完整，部分元数据可能暴露生成方。还需逐稿确认参考素材、人物、商标和提交人的展示许可。云端联调默认限用自制样例。

## 首次开源范围

2026-12-18 发布的框架和复测包不包含参评作品。第一期展示稿已保留完整 MIT 声明，并将取得记录不全的字体换成附 OFL 声明的 DM Sans。主办方已确认本期 11 份作品及相关素材可用于公开展示和匿名盲评。该范围不包含整稿源码或素材的再分发。公开下载的工具与题面可单独使用。

## 工具依赖与后续复核

[Playwright for Python 1.58.0](https://github.com/microsoft/playwright-python/blob/v1.58.0/LICENSE) 采用 Apache-2.0。参与者按 `runner/requirements.txt` 自行安装，另行安装的 Chromium 及其组件遵循各自的许可。CI 引用固定提交的 [checkout](https://github.com/actions/checkout) 和 [setup-python](https://github.com/actions/setup-python)，分发包不内置这些依赖。

新增资源须记录权利人、原始来源、版本或提交、SHA-256、修改过程、署名位置、展示与再分发范围。请分别核对网页展示、完整源码、复测包三个渠道。保留必要声明，匿名要求不能替代授权要求。

## English summary

The [MIT license](LICENSE) covers the original framework and runner. The public source and participant archives exclude the pilot, fonts, scripts from third parties, skill implementations, real data and browser binaries. See the linked upstream licenses above.

- Host Grotesk, JetBrains Mono and Noto Sans SC use OFL 1.1. Keep copyright and license notices, respect reserved names and verify the provenance of modified subsets.
- Cabinet Grotesk is under the proprietary ITF FFL. Website self-hosting has different conditions from redistribution. Obtain authorized originals directly or replace them before any public deployment.
- GSAP and ScrollTrigger retain their original notices. The standard license has use restrictions. This project does not distribute their libraries.
- Taste Skill v2.5.1 uses MIT. Copies and substantial portions, including modified or bundled code, require the upstream copyright and permission notice. The local audit copy alone does not satisfy that requirement for a future distribution.
- Playwright and Chromium are installed separately. Pilot artwork and media need independent review. Passing the source checks does not grant permission to publish the pilot.
