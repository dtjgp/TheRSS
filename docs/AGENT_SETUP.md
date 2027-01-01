# Agent setup

TheRSS 提供一个本地 stdio MCP 服务，让 Codex 和 Claude Code 读取同一份候选项与分析上下文。该服务不访问模型密钥，并使用 SQLite 只读连接。

应用内的检索计划和分析还可以直接启动本机已经安装并登录的 Codex CLI 或 Claude Code。它每次创建一个新的受限非交互进程，不会接管已经打开的交互会话。

默认会检查 `PATH`、常见 macOS 安装目录和 NVM。GUI 应用无法发现自定义位置时，可以在启动 TheRSS 前设置绝对路径：

```bash
export THERSS_CODEX_PATH=/absolute/path/to/codex
export THERSS_CLAUDE_PATH=/absolute/path/to/claude
```

在“设置 → 分析”的“默认分析方式”中可以查看哪些方式可用。“可用”只表示可执行文件存在，最终调用仍依赖对应 CLI 已经完成登录。

“设置 → 连接”列出 MCP 的工具，“帮助”中有设置命令。MCP 没有开关：登记到 Codex 或 Claude Code 之后才会使用。

## 前置检查

先打开一次已安装的 TheRSS，让它建立数据库。MCP 服务只读，不建立数据库，也不升级它。然后在 TheRSS 的源代码文件夹中运行：

```bash
npm run build:mcp
npm run smoke:mcp
```

默认数据库为：

```text
~/Library/Application Support/therss/therss.sqlite
```

如果要连接测试数据库，可向 MCP 进程设置 `THERSS_DB_PATH`。下面的 `<源代码文件夹>` 要换成实际的绝对路径。移动或删除这个文件夹后，需要重新登记。

## Codex

Codex 官方支持通过 `codex mcp add <name> -- <stdio command>` 注册本地 stdio 服务：

```bash
codex mcp add therss -- node <源代码文件夹>/out/mcp/stdio.js
codex mcp list
```

也可在 `~/.codex/config.toml` 中手动配置：

```toml
[mcp_servers.therss]
command = "node"
args = ["<源代码文件夹>/out/mcp/stdio.js"]
```

官方参考：<https://developers.openai.com/codex/mcp/>

## Claude Code

Claude Code 的 stdio 配置使用 `--` 分隔 Claude 参数和服务命令：

```bash
claude mcp add --transport stdio --scope user therss -- \
  node <源代码文件夹>/out/mcp/stdio.js
claude mcp list
```

官方参考：<https://code.claude.com/docs/en/mcp>

## 工具与证据边界

| 工具                   | 返回内容                                              | 写权限 |
| ---------------------- | ----------------------------------------------------- | ------ |
| `list_today_items`     | 旧版 Today 收件箱的历史数据，不再增加，也不是新的日报 | 无     |
| `get_item`             | 一个候选项及确定性匹配原因                            | 无     |
| `get_analysis_context` | 候选项、最近一次模型分析和显式证据边界                | 无     |

`get_item` 和 `get_analysis_context` 需要条目的编号。现在只有 `list_today_items` 会列出编号，因此 MCP 还不能列出日报、收藏或检索结果。没有使用过旧版 Today 时，列表是空的。

推荐提示词：

```text
先用 therss 的 list_today_items 查看旧版 Today 的条目。选出与我的问题最相关的 3 项，逐项调用 get_analysis_context。明确区分元数据所支持的事实、模型推断和仍需阅读全文或审计源码验证的问题。
```

当前版本有意不提供 MCP 写工具。llm-wiki 论文推送只存在于桌面应用的显式
`preview -> confirm` 交互中，不会因 Codex/Claude 连接了 TheRSS MCP 而获得写权限；Zotero
写回仍未实现。

## llm-wiki 论文推送

默认 vault 路径为 `~/Obsidian/llm-wiki`。实际位置不同时，在“设置 → 连接 → 知识库文件夹”中选择，或在启动 TheRSS 前设置绝对路径。设置了环境变量时，它优先于选择的文件夹：

```bash
export THERSS_LLM_WIKI_PATH=/absolute/path/to/llm-wiki
```

本功能还要求：

- Codex CLI 已安装并登录；
- `pdfinfo` 与 `pdftotext` 可执行；
- vault 的 `System/Configs/Automation_Runtime_Scopes.json` 已注册
  `therss-paper-promotion`，覆盖 `Automation_Conversations`、`Literature/Paper_Notes`、
  `Topics`、`raw/papers`、`raw/paper_records` 与 `log.md`；`Topics` 知识图谱目录的持久
  writer-scope 扩展必须由 vault 所有者显式授权，否则 live preview 会 fail closed；
- vault 的 AGENTS、schema、paper-ingest SOP、write-governance、L1/L2 templates、
  `Literature/Paper_Notes/Paper_Notes_Index.md` 与 `log.md` 均为可读取的普通文件。TheRSS 不读写
  `index.md`（llm-wiki 规定它是内容目录，不逐篇记录论文）。

首次点击只在临时目录下载/核验 PDF、运行只读 Codex 分析并显示精确相对路径；只有 renderer
确认并通过 Electron main 的原生确认后，才会获取 vault writer lease 并落盘。自动化测试使用
fixture adapter，不访问网络、Codex 或真实 vault。
