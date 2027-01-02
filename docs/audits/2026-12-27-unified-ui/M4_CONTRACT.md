# 里程碑 4 契约：统计、设置、中文、图标和测试包

> 本文中的提交号来自合并前的本地历史，公开仓库中没有这些提交。

- 状态：**已冻结，由协调者于 2026-12-30 批准。** 三轮审查分别为：8 High、8 Medium；4 High、5 Medium；第 3 轮 `APPROVED`，没有新的问题。C1 至 C7 已批准。J1 至 J5 由使用者于 2026-12-30 决定，全部选 A（见“需要的裁定”）。J6 仍须另约时间。
- 日期：2026-12-30。编写角色：`technical-pm`。复审角色：`qa-security-reviewer`（只读）。
- 依据：[已批准方案](PLAN_DRAFT.md)第 3.3、4、6、7 节和第 9 节 M4；[ADR 0014](../../decisions/0014-single-web-interface.md)的密钥输入边界；[界面规格](../../UNIFIED_UI_SPEC.md)；[M3 契约](M3_CONTRACT.md)和 [M3 报告](M3_REPORT.md)。
- 起点：`94dda37`。M1 至 M3 的规则继续有效，这里只写新增和改变的部分。路径前缀 `U/` 表示 `src/renderer/src/unified/`。

## Feature Intake

- **用户目标：** 在一个窗口内看统计、改全部设置；没有中英混用的按钮；得到一个可以打开试用、又不影响已安装应用的测试包。
- **类别：** Complex。涉及密钥、独立的应用身份、关闭窗口的行为和全部页面的文字。
- **现状：** 新界面的“统计”和“设置”只有说明页。数据和服务大多已经存在，缺页面、中文和几个小接口。
- **主要风险：** 密钥从错误、日志或测试输出泄漏；测试包误用使用者的数据或钥匙串；改中文时改到旧界面或已存的数据。

## Capability Contract

**目标：** 统计页，五个设置页，外观和缩放，帮助，剩余中文，应用图标，独立的测试包，关闭窗口前的提醒。

**不包含：**

- 切换默认界面、替换已安装的应用、推送、发布、签名和公证（M5 或另行授权）。
- “与已有剪枝方法的差异”和“实验证据核对”两种分析（J1）；MCP 开关（J3）；MCP 工具名称和字段的任何改变；`list_today_items` 改读新数据（M5）。
- 修改旧界面的文字、布局和行为，以及默认包的启动。例外只有两项：共用的图标文件，和第 9 节网关中的一处密钥检查。
- 新的数据库表、列或迁移。

**一条通用写入规则。** 按**实际保存的对象**互斥，保存期间停用整组控件，完成后显示主进程返回的值：

| 对象                                 | 互斥范围                                                               |
| ------------------------------------ | ---------------------------------------------------------------------- |
| 默认信息源（一次保存整份选择）       | 全部来源开关一次一个                                                   |
| 外观和默认分析方式（同一份偏好文件） | 两项一次一个；缩放由主进程排在同一队列，页面只接受最后一次保存的整份值 |
| 模型服务和密钥                       | 整张表单和三个按钮                                                     |
| 知识库文件夹                         | 这一组                                                                 |
| Reader 设置                          | 沿用 `ReaderSource`：依次读取最新设置，再合并改变的字段                |
| 研究背景                             | 这一张表单                                                             |

| 结果       | 什么时候                                             | 页面                                                                                                     |
| ---------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 成功       | 主进程返回已保存的值                                 | 显示返回的值；表单写“已保存”                                                                             |
| 被拒绝     | 主进程在写入之前拒绝                                 | 在这一项下方写原因；开关和选择恢复为已保存的值；文字表单保留输入，**含密钥的字段除外**（第 9 节第 4 条） |
| 没有保存   | 主进程**确认没有提交**                               | “没有保存，请重试。”其余同上                                                                             |
| 结果未知   | 回执丢失或无效；现有接口抛出任何异常（无法区分阶段） | “不能确认是否已保存。”重新读取，显示当前已保存的普通字段；非密钥草稿保留，不自动重试                     |
| 还没有答复 | 请求已发出                                           | 写“正在保存”，保持停用；超过 10 秒写“仍在等待”。不设超时，不重发。用户可以离开页面或关闭窗口             |

主进程能确认已经提交、但提交后的检查失败时，不算结果未知：显示已保存的值和“还没有检查”（知识库的 `unchecked`）。重新读取也失败时写“现在读不到已保存的设置”和“重新读取”，这一组保持停用。离开页面不取消已发出的请求，回来时显示它的结果。文字表单没有保存的内容在切换页面后保留，**密钥除外：离开分析页即清空。**

### 1. 统计（M4-1）

**内容，从上到下：**

1. 标题“统计”，下方是日期范围。右侧选择“近 7 天”“近 30 天”“近 90 天”。默认近 7 天，不保存选择。日期按本机时区的自然日，包括今天。
2. 三个数字：检索、返回记录、分析。下方一行小字写全部时间的三个总数，以及“共分析过 n 篇论文”（去重）。
3. 柱状图“每日返回记录”和按钮“看表格 / 看图表”。表格列：日期、检索、返回记录、分析；有旧 Today 记录时再加“历史数据”。两者来自同一次读取。
4. 表格“返回记录的来源”：所选范围内的前三个来源和“其他 n 个来源”，可以展开全部。
5. “历史数据”：只有存在旧 Today 记录时显示。写明这是旧版“Today”功能的数量、选定范围内和全部时间的数量、最早和最晚日期。**它不加入上面三个数字、来源和图表**，逐日数量只在表格的单独一列中。
6. 折叠的“这些数字的含义”，使用下表的文字。

| 数字     | 定义                                                                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 检索     | **已保存的检索会话**，即 `discover_session` 的行数，按 `created_at` 归日。包括已保存的失败、取消、没有结果和重试。生成计划时失败或取消的没有会话，不计入 |
| 返回记录 | 这些会话在 `discover_result` 中的行数。同一篇论文在两次检索中算两条；重试沿用的旧结果也计入                                                              |
| 分析     | `analysis_artifact` 的行数，按 `created_at` 归日。条目已不存在的不算（与旧界面相同）。同一篇分析两次算两次                                               |
| 论文数   | 全部时间的分析中，类型为论文的不同 `item_id` 数（与旧界面相同）                                                                                          |
| 历史数据 | `source_search_event.result_count` 之和，按 `completed_at` 归日                                                                                          |
| 来源     | 所选范围内按 `discover_result.source` 计数，从多到少，相同时按信息源固定顺序；不认识的编号显示原编号                                                     |

**状态：** 首次加载写“正在读取统计”。首次失败写原因和“重试”。更换范围时保留旧数字并停用选择；失败时恢复原范围，写“没有更新，请重试”。所选范围为零时写“这段时间没有检索或分析”，不画空图；全部时间的总数和历史数据仍显示。进入页面时重新读取，不自动轮询。

**图表：** 只有一个 Tab 停留点，左右键、Home 和 End 移动，每根柱有完整名称，例如“12月24日，返回记录 184，检索 6”。只标最大值。颜色只用 `chart` 标记色。不另加分析曲线。

### 2. 设置的框架（M4-0）

设置在同一窗口内，按 ⌘, 或右上角按钮打开。五个标签依次为信息源、阅读资料、分析、连接、外观。应用运行期间记住上次的标签。`show-sources` 命令打开“信息源”。内容最大宽度 860。页面底部有“帮助”。

### 3. 信息源（M4-2；刷新的写入由 M4-1）

- 五组沿用 `SOURCE_GROUPS`，中文名为：论文与文献、代码与模型、研究机构、技术与社区、商业与政策。每组写“已启用 n / 总数”。
- 顶部有三个筛选，同时满足才显示：查找框（名称、分组和说明，不区分大小写），分组（全部或指定一组），“只看失败或部分失败”。没有符合的来源时写“没有符合的信息源”和“清除筛选”。
- 每行：名称、状态、时间、开关。开关旁的说明为“新检索默认使用”。
- **开关只改变新检索的默认选择。** 不停止正在进行的检索，不改收藏、检索历史和已读内容。最后一个启用的来源不能关闭，写“至少保留一个信息源”。`unavailable` 不为空时写“有 n 个保存的来源已不再提供”；下次保存后它们消失。
- **发现页：** 保存成功后更新默认来源。用户还没有改过本次选择时，本次选择跟着改变；改过时不变。更早开始的读取迟到时不覆盖它。
- **状态**都有文字，不只用颜色，并写明来自最近一次检索还是单独刷新：正常、部分失败、失败、尚未检查、正在刷新；没有结果时，检索写“最近一次检索没有匹配”，刷新写“这个来源没有内容”。失败原因使用 `U/copy/reasons.ts` 的分类，不显示服务的英文。
- **展开一行**只读本机内容，不联网。显示：来源说明、来源网站链接、登记依据、等级和研究方向（都只是文字），以及近 30 天的条目：标题、摘要、日期和日期依据（发布或更新）、打开原文。arXiv 写“最近一个投稿日”。只有月份的日期只显示年月。达到 200 条时写“只显示最近 200 条”。没有本机内容时写“还没有保存的内容”，与“没有匹配”分开。
- **“刷新”**才联网，只取这一个来源，同一时间只刷新一个。失败时保留原有内容，写“刷新失败，下面是上次的内容”。GitHub 的“刷新”停用，写“GitHub 需要关键词，请在‘发现’中检索”（旧界面也已停用）。试用中写“试用中不提供”。资料库不可用，或 `canRefreshSources` 为假时停用，主进程同样拒绝。
- **刷新不改变已收藏或已有分析的记录。** 统一界面的单源刷新遇到这样的 `discovery_item` 时，整行不改，按已跳过处理；其他行照常更新，来源状态和返回数量照常记录。“已收藏”按 M3 第 9.5 节判断：`triage_state` 为 `saved`，或 `before_dismiss` 为 `saved`。“已有分析”为 `analysis_artifact` 中有它。判断和写入在同一个事务内，因此刷新期间刚收藏的也受保护。旧路线的刷新不变。
- **刷新的取得时间。** 统一界面的单源刷新在同一事务内，为每个写入的版本保存本次时间和内容校验值。没有写入的条目不变。

**已核对：新界面的检索不会覆盖收藏。** `DiscoverService` 只调用 `saveDiscoverSnapshot`（`discoverService.ts:534,584`），它只写 `discover_session`、`discover_source_run` 和 `discover_result`（`discoverSnapshotStore.ts:88-150`）。检索结果之后写入已有条目的规则在 M3 第 9.5 节：收藏和待读等只插入不存在的条目；带检索编号的分析、提升和采集不替换受保护的收藏。M4 不改这些规则。

### 4. 阅读资料（M4-2）

读取和保存都通过 M4-0 提供的 `readerSettings`，它包装已有的 `SharedReaderSource`。

| 项目                 | 行为                                                                                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 报告文件夹           | 显示实际使用的路径、来自哪里（自己选择、知识库文件夹、环境变量）和状态。按钮：选择、更改、重新检查。文件夹被替换时，沿用今日页的确认。环境变量优先时写明它正在使用，改变下面的设置现在没有效果 |
| 停止使用和重新启用   | 停止前先说明“收藏、摘记和项目不会删除，报告文件夹不会改变”，确认后把 `enabled` 设为假，路径保留。停止后显示“重新启用”和原路径                                                                  |
| 使用知识库文件夹     | 清除单独选择的文件夹（`root = null`），改为继承知识库文件夹。没有可以继承的文件夹时写“还没有选择知识库”                                                                                        |
| 日报、周报、笔记关联 | 三个开关，对应 `daily`、`weekly`、`linkNotes`。`linkNotes` 关闭后，论文不显示完整笔记                                                                                                          |
| 报告格式             | 自动、只用 JSON、只用 Markdown（`format`）。与今日页只影响本期的选择不同，这里写明“对所有报告生效”                                                                                             |
| 高级：子文件夹       | 默认收起。日报、周报、笔记三个相对路径；空白表示自动。一个“保存”按钮。页面用同一个 schema 先检查，不符时写“请填写报告文件夹内的相对路径”                                                       |

### 5. 分析（M4-3）

- **研究背景：** 最多 4,000 字符，显示字数。说明为“用于生成检索计划。不用于分析论文，也不会改变已有结果。”内容为空时保存即清除。
- **默认分析方式：** 自动、模型服务、本机 Claude Code、本机 Codex。每项写明是否可用。“自动”为现有规则：上次检索使用的方式，否则第一个可用的。选定后立即用于发现和分析，用户仍可在那两处为本次改选。本次任务用它开始时的方式，下次操作用最新的默认方式，除非用户之后又为这一条改选。所选方式不可用时不自动更换，沿用“<方式>现在不可用”的文字。说明为“会调用外部模型，可能产生费用”。
- **模型服务：** 名称、接口类型（OpenAI 兼容、Anthropic 兼容）、地址、模型、密钥。按钮：保存、测试连接、清除密钥。
- **密钥**显示为“已保存”或“未设置”，规则见第 9 节。保存时密钥为空表示保留原来的。已有密钥而改变了接口类型或地址时，必须输入新密钥或先清除，页面写明原因。
- **测试连接**只测试已保存的设置，表单有未保存的修改时停用，写“先保存，再测试”。说明为“会向这个地址发送一次很小的请求，可能产生费用”。结果为：连接成功、密钥被拒绝、找不到地址、找不到模型、超时、回复格式不对、网络错误。结果下写测试时间；保存或清除后结果消失。
- **保存结果未知时：** 显示已保存的名称、类型、地址和模型，保留非密钥草稿。`hasCredential` 不能证明密钥已经更换，因此写“不能确认密钥是否已更换。请重新输入并保存，或继续使用现在的设置。”测试停用，直到**明确成功地提交了新密钥**，或用户按“继续使用现在的设置”。单独保存普通字段不能解除，因为它保留原来的密钥，不说明上次是否更换。明确清除成功后显示“未设置”，限制也解除。清除的结果未知时，重新读取的 `hasCredential` 就能说明结果。
- **清除密钥**先确认。没有密钥时停用。

### 6. 连接（M4-2）

- **Obsidian：** 开关“允许从阅读报告跳转到 Obsidian”（`obsidian`），含义与现在相同：只影响日报和周报中的论文。说明写“已收录论文的笔记不受这个开关影响”。新界面中“请在原界面的设置中……”的文字全部改为指向本页。
- **知识库文件夹：** 路径、来自哪里、状态。状态为：可用、不完整、不可用、**未选择**、已保存但还没有检查。按钮：选择、恢复默认位置、重新检查。环境变量优先时停用前两个并写明原因。已保存但诊断失败时写“已保存，还没有检查”和“重新检查”；不能确认提交时才写“不能确认是否已保存”。诊断按 `id` 和 `status` 给出中文结果和处理办法，不显示服务的英文。保存后重新检查报告来源和收录状态。
- **“已收录”的扫描**完成时核对当前选择。选择已改变时丢弃结果，按当前选择重读一次；再次改变时按不可读处理。
- **测试包中**没有默认位置：“恢复默认位置”改为“清除选择”。未选择时，诊断、收录状态、旧日报、笔记跳转和报告文件夹的继承都不访问磁盘，页面写“还没有选择知识库”。单独选择的报告文件夹只供阅读报告使用。
- **MCP（J3）：** 只有说明，没有开关。写明其他本机工具可以只读查询，三个工具的名称，不包含密钥，`list_today_items` 返回的是旧 Today 数据、不是新的日报，默认读取已安装应用的数据库，设置方法在“帮助”中。

### 7. 外观、缩放和日期（M4-0、M4-4）

- **主题：** 跟随系统、浅色、深色。保存后立即生效，包括窗口底色、系统菜单和对话框。启动时在创建窗口之前应用，没有先浅后深的闪烁。
- **缩放：** 菜单“放大”“缩小”“实际大小”，每次 10%，范围 80% 至 150%，到头时停用对应菜单项。先生效，再保存。外观页写“缩放在菜单‘显示’中调整，重新启动后保留”。
- **日期：** 文字始终为中文格式，例如“2026年12月30日”。报告期次和投稿日是日历日期，不换算时区。本机记录的时间换算为系统时区，12 或 24 小时制跟随系统区域。报告和来源自带时区的出处时间保持原样。

### 8. 中文、帮助和图标

**规则（M4-4）：** 新界面的操作文字、说明、菜单、系统对话框、错误、消息和无障碍名称都是中文。下面保持原文：标题、作者、摘要、报告、模型输出、来源名称、模型名称、编号、路径、提示词版本和 MCP 的名称与字段。

**新旧界面共用的文字怎么处理：**

1. **不改 `src/shared/` 和 `src/core/` 中的英文。** 旧界面、引用、写入知识库的笔记和 MCP 都在使用它们。
2. **页面文字：** `U/copy/**` 按编号或状态码给出中文。没有对应项时写通用中文，例如“原因未知”，不显示英文原文。
3. **主进程文字：** 新增 `SystemTexts`。一次启动只有一条路线，因此启动时选定一份：旧界面用现有英文，一字不改；统一界面用中文。范围：放弃修改、写入知识库和 Inbox 的两个确认、两个选择文件夹的标题、“分享”、右键菜单和第 10 节的提醒。
4. **“Huggingface”：** 新界面在 `U/copy/sources.ts` 中把 `folo:64` 显示为“Hugging Face”。目录、数据库、引用、导出和 MCP 不变。查找时两种写法都能找到。

**帮助：** 菜单“TheRSS 帮助”和设置底部打开同一个对话框。内容：快捷键，五个页面做什么，摘要分析的限制，数据保存在哪里，哪些操作联网，MCP 的设置方法。内容随应用打包，不打开网页。

**图标（M4-5）：**

- 唯一源文件为 `assets/brand/therss-icon-r.svg`。脚本 `scripts/export-icon.mjs` 导出 1024×1024 RGBA 的 `build/icon.png`。源图的 SHA-256、图标的 SHA-256 和画布边距记入 `docs/brand/icon-v7/export.json`。不加运行依赖。 检查 16、32、128、512、1024 像素；需要调整大小时只改画布边距，不改图形。
- 替换 README 的两处图标。旧图稿保留。README 截图在 M5-1 替换，因为那时默认界面才改变。图标、文字和测试包分别提交，可以单独撤销。

### 9. 密钥边界（M4-3）

威胁范围：防止密钥因设计或失误出现在不该出现的地方。不防备已控制本机账号或页面进程的程序，与 ADR 0014 相同。

1. 密钥只在分析页那一个密码框的组件状态中。不进入共享状态、草稿、关闭提醒、地址、浏览器存储或消息。密码框设 `autocomplete="off"`，不提供“显示密钥”。
2. 只经 `saveProvider` 发送，每次按“保存”最多发送一次。**按下保存后立即清空输入框**，不等结果。
3. 主进程先核对发送者是主窗口的主框架，再核对长度（去掉首尾空白后 1 至 20,000 字符），然后用 `safeStorage` 加密。省略字段表示保留原密钥；空字符串被拒绝。不能加密时拒绝，不存明文。
4. **普通字段：** 主进程拒绝含用户信息、查询串或片段的地址。名称、地址或模型中完整出现本次输入的密钥时也拒绝。页面和主进程使用同一个函数 `fieldsWithKey`：页面在保存和离开分析页时先检查，**清空命中的字段**，不发送，也不写入跨页保留的草稿；主进程独立检查，只返回命中的字段名，页面收到后同样清空。文字为“这一项中有密钥，已清空，请重新填写。密钥也要重新输入。”任何拒绝都不返回字段的值。以前保存的地址不符合这些条件时，统一界面得到空地址和“请重新填写地址”，不显示原地址；重新保存之前停用测试。旧路线已在使用的设置不改变。
5. 任何接口都不返回密钥、它的一部分、长度或密文。页面只得到 `hasCredential`。
6. **处理函数从不抛出异常。** Electron 会把处理函数的异常写到标准错误。所有异常在主进程内转换为第 11 节的固定代码，不带 `cause`、zod 的 `input` 或服务的回复正文。
7. **模型回复**只在 `modelGateway.ts` 一处检查：成功回复的文字中完整出现本次使用的密钥时，丢弃整个回复，按“回复格式不对”处理，不进入检索计划、分析记录或诊断。
8. **短密钥的边界：** 第 4 条的密钥比较和第 7 条都只用于不少于 8 个字符的密钥。更短的值（例如本机服务的占位密钥）会与普通文字相同，不检查。不做片段、编码或变形匹配。
9. 测试连接不带密钥参数，由主进程读取已保存的密钥。
10. 统一界面的窗口调用旧的 `saveModelProvider`、`testModelProvider` 和 `clearModelProviderCredential` 时，主进程拒绝。旧路线不变。
11. 自动测试不碰真实钥匙串。统一界面在通过 M3 第 9.1 节自动测试检查时使用内存中的假加密器。隔离试用继续拒绝保存、清除和测试，页面写“试用中不提供”。

**证明它的测试（K1 至 K8）**，使用每次随机生成、长度不同的合成密钥和已知的假密文。检查以**完整值和已知假密文**为准，不查长度数字，不查短片段。失败时只写位置，不写内容：

| 编号 | 检查                                                                                                                                                                                                                                                                                                       |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1   | 第 11 节与模型服务有关的回复只有允许的字段；页面和辅助功能树中没有完整密钥和假密文；统一窗口调用三个旧接口被拒绝，旧路线仍可用                                                                                                                                                                             |
| K2   | 成功、被拒绝、没有保存、回执丢失、再读失败和延迟答复：每次按下只发送一次（字段含密钥时不发送），按下后输入框立即为空；切换标签或页面后也为空                                                                                                                                                               |
| K3   | 加密器、存储和两种接口类型的传输替身主动抛出带密钥的错误：回复只有固定代码；标准输出、标准错误和页面控制台中没有它                                                                                                                                                                                         |
| K4   | 服务在错误正文或合法的成功回复中写回密钥：没有持久化、返回或日志。7 个和 8 个字符的密钥证明第 8 条的边界                                                                                                                                                                                                   |
| K5   | 先证明写入发生、假密文在数据库中；再扫描数据库、`-wal`、`unified-ui.json`、窗口状态和浏览器数据目录，保存后和关闭后各一次，没有明文                                                                                                                                                                        |
| K6   | 从别的窗口、子框架或错误的发送者调用时被拒绝，没有副作用；长度 1、20,000、20,001，省略和空字符串                                                                                                                                                                                                           |
| K7   | 改变地址或接口类型而没有新密钥时拒绝，假传输没有收到旧密钥；带新密钥时只有新地址收到新密钥。含用户信息、查询串、片段或密钥的字段被拒绝，已保存的不合规地址不显示。字段含密钥时，依次测试：不输入密钥直接再次保存、切换页面后返回、绕过页面检查由主进程拒绝、回执丢失；普通列、草稿、返回值和日志中都没有它 |
| K8   | 密钥测试停用跟踪和自动截图，不用会记录输入的填写方法。用一个受控的失败检查命令输出、HTML 报告和附件；检测器先用内存中的阳性对照证明有效                                                                                                                                                                    |

本机的真实加密由第 12 节的测试包检查，不用未打包的程序（C5）。

### 10. 关闭和退出前的提醒（M4-0 接线，M4-4 实现提醒；J2）

M3 的已知限制是关闭窗口会丢掉摘记草稿和没有完成的保存。只改统一界面的路线，旧路线的关闭和退出不变。

**页面的三个布尔值：**

| 值         | 为真的情况                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `notes`    | 不为空的摘记草稿，改过的摘记，没有恢复的摘记                                                                                       |
| `settings` | 改过的研究背景、子文件夹或模型服务表单；密码框有内容；密钥结果未知后还没有处理。只报告真假，不发送内容                             |
| `saving`   | 任何写入没有答复，包括页面中排队的写入、更新收藏、设置保存、写入知识库和正在进行的分析。正在进行的检索和单源刷新不算，它们可以重做 |

**判断，关闭和退出共用一个决定：**

1. 阻止这次关闭。主进程带请求号向页面询问一次，页面回答三个值。
2. `saving` 为真时，页面在写入结束后用同一请求号再答一次，主进程据此核对全部三个值。询问、等待和这次核对**合计最多 2 秒**；到时没有新的回答，就以最后得到的值为准。
3. 三个值都为假就离开。从来没有答复（崩溃、没有响应）也离开。
4. 否则显示一个系统对话框“有内容还没有保存”，逐行写是哪一类：“摘记”“设置中的修改”“还没有完成的保存或分析”，**不写数量**。说明写“没有提交的内容会丢失。已经提交的保存不会撤销，已经确认的知识库写入会继续完成。”按钮为“返回”（默认，Esc）和“不保存并关闭”；退出时为“不保存并退出”。
5. 返回或对话框失败时，决定复位，页面恢复编辑，内容和焦点不变。判断期间再按关闭或退出不出现第二个对话框；关闭的判断中收到退出时，确认后执行退出。旧请求号的迟到回答无效。

**从询问到返回或离开，整个窗口停止编辑：** 页面设 `inert` 并忽略页面快捷键；主进程不向这个窗口发送编辑、导航和分析的菜单命令；已打开的右键菜单的选择也不执行。被拦截的命令丢弃，不补发。已有任务的结果、关闭和退出请求继续接收。

**确认离开之后，只收尾一次，不再询问。** 后面的 `close` 和最终的 `app.quit()` 直接通过。只关窗口时不关闭全局服务和数据库；窗口重新打开后重新开始判断。

**1. 还没有提交的普通任务失效。** 每个窗口取得自己的 `stillWanted()`；窗口确认离开或关闭后，它永久为假，新窗口不会使它恢复。耗时的任务在**进入写事务之前**检查一次，为假时结束任务，不再访问数据库。已经提交的事务不撤销。这取代 M3 第 9.8 节“已有写入照常完成”中还没有提交的部分。没有提供 `stillWanted` 的旧路线不变。由 M4-0 接线的路径：

| 路径                                               | 检查的位置                                                      |
| -------------------------------------------------- | --------------------------------------------------------------- |
| 资料库修改（`libraryService.ts`）                  | 报告核对和目录读取之后，`library.change` 之前                   |
| 取得论文信息（`libraryPaperInfo.ts`）              | 网络答复之后，`addPaper` 之前                                   |
| 阅读状态（`readerService.ts`）                     | 目录核对之后，`updateReaderState` 之前                          |
| 分析；检索和重试                                   | `saveAnalysis` 之前；`saveDiscoverSnapshot` 之前                |
| 单源刷新（`discoveryService.ts`）                  | 写条目之前，以及成功和**失败**两个分支的 `recordSourceRun` 之前 |
| 密钥保存；解密后的重新加密（`providerService.ts`） | 加密之后，写数据库之前                                          |
| “已收录”的扫描（`llmWikiLibrary.ts`）              | 每次等待之后，再次解析目录和扫描之前                            |
| `withOldWrite` 的 `finally`                        | `takeOver()` 之前。跳过是安全的：下一次读取会再做一次           |

**2. 已确认的知识库写入受保护。** 适用于提升和 Inbox：

- 系统确认返回后，先核对 `stillWanted()`。为假时不调用服务的 `confirm`，只释放预览，不写收据。
- 为真时，主进程在**调用服务的 `confirm` 之前同步登记**（`confirmedWrites.run`），直到写入或失败处理、核验、必要的回滚、释放租约、终态收据和清理全部结束才注销。不改两个适配器，不设更细的取消点。登记包括所有窗口，也包括已关闭的窗口。登记的事务不检查 `stillWanted()`，按现有流程结束。只关窗口时它继续。

**3. 退出的顺序：**

1. 停止接收新任务，停止报告队列，所有窗口的 `stillWanted()` 为假。窗口可以关闭；收尾期间不打开新窗口。
2. 普通收尾**最多等 20 秒**：单次读取报告的现有上限 15 秒（M3 第 9.8 节，`reportReadQueue.ts:25`），加 5 秒用于本机事务和释放预览。5 秒是估计，M4-4 用合成数据测量并写入报告。
3. 等待全部登记的确认事务结束。**它们不受 20 秒限制**，不强制退出，也不另外显示对话框。
4. 关闭数据库，然后退出一次。

只有真正的崩溃、强制结束或系统注销才会中断确认事务，由现有的启动检查标记（`reconcileInterruptedLlmWikiPromotions`、`reconcileInterruptedReceipts`）。对话框经过可以替换的系统接口（`SystemActions.confirmLeave`）。安静测试的默认回答为“不保存并关闭/退出”，因此其他测试的关闭步骤不变。

### 11. 接口和存储（M4-0 冻结）

类型在新文件 `src/shared/unifiedSettings.ts`。接口在 `TheRSSApi` 中为可选的 `unified`，只有统一界面的路线注册，频道以 `unified:` 开头。每个回复由主进程和页面各校验一次。

```ts
type UiTheme = 'system' | 'light' | 'dark'
type DefaultRunner = 'auto' | AnalysisRunner

interface UiPreferences {
  readonly theme: UiTheme
  readonly zoom: number // 0.8 至 1.5，步长 0.1
  readonly defaultRunner: DefaultRunner
}

interface UiEnvironment {
  readonly preferences: UiPreferences
  readonly locale: string // 系统区域，只用于小时制
  readonly mode: 'normal' | 'trial' | 'test-package'
  readonly canWriteWiki: boolean
  readonly canRefreshSources: boolean // 受保护的刷新已实现，并且不是试用
}

type Failed = { readonly status: 'failed' } // 只用于读取
type NotSaved = { readonly status: 'not-saved' } // 确认没有提交
type Unknown = { readonly status: 'unknown' } // 可能已经提交

interface UnifiedApi {
  getEnvironment(): Promise<UiEnvironment>
  savePreference(
    change: { readonly theme: UiTheme } | { readonly defaultRunner: DefaultRunner }
  ): Promise<{ readonly status: 'saved'; readonly preferences: UiPreferences } | NotSaved | Unknown>
  getStatistics(query: {
    readonly days: 7 | 30 | 90
  }): Promise<{ readonly status: 'ready'; readonly statistics: Statistics } | Failed>
  saveProvider(input: ModelProviderInput): Promise<SaveProviderResult>
  testProvider(): Promise<TestProviderResult>
  clearProviderKey(): Promise<
    { readonly status: 'cleared'; readonly provider: ModelProviderSummary } | NotSaved | Unknown
  >
  getWiki(): Promise<WikiState | Failed>
  /** null：正常包恢复默认位置，测试包清除选择。 */
  saveWikiPath(path: string | null): Promise<WikiState | NotSaved | Unknown>
  /** 'ask'：停止编辑并回答；'resume'：恢复编辑。 */
  onLeave(listener: (message: LeaveMessage) => void): () => void
  answerLeave(answer: LeaveAnswer): void
}

interface LeaveMessage {
  readonly kind: 'ask' | 'resume'
  readonly requestId: string
}
interface LeaveAnswer {
  readonly requestId: string
  readonly notes: boolean
  readonly settings: boolean
  readonly saving: boolean
}

/** 主进程内部，`src/main/leaving.ts`。W 为窗口。 */
interface LeavingSteps<W> {
  ask(window: W, message: LeaveMessage): void
  confirm(window: W, kind: 'close' | 'quit', answer: LeaveAnswer): Promise<boolean>
  close(window: W): void
  stopReading(): void
  finish(): Promise<void> // 普通收尾
  confirmedWrites(): Promise<void> // 全部登记的确认事务结束
  closeDatabase(): void
  quit(): void
}
interface Leaving<W> {
  request(window: W | null, kind: 'close' | 'quit'): void
  answer(window: W, answer: LeaveAnswer): void
  isFrozen(window: W): boolean
  isQuitting(): boolean
  stillWanted(window: W): () => boolean
}

type WikiState =
  | { readonly status: 'unselected' }
  | { readonly status: 'checked'; readonly diagnostics: WikiDiagnostics }
  | { readonly status: 'unchecked'; readonly path: string | null } // 确定已保存，诊断失败
/** 测试包为 null。旧接口的类型和 schema 不变。 */
type WikiDiagnostics = Omit<LlmWikiVaultDiagnostics, 'defaultPath'> & {
  readonly defaultPath: string | null
}

interface StatisticsTotals {
  readonly searches: number
  readonly results: number
  readonly analyses: number
}
interface StatisticsDay extends StatisticsTotals {
  readonly date: string // 本机日历日期 YYYY-MM-DD
  readonly legacyToday: number
}
interface Statistics {
  readonly generatedAt: string
  readonly days: readonly StatisticsDay[] // 从早到晚，没有记录的日期为 0，长度等于所选天数
  readonly inRange: StatisticsTotals
  readonly allTime: StatisticsTotals & { readonly analyzedPapers: number }
  readonly sources: readonly { readonly source: string; readonly results: number }[] // 所选范围
  /** 从来没有旧 Today 记录时为 null。 */
  readonly legacyToday: {
    readonly inRange: number
    readonly allTime: number
    readonly firstDate: string
    readonly lastDate: string
  } | null
}

type SaveProviderResult =
  | { readonly status: 'saved'; readonly provider: ModelProviderSummary }
  | {
      readonly status: 'refused'
      readonly reason: 'invalid' | 'contains-key' | 'key-required' | 'no-encryption' | 'trial'
      readonly fields: readonly ('name' | 'baseUrl' | 'model' | 'apiKey')[]
    }
  | NotSaved
  | Unknown

type TestProviderResult =
  | { readonly status: ProviderConnectionResult['status']; readonly testedAt: string }
  | { readonly status: 'refused'; readonly reason: 'no-provider' | 'trial' }
  | Failed
```

**继续使用的现有接口，签名不变：** `getDashboard`（来源状态）、`getSourceContent`、`refreshSourceContent`（统一界面转到 `protectedRefresh`）、来源默认值和研究背景的读写、`getModelProvider`（统一界面按第 9 节第 4 条处理地址）、`getLocalAgentStatuses`、Reader 设置三个接口、`chooseLlmWikiVaultFolder`。它们失败时页面不显示英文原文。旧界面的 `getAnalytics` 不变。测试连接的时限为现有的 10 秒，刷新为现有的每次请求 30 秒。

**占位模块。** M4-0 提交时可以单独构建和测试，后续步骤只填内容，不改签名：

| 模块                                                 | 导出                                                                                                                                                                         | 占位行为                                                                                              | 接手                     |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------ |
| `src/main/statisticsHandler.ts`                      | `createStatisticsHandler(database, now): UnifiedApi['getStatistics']`                                                                                                        | 返回 `failed`                                                                                         | M4-1                     |
| `src/main/providerHandler.ts`                        | `createProviderHandlers({ provider, test, stillWanted }): Pick<UnifiedApi, 'saveProvider' \| 'testProvider' \| 'clearProviderKey'>`，每个窗口一份；`summaryForPage(summary)` | `not-saved`、`failed`；原样返回                                                                       | M4-3                     |
| `src/main/protectedRefresh.ts`                       | `createProtectedRefresh(discovery): { isReady: boolean, refresh(source, credentials, stillWanted): Promise<SourceContentSnapshot> }`                                         | `isReady` 为假，**拒绝**                                                                              | M4-1                     |
| `src/main/testPackage.ts`                            | `checkTestPackage(start): TestPackage \| null`；不符时抛出                                                                                                                   | 返回 `null`                                                                                           | M4-5                     |
| `src/main/systemTexts.ts`                            | `systemTexts(route): SystemTexts`                                                                                                                                            | 都是英文                                                                                              | M4-4                     |
| `src/main/leaving.ts`                                | `createLeaving<W>(steps: LeavingSteps<W>): Leaving<W>`                                                                                                                       | 不询问，直接离开，`isFrozen` 为假；`stillWanted` 和退出顺序完整，只是普通收尾还没有上限（与现在相同） | M4-4                     |
| `src/main/confirmedWrites.ts`                        | `createConfirmedWrites(): { run<T>(write: () => Promise<T>): Promise<T>, settled(): Promise<void> }`                                                                         | **完整实现**                                                                                          | —                        |
| `src/shared/unifiedSettings.ts`                      | `fieldsWithKey(input: ModelProviderInput): readonly ('name' \| 'baseUrl' \| 'model')[]`，密钥先去掉首尾空白，按第 9 节第 8 条                                                | **完整实现**                                                                                          | —                        |
| `src/main/wikiPolicy.ts`                             | `wikiPolicy(testPackage): { defaultPath: string \| null, readsEnvironment: boolean, canWrite: boolean }`                                                                     | **完整实现**                                                                                          | —                        |
| `U/statistics/StatisticsPage.tsx`                    | 页面组件                                                                                                                                                                     | “正在准备”                                                                                            | M4-1                     |
| `U/settings/tabs.ts`                                 | `{ id, name, Component }` 的固定清单，已导入各目录的页面组件                                                                                                                 | **完整实现**                                                                                          | —                        |
| `U/settings/{sources,reading,analysis,connections}/` | 每个目录一个页面组件                                                                                                                                                         | 一行说明                                                                                              | M4-2；`analysis` 为 M4-3 |
| `U/help/HelpDialog.tsx`                              | 对话框组件，两个入口已接好                                                                                                                                                   | 只有标题                                                                                              | M4-4                     |
| `U/app/unsaved.ts`                                   | `register(kind: 'notes' \| 'settings' \| 'saving', isTrue: () => boolean): () => void`；`answer()`                                                                           | 可以登记；不停止编辑，不回答                                                                          | M4-4                     |

M4-0 同时提供：页面用的 `readerSettings`（读取、保存、确认、重新检查）、`discover.defaultsSaved(sources)`、`runners.setDefault(runner)`、跨页保留的表单状态；测试用的假加密器；第 10 节各路径的 `stillWanted()` 和确认事务的登记；`SystemActions.confirmLeave` 和隔离试用中的替代；`index.ts` 中测试包检查、单实例锁、主题、缩放菜单、关闭和退出的接线；统一窗口对三个旧密钥接口、旧“全部刷新”和旧收藏 `saveDiscoverResult` 的拒绝。

**知识库策略只注入一次。** `wikiPolicy` 传给路径解析、诊断、收录、旧日报、Reader 和 `WindowApplication`。没有默认位置、也没有选择时，直接返回 `unselected`，不调用会回到默认位置的解析函数；已选择时只诊断所选文件夹，返回 `origin: 'custom'` 和 `defaultPath: null`。`canWrite` 为假时，提升和 Inbox 的预览、确认和取消接口在主进程入口就拒绝，没有下载、执行、租约或本地记录。正常包的策略与现在的行为相同。

**偏好文件：** `<userData>/unified-ui.json`，内容为 `{ version: 1, theme, zoom, defaultRunner }`，严格 schema，权限 0600，先写临时文件再改名，最大 4 KB。

- 不存在、损坏、过大或版本不认识时使用默认值（跟随系统、100%、自动），不报错；下次保存时覆盖。启动时在创建窗口之前同步读取一次。
- **旧程序不读取、不改写、不删除它。** 新界面也不读取旧界面的 `native-ui.json`：它的 schema 严格，加字段会让旧界面丢掉自己的设置。因此旧界面的缩放值不带过来，两边各自记住。MCP 不读取它，它不含密钥和研究内容。
- **数据库没有变化。** 来源选择、研究背景、模型服务、Reader 和知识库设置仍在原来的位置，旧界面看到同样的值。

### 12. 测试包（M4-5；数据为 J4）

`THERSS_UI=unified` 对打包应用继续无效。**默认包的启动路线、检查和行为完全不变。** 测试包用写在包里的标记，不用环境变量。

| 项目         | 已安装的应用和默认包                   | 测试包                                              |
| ------------ | -------------------------------------- | --------------------------------------------------- |
| 应用标识     | `dev.dtjgp.therss`                     | `dev.dtjgp.therss.unified-test`                     |
| 包内名称     | `therss`                               | `therss-unified-test`，没有顶层 `productName`       |
| 显示名称     | `TheRSS`                               | `TheRSS Test`                                       |
| 数据目录     | `~/Library/Application Support/therss` | `~/Library/Application Support/therss-unified-test` |
| 钥匙串       | 由运行时应用名得到                     | 由运行时应用名得到，因此是另一项                    |
| 输出位置     | `release/mac-arm64/`                   | `release/unified-test/`                             |
| 默认知识库   | `~/Obsidian/llm-wiki`                  | 没有；未选择时不访问                                |
| 写入知识库   | 预览并确认后写入                       | 主进程拒绝，写“测试包不写入知识库”                  |
| 首次打开内容 | 原有数据                               | 空，不复制使用者的数据                              |

**生成：** `npm run package:test` 读取 `package.json` 的打包设置，只改上表各项，并用 `extraMetadata` 在包内的 `package.json` 写入 `name` 和 `therssPackage: "unified-test"`。仓库的 `package.json` 永远没有这个标记。`install:local` 和 `update:local` 拒绝带标记的包。

**启动检查。** 打包应用有下面**任何一个**信号，就必须通过完整的测试包检查：包内有 `therssPackage` 字段（任何值）；包内名称或运行时名称为 `therss-unified-test`；`Info.plist` 的标识为 `dev.dtjgp.therss.unified-test`。最后一个不依赖 `extraMetadata`，因此名称和标记一起丢失时仍会拒绝。没有任何信号的默认包继续走现有路线，只多读一次自己的这几个值；读不到标识不算信号。检查依次进行，在 `ready` 和任何业务读写之前；任何一项不符都写一行原因并以非零代码退出，**不退回默认路线**：

1. **身份：** 标记为 `unified-test`，包内名称和 `app.getName()` 都是 `therss-unified-test`，`Info.plist` 的标识为 `dev.dtjgp.therss.unified-test`。
2. **环境：** 没有 `ELECTRON_RENDERER_URL` 和隔离试用的标记。只加载包内页面。忽略 `THERSS_UI` 和 `THERSS_LLM_WIKI_PATH`。
3. **目录，两种之一：**
   - 正常：命令行没有 `--user-data-dir`，目录是 `appData` 下的 `therss-unified-test`，**没有 `THERSS_E2E_FIXTURES`**。
   - 临时：`THERSS_E2E_FIXTURES=1`，并满足 M3 第 9.1 节自动测试的全部目录和文件条件。它只替换目录条件，不豁免第 1 条。
4. **文件：** 目录（不存在时独占创建）是当前用户的真实目录，不是链接；会话目录在其中；四个数据库文件、`unified-ui.json` 和 `window-state.json` 不存在，或是当前用户的普通文件，且只有一个链接。
5. **单实例锁：** 只有测试包申请。没有得到时以非零代码退出，已打开的窗口移到前面。
6. 此后才独占创建数据库（`verifyProfile` 现在在检查时就创建，要分开）、读取偏好、启动服务和创建窗口。打开和迁移数据库之前，按 M3 第 9.1 节再核对一次身份。

`decideLibraryAccess` 只为通过检查的测试包打开资料库，其他打包应用仍为 `none`。顶栏写“测试版：使用单独的数据，不影响已安装的 TheRSS。”模型、信息源和本机 Claude Code、Codex 是真实的，只在用户操作时使用。

| 编号 | 检查                                                                                                                                                                                                                                                                                                                                                                                            | 显示窗口                   |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| P1   | 两种包各生成一次：标识、显示名称、包内名称、没有顶层 `productName` 和标记与上表相同；默认包没有标记                                                                                                                                                                                                                                                                                             | 否                         |
| P2   | `icon.icns` 中 1024 像素的图与 `build/icon.png` 逐像素相同；`export.json` 中的两个校验值与文件相同                                                                                                                                                                                                                                                                                              | 否                         |
| P3   | 两种包都有一个字体文件，SHA-256 与许可说明中的相同；`Resources/licenses/` 的五个文件与仓库逐字节相同                                                                                                                                                                                                                                                                                            | 否                         |
| P4   | 单元测试：上面每一项单独不符都拒绝，没有任何业务读写，包括没有标记、未知标记、**只剩测试标识而名称和标记都是默认值**、临时目录配错误名称、正常目录配 `THERSS_E2E_FIXTURES`、目录或文件是链接；同一目录的第二个实例退出，不同目录可以同时打开；默认包的启动参数和路线与 `94dda37` 相同。实现时注意：标识读不到但有其他测试信号时必须拒绝；三种信号都没有时走默认路线，所以 P1 的产物核对不能省略 | 否                         |
| P5   | 用临时目录和替代服务启动测试包：打开统一界面，保存偏好，重新启动后保留。**单独一项**直接调用真实 `safeStorage`：可用、密文不含明文、解密后相同。`lsof` 确认进程没有打开 `therss` 数据目录，只作补充                                                                                                                                                                                             | **是，需要约定时间（J6）** |
| P6   | 正常启动测试包，建立自己的数据目录；在钥匙串中只按名称确认新项目存在，不读取内容，需要使用者同意                                                                                                                                                                                                                                                                                                | **是，需要约定时间（J6）** |
| P7   | 使用者查看 Dock、Finder 和窗口图标                                                                                                                                                                                                                                                                                                                                                              | **是，由使用者自己打开**   |
| P8   | `npm run smoke:package`：默认包仍打开旧界面                                                                                                                                                                                                                                                                                                                                                     | **是，需要约定时间（J6）** |
| P9   | 知识库策略，用替身：未选择、已选择、诊断失败、清除和重新启动后都没有访问默认目录；提升和 Inbox 的全部入口被拒绝，没有下载、执行、租约和写入；正常包和旧接口的结果与 `94dda37` 相同                                                                                                                                                                                                              | 否                         |

- “钥匙串项目由运行时应用名决定”依据 Electron 的源代码和文档，没有在本机核对。P1 和 P4 通过后才约时间做 P5 和 P6。P5 没有完成时，不得写“真实加密已验证”。
- 测试包没有签名，每次重新生成后，系统可能再次询问是否允许读取钥匙串。删除应用和 `therss-unified-test` 目录即可去掉它；钥匙串项目由使用者自己删除。

### 13. 另外两种分析（J1：不加）

**现在：** 普通论文分析只把元数据和摘要发给模型，不读全文，也不读使用者的笔记。结果表没有“种类”字段，旧界面和 MCP 取“最近一次分析”。写入知识库是另一条流程：它单独下载和检查 PDF、调用 Codex，不依赖最近的分析。

| 内容                 | 需要增加                                                                                                                     | 能否可靠                                                                                     | 对数据和旧记录的影响                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 与已有剪枝方法的差异 | 一份比较对象：使用者的方法清单，或资料库中选定的论文和摘记；新的提示词；引用每个比较对象                                     | 只有摘要时，另一方来自模型的记忆，可能编造。有比较对象时，也只能比较摘要中写明的内容         | 需要种类字段和兼容的读取方式，否则它会成为旧界面和 MCP 看到的“最近一次分析” |
| 实验证据核对         | 论文全文。先评估写入知识库的 PDF 检查和 Codex 流程有哪些部分可以复用；它没有页码证据，表格提取和页码定位仍要另做；新的提示词 | 只有摘要时不能核对，只能列出“摘要没有给出”的内容，名称会误导。有全文时，仍需要能回到原文核对 | 同上；另外要保存全文来源和校验值                                            |

**M4 不加。** 继续写明“只依据摘要”。切换默认界面之后，如果使用者需要，先做“实验证据核对”的全文版本，单独立契约。

## 分工和合并顺序

顺序：**M4-0 → M4-1、M4-2、M4-3、M4-4、M4-5 同时进行，各用自己的工作树 → M4-6。** M4-0 合并后，五步可以按任意顺序合并：没有完成的部分由占位拒绝或停用。

| 步骤                        | 角色                     | 独占文件（测试与源文件在同一目录，归同一步）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | E2E                                                                                                                                               |
| --------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M4-0 共用部分**           | `native-ui`              | **只由它修改 `src/main/index.ts`。** `src/shared/{unifiedSettings,api,ipc}.ts`、`src/preload/index.ts`、`src/main/{uiPreferences,unifiedHandlers,wikiPolicy,confirmedWrites,windowApplication,readerWiring,readerService,libraryService,libraryPaperInfo}.ts`、`src/main/trial/**`、`src/core/{analysis/analysisService,discover/discoverService,integrations/llmWikiDiagnostics}.ts`、第 11 节的全部占位、`U/app/**`、`U/UnifiedApp.tsx`、`U/icons/**`、`U/discover/{types,discoverController}.ts`、`U/settings/{SettingsPage,SettingRow,tabs,appearance/**}`、`U/copy/{zh,settings,detail,discover}.ts`、`U/styles/settings.css`；登记现有的摘记和写入状态 | 新 `unified-settings.spec.ts`（占位页、外观、策略）；目录清单；`unified-shell` 中“后续版本”断言；`unified-trial-guard.spec.ts` 中旧密钥接口的断言 |
| **M4-1 统计和刷新写入**     | `core-retrieval-storage` | 新 `src/core/storage/{statisticsRepository,keptItems}.ts`；`src/main/{statisticsHandler,protectedRefresh}.ts`、`src/core/storage/{oldWriteGuard,researchRepository}.ts`、`src/core/storage/library/items.ts`、`src/core/discovery/discoveryService.ts`；`U/statistics/**`、`U/copy/statistics.ts`、`U/styles/statistics.css`                                                                                                                                                                                                                                                                                                                                 | 新 `unified-statistics.spec.ts`                                                                                                                   |
| **M4-2 信息源、资料、连接** | `native-ui`              | `U/settings/{sources,reading,connections}/**`、`U/copy/{sources,reading,connections,reasons,wiki}.ts`、`U/wiki/**`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 新 `unified-sources.spec.ts`、`unified-connections.spec.ts`                                                                                       |
| **M4-3 分析和密钥**         | `native-ui`              | `U/settings/analysis/**`、`U/copy/analysisSettings.ts`、`src/main/providerHandler.ts`、`src/core/models/{providerService,modelGateway}.ts`、`src/core/security/providerUrl.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 新 `unified-provider.spec.ts`，包括试用中的拒绝                                                                                                   |
| **M4-4 系统文字和关闭**     | `native-ui`              | `src/main/{systemTexts,leaving,unifiedMenu,windowApplicationRuntime}.ts`、`src/core/menus/contextMenu.ts`、`U/help/**`、`U/copy/help.ts`、`U/commands/**`；接手 `src/main/uiPreferences.ts` 的缩放和 `U/app/unsaved.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                      | 新 `unified-closing.spec.ts`；接手 `unified-m3-update.spec.ts` 中关闭窗口的三个用例                                                               |
| **M4-5 图标和测试包**       | `release-devops`         | `scripts/{export-icon,package-test,check-package,smoke-test-package}.mjs`、`package.json` 的脚本、`build/icon.png`、`docs/brand/icon-v7/**`、`src/main/{testPackage,interfaceRoute,libraryAccess}.ts`、`scripts/local-beta-installer.mjs`、README 的图标                                                                                                                                                                                                                                                                                                                                                                                                     | 新的包检查；窗口检查另约时间                                                                                                                      |
| **M4-6 合并和报告**         | `release-devops`         | `U/boundaries.test.ts`、`M4_REPORT.md`、全部共用文档、各步骤合并后的冲突                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 新 `unified-m4-flow.spec.ts`；其余 `unified-*` 和支持文件                                                                                         |

1. M4-0 可以为接线修改表中后续步骤的文件；它合并之后，每个文件只归表中的一个步骤，M4-0 的文件冻结（“接手”的除外）。M2 归属规则第 1 条继续有效：需要改别人的文件时停下来报告。`U/paper/**`、`U/today/**`、`U/weekly/**`、`U/library/**`、`U/discover/**` 在 M4-0 之后冻结。指向原界面的文字由 M4-0 在 `U/copy/{detail,discover}.ts` 改完，`U/copy/wiki.ts` 由 M4-2 改。
2. `src/main/index.ts` 现有 765 行，`researchRepository.ts` 现有 792 行，上限都是 800。新的逻辑放在新文件中。怎样抽取由实现者决定。
3. 各步骤验证自己页面的中文；全量扫描（Z1）和联合流程由 M4-6 完成。`src/shared/` 和 `src/core/` 中的现有英文没有步骤可以修改。各步骤把要更新的文档内容写在步骤报告中，由 M4-6 一次写入共用文档。
4. **审查：** M4-0、M4-3、M4-5 和 M4-1 的刷新写入在合并前由 `qa-security-reviewer` 审查；M4-3 的密钥部分是 ADR 0014 要求的单独复审。其余由协调者复核，并在 M4-6 之后的合并审查中一起审查。**每部分最多三轮。第三轮仍有 Critical 或 High 时停止，报告使用者。** 规则和验收的任何改变都先由协调者批准，再写入 Acceptance-change log。

## Uncertainty Reducer

| 未知                                   | 怎样减少                                                               | 做不到时                                                   |
| -------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------- |
| 包内名称是否决定数据目录和钥匙串项目名 | M4-5 第一步：先做 P1 和 P4，读包内容，不启动                           | 不能证明分开就不启动，报告协调者                           |
| `extraMetadata` 是否能改包内的 `name`  | M4-5 第一步生成一次并读包内 `package.json`                             | 复制 `out/` 和依赖到临时目录，用改过的 `package.json` 打包 |
| Chromium 是否自己记住缩放并影响旧界面  | M4-0：在同一个测试目录中先用新界面 150%，再打开 `web` 路线，核对旧界面 | 每次加载都明确设置缩放；关闭窗口前恢复 100%                |
| 系统的 24 小时制设置能否从区域得到     | M4-0 只读接口的返回值                                                  | 跟随区域的默认值，写入报告                                 |
| 90 天统计在大数据库中的耗时            | M4-1 用 5,000 次检索、200,000 条结果测量并报告                         | 报告协调者，由实现者提出处理办法                           |
| 普通收尾中 15 秒以外的部分需要多久     | M4-4 用合成数据测量，不包括确认事务                                    | 超过 5 秒时报告协调者，不自行改变上限                      |

## Frozen Acceptance Contract

### 方案的 6 条验收样例

| 样例                                        | 自动检查                                                                                                                                          | 人工检查                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| 1. 共 22 个来源；展开后有状态和近 30 天内容 | S1：五组共 22 行，编号与目录逐一相同；展开正常、失败、没有内容和 200 条四种来源，条目有摘要和日期依据，来源有网站、依据、等级和方向；没有网络请求 | 无                           |
| 2. 关闭来源只影响新检索的默认选择           | S2：关闭前后比较收藏、资料库、检索历史、来源内容和正在进行的检索，都不变；发现页的默认选择改变；重新启动后保留；最后一个不能关闭                  | 无                           |
| 3. 保存密钥后只显示“已保存”，不能读回       | K1 至 K8（第 9 节）                                                                                                                               | P5 的真实加密                |
| 4. 旧 Today 数量标为“历史数据”              | T1：有旧记录时单独显示，三个数字、来源和图表不包含它，表格有单独一列；没有旧记录时整块和这一列都不显示                                            | 无                           |
| 5. 图标在五种大小清晰，包内图标与源文件一致 | P2                                                                                                                                                | 五种大小和 Dock 由使用者查看 |
| 6. 浅色、深色和缩放在重新启动后不变         | A1：三种主题和 80%、100%、150% 各重新启动一次，核对页面颜色、窗口底色和缩放值                                                                     | 启动时没有闪烁由人查看       |

### 其他自动检查

| 编号      | 步骤       | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T2        | M4-1       | 每日之和等于范围总数，来源之和等于范围内的返回记录，全部时间的总数单独核对；计划失败和计划取消不计；已保存的失败、取消和重试计入，重试保留的旧结果计入；重复论文；去重论文数；跨午夜、夏令时改变日和跨年；其他天数被拒绝                                                                                                                                                                                                                                                                                              |
| T3        | M4-1       | 加载、首次失败、更换范围失败、范围为零、全部为零；两次回复逆序；图表与表格逐日相同；键盘走完整张图；`getAnalytics` 的结果与 `94dda37` 相同                                                                                                                                                                                                                                                                                                                                                                            |
| S3        | M4-2       | 用刷新的替身独立验收：三个筛选单独和组合使用，没有符合；`Huggingface` 和 `Hugging Face` 都能找到；“没有匹配”“没有内容”和“还没有保存的内容”分开；刷新成功、部分失败、失败、没有结果和离开后回来；GitHub、试用、资料库不可用和 `canRefreshSources` 为假时停用。真实接线由 M4-6 核对                                                                                                                                                                                                                                     |
| S4        | M4-2       | 用户改过或没有改过本次来源时，发现页的两种结果；连续关闭两个来源后两个都关闭；保存期间整组停用；旧读取迟到；重新启动后为最后一次成功的值                                                                                                                                                                                                                                                                                                                                                                              |
| S5        | M4-1       | 单源刷新返回**同一编号、不同标题和摘要**：已收藏、已忽略的收藏、只有分析的和刷新期间刚收藏的记录，整行、收藏状态、分析及其“当前/已过期”标记逐项不变；同一批中的普通记录更新；数量正确；旧路线仍更新全部。检索后再比较一次，已收藏的行不变                                                                                                                                                                                                                                                                             |
| R1        | M4-2       | 阅读资料每一项的保存、被拒绝和结果未知；提交后诊断失败时重新读取并显示已保存的值；今日页同时更新；停止、重新启用原文件夹、改为继承知识库；文件夹来自环境变量或已被替换；停止使用后收藏和摘记仍在                                                                                                                                                                                                                                                                                                                      |
| N1        | M4-2       | 知识库五种状态和每一项诊断都有中文；诊断失败写“已保存，还没有检查”，回执丢失写“不能确认”；环境变量优先；更换后收录状态重新读取；测试包策略下为“清除选择”；关闭 Obsidian 开关后，报告论文不能跳转，已收录论文仍可以；三个 MCP 工具名与 `src/mcp/server.ts` 相同                                                                                                                                                                                                                                                        |
| B1        | M4-3       | 研究背景 4,000 和 4,001 字符、清除；默认方式的四个选项，所选方式不可用时不更换；测试连接的七种结果；表单改过时不能测试；密钥回执丢失后不能测试：只保存名称仍不能，提交新密钥、选择“继续使用现在的设置”或清除成功后恢复；试用中拒绝                                                                                                                                                                                                                                                                                    |
| A2        | M4-0       | 偏好文件不存在、损坏、过大、版本不认识、值越界、写入失败；主题和默认方式连续保存、缩放同时保存，都保留；旧界面启动前后文件不变，`native-ui.json` 不变；M4-0 单独构建，全部占位页可以打开；刷新的占位在统一界面拒绝并停用，旧路线的刷新不变                                                                                                                                                                                                                                                                            |
| Z1        | M4-6       | 新界面的全部组件中没有英文的可见文字、名称、提示和占位文字，允许的专有名词写成一份清单；第 11 节的占位文字都已不存在；菜单和 `SystemTexts` 的中文版相同                                                                                                                                                                                                                                                                                                                                                               |
| Z2        | M4-4       | `SystemTexts` 的英文版与 `94dda37` 的原文逐字相同；`src/shared/` 和 `src/core/` 中的显示文字没有改变；引用、导出、Inbox 笔记和 MCP 的输出不变                                                                                                                                                                                                                                                                                                                                                                         |
| Q1        | M4-4       | 三个值各自单独和同时为真，对话框写对类别，没有数量；编辑后立即关闭；保存在 2 秒内完成、没有完成、等待中失败；没有答复；返回后内容和焦点不变；对话框失败；返回后再关；关闭判断中退出；关闭并重新打开后旧回答迟到；没有未保存内容时不提醒。等待保存时发送菜单的撤销、切页和分析，并按页面快捷键：没有新请求，返回后页面、密码框和草稿仍在。M3 三个关闭窗口的用例保留原来的操作顺序。实现时注意：原来的 `closeWindow` 等到窗口真的关闭才返回，测试“返回”时先单独发出关闭请求，核对内容仍在，第二次选择放弃后再等关闭事件 |
| Q4        | M4-0       | 第 10 节的每一条路径：替身挂起，关闭窗口并**重新打开**后再答复，旧操作没有提交，新窗口的操作正常；包括报告核对、刷新的失败分支、重新加密和 `takeOver`。提升和 Inbox：系统确认在离开后才返回时，没有调用 `confirm`；已登记的在关窗后继续到终态。实现时注意：离开后迟到的系统确认按原窗口释放预览（`disposeOwner`），不调用会写收据的 `cancel`，核对收据没有增加；密钥的保存（包括没有新密钥）、清除和重新加密都在串行队列内、访问数据库之前检查                                                                        |
| Q3        | M4-4       | 确认后只收尾一次，没有第二次询问；普通任务永不答复时 20 秒后关库退出（用假时钟），上述路径迟到的结果不访问数据库。提升和 Inbox 各测：服务 `confirm` 超过 20 秒、写入失败后清理、关窗后再退出；超过 20 秒仍没有关库，终态收据和清理完成后只退出一次；等待期间不打开新窗口。只关窗口时数据库仍打开；旧路线的事件顺序不变。实现时注意：等待期间的 `activate` 也不打开窗口                                                                                                                                                |
| Q2        | M4-4       | 缩放的每一步、两端停用和重新启动；“实际大小”                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| H1        | M4-4       | 帮助的两个入口打开同一内容；Esc 关闭并恢复焦点；帮助中的快捷键与菜单相同                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| P1–P4、P9 | M4-5、M4-0 | 第 12 节；P9 由 M4-0 完成                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| F1        | M4-6       | 全程只用键盘完成：换主题、关闭来源、看统计、返回发现检索、写摘记；在关闭提醒中返回；宽度 1360、1040、860、560 和 150% 缩放没有横向滚动                                                                                                                                                                                                                                                                                                                                                                                |

测试包只验证禁写（P9），成功写入在现有的隔离替身上验证。

**改变的旧断言，只有这些：**

| 测试                                                                                                                                  | 改变                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `unified-m3-update.spec.ts` 中真正关闭窗口的三个用例：第一个“限制”，`isClosed` 为真的“限制”，“N2 更新没有答复时关闭窗口”（第 380 行） | 先提醒；“返回”后内容仍在；再次关闭并选“不保存并关闭”后，保存结果与原断言相同；N2 名称中的“也没有询问”去掉。`isClosed` 为假的一个完全不变 |
| `libraryReportFailures.test.ts`“still finishes a write that has to read its report”                                                   | 不变：它的窗口没有 `stillWanted`。新行为由 Q4 检查                                                                                       |
| `UnifiedApp` 和 `unified-shell` 中“统计、设置将在后续版本提供”的断言                                                                  | M4-0 改为：设置框架和五个标签可以打开，统计入口可以打开；不依赖占位文字。统计的验收由 M4-1 的正式测试接手                                |
| 说明文字中的“请在原界面的设置中……”                                                                                                    | 改为指向新的设置页                                                                                                                       |
| `unified-trial-guard.spec.ts:298-316`                                                                                                 | M4-0：仍被拒绝；允许拒绝的文字改变                                                                                                       |
| `unified-trial-profile.spec.ts` 等目录清单                                                                                            | 允许多一个 `unified-ui.json`                                                                                                             |
| `interfaceRoute.test.ts`、`libraryAccess.test.ts`                                                                                     | 原断言全部保留，只增加测试包的情况                                                                                                       |
| `unified-settings.spec.ts`“A2 单独刷新一个来源”                                                                                       | M4-1（协调者批准）：新界面由“被拒绝”改为“不改变已收藏的条目”，来源由 `arxiv` 改为 `folo:302`，增加收藏后整行不变；旧界面的断言不变       |
| `unifiedWiki.ts`、`unified-wiki.spec.ts`、`unified-trial-guard.spec.ts` 中系统对话框的文字                                            | M4-4（协调者批准）：由英文改为中文，操作和写入的断言不变                                                                                 |
| `unified-discover.spec.ts`、`PaperInfo`、`LibraryPage`、`UnifiedApp.shell` 的测试                                                     | M4-6（协调者清单）：来源名“Huggingface”改为“Hugging Face”；没有选择知识库时，“读不到知识库”改为“还没有选择知识库”                        |
| `unified-connections.spec.ts`、`ReadingSettings.test.tsx`                                                                             | M4-6（协调者清单）：“高级：子文件夹”改用按钮打开；环境变量的说明只出现一次                                                               |
| `help.test.tsx`                                                                                                                       | M4-6（协调者清单）：联网说明改为“刷新一个信息源的内容”，并核对它与连接页一致                                                             |
| `unified-discover.spec.ts`、`DiscoverPage.test.tsx` 中的“使用 Personal Prompt”                                                        | M4-6（Z1）：改为“使用研究背景”，与设置中的名称相同                                                                                       |

### Full verifier

每步合并前 `npm run check` 和 `npm run test:e2e`；M4-0、M4-1、M4-4、M4-5、M4-6 另外运行 `npm run smoke:mcp`。退出码都为 0。运行共用窗口测试前取得锁。全部使用安静方式。

**会显示窗口、必须先与使用者约定时间的检查：** P5、P6、P8，`npm run smoke:appkit`，`npm run smoke:native`，以及 M3 留下的可见检查（VoiceOver、中文输入法、真实菜单和对话框）。按 C7，本地合并先用安静测试，约定时间后补做，失败先修复，再交使用者验收。

### 四个阶段

| 阶段         | 条件                                                                      |
| ------------ | ------------------------------------------------------------------------- |
| 本地合并     | 适用的安静测试通过；规定的审查没有未解决的 Critical、High 或阻塞的 Medium |
| 待可见验证   | M4-6 完成。没有做的人工和可见检查写“待验”，**不算通过**                   |
| 使用者验收   | P5、P6、P8 和两项 smoke 已完成并通过；使用者打开测试包（P7）并接受        |
| 具备切换条件 | 属于 M5-1。下面核对表的每一项都已验收，或使用者同意去除；U4 和 U6 已解决  |

**仍需人工的检查：** 五种大小的图标和 Dock 大小；浅色和深色截图；启动时是否闪烁；真实的钥匙串询问；真实的关闭对话框和注销；VoiceOver；中文输入法；用真实模型服务测试一次连接（由使用者自己输入密钥）。

### Stop condition

6 条样例和全部适用的编号测试通过，达到“使用者验收”。不推送，不切换默认界面。

## 回退

- 默认界面没有改变，去掉测试包即可。每个步骤单独合并，可以单独撤销。没有数据库改动；删除 `unified-ui.json` 后恢复默认外观。
- 图标：恢复 `build/icon.png` 和 README 的一个提交。旧图稿仍在 `assets/brand/`。
- 测试包的数据与已安装应用分开，删除它不影响原有数据。

## 要更新的文档

- **随步骤：** `UNIFIED_UI_SPEC.md`（设置、图表、主题）、`DESIGN.md`（偏好文件、测试包）、`SECURITY.md` 和 `PRIVACY.md`（密钥输入、偏好文件、测试包的数据）、`LOCAL_UPDATE.md`（测试包的生成和删除）、`AGENT_SETUP.md`（只加指向帮助的说明）、`docs/brand/icon-v7/`、README 图标。
- **M4-6：** `M4_REPORT.md`、`GOALS.md`、`task_plan.md`、`PRODUCT.md`。
- **M5-1 再改：** `USER_GUIDE.md` 的主体和 README 截图，因为默认界面那时才改变。

## 切换前核对表

依据为 M1 至 M3 的报告和对 `U/` 的代码搜索，没有逐项重新测试。M4-6 必须在测试包或 E2E 中逐项操作一次，并在报告中写结果。

**方案第 3.3 节：**

| 差距                                                                                                | 状态                         |
| --------------------------------------------------------------------------------------------------- | ---------------------------- |
| 时间范围和最新优先；知识库状态和筛选；菜单命令；本地搜索范围、准确记录和返回；Inbox；右键提升；分享 | 已完成（M2，搜索在 M3 扩展） |
| 知识库文件夹设置和诊断                                                                              | M4-2                         |
| 信息源按展示分组筛选                                                                                | M4-2（可以指定一组）         |
| 80% 至 150% 缩放并记住                                                                              | M4-4                         |
| 按系统区域显示日期                                                                                  | M4-0（第 7 节，C1）          |
| 密钥输入隔离                                                                                        | M4-3                         |

**方案第 4.1 节：**

| 功能                                                                                                                                                                                                                                                    | 状态                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 旧 Daily Papers 并入今日；Reader 日报和周报；两个旧按钮由导航替代；检索问题、来源选择、进度、最近检索；技术速览、笔记、公式、表格；研究关联；摘记；专注阅读、打开原文；待读；收藏合并和分页；分析记录；不感兴趣和恢复；撤销；项目；已读和未读；顶栏搜索 | 已完成（M1 至 M3）                    |
| AI 分析                                                                                                                                                                                                                                                 | 已完成（M2）；默认方式在 M4-3         |
| 每日数量和逐日数值                                                                                                                                                                                                                                      | M4-1；逐日分析和历史数据在表格中      |
| 默认信息源                                                                                                                                                                                                                                              | 本次选择已完成（M2）；默认开关在 M4-2 |
| 研究背景、本机 Codex 和 Claude                                                                                                                                                                                                                          | M4-3                                  |
| 报告文件夹、日报和周报开关、笔记关联                                                                                                                                                                                                                    | 首次设置已完成（M1）；完整设置在 M4-2 |
| Obsidian 开关、MCP                                                                                                                                                                                                                                      | M4-2；MCP 只有说明（J3）              |

**方案第 4.2 节：**

| 功能                                                                                                                                                                       | 状态                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 提升；Inbox；Obsidian、分享、纯文本和格式；收录状态和重新检查；完整日报和周报                                                                                              | 已完成（M1 至 M3）；对话框中文在 M4-4 |
| 检索计划和出处；来源失败；时间、类型、排序；取消；重试未完成；重新编辑问题；摘记分类；周报到日报再返回；阅读出处；有较新版本；过期和旧格式分析；快捷键；菜单命令；右键菜单 | 已完成（M1 至 M3）                    |
| 来源状态、近 30 天、单个刷新；查找、只看失败                                                                                                                               | M4-2；刷新的写入在 M4-1               |
| 来源网站、登记依据、等级和方向的文字；条目摘要和日期依据；“没有匹配”与“没有内容”                                                                                           | M4-2（S1、S3）                        |
| 旧 Today 总数和逐日数量；七天以外和逐日数值；全部时间的去重论文数                                                                                                          | M4-1（T1、T2）                        |
| 模型服务、密钥、测试、清除；知识库文件夹和诊断                                                                                                                             | M4-3；M4-2                            |
| 缩放；帮助                                                                                                                                                                 | M4-4                                  |
| MCP 三个工具；旧兴趣档案和旧 Today 刷新                                                                                                                                    | M5                                    |

**方案第 4.3 节：** 五组和“文章”筛选已定，待读在 M3 完成，外观在 M4-0，费用只写提示。

**切换前需要使用者同意去除**（在使用者试用测试包时一并询问）：

| 编号 | 内容                                                     | 理由                                                |
| ---- | -------------------------------------------------------- | --------------------------------------------------- |
| X1   | 按等级和研究方向**筛选**信息源。等级和方向仍在展开后显示 | 22 个来源用查找、分组和“只看失败”可以找到，减少控件 |

**没有归属，或者需要在切换前另作决定：**

| 编号 | 内容                                                                                           | 建议                                                       |
| ---- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| U1   | GitHub 来源的单独刷新。旧界面已经停用，只有底层接口仍依赖旧兴趣档案                            | M5 只决定是否删除底层能力                                  |
| U3   | 旧 Data Analytics 按时间列出最近 50 次分析                                                     | 由资料库“已分析”和详情中的分析历史代替；使用者试用时确认   |
| U4   | 用使用者数据库的副本检查迁移、耗时和旧程序读取（M3 留下）                                      | M5-1 之前必须由使用者决定                                  |
| U5   | M3 没有做的完整差异审查和可见检查                                                              | 差异审查并入 M4-6 之后的合并审查；可见检查与 J6 同一时间做 |
| U6   | 切换后，已安装的应用要从旧身份的数据目录打开资料库。测试包使用另一身份，因此**不能证明这一步** | M5-1 契约单独写升级检查                                    |

## 需要的裁定

### 使用者（2026-12-30 决定 J1 至 J5，全部选 A）

| 编号 | 问题                      | 决定                                                               |
| ---- | ------------------------- | ------------------------------------------------------------------ |
| J1   | 是否增加另外两种分析      | 不加。现在只有摘要，两者都不可靠                                   |
| J2   | 关闭时有未保存的内容      | 先提醒，避免丢失摘记                                               |
| J3   | “连接”中的 MCP            | 只有说明，没有开关。开关不能阻止其他程序直接读数据库               |
| J4   | 测试包中的数据            | 从空白开始，真实功能，不写入知识库。可以选择真实的报告文件夹，只读 |
| J5   | Demo 中的“不使用模型”选项 | 不提供。新检索需要模型生成计划；重试沿用已有计划，不再调用         |
| J6   | 显示窗口的检查            | **待约时间。** M4-6 之后一次做完，包括 M3 留下的可见检查           |

**协调者（C1 至 C7，2026-12-30 全部批准）：** C1 日期文字固定为中文，时区和小时制跟随系统。C2 只测试已保存的连接设置。C3 展开来源不联网。C4 README 截图在 M5-1 替换。C5 用 P5 代替方案中的 `smoke:credentials`。C6 新图标也用于下一个默认包。C7 `smoke:appkit` 在约定时间补做。

## 与 Demo 的差异和其他风险

- 已在正文说明原因的不重复。Demo 的“研究关联”开关没有对应的设置，关联始终显示，因此不提供。Demo 的来源分组为 7 类，沿用 5 组。Demo 的研究背景说明写“用于排序和分析”，与实际行为不符，已改正。
- 现有接口只抛出英文异常，不能区分是否已提交，因此“结果未知”会比实际需要的更常出现；重新读取后显示的是真实值。
- 测试包使用真实网络和真实模型。费用只在用户操作后产生，自动检查一律使用替代服务。

## Acceptance-change log

| Date       | Contract change                                                                                                                                                                                                                                                                                     | Evidence/reason                                     | Reviewer                                             |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------- |
| 2026-12-30 | 草案（`ba87d99`）                                                                                                                                                                                                                                                                                   | 方案 M4、M3 报告和代码核对                          | 第 1 轮：`CHANGES_REQUESTED`，8 High、8 Medium       |
| 2026-12-30 | **H1、H2：** 测试包任何不符都拒绝，不退回默认路线；检查在业务读写之前；临时目录只替换目录条件；正常目录禁止 fixture；只有测试包有单实例锁；默认包不变（第 12 节，P1、P4、P5）                                                                                                                       | 第 1 轮审查；协调者裁定                             | 第 2 轮：`CHANGES_REQUESTED`，4 High、5 Medium       |
| 2026-12-30 | **H3：** “未选择知识库”、“清除选择”、一次注入的 `wikiPolicy`、主进程入口禁写（第 6、11、12 节，P9、N1）                                                                                                                                                                                             | 同上                                                | 第 2 轮：`CHANGES_REQUESTED`，4 High、5 Medium       |
| 2026-12-30 | **H4、M1：** 地址和普通字段的拒绝规则，网关一处检查，8 个字符的边界，统一窗口拒绝三个旧接口；K1 至 K8 以完整值和假密文为准（第 9 节）                                                                                                                                                               | 同上                                                | 第 2 轮：`CHANGES_REQUESTED`，4 High、5 Medium       |
| 2026-12-30 | **H5、M2：** 增加“结果未知”，只有确认没有提交才写“没有保存”；密钥结果未知时的处理；按保存对象互斥（通用写入规则，第 5、11 节，K2、B1、S4、A2、R1）                                                                                                                                                  | 同上                                                | 第 2 轮：`CHANGES_REQUESTED`，4 High、5 Medium       |
| 2026-12-30 | **H6、H7：** 关闭时询问一次最新状态，三个布尔值，合计 2 秒；关闭和退出共用一个决定；任务失效；20 秒总上限（第 10 节，Q1、Q3）                                                                                                                                                                       | 同上                                                | 第 2 轮：`CHANGES_REQUESTED`，4 High、5 Medium       |
| 2026-12-30 | **H8：** 单源刷新不改变已收藏或已有分析的记录，由 M4-1 负责；写明检索不覆盖收藏的证据（第 3 节，S5）                                                                                                                                                                                                | 同上；代码核对                                      | 第 2 轮：`CHANGES_REQUESTED`，4 High、5 Medium       |
| 2026-12-30 | **M3、M4、M5：** 计数定义；分组筛选、两种“没有”、来源网站、依据、条目摘要、去重论文数、历史逐日数量；X1 待使用者同意；重新启用和继承；Obsidian 开关的原含义（第 1、3、4、6 节，T1、T2、S1、S3、R1、N1）                                                                                             | 同上                                                | 第 2 轮：`CHANGES_REQUESTED`，4 High、5 Medium       |
| 2026-12-30 | **M6、M7、M8：** 占位模块和签名、归属表；J1 的事实更正；四个阶段，第三轮仍有 Critical 或 High 时停止并报告使用者（第 11、13 节，分工，Frozen Acceptance Contract）                                                                                                                                  | 同上                                                | 第 2 轮：`CHANGES_REQUESTED`，4 High、5 Medium       |
| 2026-12-30 | **删除的规则：** 全接口无差别扫描、关闭提醒的精确写入数量、超过 300 毫秒时的指定解法                                                                                                                                                                                                                | 第 1 轮审查“可删规则”；协调者同意                   | 第 2 轮：`CHANGES_REQUESTED`，4 High、5 Medium       |
| 2026-12-30 | **复审 R1：** 从调用服务的 `confirm` 之前登记提升和 Inbox，直到清理完成；它们不受 20 秒限制，全部结束才关库退出（第 10 节，Q3、Q4）。取代上一轮“到时强制结束”                                                                                                                                       | 第 2 轮审查；协调者裁定                             | 第 3 轮：`APPROVED`                                  |
| 2026-12-30 | **复审 R2：** 每个窗口一个 `stillWanted()`，在进入写事务之前检查；写明由 M4-0 接线的路径（第 10 节，Q4）                                                                                                                                                                                            | 同上                                                | 第 3 轮：`APPROVED`                                  |
| 2026-12-30 | **复审 R3：** 三个测试身份信号，任何一个成立都做完整检查；包标识不依赖 `extraMetadata`（第 12 节，P4）                                                                                                                                                                                              | 同上                                                | 第 3 轮：`APPROVED`                                  |
| 2026-12-30 | **复审 R4：** 命中密钥的字段清空并重填；页面和主进程共用 `fieldsWithKey`（第 9 节第 4 条，第 11 节，K2、K7）                                                                                                                                                                                        | 同上                                                | 第 3 轮：`APPROVED`                                  |
| 2026-12-30 | **复审 R5：** 只有提交新密钥、用户选择继续使用，或清除成功，才解除密钥结果未知（第 5 节，B1）                                                                                                                                                                                                       | 同上                                                | 第 3 轮：`APPROVED`                                  |
| 2026-12-30 | **复审 R6：** `WikiDiagnostics` 的 `defaultPath` 可以为空；已保存但诊断失败为 `unchecked`，不再算结果未知（通用写入规则，第 6、11 节，N1、P9）                                                                                                                                                      | 同上                                                | 第 3 轮：`APPROVED`                                  |
| 2026-12-30 | **复审 R7：** `tabs.ts` 和发现页的两个文件归 M4-0；受保护刷新的占位拒绝；M4-0 之后任意顺序合并（第 3、11 节，分工，A2、S3）                                                                                                                                                                         | 同上                                                | 第 3 轮：`APPROVED`                                  |
| 2026-12-30 | **复审 R8：** 从询问到返回，菜单命令、页面快捷键和右键菜单都不执行（第 10 节，Q1）                                                                                                                                                                                                                  | 同上                                                | 第 3 轮：`APPROVED`                                  |
| 2026-12-30 | **复审 R9：** 只改真正关闭窗口的用例；核对代码后是三个，N2 也关闭窗口并断言没有询问；M4-0 的入口断言不依赖占位文字；Z1 核对占位文字已不存在（Frozen Acceptance Contract）                                                                                                                           | 同上                                                | 第 3 轮：`APPROVED`                                  |
| 2026-12-30 | **复审 通读：** 为前后一致作的修正：`UiEnvironment.mode` 能区分试用；旧密钥接口的拒绝及其旧断言归 M4-0；收尾期间不打开新窗口；离开后迟到的系统确认不写收据；安静测试对关闭提醒有默认回答；`stillWanted` 取代 M3 第 9.8 节的一句（第 10、11 节，分工，旧断言表）                                     | 作者第 3 轮前通读                                   | 第 3 轮：`APPROVED`                                  |
| 2026-12-30 | **冻结。** 第 3 轮没有 Critical、High、Medium 或 Low。报告“实现时注意”的 4 条记入 P4、Q1、Q3 和 Q4，不改变规则                                                                                                                                                                                      | 第 3 轮审查报告                                     | 协调者批准                                           |
| 2026-12-30 | **J1 至 J5 已决定，全部选 A。** 去掉“待定”和只适用于其他选项的条文：J2 的“保持现状”，J4 的 B 和 C，按决定调整测试的说明。J6 仍须约时间。规则和验收编号不变                                                                                                                                          | 使用者的决定，由协调者转达                          | 不需要：冻结的条文本来按 A 编写                      |
| 2026-12-30 | **M4-0 审查 R10：** 占位的回答只由显式注入占位的单元测试检查，不在每步必跑的 E2E 中检查。A2 的密钥用例不再调用 `saveProvider`，窗口中的正式断言由 M4-3 接手。A2 的“单独刷新一个来源”由 M4-1 改写，来源改为 `folo:302`（A2、K2、S5）                                                                 | M4-0 第 1 轮审查 R10                                | 协调者批准                                           |
| 2026-12-30 | **M4-0 审查 R2、R9：** 统一界面的主进程入口也拒绝旧的“全部刷新”，因为它不经过单源刷新的保护，试用保留原来的拒绝文字；第 5 节写明本次任务、下次操作和默认方式的关系（第 5、10 节，A2）                                                                                                               | M4-0 第 1 轮审查 R2、R9                             | 协调者裁定                                           |
| 2026-12-30 | **M4-0 审查 R1：** 桌面测试的主进程拒绝所有没有替身的网络请求，错误只写主机名（A2）                                                                                                                                                                                                                 | M4-0 第 1 轮审查 R1                                 | 协调者裁定                                           |
| 2026-12-30 | **M4-0 第 2 轮审查 R2-a：** 统一界面的主进程入口拒绝旧的 `saveDiscoverResult`，不写入任何内容；它会用较早的检索替换收藏的内容，并使分析过期。旧界面不变。用它播种的 E2E 改用资料库的收藏接口；C10 的“来源改变”改由用户的“更新收藏”产生。断言不变（第 10 节，C10）                                   | M4-0 第 2 轮审查 R2-a                               | 协调者裁定                                           |
| 2026-12-30 | **M4-0 第 2 轮审查 R1-a：** `THERSS_E2E_FIXTURES=1` 时，只要存在 `ELECTRON_RENDERER_URL`，就在打开数据库和窗口之前退出，错误只写主机名；测试的会话允许本机 `file:` 协议，拒绝网络请求；测试启动器清除这个变量。非测试的开发启动不变（A2）                                                           | M4-0 第 2 轮审查 R1-a                               | 协调者裁定                                           |
| 2026-12-30 | **M4-0 第 2 轮审查 R7-a：** 静默重取列表期间打开的论文有自己的读取。旧列表失败或返回同一版时，这篇论文和屏上的列表都保留，不再读取一次；返回另一版时仍按原规则处理（第 5 节）                                                                                                                       | M4-0 第 2 轮审查 R7-a                               | 协调者裁定                                           |
| 2026-12-30 | **完整 E2E 只在 M4-6 运行：** 各步骤合并前运行 `npm run check` 和相关窗口用例；完整 `npm run test:e2e` 在 M4-6 合并后统一运行，直到退出码为 0。取代 Full verifier 第一句中各步骤的完整 E2E                                                                                                          | 各分支共用一把窗口锁；M4-1 的完整运行受电脑睡眠影响 | 协调者决定                                           |
| 2026-12-30 | **M4-0 第 3 轮审查 LOW：** 上面 R1-a 一行的“只放行应用自己的 `file:` 页面”改为“允许本机 `file:` 协议，拒绝网络请求”，与代码相同。旧写入方法表补列 `readReaderReport`（写入日报索引），表在 `M4_REPORT.md`                                                                                           | M4-0 第 3 轮审查                                    | 协调者批准                                           |
| 2026-12-30 | **旧断言和归属的补充：** “改变的旧断言”增加六行。M4-4 另外修改 `src/main/{index,unifiedRuntime}.ts`、`src/main/twoWindows.testSupport.ts`、`U/main.tsx`，新增 `U/styles/help.css`、`U/commands/followLeaving.ts`、`e2e/support/unifiedClosing.ts` 和两个测试                                        | M4-1、M4-4 报告                                     | 协调者批准                                           |
| 2026-12-30 | **M4-6 的统一：** 来源名和分组名各只有一处（`U/copy/sourceNames.ts`）；`Switch` 移到共用组件；选择框的箭头改用自己的图标；设置的标题与内容左对齐；没有选择知识库时单独说明。测试用变量 `THERSS_E2E_FAILED_SOURCE` 只在 `THERSS_E2E_FIXTURES=1` 时读取                                               | 协调者清单；S5、F1 的窗口用例                       | 协调者决定                                           |
| 2026-12-31 | **合并审查 B（界面）：** 保存回执丢失后，只有重读到的目录等于用户按下时看到的目录才跟随；确认停用报告或关闭日报后清除日报期次；更换知识库时隐藏旧行，保留位置和阅读区；报告凭据失效时，锁定所有依赖它的写入；关闭判断逐个记录没有答复的更新。验收编号不变，Z1、F1 和链接用例加强                    | 合并审查 B 三轮                                     | 协调者裁定；`030d739` 由协调者核对                   |
| 2026-12-31 | **合并审查 A（数据）：** “更新收藏”改用更严格的比较规则，**由使用者批准**；插入新条目时 `last_seen_at` 不晚于插入时刻，**由协调者批准**。文字在 M3 契约第 6.4、9.5 节。单源刷新保存取得时间；“已收录”的扫描核对当前选择和窗口（第 3、6、10 节）。默认界面共用比较规则，所以它的“更新收藏”提示也改变 | 合并审查 A 四轮                                     | 使用者批准比较规则；协调者批准其余，并核对 `872bda8` |

## Independent Review 和 Evidence Closeout

契约的三轮审查已完成，由协调者批准冻结。M4-6 写 `M4_REPORT.md`：提交、命令和退出码、每个编号的结果、截图、切换前核对表的逐项结果，以及没有核实的内容。
