# TheRSS

使用入口：[使用说明](docs/USER_GUIDE.md) · [隐私](docs/PRIVACY.md) · [支持与恢复](docs/SUPPORT.md) · [更新与还原](docs/LOCAL_UPDATE.md)

TheRSS 是一个本地优先的研究发现桌面应用。你可以阅读自己的日报和周报，用自然语言在 22 个研究信息源中检索，把论文和代码收藏到资料库，写摘记，并按需让模型分析摘要。数据保存在本机，没有账号，也没有遥测。

> 当前是未签名的个人测试版。源代码的版本是 0.7.0，还没有发布，只有下面介绍的这一种界面。最新的公开下载是 v0.5.0 预发布版，它的界面与这里的介绍不同。论文摘要、仓库信息和模型输出只用于发现与初筛，不能替代全文阅读、代码审计或实验复现。

![“今日”页：左边是日报中的论文，右边是打开的论文](docs/images/therss-today.png)

_截图都使用合成数据。“发现”页的截图来自隔离试用，所以有试用提示和“【模拟】”。_

## 五个页面

| 页面   | 用途                                                        | 快捷键 |
| ------ | ----------------------------------------------------------- | ------ |
| 今日   | 阅读每天的日报，收藏论文，写摘记                            | ⌘1     |
| 周报   | 阅读每周的汇总，打开其中的论文                              | ⌘2     |
| 发现   | 按你的问题检索选中的信息源，查看检索计划和每个信息源的结果  | ⌘3     |
| 资料库 | 待读、收藏、已分析和已忽略的内容，用项目整理                | ⌘4     |
| 统计   | 近 7、30 或 90 天的检索、返回记录和分析数量，只读取本机数据 | ⌘5     |
| 设置   | 信息源、阅读资料、分析、连接和外观                          | ⌘,     |

论文总是在右侧打开，有“阅读”“关联”“摘记”和“分析”四个标签。顶部的搜索框（⌘F 或 ⌘K）查找本机的日报论文、收藏、检索结果、摘记、项目和分析，不联网。

![“发现”页：检索结果和每个信息源的状态](docs/images/therss-discover.png)

## 中文或 English

界面默认是中文。在“设置 → 外观 → 语言”中选择“中文”或“English”，保存后立即生效，不需要重新启动。

- 之后新开始的分析使用所选的语言：选择 English 后，新的分析用英文写。已有的分析不翻译，也不重做。
- 论文、报告、摘记和模型名称保持原文。
- 少数文字由 macOS 提供，跟随系统语言，例如打开文件面板的按钮。

![The page Today in English](docs/images/therss-today-en.png)

![The library in English](docs/images/therss-library-en.png)

## 主要功能

- **日报和周报。** 只读取你选择的报告文件夹，不修改其中的文件。选择之前不读取任何报告。格式为 JSON 或 Markdown。
- **可检查的检索。** 自定义模型服务、Codex 或 Claude Code 把问题扩展为一份受限的检索计划。arXiv 和 GitHub 执行定向查询；其他信息源先取得有限的近期内容，再由 TheRSS 在本机筛选和排序。每个信息源单独显示成功、部分失败、失败或没有匹配。可以取消，也可以只重试未完成的来源。
- **资料库。** 同一篇论文来自不同日期和来源时合并显示，不丢失各自的摘记和分析。取消收藏等操作可以撤销。
- **摘记。** 可以写任意文字，并标为方法、实验、对比或待核查。只保存在本机。
- **分析。** 只有按下“开始分析”才会运行。它只使用摘要或简介，不读取全文；结果保留执行方式、模型、提示词版本、来源校验值和时间。
- **知识库。** 可以打开 Obsidian 中已有的论文笔记。写入 llm-wiki 之前总有预览和系统确认，默认选择是取消。
- **外观。** 跟随系统、浅色或深色；缩放 80% 至 150%。

22 个来源不等于全网或完整历史：固定来源只提供有限的近期内容。

## 从源代码运行

要求：macOS 26 或更高版本及其 SDK、Node.js 24.15 以上或 Node.js 26、npm。

```bash
git clone https://github.com/dtjgp/TheRSS.git TheRSS
cd TheRSS
npm ci
npm run install:local
```

最后一条命令构建应用，并安装为 `~/Applications/TheRSS Dev.app`。已有旧版本时，它先备份数据库，再保留旧应用。升级之前请先阅读 [更新与还原](docs/LOCAL_UPDATE.md)。

第一次打开后：

1. 在“今日”选择报告文件夹。没有日报时可以跳过，直接使用“发现”。
2. 在“设置 → 分析”中填写模型服务，保存后按“测试连接”。已登录的 Codex 或 Claude Code 可以直接使用，不需要填写。
3. 在“发现”中写研究问题，按“检索”。默认检索全部 22 个来源。
4. 收藏要保留的结果，在右侧阅读、写摘记或开始分析。

应用不会在启动时自动检索。每次联网都来自一次明确的操作，见 [隐私说明](docs/PRIVACY.md)。

本机构建的应用没有签名，macOS 可能拦截第一次打开。确认应用是你自己刚刚构建的，再到“系统设置 → 隐私与安全性”中允许。不要全局关闭 Gatekeeper。个人使用不需要加入付费的 Apple Developer Program；面向他人的稳定分发和自动更新需要 Developer ID 签名与公证。

### 开发和试用

```bash
npm run trial:unified
```

这条命令用模拟数据和临时文件夹打开界面，不连接网络，不读取已安装应用的数据。直接运行 `npm run dev` 只显示一个说明页：从源代码启动时，应用不打开正式数据。

## 退回上一个版本

安装时，脚本会保留原来的应用。新版本有问题时，可以装回它；旧应用是 0.5.0 或更新的版本时，不需要还原数据库。步骤见 [退回上一个版本](docs/LOCAL_UPDATE.md#退回上一个版本)。确认不再需要之前，不要删除保留的旧应用。

## 模型配置示例

| 场景       | 接口类型       | 地址示例                                            | 模型示例                   |
| ---------- | -------------- | --------------------------------------------------- | -------------------------- |
| OpenAI     | OpenAI 兼容    | `https://api.openai.com/v1`                         | 供应商支持的模型名         |
| DeepSeek   | OpenAI 兼容    | `https://api.deepseek.com` 或供应商文档指定的 `/v1` | `deepseek-chat`            |
| Anthropic  | Anthropic 兼容 | `https://api.anthropic.com`                         | 供应商支持的 Claude 模型名 |
| 本机的服务 | OpenAI 兼容    | `http://127.0.0.1:11434/v1`                         | 本机服务提供的模型名       |

地址和模型名可能变化，请以供应商当前的文档为准。TheRSS 在 OpenAI 兼容的地址后加 `/chat/completions`，在 Anthropic 兼容的地址后加 `/v1/messages`。远程地址必须使用 HTTPS，只有本机地址可以使用 HTTP。

密钥由系统加密后保存，不以明文写入数据库，也不返回给页面、MCP 或日志。

## 连接 Codex / Claude Code（MCP）

先打开一次已安装的 TheRSS，然后在源代码文件夹中构建服务：

```bash
npm run build:mcp
npm run smoke:mcp
```

再登记到你使用的工具，把 `<源代码文件夹>` 换成实际的绝对路径：

```bash
codex mcp add therss -- node <源代码文件夹>/out/mcp/stdio.js
claude mcp add --transport stdio --scope user therss -- node <源代码文件夹>/out/mcp/stdio.js
```

服务以只读方式打开本机数据库，只有三个工具：`list_today_items`（旧版 Today 的历史数据，不再增加，也不是新的日报）、`get_item` 和 `get_analysis_context`。它不能修改数据，也读不到密钥。细节见 [MCP 和本机代理](docs/AGENT_SETUP.md)。

## 数据在哪里

- 数据库：`~/Library/Application Support/therss/therss.sqlite`。第一次打开应用时自动创建，不需要安装数据库服务。
- 备份：同一文件夹中的 `backups/`。安装新版本之前和第一次整理资料库之前各保存一份。
- 界面设置：同一文件夹中的 `unified-ui.json`，只有主题、语言、缩放和默认分析方式。
- 日报和周报留在你选择的文件夹中。
- 没有云同步。更换电脑时不会自动迁移数据。

## 0.5.0 预发布下载

[GitHub v0.5.0 预发布](https://github.com/dtjgp/TheRSS/releases/tag/v0.5.0) 提供 Apple Silicon（arm64）、macOS 26+ 的未签名 ZIP、SHA-256 校验文件及包清单。它没有上面介绍的界面。限制见 [发布说明](docs/audits/2026-11-27-v0.5.0-prerelease/RELEASE_NOTES.md)。较早的版本保留在 [Releases](https://github.com/dtjgp/TheRSS/releases) 页面。

## 开发与验证

```bash
npm run check                    # 格式、规范、类型、测试、覆盖率和构建
npm run test:e2e                 # 桌面流程，使用合成数据
npm run smoke:mcp                # MCP 服务
npm run package:mac              # 默认包
npm run package:test             # 独立的测试包
npm run check:packages           # 核对两种包的身份、版本、图标、字体和许可文件
npm audit --audit-level=high
```

在 macOS 本机，`npm run test:e2e` 的窗口不显示，也不取走键盘焦点。`smoke:package`、`smoke:credentials` 和 `smoke:test-package` 会显示窗口或系统提示，因此默认拒绝运行，退出码为 3；只在合适的时间，在命令前加上 `THERSS_TEST_WINDOWS=visible`。`smoke:sources` 与 `smoke:configured-sources` 访问真实来源，其他自动化测试使用合成数据。

验证结果、没有核实的内容和已知限制见 [里程碑 5 报告](docs/audits/2026-12-27-unified-ui/M5_REPORT.md)。签名、公证和自动更新还没有验收。

产品范围见 [PRODUCT.md](PRODUCT.md)，架构见 [docs/DESIGN.md](docs/DESIGN.md)，界面规格见 [docs/UNIFIED_UI_SPEC.md](docs/UNIFIED_UI_SPEC.md)，开发流程见 [docs/DEVELOPMENT_WORKFLOW.md](docs/DEVELOPMENT_WORKFLOW.md)，知识库写入规则见 [论文提升](docs/capabilities/llm-wiki-paper-promotion.md)。

## 应用图标

<img src="assets/brand/therss-icon-r.svg" alt="TheRSS 应用图标：字母 r" width="96" />

图标的唯一源文件是 `assets/brand/therss-icon-r.svg`。`npm run icon:export` 从它导出打包用的 `build/icon.png`。

## License

MIT
