# M2 契约：周报、统一详情、发现、搜索和写入知识库

> 本文中的提交号来自合并前的本地历史，公开仓库中没有这些提交。

- 状态：第 3 轮复核按所列文字修改后通过；T2 已写入，T1 部分采纳，其余风险由协调者接受（见第 10.2 节）。契约冻结。M2-0 合并后（`5c5b174`）已核对并更新第 2.4、10.1、10.2 节和分工表。此后由协调者批准的变更见变更记录。三个产品问题已由协调者在 2026-12-27 决定，见第 6.2、6.6 和 5.4 节。
- 日期：2026-12-27。编写角色：`technical-pm`。实现角色见“分工和合并顺序”。复审角色：`qa-security-reviewer`（只读）。
- 依据：使用者定稿的 Demo（SHA-256 以 `9c5765eb` 开头，2026-12-27 已逐页打开核对）、[已批准方案](PLAN_DRAFT.md) 第 4.2 节和第 9 节 M2、[界面规格](../../UNIFIED_UI_SPEC.md)、[ADR 0014](../../decisions/0014-single-web-interface.md)、[ADR 0015](../../decisions/0015-library-identity-and-merge.md)、[M1 契约](M1_CONTRACT.md)。
- 冲突处理：外观数值以界面规格为准，行为、文字和范围以本文为准。两者冲突时，先停下受影响的部分，由 `technical-pm` 修订。
- 没有写到的行为沿用 M1 契约。文中的代码行号对应提交 `f2e891e`；归属规则第 7 条的行号已在 `5c5b174` 核对，没有变化。

## Feature Intake

- **User outcome:** 使用者在一个窗口中读周报、提出问题、查看结果、写摘记、运行分析，并把选定的内容写入知识库。
- **Observed problem/evidence:** 新界面现在只有“今日”和阅读。其余功能要回到旧界面（`UnifiedApp.tsx` 的说明页）。
- **Product fit and relevant non-goal:** 符合用户主动发起的检索和本机优先的阅读。不自动检索，不自动分析，不自动写入知识库。
- **Alternatives considered, including no change:** 把旧 web 页面嵌入新界面。未采用，因为旧样式、旧状态和英文文字会一起进入。
- **Cost:** 一组新页面、三个小接口、一个新菜单文件和一套试用模拟数据。不新增运行时依赖。检索、分析和提升仍由用户点击后调用外部模型。
- **Boundary changes:** IPC 增加三个接口。来源错误在保存和读取时隐藏凭据。SQLite 只增加查询，不改结构。内容安全策略、网络来源和打包清单不变。
- **Kill criterion:** 如果不改数据库结构就无法完成六项验收，停止并回到契约修订。
- **Decision:** proceed。

## Capability Contract

### Objective 和 Goals

1. 周报可以完整阅读，可以打开来源日报，并回到原来的位置。
2. 论文详情的“关联”“摘记”“分析”和“更多”都能使用；不能使用时写明原因。
3. 发现页可以检索、取消、只重试未完成的来源、筛选，并查看检索详情。
4. 顶栏只有一个搜索框。它能在应用内打开准确的本机记录。
5. 写入知识库前显示预览和系统确认。取消后不写入知识库。
6. 使用者能在隔离试用中走完以上流程，不联网，也不使用自己的密钥。

### Non-goals

- 待读、不感兴趣（未收藏的论文）、项目操作、收藏合并和共用论文身份（M3）。
- 搜索日报论文、摘记和项目（M3）。检索论文的摘记（M3）。
- 设置、统计和资料库页面；Personal Prompt、默认来源和默认执行方式的设置（M3、M4）。
- 系统对话框和旧菜单的中文化（M4-3）。默认界面切换（M5）。
- Demo 中的另外两种分析内容（由使用者在 M4 决定）。
- 改变检索排序、计划、分析提示词、知识库写入规则或数据库结构。
- 修改旧界面的外观、文字或行为。公式组件已由 M2-0 完成，本文只规定在哪里使用。

### 1. 页面、位置和返回

**页面保留。** 第一次打开后，“今日”“周报”“发现”留在页面树中。离开时加 `hidden` 和 `inert`，不卸载，因此请求、草稿和筛选不会丢失。

- 隐藏前记录列表和阅读区的滚动位置，显示后恢复。不能依赖浏览器自动恢复。
- 只有当前页面响应键盘。`TodayPage.tsx` 现有的 Esc 监听必须增加这个条件。
- 从导航、⌘1–5 或菜单换页时，关闭原页面的论文，退出专注阅读。
- 多个阅读区同时在页面树中，因此目录锚点和标签面板的 ID 加实例前缀，目录只在自己的阅读区内查找标题。
- 其他尚未完成的页面仍显示 M1 的说明页。

**返回目标。** 应用最多保存一个返回目标，不做多级历史。只有下面两种跳转会设置它。

| 来自                         | 去往                   | 返回按钮                                           | 返回后恢复                                                             |
| ---------------------------- | ---------------------- | -------------------------------------------------- | ---------------------------------------------------------------------- |
| 周报条目或阅读区中的来源日期 | “今日”的那一期和该论文 | “返回周报”：阅读区工具栏最左；没有论文时在列表上方 | 期次、论文、标签、列表和阅读区滚动、触发跳转的控件的焦点               |
| 一条本机记录                 | 记录页                 | “返回”：阅读区工具栏最左                           | 原页面、论文、标签、滚动。来自搜索时另有文字、范围和结果，焦点在搜索框 |

- **替换。** 新的跳转用当前位置替换旧目标，旧目标不再恢复。
- 记录页中再打开另一条记录时，保留进入记录页之前的位置，因此“返回”总是离开记录页。
- **作废。** 用户从导航去别的页面，或在“今日”改选日期后，返回目标作废，按钮消失。在来源日报中打开另一篇论文，不作废。
- **返回时** 先作废跳转产生的、还没有完成的读取。它们的迟到回复不改变任何页面。
- 返回目标记录产生时的来源和代次。返回时已不相同，就打开周报页的当前内容，不恢复旧内容。
- 触发控件已不存在时，焦点回到页面标题。
- **返回时的搜索（2026-12-28 批准，完整审查 R1）。** 首次进入记录页时，保存搜索文字、范围和选中行。记录之间跳转不覆盖它。“返回”恢复这一组，弹层保持关闭，再次聚焦时只重做本机查询。用户换页，或来源已不是离开时的来源，就丢弃它。

**Esc 的顺序。** 每次只关闭一层：对话框、菜单或搜索弹层、摘记编辑、专注阅读、阅读区或记录页。中文输入法组字时不响应。焦点在搜索区内的任何控件上时，包括范围按钮和“重试”，Esc 只关闭弹层，不结束摘记编辑（2026-12-28 批准，完整审查 N1）。摘记编辑中的 Esc 见第 5.2 节。写入知识库期间对话框不响应 Esc。

**焦点。** 沿用 M1。新增：对话框打开时焦点在标题，关闭后回到打开它的控件；该控件已不存在时回到页面标题。

### 2. 共用规则：请求、写入和消息

1. 每个控制器都不含 React，沿用 `today/todayController.ts` 的方式：`subscribe`、`getSnapshot`、递增编号。只有编号仍是当前值的回复才改变界面，结果只写回它自己的对象。
2. 检索、分析、准备、确认和保存摘记的按钮在进行时停用或改为“取消”，重复点击不产生第二次提交。日报和周报的收藏、已读沿用 M1：写入在途时仍可改选，以最后一次为准。
3. 写入失败：保留用户的文字和选择，显示“没有保存。请重试。”。不显示主进程的英文原文。只有“检索详情”“技术详情”、周报的“查看原因”和知识库的不能写入原因可以按纯文本显示原文。
4. 消息条只有一个，由 `UnifiedApp` 显示，可以有一个操作。新消息替换旧消息。需要长期保留的恢复入口放在页面中。
5. 来自来源、模型、工具和知识库的文字都是不可信内容，只按纯文本、现有 `SafeMarkdownBlocks` 或第 2.4 节的 `FormulaText` 显示。
6. 本机产生的时间（检索、分析、摘记）按本机时区显示日期。论文发布日期和报告日期按来源给出的日期显示。

#### 2.1 日报来源：只有一处提交

现有控制器启动时先执行 `syncScope(null)`，再写回自己的来源（`todayController.ts:271-303`），这会清空阅读记录并增加代次（`reportReaderMutationStore.ts:163-175`）。两个控制器各自执行时，会丢掉另一页的写入结果。因此：

- 新模块 `ReaderSource` 是唯一调用 `getReaderConfig`、`saveReaderSettings`、`confirmReaderRoot` 和 `store.syncScope` 的地方。日报和周报控制器只订阅它。
- 配置请求带递增编号，只有最后一次的回复可以提交。来源没有改变时，不清空阅读记录，不增加代次。读取失败时，页面按 M1 显示，但不清空 store。
- 保存设置时，先读取最新配置，只合并本次改变的字段，再整份保存。保存依次进行。
- 任何保存都会使主进程放弃在途的报告读取（`readerService.ts:479`）。保存结束后，两页各自重发仍需要的读取。
- 首次打开周报、开关日报或周报、在一页点击“重试”，都不影响另一页的可用性和写入。
- **日报开关影响周报内容。** 日报关闭时，周报不能引用日报，识别出的论文、笔记和来源日期可能不同（`readerService.ts:374-376`、`reportReaderResearchLog.ts:665-701`）。因此 `daily` 改变时，作废周报的在途回复，重新读取当前这一期。读取期间保留旧内容，停用来源日期按钮。打开的论文仍在新结果中就保留，否则关闭并提示“这篇论文已不在这一期中”。这种重新读取不触发自动已读。
- 来源真的改变时，代次加一，两页一起按 M1 的“来源改变”处理。来源换走再换回，代次也不相同。

#### 2.2 阅读记录的写入：只有一条通道

新模块 `ReaderWrites` 供日报、周报和摘记共用，替代每个控制器自己的 `StateWriteQueue`。

- 每个来源最多一个写入在途。等待的意图、可见标记、未确认的字段和失败后的重读都只有一份。两页对同一篇的操作按点击顺序合并。
- 每个意图带产生时的来源、代次和论文编号。入队和发送前都核对，不相同就作废。
- 失败后执行一次“配置重查”和一次状态重读，结果通知两页；重读结束前不发送其他写入。其余步骤沿用 M1 第 6 节。
- 直接调用 `updateReaderState`，不用 `store.mutateState`，后者在冲突时会自己再读一次（`reportReaderMutationStore.ts:318-334`）。成功的回复用 `beginStateRead` 和 `applyLoadedState` 写入 store。旧 store 文件不改。
- **冲突只有两种精确形式**：`Reader state changed. Reload it before you save again.`，或在它前面加上 `Error invoking remote method 'reader:update-state': Error: `（与 `reportReaderMutationStore.ts:47-66` 相同）。其他错误，包括来源和校验错误，都是“失败”，按上一条重查。

#### 2.3 撤销

- 全应用只保留一个撤销动作，消息条的“撤销”和 ⌘Z 共用它，只能执行一次。新操作替换旧动作。保存到数据库的操作只有写入成功才登记；替换问题在替换完成时登记。
- 动作作废后，消息条的“撤销”随之消失，之后不恢复。
- 写入其实已经保存、但返回失败时，再次点击同一操作不提供撤销。

| 动作                   | 作废条件                                                                                            |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| 日报、周报的标记和摘记 | 来源或代次与产生时不同，换回原来源也不恢复。提示“来源已更换，不能撤销。”                            |
| 条目的收藏、不感兴趣   | 对同一条目的任何带 `sessionId` 的调用即将发出。这次调用失败或取消也不恢复，因为它可能已经改写了内容 |
| 发现页替换问题         | 替换之后用户又输入过，即草稿的修订号已改变                                                          |

- 条目的撤销也由 `Triage` 执行，使用第 4.1 节的同一把锁。条目正被占用时不执行，提示“正在处理这条内容。请稍候。”，动作保留。

#### 2.4 公式

M2-0 的公式组件已可用（`5c5b174`）。识别、限制和复制的规则见界面规格，各步骤只调用，不改。

| 位置                       | 是否排版 | 做法                                                                                         |
| -------------------------- | -------- | -------------------------------------------------------------------------------------------- |
| 完整周报                   | 是       | `ReportPane` 已经接入，M2-1 直接使用                                                         |
| 周报论文的理由和笔记       | 是       | `PaperPane` 已经接入，与今日相同                                                             |
| 分析正文                   | 是       | `SafeMarkdownBlocks` 加 `useFormulaRenderer(正文)`。每条分析是单独的组件，各有自己的数量限制 |
| 已保存的摘记               | 是       | `FormulaText`。除公式外逐字显示，保留换行；`#`、`*`、列表和链接不按 Markdown 解释            |
| 本机条目的摘要或简介       | 是       | `FormulaText`，原因与摘记相同                                                                |
| 摘记输入框、“查看纯文本”   | 否       | 用户编辑和复制的必须是保存的原文                                                             |
| 标题、关联卡片、计划、错误 | 否       | 标题同时用作按钮名称和搜索文字，与 M1 相同；计划和错误是诊断文字，必须与原文一致             |

摘记不用 `SafeMarkdownBlocks`：摘记是用户写的纯文本，旧界面也逐字显示（`ReportReaderNotesTab.tsx:180`），按 Markdown 解释会改变文字和换行。

`FormulaText` 由 M2-B 建立，只组合已有的函数：用 `findCodeSpans` 和 `findInlineMath`（`src/shared/readerMath.ts`）找到公式，用 `useFormulaRenderer` 绘制，以公式的起始位置作为 `place`。绘制函数返回 `null` 时显示原文，包括分隔符。这些函数只识别同一行内的公式，因此跨行的 `$$` 公式在摘记和摘要中按原文显示；另写一套跨行规则会与正文不一致。

**已接受的限制（D3，协调者，2026-12-27）。** 用 `SafeMarkdownBlocks` 显示的正文中，公式以外的星号仍按 Markdown 处理，因此普通文字中成对的星号可能变成强调而不显示。`FormulaText` 不受影响。

### 3. M2-1 周报

**复用：** `readReaderReport({ kind: 'weekly' })`（`src/shared/api.ts:189`）、`createTodayController`、`today/PaperRow.tsx`、`today/SetupPage.tsx`、`paper/PaperPane.tsx`、`paper/ReportPane.tsx`。**缺少：** 周报列表；现有控制器、`todayView.ts`、`paperReply.ts` 和 `SetupPage.tsx` 只按日报判断，由 M2-B 改为按 `kind` 处理。

- 控制器在第一次打开周报时启动。首次使用、更换文件夹和“配置重查”的规则与今日相同。日报和周报共用同一个文件夹，因此首次设置和文件夹问题页写“报告文件夹”，不写“日报文件夹”。周报关闭时显示“周报已关闭”和“打开周报”。日报关闭时周报仍可用，内容按第 2.1 节重新读取。
- 日报关闭时点击来源日期，“今日”显示“日报已关闭”和 M1 的打开按钮，“返回周报”仍可用。
- 标题为覆盖日期：同月“12月14日至20日”，跨月“11月30日至12月6日”，跨年时两端都写年份，只有一天时只写一个日期。没有覆盖日期时写“12月20日周报”。
- 标题右侧是“上一期”“下一期”。最新一期停用“下一期”，最早一期停用“上一期”。有焦点的按钮因此停用时，焦点移到标题。
- **摘要行的三个数。** 记录数为 `selected`，识别数为 `papers` 的数量，可追溯数为其中有 `sourceDate` 的数量。周报的记录数可以与识别数不同（`reportReader.ts:173-191`）。

| 情况                                       | 摘要行                                                          |
| ------------------------------------------ | --------------------------------------------------------------- |
| 识别数大于 0，记录数为 `null` 或等于识别数 | “推荐精读 3 篇”，后接可追溯部分                                 |
| 记录数不等于识别数，识别数大于 0           | “报告记录推荐精读 3 篇，识别出 2 篇”，后接可追溯部分            |
| 记录数大于 0，识别数为 0                   | “报告记录推荐精读 3 篇，没有识别出论文”                         |
| `no-results`，并且报告明确记录为 0         | “推荐精读 0 篇”                                                 |
| 其他识别数为 0 的情况                      | 不写篇数                                                        |
| 可追溯部分：全部、部分、没有               | “，可追溯到对应日报”；“，其中 2 篇可追溯到对应日报”；不写       |
| 可追溯部分：记录数不等于识别数             | 总是写数量，例如“，其中 2 篇可追溯到对应日报”，不写成全部可追溯 |

- 列表按相关度分组：“直接相关”“相邻研究”“弱相关”“未分类”。空组不显示，组内保持接口返回的顺序。没有筛选。
- 行内容：标题、理由、“直接相关 · arXiv 2612.24109 · 来自 12月17日日报”。只有最后一段是按钮。没有 `sourceDate` 时省略这一段。阅读区打开时不显示理由。
- 行操作、已读、收藏、右键菜单和阅读区与今日相同。条目只要有有效的 arXiv 编号就是论文，没有来源日期也可以收藏和标记已读。只有不能对应唯一编号的名称不成为论文。
- “查看完整报告”在阅读区显示完整周报，标题“12月14日至20日 完整周报”。

状态从上到下判断，先满足的先用。`partial` 总在空列表之前。

| 情况                                  | 显示                                                                                                 | 操作                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 读取中                                | “正在读取周报”                                                                                       | 无                                                     |
| `missing`                             | “没有找到周报”和查找过的位置                                                                         | 重新读取                                               |
| `unavailable`                         | “读不到这一期周报”                                                                                   | 重新读取                                               |
| `invalid`                             | “文件读取失败”，不显示其他期次的内容                                                                 | 重新读取                                               |
| `partial`                             | “这一期周报的部分内容没有完整读取或对应。”下面仍显示论文；没有论文时写“没有识别出论文”，不写没有推荐 | “查看原因”：按纯文本显示 `result.detail`；查看完整报告 |
| `no-source`                           | “这一期没有取得资料来源”“这不表示没有相关论文。”                                                     | 查看完整报告                                           |
| `no-results`，报告明确记录为 0        | “这一周没有推荐精读的论文”                                                                           | 查看完整报告                                           |
| `no-results`，记录数大于 0 或没有记录 | “没有识别出论文”                                                                                     | 查看完整报告                                           |
| 打开期间内容改变                      | “这一期周报已更新”                                                                                   | 重新读取                                               |
| 来源日报不存在                        | “今日”显示“没有找到这一期日报”                                                                       | 返回周报                                               |
| 来源日报中没有该论文                  | 先重新读取这一期；仍然没有时，日报正常显示，消息“这篇论文已不在这一期中”                             | 返回周报                                               |

### 4. 统一详情

阅读区的对象有三种：

- **报告论文：** 来自日报或周报，以来源和 arXiv 编号识别。
- **本机条目：** 来自检索结果、收藏或分析记录，以条目编号识别。可以是论文、代码、文章、模型、数据集或帖子。
- **只有分析：** 分析记录的条目已不存在。只读显示这次分析，不能收藏、提升或重新分析。

| 标签 | 报告论文                                 | 本机条目                               |
| ---- | ---------------------------------------- | -------------------------------------- |
| 阅读 | M1 的内容                                | 摘要或简介、匹配原因、默认收起的“出处” |
| 关联 | 可用                                     | 显示原因                               |
| 摘记 | 可用                                     | 显示原因                               |
| 分析 | 编号能对应到本机条目时可用，否则显示原因 | 论文可用；其他类型要先收藏             |

本机条目的“阅读”开头写“下面是来源提供的摘要，不是全文。”（论文）或“下面是来源提供的简介。”（其他）。信息行：“arXiv 2612.24109 · 12月19日 · 已收录到知识库”。来源只给出月份时只写月份（`sourceDate.ts:7-19`），不补日期。

**匹配原因** 由 M2-B 在 `U/copy/reasons.ts` 中转换为中文，认不出的显示原文。相对日期以检索当天为准，写“检索前 9 天发布”；0 天写“检索前 24 小时内发布”或“检索前 24 小时内更新”。来源目录中“Huggingface”的写法留到 M4 统一处理。

**阅读区的焦点。** 首次打开时，阅读区可以取得焦点。之后加载完成、条目已删除或读取失败时，只有焦点还在旧标题上，或因控件卸载而丢失，才移到新标题。焦点在同一阅读区内仍可用的控件上，或用户已把它移到别处时，异步更新不取走焦点。

#### 4.1 已收藏的条目使用收藏中的记录

带 `sessionId` 的分析、提升和采集，会先用那次检索的内容覆盖本机条目，包括已收藏的条目（`windowApplication.ts:279-322`、`discoverSnapshotStore.ts:296-321`）。取消预览也不会恢复。因此条目的收藏、取消收藏、不感兴趣、撤销、分析、提升和采集都经过 `Triage`，每个条目一把锁：

1. 加锁后先调用 `getLocalResearch({ kind: 'saved', itemId })`。它是收藏状态的依据；列表中的星标和收藏列表都不是。打开条目时也先读取它。
2. **已收藏：** 详情显示收藏中的记录，操作**不传 `sessionId`**，分析用 `analyzeItem`。内容与当前检索不同时，信息行写“显示的是收藏中保存的版本”。
3. **未收藏的论文：** 分析用 `analyzeDiscoverResult`，提升传 `sessionId`。
4. **未收藏的非论文：** 不能分析（`discoverSnapshotStore.ts:383-394` 会拒绝）。收藏成功后重新核对，再用 `analyzeItem`。采集传 `sessionId`。
5. **没有 `sessionId`、但在 `discovery_item` 中：** 分析用 `analyzeItem`，提升和采集省略 `sessionId`。未收藏的非论文仍按第 4 条不能分析。
6. **核对失败：** 不执行，提示“无法确认本机记录。请重试。”。打开条目时核对失败，仍显示那次检索的内容，停用上述操作，并提供“重试”。
7. 收藏时发现已经收藏，只更新星标，不调用 `saveDiscoverResult`。撤销“取消收藏”用 `setTriageState(itemId, 'saved')`，不从旧检索重新保存。
8. 带 `sessionId` 的调用（包括 `saveDiscoverResult`）发出前，先按第 2.3 节作废该条目的旧撤销。调用发出后解锁：主进程收到后立即改写条目，后来的操作排在它之后。
9. 这种调用不论成功还是失败，结束后都重新读取该条目的详情和分析标记，因为内容可能已经改写。

主进程不改，旧界面的行为不变；MCP 以只读方式打开数据库（`src/mcp/stdio.ts:17`）。**剩余的现有行为：** 没有收藏的条目仍会更新为当次检索的内容，较早的分析可能显示“已过期”。两个 TheRSS 进程同时使用同一数据库不在 M2 范围内。

#### 4.2 从报告论文找到本机条目

`LocalPapers`（M2-B）供“分析”标签和两种菜单共用。第一次需要时才查询，结果按编号缓存。

- 报告接口已经去掉版本号（`reportReader.ts:79`），因此报告论文总是取本机**版本号最大**的条目，并显示实际的编号、版本和标题，例如“使用本机记录 arXiv 2612.24109v2：<标题>”。编号带版本时只匹配该版本。
- 版本按数字比较，v10 大于 v2。没有版本号的条目排在最后。仍有两个候选时为“无法确定”，停用并写原因。
- 带版本的编号只来自 `LocalPaperLookup.externalId`、检索结果的 `externalId`，或本机条目的 `https://arxiv.org/abs/<编号>` 地址。都没有时不显示版本，不从标题推测。
- 等待、没有、无法确定、失败是四种状态，不能互相代替。
- 收藏、检索、重试、分析或提升结束后，缓存全部作废。作废之前发出的查询，回复丢弃。

#### 4.3 不可用时的原文

| 位置                       | 文字                                                                                    | 操作                                 |
| -------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------ |
| 关联，本机条目             | “检索和收藏的论文还没有关联记录。日报和周报中的论文可以查看关联。”                      | 无                                   |
| 摘记，本机条目             | “检索和收藏的论文暂时不能写摘记，将在后续版本提供。日报和周报中的论文可以写摘记。”      | 无                                   |
| 分析，报告论文没有对应条目 | “没有在本机检索记录中找到这篇论文，因此不能分析。可以先到发现页检索它。”                | “去发现”：把标题填入问题，不自动检索 |
| 分析，对应关系正在查询     | “正在查找本机检索记录”                                                                  | 停用“开始分析”                       |
| 分析，对应关系查询失败     | “暂时无法确认这篇论文是否有本机检索记录。”                                              | “重试”                               |
| 分析，对应关系无法确定     | “本机有多条记录对应这篇论文，无法确定使用哪一条。”                                      | 停用“开始分析”                       |
| 分析，未收藏的非论文条目   | “代码、文章等内容要先收藏，才能分析。”                                                  | “收藏”                               |
| 分析，执行方式不可用       | “<方式>现在不可用。请选择其他方式，或在原界面的设置中检查。”                            | 停用“开始分析”，不自动更换           |
| 分析，没有任何方式         | “没有可用的分析方式。请在原界面的设置中配置模型服务，或安装本机 Codex 或 Claude Code。” | 停用“开始分析”                       |
| 提升，对应条目不是“找到”   | 菜单项停用，说明“没有本机检索记录”“正在查找”“无法确定本机记录”或“无法确认本机记录”      | 无                                   |

### 5. M2-2 关联、摘记、分析和“更多”

#### 5.1 关联

**复用：** `buildReaderGraph`（`src/shared/readerGraph.ts`）的 `nodes`、`edges` 和 `emptyReason`。**缺少：** Demo 的卡片布局。现有的 `x`、`y` 是旧图的坐标，`explanation` 是整句文字，`graphRelatedPapers` 只返回一部分论文，三者都不使用。

| 节点                                      | 说明                                         | “打开”                                       |
| ----------------------------------------- | -------------------------------------------- | -------------------------------------------- |
| 本期（由当前期次生成，不是 `nodes` 的值） | “日报 · 在这一期入选”或“周报 · 周报推荐精读” | 不提供，已在这一期中                         |
| `edition`（只有周报论文有）               | “日报 · 来源日报”                            | 按第 1 节打开来源日报                        |
| `related-paper`，与本篇直接相连           | “论文 · 记录中写有这篇论文的编号”            | 本期内：在同一阅读区打开；不在本期：打开原文 |
| `related-paper`，与项目相连               | “论文 · 同属项目 <名称>”                     | 同上                                         |
| `project`                                 | “项目 · 已加入这个项目”                      | 不提供，项目页在 M3                          |
| `note-link`                               | “笔记链接 · 笔记中写有这个链接”              | 不提供                                       |
| `tag`                                     | “标签 · 笔记中的标签”                        | 不提供                                       |

- 日报论文不显示周报关系，因为现有数据没有这项证据。不得写成引用关系。
- 上方是卡片图：左侧为项目和相关论文，中间为本篇，右侧为日报、周报、笔记链接和标签。每侧最多 4 张；其余写“另有 3 项，见下方列表”。提供“缩小”“放大”，范围 60% 至 160%，与 Demo 相同。
- 下方列表包含接口返回的全部节点。接口最多返回 16 个；正好 16 个时写“最多列出 16 项。”。选中卡片时，对应的行同时选中，反向相同。图是列表的补充：屏幕阅读器只读列表。
- 底部：“关联来自本机已有记录，不代表论文之间的引用关系。”
- `emptyReason` 不为空时，没有关联：“还没有关联”“把论文加入项目后，会出现同项目的论文。”。只有本期一项也属于这种情况。阅读记录读取失败时显示“读不到阅读记录，因此不能显示项目关联。”和“重试”。

#### 5.2 摘记

**复用：** `parseReaderNote`、`READER_NOTE_CATEGORIES`（`src/shared/readerDisplay.ts:167`）；第 2.2 节的写入通道。**缺少：** 能保存分类、修订号和编辑状态的草稿。store 的 `noteDrafts` 只保存文字，`PaperPane` 换论文时会重置标签（`PaperPane.tsx:117-123`），因此新增草稿和正在编辑的内容都保存在 M2-2 的 `Notes` 模块中，不放在组件里。

**保存在 `Notes` 中的内容**，按来源和论文编号分开：

- 新增草稿：正文、分类、修订号。
- 正在编辑的摘记：正文、分类、修订号，以及开始编辑时冻结的票据（来源和代次）、整份原数组、数据库序号和原文。
- 没有恢复的摘记（见下）。

切换论文、标签、页面或来源后，这些内容都在，返回后继续显示。应用退出后不保留。正文或分类改变时修订号加一；保存成功后，只有修订号仍等于提交时的值才清空。

输入框提示“写下判断、疑问或要核对的问题”。下方依次为分类（方法、实验、对比、待核查，可不选）、“只保存在本机”和“保存”。

**顺序和序号。** 新摘记显示在最上面，与 Demo 相同；数据库仍把它加在末尾，与旧界面相同。所有写入使用数据库中的序号：共 n 条时，显示的第 d 条（从 0 开始）对应 `n − 1 − d`。已保存的摘记按第 2.4 节排版公式，编辑时显示原文。

**编辑和删除**

- 保存编辑时 `expectedNotes` 用冻结的数组，新数组只替换该序号。编辑时保留原分类，用户可以更改。只改分类时，正文逐字保留原文。
- 编辑时只有正文和分类都未改变，Esc 才结束编辑，否则保留编辑内容，用户须明确点击“取消”。
- 仅当保存回执属于同一来源、同一篇论文、同一次编辑且修订号未变时，才结束编辑。
- 每篇论文同时只编辑一条。编辑期间，这篇论文的新增输入框和其他摘记的“编辑”“删除”停用，新增草稿保留。
- 来源换走再换回后，旧票据不能再用。先重新读取：数组与冻结的相同，就换用新票据继续编辑；不同，按冲突处理。
- 冲突时重新读取一次，**不用旧序号套用新数组，不自动重试**。显示“原摘记已改变，修改尚未保存。”并提供“另存为新摘记”，把文字加到最新数组的末尾。普通失败时文字留在原处。
- 删除使用显示时的整份数组和序号，并核对原文。成功后显示“已删除摘记”和“撤销”，同时保存删除后的数组。撤销时，当前数组与删除后的相同就放回原序号，否则加到末尾；`expectedNotes` 用当前数组。
- 撤销没有成功（失败、冲突或已满 20 条）时，摘记标签内保留一行“没有恢复的摘记”，显示原文，提供“恢复”和“丢弃”。
- 待恢复的摘记按原样保存文字和分类。“恢复”在这一行打开与“另存为新摘记”相同的编辑框，保存成功后才移除这一行。待恢复的内容只在内存中，退出应用后清空。

**限制**

- 文字去掉首尾空白后不能为空。4,000 字按保存的完整文字计算，包括 `[分类] ` 前缀；超过时停用“保存”并写明字数。
- 每篇 20 条。已满时停用新增，写“每篇最多 20 条摘记”，仍可编辑和删除。
- 阅读记录没有就绪时，输入框可用，“保存”停用。
- 保存成功后标签名变为“摘记 1”，列表行显示“有摘记”，消息“已保存”。

#### 5.3 分析记录

**复用：** `analyzeDiscoverResult`、`analyzeItem`、`getLatestAnalysis`、`getAnalysisArtifact`（`src/shared/api.ts:161-168`）、`searchLocal(…, 'analysis')`、`SafeMarkdownBlocks`。**缺少：** 从 arXiv 编号找到本机条目的接口；按条目列出历史的接口。

- 历史由三部分合并：`getLatestAnalysis`、`searchLocal(本机条目标题的前 200 字, 'analysis')`，以及用户指定的那一条。按 `itemId` 过滤并按分析编号去重，新的在前。标题不足 2 个字符时不搜索。
- 搜索按标题匹配，最多返回 50 条，因此列表下方总是写“按当前标题查找，可能不包含全部记录。”
- **指定的分析。** 从搜索或“查看”进入时，按分析编号读取并展开这一条，显示它自己的标记。它不在历史中时仍然显示在最上面，不用最近一次代替。
- 每行：“论文初步评估 · 12月20日 · 本机 Claude Code”。点击后展开正文，其中的公式按第 2.4 节排版。正文下方默认收起“出处”：执行方式、模型、提示词版本、来源校验值和时间。
- 只读的分析也写明证据范围。无法确定时写“无法核对依据”，不猜测。
- 标记来自 `getAnalysisArtifact` 的 `freshness`，显示在标签顶部（最近一次）和各行：

| `freshness`          | 标记                 | 顶部说明                                     |
| -------------------- | -------------------- | -------------------------------------------- |
| `current`            | 无                   | 无                                           |
| `stale`              | “已过期”             | “来源内容在分析之后有变化。可以重新分析。”   |
| `source_missing`     | “来源缺失”           | “本机已没有这次分析使用的来源记录。”         |
| `legacy_unavailable` | “旧格式”             | “这次分析使用旧格式，无法判断来源是否改变。” |
| 读取中、读取失败     | “正在检查”“无法检查” | 无；失败时提供“重试”                         |

- 只检查已显示的行，每批最多 10 个。没有记录时写“还没有分析记录。”

#### 5.4 运行分析

- **当前是哪一种分析（协调者决定）：** 现有服务只有一种固定分析，因此不显示选择，只写明：论文为“分析内容：论文初步评估（只依据摘要）”；其他条目为“分析内容：相关性初步评估（只依据简介）”。
- “分析方式”：“模型服务”“本机 Claude Code”“本机 Codex”，不可用的项停用并写原因。初始值与发现页当前的执行方式相同，规则见第 6.2 节。
- 分析方式按条目保存。用户的改选立即记到该条目，不改变其他条目和默认值。查找本机条目期间停用选择框。
- 按钮“开始分析”，下方“会把这篇论文的资料发送给所选工具，可能产生费用。”不写金额。非论文条目把“这篇论文”改为“这条内容”。
- 运行前按第 4.1 节选择接口。
- 运行中写“正在分析。可以离开这一页，完成后会保存结果。现在不能取消。”现有接口没有取消。
- 每个条目同时只能有一次分析。运行状态保存在页面之外的 `AnalysisRuns` 中。
- 完成后先重新读取这条分析的标记和该条目的历史，再显示“分析已完成：<标题>”和“查看”。“查看”只打开这个分析编号。切换论文或页面后，结果仍写回原条目。
- 失败：“分析没有完成。请重试。”保留所选方式，不自动重试。只有用户在该条目上明确改选，才更换方式。

#### 5.5 “更多”和右键菜单

“更多”和右键菜单使用同一组条目。右键菜单先列出行操作（打开、收藏、打开原文），再列出“更多”。菜单在页面内显示，使用中文。键盘用 Shift+F10 或菜单键打开。

| 条目                             | 适用                       | 右键一篇没有打开的论文       | 负责步骤 |
| -------------------------------- | -------------------------- | ---------------------------- | -------- |
| 标为未读 / 标为已读              | 报告论文                   | 可用                         | M2-B     |
| 复制论文编号                     | 有 arXiv 编号              | 可用                         | M2-B     |
| 查看纯文本                       | 报告论文                   | 停用，“请先打开这篇论文”     | M2-2     |
| 报告格式：自动 / JSON / Markdown | 报告论文                   | 停用，“请先打开这篇论文”     | M2-2     |
| 不感兴趣                         | 已收藏的条目               | 可用                         | M2-B     |
| 在 Obsidian 中打开               | 有日报文件、笔记或收录记录 | 报告论文停用，说明同上       | M2-5     |
| 分享…                            | macOS，且有 `https:` 地址  | 可用                         | M2-5     |
| 提升到知识库…                    | arXiv 论文                 | 可用；打开菜单时查找本机条目 | M2-5     |
| 采集到知识库 Inbox…              | 非论文条目                 | 可用                         | M2-5     |

- **完整详情。** 列表中的结果没有笔记和笔记令牌。控制器打开论文后，保留经过核对的整个回复：来源、代次、实际格式、`note`、`noteToken`、`editionToken` 和 `obsidianEnabled`。纯文本和 Obsidian 只使用它。
- “查看纯文本”在对话框中显示并提供“复制”。内容依次为：标题和信息行、期次和覆盖日期、入选理由、笔记正文（没有时写笔记状态）、项目、摘记。不包含整期报告正文和关联，前者用“查看完整报告”查看。现有的 `buildReaderPlainText` 输出英文标题，因此在 `U/paper/reading/` 中重写，不改旧函数。笔记正文逐字保留。
- “报告格式”只影响当前这一期，不改设置，用现有请求字段 `format`。它同时用于列表、详情和重试；更换时作废这一期在途的请求。更换期次或来源后恢复为设置值。所选格式没有文件时，按 M1 的空结果说明显示，并提供“恢复自动”。
  - “恢复自动”由今日（M2-B）和周报（M2-1）的失败页和空结果页提供。
  - 临时格式不影响期次导航，日期列表按设置的格式。临时格式期间新增的期次，在恢复设置或换期后出现。
  - 从来源日期打开日报时，用设置的格式重新读取。取消后恢复原来的内容和临时格式。
- 菜单条目按打开时的对象执行，与阅读区当前的论文无关。菜单打开后对象已不存在时关闭菜单，不执行。
- 查找本机条目期间，相关菜单项停用并写“正在查找”，完成后在打开的菜单中更新。

### 6. M2-3 发现

**复用：** `searchDiscover`、`retryDiscover`、`cancelDiscover`、`onDiscoverProgress`、`getLatestDiscover`、`getLocalResearch`、`getDiscoverSourcePreference`、`saveDiscoverResult`、`setTriageState`（`src/shared/api.ts:131-155`）；`filterAndSortDiscoverItems`（`src/shared/discoverViewFilter.ts`）；`SOURCE_GROUPS`（`src/shared/sourceGroups.ts`）；`matchesLlmWikiListFilter`（`llmWikiListFilter.ts`）。**缺少：** 最近检索的列表接口；一次读取多篇收录状态并能单独刷新的页面模块。

**控制器分开保存四项，不能互相推断：**

| 项目         | 内容                                                               |
| ------------ | ------------------------------------------------------------------ |
| 草稿         | 问题文字和修订号。只有用户输入、历史、搜索末行和“去发现”可以改变它 |
| 运行         | 运行编号，以及开始时的问题、来源和执行方式。运行中不改变           |
| 显示的会话   | 结果区显示的那一次检索                                             |
| 可重试的会话 | 最近一次会话的编号。只有它能用于 `retryDiscover`                   |

#### 6.1 问题、来源和运行

- 上方卡片：问题输入框“输入研究问题，可以写完整的句子”，下方依次为来源按钮、计划按钮和“检索”。
- Enter 检索，Shift+Enter 换行，与 Demo 相同。输入法组字时 Enter 不检索。最多 2,000 字（`discover.ts:18`），达到时写“最多 2,000 字”。
- 来源按钮“全部 22 个来源”或“5 / 22 个来源”。菜单标题“仅影响这次检索”，按现有五组列出，名称为中文，提供“全选”“恢复默认”。初始值来自已保存的默认来源，不写回。读取失败时显示“读不到默认来源”和“重试”，“检索”停用。
- 不能检索时停用“检索”，并在卡片下写一个原因，顺序为：没有问题、来源还没有读取、没有来源、执行方式还没有读取、执行方式不可用。
- **没有就绪就不发送，之后也不补发。** 有上述原因或检索正在运行时，任何入口都不开始检索，由用户再次操作。
- **一次操作只算一次。** 同一次按住 Enter 只触发一次。按下和松开之间按钮的动作如果改变，这次操作作废。“重试”忽略同一次多击的后续点击。
- 检索结束后 500 ms 内，“检索”按钮暂停使用（`aria-disabled`）。输入框中的 Enter 不受影响。
- 运行中，“检索”变为“取消”。卡片下显示进度条和文字：“正在生成检索计划”，然后“已完成 4 / 22 个来源”。此时问题可以继续修改，来源按钮、计划按钮和最近检索停用。新检索运行时不显示旧结果，但保留它；重试时旧结果继续显示。
- 来源每批最多 4 个，整批结束后才报告进度，并且进度中没有条目（`discoverService.ts:446-485`）。因此不显示中间结果，也不承诺单个来源的实时进度。
- 控制器在页面之外。换页后运行继续，返回时显示当前进度。完成时如果用户不在发现页，消息“检索完成：4 条结果”和“查看”。状态为部分完成时，写明未完成的来源数。
- 只处理自己 `runId` 的进度。主进程每个窗口只允许一次运行；收到“已有运行”的错误时显示“上一次检索还没有结束。请稍候再试。”

#### 6.2 执行方式

按钮显示当前方式，例如“计划：本机 Claude Code”，点击后可更换（协调者决定）。应用没有单独保存默认执行方式，两个旧页面都沿用上次检索会话的 `runner`（`appkit/discover.ts:118`、`DiscoverView.tsx:130`）。

- 初始值取 `getLatestDiscover()` 的 `runner`。没有会话时取第一个可用的，顺序为模型服务、本机 Claude Code、本机 Codex。
- 取得初始值之后，不再自动更换。当前方式不可用时，停用“检索”，写“<方式>现在不可用。请选择其他方式，或在原界面的设置中检查。”原因是费用和数据去向不同。
- 菜单说明。模型服务：“使用已配置的服务：<名称>，<模型>”。本机工具：“在本机运行，内容会发送给该工具使用的服务”（分析页也使用这一句）。菜单底部：“生成检索计划可能产生费用。”
- 可用条件与旧界面相同（`appkit/common.ts:372`）：模型服务已配置，或本机工具已安装。这不保证调用成功。
- 用户改选后、检索前退出应用，选择不保留。检索后由会话记录保留。

#### 6.3 取消、失败和重试

点击“取消”后显示“正在取消”，直到检索调用本身结束。`cancelDiscover` 的回复只说明请求是否送达，不是最终状态。

| 情况                       | 结果                                                                         |
| -------------------------- | ---------------------------------------------------------------------------- |
| 生成计划时取消             | 没有新会话。只恢复原来的结果，消息“已取消，没有产生新结果。”                 |
| 查询来源时取消             | 显示已返回的结果，上方写“检索已取消。18 个来源没有完成。”                    |
| 取消与完成同时发生         | 以主进程返回的会话为准。返回完整结果时不写“已取消”                           |
| 生成计划失败               | “没有生成检索计划。问题和选择都已保留。”和“重试”；恢复原来的结果             |
| 部分来源失败               | 结果可用。上方写“2 个来源没有完成：GitHub（失败）、Hugging Face（部分完成）” |
| 全部来源失败               | “所有来源都没有完成。”和“重试未完成的来源”，不写“没有结果”                   |
| 来源都成功，但没有匹配结果 | “没有找到匹配的结果。”                                                       |

- 生成计划失败后的“重试”只用于与失败请求完全相同的问题、来源和执行方式。输入改变后移除它。
- **取消和失败都不改变草稿。** 用户在运行中写的问题保留。它与恢复的结果不同时，按第 6.5 节显示“尚未检索”。
- “重试未完成的来源”只发送状态为 `failed`、`partial`、`canceled` 的来源，调用 `retryDiscover`。不生成新计划。
- `retryDiscover` 只接受最近一次会话（`windowApplication.ts:200`）。正在查看较早的检索时，不显示重试，改写“这是较早的检索。要补上未完成的来源，请重新检索。”
- 重试被拒绝：原结果和原失败提示都保留。重试中取消：改为显示主进程返回的新会话。没有完成的来源仍可重试；继续使用旧会话会使下一次重试被拒绝。
- **重试的结果以新会话为准。** 其他来源的旧结果会参加重新合并：按编号、地址和标题去重，重新排序，并保留前 100 条（`discoverService.ts:240-314,574-581`）。因此任何旧结果都可能不在新会话中。
- 按编号、地址和标题都找不到的旧结果才算消失。有这种结果时写“原来的 2 条结果不在新的结果中。”。“部分完成”的来源重新取得同一条时，不提示。这是现有行为，M2 不改。

#### 6.4 结果、筛选和知识库状态

- 结果行：标题、匹配原因、“arXiv 2612.24109 · 12月19日 · 已收录”或“GitHub 仓库 · 12月19日”。行操作只有收藏。
- 结果超过 24 条时先显示 24 条，按钮“再显示 24 条”。
- 筛选：类型（全部、论文、代码仓库、其他）、时间（全部、近 7 天、近 30 天）、排序（相关度、最新）、知识库（全部、已收录、未收录或未确认）。写明“显示 4 / 18 条”。筛选为空时提供“清除筛选”。
- 新检索恢复默认筛选；重试保留筛选。
- 打开的结果不再符合筛选时，保留到用户关闭，然后按 M1 的焦点规则处理。
- **收藏。** 状态由 `Triage` 按条目编号共享，规则见第 4.1 节。保存成功后才改变星标。再次点击为取消收藏，状态改为 `viewed`，与旧界面相同。同一条目被占用时不接受第二次操作。
- 早于最近一次成功写入的列表读取，不得改变收藏状态。收藏列表有数量上限（`researchRepository.ts:310`），“不在列表中”不表示没有收藏。
- 日报和周报的收藏另外保存，按来源和编号识别，与条目收藏互不影响。

知识库状态只查询结果中的 arXiv 论文，每批最多 200 个，不阻止结果显示。列表和详情使用同一份数据，详情提供“重新检查”。

| 状态                     | 列表             | 详情信息行                           | 筛选为“已收录” | 打开笔记       |
| ------------------------ | ---------------- | ------------------------------------ | -------------- | -------------- |
| `recorded`，有笔记       | “已收录”         | “已收录到知识库”                     | 是             | 可以，打开笔记 |
| `recorded`，没有笔记路径 | “已收录，无笔记” | “已收录到知识库，只有记录，没有笔记” | 是             | 可以，打开记录 |
| `note-missing`           | “笔记缺失”       | “知识库有记录，但笔记文件已不存在”   | 否             | 停用           |
| `ambiguous`              | “记录重复”       | “知识库中有多条记录对应这篇论文”     | 否             | 停用           |
| `not-found`              | 不写             | “知识库中没有”                       | 否             | 停用           |
| `unavailable`            | “读不到知识库”   | “读不到知识库”                       | 否             | 停用           |
| 查询中                   | “正在检查”       | “正在检查知识库”                     | 否             | 停用           |

- 扫描失败时，接口通常成功返回，但全部为 `unavailable`（`core/integrations/llmWikiLibrary.ts:171-185`）。**当前结果中的** arXiv 论文全部请求失败或为 `unavailable` 时，停用这项筛选，写“读不到知识库”和“重新检查”。只有一部分读不到时，筛选仍可用。其他页面的查询结果不参加判断。
- `refresh: true` 仍会使用正在进行的旧扫描（同文件 `221-249`）。因此确认写入结束后，由主进程清除缓存（第 7.1 节），页面再重新检查。页面同时作废更早的请求，它们的回复不得覆盖新结果。

#### 6.5 “尚未检索”和检索详情

- 去掉首尾空格后，问题与显示的会话的问题不同时，在结果上方写“尚未检索。下面是“<原问题>”的结果。”没有结果时只写“尚未检索”。改回原文后消失。这行归属说明放在不随列表滚动的区域，只要显示的结果不属于当前问题就一直保留。
- 问题草稿在换页后保留。最近检索、搜索框末行或“去发现”要填入问题，而草稿不同且尚未检索时，直接替换，并显示“已替换问题”和“撤销”。撤销只恢复草稿文字，不检索。替换后用户又输入过，这次撤销就作废。
- 结果下方默认收起“检索详情”，与旧界面的内容相同（`appkit/discover.ts:667-691`）：
  - 检索时间和状态；问题；计划摘要和理由；
  - arXiv 类别、关键词和排除的关键词；GitHub 关键词、主题和语言；有 `constraintGroups` 时列出必须同时满足的条件；
  - 每个来源的状态、数量和错误原文。没有检索的来源写“未检索”，不写数量；
  - 计划出处：执行方式、模型、提示词版本、是否使用 Personal Prompt、输入校验值和计划生成时间。
- 重试会沿用原计划，因此“检索时间”和“计划生成时间”分开写。
- 计划和错误是不可信文字，按纯文本显示。

#### 6.6 最近检索

- 没有草稿和结果时显示；有结果时显示在页面末尾。最多 5 条，同一问题只显示最近一次。
- 点击后填入问题，用 `getLocalResearch({ kind: 'discover', sessionId, itemId })` 直接显示保存的结果（协调者决定），写“检索于 12月19日 20:14”，时间为本机时间。不检索，不调用模型。来源和计划按钮不变。
- 会话没有结果时（`firstItemId` 为 `null`），只填入问题并显示“尚未检索”。返回 `null` 时写“这次检索的记录已不存在。”。读取失败时写“记录读取失败”和“重试”，保留原来显示的结果。
- 运行中停用最近检索。读取期间用户修改了问题或开始检索，迟到的结果丢弃。

### 7. 接口

#### 7.1 新增 IPC（只由 M2-A 修改）

`api.ts` 中写成可选方法，与现有 `getLlmWikiStatuses?` 相同，这样旧测试不用改。页面在接口缺少时不显示对应功能。

```ts
// src/shared/discoverHistory.ts：回复也用严格的 zod 对象检查，多余字段不返回
export interface DiscoverSessionSummary {
  readonly id: string // 1 至 300 字
  readonly intent: string // 1 至 2,000 字
  readonly createdAt: string // ISO 时间
  readonly resultCount: number // 0 至 100
  /** Null when the session has no result; getLocalResearch then cannot read it. */
  readonly firstItemId: string | null
}
/** Like llmWikiArxivIdSchema, but it keeps the version. */
export const localPaperIdSchema = z
  .string()
  .max(40)
  .regex(/^\d{4}\.\d{4,5}(?:v[1-9]\d*)?$/u)
export type LocalPaperLookup =
  | { readonly status: 'none' | 'ambiguous' }
  | {
      readonly status: 'found'
      readonly itemId: string
      /** The stored identifier with its version, for example 2612.24109v2. */
      readonly externalId: string
      readonly title: string
      /** Null when discovery_item has the item; otherwise its latest session. */
      readonly sessionId: string | null
    }

// src/shared/shareLink.ts：严格对象。title 为 1 至 1,000 字；url 只接受 https:，
// 最长 2,048，不能含用户名或密码
export interface ShareLinkRequest {
  readonly title: string
  readonly url: string
}

// src/shared/api.ts
getRecentDiscover?(): Promise<readonly DiscoverSessionSummary[]>
findLocalPaper?(arxivId: string): Promise<LocalPaperLookup>
shareLink?(request: ShareLinkRequest): Promise<{ readonly shown: boolean }>
```

| 接口                | 通道                  | 规则                                                                                                                                                                                                     | 为什么不能用现有接口                                                           |
| ------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `getRecentDiscover` | `discover:get-recent` | 参数必须为空。按 `created_at DESC, id DESC` 排序，去掉首尾空格后同一问题只取最近一次，最多 5 条。首个条目按 `result_rank, item_id` 取                                                                    | `getLatestDiscover` 只有一条；`searchLocal` 必须有关键词，并按结果去重         |
| `findLocalPaper`    | `search:find-paper`   | 参数只有一个编号。只匹配来源为 `arxiv` 的论文，合并 `discovery_item` 和 `discover_result`。去掉版本后编号必须完全相等。选择规则见第 4.2 节。选中的条目在 `discovery_item` 中存在时 `sessionId` 为 `null` | `searchLocal` 只查标题、摘要、原因和问题，不查编号；按标题匹配不能保证是同一篇 |
| `shareLink`         | `menu:share-link`     | 参数只有一个对象。主进程再次检查后，用 Electron `ShareMenu` 在本窗口打开。不是 macOS，或调用开始后窗口消失时，返回 `{ shown: false }`。返回值只表示菜单已打开，不表示已经分享                            | 分享现在只存在于英文的原生右键菜单中（`windowApplicationRuntime.ts:47-58`）    |

- **参数。** 三个通道按完整的参数元组检查，多一个参数也拒绝。查询只用绑定参数。
- **窗口。** 子帧、没有绑定的窗口或已关闭的窗口，按现有规则直接拒绝，不返回 `shown: false`。
- **知识库缓存。** `confirmLlmWikiPromotion` 调用服务之后，不论成功还是失败，都调用现有的 `LlmWikiLibrary.clearCache()`。`ApplicationServices.wiki` 增加可选的 `clearCache`，旧测试不用改。
- **来源错误。** 新文件 `src/core/security/redactSourceError.ts` 导出一个函数，先遮盖凭据和网址，再遮盖本机用户目录的路径。其余文字逐字不变，不截断。
  - 替换为 `[redacted credential]`：网址中的用户名、密码、查询参数和片段；`Authorization:` 的值和 `Bearer` 之后的值；独立出现的 `hf_`、`ghp_`、`gho_`、`ghs_`、`github_pat_` 凭据，以及后面至少有 16 个字符的 `sk-`；`api_key`、`apikey`、`access_token`、`token`、`secret`、`password` 后面用 `=` 或 `:` 给出的值。旧记录中在 `@` 之前就被截断的网址用户名和密码也替换。两种替换文字沿用 `sourceHealthStore.ts:21-30`。
  - 本机用户目录的路径从开始处到行尾替换为 `[local path]`，因为路径可能含空格，无法可靠判断它在哪里结束。路径之前的文字和其他行不变。
  - 三处共用：`boundedError` 在截断之前（新错误）；`readDiscoverSnapshot` 读取 `error_message` 时（历史、最近一次和重试所用的旧会话，`discoverSnapshotStore.ts:175-198`）；`boundedSourceError`（随 dashboard 返回）。重试会把读到的旧错误写入新会话，因此新会话中也没有原文。
  - 历史值恰好达到截断上限、又无法判定尾段是不是凭据时，优先遮盖尾段；“普通文字不变”只针对可以判定的完整文字。`boundedSourceError` 保留原有的空白整理和 300 字上限。
  - 不回写历史记录。另一个入口 `sourceRejectionDetail` 只含应用自己写的文字，不改。
  - **剩余限制：** 旧界面的 `src/main/appkit/common.ts:394` 和 `SourceCatalogView.tsx:143` 仍可能遮盖不全。M2 不改，随旧界面在 M5 删除。
- `APP_COMMANDS` 增加 `show-today`、`show-weekly`、`undo`。旧菜单不发送它们。

#### 7.2 页面公共接口（由 M2-B 建立并冻结）

M2-B 为每个并行步骤建立可编译的占位文件，并只维护下面这一份签名。这里只列跨步骤使用的成员。没有列出的状态属于各自的文件，例如摘记草稿、检索的运行和筛选、分析状态、写入步骤、保存设置和收藏队列。

```ts
// 为便于阅读，省略 readonly；实现中全部字段、数组和映射都只读
// app/observable.ts
export interface Observable<T> {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => T
}

// app/readerSource.ts、app/readerWrites.ts：第 2.1、2.2 节
export type SourceTicket = { scope: string; epoch: number }
export interface ReaderSource extends Observable<{
  config: ReaderConfigSnapshot | null
  ticket: SourceTicket | null
}> {
  isCurrent(ticket: SourceTicket): boolean
}
export interface ReaderWrites extends Observable<{
  reading: ReadingState
  papers: ReaderState['papers']
}> {
  /** `stale`: the source changed, nothing was sent. `notes` is the newest known array. */
  setNotes(
    ticket: SourceTicket,
    arxivId: string,
    expected: string[],
    next: string[]
  ): Promise<{ outcome: 'saved' | 'conflict' | 'failed' | 'stale'; notes: string[] | null }>
  retryState(): void
}

// app/undo.ts：第 2.3 节
export interface UndoSlot extends Observable<{ available: boolean }> {
  /** `owner` is an item, a paper or the question. A new action replaces the old one. */
  set(action: {
    owner: string
    isValid: () => boolean
    run: () => Promise<'done' | 'failed' | 'busy'>
  }): void
  /** Removes the action of this owner for good, together with its button in the message. */
  expire(owner: string): void
  /** Runs an action once. Only `busy` keeps it. */
  run(): Promise<'done' | 'failed' | 'busy' | 'expired' | 'none'>
}

// app/triage.ts：第 4.1、6.4 节
export interface ItemTarget {
  itemId: string
  itemKind: DiscoveryItemKind
  title: string
  externalId: string | null // 带版本，来源见第 4.2 节
  sessionId: string | null
}
export type ItemSource =
  | { kind: 'saved'; item: DashboardItem }
  | { kind: 'local' }
  | { kind: 'session'; sessionId: string }
export interface Triage extends Observable<{
  saved: Map<string, boolean> // 只有已确认的状态；没有时使用列表中的值
  busy: Set<string>
  changes: Map<string, number> // 内容可能已改写时增加；重新读取详情和分析标记
}> {
  /** Call before a list is read; pass the value to `observe` with the reply. */
  beginRead(): number
  observe(read: number, saved: Map<string, boolean>): void
  save(target: ItemTarget): Promise<boolean>
  unsave(target: ItemTarget): Promise<boolean>
  dismiss(target: ItemTarget): Promise<boolean>
  /**
   * Locks the item, checks the saved record, expires the old undo when `source` is a session and
   * then calls `use`, which sends its one request before it returns. Rejects when unknown.
   */
  withSource<T>(target: ItemTarget, use: (source: ItemSource) => Promise<T>): Promise<T>
}

// app/localPapers.ts、app/wikiStatus.ts、app/runners.ts：第 4.2、6.4、6.2 节
export type PaperMatch = LocalPaperLookup | { status: 'pending' | 'failed' }
export interface LocalPapers extends Observable<Map<string, PaperMatch>> {
  request(arxivId: string): void // 也用于失败后重试
  invalidate(): void
}
export type WikiMatch = LlmWikiLibraryStatus | 'pending' | 'failed'
export interface WikiStatusStore extends Observable<Map<string, WikiMatch>> {
  request(arxivIds: string[]): void
  refresh(arxivIds: string[]): void // 先作废这些论文更早的回复
}
export interface RunnerStore extends Observable<{
  phase: 'loading' | 'ready' | 'failed'
  current: AnalysisRunner | null
  runners: { id: AnalysisRunner; name: string; available: boolean; detail: string }[]
}> {
  refresh(): void
  choose(runner: AnalysisRunner): void
}

// app/navigator.ts、app/selection.ts：第 1、8.3 节
export interface Navigator {
  openPage(page: PageId): void
  openSourceDaily(date: string, arxivId: string): void
  openRecord(target: LocalResearchTarget): void
  goBack(): void
  openDiscover(intent: string, run: boolean): void // 换页后调用 DiscoverController.open
}
export type Selection = Record<'toggleSave' | 'dismiss' | 'analyze', (() => void) | null>
export function useSelection(selection: Selection | null, active: boolean): void
export function currentSelection(): Selection | null

// app/services.ts：一次创建，通过 React context 提供
export interface AppMessage {
  text: string
  /** `undo` is shown only while `UndoSlot` still has the action of this message. */
  action?: 'undo' | { label: string; run: () => void }
}
export interface AppDialog {
  label: string
  render: (close: () => void) => ReactNode
  /** While false, Escape, close, menu commands, search and navigation do nothing. */
  canClose?: () => boolean
  onClose?: () => void
}
export interface BaseServices {
  api: TheRSSApi
  source: ReaderSource
  writes: ReaderWrites
  undo: UndoSlot
  triage: Triage
  localPapers: LocalPapers
  wikiStatus: WikiStatusStore
  runners: RunnerStore
  navigate: Navigator
  modal: Observable<{ open: boolean; locked: boolean }>
  notify: (message: AppMessage) => void
  openDialog: (dialog: AppDialog) => void
}
export interface UnifiedServices extends BaseServices {
  today: TodayController
  weekly: TodayController
  discover: DiscoverController
  notes: Notes
  analysis: AnalysisRuns
  wikiWrites: WikiWrites
}

// paper/subject.ts。detail 是这篇论文经过核对的完整回复，没有打开时为 null
export type DetailSubject =
  | {
      kind: 'report'
      ticket: SourceTicket
      edition: ReportReaderResult
      paper: ReportPaper
      detail: ReaderReportEnvelope | null
    }
  | { kind: 'item'; item: DiscoverResultItem | DashboardItem; sessionId: string | null }
  | { kind: 'analysis'; state: AnalysisArtifactState }

// 占位文件的导出。Notes、AnalysisRuns 和 WikiWrites 的成员由负责步骤在自己的文件中定义
// M2-1
export function WeeklyPage(props: { active: boolean }): ReactNode
// M2-2。菜单条目是 hook，因此打开的菜单能显示变化
export function RelationsTab(props: { subject: DetailSubject }): ReactNode
export function NotesTab(props: { subject: DetailSubject }): ReactNode
export function AnalysisTab(props: { subject: DetailSubject; analysisId?: string }): ReactNode
export function useReadingEntries(subject: DetailSubject): MenuEntry[]
export function createNotes(base: BaseServices): Notes
export function createAnalysisRuns(base: BaseServices): AnalysisRuns
// M2-3
export function DiscoverPage(props: { active: boolean }): ReactNode
export function createDiscoverController(base: BaseServices): DiscoverController
export interface DiscoverController extends Observable<{
  selectedSources: number | null // 来源还没有读取时为 null
}> {
  /** Fills in the question. Searches at once when `run` is true and nothing blocks it; never later. */
  open(intent: string, run: boolean): void
}
// M2-4
export function SearchBox(): ReactNode
export function RecordPage(props: { target: LocalResearchTarget }): ReactNode
export function useAppCommands(services: UnifiedServices): void
// M2-5
export function useWikiEntries(subject: DetailSubject): MenuEntry[]
export function createWikiWrites(base: BaseServices): WikiWrites
```

`TodayController` 改为由 `kind: 'daily' | 'weekly'`、`source`、`writes` 和 `api` 创建，不再自己读取配置或写入。增加 `openEdition(date: string | null, arxivId?: string)`、`setFormat(format: 'auto' | 'json' | 'markdown' | null)` 和 `enableModule()`，后者替代 `enableDaily`。`MenuEntry` 增加可选的 `hint`，写停用的原因。新组件：`Dialog`、`ContextMenu`、`Select`、`Disclosure`，以及第 2.4 节的 `FormulaText`（`components/FormulaText.tsx`，参数只有 `text: string`）。

**冻结前的验证。** M2-B 先把来源日期按钮、报告标题参数、行菜单和完整详情接入现有组件，再用**一个假事件测试**驱动外壳：离开页面后分析完成、不能关闭的对话框、检索完成、收录状态刷新、撤销作废。来源日期按钮同时接到周报行和阅读区信息行。通过后才冻结。样式文件由 `main.tsx` 按固定顺序引入，并行步骤的 CSS 文件先建为空文件。

### 8. M2-4 搜索、快捷键和命令

**复用：** `searchLocal(query, scope)`、`getLocalResearch(target)`；上限和截断说明见 `src/shared/localSearch.ts`。**缺少：** 新界面的弹层、记录页和中文菜单。

#### 8.1 搜索框

- 顶栏唯一的输入框“搜索论文、笔记和资料”，右侧提示“⌘ K”。⌘K 由页面处理，⌘F 由菜单命令 `open-local-search` 处理，两者调用同一个函数：聚焦、全选文字、打开弹层。
- 弹层上方是范围：全部、收藏、检索结果、分析。下方是结果，单独滚动。末行固定：“在 22 个来源中检索“KV””，数字为发现页当前选中的来源数。来源还没有读取时写“到发现页检索“KV””。
- 输入 2 至 200 个字符后（`localSearch.ts:4`），停顿 250 ms 再查询。输入框最多 200 字。请求带编号，旧回复丢弃。少于 2 个字符时写“输入至少 2 个字符”。
- 改变文字或范围后，旧结果立即停用，直到新回复返回。因此不能打开旧查询的结果。
- 结果行：标题和一行说明，例如“收藏 · arXiv”“12月19日的检索”“分析 · 本机 Claude Code”。标题相同的行要能从说明区分，说明中写出编号或日期；仍然相同时，最后加上按记录标识生成的 8 位稳定短编号。所选行左侧有 3 px 的强调色竖条。
- 截断：“还有更多结果没有显示。请换用更具体的词，或选择一个范围。”已选单个范围时，省略“，或选择一个范围”。没有结果：“本机没有匹配的记录。”失败：“搜索失败”和“重试”。
- 方向键选择，Enter 打开。结果返回后默认选中第一条本机结果，不默认选中末行。本机查询未返回时按 Enter 不执行操作，避免误发检索。
- 选择末行时，按 Demo 转到发现并立即检索。不能检索时只填入问题，由发现页写明原因（第 6.1 节）。替换草稿的规则见第 6.5 节。
- Esc 清空文字，关闭弹层，焦点回到打开前的控件，与 Demo 相同。组字时不响应 Enter 和 Esc。对话框打开时，⌘K、⌘F 不响应。

#### 8.2 记录页

- 选择后调用 `getLocalResearch`，在记录页显示这一条，使用统一详情。旧页面保留在后面。
- 顶部写来源：“来自收藏”“来自 12月19日的检索：<问题>”“来自分析记录”。检索记录中已收藏的条目按第 4.1 节显示收藏中的版本。
- 分析记录直接打开“分析”标签，并展开该次分析，规则见第 5.3 节。条目已不存在时只显示分析，写“来源缺失”。
- 返回 `null`：“这条记录已不存在。”和“返回”。读取失败：“记录读取失败”和“重试”。不用标题相近的记录代替。

#### 8.3 菜单和快捷键

新文件 `src/main/unifiedMenu.ts` 只用于 `unified`。`applicationMenu.ts` 不变。菜单为中文：TheRSS、文件、编辑、显示、论文、窗口、帮助。

| 菜单项                               | 快捷键   | 命令                                                                         |
| ------------------------------------ | -------- | ---------------------------------------------------------------------------- |
| 显示：今日、周报、发现、资料库、统计 | ⌘1 至 ⌘5 | `show-today`、`show-weekly`、`show-discover`、`show-saved`、`show-analytics` |
| 编辑：查找                           | ⌘F       | `open-local-search`                                                          |
| 编辑：撤销                           | ⌘Z       | `undo`                                                                       |
| 论文：收藏或取消收藏                 | ⇧⌘D      | `save-selected`                                                              |
| 论文：不感兴趣                       | ⌘⌫       | `dismiss-selected`                                                           |
| 论文：分析                           | ⇧⌘A      | `analyze-selected`                                                           |
| 论文：撤销收藏或不感兴趣             | 不显示   | `undo-triage`                                                                |

- “所选”是打开的论文；没有时是有焦点的行；都没有时提示“请先选择一篇论文”。
- 焦点在文本框或搜索区的任何控件（输入框、范围、重试）上时，论文命令不执行。搜索弹层展开而焦点丢失时也不执行。
- 收藏状态还没有核对时，命令提示状态未知，不执行操作。
- **撤销。** 菜单的“撤销”先调用 `webContents.undo()`，再向页面发送 `undo` 命令：
  - 文字撤销只由前者完成，页面不用 `execCommand`。页面在 `beforeinput` 阶段拦下目标不是当前文本框的撤销和重做，因此 ⌘Z 只能改当前文本框。
  - 页面收到 `undo` 时，焦点在文本框或搜索区的按钮上就不执行；在其他位置执行第 2.3 节的唯一撤销动作。`undo-triage` 执行同一个动作。
  - 两者的先后没有保证，各自按当时的焦点判断。`undo` 命令不得把焦点移入文本框。
  - **限制：** 最近一次编辑属于其他文本框时，⌘Z 在当前文本框不做任何事。
- 对话框打开时，论文命令和撤销不执行。对话框不能关闭时，换页命令也不执行。
- “分析”命令只打开“分析”标签，把焦点放在“开始分析”；该按钮停用时放在说明文字。它不直接运行，因为会产生费用。
- “不感兴趣”只用于已收藏的条目，与旧界面相同。其他情况提示“不感兴趣现在只用于已收藏的内容。”
- **已在真实窗口确认：** ⌘⌫ 在文本框中由文本框处理；⇧⌘Z 正常重做；⇧⌘D 和 ⇧⌘A 在文本框中由命令函数忽略。

### 9. M2-5 写入知识库和分享

**复用：** `previewLlmWikiPromotion`、`confirmLlmWikiPromotion`、`cancelLlmWikiPromotion`、`getLatestLlmWikiPromotion`、四个 Inbox 方法、`openLlmWikiNote`、`openReaderInObsidian`（`src/shared/api.ts:169-192`）。界面规则参照 `src/main/appkit/modals.ts` 和 `inboxModal.ts`。**缺少：** 新界面的对话框；第 7 节 `shareLink`。主进程的预览、确认和写入代码不改。

#### 9.1 提升和采集

流程固定为：说明（只有提升）→ 准备预览 → 预览 → 系统确认 → 结果。每一步的回复按请求编号和 `previewId` 核对，甲的迟到回复不能出现在乙的对话框中。

1. **说明。** 准备预览会下载全文并运行本机 Codex（`llmWikiVaultPrepare.ts:108-112`）。因此先显示“准备预览会下载全文，并运行本机 Codex，可能产生费用。这一步不写入知识库。”和“准备预览”。采集到 Inbox 没有外部调用，直接准备。
2. **准备。** 按第 4.1 节取得条目。没有 `sessionId` 时省略这个参数，不传 `null`；值为 `undefined` 视同没有这个字段。显示“正在准备预览”、标题和带版本的编号（来源见第 4.2 节；预览只返回去掉版本的编号）。
3. **准备中关闭。** 这次准备作废。预览返回后，如果有 `previewId`，立即取消它，不留下可以确认的预览。同一条目再次打开时，在旧的准备结束之前显示“正在结束上一次准备”，停用“准备预览”。因此同一条目不会同时运行两次 Codex。
4. **预览。** 只显示接口实际提供的内容。预览和结果中的条目标题以主进程的预览为准：

| 内容                                   | 提升                 | Inbox                |
| -------------------------------------- | -------------------- | -------------------- |
| 目标                                   | 知识库               | 知识库的 Inbox       |
| 等级、选择原因、PDF 页数和大小         | 有                   | 没有，不显示         |
| 来源、类型和地址                       | 编号和标题           | 有                   |
| `intendedPaths`                        | “将创建或修改的路径” | “将创建或修改的路径” |
| 证据范围、失效时间                     | 有                   | 有                   |
| 默认收起的“技术详情”：校验值和预览编号 | 有                   | 有                   |

接口没有区分新建和修改，因此预览不区分；结果中才分开列出。不能写入时标题为“现在不能写入”，列出原因，没有确认按钮。这种预览没有编号，关闭时不调用取消接口。

5. **确认。** “写入知识库…”调用确认接口，由主进程显示现有的系统对话框。系统对话框的文字、按钮和默认的取消不变。每个预览只能确认一次。已过失效时间时停用确认，提供“重新准备预览”。
6. **取消。** 关闭对话框、点击“取消”、或在系统对话框中选择 Cancel，都不写入知识库，显示“已取消，没有写入知识库。”。主进程返回 `skipped` 回执并保存在本机数据库中，提升还会在知识库之外暂存 PDF，取消后删除。因此全文只承诺“没有写入知识库”。
7. **确认期间。** 从调用确认接口到返回为止，对话框不能关闭；Esc、换页、搜索、菜单命令和其他写入都停用。
8. **结果。** 按回执显示：

| 回执或结果         | 标题                                                       | 内容                                         |
| ------------------ | ---------------------------------------------------------- | -------------------------------------------- |
| `completed`        | “已写入知识库”                                             | 已创建、已修改的路径，审计记录               |
| `partial`          | “写入没有全部完成”                                         | 已创建、已修改的路径和原因                   |
| `blocked` 等其他值 | “没有完成写入”                                             | 回执中的路径和原因；没有路径时不推测         |
| `skipped`          | “已取消，没有写入知识库。”                                 | 无                                           |
| 调用失败，没有回执 | “没有得到写入结果，不能确认是否写入文件。请先检查知识库。” | 预览中的路径；“重新检查”收录状态，不自动重试 |

9. 只要调用过确认接口，不论成功还是失败，都重新检查该论文的收录状态，规则见第 6.4 节。

再次打开时，先用 `getLatest…` 显示上次结果，再提供“准备新的预览”。上次结果为 `skipped` 时不显示。上次回执为 `running` 时，按上表“没有回执”的文字显示。

- “重新检查”不接受准备预览之前已经观察到的回执。成功回执还要与本次预览的审计路径和写入路径相符。
- 上次结果不能确认时，提示一直保留在“准备预览”和确认按钮附近，直到结果得到确认。

#### 9.2 Obsidian 和分享

- 报告论文使用第 5.5 节的完整详情。有可用笔记时打开笔记：`expectedTarget` 为 `noteToken`，并传编号。否则打开这一期报告：`expectedTarget` 为 `editionToken`，**不传编号**。两者都传产生详情时的 `sourceScope`，`format` 为实际读取的格式。字段参照 `useReportReaderMutations.ts:299-330`。
- `obsidianEnabled` 为假时停用，说明“Obsidian 跳转已关闭。请在原界面的设置中打开。”
- 本机条目按第 6.4 节的表决定能否打开，使用 `openLlmWikiNote`。
- 没有可以打开的文件时停用，说明原因。失败时提示“Obsidian 没有打开。请重试。”
- 分享内容只有标题和 `https:` 地址。不包含摘记、分析、本机路径或检索问题。

### 10. 隔离试用

**目标：** 使用者在一个窗口中走完：检索、一个来源失败、只重试该来源、取消、分析、摘记、周报跳转、搜索、写入测试知识库。

**总规则：** 没有打包的应用只要有任何试用标记，条件就必须全部满足。不满足就拒绝启动或拒绝操作，**绝不退回真实服务**。打包应用忽略全部标记，没有试用功能。本节由 M2-A 完成。

#### 10.1 启动前核对

新文件 `src/main/trial/guard.ts`。`index.ts` 在主脚本顶层、`app.whenReady()` 之前**同步**调用它，因为 M2-A 实测，`ready` 之后 Chromium 已经写入用户数据目录。`new Database` 之前，再核对一次父目录，并把 `profile`、`stage` 和 `vault` 逐一与 `folderIdentities` 核对，因为打开数据库后会立即修改没有完成的回执。

- **试用标记：** 设置了 `THERSS_TRIAL_FIXTURES`（任何值），或命令行有 `--therss-trial-id`。
- **没有标记：** 正常启动，不加载 `src/main/trial/` 中的其他文件。开发、`web`、`appkit` 和 `unified` 路线的行为都不变。
- **有标记：** 依次检查下面各项。任何一项不满足，就在标准错误输出中写一行原因并以非零代码退出。此时 Chromium 还没有写入用户数据目录，TheRSS 不打开数据库，不创建窗口，不写入文件。

1. `THERSS_TRIAL_FIXTURES` 为 `1`，命令行恰好有一个 UUID 格式的试用编号。
2. 路线为 `unified`；没有 `THERSS_E2E_FIXTURES`；没有 `ELECTRON_RENDERER_URL`，因为试用只加载构建后的页面。
3. 用户数据目录的父目录直接位于系统临时目录的真实路径中，名称以 `therss-unified-trial-` 开头，属于当前用户，不是符号链接。
4. 父目录中的 `trial.json` 版本、编号、目录和 inode 与实际相符，编号与命令行相同，并且有完整的 `folderIdentities`。
5. 用户数据目录恰好是 `<父目录>/profile`，`THERSS_LLM_WIKI_PATH` 恰好是 `<父目录>/vault`，暂存目录恰好是 `<父目录>/stage`。三者都是属于当前用户的真实目录，不是符号链接，身份与 `folderIdentities` 中的同名项相同。
6. `vault/.therss-trial` 是普通文件，内容为同一个试用编号。
7. `profile` 中的 `therss.sqlite` 以及它的 `-wal`、`-shm`、`-journal` 文件，要么不存在，要么是属于当前用户、只有一个硬链接的普通文件。合法试用因此可以重新启动。

通过后得到 `TrialGuard`，其中保存父目录、`profile`、`vault` 和 `stage` 的设备号和 inode。

**试用脚本。** M2-A 同时修改 `scripts/trial-unified-ui.mjs`：应用的环境变量多设 `THERSS_TRIAL_FIXTURES=1`；`createTrial` 用不接受已有目录的方式创建 `stage`，权限 0700，并在创建 `profile`、`stage` 和 `vault` 后立即用 `folderIdentity`（`scripts/trial-private-folders.mjs`）取得三者的设备号和 inode，写入 `trial.json`；`fillTrial` 写入合成知识库和 `.therss-trial`，并传入 `weeklyHistory: true`（在 M2-B 实现前不起作用）。因此 M2-A 合并后，`npm run trial:unified` 已经使用模拟服务，更早版本的脚本会被第 1 项拒绝。

**目录身份。** `trial.json` 增加可选对象 `folderIdentities: { profile, stage, vault }`，版本号不变，以后的改写都保留它。

- 格式上可选，只是为了能读取旧试用。新脚本创建的试用必须有这个对象，并且三项齐全。
- 没有这个对象的旧试用可以查看状态和停止，不能重新启动：第 4 项会拒绝。

`trial.json` 另外只增加两个可选字段：

- `sessionRecord: true`：表示这个试用的应用会记录 `session` 目录，见下文和第 10.2 节。
- `problem`：一段文字，只用于记录保留现场的原因，不参与身份判断。

**Chromium 的数据目录。** 首次核对通过后、`ready` 之前，应用在试用目录内新建一个名称随机的私有目录（0700），并把 `sessionData` 指向它。应用把它的名称和身份写入 `stage/session.json`。它随试用目录清理。普通启动不变。数据库是否存在，在打开数据库前的身份核对中一并判断。

- 受控退出和 `--stop` 在 Chromium 保存数据之前，核对这个目录的身份。不符时直接结束进程，不保存浏览器数据，并保留现场。
- **剩余风险（已记录）。** 核对和保存之间有很短的间隙；应用运行期间，Chromium 的后台写入也不经过核对。替换目录后运行 100 秒的实测（各一次）：空闲时，约 10 秒后 `Local State` 和 `Preferences` 被覆盖，之后没有新变化；持续改变窗口大小并写入页面存储时，约 3 秒后新增 `Session Storage`，约 63 秒时它再次改变。运行 100 秒后再关闭的结果没有取得。

**窗口状态。** 试用的窗口位置、大小和最大化状态只放在内存中，不读取也不写入 `profile/window-state.json`。没有试用标记时，现有的保存方式不变。

`--no-build` 仍只供刚完成构建的自动测试使用。测试连接应用后，先确认 `TrialGuard` 的编号和控制对象存在，再执行任何操作。

#### 10.2 使用知识库和暂存目录前核对

适配器在确认和清理时使用准备时保存的目录（`llmWikiVaultAdapter.ts:67-90`、`llmWikiInboxAdapter.ts:337`），只在取得路径时核对不够。

- `TrialGuard.check()` 重新核对父目录、`vault` 和 `stage` 的设备号和 inode，三者不是符号链接，标记文件仍是同一编号。返回唯一允许的目录，否则抛出错误。
- 下列位置都调用它：取得知识库路径；两个适配器的准备之前；系统确认返回同意之后、确认之前；模拟租约执行 `begin` 时；清理暂存文件之前。提升的准备另外核对两次：模拟的 `codexAvailable` 返回之前，以及准备结束、返回预览之前。租约还要核对传入的根目录与允许的相同。
- 准备期间和确认前核对失败时，拒绝写入，不提供可以确认的预览。清理前核对失败时，不删除，也不抛出错误，只保留文件。否则已经写入成功的回执会变成错误（`llmWikiPromotionService.ts:287-289`）。
- Reader、旧日报、收录状态、打开笔记、诊断和合成文件都使用这个根目录。核对失败时，它们显示现有的“不可用”状态，不使用已保存的路径，也不使用默认路径 `~/Obsidian/llm-wiki`。
- 两个适配器用包装对象接入，真实适配器的代码不改。

**退出清理** 沿用 M2-0 的做法：先把试用目录原子改名到新的私有位置，再核对，全部相符才删除。M2-A 在 `removeTrial` 中增加一项：

- 改名之后、删除之前，核对新位置中的 `stage` 仍是属于当前用户的真实目录，并且身份与 `folderIdentities.stage` 相同。
- 换成了别的目录或符号链接、不存在，或者记录没有 `folderIdentities` 却有 `stage`，都算不符。没有 `folderIdentities` 也没有 `stage` 的是旧试用，按原规则清理。
- 不符时**不删除任何内容**，保留整个试用目录，并用现有的失败信息报告它现在的位置。`--stop` 不得显示“已删除”。
- 应用因 `SIGTERM` 以外的信号结束，或 `session` 目录的记录缺失或不符时，也保留试用目录，`--stop` 返回非 0。
- 下面两种情况没有 `session` 记录，但不算不符，按原规则清理：没有 `sessionRecord` 的早期试用；应用还没有创建 `session` 目录就已结束的新试用。新试用有 `session` 目录而没有记录时，保留试用目录。
- 这项核对和删除之间不等待其他操作。退出时只核对试用目录、`stage` 和 `session` 目录，不核对 `folderIdentities` 的另外两项；换入 `profile` 或 `vault` 位置的真实目录仍会随试用目录删除，换入的符号链接只删除链接。
- **剩余限制：** 已经退出的 `--keep` 试用，如果记录和目录之后又被同步改写，再次 `--stop` 仍返回 0。它不删除任何内容。

**已接受的风险（协调者，2026-12-27）。** 适配器在 `stage` 中创建的随机子目录和其中的 PDF，如果在准备或复制期间被替换，没有防护：可能写入、读取或删除换入的内容（`llmWikiVaultPrepare.ts:80,108-110,224-225`、`llmWikiVaultConfirm.ts:196,266-277`）。审查人的原评级是 HIGH（第 3 轮 T1），建议在 `src/core/integrations/` 中增加核对。协调者决定不为试用修改这些代码，因为它们也负责写入真实知识库。试用目录的权限是 0700，名称随机，只含合成数据；这种替换需要同一用户的另一个进程在几秒内完成。

#### 10.3 替换的服务

下表是全部替换项。M2-A 新增或改名任何主进程服务时，必须同时更新它。

| 服务                                                   | 现在的入口                                             | 试用中的行为                                                                                          |
| ------------------------------------------------------ | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| 检索计划：模型服务和本机工具                           | `index.ts` 的 `DiscoverPlannerService`                 | 固定计划                                                                                              |
| 22 个检索来源                                          | `DiscoverService`                                      | 固定结果，响应取消。每次新检索中 GitHub 第一次失败，重试成功                                          |
| 旧信息源刷新和单个来源刷新                             | `DiscoveryService`                                     | 拒绝，写“试用中不提供”                                                                                |
| 分析：模型服务和本机工具                               | `AnalysisService` 的两个调用函数                       | 固定的 Markdown，首行为“【模拟分析】不是对论文的真实评价。”                                           |
| 本机工具的查找和执行                                   | `LocalAgentService` 的 `resolveExecutable`、`execute`  | 显示为可用，不查找文件，不启动进程                                                                    |
| 模型服务的设置、密钥和连接测试                         | `ProviderService`、`testProvider`、`safeStorage`       | “模拟模型服务”，执行配置中没有密钥（`analysisService.ts:63` 需要它）。保存、清除和连接测试被拒绝      |
| GitHub 和 Hugging Face 凭证                            | `credentials`                                          | 总是空                                                                                                |
| 提升                                                   | `LlmWikiVaultAdapter`                                  | 真实适配器，写入试用知识库。替换下载 PDF、检查 PDF、运行 Codex 和租约脚本，`tempRoot` 为 `stage`      |
| 提升前查找 Codex                                       | `codexAvailable`（`llmWikiPromotionRuntime.ts:264`）   | 固定为可用并计数，不查找 `PATH`；返回前按第 10.2 节核对。它不经过 `LocalAgentService`                 |
| 采集                                                   | `LlmWikiInboxAdapter`                                  | 真实适配器，写入试用知识库。只替换租约脚本                                                            |
| 收录状态、打开笔记、旧日报、诊断、Reader               | `LlmWikiLibrary`、`LlmWikiDaily`、`createReaderWiring` | 真实代码，使用第 10.2 节的根目录和下面的外部打开替代                                                  |
| 选择文件夹（两个）、保存知识库路径、保存 Reader 文件夹 | `windowApplicationRuntime.ts:138-158`、设置接口        | 选择返回“已取消”。保存试用目录以外的路径被拒绝                                                        |
| 打开外部地址：新窗口链接、旧菜单、Reader、旧日报、收录 | 所有 `shell.openExternal`                              | 不打开。记录类型和主机名，显示系统消息“试用中不打开外部内容”和目标地址                                |
| 分享：`shareLink` 和旧的分享菜单                       | `ShareMenu`、`shareMenu`                               | 不打开系统菜单。`shareLink` 记录请求，显示系统消息，返回 `{ shown: true }`。旧右键菜单返回“没有操作”  |
| 系统确认                                               | `confirmPromotion`、`confirmInboxCapture`              | 使用真实的系统对话框，不自动同意。不能使用 `WindowApplicationRuntime` 的 `fixture` 参数，它会自动同意 |
| 页面                                                   | 窗口                                                   | 只加载 `file:` 地址；页面会话拦截其他请求                                                             |

**核对的时点。** 模拟服务中的目录核对，在测试控制放行并给出结果之后执行。模拟租约的 `begin` 也这样核对根目录。因此暂停期间发生的替换也能发现。

**底层拦截。** 创建任何服务和第一个窗口之前，先拦住下列调用：主进程的 `fetch`、Node 的 `http` 和 `https` 请求、Electron 的 `net`、`child_process`、`shell` 的打开函数、`ShareMenu` 和 `safeStorage`。被拦住的调用立即失败并按类计数。页面被拒绝的请求单独计数。正常试用中全部为 0。Electron 自己的辅助进程不经过 `child_process`，不计入。

主进程构建为 ES 模块，代码用具名导入取得 `spawn`（`localAgentService.ts:1`）。只替换模块对象的属性可能不起作用，因此每一类都必须用应用的真实调用路径证明能拦住。

**合成数据。**

- 新文件 `scripts/synthetic-wiki-vault.mjs` 创建两个适配器都要求的文件：`llmWikiVaultAdapter.test.ts:48-104` 的文件，加上 `llmWikiInboxAdapter.test.ts:41-68` 的 `Inbox/` 目录。`Automation_Runtime_Scopes.json` 同时登记提升和采集两组范围，两个适配器使用同一份合成租约脚本的校验值。文件已存在时停止，不覆盖。
- 试用数据库的 Reader 设置只把 `obsidian` 预设为打开，其余保持默认值，首次使用页不变。
- 模拟检索的第一篇论文与 12月20日日报中的“Sparse Memory Routing”编号相同，并带版本号，用来走通日报论文的分析和提升。PDF 的模拟内容与该版本一致。结果中至少有一个仓库，用于采集。
- M2-B 为合成报告增加可选参数 `weeklyHistory`：两期周报；最新一期 3 篇，其中两篇有来源日期，一篇没有；报告正文含一个行内公式和一个独立公式。

#### 10.4 测试控制

试用和 M2 的 E2E 使用同一套模拟服务，这样测试过的就是使用者看到的。

- 主进程中有一个控制对象，只有 `TrialGuard` 通过后才存在，不提供给页面。它可以：暂停和放行计划、每个来源、分析、PDF 和租约；指定某次调用的返回内容或错误；读取各服务和拦截的计数；读取记录下来的外部打开和分享。
- 没有测试控制时，计划约 1 秒，每批来源约 1 秒，分析约 2 秒。**测试不依赖这些时间。**
- M2 的 E2E 用 `e2e/support/unifiedTrial.ts` 启动，目录由 `createTrial` 和 `fillTrial` 创建，环境变量用试用脚本的允许清单。不使用 `isolatedEnvironment`，它会设置 `THERSS_E2E_FIXTURES` 并继承其他变量。
- 自动测试像 `e2e/unified-setup.spec.ts:12-28` 一样替换主进程的 `dialog` 函数，记录全部选项并返回指定的选择。真实的系统对话框只在人工试用中检查，两类证据分开记录。

#### 10.5 怎样认出是测试数据

- 页面顶部始终显示“试用：论文、检索、分析和知识库都是模拟数据，不连接网络。”不能关闭。它由 M2-B 加入；在此之前由窗口标题说明。
- 窗口标题为“TheRSS 试用”。计划和分析的执行方式名称以“模拟”开头。检索结果的标题以“【模拟】”开头。
- 主进程加载页面时加 `?trial=1`，页面只用它显示提示条。它不改变功能，也不能打开开关。

### Security

- 不执行来源内容中的脚本。来源、模型、计划、错误和知识库文字不写入 HTML。
- `unified.html` 的内容安全策略不变，不增加来源。
- 页面不接收密钥或密文。`getModelProvider` 返回的摘要含有 `baseUrl`，凭据方面只有 `hasCredential`（`providerService.ts:31-40`）。界面只显示名称和模型，不显示服务地址。
- 页面不能指定知识库路径、命令、文件名或系统对话框文字。三个新接口都用 zod 检查参数，并沿用现有的窗口来源检查。
- 实现、测试和试用都不读写 `~/Obsidian/llm-wiki` 和使用者的应用数据。

### Data ownership and evidence semantics

- 检索结果、分析和写入回执由主进程保存。页面只保存草稿、筛选、位置和运行状态。
- 摘要和仓库简介只是发现证据。分析始终写明“只依据摘要”或“只依据简介”；无法确定时写“无法核对依据”。
- 失败、部分完成、已取消、没有结果和没有检索是不同状态，文字不得混用。

### Migration and rollback

没有迁移。去掉 `THERSS_UI=unified` 即回到原界面。M2 写入的收藏、摘记、检索和分析都使用现有记录，旧界面可以读取；回退界面不会删除它们。每个步骤单独合并，可以单独撤销；撤销 M2-A 或 M2-B 前，先撤销依赖它的步骤。

### Observability/diagnostics

不增加日志，不记录问题、摘记或论文标题。来源错误显示在“检索详情”。写入结果显示现有回执编号和审计记录路径。

## 分工和合并顺序

```text
M2-0 公式（已合并，`5c5b174`）
  └─> M2-A 接口和主进程（先更新到 `5c5b174`，再改试用脚本）
        └─> M2-B 页面基础
              ├─> M2-1 周报 ─────────┐
              ├─> M2-2 详情 ─────────┤
              ├─> M2-3 发现 ─────────┼─> M2-6 试用和收尾
              ├─> M2-4 搜索和命令 ───┤
              └─> M2-5 写入知识库 ───┘
```

- M2-0 改动了 36 个文件，已逐个对照下表和归属规则第 8 条：每个文件或者有一个负责步骤，或者列为不改。
- M2-A 从 `d197237` 开始的工作树先更新到 `5c5b174`，再改试用脚本和它的测试，不覆盖 M2-0 对清理的修改。
- M2-B 在 M2-A 合并后开始，以 `5c5b174` 中的公式接入为基础。
- M2-0 增加了依赖 `temml`。每个工作树更新后，先运行 `npm ci` 再构建或测试。`unified-ui` 等使用者的试用窗口关闭后再运行。
- M2-1 至 M2-5 从同一个 M2-B 提交开始，各用自己的工作树，可以同时进行，按任意顺序合并。

### 每步的文件、接口和测试

路径省略前缀：`U/` 表示 `src/renderer/src/unified/`。单元测试与源文件放在同一目录，归同一步。

| 步骤              | 负责角色                                                                                | 独占文件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 对外接口                                    | E2E                                                                 |
| ----------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------- |
| M2-A 接口和主进程 | `core-retrieval-storage`；`ai-wiki-integration` 核对知识库模拟；`technical-pm` 核对签名 | `src/shared/{api,ipc,discoverHistory,shareLink}.ts`、`src/preload/index.ts`、`src/main/{index,windowApplication,windowApplicationRuntime,unifiedMenu}.ts`、`src/main/windowState.ts` 和 `windowState.test.ts`（只限试用的内存状态）、`src/main/trial/**`、`src/core/storage/{researchRepository,localPaperStore,discoverHistoryStore}.ts`、`src/core/security/redactSourceError.ts`、`src/core/storage/{discoverSnapshotStore,sourceHealthStore}.ts`（只改错误文字的读取）、`src/core/discover/discoverService.ts`（只改 `boundedError`）、`scripts/synthetic-wiki-vault.{mjs,d.mts}`、`e2e/support/unifiedTrial.ts`；更新到 `5c5b174` 后：`scripts/trial-unified-ui.{mjs,d.mts}`、`scripts/trial-private-folders.mjs`（只复用 `folderIdentity`；确有需要才改）、`e2e/unified-trial*.spec.ts`、`e2e/support/trialHarness.ts`；新文件 `scripts/trial-session.mjs`、`scripts/trial-processes.mjs`、`src/main/llmWikiCacheAfterWrite.test.ts`、`src/main/unifiedInterfaces.test.ts`（合并后由协调者指定修改人） | 第 7.1 节、第 10 节                         | `e2e/unified-interfaces.spec.ts`、`e2e/unified-trial-guard.spec.ts` |
| M2-B 页面基础     | `native-ui`                                                                             | `U/UnifiedApp.tsx`、`U/UnifiedApp.test.tsx`、`U/main.tsx`、`U/boundaries.test.ts`、`U/unifiedApp.testSupport.tsx`、`U/app/**`、`U/components/**`、`U/icons/**`、`U/shell/**`、`U/today/**`、`U/paper/` 顶层文件（含 `PaperPane.test.tsx`）、`U/copy/{zh,reasons}.ts`、`U/weekly.testSupport.tsx`、`U/styles/{tokens,base,controls,shell,list,reader}.css`、全部占位文件、`scripts/synthetic-reader-reports.{mjs,d.mts}`、`e2e/support/{unifiedApp,unifiedReading,unifiedParts}.ts`、现有 `e2e/unified-{today,setup,layout,offline,route,formulas}.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 第 7.2 节                                   | `e2e/unified-shell.spec.ts`                                         |
| M2-1 周报         | `native-ui`                                                                             | `U/weekly/**`、`U/copy/weekly.ts`、`U/styles/weekly.css`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `WeeklyPage`                                | `e2e/unified-weekly.spec.ts`                                        |
| M2-2 详情         | `native-ui`；分析由 `ai-wiki-integration` 核对                                          | `U/paper/{relations,notes,analysis,reading}/**`、`U/copy/detail.ts`、`U/styles/detail.css`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 三个标签、`useReadingEntries`               | `e2e/unified-detail.spec.ts`                                        |
| M2-3 发现         | `native-ui`                                                                             | `U/discover/**`、`U/copy/discover.ts`、`U/styles/discover.css`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `DiscoverPage`、`DiscoverController`        | `e2e/unified-discover.spec.ts`                                      |
| M2-4 搜索和命令   | `native-ui`                                                                             | `U/search/**`、`U/commands/**`、`U/copy/search.ts`、`U/copy/search.test.ts`、`U/styles/search.css`；M2-A 合并后：`src/main/unifiedMenu.ts`（只改“撤销”一项）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `SearchBox`、`RecordPage`、`useAppCommands` | `e2e/unified-search.spec.ts`                                        |
| M2-5 写入知识库   | `ai-wiki-integration`                                                                   | `U/wiki/**`、`U/copy/wiki.ts`、`U/styles/wiki.css`、`e2e/support/unifiedWiki.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `useWikiEntries`                            | `e2e/unified-wiki.spec.ts`、`e2e/unified-wiki-results.spec.ts`      |
| M2-6 试用和收尾   | `release-devops`；报告和状态由 `technical-pm`                                           | 从 M2-A 接手：`scripts/trial-unified-ui.{mjs,d.mts}`（只改试用步骤的说明）、`e2e/unified-trial*.spec.ts`、`e2e/support/trialHarness.ts`（`scripts/trial-private-folders.mjs` 不接手，从 M2-A 合并后冻结）；从 M2-5 接手：`e2e/unified-wiki.spec.ts` 的 B6 中两处 `trial.stage` 断言，改为精确清单 `["session.json"]`，因为第 10.1 节在 `stage` 中写入 `session.json`；`M2_REPORT.md`、`GOALS.md`、`task_plan.md`、`docs/UNIFIED_UI_SPEC.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 无                                          | `e2e/unified-security.spec.ts`、`e2e/unified-m2-flow.spec.ts`       |

### 归属规则

1. 一个文件只有一个负责步骤。并行步骤需要修改别人的文件时，停止该部分，向协调者说明文件、签名和原因。由该文件的负责步骤修改并先合并，其他工作树再更新。
2. M2-B 合并后，它的文件冻结。M2-A 的文件从 M2-A 合并后冻结；例外是 `unifiedMenu.ts` 的“撤销”一项，由 M2-4 修改。
3. `src/main/index.ts` 现有 708 行，上限 800。M2-A 只加启动核对、选择和传参。试用代码都在 `src/main/trial/` 中，按职责分文件：启动核对、模拟服务、知识库包装、底层拦截、测试控制。每个文件不超过 800 行。
4. 文案按区域分文件。`boundaries.test.ts` 改为允许 `U/copy/*.ts` 含中文，其他文件仍然禁止。
5. 图标由 M2-B 一次加入，来自 M1 记录的同一上游提交：`add`、`remove`、`arrow_back`、`chevron_left`、`chevron_right`、`delete`、`edit`、`description`、`article`、`code`、`folder`、`history`、`newspaper`、`tune`、`refresh`、`visibility_off`、`share`。
6. **占位内容。** `DiscoverPage` 列出最近一次会话的条目，点标题即可在统一详情中打开。`AnalysisTab` 有标题和一个停用的“开始分析”。`RecordPage` 显示条目标题。其他占位只显示名称。占位文件建立后移交给表中的步骤，此后 M2-B 不再修改。
7. **只准替换下面这些现有断言**，因为它们描述的是 M1 的状态。替换后仍写精确的期望，并继续断言没有多余内容：
   - M2-A，`e2e/unified-trial.spec.ts:124-131,464-475`：应用的变量清单只多 `THERSS_TRIAL_FIXTURES`，构建和守护进程不增加；页面地址只多 `?trial=1`。
   - M2-A，同文件第 169 行：`vault` 的内容恰好等于合成报告加合成知识库的文件清单；试用目录恰好多一个空的 `stage`。
   - M2-A，`e2e/unified-trial-cleanup.spec.ts:240`：`toHaveLength(3)` 改为精确清单 `profile`、`stage`、`trial.json`、`vault`。同一文件中只因增加 `stage` 而改变的数量断言也可以改。
   - M2-A，`e2e/unified-trial.spec.ts` 的“应用提前退出或窗口没有出现时……”：只改两个试用目录都已删除的断言。被 `SIGKILL` 结束的试用保留，并核对记录的原因；窗口没有出现的试用仍须删除。测试名称随之修改。
   - M2-B，`UnifiedApp.test.tsx` 的后续页面和停用的搜索框，`PaperPane.test.tsx` 的后续标签说明。键盘、导航、焦点和关闭论文的断言保留。
   - M2-B，`U/today/todayController.test.ts` 的 `drops a setup action that ends after dispose`：配置读取次数由 2 改为 3，因为保存前要读取最新设置（第 2.1 节）。同时增加断言：控制器关闭后，这个次数不再改变。其余断言保留。
   - M2-B，首次设置和文件夹问题页的文字断言：只把“日报文件夹”改为“报告文件夹”。
8. 不改：`U/formula/**`、`U/styles/formula.css`、`src/renderer/src/reading/**`、`src/shared/reader*.ts`、`package.json`、`package-lock.json`、`electron.vite.config.ts`、`vitest.config.ts`、`assets/**`、`scripts/smoke-packaged-app.mjs`（M2-0 的文件和它用到的配置，包括 `src/shared/readerMath.ts`；发现缺陷时按第 1 条处理，由协调者指定修改人）；旧 web 页面、`reportReaderMutationStore.ts`、`src/main/appkit/**`、`src/main/applicationMenu.ts`、`src/main/interfaceRoute.ts`、`src/main/e2eFixtures.ts`、`src/main/llmWikiRuntimeWiring.ts`、`src/core/integrations/**`、`src/core/{analysis,agents,models}/**`、`src/core/discover/**`（`boundedError` 除外）、`src/mcp/**`、`native/**`、`src/renderer/unified.html`。
9. `src/shared/`、`windowApplication.ts`、`src/preload/`、`e2e/` 和 `scripts/` 平时归其他角色。本表把列出的文件交给对应步骤，只限本文写明的改动，并优先于 `roster.json`。

## Uncertainty Reducer

- **Change class:** 新的用户可见界面、三个 IPC 接口、一套试用模拟。
- **Chosen artifact:** 已定稿的 Demo，加 M2-A 的接口测试和 M2-B 的占位页面。
- **Question it must answer:** 多个页面能否共用一个详情和一个写入通道；真实知识库适配器能否只写入试用目录。
- **What it does not prove:** 真实来源的速度和失败方式、真实模型的结果、VoiceOver、使用者的使用体验。

需要最先验证的六点，任何一点失败都先修订契约：

1. M2-A：启动核对先于 `ready` 和数据库运行；用户数据目录和命令行编号都能在此时取得。
2. M2-A：每一类底层拦截都能拦住应用真实路径上的调用，包括具名导入的 `spawn`。
3. M2-A：真实适配器在合成知识库中完成一次提升和一次采集，并在取消后知识库没有变化。
4. M2-A：`ShareMenu` 能在本窗口打开。
5. M2-B：两个控制器共用 `ReaderSource` 和 `ReaderWrites` 时，写入顺序正确，互不清空对方的状态。
6. M2-4：真实窗口中文本框的 ⌘Z 和 ⌘⌫。已确认，见第 8.3 节。

## Frozen Acceptance Contract

### 验收样例和自动测试

E2E 使用第 10 节的模拟服务、合成报告和一次性目录。测试名以编号开头。时间点用第 10.4 节的暂停和放行控制，不用固定等待。

| #   | 验收样例                                                                         | 自动测试                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | 一个来源失败、其余成功：结果可用，上方显示失败来源；只重试该来源，不重新生成计划 | `e2e/unified-discover.spec.ts`「B1」：只选 4 个来源。显示 arXiv 结果和“1 个来源没有完成：GitHub（失败）”。重试后出现 GitHub 结果，提示消失，原来的 arXiv 结果仍在并能打开。计划服务共 1 次，GitHub 2 次，其他三个各 1 次，没有选的 18 个为 0 次；新旧会话的计划和输入校验值相同                                                                                                                                                                                                                                                                                                                                    |
| 2   | 取消检索后，已返回的结果保留                                                     | 同文件「B2」：选 8 个来源，不含固定失败的 GitHub。放行第一批（含 arXiv），暂停第二批，显示“已完成 4 / 8 个来源”后点击“取消”。arXiv 结果出现，写“检索已取消。4 个来源没有完成。”；重新启动后显示同一个会话编号和相同结果                                                                                                                                                                                                                                                                                                                                                                                            |
| 3   | 从周报条目打开来源日报，再返回原来的位置                                         | `e2e/unified-weekly.spec.ts`「B3」：列表和笔记的长度都足够滚动。滚动两处并**先断言两个滚动值都大于 0**，再点击来源日期。显示“12月17日”和编号相同的论文。点击“返回周报”后，期次、论文、标签、两个滚动值和来源日期按钮的焦点都与离开前相同。在列表隐藏的窄窗口中，从阅读区的来源日期再走一次。在“摘记”标签中用已有的摘记再走一次 → M2-6                                                                                                                                                                                                                                                                              |
| 4   | 编辑摘记时切换论文，草稿不丢失                                                   | `e2e/unified-detail.spec.ts`「B4」：论文甲已有两条**文字相同**的摘记。① 在甲写新草稿，再编辑甲的第二条，改动文字和分类但不保存；切到乙写另一份草稿；经过周报和发现的占位页后返回甲。编辑中的文字和分类、甲的新草稿、乙的草稿都在。② 保存编辑：数据库中只有该序号改变，甲的新草稿仍在；再保存新草稿，只清空甲。③ 再次编辑时，测试用预加载接口在最前面插入一条，然后保存：真实的 IPC 错误显示为冲突，出现“另存为新摘记”，数据库没有被改写；另存只在末尾加一条。④ 测试只改分类后按 Esc，以及上次保存的回执迟于下一次编辑到达：两种情况下编辑内容都保留。每一步都核对数据库中的整份数组。经过真实的周报和发现页 → M2-6 |
| 5   | ⌘K 和 ⌘F 聚焦同一搜索框；选择本机结果后，在应用内打开准确记录                    | `e2e/unified-search.spec.ts`「B5」：两种方式都聚焦同一个输入框。准备两条**标题完全相同、编号不同**的记录，来自两次检索（同一次检索会按标题去重）。选择第二条，打开的编号与所选相同，没有外部打开。返回后文字、范围和结果都在，焦点在搜索框                                                                                                                                                                                                                                                                                                                                                                         |
| 6   | 写入测试知识库前显示预览和系统确认；取消后没有写入知识库                         | `e2e/unified-wiki.spec.ts`「B6」，提升和采集各一次：核对第 9.1 节表中显示和不显示的字段。系统对话框有 Cancel，并且是默认项和取消项。在预览中取消、在系统对话框中取消，两次都比较整个知识库的文件清单和校验值，完全相同。然后同意一次：新建和修改的文件集合与回执完全相同，并且都在预览的路径中；数据库中的最后回执为 `completed`                                                                                                                                                                                                                                                                                   |

### 方案第 4.2 节 M2 项和测试的对应

论文提升和 Inbox 采集：B6。取消：B2。只重试未完成的来源：B1。周报跳到日报并返回：B3。其余：

| 方案中的功能                         | 测试和必须看到的结果                                                                                                                                                                                                                                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Obsidian、分享                       | `unified-wiki`「C1」：分别检查四种目标。分享只有标题和地址；收录论文打开记录中的笔记；日报论文有笔记时打开笔记，没有时打开这一期报告。每次核对目标文件，没有实际打开。关闭 `obsidian` 后停用并写明原因                                                                                                                   |
| 纯文本、JSON/Markdown                | `unified-detail`「C2」：纯文本包含第 5.5 节列出的各部分和笔记的最后一行；“复制”的内容与显示相同。换格式后列表和详情都用新格式；“恢复自动”和换期后回到设置值。所选格式没有文件时，从真实页面恢复自动 → M2-6                                                                                                               |
| 收录状态、重新检查、筛选             | `unified-discover`「C3」：第 6.4 节表中的状态各一条，列表、详情和筛选一致；单独重新检查一篇，只有它改变；整批失败时筛选停用。提升后变为“已收录” → M2-6                                                                                                                                                                   |
| 完整周报                             | `unified-weekly`「C4」：标题为实际覆盖日期；正文的第一段和最后一段都在，其中的公式已排版；关闭后焦点回到“查看完整报告”                                                                                                                                                                                                   |
| 检索详情、来源失败提示               | B1、`unified-discover`「C5」：默认收起。展开后逐项核对第 6.5 节的全部内容，包括排除的关键词、主题、语言、理由、输入校验值和 `constraintGroups`。重试后检索时间改变，计划生成时间不变                                                                                                                                     |
| 时间、类型、排序                     | `unified-discover`「C6」：条目时间正好在 7 天和 30 天的界限内外各一条；三种类型混合；两条同分、两条同时间。核对每种筛选的顺序和“显示 n / m 条”，清除后恢复                                                                                                                                                               |
| 摘记分类                             | `unified-detail`「C7」：四种分类保存后，旧 Reader 能读出相同分类。只改分类也能保存；编辑时保留原分类                                                                                                                                                                                                                     |
| ⌘K、⌘F、⌘1–5                         | B5、`unified-search`「C8」：逐个按键。每次只有一个可见页面，只有对应的导航项为当前项                                                                                                                                                                                                                                     |
| 保留草稿、“尚未检索”                 | `unified-discover`「C9」，在真实的发现页运行，不用替身：改写问题后出现提示，换页返回后文字和提示都在，改回原文后消失。用最近检索替换草稿，再撤销，文字恢复。替换后再输入新问题，“撤销”消失；先把焦点移出输入框再按 ⌘Z，新问题不变，检索调用 0 次。焦点在输入框中时，⌘Z 仍是文字撤销。同一条测试经过真实的 ⌘Z 命令 → M2-6 |
| 过期、来源缺失、旧格式               | `unified-detail`「C10」：**真实过期**：分析后，从内容不同的新检索重新收藏同一条目，顶部和该行都显示“已过期”。**旧格式**：启动前写入一次性数据库。来源缺失不能由正常删除产生（分析会随条目一起删除，`researchSchema.ts:97-100`），由 `AnalysisTab.test.tsx` 注入状态检查。每种都核对展开的正文是该条分析的正文            |
| 菜单命令：收藏、忽略、分析所选、撤销 | `unifiedMenu.test.ts`；`unified-search`「C11」：收藏后星标改变；不感兴趣后条目状态改变；撤销一次恢复，第二次没有动作；焦点仍在原来的行。“分析”打开对应标签，分析服务调用 0 次。焦点在“开始分析” → M2-6                                                                                                                   |
| 右键菜单                             | `unified-shell`「C12」：详情打开的是甲，在乙的行上打开菜单并标为已读、收藏，只有乙改变。菜单打开后乙从列表消失，菜单关闭，不执行。用键盘打开，关闭后焦点回到该行。条目与“更多”一致                                                                                                                                       |

### 其他测试

- **步骤之间的数据。** 并行步骤的 E2E 不依赖其他并行步骤的页面。需要检索结果时，通过预加载接口调用模拟检索，再从占位列表或日报论文进入。按标题按钮的无障碍名称定位，这样占位被替换后测试不变。写有“→ M2-6”的场景跨越步骤，本步用前面的替代测试，完整场景由 M2-6 检查。
- **每步的新控件** 都检查 820×600、150% 缩放、2,000 字的问题或很长的标题、输入法组字、减少动态效果和键盘操作（界面规格第 8、9 节）。不出现横向滚动。`unifiedReading.ts` 的 `resizeTo` 允许实际宽度与 `width / zoom` 相差小于 1。
- **RED verifier：** 每步先写测试并记录失败，原因必须是功能不存在。A1 至 A10、旧界面和 M1 试用的隔离、停止、清理测试始终通过；只有归属规则第 7 条列出的断言可以替换。

**M2-A 试用隔离**（`guard.test.ts` 和 `e2e/unified-trial-guard.spec.ts`）

- 第 10.1 节的每一项单独不满足时都拒绝启动，退出码不为 0，没有窗口。包括只有变量、只有编号（旧试用脚本的启动方式）、`web` 路线带变量、两个模拟变量同时设置。
- `folderIdentities` 不存在、缺少任何一项或格式不正确时，拒绝启动。`profile`、`stage`、`vault` 分别换成同名的真实目录，时点为启动前，以及启动核对之后、打开数据库之前：都拒绝，不打开数据库，替换目录的文件清单和校验值不变。没有这个对象的旧试用能查看状态和停止，重新启动被拒绝。
- 移动窗口、改变大小和最大化后，`profile` 中没有 `window-state.json`。没有试用标记时仍然保存。
- `session` 目录在启动后被替换：`--stop`、关闭窗口和菜单退出都不改动替换目录，保留试用目录，`--stop` 返回非 0。应用因 `SIGTERM` 以外的信号结束，或记录缺失、不符时，结果相同。
- 用另一个临时目录作哨兵，其中已有数据库和没有完成的回执。分别用用户数据目录、数据库文件、每个伴随文件的符号链接、数据库的硬链接和 `stage` 的符号链接指向它：都拒绝启动，哨兵目录的文件清单和校验值不变。合法试用关闭后可以重新启动。
- 没有标记时，三条路线都使用真实服务的构造函数。打包应用忽略两个标记。
- 两个适配器各测：预览之后删除标记，把 `vault` 换成同路径的新目录、符号链接或另一次试用的目录，然后同意确认。写入被拒绝，原目录和替换目录的全部文件不变。模拟租约 `begin` 时再换一次，结果相同。提升准备期间，分别在 `codexAvailable` 返回前和准备结束前替换：没有可以确认的预览，知识库和替换目录不变。
- `stage` 分两个时点换成新目录或符号链接。确认前已替换：拒绝写入，知识库不变；取消和等待失效时也不报错。写入成功后、清理前才替换：回执仍为 `completed`。两种情况下，应用和试用退出都不删除替换目录中的任何文件。
- 退出清理：试用目录在核对后被替换时，保留换入的目录并报告位置。`stage` 分别换成真实目录、符号链接，以及被移走时：整个试用目录保留，报告的位置真实存在，替换目录和链接目标的文件清单与校验值不变，`--stop` 不说已删除。正常试用，以及没有 `folderIdentities` 也没有 `stage` 的旧试用，都能完整删除。M2-0 的清理测试保留。
- 第 10.3 节的每一行都有测试，包括不经过界面、直接从预加载接口调用旧刷新、旧右键菜单、旧日报打开、连接测试、保存服务、选择文件夹和保存试用外的路径。
- 底层拦截：每一类用一个无害的反例，经应用的真实调用路径证明调用被拦住并计入该类，`child_process` 必须经过 `executeBoundedCommand`。应用中没有现成调用者的类别（例如 Node `http`、`https` 和 Electron `net`），在同一构建的主进程中直接调用真实 API。另开一次正常试用走完上一条，全部计数为 0。

**M2-A 接口**

- 三个接口：正常、空、非法参数、多余参数、子帧、没有绑定的窗口、已关闭的窗口，以及调用开始后窗口消失。返回对象恰好只有第 7.1 节的字段。`shareLink` 拒绝含用户名的地址和多余字段。
- `getRecentDiscover` 覆盖重复问题、无结果会话、时间相同和超过 5 条。
- `findLocalPaper` 覆盖 v2 和 v10、指定版本、没有版本号、相似编号（`2612.2410` 和 `2612.24109`）、只有检索结果、已收藏，以及相同编号的非 arXiv 来源。
- 敏感片段：第 7.1 节的每一种，单独出现、多个同时出现和被 500 字上限截断。新错误检查进度事件、返回的会话和数据库。直接写入一次性数据库的旧记录检查：打开最近一次和较早的检索、只重试另一个来源后的新会话和它的数据库行、收藏后返回的 dashboard。旧行的原文没有改变。本机用户目录的路径含空格、在引号中或写成 `file:` 地址时，从路径开始到行尾都不出现；原来要求保留同一行中路径之后文字的样例，按这条规则修改。普通错误文字逐字相同，包括 `Unexpected token <`、`sk-learn` 和不含用户名、查询参数的网址。
- 确认提升后，正在进行的旧扫描完成得更晚，新的查询仍返回写入后的状态。
- 执行前后比较数据库结构，完全相同。旧菜单模板的快照不变。

**M2-B**

- 换页后控制器、滚动位置都在；隐藏的页面不响应 Esc 和快捷键，也不能得到焦点。两个阅读区的目录互不影响。
- `ReaderSource`：日报写入在途时首次打开周报；两次配置请求逆序返回；一页保存设置时另一页刚改过另一个字段；来源从甲到乙再到甲。核对数据库、两页的状态和配置读取次数。
- 日报开关：合成周报中有一篇论文只能通过日报取得笔记和来源日期。关闭日报后，周报重新读取，该论文的显示随之改变；关闭之前发出的周报回复迟到，不改变显示；重新打开后恢复。两页的已读写入次数不增加。
- `ReaderWrites`：同一篇在两页连续做相反操作；失败时另一页还有排队的操作；失败后只重读一次。冲突的两种精确形式得到 `conflict`；来源改变、校验错误和多一个字符的文字得到 `failed`。
- 撤销：来源改变后点击旧的“撤销”和 ⌘Z，回到原来源后再试，都不写入；执行一次后不能再执行。
- `Triage`：记录页取消收藏后返回发现页，星标正确；快速点击两次只写一次；旧列表晚到不覆盖；写入失败；条目不在收藏列表的前 100 条中。
- **旧检索不改写收藏**：在 `e2e/unified-shell.spec.ts` 中用真实的预加载接口、主进程和数据库驱动 `createTriage`。准备两对同一编号、同一版本、内容不同的检索结果：论文用于分析和提升，非论文用于采集。每次比较 `discovery_item` 的整行。
  - 已收藏甲，用乙分析、准备提升后取消、准备采集后取消，写入失败：整行不变。
  - 列表的星标为假、数据库为已收藏时，收藏和三种操作都不带 `sessionId`，整行不变。
  - 取消收藏甲，再用乙操作。分别在核对暂停时、调用发出后和取消预览后，用 ⌘Z 和“撤销”按钮撤销：核对暂停时不执行；调用发出后动作和按钮都已消失，条目不会变为已收藏。
  - 核对失败时三种调用都为 0 次。
  - 用真实按钮完成同样的分析、预览和取消 → M2-6。
- `LocalPapers`：先从菜单查询再打开标签，只查询一次；换论文；失败后重试；作废后，旧的空结果迟到。
- `FormulaText`：`$x$`、`\(x\)` 和同一行的 `$$x$$` 已排版；其余文字与原文逐字相同，包括 `# 标题`、`- 项目`、`*星号*`、链接、行内代码、`$5 到 $10`、多个空格和换行；跨行公式和超过数量限制的公式显示原文。`e2e/unified-formulas.spec.ts` 始终通过。
- 返回目标：第 1 节的每种替换和作废条件；跳转没有完成就返回；来源改变后返回。对话框的焦点、Tab 循环、Esc 顺序和不能关闭的状态。

**M2-1：** 期次按钮的两端、跨月和跨年标题。记录数、识别数、可追溯数为 3/2/2、3/0/0、3/3/2、3/3/0、`null`/2/1、0/0/0 和 `null`/0/0。后两种分别写“这一周没有推荐精读的论文”和“没有识别出论文”。没有来源日期的论文可以收藏和标记已读。第 3 节状态表的每一行，包括 `partial` 且没有论文。日报关闭时打开来源日期并返回。快速切换期次、周报关闭。

**M2-2**

- 摘记：保存期间继续输入或只改分类；全是空白；4,000 字的边界，带前缀和不带前缀；20 条时编辑；切换论文后回执迟到；删除后撤销，数组相同和不同；撤销失败且草稿不为空时，“没有恢复的摘记”仍可恢复；含公式的摘记显示时已排版，编辑框、数据库和纯文本都是原文；显示顺序与旧界面相反而数据库顺序相同。
- 只改分类时，数据库中的正文逐字不变。“恢复”打开编辑框：取消后这一行仍在，保存成功后才移除。
- 编辑中换来源再换回：数组相同时继续编辑并保存；数组不同时只能另存；期间不写入新来源。
- 分析：用测试控制返回含行内和独立公式的正文，展开后已排版，另一条分析不受影响；运行中切换论文；两个条目同时运行；重复点击；失败后重试，标记重新读取；报告论文对应、不对应、无法确定和查询失败；方式不可用时不自动更换；在一个条目上改选，不改变其他条目和默认值；四种标记。同一仓库依次收藏、分析、取消收藏。同一条目两次分析，“查看”打开各自的编号；指定的分析不在历史中；超过 50 条；条目为空。离开页面后完成，用占位记录页检查“查看” → M2-6。
- 关联：每侧超过 4 项；正好 16 项；节点名称很长；没有关联；只有项目；没有来源日期；不在本期的论文；缩放到 60% 和 160%；键盘选择。
- 纯文本和格式：没有笔记；格式切换后旧请求迟到；笔记文件被替换后不使用旧令牌。

**M2-3**

- 草稿：检索甲，运行中写乙，在计划阶段取消。乙保留，显示甲之前的结果和“尚未检索”。计划失败时相同。
- 重试：“部分完成”的来源重新取得同一条、结果为零、重试中取消后用新会话再次重试；重试期间旧结果仍显示；其他来源的旧结果因去重或超过 100 条而消失时写明数量。
- 误操作：按住 Enter；按下“取消”后等到检索结束再松开；连续点击“重试”；失败后改变问题、来源或执行方式。计划次数都不多于用户明确的操作。
- 过期进度和回复、取消与完成同时发生、取消请求没有送达、全部失败、没有结果、重试失败。
- `open(intent, true)`、点击和 Enter：对第 6.1 节的每种原因都不发送，就绪后也没有自动发送，计划调用为 0 次。组字时按 Enter 不发送；Shift+Enter 换行；2,000 字的上限。
- 执行方式：沿用上次会话；没有会话时取第一个可用的；上次的方式不可用时停用“检索”，不调用模型。
- 最近检索：点击后 `searchDiscover` 调用 0 次，显示保存的结果和时间；没有结果、已不存在、读取失败三种情况；运行中停用；读取期间修改问题，或与新运行逆序返回。
- 收藏失败时星标不变。收录状态的旧回复不覆盖单独刷新的结果；部分读不到和全部读不到；别页单独一篇读不到时，发现页的筛选仍可用。提升后显示“已收录” → M2-6。
- 只有月份的日期不补日期。

**M2-4：** 查询未返回时按 Enter 不检索；选择末行只调用一次 `open(…, true)`，立即显示结果 → M2-6；换范围后旧结果不能打开；Esc 清空文字；输入法组字；截断和失败；记录已删除；分析的条目为空；在记录页再搜索；文本框和搜索区按钮上的论文命令不执行；搜索区按钮上的 ⌘Z 不执行任何撤销；一个文本框中的 ⌘Z 不改变另一个；对话框打开时命令不执行；撤销只有一步；⇧⌘A 选中“分析”标签，焦点在“开始分析” → M2-6。

**M2-5：** 准备中关闭甲再打开乙，甲的预览迟到；准备中关闭后同条重开，Codex 模拟只运行一次；预览失效；重复点击确认只写一次；确认期间 Esc、菜单、⌘1–5 和搜索都不起作用；不能写入的预览没有确认按钮，也不调用取消；`partial` 不显示为成功；系统取消后数据库有 `skipped` 回执；确认报错后写明不能确认并重新检查状态，不接受准备之前的回执；上次回执为 `running`；没有 `sessionId` 时请求中没有这个字段，或它的值为 `undefined`。

**M2-6 安全测试 `e2e/unified-security.spec.ts`：** 用测试控制在标题、摘要、计划、来源错误、分析、周报、笔记和知识库原因中放入 `<script>`、`<img onerror>` 和 `javascript:` 链接，每处带不同的标记文字。逐页打开，**先断言每个标记文字都已显示**，再断言标记变量没有出现，没有新的脚本或图片元素，没有对外请求。在一次性数据库和环境中放入测试密钥，并让来源、计划和分析各失败一次；页面取得的全部接口结果、进度事件和页面文字中都没有测试密钥。内容安全策略与 M1 相同。

**M2-6 流程测试 `e2e/unified-m2-flow.spec.ts`：** 按使用者的试用步骤从头走一次，包括全部“→ M2-6”场景，并在 1360 和 820 宽、浅色和深色下保存截图。拦截计数为 0。

**M2-6 真实窗口检查**（各步骤合并后，不用替身）

- 真实按键送达菜单：⌘F、⌘1–5、⌘Z、⇧⌘Z、⌘⌫。
- 真实的问题框、摘记框和搜索框之间的撤销：⌘Z 只改当前文本框。C9 经过真实的 ⌘Z 命令。
- 所选格式没有文件时，在今日和周报中“恢复自动”。
- 确认写入期间，逐个发送查找、收藏、不感兴趣、分析和撤销命令：焦点、页面、标签、收藏和调用次数都不变，解除锁定后也没有延迟执行。

### Full verifier

每步合并前：

```bash
npm run check
npm run test:e2e
```

M2-A、M2-B 和 M2-6 另外运行：

```bash
npm run smoke:mcp
npm run smoke:appkit
npm run smoke:native
```

退出码都必须为 0。失败时记录原始输出；只有确认与本步无关的已有失败才能单独列出，且不能写成通过。截图由人检查。不在有试用窗口打开的工作树中构建或测试。

### Stop condition

六项验收和第 4.2 节的对应测试都通过；五条命令通过；独立复审没有未解决的 Critical、High 或阻塞的 Medium；使用者在隔离试用中接受。未经使用者另行授权，不写入真实知识库，不推送。

### Acceptance-change log

| Date       | Contract change                                                                                                                                                                                                                                                               | Evidence/reason                                                                                      | Reviewer     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------ |
| 2026-12-27 | 初稿                                                                                                                                                                                                                                                                          | 已批准方案第 9 节 M2；Demo 和现有代码的核对                                                          | 第 1 轮审查  |
| 2026-12-27 | 执行方式按钮、最近检索只显示保存的结果、写明当前的分析                                                                                                                                                                                                                        | 第 6.2、6.6、5.4 节                                                                                  | 协调者已决定 |
| 2026-12-27 | 第 1 轮修订：第 1、2、4、6、7、9、10 节，分工和全部测试                                                                                                                                                                                                                       | R01–R26、N1、N2                                                                                      | 第 2 轮审查  |
| 2026-12-27 | 第 2 轮修订：第 2.1–2.3、4.1、4.2、5.2、6.5、7、10 节，归属规则第 7 条和测试；接口块只留跨步骤成员                                                                                                                                                                            | Q01–Q08、S1–S5                                                                                       | 第 3 轮审查  |
| 2026-12-27 | 第 3 轮修订：第 5.2、10.1、10.2 节和测试；启动核对移到 `ready` 之前；契约冻结                                                                                                                                                                                                 | T1（部分采纳）、T2、N1–N4；M2-A 的实测                                                               | 协调者已决定 |
| 2026-12-27 | M2-0 合并后核对：新增第 2.4 节（公式）；第 10.1、10.2 节退出时核对 `stage`；分工表、归属规则第 8 条和测试                                                                                                                                                                     | 合并提交 `5c5b174`；协调者的三项要求                                                                 | 协调者       |
| 2026-12-27 | 第 10.1、10.2 节：`stageIdentity` 改为 `folderIdentities`，启动和打开数据库前逐一核对；旧试用不能重新启动；窗口状态只放内存；提升准备时增加两次核对                                                                                                                           | 协调者转来的已批准变更                                                                               | 协调者已批准 |
| 2026-12-27 | 归属规则第 7 条：增加 M2-A 的清理测试和 M2-B 的 `todayController.test.ts` 两项                                                                                                                                                                                                | `stage` 和保存前读取设置改变了原来的数量                                                             | 协调者已批准 |
| 2026-12-27 | M2-0：D2 的修复纳入 M2-6 完整审查；接受 D3                                                                                                                                                                                                                                    | `d9e329f`、`dc2e41b`                                                                                 | 协调者已批准 |
| 2026-12-28 | 实现和审查期间批准的说明：第 2–6、7.1、8.1、8.3、9.1、10.1–10.3 节；分工表、归属规则第 2、7 条和测试；新增 M2-6 真实窗口检查。第 8.3 节的先验证项已在真实窗口确认，撤销改为由菜单调用 `webContents.undo()`；第 10.1 节增加 `sessionRecord`、`problem` 和 `stage/session.json` | M2-A 至 M2-5 的实测和独立复核                                                                        | 协调者已批准 |
| 2026-12-28 | 第 6.2 节本机工具的说明由“问题会发送给…”改为“内容会发送给…”；分工表写明 M2-6 改 B6 的两处 `trial.stage` 断言                                                                                                                                                                  | 分析发送的是论文资料，不是问题（`72764cd`）；第 10.1 节在 `stage` 中写入 `session.json`（`57eb29c`） | 协调者已批准 |

## Implementation Slices

按“分工和合并顺序”进行。每步先写自己的测试。步骤内的先后：

- **M2-A：** 启动核对和反例测试、底层拦截、模拟服务和合成知识库、两个查询、敏感片段、分享、新菜单；更新到 `5c5b174` 后修改试用脚本和退出核对。
- **M2-B：** 先把“今日”迁移到 `ReaderSource` 和 `ReaderWrites`，A1 至 A10 保持通过；再做其余公共模块和占位文件、页面保留和返回、右键菜单、本机条目的“阅读”标签和信息行、试用提示条；最后冻结签名。

每次提交后应用能启动，`npm run check` 通过。

## Independent Review

`qa-security-reviewer` 审查两次：本契约，以及 M2-6 完成后的全部改动。M2-A 和 M2-5 合并前另做一次只读审查，因为它们涉及 IPC、模拟开关和知识库写入。重点核对：取消后知识库没有变化，试用不接触真实数据，模拟服务不在打包应用中生效，不自动换成另一种收费方式，每步只改自己的文件，测试检查用户看到的结果。

| 轮次    | 审查的提交 | 结论                                                        | 处理                                                              |
| ------- | ---------- | ----------------------------------------------------------- | ----------------------------------------------------------------- |
| 第 1 轮 | `d56aba0`  | CHANGES_REQUESTED：11 项 High、15 项阻塞的 Medium、2 项 Low | R01–R26、N1、N2 全部处理                                          |
| 第 2 轮 | `41b23f3`  | CHANGES_REQUESTED：4 项 High、4 项阻塞的 Medium、5 项建议   | Q01–Q08、S1–S5 全部处理                                           |
| 第 3 轮 | `3991cc2`  | 按所列文字修改后通过：T1（HIGH）、T2（MEDIUM）、4 项建议    | T2、N1–N4 已写入；T1 部分采纳，其余风险由协调者接受，见第 10.2 节 |

**M2-0 的审查（协调者决定，2026-12-27）。** D2（独立公式结束符后的文字丢失 `>`、`-` 等符号）已在 `d9e329f` 修复，合并提交为 `dc2e41b`。这次修复不单独复审，纳入 M2-6 完成后的完整审查，届时必须检查它。D3 作为限制接受，见第 2.4 节。

## Evidence Closeout

M2-6 完成后写入 `M2_REPORT.md`：各步提交、改动文件、每项验收的结果、五条命令的退出码、截图、没有执行的检查、剩余风险、回退方法，以及推送状态。系统对话框和系统分享菜单的人工检查与自动测试分开记录。`README.md` 和 `docs/USER_GUIDE.md` 不提前描述新界面。

## 与 Demo 和方案的差异

| 内容           | Demo 或方案                                | M2 的处理                                                    | 原因                                                                         |
| -------------- | ------------------------------------------ | ------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| 执行方式       | Demo 的发现页没有选择                      | 增加“计划：…”按钮                                            | 接口必须指定方式，设置页在 M4 才有；协调者决定                               |
| 最近检索       | Demo 点击后立即重新检索                    | 显示保存的结果                                               | 重新检索会调用模型；协调者决定                                               |
| 分析内容       | Demo 有三种                                | 只写明当前一种。“与已有剪枝方法的差异”“实验证据核对”没有提供 | 服务只有一种固定分析。是否增加，由使用者在 M4 决定                           |
| 分析名称       | Demo 写“研究关联分析”                      | “论文初步评估（只依据摘要）”等                               | 现有提示词的内容不是研究关联分析                                             |
| 来源分组       | Demo 有七组                                | 现有五组                                                     | 界面规格第 10 节                                                             |
| 周报的提示     | Demo 写“有 1 个笔记名称无法对应到唯一论文” | 写“部分内容没有完整读取或对应”，“查看原因”显示原文           | 接口只有一段英文说明（`reportReaderResearchLog.ts:599`），没有单独的数量字段 |
| 周报的篇数     | Demo 只写一个篇数                          | 记录数与识别数不同时，两个都写                               | 周报记录的推荐数可以大于能识别的论文数（`reportReader.ts:173-191`）          |
| 空搜索         | Demo 显示 4 条内容                         | 提示输入至少 2 个字符                                        | 没有最近记录的接口，M3 再定                                                  |
| 待读、加入项目 | Demo 的工具栏和行操作中有                  | 不显示                                                       | 方案列入 M3                                                                  |
| 不感兴趣       | Demo 对所有论文可用                        | 只用于已收藏的条目                                           | 现有接口只支持这些条目，M3 补齐                                              |
| 关联中的项目   | Demo 可以打开项目                          | 不提供“打开”                                                 | 项目页在 M3                                                                  |
| 撤销           | 方案写论文菜单使用 ⌘Z                      | ⌘Z 只有一个菜单项，按焦点决定撤销文字或撤销收藏              | 两个菜单项不能共用一个快捷键；文本框中的撤销必须保留                         |
| “分析”快捷键   | 方案只写“分析所选”                         | 打开“分析”标签，不直接运行                                   | 避免按键直接产生费用                                                         |
| 右键菜单       | 现有为英文原生菜单                         | 页面内中文菜单                                               | 方案要求与“更多”一致；旧菜单缺少部分条目                                     |
| 提升           | Demo 没有；现有界面点击后立即准备预览      | 先说明会下载全文并运行 Codex，再由用户点击                   | 准备预览可能产生费用；预览和系统确认不变                                     |
| 笔记状态       | Demo 没有                                  | 知识库状态分七种显示                                         | 接口区分这些状态，不能都写成“没有收录”                                       |
| 步骤           | 方案只有五步                               | 增加 M2-A、M2-B、M2-6                                        | 共用文件必须先完成，并行步骤才不会改同一个文件                               |
| 新接口         | 方案没有列出                               | 三个，见第 7.1 节                                            | 现有接口不能准确完成这三项；都不改数据库结构                                 |

系统确认对话框仍为英文，与现在相同，M4-3 处理。
