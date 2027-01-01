# 里程碑 5 契约：界面语言、切换默认界面、删除旧界面

> 本文中的提交号来自合并前的本地历史（`0194f4f`、`743a6c8`、`7e24df9`、`85577a0`、`a514197` 和 `c6e502a` 除外），公开仓库中没有这些提交。

- 状态：**M5-0 和 M5-1 已冻结，2026-12-31，协调者批准**（以协调者核对第 2 轮修订的差异为前提）。**M5-2（第 12 至 18 节）已冻结，2027-01-01，协调者批准**：用户已验收新的默认界面并要求删除旧界面；经过三轮独立审查，第 3 轮没有 High，余下 2 Medium、1 Low 由协调者裁定并核对差异。
- 日期：2026-12-31。编写角色：`technical-pm`。复审角色：`qa-security-reviewer`（只读）。
- 依据：[已批准方案](PLAN_DRAFT.md)第 9 节 M5；[M3 契约](M3_CONTRACT.md)第 9.1、9.3、9.4、9.6 节；[M4 契约](M4_CONTRACT.md)和 [M4 报告](M4_REPORT.md)；用户于 2026-12-31 验收 M4 并提出的语言要求；协调者当天的裁定。
- 起点：`ed29ca2`。M1 至 M4 的规则继续有效，这里只写新增和改变的部分。`U/` 表示 `src/renderer/src/unified/`。

## Feature Intake

- **用户目标：** 在设置中选择中文或 English；直接打开应用就是新界面，原有数据不变；以后只维护一套界面。
- **类别：** Complex。涉及全部界面文字、用户真实数据库的第一次迁移和大量删除。
- **主要风险：** 切换语言后残留另一种语言；界面文字被写进数据；第一次升级失败；测试或开发启动误用真实数据；删除时去掉仍在使用的代码。

## Capability Contract

**目标：** M5-0 界面语言；M5-1 切换默认界面，并准备替换用户的应用；M5-2 删除旧界面。

**不包含：** 推送、发布、签名、公证；旧界面的语言选项；跟随系统语言；数据库表或列的改变；`.agents/` 目录的任何改动；新功能。

### M5-0 界面语言

#### 1. 设置和保存

“外观”页在主题下方增加“语言”，两项：`中文`、`English`。选项始终用各自的语言写，并带 `lang` 属性。默认中文，不看系统语言。

接口（M5-0a 冻结）：

```ts
// src/shared/unifiedSettings.ts
export const UI_LANGUAGES = ['zh', 'en'] as const
export type UiLanguage = (typeof UI_LANGUAGES)[number]
// UiPreferences 增加 language；uiPreferenceChangeSchema 增加 { language }；默认 'zh'
// testProviderResultSchema 的 refused 增加 reason 'key-unreadable'（第 8 节）
```

- **唯一来源是主进程的 `unified-ui.json`。** `version` 仍为 1。只有读文件时容错：`language` 缺失或无效只让这一项变成中文，其他三项保留；整个文件读不出时全部用默认值。IPC 仍严格拒绝无效值。
- **一个提交结果驱动三处。** 文件写成功后，主进程依次更新系统文字和菜单，再返回结果；页面收到后切换。首次读取、保存成功、重新读取和重试都经过同一个更新函数，较早发出的读取不能覆盖较新的结果。
- 写入失败：三处都保持原语言，显示“没有保存，请重试。”
- 回执丢失：重新读取，并切换到实际已保存的语言。**重新读取也失败时标为“还没有确认”，停用这一组设置，提供“重新读取”；** 成功后三处一致。
- 重建菜单失败：结果仍是“已保存”，页面和系统文字用新语言；菜单保持原样，下次打开时更新。不能说成没有保存。
- 第一帧：主进程在页面地址中加 `lang=zh|en`（与试用的 `trial=1` 合并），页面在第一次渲染前设置语言和 `<html lang>`（`zh-CN` 或 `en`）。重新载入和重新打开窗口时，第一帧也用已保存的语言。参数无效时用中文；`getEnvironment` 不同时以它为准。
- 统一界面只有一个主窗口，所以不加广播通道。

#### 2. 文字模块

下面的方法已在临时目录试过。用真实的 `zh.ts` 和 `weekly.ts`：可以编译，顶层取出的函数在切换后返回新语言。用小样例：少一项、多一项或参数类型不同时不能编译。

- `U/copy/zh/<名>.ts` 和 `U/copy/en/<名>.ts` 放文字；`U/copy/<名>.ts` 只合并两者并导出原来的名称。现有 `copy/zh.ts` 改名为 `copy/common.ts`，机械更新引用。
- `U/copy/language.ts`：

```ts
export type Words<T> // 保留结构和参数，把字符串放宽为 string
export function live<T extends object>(zh: T, en: Words<T>): Words<T>
export function currentLanguage(): UiLanguage
export function setLanguage(language: UiLanguage): void
export function onLanguageChange(listener: () => void): () => void
export function plural(count: number, one: string, other: string): string
```

- `live` **递归**包装，每一层对象的身份固定，所以 `const copy = detailCopy.notes` 在切换后仍有效。字符串和数组在读取时求值；函数是固定的包装函数，调用时才选语言。
- 英文的每个对象用 `satisfies Words<typeof …>` 直接写在对象后面；整个模块多出的导出由测试发现（LA5）。
- 不是文字的常量（例如 `FOLDER_VARIABLE`、`MCP_TOOLS`）移到两种语言之外。**模块顶层不得取出或算出字符串、含文字的数组。** 文字不得用作 React `key`。
- `UnifiedApp` 订阅语言并重新渲染，不更换 `key`，不重新挂载。
- 带数量的英文要逐个测试 0、1、2，因为类型不能发现参数较少的函数。
- 日期和数字：英文写法为 `Dec 30`、`Dec 30, 2026`、`Dec 24–30, 2026`、`3:05 PM`；12 或 24 小时制继续跟随系统，时段文字由 `U/copy/clock.ts` 读取，中文的放在 `U/copy/zh/`。数字用 `1,234`。`src/shared/readerDisplay.ts` 不改，旧界面仍在使用。

#### 3. 不把文字当作数据

- 状态、错误、提示和撤销保存编号加不可变参数，或 `() => string`，显示时才翻译。M5-0a 让共享类型暂时接受 `string | (() => string)`，M5-0d 收紧为只接受后者，漏改的地方不能编译。
- 切换时，已经显示的提示换成新语言；消息、动作和 `changeId` 的身份不变，“撤销”仍可用，且只执行一次；朗读区域不重复朗读旧消息。
- 用文字作判断的四处改为比较编号：`U/app/services.ts:114`、`U/paper/savedUpdate.ts:107`、`U/paper/detailActions.ts:197`、`U/search/describeResults.ts:132`。`runnerCopy.simulated`（“模拟”）是试用数据的前缀，改为 `src/shared/` 中的固定数据常量，不算界面文字。
- 顶层已算出的文字改为使用时读取：`U/settings/{tabs.ts,sources/SourcesSettings.tsx,reading/ReadingSettings.tsx,analysis/ProviderSetting.tsx}`、`U/library/{LibraryPage,ListFilters}.tsx`、`U/discover/ResultSection.tsx`、`U/statistics/StatisticsPage.tsx`、`U/copy/statistics.ts`。
- 含文字的 `useMemo` 把语言列为依赖。`U/paper/notes/NoteEditor.tsx` 的按钮按动作区分 `key`，不用显示文字。
- 22 个信息源的说明、依据和来历在 `src/shared/sourceCatalogData.json` 中是中文。英文按来源编号写在 `U/copy/en/sources.ts`，不改 JSON。查找匹配当前显示的说明，以及来源名称。

**已保存的数据中的界面文字（全部不改写）：**

| 数据                                                              | 处理                                                                                                                                       |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 摘记类别，保存为正文前缀 `[方法]`、`[实验]`、`[对比]`、`[待核查]` | 两种语言写入相同的前缀。列表、编辑和冲突恢复中显示对应的类别名。提醒“前缀会被当作类别”和纯文本中的原始摘记，显示实际保存的文字，按内容处理 |
| 匹配理由，保存为英文句子                                          | 已知的句子对应到两种语言。**不认识的原样显示**，保留 `U/copy/reasons.test.ts` 现有的断言                                                   |
| 来源错误；知识库的依据和阻碍原因                                  | 已知的句子对应到两种语言，其他沿用现在的处理：来源错误写“原因未知”，知识库的句子原样显示                                                   |
| 旧 Reader 保存到摘记的关联说明；分析标题、模型名、项目名          | 是内容，原样显示                                                                                                                           |

#### 4. 主进程文字

- `createUnifiedMenuTemplate(send, isMac, view, language)`；`systemTexts(route, language)`；`leaveQuestion(kind, answer, language)`。`WindowApplicationRuntime` 的 `texts` 改为 `() => SystemTexts`，每次打开对话框时读取。旧界面的 `ENGLISH` 一字不改。
- 右键菜单属于页面，由第 2 节覆盖。隔离试用和测试包的提示翻译；窗口标题和应用名称不变。
- **不能跟随这个设置的文字：** 系统打开面板的按钮、macOS 自动加入“编辑”菜单的项目、“关于”窗口的正文、VoiceOver 说出的控件类型。它们跟随系统语言，在帮助中写一句。
- 命令行和 stderr 的说明、隔离试用的模拟内容不翻译。

#### 5. 英文写法、版式和切换时的内容

句首大写，不用标题式大写；按钮用动词，例如 `Save`、`Try again`；不写 “successfully”、“please”；错误先写发生了什么，再写怎么做。下表是唯一的译法：

| 中文                   | English                                | 中文                 | English                    |
| ---------------------- | -------------------------------------- | -------------------- | -------------------------- |
| 今日                   | Today                                  | 收藏（动作 / 状态）  | Save / Saved               |
| 周报（导航）           | Weekly                                 | 待读                 | Read later                 |
| 日报 / 周报（文件）    | Daily report / Weekly report           | 不感兴趣 / 已忽略    | Not interested / Dismissed |
| 发现                   | Discover                               | 摘记                 | Notes                      |
| 资料库                 | Library                                | 项目                 | Projects                   |
| 统计                   | Statistics                             | 研究背景             | Research background        |
| 设置                   | Settings                               | 知识库               | Knowledge base             |
| 信息源                 | Sources                                | 提升到知识库         | Add to knowledge base      |
| 阅读资料               | Reading                                | 采集到知识库 Inbox   | Capture to Inbox           |
| 分析                   | Analysis                               | 检索 / 返回记录      | Searches / Results         |
| 连接（设置）           | Integrations                           | 历史数据             | Historical data            |
| 外观                   | Appearance                             | 出处                 | Source details             |
| 速览                   | At a glance                            | 专注阅读             | Focus mode                 |
| 关联（论文标签）       | Related                                | 直接相关/相邻/弱相关 | Direct / Adjacent / Weak   |
| 撤销 / 重试 / 重新读取 | Undo / Try again / Reload              | 标题未知             | Untitled                   |
| 方法/实验/对比/待核查  | Method/Experiment/Comparison/To verify | 帮助                 | Help                       |

**版式：** 1360、1040、860、560 宽，100% 和 150%，浅色和深色，英文都不能截断、重叠或出现横向滚动。文字变长时先换行，再收为图标；不缩小字号，不改变中文版式。论文标题和用户内容保留现有的截断规则。

**切换时的内容：** 语言控件在设置页，用户本来就要离开当前页面。规则是：**切换语言时丢失的内容，不能多于同一路径不切换语言时丢失的内容。** 先记录对照，再测切换。不为此新增草稿保存。离开分析页时，密钥仍按 M4 清空。

#### 6. AI 分析的输出语言（K1：用户于 2026-12-31 决定跟随）

- **不跟随：** 不适用。
- **跟随：** 单独的小步骤 **M5-0e**，只影响之后的新分析。
  - 任务从主进程收到分析请求时开始。此时取一次语言，同时决定请求和保存的提示词版本；之后换语言不影响这次任务。请求、版本号和结果始终是同一种语言。模型服务和本地代理相同。
  - 在此之前，页面已显示“正在分析”，并核对收藏和来源。这一步只读本机数据，时间很短；核对期间保存的语言会用于这次分析。
  - 现有中文提示词和版本号不变；英文提示词用新的版本号，论文和通用条目各一个。
  - `src/shared/analysis.ts` 识别两类提示词的全部历史版本，`U/paper/analysis/AnalysisEntry.tsx` 不再只比较一个常量，新旧结果都不能变成“未知”。
  - 旧结果不重做，不因语言或版本标为过期。写入知识库的提示词不变。
  - 语言由主进程从已保存的界面设置读取，不接受页面传来的文字。旧界面没有语言，仍为中文。检索计划的提示词不变。
  - 英文版本号：论文 `llm-wiki-paper-l1-v3-en`，通用条目 `discovery-analysis-v2-en`。以后修改哪种语言的提示词，就只提高那种语言的版本号。
  - 请求的公共上限为 30,000 个字符。英文请求保留全部固定指令、分隔符和标题，只裁减来源的摘要或简介，并在裁减处注明；元数据过长时也裁减元数据并注明。裁减不切断一个字符。本地代理在同一个结果前加上它的前缀，不再裁减。
  - 英文请求中起止标记各只出现一次，顺序正确。来源的任何字段写出标记中的文字（`BEGIN` 或 `END` 加 `UNTRUSTED CONTENT`，忽略大小写、空白和不可见的格式字符，有没有短横线都算；`BEGIN`、`END` 是另一个单词的末尾时不算）时，在计算长度之前改写为 `[the source wrote the END mark here]`。没有这种文字的英文请求不变。
  - 已知限制：中文请求中，来源同样可以写出结束标记。这是 `ed29ca2` 原有的行为，不在这一步改。
  - 已知限制：中文请求超过上限时仍从末尾整体截断，会丢失结束标记和部分指令。这是 `ed29ca2` 原有的行为，为保持中文请求逐字节相同而不改。

### M5-1 切换默认界面

#### 7. 启动规则

**第一步，按顺序判断身份、标记和目录。第一条符合的决定结果，任何一项不完整都不继续往下试：**

| 顺序 | 启动                                                                                                 | 结果                                                                                                                            |
| ---- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 有任何测试包标记                                                                                     | M4 的测试包检查；不完整就拒绝                                                                                                   |
| 2    | `THERSS_E2E_FIXTURES` 存在但不等于字符串 `1`（包括空串）；或同时有测试和试用标记；或默认包带试用标记 | 拒绝                                                                                                                            |
| 3    | 默认包、测试或试用设置了 `ELECTRON_RENDERER_URL`                                                     | 拒绝                                                                                                                            |
| 4    | 从源码启动，有试用标记                                                                               | M4 的试用检查，只允许统一界面；不完整就拒绝                                                                                     |
| 5    | `THERSS_E2E_FIXTURES=1`，默认包或源码                                                                | 统一界面用现有的 `verifyTest`。旧界面要求唯一的 `--user-data-dir`，并且它是系统临时目录中属于当前用户的真实文件夹。不符合就拒绝 |
| 6    | 默认包，没有标记                                                                                     | `verifyDefault`，**三种界面都要通过**；不符合就拒绝                                                                             |
| 7    | 从源码启动，没有标记，不论 `THERSS_UI` 和开发地址                                                    | 只显示说明页。不打开数据库，不建立服务，不写用户数据目录                                                                        |

**第二步，选择界面，只用于第 5 和第 6 行通过的启动。** 测试包固定为统一界面，不看 `THERSS_UI`；隔离试用只允许统一界面；拒绝和说明页不进入这一步。`THERSS_UI` 没有值、为 `unified` 或值不认识时，是统一界面；`appkit` 是旧界面，在不支持的旧系统上为 `web`；`web` 保留到 M5-2。只有统一界面打开资料库；旧界面仍为 `none`，它只表示不打开资料库，**打开数据库之前仍要复核已验证的目录**。

- `verifyDefault`：`userData` 等于 `<appData>/therss`；没有 `--user-data-dir`；目录、数据库和伴随文件属于当前用户，不是链接（沿用 `inspectProfile`，不看权限位，所以 0.5.0 建立的文件能通过）。
- 第一次安装时没有这个目录：核对 `<appData>` 是当前用户的真实文件夹后，新建 0700 的目录。目录中没有 `therss.sqlite`，却有 `-wal`、`-shm` 或 `-journal` 时拒绝，不新建数据库。
- 从源码启动使用的也是 `therss` 目录，所以第 7 行不允许任何界面。开发时用 `npm run trial:unified` 或测试。
- `src/main/index.ts` 现有 786 行，上限 800。新逻辑放在新文件 `src/main/defaultStart.ts`。`shouldUseAppKit` 与新路线一致。

**只运行一份：** 默认包在检查通过之后、打开数据库之前取得锁，三种界面共用。第二次启动和点击 Dock 图标使用同一个“显示主窗口”函数：恢复最小化的窗口；没有主窗口或只剩设置、记录窗口时重建；正在新建时不再建第二个。MCP 的独立进程只读，不受影响。安装和还原另要求停用全部程序（第 9 节）。

**页面加载被中止时（用户于 2026-12-31 选择）：** 三种界面用同一个函数等待页面。加载以 -3（`ERR_ABORTED`）结束，而窗口仍在、应用没有在退出时，应用先停止仍在进行的加载（`stop()`），等页面不再加载（`isLoading()` 为 false），再自己把同一页面重新加载一次，只看这一次的结果。等待停下最多 5 秒，重新加载之前再核对一次，超过就按启动失败处理，重建窗口时按重建失败处理。第二次不论因为什么失败（包括再次 -3），都按启动失败处理；重建窗口时按重建失败处理。不加载第三次。其他错误码不重试。不分析导航事件的先后。5 秒只用于等待停下，页面加载本身没有时限。窗口关闭会立即结束等待，并清掉计时；关窗或退出之后不重新加载，也不提示。等待停下和重新加载期间的显示请求合并，成功后只处理一次。

**加载期间退出：** 用户不能再取消时，才算已经决定退出；询问还没有回答时不算。决定退出之后，两次加载迟到的成功或失败都不算结果：不报错，不以 1 退出，不挂接 AppKit，不装首次菜单，也不处理显示请求。加载一直不返回时，退出流程关闭窗口，等待随之结束。用户取消退出时，窗口照常完成打开。

先停止再加载是协调者于 2026-12-31 批准的补充。原因：Electron 45 会把上一个被取消的加载迟到的 -3，算到正在进行的 `loadFile` 上。隐藏窗口探测，加载途中重新加载，每种做法 6 次：直接再加载，成功 0 次；只调用 `stop()`，0 次；先等 50 毫秒，6 次；等 `isLoading()` 为 false，6 次；`stop()` 后再等，6 次。加载途中停止加载时，各种做法都是 6 次成功。

**失败时的说明。** 都用中文和英文各写一遍，不含底层错误原文；测试使用注入的输出，不显示窗口：

| 阶段                               | 显示                                                                | 可以承诺什么                       |
| ---------------------------------- | ------------------------------------------------------------------- | ---------------------------------- |
| 启动检查拒绝，还没有打开数据库     | `dialog.showErrorBox`，写原因，然后退出                             | “你的数据没有改变”                 |
| 打开数据库、基础迁移或启动收尾失败 | `dialog.showErrorBox`，写哪一步失败、数据文件和备份的位置，然后退出 | 只说“没有完成打开”，不说数据没改变 |
| 资料库迁移失败                     | 沿用 M3 的页面和“重试”                                              | 只说资料库这一步已撤回             |

**两种界面来回切换时的数据：** 按 M3 第 9.4 节。旧界面新增的收藏、摘记、已读和项目，下次打开新界面时带回；旧界面中的取消和删除不带回；任一版本离开“已忽略”时结束忽略；新界面写入的内容按旧上限写到旧位置，所以旧界面看不到待读和超出上限的摘记。`unified-ui.json` 只属于新界面。窗口大小、信息源、阅读资料、模型服务和知识库设置共用。

#### 8. 第一次升级（U6）

**已确认的问题：** 安装脚本新建的 `backups/` 是 0755（umask 022），迁移备份只接受 0700。用 `v0.5.0` 的存储代码建合成数据库，再用现在的代码打开，0755 时迁移失败，0700 时成功。没有查看已安装应用的目录。

1. **一个目录检查函数**，安装和迁移共用：新文件 `src/core/storage/library/privateFolder.ts`，由 `backup.ts` 和安装脚本直接引用（Node 24 可以直接运行 TypeScript，`scripts/check-source-size.ts` 已经这样做）。
   - 目录不存在时建为 0700。
   - 已有目录必须是当前用户的真实文件夹，不是链接，且属主已有读、写、进入三项权限。只有其他人的权限过宽时，用不跟随链接的描述符核对是同一个目录，收紧为 0700，再核对一次。
   - 链接、他人的文件夹、其他类型、0500 等权限不足的目录都拒绝，不补权限。目录中已有的文件不读、不改。
2. **安装脚本：** 第一次读数据库之前，核对数据目录、`therss.sqlite` 和伴随文件，不符合就停止；再准备 `backups/`。备份沿用 SQLite 在线备份，包含已提交但还在 WAL 中的内容；文件独占新建为 0600，同名就停止。**换包之前**重新打开备份：`integrity_check` 为 `ok`，每个表的行数与原库相同；不通过就停止，不改名，不写成功的回执。
3. **基础迁移不增加第二道备份：**
   - `migrateResearchDatabase` 在一个事务中运行，**事务内失败**会撤回。外键检查在提交之后，**这时失败**，已提交的改变会保留（0.5.0 及以后为两张新表），旧行不变。不改 `researchSchema.ts` 的顺序。0.5.0 及以后的数据库在这一步只新增 `reader_paper_state` 和 `reader_settings` 两张表，旧列的值不变（已用合成数据库核对 `v0.5.0` 和 `f2e891e`）。
   - 更早的数据库会重建几张表，并删除已撤回的账户同步表。这些分支 0.5.0 就有，这次不改。从这些版本直接升级时，还原点只有安装脚本的备份，在 `docs/LOCAL_UPDATE.md` 写一句。
   - 迁移之后，启动时收尾没有完成的写入，与 0.5.0 相同：提升的原行保留，追加一条 `partial`；采集的原行从 `running` 改为 `partial`。因此“数据没有改变”只能用于写库之前的拒绝（第 7 节）。
4. 资料库迁移沿用 M3：备份不成功就不迁移。
5. **密钥：** 钥匙串项目仍是 `therss Safe Storage`，应用名称和 `appId` 不变。重新构建的包可能让 macOS 再问一次。
   - “已保存密钥”只表示密文还在，不表示能解密。
   - 只在测试连接、分析或检索真正需要密钥时解密。失败时，`ProviderService` 抛出类型化的错误（固定的英文句子），测试连接返回 `key-unreadable`；页面写“读不到已保存的密钥。请在系统询问时允许，或在设置中重新输入。”和对应的英文。分析、检索和测试连接三处使用同一个文字键。
   - 不删除密文，不发出请求，不返回明文或底层错误。不增加检查按钮。

#### 9. 替换已安装的应用

时间另约，用户在场，由 `release-devops` 执行。安装脚本先改三处：

- 增加 `--expect=<指纹>`：源应用的指纹不同就停止。指纹用脚本现有的 `bundleFingerprint`，已写入回执。
- 第一次改名成功、第二次失败时，把旧应用移回原名。用注入的失败测试。
- 换包之前计算已安装应用的指纹，以 `previousBundleSha256` 写入 `install.lock`，完成后也写入回执；首次安装为 `null`。没有回执时，只有它能说明哪一个是旧应用。改名之前再核对一次，变动就停止，旧应用不移动；写回执之前核对保留的旧包，不同时不移动任何应用，保留锁并停止。

| 步骤       | 操作                                                                                                                                                                 | 通过条件                                                                                                                                                                                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 前提     | 从同一个最终提交生成默认包和测试包各一次，运行 `check:packages`；记下默认包的指纹。`smoke:package` 和 fsat 冒烟都直接启动这个包，前后核对指纹；K3、K4 已回答         | Stop condition 中“替换前必须通过”一栏全部通过。任何一项没有完成就不开始                                                                                                                                                                                                                                                            |
| 1 记录     | 先看 `therss.sqlite` 是否存在，不打开应用。存在时，用户在旧应用中记下收藏数、一条摘记和已选的文件夹                                                                  | 不存在时写“没有数据库文件”，**不打开旧应用**，因为启动会新建数据库。没有相应的内容时写“不适用”                                                                                                                                                                                                                                     |
| 2 停用     | 用户退出 TheRSS 的所有副本，停用使用它的 MCP 客户端。从这时到第 3 步结束不打开任何副本；MCP 停用到第 6 步结束。独立的测试包使用另外的数据，可以继续运行              | 按 `docs/LOCAL_UPDATE.md` “安装之前”第 3 步的两条命令核对，都没有输出：按可执行文件路径（不展开参数，不含测试包）；只对存在的 `therss.sqlite` 和伴随文件运行 `lsof`。不强制结束                                                                                                                                                    |
| 3 安装     | `node scripts/install-local-beta.mjs --expect=<指纹>`。不用 `npm run install:local`，因为它会重新打包                                                                | 退出码 0，锁已移走。回执与实际文件逐项相符：`status` 为 `completed`；`applicationVersion` 为 0.6.0；`sourceBundleSha256`、`installedBundleSha256` 和新应用现在的指纹都等于 `<指纹>`；`previousApp` 存在，指纹等于 `previousBundleSha256`；`databaseBackup` 存在且完整，原来没有数据库时为 `null`。任何一项不符就停止，不打开新应用 |
| 4 首次打开 | 用户只打开新应用；钥匙串询问由用户回答                                                                                                                               | 出现新界面，没有错误页；第一次建立资料库并且原来有数据库时，`backups/` 中多一个 `therss-before-library-*`                                                                                                                                                                                                                          |
| 5 核对     | 对照第 1 步；查看设置、文件夹和窗口大小；退出再打开一次。有密钥时，由用户决定是否测试一次连接                                                                        | 收藏按作品合并，数量可以少于旧界面的条目数，内容都在；第二次打开不再迁移。没有密钥写“不适用”，没有测试写“待验”                                                                                                                                                                                                                     |
| 6 往返     | 退出后运行 `open --env THERSS_UI=appkit "$HOME/Applications/TheRSS Dev.app"`；再退出，打开回执中 `previousApp` 的旧应用一次；再退出，打开新应用；最后恢复 MCP 客户端 | 三次都能看到第 1 步的收藏，没有记录时写“不适用”；最后仍是新界面。这是完整旧应用唯一的实机核对，之前写“待验”                                                                                                                                                                                                                        |

第 4 至 6 步每次只打开指定的一份，先退出它再打开下一份。

**还原。** 除第一种情况外，先停用全部副本和 MCP，再按第 2 步核对，还原完成之前不打开任何副本。只用**本次安装**的时间和旧应用路径，不按“最近”选择：有本次回执时，核对它的时间、指纹、`previousApp` 和 `databaseBackup`；没有时，时间和旧指纹取自残留的 `install.lock`。时间不明、回执或锁残缺、不能确认旧包的身份，或任何一步失败时，保留现场并停止。

- **只是不习惯：** 退出后用第 6 步的第一条命令，不换包。
- **新应用不能启动，有有效回执：** 先确认 `previousApp` 存在，并且指纹等于 `previousBundleSha256`，然后才把新应用移到全新的位置保留，把旧包改回 `TheRSS Dev.app`，再核对一次。两项都为 `null` 表示首次安装，没有旧包，不移动任何应用。不还原数据库。
- **没有有效回执，或锁还在：** 原路径上有应用，不表示它是旧应用。先确认安装进程已停止，再按下表中符合的一行处理；移走锁总是最后一步，锁移到新文件夹保留。
- **数据库损坏：** 用户同意后，先核对本次备份的 `integrity_check`。把 `therss.sqlite` 和它的 `-wal`、`-shm`、`-journal` 一起移到新文件夹保留，再把备份**复制**为 `therss.sqlite`，然后重新核对。备份之后的改动会丢失，操作前告诉用户。

| 有效回执 | 原路径 | 本次的旧包             | 锁中的旧指纹                   | 处理                                                                                                                                                                                         |
| -------- | ------ | ---------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 有       | 存在   | 存在；首次安装时不存在 | 有；首次安装时为 `null`        | 第 3 步的通过条件（退出码和锁除外）逐项相符，并且锁与回执的时间、旧指纹相同时，只移走锁。只有回执的 `previousApp` 和 `previousBundleSha256` 都为 `null` 时，才不核对旧包。任何一项不符就停止 |
| 没有     | 不存在 | 存在                   | 有                             | 核对旧包等于旧指纹，改回原名并再核对，移走锁                                                                                                                                                 |
| 没有     | 存在   | 存在                   | 有                             | 核对旧包等于旧指纹，把原路径上的应用移到全新的位置保留，把旧包改回原名并再核对，移走锁                                                                                                       |
| 没有     | 存在   | 不存在                 | 有                             | 核对原路径等于旧指纹，只移走锁                                                                                                                                                               |
| 没有     | 存在   | 不存在                 | 锁的其他内容完整，只没有这一项 | 换包没有开始，只移走锁                                                                                                                                                                       |
| 没有     | 存在   | 不存在                 | `null`                         | 首次安装，没有旧包。把没有确认的应用移到全新的位置保留，移走锁，再重新安装                                                                                                                   |
| 没有     | 不存在 | 不存在                 | `null` 或没有这一项            | 首次安装，只移走锁，再重新安装                                                                                                                                                               |
| 其他组合 |        |                        |                                | 保留现场并停止                                                                                                                                                                               |

没有锁也没有有效回执时，同样保留现场并停止。命令都使用完整路径，任何一条失败就停止，不移走锁。

任何一步都不删除旧文件。具体命令见 `docs/LOCAL_UPDATE.md`。

#### 10. 切换前要有的回答

- **K3（用户于 2026-12-31 决定）**：X1（不按等级和研究方向筛选信息源）和 U3（用资料库的“已分析”和分析历史代替最近 50 次分析）都按建议去掉，不加回。
- **K4（用户于 2026-12-31 回答）**：已确认，不阻塞切换。回答的内容不写在仓库中。U4 只用一份不含研究内容的样本和合成数据核对了升级，不能代表真实的内容和数据量。

#### 11. 版本和文档

- 版本 0.6.0，只改版本号，不等于发布：`package.json`、`package-lock.json`、README、`PRODUCT.md`、`GOALS.md`、`CHANGELOG.md`。包内版本由 `check:packages` 核对。
- `README.md`：介绍、第 40 和 83 行的 `THERSS_UI=web` 说明、截图。截图用合成数据和安静窗口重做。`docs/USER_GUIDE.md` 的主体重写，包括语言和回到旧界面的方法。
- `docs/{DESIGN,UNIFIED_UI_SPEC,ENGINEERING_PRACTICES,ROADMAP,LOCAL_UPDATE,AGENT_SETUP,PRIVACY,SECURITY,SUPPORT}.md`、`task_plan.md`、根目录 `AGENTS.md` 中“AppKit 是默认界面”的说明；ADR 0014 的状态。`LOCAL_UPDATE.md` 写入第 9 节的替换和还原，早于 0.5.0 的升级说明（第 8 节），以及确认安装进程已停止后，怎样保留并移走残留的 `install.lock`。

### M5-2 删除旧界面

**目标（用户，2027-01-01）：** 删除旧界面，确保当前的软件中不再包括任何旧界面。版本为 0.7.0。

**开始条件：** 替换、退回检查和用户验收都已完成，见[报告](M5_REPORT.md)。D1 不删除任何东西，已经开始。D2 在 D1a、D1b、D1c 都已合并，并收到协调者的开始消息后开始。以后没有即时切换，只能装回 0.6.0。

**不改变：** 数据库的表和列；升级时不批量改写已有的行，主动刷新按第 15 节；新界面的功能和文字，MCP 的一个工具的说明和标题除外；`.agents/`。不推送。

#### 12. 范围（在 `6e4f953` 上重新计算；产品代码与 `2a48e63` 相同）

**这一节是固定的基线，不是 D2 至 D4 的验收。** 脚本只能在旧文件还在时运行，结果是 123 个和 14 个文件；14 个中的 `interfaceRoute.ts` 列在主进程一行，其余 13 个列在“去掉旧接口后不再引用”一行。它把 `MAIN` 和 `LATER` 的引用截断，所以以后误加的引用也会被截断。各步的核对方法见第 13 节。

计算方法：用仓库自己的 TypeScript 解析器读出全部引用（静态、动态、只有类型的引用，以及 CSS 和 HTML），分两次从入口出发，差就是只属于旧界面的文件。

1. 现在的入口：`src/main/index.ts`、`src/preload/index.ts`、`src/mcp/stdio.ts`、`src/renderer/{index,unified}.html`。
2. 删除后的入口：去掉 `index.html`，并切断通向 `src/main/appkit/`、六个旧主进程文件和第 13 节旧接口的引用。

在仓库根目录用 `node <文件>.mjs` 重跑，只读：

```js
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, normalize } from 'node:path'

const root = process.cwd()
const ts = createRequire(join(root, 'package.json'))('typescript')
const list = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
const files = new Set(list.split('\0').filter(Boolean))
const ENDS = ['', '.ts', '.tsx', '.d.ts', '.mjs', '.css', '/index.ts', '/index.tsx']
const find = (from, name) => {
  const clean = name.replace(/\?.*$/u, '')
  const path = clean.startsWith('/src/')
    ? `src/renderer${clean}`
    : clean.startsWith('.') && normalize(join(dirname(from), clean))
  return path && ENDS.map((end) => path + end).find((file) => files.has(file))
}
const importsOf = (file) => {
  const text = readFileSync(join(root, file), 'utf8')
  const names = []
  if (/\.(?:css|html)$/u.test(file))
    for (const match of text.matchAll(/(?:@import\s+(?:url\()?|src=|href=)["']([^"']+)/gu))
      names.push(match[1])
  else {
    const visit = (node) => {
      if (node.moduleSpecifier) names.push(node.moduleSpecifier.text)
      else if (ts.isImportTypeNode(node)) names.push(node.argument.literal.text)
      else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
        names.push(node.arguments[0].text ?? '')
      ts.forEachChild(node, visit)
    }
    visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true))
  }
  return names.map((name) => find(file, name)).filter(Boolean)
}
const reach = (entries, isCut = () => false) => {
  const seen = new Set()
  for (const wait = [...entries]; wait.length > 0;) {
    const file = wait.pop()
    if (seen.has(file) || isCut(file) || !/\.(?:tsx?|css|html)$/u.test(file)) continue
    seen.add(file)
    wait.push(...importsOf(file))
  }
  return seen
}
const MAIN =
  /^src\/main\/(?:appkit\/|(?:applicationMenu|auxiliaryWindows|nativeAppKitRuntime|nativeGlassRuntime|nativeGlassSession|recordWindowRouting)\.ts$)/u
/** 第 13 节的旧接口去掉以后，只有它们引用的文件。 */
const LATER = new Set(
  [
    ...['main/interfaceRoute', 'renderer/src/reportReaderSession', 'shared/nativeGlass'],
    ...['core/menus/contextMenu', 'shared/contextMenu', 'core/appearance/systemAccent'],
    ...['shared/appearance', 'core/integrations/llmWikiDaily', 'shared/analytics'],
    ...['core/storage/analyticsRepository', 'core/storage/localSearchStore', 'shared/localSearch']
  ].map((name) => `src/${name}.ts`)
)
const entries = ['src/main/index.ts', 'src/preload/index.ts', 'src/mcp/stdio.ts']
const old = [...entries, 'src/renderer/index.html', 'src/renderer/unified.html']
const now = reach(old)
const next = reach([...entries, 'src/renderer/unified.html'], (file) => MAIN.test(file))
const last = reach(
  [...entries, 'src/renderer/unified.html'],
  (file) => MAIN.test(file) || LATER.has(file)
)
const print = (title, found) =>
  console.log(`${title}: ${found.length}\n${found.sort().join('\n')}\n`)
print(
  '只由旧入口引用',
  [...now].filter((file) => !next.has(file))
)
print(
  '去掉旧接口后不再引用',
  [...next].filter((file) => !last.has(file))
)
```

方法的限制：它按文件计算，不看文件中单个导出；拼接出的路径、IPC 名称、脚本、测试、打包和 CI 另用标识符查找和逐个阅读核对。第 16 节的清单检查补充这些部分。

**只属于旧界面：**

| 类别                           | 文件                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AppKit 主进程                  | `src/main/appkit/`：50 个产品文件，另有 `testSupport.ts`、`reportReaderTestSupport.ts` 和 64 个测试                                                                                                                                                                                                                                                                                                     |
| 主进程的窗口和菜单             | `src/main/{applicationMenu,auxiliaryWindows,nativeAppKitRuntime,nativeGlassRuntime,nativeGlassSession,recordWindowRouting,interfaceRoute}.ts`                                                                                                                                                                                                                                                           |
| 旧页面                         | `src/renderer/index.html`；`src/renderer/src/` 顶层的 50 个代码文件，其中 `DailyStream.tsx` 现在只有测试引用；`styles.css` 和 `styles/` 的 12 个样式；`App.testSupport.ts`                                                                                                                                                                                                                              |
| 共享代码，现在只由旧界面引用   | `src/shared/{discoverRunProgress,nativeGlassSchema,sourceChoice,sourceHealth}.ts`                                                                                                                                                                                                                                                                                                                       |
| 共享代码，去掉旧接口后不再引用 | `src/shared/{nativeGlass,contextMenu,appearance,analytics,localSearch,readerDocument,readerGraphScene}.ts`；`src/core/menus/contextMenu.ts`、`src/core/appearance/systemAccent.ts`、`src/core/integrations/llmWikiDaily.ts`、`src/core/storage/{analyticsRepository,localSearchStore}.ts`；`src/renderer/src/reportReaderSession.ts`，其中 `readerSourceMismatch` 先移出                                |
| 原生模块                       | `native/appkit/`（18 个文件）、`native/glass/bridge.mm`；构建时生成的 `out/renderer/native-host.html`                                                                                                                                                                                                                                                                                                   |
| 脚本                           | `build-native-{appkit,glass}.mjs`、`smoke-native-{appkit,surfaces}.mjs`、`smoke-appkit-controls.mjs`、`appkit-controls-window.{mjs,d.mts}`、`appkit-controls-page.html`、`native-smoke-{options,diagnostics}.*`、`smoke-reader-probes.mjs`、`smoke-reader-probe-app.mjs`、`smoke-reader-probe-folders.*`、`smoke-reader-graph-hits.mjs`、`saved-source-update-fixture.mjs`、`source-health-fixture.mjs` |
| 配置                           | `vitest.appkit.config.ts`；`package.json` 的 `smoke:native`、`smoke:appkit`、`test:appkit`，`asarUnpack` 的两项和 `!out/native-glass-spike/**/*`；`electron.vite.config.ts` 的 `index` 入口；`eslint.config.js` 中两个旧脚本的例外；`playwright.config.ts` 的侧栏归档报告器                                                                                                                             |
| 依赖                           | 只有 `lucide-react`。`node-api-headers` 仍由 fsat 使用                                                                                                                                                                                                                                                                                                                                                  |
| CI                             | `desktop` 中的 “Complete AppKit behavior” 一步，以及 `THERSS_NATIVE_SCREENSHOTS`                                                                                                                                                                                                                                                                                                                        |

**保留的文件中只为旧界面存在的内容**（D2 或 D4 去掉）：

- `readerDisplay.ts` 的 `formatZhWeekday`、`ZH_STATUS_LABELS`、`dateStatusDotTone`、`countReaderPapers`、`paperCardCategory`、`paperCardMetaLine`、`collectReaderProjects`、`listFooterSummary`；`llmWikiDaily.ts` 除报告读取仍用的 `llmWikiDailyExportV1Schema` 以外的内容；`llmWikiListFilter.ts` 的 `LLM_WIKI_LIST_FILTER_OPTIONS`、`llmWikiListBadge`；`sourceCatalog.ts` 的 `RESEARCH_AXIS_LABELS`、`SOURCE_ACQUISITION_LABELS`、`SOURCE_CATALOG_STATS`；`sourceDate.ts` 的 `sourcePublicationDisplay`；`sourceIdentity.ts` 的 `sourceStyleToken`；`sourceGroups.ts` 的 `sourceGroup`；`discoverSourcePreference.ts` 的 `sameDiscoverSources`；`readerWorkspace.ts` 的 `READER_ORIGIN_LABELS`。都在 `src/shared/`。
- 另有几个旧的展示导出，旧页面删除后没有调用：`readerWorkspace.ts` 的 `READER_STATUS_LABELS`、`READER_PRIORITY_LABELS`、`READER_NOTE_STATUS_LABELS`、`readerPaperSummaryLine`、`readerEditionSummary`；`readerDisplay.ts` 的 `buildTruthfulResearchFit`；`sourceDate.ts` 的 `sourcePublicationLabel`、`formatDisplayDate`。
- D4 按符号（包括同一文件内的调用）再查一次，只删除确认没有调用的。`hasPublicationMonthOnly`、`sourcePublicationDate`、证据和日期区间的函数保留。
- `reportReaderMutationStore.ts`：新界面只用来源切换的 `syncScope`、`sourceEpoch` 和 `subscribe`，草稿、写入和错误提示的部分不再有使用者。

**被新界面、MCP、升级、还原或测试共用，必须保留：** `native/fsat/` 和它的构建、测试；`src/core/storage/library/`、`oldWriteGuard.ts`；`windowApplication*.ts`；`closedInterface.ts`（说明页）；`native-smoke-step.*`、`smoke-application.*`、`smoke-reader-fsat-package.mjs`、`smoke-safe-storage.mjs`、`smoke-test-package.mjs`；合成报告和试用脚本；`useReaderPageZoom.ts`。`core/architecture/sourceFilePolicy.ts`、`core/distribution/releasePolicy.ts` 和 `core/evaluation/` 虽然没有产品引用，但由检查脚本使用，不属于旧界面。

**与原范围（`ed29ca2`）的差别：**

| 原来                          | 现在                                                       | 原因                                                                                                                             |
| ----------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `appkit/` 51 个产品文件       | 50 个，另有 2 个测试辅助文件                               | 原来把 `reportReaderTestSupport.ts` 算作产品文件                                                                                 |
| 旧页面 50 个文件和旧样式      | 50 个代码文件、13 个样式、`index.html` 和 1 个测试辅助文件 | 数量相同，写明样式和 `DailyStream.tsx`                                                                                           |
| 没有列出共享代码              | 4 个文件现在就没有新界面引用；另有 13 个在去掉旧接口后没有 | 原来只看主进程和页面目录。其中 `readerDocument.ts` 是旧阅读区的 HTML，新界面只经过一个类型引用到它                               |
| 三个共用文件先移到 `reading/` | 与旧页面同时处理，直接移入 `U/`                            | 旧页面删除后，“不移入 `U/`”的理由不再存在，只移动一次                                                                            |
| 没有列出旧接口的数量          | 去掉 24 个，增加 1 个，由 67 个变为 44 个                  | 见第 13 节                                                                                                                       |
| 打包“只收集允许的输出目录”    | 同时要求每次构建先清空 `out/`                              | 原生模块和 MCP 的输出目录不会自动清空（`vite.mcp.config.ts` 为 `emptyOutDir: false`），而打包收集 `out/**/*`，旧模块会留在新包中 |

#### 13. 步骤

七步合并为五步。**先断开入口，再删除文件：** D2 的改动小，逐行审查；D3 只删除已经没有引用的文件，可以用文件清单和产物摘要核对；D4 去掉旧接口。

| 步骤                      | 内容                                                                                                                                                                                                                                                                                                            | 文件范围                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 依赖                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| **D1a 测试准备**          | 旧界面还在时，补齐第 14 节“新增”和“抽查后的补充”；把共用用例中的旧界面换成合成的旧数据库或新界面。用同一份应用证明新用例通过。**不删除用例文件**                                                                                                                                                                | `e2e/**`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 无                                             |
| **D1b 排序和 MCP**        | 第 15 节的 U1；`list_today_items` 只改说明：“旧版 Today 收件箱的历史数据，新版本不再增加”，名称、参数和字段不变。旧用例的 5 处改变见第 14 节                                                                                                                                                                    | `src/core/discovery/discoveryService.ts`、`src/mcp/server.ts` 和它们的测试；`src/main/e2eNetwork.test.ts`、新 `src/main/protectedRefresh.ranking.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 无                                             |
| **D1c 清单检查**          | 第 16 节的清单、源代码检查和 `check:packages` 的 P4，P4 有“只查默认包”的方式。先只用合成目录证明放入旧文件会失败；对仓库和应用包的检查在 D4 启用                                                                                                                                                                | 新 `scripts/old-interfaces.mjs`、`src/core/architecture/oldInterfaces.test.ts`；`scripts/check-package.mjs`、`src/shared/testPackageBuild.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 无                                             |
| **RM7 脚本**              | 按第 16 节 RM7 写往返脚本，现在开始准备；D5b 在固定的候选上运行                                                                                                                                                                                                                                                 | 新 `scripts/check-data-round-trip.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 无                                             |
| **D2 断开旧入口**         | 见下文                                                                                                                                                                                                                                                                                                          | `src/main/{index,defaultStart,libraryAccess,testPackage,temporaryRoot,mainWindow,closedInterface,systemTexts,windowApplicationRuntime}.ts`、`src/main/trial/guard.ts`、新 `src/main/windowTitle.ts`、删除 `interfaceRoute.ts`；测试包括 `windowStart`、`readerWiring`、`e2eStart`、`startOrder`、`libraryService` 的一条和 `core/architecture/visibleChecks`；`scripts/{smoke-packaged-app,run-visible-checks,trial-unified-ui,smoke-safe-storage}.mjs`；第 14 节中已有代替的旧窗口用例；`playwright.config.ts` 的侧栏归档报告器和它的文件；`scripts/old-interfaces.mjs` 的例外；CI 的 AppKit 一步                                                                                                                                                  | D1a、D1b、D1c 都已合并，并收到协调者的开始消息 |
| **D3 删除没有引用的文件** | 删除第 12 节“只由旧入口引用”的文件和它们的测试；原生模块、旧脚本、旧配置、`lucide-react`；三个共用文件只把仍使用的部分移入 `U/`，并为来源切换补单元测试，因为 `U/` 单独要求 80% 覆盖率；`windowApplication*.ts` 的覆盖率归入主配置；构建先清空 `out/`，打包只收集 `out/{main,preload,renderer,mcp,native-fsat}` | `src/main/appkit/**`、六个旧主进程文件、`src/renderer/**` 的旧页面、第 12 节的 4 个共享文件、`src/shared/{readerDocument,readerGraphScene}.ts`、`src/shared/nativeGlass.test.ts` 的玻璃断言、`src/main/unifiedMenu.test.ts` 的两处旧菜单比较、`native/{appkit,glass}/`、旧脚本、`package.json` 和锁文件、各工具的配置、`U/UnifiedApp.tsx` 和 `U/{app,today}/` 的引用、`U/boundaries.test.ts`、`scripts/old-interfaces.mjs` 的例外                                                                                                                                                                                                                                                                                                                   | D2                                             |
| **D4 去掉旧接口和旧分支** | 见下文。完成后打开清单的开关，同时启用对仓库的检查和完整的 P4；文档部分由 D5b 启用                                                                                                                                                                                                                              | `src/shared/**`、`src/preload/index.ts`、`src/main/{index,windowApplication,windowApplicationRuntime,readerService,readerTask,readerWiring,systemTexts,e2eFixtures}.ts`、`src/main/unified*.ts`、`src/main/trial/{services,runtime}.ts`、`src/main/libraryAccess.ts` 中旧设置的包装、`src/core/{menus,appearance,integrations,storage,discovery}/` 中列出的文件、`U/settings/sources/`、`src/mcp/server.ts` 的一个标题，`U/UnifiedApp.tsx`，以及它们的测试和 `U/boundaries.test.ts`；测试另有 `U/{UnifiedApp,settings/settings}.test.tsx`、`U/app/services.testSupport.tsx`、`U/paper/analysis/{analysis.testSupport.ts,analysisRuns.test.ts,AnalysisTab.test.tsx}`、`src/main/analysisLanguage.test.ts`；`scripts/old-interfaces.mjs` 的例外和开关 | D1b、D1c、D3                                   |
| **D5 文档和版本**         | D5a：第 17 节的文档。D5b：版本 0.7.0、运行 RM7、两个包、`check:packages`、报告，次序见第 18 节                                                                                                                                                                                                                  | D5a：只有文档和 `skills/therss-ui-improvement/**`。D5b：`package.json`、锁文件、`CHANGELOG.md`、`M5_REPORT.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | D5a：D2。D5b：全部                             |

**D2 的内容：**

1. 先把 `systemTexts.ts` 的参数收窄为只有统一界面，再删除 `interfaceRoute.ts`，否则不能编译。旧的英文文字改为单独导出的常量，`windowApplicationRuntime.ts` 改读它；D4 删除这个常量和兼容分支。不再读取 `THERSS_UI` 和 `THERSS_NATIVE_GLASS`。判定表的第一步（身份、标记、目录、说明页）不变，第二步“选择界面”取消。
2. `index.ts` 去掉设置窗口、记录窗口、原生菜单、玻璃材质、强调色监听和旧的退出分支；`unified` 不再可以为空。先把隔离试用仍使用的 `keepNativeWindowTitle` 移到 `windowTitle.ts`。
3. 已接受的简化：
   - `runStart` 的 `isEnding`。它在每次 `before-quit` 时就停止报告启动失败，即使用户随后取消退出。改为读取“现在是否已经决定退出”的函数，没有 `UnifiedRuntime` 时也能读，答案是“没有”。已知限制第 7 条随之解决：
     - 取消退出之后真实失败：报告一次，按启动失败以 1 退出。询问还没有答复时不算已决定退出，也这样处理。
     - 已决定退出之后：不重试、不报告，`ready-to-show` 也不显示窗口。
     - 说明页没有运行时。用户关闭它引起的加载中断由 `closedInterface.ts` 处理，不报告；关闭之前的真实失败仍报告。
     - 不变：首次加载被中断时只重试一次；确认的写入先完成，再关闭数据库。
   - `AuxiliaryWindows.needsMainWindow`。现在只有它自己的测试使用，随整个类删除。
   - 只为旧界面存在的 `LibraryAccess` 的 `none`、`verifyOldTest`、`limitReports`、`mainWindow.ts` 的首次菜单和辅助窗口判断、`index.ts` 中读取旧偏好文件和等待原生界面写入的代码。
4. 整包冒烟由三种界面改为一种；另外带 `THERSS_UI=appkit` 和 `web` 各启动一次，都须打开 `unified.html`。`run-visible-checks.mjs` 去掉第 4 项，它只检查旧阅读区；其余三项仍核对必需项失败、建议项只报告和安全停止。

5. Playwright 的侧栏归档报告器：`playwright.config.ts` 中的配置和 `e2e/support/sidebar*`、`e2e/probes/` 一起删除。只删文件时，Playwright 不能读取配置。
6. CI 去掉 AppKit 一步。修改 `.github/workflows/` 时按 `github-actions-speedup` 技能核对，只改第 17 节写明的内容。

**D2 完成时，旧页面仍是构建的输入（`index.html`），也仍在 `out/` 中，** 只是没有代码打开它。D3 清空 `out/` 后重建，并收窄构建入口，之后的包才没有旧页面。旧接口到 D4 才去掉，所以完整的 P4 从 D4 起才能通过。

**D4 的内容：**

- **从页面接口、IPC、preload 和主进程中去掉 24 个：** `nativeGlass`（含 5 个通道）、`showContextMenu`、`getSystemAccent`、`onSystemAccentChange`、`getInterestProfile`、`saveInterestProfile`、`refresh`、`searchLocal`、`getAnalytics`、`saveDiscoverResult`、`setTriageState`、`saveModelProvider`、`testModelProvider`、`clearModelProviderCredential`、`setSettingsDirty`、`confirmDiscardSettings`、`getLlmWikiStatus`、`getLlmWikiSettings`、`saveLlmWikiVaultPath`、`getLlmWikiDaily`、`openLlmWikiDaily`、`getReaderState`、`updateReaderState`、`getDashboard`。
- 来源页只用 `getDashboard` 中的健康状态。用只返回 `sourceHealthDetails` 的 `getSourceHealth` 代替它；`applySavedSourceUpdate` 的回复不再带整个 Dashboard。两处都不再读旧兴趣档案。
  - `getSourceHealth` 直接使用 `sourceHealthStore.ts` 和最近一次来源记录，不先建立 Dashboard。保留 idle、no_results、partial、failed 的区别，错误脱敏后最多 300 字，页面仍以最新的请求为准。
  - 保存更新保留输入和版本校验、受保护的写入、四类结果和丢失回执后的恢复。
  - 兴趣档案损坏时，来源页仍显示健康状态，保存更新仍报告成功。
- **旧入口的拒绝改为不存在。** 去掉 `refuseOldMethod`、`refuseOldSave`、`oldKeyTask`、`refreshAll`、旧的英文系统文字，以及“没有 `library` 或 `unified` 时”的分支，这两个服务不再可以缺少。测试改为：页面得不到这些方法，主进程也没有对应的处理器；页面接口的成员等于一份固定清单。
- 应用命令只保留统一菜单实际发送的 13 个。同时去掉 `U/UnifiedApp.tsx` 中 `show-sources` 和 `toggle-sidebar` 两个不再可达的分支。
- 去掉第 12 节“去掉旧接口后不再引用”的文件和单个导出；`DiscoveryService.refresh` 随之删除。同时改它们的其他使用者：
  - `trial/{services,runtime}.ts`：删除对 `refresh` 的覆盖、旧菜单项和旧设置的包装。保留 `refreshSourceContent` 的拒绝、分享的拦截，以及 `state`、`select` 的文件夹限制。`libraryAccess.ts` 的旧设置包装同样处理。
  - 报告服务内部的 `getState`、`updateState` 和它们对存储层的转发（`readerService.ts`、`readerTask.ts`、`readerWiring.ts`）保留，`libraryEditions.ts` 仍使用前者。只删除页面接口 `getReaderState`、`updateReaderState` 和它们的通道。
  - `src/shared/` 中报告读取使用的日报导出 schema 保留。
- **每个旧成员的能力由什么代替。** 已核对：新界面、共用的阅读代码、试用和 MCP 只使用其中的 `getDashboard`（来源页）。

| 旧成员                                                                   | 删除后必须保留或检查                                          |
| ------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `nativeGlass`、`getSystemAccent`、`onSystemAccentChange`                 | 主题；fsat。两种出站通知也去掉                                |
| `showContextMenu`                                                        | `shareLink` 和试用中的拦截                                    |
| `getInterestProfile`、`saveInterestProfile`                              | 旧档案的行和迁移                                              |
| `refresh`                                                                | `refreshSourceContent` 和试用中的拒绝                         |
| `searchLocal`、`getAnalytics`                                            | `library.search`、`getLocalResearch`；`unified.getStatistics` |
| `saveDiscoverResult`、`setTriageState`、`updateReaderState`              | `library.change`；旧表的同步写入，资料库失败时拒绝写入        |
| `getReaderState`                                                         | 内部读取、旧表和报告来源的身份                                |
| `saveModelProvider`、`testModelProvider`、`clearModelProviderCredential` | `unified` 的三个方法，试用中的拒绝                            |
| `setSettingsDirty`、`confirmDiscardSettings`                             | 统一的退出询问、取消和恢复编辑；单向的 IPC 也去掉             |
| `getLlmWikiStatus`                                                       | `getLlmWikiStatuses`；较早的“未收录”不能覆盖写入后的“已收录”  |
| `getLlmWikiSettings`、`saveLlmWikiVaultPath`                             | `unified.getWiki`、`unified.saveWikiPath`、选择文件夹         |
| `getLlmWikiDaily`、`openLlmWikiDaily`                                    | 报告的读取；`openReaderInObsidian` 和试用中的计数             |
| `getDashboard`                                                           | `getSourceHealth`；MCP 继续使用 `listDashboardItems`          |

- **保留：** `getLlmWikiStatuses`、`chooseLlmWikiVaultFolder` 和它的通知、MCP 用的 `listDashboardItems`、全部受保护的旧表写入和 M3 测试。
- **CI：** 清单的开关打开后，加入只查默认包的 P4 命令，见第 17 节；同样按 `github-actions-speedup` 技能核对。
- **摘要清单：** 按第 16 节规则 1 核对，可以修改；每处修改在交付中列出。

**分工。** 顺序 1 的四项可以由不同的人同时做，没有共同的文件；D5a 可以与 D3、D4 同时做。其余按顺序，都由同一人做，因为它们都改 `index.ts` 或 `package.json`。

| 顺序    | 工作               | 角色                     |
| ------- | ------------------ | ------------------------ |
| 1       | D1a                | `native-ui`              |
| 1，同时 | D1b                | `core-retrieval-storage` |
| 1，同时 | D1c                | `release-devops`         |
| 1，同时 | RM7 脚本           | `core-retrieval-storage` |
| 2       | D2 → D3 → D4       | `native-ui`，同一人      |
| 2，同时 | D5a，D2 合并后开始 | `release-devops`         |
| 3       | D5b                | `release-devops`         |

`qa-security-reviewer` 只读，审查三次：D2（启动和退出）、D4（接口和数据）、D5b 之前的合并结果。D1 和 D3 由协调者核对差异；D3 另核对上表的文件清单和摘要。

**每步的验收和撤销：**

| 步骤 | 验收                                                                                                                                                                                                                                                      | 撤销                                                                            |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| D1a  | 改动和新增的用例在**没有改产品代码**的应用上通过；`git diff` 中没有产品文件                                                                                                                                                                               | 撤销提交。只有测试                                                              |
| D1b  | 第 15 节的用例；`smoke:mcp`                                                                                                                                                                                                                               | 撤销提交。没有写入的格式改变                                                    |
| D1c  | 第 16 节 RM2 的每一种反例各放入一次合成目录或合成 `app.asar`，检查都失败；只有允许的文件时通过。同名的存储调用通过，同一文件再加一个旧页面调用就失败                                                                                                      | 撤销提交。只有检查                                                              |
| D2   | RM3，所需的例外逐条写入清单。从真实保留的入口（主程序、preload、MCP、`unified.html`）出发，不截断任何引用，不再到达 `appkit/`、六个旧主进程文件和旧页面；仍到达的旧文件只有 D4 要去掉的接口文件，以及下面写明的暂留部分。说明页、拒绝和试用的原有用例不变 | 撤销提交，旧界面立即恢复，因为文件仍在                                          |
| D3   | “只由旧入口引用”的文件都不存在，没有悬空的引用，三个移动的文件除外；下面的暂留引用链已消失。`out/main/` 和 `out/preload/` 的**全部文件**（包括动态加载的部分，如隔离试用的 `runtime-*.js`）与 D2 的文件名和摘要相同；不同时先找出原因                     | 单独撤销只回到 D2；要恢复入口，再撤销 D2。依赖改变，所以用对应的锁文件 `npm ci` |
| D4   | RM1、RM6；清单的开关已打开。“去掉旧接口后不再引用”的文件都不存在，没有悬空的引用；第 15 节再运行一次                                                                                                                                                      | 撤销提交。数据没有改变                                                          |
| D5   | RM1 至 RM7；文档链接和格式                                                                                                                                                                                                                                | 撤销提交，重新打包。撤销 D2 时，D5a 的说明一起撤销                              |

**D2 的暂留部分**（D2 交付时写明实际结果，不截断引用）：

- 构建输入 `index.html` 和它的引用。
- 待移入 `U/` 的三个文件：`reportReaderSession.ts`、`reportReaderMutationStore.ts`、`useReaderPageZoom.ts`。
- 一条类型引用链：`U/app/services.ts` → `U/today/todayController.ts` → `U/today/todayView.ts` → `reportReaderSession.ts` → `src/shared/readerDocument.ts` → `readerGraphScene.ts`。D3 移出 `readerSourceMismatch` 后，这条链必须消失。

先合并 D1a、D1b、D1c，再记录 D2 的摘要；比较 D2 和 D3 时使用相同的 Node 版本和构建参数，中间不加入其他改动。每步都从清空的 `out/` 构建，保持可以构建的提交，并从后向前撤销。测试的改变只限第 14 节和下面的总规则。

**漏列文件的总规则。** 某一步中，只因为引用了本步删除的内容而不能编译或不能运行的文件，可以在同一步作最小修改，不用先改方案。条件：

- 不改变保留功能的行为。
- 不删除也不放宽仍然有效的断言；只服务于旧内容的断言除外。
- 不用类型强制转换绕过。
- 交付时逐个列出文件和原因，由协调者核对。

涉及保留行为的断言要改变时，仍然先问协调者。

**检查成本。** 本机实测：`npm run check` 为 2 分 41 秒（`6e4f953`），完整 E2E 串行为 30.5 分钟（[报告](M5_REPORT.md)，647 项）。

| 步骤     | `npm run check` | 窗口用例                                                                                                      | 完整 E2E                                          |
| -------- | --------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| D1a      | 是              | 改动的文件                                                                                                    | 否：应用没有改变                                  |
| D1b、D1c | 是              | `unified-sources`、`unified-settings`（只有 D1b）                                                             | 否：只涉及来源刷新或检查脚本                      |
| D2       | 是              | `default-start`、`unified-{route,library-migration,trial,trial-guard,closing,shell}`、`quiet`、`test-network` | **是：** 每个用例都经过启动和窗口代码             |
| D3       | 是              | `unified-{route,shell,layout,today,setup,connections}`                                                        | 否：主进程产物相同，页面只有三个文件移动          |
| D4       | 是              | `unified-{interfaces,sources,settings,provider,security,connections,detail}`                                  | **是：** 接口跨越全部页面，而且这是最后的产品代码 |
| D5       | 是              | 不另外运行                                                                                                    | 否：只改文档和版本号。此后有产品代码改变时重跑    |

完整 E2E 只运行两次。审查后的修正只重跑受影响的用例；涉及启动、退出、`windowApplication` 或 preload 时重跑一次完整 E2E。

#### 14. 旧测试的去向

规则：先核对代替的用例检查相同的结果，再删除旧用例；没有代替的写明理由。下面列出 `6e4f953` 中使用旧界面的全部窗口用例。没有列出的用例不使用旧界面，保留不变。

**新增（D1a）：**

| 编号 | 用例                                                                                                                                                                                    | 代替什么                                                                                                                     |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| N1   | 普通退出后，统一界面的进程在 5 秒内以 0 结束                                                                                                                                            | `quit.spec.ts`                                                                                                               |
| N2   | 窗口关闭后重新打开，恢复原来的大小和位置，并留在屏幕的工作区内                                                                                                                          | `desktop.spec.ts` 的最后一步。现在只有 `windowState.test.ts` 的单元测试                                                      |
| N3   | `THERSS_LLM_WIKI_PATH` 指向放有哨兵文件的合成文件夹，走过发现、今日、设置和知识库的预览、取消、再次预览、确认。对话框中不出现文件夹的路径；关窗后，文件夹的清单和每个文件的内容逐字不变 | `desktop.spec.ts` 的哨兵和确认步骤。只打开预览，不能发现确认时的误写                                                         |
| N4   | 强制颜色和“增强对比度”下，选中、焦点和主要按钮仍可辨认                                                                                                                                  | `desktop.spec.ts` 和 `macos-appearance.spec.ts`。新界面的样式已有 `forced-colors` 和 `prefers-contrast` 规则，但没有窗口用例 |
| N5   | 合成的旧数据库：由单独的子程序用 `ResearchRepository` 建立只有旧表的文件，并断言没有 `library_*` 表和 `backups/`                                                                        | `startOldInterface`，它依靠打开旧网页界面来建库                                                                              |

**抽查后的补充（D1a）。** 第 1 轮审查逐条比较了旧检查和代替它的用例。已有用例覆盖的，D1a 在报告中写出文件和行；没有的补上。第 13、16 项先核对现有断言是否足够：

| 编号 | 旧检查                 | 须有的检查                                                                                                           |
| ---- | ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 1    | 普通退出               | 子进程自己在 5 秒内以 0 结束，没有信号；测试收尾时的强制关闭不算                                                     |
| 2    | 关闭再打开窗口         | 大小和位置的四个数都相等；用系统方式关闭到没有窗口，再由同一进程打开                                                 |
| 3    | 哨兵和确认写入         | N3                                                                                                                   |
| 4    | 强制颜色、增强对比度   | N4，两种方式分别看选中、焦点和按钮，不只查样式规则                                                                   |
| 5    | 恶意内容               | 脚本只显示为文字，恶意链接不能打开；安全的原文链接仍能打开                                                           |
| 6    | 报告的缺失和损坏       | 缺少 JSON 时读 Markdown；损坏时不显示其他日期；修复后重新读取。还能手动选择 Markdown 时，也测手动恢复                |
| 7    | 周报到日报再返回       | 原来的期次、文章、位置、标签和焦点                                                                                   |
| 8    | 换论文                 | 先滚动，再选另一篇，详情回到顶部                                                                                     |
| 9    | 换报告来源             | 旧界面按来源分开，新界面同一作品共用摘记，这是有意的改变。保留：写入原来的来源或拒绝，位置不串，过期的撤销不可用     |
| 10   | 来源列表滚动           | 用键盘选到最后一项时，外层不滚动                                                                                     |
| 11   | 第二次启动             | 第二个进程没有打开数据库；不同目录互不影响。不能直接观察的部分写明由哪个单元测试证明                                 |
| 12   | MCP 同时读取           | 旧数据库中先放入一个条目，应用打开时由 MCP 用 `get_item` 读出它的内容                                                |
| 13   | 旧版本写入旧表         | 新增的收藏和摘记、取消、删除、离开“已忽略”；再次打开不重复带回；设置逐字不变                                         |
| 14   | 越界的报告文件夹       | 以 1 退出，没有资料库的表，没有备份，没有读取报告                                                                    |
| 15   | 资料库没有准备好时写入 | 发送格式正确的 `library.change`，得到 `phase: 'failed'` 和 `value: null`；已有的行不变；修复后重试成功，只有一份备份 |
| 16   | 摘记冲突、迟到的回执   | 保留双方的文字；过期的回执不能恢复旧摘记                                                                             |
| 17   | 确认报告文件夹         | 确认用的令牌不出现在页面和无障碍文字中；失败后刷新不自动确认新文件夹；连续按两次只确认一次                           |
| 18   | 保存密钥               | 保存后输入框清空；明文不在回复和数据库中；改地址后不发送旧密钥                                                       |
| 19   | 采集被阻止             | 预览写出原因，不能写入，没有确认的调用                                                                               |

同时在 D1a 改掉：`unified-provider` 中旧网页界面成功的一半；`unified-today` 第一次重启之前读取 `getReaderState` 的等待；`unified-trial-guard` 中用字符串调用的旧方法；`unified-trial` 的 `getLlmWikiSettings`。三个旧接口被拒绝、不回显、不保存的断言保留到 D4。

**删除整个文件（D2）：** 每一条都在表中。

| 旧用例                                                                | 去向                                                                                                            |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `appkit-controls-window`：控件检查的窗口（1）                         | 只属于 AppKit                                                                                                   |
| `native-sidebar-resize`：原生侧栏的宽度（1 条 × 2 种滚动条）          | 只属于 AppKit                                                                                                   |
| `native-glass`：导航、对话框、焦点和窗口；收藏、提升、撤销和键盘（2） | 玻璃层只属于旧界面。通用行为由 `unified-shell`“对话框留住焦点…”、`unified-wiki`“B6…”、`unified-marks`“F13…”代替 |
| `macos-appearance`：旧网页的颜色、材质和强调色（1）                   | 旧样式删除。对比度由 `styles/tokens.test.ts` 和 `unified-layout`“A9…”代替，强制颜色由 N4 代替                   |
| `sidebar-resize`：旧侧栏的拖动（1）                                   | 只属于旧界面，新界面的侧栏不能拖动。`support/sidebar*`、`e2e/probes/` 一起删除                                  |
| `sources-navigation`：长列表和详情各自滚动（1）                       | `unified-sources`“S1、S2…”“S3…”                                                                                 |
| `daily-papers`：日报和保留发现草稿（1）                               | `unified-today`“A1”至“A6”；`unified-discover`“C9…”                                                              |
| `quit`：AppKit 和网页各一条（2）                                      | N1；`unified-closing`“Q1 关闭的询问中收到退出…”“Q3…”                                                            |
| `paper-reader`（1 条，多个步骤）                                      | 见下表                                                                                                          |
| `desktop`（1 条，11 个步骤）                                          | 见下表                                                                                                          |

| `paper-reader` 的步骤                              | 代替                                                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 选择文件夹和确认                                   | `unified-setup`“A7…”两条                                                                           |
| 没有 JSON 时读 Markdown；JSON 损坏时不显示其他日期 | `unified-today`“A5”“A4”                                                                            |
| 周报打开来源日报再返回                             | `unified-weekly`“B3…”两条                                                                          |
| 关联图的导航                                       | `unified-detail`“关联可以用键盘选择和打开…”                                                        |
| 收藏、已读和摘记重新启动后保留                     | `unified-m3-base`“收藏、待读…”；`unified-notes`“F8…”                                               |
| 恢复滚动位置；换论文时回到顶部                     | `unified-shell`“换页后筛选和滚动位置都在…”。**换论文回到顶部**没有同名用例，D1a 在 N2 的文件中补上 |
| 窗口按钮不被遮盖、窄窗口、缩放、深色               | `unified-layout`“A9…”，其中已检查窗口按钮的 80 点                                                  |
| 换报告文件夹后互不影响                             | `unified-m3-base`“切换报告来源的同时写入…”                                                         |
| 停用报告                                           | `unified-connections`“R1…”                                                                         |
| 恶意内容只显示为文字                               | `unified-security`“日报、周报和笔记中的脚本…”                                                      |

| `desktop` 的步骤             | 代替                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| 外壳和系统菜单               | `unified-interfaces`“统一界面的菜单是中文…”；`unified-closing`“H1…”                            |
| 选择来源、进度、取消和重试   | `unified-discover`“B1”“B2”；`unified-sources`“S2…”                                             |
| 结果、阅读、分析、提升       | `unified-m2-flow`“试用步骤…”；`unified-wiki`“B6…”                                              |
| 820 宽、深色、200%、强制颜色 | `unified-layout`“A9…”；`unified-discover`“最小窗口、150%…”；N4。新界面最大为 150%，200% 不适用 |
| 检索详情、筛选和收藏         | `unified-discover`“C5”“C6”                                                                     |
| 收藏中的忽略和撤销           | `unified-library`“F1…”；`unified-marks`“L4…”                                                   |
| 模型服务和研究背景           | `unified-provider`“B1 研究背景…”                                                               |
| 统计和来源                   | `unified-statistics`“T1–T3…”；`unified-sources`“S1、S2…”                                       |
| 没有退役的入口               | `unified-route` 和第 16 节的清单                                                               |
| 关闭再打开；哨兵文件夹       | N2、N3                                                                                         |

**保留文件，修改其中的用例：**

| 文件                                              | 用例                                                           | 去向                                                                                                                                                                                                           |
| ------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `default-start`                                   | SW4 四种先后顺序                                               | 只保留“新界面、新界面”，去掉 3 条                                                                                                                                                                              |
|                                                   | SW4 只剩设置或记录窗口（2）                                    | 删除：新界面没有这两种窗口                                                                                                                                                                                     |
|                                                   | SW4 正在建窗口                                                 | 两次都用新界面；“没有打开数据库”改由记录第二个进程的打开操作证明，因为建表不再能区分                                                                                                                           |
|                                                   | SW4 有锁、没有数据库                                           | 保留，循环改为 `THERSS_UI` 未设置、`appkit`、`web`，证明值被忽略                                                                                                                                               |
|                                                   | R4 加载途中的 5 种操作 × 3 种界面                              | 保留统一界面 5 条，去掉 10 条                                                                                                                                                                                  |
|                                                   | R10a                                                           | 不变                                                                                                                                                                                                           |
|                                                   | SW4 MCP 同时读取                                               | 用 N5 的数据和新界面                                                                                                                                                                                           |
|                                                   | SW7 来回切换                                                   | 保留全部断言。旧界面的写入改为测试进程直接写旧表：收藏的语句与 0.5.0 相同；0.5.0 没有摘记的表，摘记使用 0.6.0 旧界面的语句；标题改为“旧版本写入旧表后…”                                                        |
|                                                   | 文件开头的 `test.skip(!hasAppKit)`                             | 去掉，旧系统也要运行                                                                                                                                                                                           |
| `unified-route`                                   | 前 2 条                                                        | 不变                                                                                                                                                                                                           |
|                                                   | `appkit`、`web` 各 1 条                                        | 改为“仍打开新界面”                                                                                                                                                                                             |
| `unified-library-migration`                       | D9、SW3（5）                                                   | 不变，`appkit` 和 `web` 仍是被忽略的值                                                                                                                                                                         |
|                                                   | “D9: web 路线照常启动…”                                        | 删除，由 N5 的断言和 `unified-interfaces`“检索和三个接口不改变数据库结构…”代替                                                                                                                                 |
|                                                   | 使用 `startOldInterface` 的 4 处                               | 改用 N5。“Nothing was saved”的拒绝改用 `library` 的写入检查                                                                                                                                                    |
| `unified-m3-flow`                                 | “L6 和 L5…”                                                    | 改用 N5                                                                                                                                                                                                        |
| `unified-today`                                   | “已读和收藏在重新启动后保留，原界面也能看到”                   | D1a 改为按论文核对旧表的值，供 0.6.0 退回时使用；第一次重启之前也不再读旧接口                                                                                                                                  |
| `unified-settings`                                | “A2 偏好文件只属于新界面…”                                     | 保留：放入 `native-ui.json`，启动后逐字不变；去掉打开旧界面                                                                                                                                                    |
|                                                   | “A2 单独刷新一个来源…”                                         | 去掉最后一行旧界面                                                                                                                                                                                             |
|                                                   | “A2 新界面拒绝三个旧的密钥接口…”“A2 新界面拒绝旧的‘全部刷新’…” | D4 合并为 `unified-interfaces` 的“旧接口不存在”                                                                                                                                                                |
| `unified-provider`                                | “K1 新界面拒绝三个旧接口…”                                     | D1a 去掉旧网页界面成功的一半；其余 D4 同上。“密钥不出现在回复中”由同文件的“K1 回复只有允许的字段…”检查                                                                                                         |
| `unified-interfaces`                              | “三个接口…”中旧的收藏方法被拒绝                                | D4 改为方法不存在                                                                                                                                                                                              |
| `unified-security`                                | 读取全部接口                                                   | D4 只去掉不存在的方法。保留的读取方法仍逐个调用，并在回复中查找合成的敏感标记；成员清单相同不能代替它                                                                                                          |
| `unified-trial-guard`                             | “条件不完整…”中 `THERSS_UI` 的两项；“SW3…”的循环               | 试用脚本不再传 `THERSS_UI`。带 `appkit` 或 `web` 的两项由“拒绝”改为“不影响试用”；没有标记时仍只有说明页                                                                                                        |
|                                                   | “旧右键菜单的打开和分享…”                                      | D4 删除。分享由 `unified-interfaces` 的 `shareLink` 和“每一类系统调用都被拦住并计数”检查                                                                                                                       |
|                                                   | “旧日报和 Reader 打开笔记…”                                    | 去掉旧日报，保留 Reader                                                                                                                                                                                        |
|                                                   | “每个替换的服务…”“预览之后替换知识库…”                         | 旧方法换成统一界面的设置、单个来源的刷新和批量状态。保留：范围外的路径由 `unified.saveWikiPath` 得到 `not-saved`；`getWiki` 仍是隔离的文件夹；替换文件夹后诊断不可用，不改用其他文件夹；两个文件夹和拦截的计数 |
| `unified-trial`、`support/trialHarness`           | 环境变量的允许清单；设置步骤                                   | 去掉 `THERSS_UI`；`getLlmWikiSettings` 改为 `unified.getWiki`                                                                                                                                                  |
| `unified-detail` C7、`unified-language-walk` LA10 | 读旧表中的摘记                                                 | 断言不变，标题中的“旧界面”改为“旧表”                                                                                                                                                                           |
| `quiet`、`test-network`                           | 用旧网页界面                                                   | 改用新界面；`test-network` 的三种界面去掉 2 条。`quiet` 的临时目录用允许的父目录，保留拒绝网络的断言                                                                                                           |

按此清单删除 35 条。新增的条数以 D1a 完成后的清单为准。

**单元测试：**

| 文件                                                                                                                                                                                                                                                                          | 去向                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main/appkit/*.test.ts`，64 个文件、391 处用例                                                                                                                                                                                                                            | D3 删除，全部引用将删除的文件。涉及数据安全的行为都在下层或新界面另有测试：摘记冲突和迟到的回执 `U/paper/notes/notes.*.test.ts`；报告文件夹的确认 `src/main/readerService.root*.test.ts`；密钥 `providerHandler.test.ts`；知识库写入 `U/wiki/wikiWrites.test.ts`                                                                                                                                                                                                                                                    |
| `applicationMenu`（9）、`auxiliaryWindows`（2）、`recordWindowRouting`（3）、`nativeAppKitRuntime`（7）、`nativeGlassRuntime`（4）、`nativeGlassSession`（14）                                                                                                                | D3 删除，只属于旧界面。`windowTitle.ts` 的一条由 `nativeAppKitRuntime` 移出                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `interfaceRoute`（3）                                                                                                                                                                                                                                                         | D2 删除，由 RM3 代替                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `App.*`（8 个文件）、`AppTopbar`、`DailyPapersView.empty`、`DailyStream`、`DataAnalyticsView`、`DiscoverRunStatus`、`LocalSearchPanel`（3 个）、`MySourcesDialog.focus`、`PaperPromotionAction`、`ResizableSplitPane`、`SettingsView`、`SourceCatalogView`、`discoverSession` | D3 删除。同类行为在 `UnifiedApp.*`、`U/{discover,today,statistics,search,settings,wiki}/` 的测试中；侧栏拖动、强调色、按等级和方向筛选来源没有代替，已由用户同意去掉或不存在于新界面                                                                                                                                                                                                                                                                                                                                |
| `ReportReader*`（17 个）、`useReportReader{Mutations,Scroll}`、`useSettingsReader`                                                                                                                                                                                            | D3 删除。同类行为在 `U/{today,weekly,paper}/`、`U/app/reader*.test.ts` 和 `U/settings/reading/` 的测试中                                                                                                                                                                                                                                                                                                                                                                                                            |
| `styles.test.ts`（30）、`nativeGlassProjection`（7）、`useNativeGlass`（18）                                                                                                                                                                                                  | D3 删除，只检查旧样式和玻璃层                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `reading/legacyReadingBody.test.tsx` 和快照                                                                                                                                                                                                                                   | D3 删除，它比较的是旧阅读区。共用的正文由 `PaperReadingContent.test.tsx` 检查；D3 先核对快照中的每种 Markdown 写法都在那里，缺少的补上                                                                                                                                                                                                                                                                                                                                                                              |
| `useReaderPageZoom.test.tsx`（6）                                                                                                                                                                                                                                             | 随文件移动，断言不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `shared/{discoverRunProgress,sourceChoice,sourceHealth}.test.ts`、`shared/nativeGlass.test.ts`                                                                                                                                                                                | D3 删除前三个。`nativeGlass` 在 D3 去掉使用 `nativeGlassSchema.ts` 的断言，因为这个文件在 D3 删除；对 preload 解析的断言留到 D4，随 `nativeGlass.ts` 删除                                                                                                                                                                                                                                                                                                                                                           |
| `shared/localSearch.test.ts`、`core/menus/contextMenu`、`core/appearance/systemAccent`、`core/storage/analyticsRepository`、`core/integrations/llmWikiDaily`、`shared/llmWikiDaily.test.ts`                                                                                   | D4 随文件删除。`llmWikiDiagnostics.test.ts` 引用最后一个，去掉旧日报的断言，保留路径别名的诊断。`shared/llmWikiDaily.test.ts` 只检查旧的空状态，所以删除；导出 schema 和报告解析的测试保留                                                                                                                                                                                                                                                                                                                          |
| `shared/{readerDisplay,sourceCatalog,sourceDate,sourceGroups,sourceIdentity,readerWorkspace,llmWikiListFilter}.test.ts`                                                                                                                                                       | D4 保留文件，只去掉第 12 节已删除导出的断言。`sourceCatalog` 仍核对恰好 22 个来源，改为直接计数；`sourceGroups` 仍核对分组不重复不遗漏；`sourceDate` 保留只有月份的日期和区间；`sourceIdentity` 保留编号的对应；`readerWorkspace` 保留 arXiv 地址                                                                                                                                                                                                                                                                   |
| `shared/{readerDocument,readerDocumentLayout,readerGraphScene,readerRelatedDaily}.test.ts`                                                                                                                                                                                    | D3 随文件删除。恶意 HTML 的检查由 `unified-security` 代替；`readerRelatedDaily` 的日期规则先与 `U/paper/relations/` 的测试核对，缺少的补上                                                                                                                                                                                                                                                                                                                                                                          |
| `core/storage/{localSearchRepository,localSearchScope}.test.ts`                                                                                                                                                                                                               | D4 删除，由 `core/storage/library/` 的搜索测试代替                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 其他使用 `getAnalyticsSnapshot`、`searchLocal` 或 `DiscoveryService.refresh` 的测试，如 `discoveryService`、`e2eNetwork`、`researchRepository*`、`genericSourceMigration`、`statisticsRepository`、`library/items`、`libraryPaperInfo`                                        | D4 保留文件。断言改用新的统计、搜索或旧表的直接读取；只检查“全部刷新”的几条删除。`e2eNetwork` 删除“全部刷新”后，另有用例经过发现的检索证明 GitHub 的替身不发出真实请求                                                                                                                                                                                                                                                                                                                                              |
| `llmWikiCacheAfterWrite`                                                                                                                                                                                                                                                      | D4 改用批量的 `getLlmWikiStatuses`，按编号取值；迟到的“未收录”仍不能覆盖写入后的“已收录”                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `trial/services`、`trial/runtime`                                                                                                                                                                                                                                             | D4 去掉旧的全部刷新、旧菜单和旧设置；保留单个来源刷新的拒绝、分享的拦截、`state` 和 `select` 的文件夹限制                                                                                                                                                                                                                                                                                                                                                                                                           |
| `readerService.root{Confirmation,Identity}`                                                                                                                                                                                                                                   | 不变，使用保留的内部 `getState`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `defaultStart`、`startOrder`、`windowStart`、`e2eStart`、`readerWiring`、`libraryAccess`、`testPackage`、`trial/guard`、`mainWindow`、`systemTexts`、`closedInterface`                                                                                                        | D2 保留。三种界面的循环改为 `THERSS_UI` 的各种值，期望都是新界面；只属于 AppKit 的单条删除：`windowStart`“…native interface cannot be attached”“Q1 does not show a window that is attached…”，`defaultStart`“SW1 a desktop test of an old interface”一组、“R2 limits the reports…”和“R6…”。“has its menu when AppKit is attached, and at once for a page”保留页面的一半。删除旧测试启动的一组之前，先核对 `libraryAccess.test.ts` 中有统一界面的同类检查。`e2eStart` 的临时目录改用允许的父目录，保留拒绝网络的断言 |
| `libraryService` 中传入 `none` 的一条                                                                                                                                                                                                                                         | D2 去掉 `none` 一行，保留 `closed`、缺少 `editions` 和正常 `open`                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `libraryAccess` 的旧设置                                                                                                                                                                                                                                                      | D4 改用 `state` 和 `select`；保留越界的拒绝、合法路径和 `state` 的转发                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `U/UnifiedApp.test.tsx`、`U/settings/settings.test.tsx`                                                                                                                                                                                                                       | D4 去掉两个旧命令的模拟；保留菜单打开设置并记住标签、点击来源标签、导航折叠按钮                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `U/app/services.testSupport.tsx`、`U/paper/analysis/` 的 `analysis.testSupport.ts`、`analysisRuns.test.ts`、`AnalysisTab.test.tsx`                                                                                                                                            | D4 去掉替身中的 `searchLocal`。原来“没有搜索”的断言改为 `FakeLibrary.search` 没有新增请求；保留取得条目和按编号取得的次数                                                                                                                                                                                                                                                                                                                                                                                           |
| `analysisLanguage`                                                                                                                                                                                                                                                            | D4 去掉旧菜单；替身提供能执行回调的 `library` 写入和用到的 `unified` 服务。保留 LA12 的语言和版本检查                                                                                                                                                                                                                                                                                                                                                                                                               |
| `windowStart` 的退出                                                                                                                                                                                                                                                          | D2 不再数 `before-quit` 的监听器，改为发出真实的退出事件。另加：取消退出后，第一次和第二次加载失败各报告一次并以 1 退出；询问还没有答复时失败，也报告；已决定退出后不重试、不显示、不报告                                                                                                                                                                                                                                                                                                                           |
| `readerWiring`                                                                                                                                                                                                                                                                | D2 改用统一界面的启动：临时父目录使用允许的前缀，数据目录和报告在它下面，设置直接使用统一运行时选项中的 `state` 和 `select`，不再经过 D4 要删除的 `wikiSettings`。保留的断言：先保存，再诊断；旧的读取票据失效；保存失败不影响正在进行的读取；已保存而诊断失败为 `unchecked`，没有保存为 `not-saved`                                                                                                                                                                                                                |
| `core/architecture/visibleChecks`                                                                                                                                                                                                                                             | D2 由四项改为三项，仍核对必需项失败、建议项只报告和安全停止                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `unifiedMenu`、`U/boundaries.test.ts`                                                                                                                                                                                                                                         | 保留。`unifiedMenu` 中两条与旧菜单比较的用例在 D3 改为固定清单；内容安全策略改为与写在测试中的固定基线比较；“旧代码不引用 `U/`”改为顶层不再有其他页面代码。D4：`boundaries` 中“三种旧写法在 `api.ts` 中存在”改为 `api.ts` 和页面中都没有这三种旧写能力                                                                                                                                                                                                                                                              |
| `windowApplication*`（3）、`windowApplicationRuntime`、`systemTexts`、`providerHandler`、`libraryService`、`savedContent`、`leftWindow`、`quitting`、`protectedRefresh`、`wikiPolicy`、`readerService.round2`                                                                 | D4 保留。去掉旧接口的部分，“stays as it is in the old interfaces”几条删除；同一条中仍有效的校验改由保留的方法检查。`protectedRefresh` 中“没有读取兴趣档案”的断言保留，它能发现以后的误读                                                                                                                                                                                                                                                                                                                            |
| D1b 改变的 5 处                                                                                                                                                                                                                                                               | ① 单个来源的历史刷新、② 部分规范化和 Hugging Face 令牌：都改为期望空档案。③ arXiv 和 GitHub 合在一起的一条只保留 arXiv，并改名，GitHub 由新用例检查。④ 没有档案时，GitHub 改为新的说明，没有请求，没有运行记录。⑤ `e2eNetwork` 的单独刷新去掉 GitHub 一行。`list_today_items` 的说明在 `server.test.ts` 中另加断言                                                                                                                                                                                                  |
| `mcp/server`                                                                                                                                                                                                                                                                  | D4 把 `list_today_items` 的 `title` 也改为旧收件箱，与说明一致                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `core/architecture/native-smoke{Options,Diagnostics}`、`readerProbes`                                                                                                                                                                                                         | D3 删除。`nativeSmokeStep`、`smokeApplication`、`visibleChecks` 保留                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `core/storage/library/` 的其他测试、`oldWriteInventory`                                                                                                                                                                                                                       | 不变，它们保护升级和再次带回                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

覆盖率四项和 `U/` 的单独要求仍不低于 80%，`windowApplication*.ts` 归入主配置后也须达到。

#### 15. U1：不使用旧兴趣档案时的排序

- **合并 D1b 之前：** `refreshSourceContent` 读取旧兴趣档案。没有档案时，其他来源使用空档案 `SOURCE_BROWSE_PROFILE`，GitHub 报错。档案只影响分数和匹配理由，不影响取得哪些内容；保存的档案损坏时，刷新失败。
- **以后：** 总是使用空档案。分数只由两部分组成，都是现有的规则：

| 部分                           | 分数                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------- |
| 更新的时间；没有时用发布的时间 | 2 天内 14；7 天内 9；30 天内 4；更早为 0；只有月份的日期，或不能读取的时间不加分 |
| 星标、下载、点赞中第一个有值的 | `min(12, round(log10(数量 + 1) × 4))`；没有或为 0 时不加分                       |

- **排序键和数量限制不变：** 较新的日期在前，日期相同时分数高的在前，再按编号；日期窗口和最多 200 条不变。
- **分数和可见性会变：**
  - 受保护的条目（已收藏、忽略之前已收藏、已有分析）整行不更新，保留旧分数。
  - 普通的旧条目再次命中时，更新文字、分数、理由和排除标记。以前被旧兴趣档案排除的条目可能重新显示；日期相同时，第 200 和 201 条可能互换。
  - MCP 的 `list_today_items` 按分数排序，并去掉已排除和已忽略的条目，所以旧收件箱中条目的顺序和可见性也可能改变。新版本不向它增加条目。
- **GitHub：** 在任何请求和写入之前返回“不支持单独刷新”，页面继续停用按钮。检索 GitHub 不变。
- 旧兴趣档案的表和内容保留，不读取也不改写。不为统一分数而回写历史条目。

用例（固定时间、合成内容、没有网络）：

1. 同一份数据库的三个副本：没有档案、有档案、档案损坏，刷新同一批内容，条目、分数、理由和顺序都相同，并等于写在测试中的基线。
2. arXiv 和一个普通来源各测一次；三种情况的档案行逐字不变。
3. GitHub 在三种情况下都返回“不支持”，没有请求，没有新的来源记录。
4. 三类受保护的条目在刷新后整行不变；普通旧条目更新分数和排除标记。窗口用例沿用 `unified-settings`“A2 单独刷新一个来源…”。
5. 日期相同的第 200 和 201 条，以及 MCP 返回的顺序和可见条目，等于写在测试中的基线。
6. D4：档案损坏时，来源页仍显示健康状态，保存更新仍报告成功。

#### 16. 冻结验收：软件中没有旧界面

清单放在 `scripts/old-interfaces.mjs`，源代码检查和打包检查共用。**优先写“只允许什么”，再写“不能有什么”，** 这样换了名称重新带入的页面也会失败。

| 编号       | 检查                                                                                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RM1 源代码 | `npm run check` 中的 `oldInterfaces.test.ts` 读取 `git ls-files`、没有跟踪的文件，以及 `src/`、`native/`、`scripts/` 中被 git 忽略的文件，因为构建也会读取它们：只允许的位置和不能出现的内容都符合下表。依赖、脚本名称、构建入口、CI 步骤同样检查 |
| RM2 应用包 | `check:packages` 增加 P4，检查 `app.asar`、解包目录和 Resources：`out/` 下只有 5 个目录，没有 `lucide-react`，并符合下面的四条规则。D4 起启用。CI 使用“只查默认包”的方式；最后的检查仍要求两个包都在，缺一个就失败                                |
| RM3 运行时 | 见下文                                                                                                                                                                                                                                            |
| RM4 保留   | 下面“有意保留”的每一项都在，原有的升级、还原、再次带回和 MCP 用例通过                                                                                                                                                                             |
| RM5 文档   | 第 17 节列出的当前文档不把旧界面写成可用的功能，不含 `THERSS_UI=`。自动核对它们的链接、命令名称和图片文件。截图是否为新界面由人判断，看过的图片记录摘要，图片改变后要重看。变更记录、ADR 正文和历史文件不参加                                     |
| RM6 接口   | 用真实的 preload 与写在测试中的清单比较，见下文                                                                                                                                                                                                   |
| RM7 数据   | 0.6.0（产品代码 `2a48e63`）和 0.7.0 候选在合成数据上往返，见下文。脚本是 `scripts/check-data-round-trip.mjs`，手动运行，不进入 `npm run check`，因为它要取出旧提交                                                                                |

| 种类                       | 判定                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 只允许的位置               | `src/renderer/` 只有 `unified.html` 和 `src/`；`src/renderer/src/` 只有 `global.d.ts`、`reading/`、`unified/`；`native/` 只有 `fsat/`；构建的页面入口只有 `unified`                                                                                                                                                        |
| 不能有的路径               | `src/main/appkit/`、第 12 节的旧文件和旧脚本、`vitest.appkit.config.ts`、`native-host.html`                                                                                                                                                                                                                                |
| 不能有的内容               | 与被删文件相同的内容，或旧页面独有的选择器，见 RM2 的规则 1 和 2                                                                                                                                                                                                                                                           |
| 不能有的标识符，不分大小写 | `appkit`、`native-glass` 和 `nativeGlass`、`THERSS_UI`、`THERSS_NATIVE_GLASS`、`THERSS_NATIVE_SCREENSHOTS`、`native-host`、`therss-ui.node`、`therss-glass.node`、`InterfaceRoute`、`native-ui.json`                                                                                                                       |
| 不能有的旧接口             | 源代码和编译产物中都没有 28 个旧通道，按完整的值比较。`api.ts`、`ipc.ts`、preload 和页面中没有 24 个旧成员；`refresh` 是常用词，只由通道、调用对象和 RM6 检查。其他地方的同名方法按调用对象区分：存储层的调用可以，经过页面接口（`therss`、`api`、`IPC_CHANNELS`）的不行，包括可选链、换行后的点访问、方括号加字符串和解构 |
| 不能有的依赖和命令         | `lucide-react`；`smoke:native`、`smoke:appkit`、`test:appkit`                                                                                                                                                                                                                                                              |

检查的范围是 `src/`、`scripts/`、`e2e/`、`native/`、`.github/workflows/` 和根目录的配置。例外逐条写路径、标识符、用途和次数，不按目录豁免；多一次、少一次都失败。现在的例外（协调者已批准）：

| 例外                                                                                                                                                                                                                                                                  | 用途                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `scripts/old-interfaces.mjs` 和它的测试                                                                                                                                                                                                                               | 清单本身。需要旧名称的其他测试从这里读取，不另写                                                                            |
| `src/main/{startOrder,testPackage}.test.ts`、`e2e/{default-start,unified-route,unified-library-migration,unified-trial-guard}.spec.ts`、`e2e/support/unifiedApp.ts`、`scripts/smoke-packaged-app.mjs`：`THERSS_UI`，以及带引号或写成 `THERSS_UI=appkit` 的值 `appkit` | 证明这个变量不起作用（RM3）                                                                                                 |
| `src/main/libraryAccess.ts`、`src/main/defaultStart.test.ts`、`e2e/unified-settings.spec.ts`：`native-ui.json`                                                                                                                                                        | 用户的旧文件。启动时只检查它不是链接，不读取，不删除。源代码的次数按文件计算；应用包的 `out/main/` 中，所有文件合计最多一次 |
| `scripts/watch-foreground.swift`：`import AppKit` 一次                                                                                                                                                                                                                | macOS 的系统框架，检查前台应用，不进入应用包                                                                                |

- 现在的次数来自 D1c。D2 至 D4 中改变这些测试的步骤，在同一提交中改次数。
- RM3 的新用例，以及第 14 节中仍使用 `THERSS_UI` 的其他启动测试，由 D2 逐条加入例外；`THERSS_NATIVE_GLASS` 和启动参数也一样。RM7 脚本需要时同样处理。
- 存储层的同名方法不需要例外：`providerService.ts` 的 `saveModelProvider`、`readerWiring.ts` 的 `saveLlmWikiVaultPath`、`readerService.ts` 的 `getReaderState` 和 `updateReaderState`、`evaluate-discovery.ts` 的 `saveDiscoverResult`，以及产生旧数据的测试，都按调用对象通过。同一文件再加一个页面接口的调用就失败。

其他地方用不到的旧名称直接去掉：`smoke-safe-storage.mjs`、`smokeApplication.test.ts` 和 `visibleChecks.test.ts` 中的 `THERSS_UI`，以及 `readerMarkdown.ts` 的注释。

**RM2 的四条规则。** 源代码检查使用前两条，应用包使用全部四条：

1. **相同的内容。** 清单固定被删除的产品文件、样式、脚本和原生代码在 `27ee30d` 中的摘要，不包括测试和测试辅助文件；`vitest.appkit.config.ts` 是配置，列入。源代码（包括没有跟踪和被忽略的文件）和应用包中都不能有相同的内容。这能发现只改了名称的旧文件。D4 核对两项：
   - **产品文件：** 从 D2 到 D4 累计删除的路径，除去测试和测试辅助文件，必须等于清单中的文件。移入 `U/` 的三个文件逐个说明：

     | 文件                           | 列入清单       | 原因                                         |
     | ------------------------------ | -------------- | -------------------------------------------- |
     | `reportReaderSession.ts`       | 是             | 只移出仍使用的部分，原来的完整内容不能再出现 |
     | `reportReaderMutationStore.ts` | 是             | 同上，只保留来源切换                         |
     | `useReaderPageZoom.ts`         | 否，唯一的例外 | 整个文件移入 `U/`，内容仍使用                |

   - **测试：** 每个被删除的测试文件都要在第 14 节有去向，逐个核对代替的断言。
2. **旧页面独有的选择器和挂载点。** 列入清单，在源代码和编译产物中查找。新旧页面共用的名称不列入，如挂载点 `root`。
3. **唯一的页面入口，没有多余的文件。** HTML 只有 `out/renderer/unified.html`。从主程序、preload、这个页面和 MCP 程序出发，包中每个应用自己的文件（js、cjs、mjs、css、html 和动态加载的部分）都必须被引用到，多出来的报错。
4. **原生模块。** 应用自己的只有 `out/native-fsat/therss-fsat.node`，第三方依赖的单独列出。其他任何位置的 `.node` 都报错。

**修订（2027-01-01，协调者已批准）：** electron-builder 按许可的要求，把 Electron 的两份许可文件放在 Resources 中，P4 第一次检查真实的包时误报。只允许 `LICENSE.electron.txt` 和 `LICENSES.chromium.html` 这两个名称，位置固定，内容与已安装的 Electron 逐字节相同；其他情况仍然报错。

打包前清空 `out/`。D1c 的反例：改了名称的旧组件和旧样式、旧的 JS 动态文件、另一个 HTML 入口、藏在其他目录的原生模块、解包目录中的旧文件，以及放在被忽略目录中的旧文件。

**最终的两个包** 从干净的检出构建；或者先确认 `src/`、`native/`、`scripts/` 中没有未跟踪的文件，包括被忽略的。

**局限：** 改写过内容的备用页面不能靠清单识别。11 个没有样式的旧 hook 和状态文件（其中 `useReaderPageZoom.ts` 本来就保留）改写后也不能识别，由独立审查核对。页面接口的别名、作为参数传入后的解构，以及拼接出的成员名也不能识别，由 RM6 的实际成员清单和独立审查核对。D2、D4 和合并结果的独立审查须核对入口、加载页面的调用和渲染的分支。

**RM3 的用例：**

D2 完成 1 至 5，用注入的启动身份、文件和加载结果；D4 再固定菜单和应用命令的全部清单。

1. **五种身份 × 六种输入。** 默认包、测试包、桌面测试、隔离试用、从源码启动；`THERSS_UI` 未设置、为空、`unified`、`appkit`、`web`、任意其他值。空字符串必须真正出现在环境中，辅助函数不能把它当作未设置。结果只有 `unified.html`，或第 7 节规定的说明页或拒绝。
2. `THERSS_NATIVE_GLASS` 的各值、`--appkit`、`--web`、`THERSS_UI=appkit` 写成启动参数，以及数据目录中的 `native-ui.json` 和 `unified-ui.json` 中多余的 `ui` 字段，都不改变结果。
3. 第一次和第二次加载失败、资料库迁移失败、页面进程退出时，只有错误说明、重试或结束，不打开其他页面。
4. 核对**所有**窗口的地址和统一页面的标记，不只看第一个窗口；没有备用窗口。实际菜单的每一项都来自统一菜单。
5. 身份、目录、隔离和单实例的检查次序不变。主进程中加载页面的调用只有两处：`unified.html` 和说明页。

默认包的冒烟带有桌面测试的标记，走的是测试分支，**不能证明没有标记的真实启动**。后者写“待验”，安装 0.7.0 时由第 9 节的步骤核对。包前的检查、包后的 RM2 和实机核对分开记录。

**RM6 的数字。** 在 `27ee30d` 上用脚本数出，D4 写成测试中的固定清单。测试中的旧成员名称从清单的 `OLD_METHODS` 导入：

|                    | 现在 | 去掉 | 增加                   | 以后                                                                                                          |
| ------------------ | ---- | ---- | ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| 页面接口的顶层成员 | 67   | 24   | 1（`getSourceHealth`） | 44，其中 `library` 和 `unified` 各有 10 个成员                                                                |
| 通道               | 89   | 28   | 1                      | 62：58 个请求、1 个单向发送（`answerLeave`）、3 个发往页面的事件（`appCommand`、`discoverProgress`、`leave`） |

- 分别核对四种登记：请求的处理器、单向发送的监听、发往页面的事件、页面的订阅和解除。只数处理器会漏掉旧的 `setSettingsDirty`、强调色通知和玻璃事件。
- 用真实的 preload 核对顶层和嵌套的成员。
- 每个请求仍只接受主框架，并检查参数格式。

**RM7 的用例。** 三份合成数据库：0.5.0 没有迁移的、已经迁移的、还原的旧备份。每份都按 0.6.0 → 0.7.0 → 0.6.0 → 0.7.0 打开：

1. 表、列、索引、资料库版本、`unified-ui.json` 的版本和 `integrity_check` 在两个版本之间相同。
2. 没有未完成的任务时，只打开和退出，旧表逐行相同。
3. 0.6.0 读出 0.7.0 写入的内容，并写入收藏、取消收藏、删除、忽略和摘记；0.7.0 再打开时按现有规则带回，第二次打开不重复。
4. 预期的差异单独列出：中断的写入回执在启动时收尾；主动刷新过的来源条目按第 15 节更新。

**有意保留，不算旧界面。** 报告中单独列出：

| 保留                                                                                                                                                                                                        | 理由                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 全部旧数据表和用户数据，包括旧兴趣档案                                                                                                                                                                      | 用户的数据；0.6.0 和更早的版本退回时仍要读取                                                                                                                                               |
| `src/core/storage/library/` 的迁移和带回、`oldWriteGuard.ts`、向旧表的同步写入                                                                                                                              | 从 0.5.0 直接升级；还原备份或打开旧版本后，旧表会再次改变                                                                                                                                  |
| 存储层中没有页面能直接调用的旧方法：`setTriageState`、`updateReaderState`、`saveDiscoverResult`、`saveInterestProfile`、`upsertRankedItems`、`replaceDailySourceItems`，以及读取方法 `getDashboardSnapshot` | 迁移和带回的测试用它们产生和读取旧版本的数据，`oldWriteInventory.test.ts` 核对每一处都受保护。`updateReaderState` 另由报告服务的内部写入使用，`saveDiscoverResult` 另由评估脚本使用。见 T1 |
| MCP 的 `list_today_items`                                                                                                                                                                                   | 客户端可能在用，只改说明和标题                                                                                                                                                             |
| `native/fsat/`                                                                                                                                                                                              | 安全读取报告文件夹，不显示界面                                                                                                                                                             |
| `window-state.json`、`native-ui.json`                                                                                                                                                                       | 前者由新界面使用；后者是用户的文件，不读取也不删除                                                                                                                                         |
| `assets/brand/` 和 `docs/brand/` 的旧图标                                                                                                                                                                   | 图标的历史，不进入应用包。见 T2                                                                                                                                                            |
| 变更记录、`docs/{audits,history}/`、`docs/APPLE_NATIVE_PRODUCT_AUDIT.md`、已有 ADR 的正文                                                                                                                   | 历史不改写，只改 ADR 的状态                                                                                                                                                                |
| 代码注释中说明旧数据来源的“旧界面”                                                                                                                                                                          | 解释保留的升级代码。描述现在行为的注释要改                                                                                                                                                 |

#### 17. 文档、CI、安装和退回

**文档（D5a）：** README、`PRODUCT.md`、`GOALS.md`、`AGENTS.md`、`task_plan.md`、`docs/{DESIGN,UNIFIED_UI_SPEC,ENGINEERING_PRACTICES,ROADMAP,LOCAL_UPDATE,MARKET_RELEASE,AGENT_SETUP,PRIVACY,SECURITY,SUPPORT,USER_GUIDE}.md`、`skills/therss-ui-improvement/**`。去掉“临时回到旧界面”的章节和 `smoke:appkit`、`smoke:native`；改写后核对全部锚点链接。ADR 0014 改为已完成；0010、0011 和 0013 改为由 0014 代替，正文不改。`CHANGELOG.md` 增加 0.7.0，旧条目不改。

**CI 计划。** 这里只写计划，执行时随 D2 至 D4 修改，推送另行批准：

- 保留任务名 `quality` 和 `desktop`，它们是必需检查。不改名，不拆成矩阵，所以不需要改分支保护。
- `quality`：Node 24 和 26 的 `check`、`npm audit` 都保留。`check` 去掉 `test:appkit`，AppKit 的用例同时消失。
- `desktop`：只去掉 “Complete AppKit behavior” 一步（D2）。保留构建、完整 E2E、打包、整包冒烟和失败时上传报告。打包改用 `npm run package:mac`，D3 之后它先清空 `out/` 再构建，所以窗口用例留下的文件不会进入包中。D4 之后，在打包后加入 `node scripts/check-package.mjs --old-interfaces --default-only`，重新带入旧界面时 CI 会失败；D4 之前它必然失败，所以不加。
- 完整 E2E 在本机约 30 分钟，与任务的 30 分钟上限相同；CI 上没有测量。按 T3，推送之前单独把上限改为 60 分钟，推送后取得实际时间，再决定是否分片。分片时任务名会改变，要加一个仍叫 `desktop` 的汇总任务。
- 现在没有取消被替代运行的设置。建议只对 PR 取消，`main` 不取消；可以与上限一起改，不在 M5-2 中。

**安装 0.7.0：** 按第 9 节第 0 至 5 步，版本核对改为 0.7.0，冒烟的预期改用 RM3，不再用 SW8 中旧界面的预期。第 6 步改为：

1. 退出 0.7.0。MCP 从第 2 步起一直停用，直到往返核对完。
2. 核对回执中的 `previousApp` 是 0.6.0，指纹等于 `previousBundleSha256`，再打开它一次，核对收藏、摘记和设置。
3. 退出 0.6.0，打开 0.7.0，再核对一次。
4. 最后恢复 MCP 客户端。

时间另与用户约定。

**退回 0.6.0：** 没有即时切换。

1. 退出全部副本并停用 MCP，核对本次回执的 `previousApp` 和 `previousBundleSha256`。**旧包不存在，或指纹不同，就停止并报告，** 不移动任何应用。
2. 按 `docs/LOCAL_UPDATE.md` 的“新应用不能启动”，把 0.7.0 移到新位置保留，把 0.6.0 改回原名，再核对指纹。
3. **不还原数据库。** 打开 0.6.0 核对内容；仍可以用 `THERSS_UI=appkit` 打开旧界面。
4. 最后恢复 MCP 客户端。

所以 `previousApp` 的 0.6.0 要保留到用户接受 0.7.0，任何步骤都不删除它。

**0.7.0 打开过的数据能否由 0.6.0 读取：可以，条件是 M5-2 不改变表、列、资料库版本和 `unified-ui.json` 的版本。** 依据：M5-2 不改变建表、迁移和写入资料库的代码，两个版本的资料库版本相同；M5-1 已用 0.5.0 的存储代码读写迁移后的合成数据库，旧表逐行相同（[SW5b](M5_REPORT.md#旧存储代码的读写sw5b)）。这是从代码得出的结论，RM7 用 0.6.0 的存储代码核对，安装后的第 6 步用完整的 0.6.0 核对；在此之前写“待验”。预期的差别有两项：启动时收尾的写入回执，以及 0.7.0 刷新过的来源条目使用第 15 节的分数。

#### 18. 裁定

**用户：** 没有新的产品问题。开始安装 0.7.0 和显示窗口的检查之前，另约时间。

**协调者已决定（2027-01-01）：**

| 编号 | 问题                                             | 决定                                                       |
| ---- | ------------------------------------------------ | ---------------------------------------------------------- |
| T1   | 存储层中没有页面能直接调用的旧方法，是否也删除？ | 保留。它们是升级测试的依据，少数还有内部使用。以后单独清理 |
| T2   | 旧图标文件是否删除？                             | 保留，它们是品牌历史，不在包中                             |
| T3   | CI 的 30 分钟上限                                | 推送之前单独处理，不在 M5-2 中                             |
| T4   | `npm audit` 现在因 `js-yaml` 失败                | 推送之前单独处理，不在 M5-2 中                             |
| T5   | 来源页由 `getDashboard` 改为只读健康状态         | 采用，条件见第 13 节 D4                                    |

**D5b 的次序和停止条件：**

1. 版本 0.7.0 和包前检查：RM1、RM3 至 RM6，合并结果的审查没有未解决的 High。
2. 在固定的候选上运行 RM7，记录两端的提交和结果。
3. 从同一个最终提交制作两个包。
4. RM2（两个包都在）和指纹。
5. 在约定的时间运行显示窗口的检查和安装。
6. 用户试用并接受。

没有做的检查写“待验”。

**已知限制（D5b 写入报告，M5-2 不修）：** 在模拟的强制颜色下，已选中的导航、标签、筛选和日期，有没有焦点时外框相同；独立成行的公式显示为实心方块。没有核实 macOS 是否会启用这种模式。

## 分工和合并顺序

**M5-0a 和 M5-1a 现在就可以开始。M5-0a → M5-0b、M5-0c、M5-1b 同时进行 → M5-0d → 合并 M5-1b → M5-1c → 审查、可见检查、替换、用户验收。** 用户选择跟随时，M5-0e 在 M5-0b 之后。

| 步骤                 | 角色和模型                                        | 独占文件（没有另写时，测试与源文件归同一步）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **M5-0a 语言接口**   | `native-ui`，Claude Opus 5.6 high                 | `src/shared/unifiedSettings.ts`、`src/main/{uiPreferences,unifiedRuntime,unifiedHandlers,unifiedMenu,systemTexts,windowApplicationRuntime}.ts`、`src/main/index.ts` 的接线、`src/main/trial/runtime.ts` 的页面参数；`U/copy/**` 的拆分和全部引用的改名、`U/copy/{language,clock}.ts`；`U/app/{preferences,settingWrites,messages,undo,unifiedApi}.ts`；`U/{components,shell,commands}/**`；`U/{main,UnifiedApp}.tsx`、`src/renderer/unified.html`、`U/settings/appearance/**`；`U/boundaries.test.ts`、`U/copy/chinese.test.ts`；三处密钥提示的中文键和英文占位。**一次性更新后归还**（用统一的取文函数，保留原断言）：`U/app/{libraryReceipts.test,randomLibrary.testSupport}.ts` 归 0b；`U/settings/settings.test.tsx`、`U/projects/projectForms.test.ts`、`e2e/unified-{settings,projects}.spec.ts` 归 0c |
| **M5-0b 阅读和发现** | `native-ui`，Claude Opus 5.6 high                 | `U/copy/en/{common,detail,today,weekly,discover,search,reasons}.ts`；`U/{app,today,weekly,paper,discover,search}/**`，M5-0a 的文件除外；分析和检索的密钥提示                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **M5-0c 其余页面**   | `native-ui`，Claude Opus 5.6 high                 | `U/copy/en/{library,projects,wiki,reading,sources,sourceNames,connections,analysisSettings,settings,statistics,help}.ts`；`U/{library,projects,wiki,settings,statistics,help}/**`，外观页除外；测试连接的密钥提示                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **M5-0d 合并和扫描** | `native-ui`，Claude Opus 5.6 high                 | 新 `e2e/unified-language.spec.ts`、`e2e/support/unifiedLanguage.ts`；启用双语扫描，接手 `U/boundaries.test.ts` 和 `U/copy/chinese.test.ts`；收紧第 3 节的共享类型；`U/styles/**` 的版式修正                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **M5-0e 分析语言**   | `native-ui`，Claude Opus 5.6 high；只在跟随时执行 | `src/core/models/modelGateway.ts`、`src/core/analysis/analysisService.ts`、`src/core/agents/localAgentService.ts`、`src/shared/analysis.ts`、`U/paper/analysis/AnalysisEntry.tsx`，以及取得语言的接线                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **M5-1a 升级**       | `core-retrieval-storage`，Claude Opus 5.6 medium  | `src/core/storage/library/{privateFolder,backup}.ts`、`migrate.test.ts`、新 `upgrade.test.ts` 和两份旧结构的合成数据；`scripts/{local-beta-installer,install-local-beta}.mjs`、`src/shared/localBetaInstaller.test.ts`；`src/core/models/providerService.ts`、`src/main/providerHandler.ts` 和它的测试中的密钥失败（返回值的类型等 M5-0a 合并后接上）                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **M5-1b 默认启动**   | `core-retrieval-storage`，Claude Opus 5.6 medium  | `src/main/{interfaceRoute,libraryAccess,closedInterface,testPackage,nativeAppKitRuntime}.ts`、新 `src/main/defaultStart.ts`、M5-0a 合并后的 `src/main/index.ts`；**依赖默认路线或测试目录的全部测试和脚本**：`src/main/e2eStart.test.ts`、`e2e/{unified-route,unified-trial-guard,quit,test-network}.spec.ts`、`e2e/support/unifiedApp.ts`、`scripts/smoke-{packaged-app,reader-fsat-package,native-appkit,safe-storage}.mjs`、`.github/workflows/ci.yml`                                                                                                                                                                                                                                                                                                                                                    |
| **M5-1c 发布准备**   | `release-devops`，Claude Opus 5.6 medium          | `package.json`、`package-lock.json`、`scripts/check-package.mjs` 的版本核对、第 11 节的文档和截图、`M5_REPORT.md`；整包检查；执行第 9 节的替换                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

1. **每步合并时 `npm run check` 必须通过。** M5-0a 中 `copy/en` 先等于中文；Z1 继续扫描全部组件，只从文案部分排除英文占位，保留文件数量的断言；“英文文件没有汉字”等双语扫描由 M5-0d 启用。证明缓存已更新的假英文只在测试中使用。
2. M5-0a 合并后，它的接口冻结。需要改别人的文件时停下来报告协调者。0b 和 0c 都用第 5 节的译法。
3. `src/shared/` 和 `src/core/` 中的文字不翻译，由 `U/copy` 对应。
4. M5-1b 改变默认路线时，在同一次合并中更新受影响的测试、脚本和 CI，不留给下一步。
5. **审查：** `qa-security-reviewer`，GPT-6.3-Astra high，只读。合并前单独审查 M5-0a、M5-1a、M5-1b，以及执行时的 M5-0e；其余的合并审查分为两部分：英文界面在 M5-0d 之后，合并结果在 M5-1b 和 M5-1c 之后。每部分最多三轮，第三轮仍有 Critical 或 High 时停止，报告用户。
6. 角色和模型以本契约为准。规则和验收的改变先由协调者批准，再写入 Acceptance-change log。

## Uncertainty Reducer

| 未知                                     | 怎样减少                                                                                                                                                                         | 做不到时                                                        |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 重新渲染能否更新所有缓存的文字           | M5-0a 用假英文切换后扫描现有页面，给出遗漏清单                                                                                                                                   | 清单交 0b 和 0c 逐项处理，不用重新挂载代替                      |
| 重新载入时怎样得到新的 `lang`            | M5-0a 先试由页面更新自己地址中的参数                                                                                                                                             | 由主进程重新 `loadFile`                                         |
| 默认包能否在隔离环境中按真实条件启动     | M5-1c 先用**不含 TheRSS 代码**的最小 Electron 程序和 `CFFIXED_USER_HOME`，核对应用数据、临时目录和钥匙串的实际位置。三项都证明在一次性目录中，才启动默认包（没有测试标记和参数） | 不启动，写“待验”，不提前算通过。做到时也不代替第 9 节第 4、5 步 |
| 三种界面共用一把锁时，能否显示正确的窗口 | M5-1b 先做同一目录中 `appkit` 和统一界面互相启动的安静测试                                                                                                                       | 报告协调者。不能自行改为只锁统一界面                            |

## Frozen Acceptance Contract

**M5-0**

| 编号 | 检查                                                                                                                                                                                                                                                                                                                                                                                   |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LA1  | 新的数据目录是中文，系统语言为英文时也是。选 English 后不重启，页面、选项、菜单、对话框和 `<html lang>` 都变为英文；重新载入、关闭窗口再打开、重启后，第一帧都是英文                                                                                                                                                                                                                   |
| LA2  | 文件中 `language` 缺失、为 `fr`、为数字时是中文，主题、缩放和分析方式保留；文件损坏时全部为默认值；IPC 收到 `fr` 时拒绝，文件不变                                                                                                                                                                                                                                                      |
| LA3  | 写入失败：三处保持原语言并写原因。回执丢失：三处都是实际保存的语言。回执丢失且重新读取失败：显示“还没有确认”，这一组停用，“重新读取”成功后三处一致。重建菜单失败：显示已保存，页面和系统文字已切换，下次重建后菜单恢复。较早的读取后到时不改变语言                                                                                                                                     |
| LA4  | 对每条路径先不切换语言走一遍，再切换语言走一遍，丢失的内容不多于前者：没有保存的摘记、项目表单、普通设置表单、日报的论文和列表位置。切换后焦点仍在语言控件。密钥仍清空，且不出现在草稿和日志中                                                                                                                                                                                         |
| LA5  | 类型测试：英文少一项、多一项或参数类型不同时不能编译。运行时测试：两种语言的键、数组长度相同；带数量的英文 0、1、2 正确；嵌套对象在切换前后身份相同                                                                                                                                                                                                                                    |
| LA6  | 英文模式打开每个页面和 M4 已有的空、失败、部分、等待状态，**DOM 文字、无障碍名称、占位文字和 `title` 中没有汉字**；包括逐个展开 22 个信息源、用只出现在英文说明中的词查找并核对命中的来源编号、12 小时制时间、摘记冲突恢复。使用全拉丁字母的合成内容。例外按节点排除，不豁免整页：选项 `中文`、实际保存的摘记前缀和原始摘记、`e2eFixtures.ts` 的分析正文                               |
| LA7  | 中文模式用全中文的合成内容做同样检查，不出现英文界面文字；沿用 Z1 的名称清单，例外为选项 `English`、不认识的匹配理由和知识库句子                                                                                                                                                                                                                                                       |
| LA8  | **双向切换：** 切换前先打开选择框、筛选、菜单，并留下带“撤销”的提示和一个还没有返回的请求；不重启走完全部页面。没有残留文字；撤销只执行一次；迟到的失败用新语言显示；旧提示不重复朗读。另测：先关闭带“撤销”的提示，再换语言，再按 ⌘Z，反馈为新语言，`changeId` 不变，只执行一次                                                                                                        |
| LA9  | 单元检查：菜单、`SystemTexts`、`leaveQuestion`、启动失败的说明，两种语言完整；旧界面的 `ENGLISH` 与 `ed29ca2` 逐字相同。`boundaries.test.ts`：汉字只在 `U/copy/zh/`；其他文件没有界面文字，模块顶层没有算出的文字                                                                                                                                                                      |
| LA10 | 英文模式新建“Method”摘记，数据库中是 `[方法] …`；换成中文后类别为“方法”；旧摘记和旧界面不变                                                                                                                                                                                                                                                                                            |
| LA11 | 四种宽度 × 100% 和 150% × 浅色和深色：没有横向滚动、重叠或被截断的按钮和标签（内容除外）；附截图                                                                                                                                                                                                                                                                                       |
| LA12 | **K1 不跟随：** 不适用（K1 已决定跟随）。**K1 跟随：** 模型服务和本地代理各测论文和通用条目，两种语言的请求和版本号相符；主进程收到请求后换语言，请求和版本仍是收到时的语言；页面核对来源期间换语言，这次分析用新语言，请求和版本相符；中文请求和版本在任何长度下都与 `ed29ca2` 相同；英文请求过长时只裁减来源的文字，固定指令、分隔符和标题完整；旧结果的出处不变成“未知”，不标为过期 |

**M5-1**

| 编号 | 检查                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SW1  | 第 7 节判定表的每一行，以及混用、不完整的标记和不认识的 `THERSS_UI`、旧系统。测试包带 `THERSS_UI=web` 和 `appkit` 时都是统一界面。`THERSS_E2E_FIXTURES` 为空串和 `0` 时拒绝，未设置时按没有标记处理。每个拒绝和说明页的情形，都在放有合成哨兵数据库的目录中核对：没有打开数据库，没有建立服务，没有处理回执，目录内容不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| SW2  | `verifyDefault`：正常目录、0755 目录和 0644 数据库通过，三种界面相同；没有目录时新建 0700；链接、他人的文件、硬链接、另一目录、`--user-data-dir`、只有伴随文件时拒绝，并有双语说明。逐个界面在验证之后、打开数据库之前替换合成目录，都拒绝                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| SW3  | 从源码启动，没有标记，不论 `THERSS_UI` 和开发地址，都只有说明页                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| SW4  | 第二次启动和 Dock 图标：主窗口最小化、没有窗口、只剩设置或记录窗口、正在新建时，最后都只有一个可见的主窗口；`appkit` 和统一界面互相遵守；不同目录互不影响；MCP 可以同时读取。第二个进程没有打开数据库，也没有建立服务，第一次启动还在建窗口时也一样                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| SW5  | **a 安装（M5-1a）：** 用真实的安装函数和临时目录：0755 的 `backups/` 在写备份之前变为 0700；备份在换包前通过完整性和行数检查；**已提交、没有做检查点、行数不变的更新**，安装后从回执指定的备份复制到干净目录，重新打开得到新值；注入备份校验失败时没有改名，旧应用仍在，没有成功的回执；指纹不符时不换包；两次改名之间失败时旧应用回到原名；没有数据库文件时回执写 `null`。<br>**b 存储（M5-1a）：** 用 `v0.5.0` 和 `f2e891e` 两份结构的合成数据打开并迁移，都含保存的条目、分析、WAL 中的内容和没有完成的回执：旧行和回执的原值不变；`v0.5.0` 没有 Reader 表，核对新增的空表；两个来源的同文摘记只放在 `f2e891e`；作品数和摘记份数等于按 M3 规则计算的值；分析内容和写入回执逐行核对。另用一次性脚本取出两个提交的存储代码，读写迁移后的数据库，命令和结果写入报告。<br>**c 整包（M5-1c）：** 打包之后运行 SW8 的两项冒烟。<br>**d 启动收尾（M5-1b）：** 没有完成的提升追加一条 `partial`，采集的原记录由 `running` 改为 `partial`；再次启动不重复 |
| SW6  | 安装时和应用内分别测试：`backups/` 是链接、普通文件、他人的文件夹、0500，或检查途中被替换时拒绝，不补权限；同名备份时停止；原有文件的内容和权限不变；修好后，应用内的“重试”成功。安装时，主数据库或伴随文件不符合要求，在第一次读数据库之前拒绝。**打开数据库失败和基础迁移失败**：有双语说明，不说“数据没有改变”；基础迁移分别注入事务内失败和提交后的外键检查失败，两种都核对旧行不变，只有前一种核对已撤回                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| SW7  | 新界面 → `appkit` → 新界面：旧界面新增的收藏和摘记带回；取消和删除不带回；离开“已忽略”时结束忽略；`unified-ui.json` 不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| SW8  | `smoke:package` 和 fsat 冒烟使用符合测试规则的临时目录，报告放在同一目录中：默认是统一界面，`THERSS_UI=appkit` 是旧界面。两项冒烟都要在替换前通过。**它们只证明测试分支，** 没有测试标记的真实启动见 Stop condition 的“替换后”一栏                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| SW9  | 记录本机首次迁移和再次启动到可以操作的时间，写明设备、构建和合成数据。没有可比的基线，**不设通过线**。启动时没有出现另一种语言或旧界面                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| SW10 | 用会拒绝的假加密器，从它到页面，对测试连接、分析和检索各测一次：都显示“读不到已保存的密钥”（两种语言），密文逐字节不变，没有发出请求，返回值和日志中没有底层错误。成功的假加密器要求重新加密时，结果仍能读取                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

**改变的旧断言：** Z1 和 `boundaries.test.ts` 的路径；`interfaceRoute`、`libraryAccess`、`startOrder`、`closedInterface`、`readerWiring`、`nativeAppKitRuntime` 和 `testPackage.test.ts:423` 中“默认包从不打开资料库”“默认是旧界面”；`unified-ui.json` 的字段；`migrate.test.ts:273` 中“0755 被拒绝”；`e2eStart.test.ts:105–119` 改为说明页（未设置）、拒绝（`0`）和合规的临时目录三例；`providerHandler.test.ts:210–216` 的 `failed`，保留脱敏和没有调用网关的断言；`smoke-packaged-app` 的标题和页面。其他旧断言改变时先报告。

### Full verifier

- 每步合并前：`npm run check` 和相关的窗口用例。
- M5-0d、M5-1b 和 M5-1c 之后：`npm run check`、`npm run test:e2e`、`npm run smoke:mcp`，退出码都为 0。整包检查在打包之后。运行窗口测试前取得共用的锁，全部使用安静方式。
- **会显示窗口、必须先与用户约定时间：** `npm run smoke:package`、`npm run smoke:appkit`、`npm run smoke:native`、fsat 冒烟，第 9 节的替换，以及人工检查：两种语言下的 VoiceOver、中文输入法、真实菜单和对话框、启动时是否闪烁。

### Stop condition

| 替换前必须通过                                                                 | 替换后才能关闭的待验项                                                                |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| LA1 至 LA12，SW1 至 SW10（包括 SW8 的两项冒烟）                                | 没有测试标记的默认包真实启动，第 9 节第 4、5 步                                       |
| 审查没有未解决的 High，可见检查完成，范围见[报告](M5_REPORT.md#显示窗口的检查) | 用户的数据第一次升级，第 9 节第 4、5 步                                               |
| K3、K4 已回答                                                                  | 真实钥匙串，第 9 节第 4、5 步；没有密钥写“不适用”，用户选择不测试时保留“待验”，不阻塞 |
|                                                                                | 完整旧应用的往返，第 9 节第 6 步                                                      |

左栏完成 → 与用户约定替换 → 关闭右栏 → 用户试用并接受。没有做的检查写“待验”，不算通过。不推送，不发布。M5-2 的停止条件见第 18 节。

## 回退

- **M5-0：** 语言选回中文即可。撤销提交后，旧代码读到带 `language` 的文件时使用默认外观，研究数据不受影响。
- **M5-0e：** 单独撤销；已有的英文结果仍可读取。
- **M5-1：** `THERSS_UI=appkit`，或撤销 M5-1b 的提交。用户的应用按第 9 节还原。收紧后的 `backups/` 不需要改回。
- **M5-2：** 从 D5 向 D1 撤销提交；撤销 D2 时，D5a 的说明一起撤销。用户的应用按第 17 节装回 0.6.0。

## 需要的裁定

**用户（2026-12-31 全部答复）：** K1 跟随，执行 M5-0e。K3 的 X1 和 U3 都同意去掉，不加回。K4 已确认。下表保留当时的问题和建议。

| 编号 | 问题                                                                             | 建议                                                         | 期限               |
| ---- | -------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------ |
| K1   | 选 English 后，AI 分析是否也用英文写？                                           | 跟随界面语言，只影响之后的新分析                             | 不阻塞；决定 M5-0e |
| K3   | X1：信息源不再按等级和研究方向筛选。U3：不再单独列出最近 50 次分析。两项分别回答 | 都同意去掉。查找、分组、“只看失败”和资料库的“已分析”可以代替 | 合并 M5-1b 之前    |
| K4   | 副本检查（U4）的结果符合预期吗？                                                 | 如果不符合，先找到数据                                       | 替换应用之前       |

替换应用和可见检查的时间另约。

**协调者已决定（2026-12-31）：** C1 从源码直接启动仍为说明页；C2 默认包在同一数据目录只运行一份，MCP 不受影响；C3 备份目录只是权限过宽时收紧，其他情况仍拒绝；C4 版本 0.6.0 和 0.7.0；C5 模拟内容和命令行说明不翻译；C6 `list_today_items` 只改说明；C7 去掉 U1 的底层依赖；C8 任何步骤都不碰 `.agents/`；基础迁移不加第二道备份；K2 “提升到知识库”译为 `Add to knowledge base`。

## Acceptance-change log

| 日期       | 改变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 原因                                                                                                                                                                                                                                                                                                                       | 批准                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 2026-12-31 | **M3 第 9.3 节：** 备份目录“权限必须已经是 0700”改为“属主权限完整而其他人权限过宽时收紧为 0700”。链接、他人的文件夹、其他类型和权限不足仍拒绝。已有文件不变                                                                                                                                                                                                                                                                                                                                                                                                                                            | 0.5.0 建的目录是 0755                                                                                                                                                                                                                                                                                                      | C3                                                                                  |
| 2026-12-31 | **M3 第 9.1 节、M4 第 12 节：** 默认包可以打开资料库；默认包的旧界面也核对数据目录；从源码启动的旧界面没有测试标记时只显示说明页                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 切换默认界面                                                                                                                                                                                                                                                                                                               | 协调者                                                                              |
| 2026-12-31 | 第 1 轮审查（`4d22f2c`，11 High、8 Medium）：按协调者裁定修订为 `c93b410`；M5-2 改为单独冻结                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 审查                                                                                                                                                                                                                                                                                                                       | 协调者                                                                              |
| 2026-12-31 | 第 2 轮审查（`c93b410`，1 High、5 Medium、2 Low）：R2-1 至 R2-6 和两条 Low 全部采纳，规则、验收和分工已更新                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 审查                                                                                                                                                                                                                                                                                                                       | 协调者                                                                              |
| 2026-12-31 | **M5-0 和 M5-1 冻结。** M5-2 未冻结                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 两轮审查完成                                                                                                                                                                                                                                                                                                               | 协调者，以核对这次差异为前提                                                        |
| 2026-12-31 | `unified-trial.spec.ts`、`unified-trial-guard.spec.ts`：试用地址的精确断言由 `?trial=1` 改为 `?trial=1&lang=zh`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | M5-0a 在地址中加入语言                                                                                                                                                                                                                                                                                                     | 协调者                                                                              |
| 2026-12-31 | `unifiedHandlers.test.ts`：读取环境的两条同步 `toThrow` 改为 `rejects.toThrow`。仍先检查发送者，被拒绝的请求不读取环境                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | M5-0a 的环境读取要等正在写入的设置，因此改为异步                                                                                                                                                                                                                                                                           | 协调者                                                                              |
| 2026-12-31 | 10 个窗口用例文件（`unified-detail`、`-discover`、`-discover-press`、`-m2-flow`、`-m2-window`、`-m3-update`、`-search`、`-setup`、`-shell`、`-weekly`）：消息断言限定为 `role=status`，仍检查可见；“没有出现”的断言仍在全页检查零次                                                                                                                                                                                                                                                                                                                                                                    | M5-0a 把朗读和显示分成两处，同一文字有两个节点                                                                                                                                                                                                                                                                             | 协调者                                                                              |
| 2026-12-31 | M5-0b 报告第 5 节列出的单元测试：提示文字的断言改为读取当时的文字，期望文字不变；与其他字段一起比较的断言拆成两条，检查内容相同                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 提示保存为 `() => string`                                                                                                                                                                                                                                                                                                  | 协调者                                                                              |
| 2026-12-31 | `paper/lateFailures.test.tsx` 的 `message()`、`projectForms.test.ts`、`useWikiEntries.test.tsx`、`wikiWrites.test.ts`、`WikiDialog.test.tsx`：只改为用 `textOf` 读取当时的文字，期望值不变；`projectForms` 中两条 `toMatchObject` 各拆成两条，比较的值不变                                                                                                                                                                                                                                                                                                                                             | 提示、标题和拒绝原因保存为 `() => string`                                                                                                                                                                                                                                                                                  | 协调者                                                                              |
| 2026-12-31 | 共享类型只接受 `() => string` 后，单元测试和 `unified-shell.spec.ts` 中自己写的提示、对话框标题由文字改为函数；`language.test.ts` 不再测试直接传入文字，改为断言它不能编译。期望文字不变                                                                                                                                                                                                                                                                                                                                                                                                               | M5-0d 收紧共享类型                                                                                                                                                                                                                                                                                                         | 协调者                                                                              |
| 2026-12-31 | `settingStateCopy` 的英文由“It is not known whether this was saved.”改为“Can’t confirm that this was saved.”，`AppearanceSettings.test.tsx` 的原句断言随之改变。中文不变                                                                                                                                                                                                                                                                                                                                                                                                                               | 两处说法统一                                                                                                                                                                                                                                                                                                               | 协调者                                                                              |
| 2026-12-31 | `unified-language-switch.spec.ts`：`openAppearance` 按当前语言查找准确的“设置”和“外观”名称，不再同时接受两种语言                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 避免漏掉显示错语言的情形                                                                                                                                                                                                                                                                                                   | 协调者                                                                              |
| 2026-12-31 | `languageScan.test.tsx`、`moduleReads.test.ts`、`copy/roundTrip.testSupport.ts`：删除已知残留的豁免和代替英文的假文字，改用真实英文文案，允许的残留为零                                                                                                                                                                                                                                                                                                                                                                                                                                                | 全部英文已经写完                                                                                                                                                                                                                                                                                                           | 协调者                                                                              |
| 2026-12-31 | `unified-m3-failed.spec.ts` 和 `unified-m3-result.spec.ts` 各一处：消息断言限定为 `role=status`，仍检查可见，期望文字不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 与前面 10 个文件的原因相同，M5-0a 时遗漏，由 M5-0d 的完整 E2E 发现                                                                                                                                                                                                                                                         | 协调者（第 1 轮合并审查时明确批准）                                                 |
| 2026-12-31 | **审查顺序：** M5-1c 之后的一次合并审查改为两部分。英文界面现在审查；M5-1b、M5-1c 完成后审查合并结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 英文界面已经完成，不必等默认启动和发布准备                                                                                                                                                                                                                                                                                 | 协调者                                                                              |
| 2026-12-31 | **时序变化，不是定位方式的调整：** `unified-language-switch.spec.ts` 中，关闭窗口后由“立即读到 `en`”改为“最多等 5 秒读到 `en`”（`17d56cd`）。因此关闭后几秒内才写入文件也能通过。退出应用后仍立即核对，没有等待                                                                                                                                                                                                                                                                                                                                                                                        | 应用在窗口关闭后继续运行，由主进程完成正在进行的写入；退出则要等写入完成。`unifiedRuntime.test.ts` 有相同的区分                                                                                                                                                                                                            | 协调者                                                                              |
| 2026-12-31 | **R1-01：** 确认按钮和成功回执按写入的种类区分。英文 Inbox 用 `Capture to Inbox…` 和 `Captured to Inbox`，提升论文的写法不变。`WikiDialog.test.tsx` 等用 `wikiCopy.confirm` 的断言改为取对应种类的文字。中文文字不变                                                                                                                                                                                                                                                                                                                                                                                   | 英文 Inbox 流程用了提升论文的名称                                                                                                                                                                                                                                                                                          | 协调者                                                                              |
| 2026-12-31 | **R1-02：** 英文的星标、下载和点赞数先按各地区的写法读成整数，再用 `1,234` 显示并选单复数；不能确定时显示原句。存储的句子和中文不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `1.000` 显示为单数，`١` 显示为复数                                                                                                                                                                                                                                                                                         | 协调者                                                                              |
| 2026-12-31 | **R1-03、R2-01、R2-04：** 窗口扫描没有整个节点的豁免，只豁免“指定位置上的准确文字”。位置之外、整句以外的文字、名称和属性都检查，包括 `aria-placeholder`。窗口文字和无障碍树由同一个函数判断。具体范围：文件夹和文件的位置只接受路径格式；按钮、输入框、选择框、链接等控件中只接受准确文字，不接受格式；语言选项只接受“中文”和“English”；模拟服务的名称和句子、测试来源的标题和摘要、测试输入的文字，各自只在所在的字段中豁免；换语言前读出的消息按当时的原句豁免。中文扫描另把 `LLM`、`GPU`、`CPU`、`5G`、`Folo 1543` 和版本号 `v1` 等当作固定名称，在所有位置接受。`Today` 只允许出现在旧功能的说明里 | 第 1 轮后仍会漏掉路径位置的“默认位置”、来源条目中的按钮、语言名称后的文字，以及其他位置的模拟名称                                                                                                                                                                                                                          | 协调者                                                                              |
| 2026-12-31 | **R1-04、R2-02：** `chinese.test.ts` 查到同一文件中的 `const`，包括对象和列表中的值、简写属性和带引号的名称。固定下标只取对应的一项，所以原测试中 `LIST[0]` 不再报告第二项 `Second`；不固定的下标取全部。`filter`、`shown`、`summaryId` 三个属性的值是代码，列入不检查的名称。**限制：** 不解析解构、展开、`!`、按条件选择的对象、函数的返回值和其他文件的常量                                                                                                                                                                                                                                         | 失败状态的英文常量可以绕过检查；固定下标误报内部值                                                                                                                                                                                                                                                                         | 协调者。“组件中一律不写文字”的规则没有采用：合理的例外有 110 个，超过约 40 个的上限 |
| 2026-12-31 | **R1-05：** 英文显示的数量都用 `1,234`，包括导航的未读数。年份、编号和中文不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 与第 2 节一致                                                                                                                                                                                                                                                                                                              | 协调者                                                                              |
| 2026-12-31 | **R1-06 和译法：** `englishReading.test.ts`、`otherPages.en.test.ts` 和 `e2e/support/unifiedLanguage*.ts` 的期望文字随英文改变：没有取得日报公告、没有取得周报来源、周报与日报的对应、`Summary contains`；发现页的知识库筛选与资料库相同，为 `In knowledge base` 和 `Not in it or not confirmed`                                                                                                                                                                                                                                                                                                       | 原文字超出记录能证明的内容；同一状态有两种英文                                                                                                                                                                                                                                                                             | 协调者                                                                              |
| 2026-12-31 | `unified-language-layout.spec.ts`：下拉选项是否完整改用没有取整的宽度计算，差值超过 0.25 点才算被截断；同时加上没有打开论文时的 820、1040、1080、1360 宽和 150% 缩放                                                                                                                                                                                                                                                                                                                                                                                                                                   | `clientWidth` 取整，在 150% 缩放时误报                                                                                                                                                                                                                                                                                     | 协调者批准                                                                          |
| 2026-12-31 | **R2-03：** 英文匹配理由中的每个数量都先按整数读取，并须在安全范围内，否则显示存储的原句。来源错误中的数量不能确定时显示通用提示 `Unknown reason`。中文不变                                                                                                                                                                                                                                                                                                                                                                                                                                            | 过大的数量会改变末位或显示为 ∞                                                                                                                                                                                                                                                                                             | 协调者                                                                              |
| 2026-12-31 | 第 7 节增加“页面加载被中止时”：-3 时重新加载一次，只看第二次的结果，取代按导航事件先后判断的做法                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | M5-1b 第 3 轮审查 R4a-1、R4a-2                                                                                                                                                                                                                                                                                             | 用户                                                                                |
| 2026-12-31 | 同一段增加：重新加载之前先 `stop()`，等 `isLoading()` 为 false，最多 5 秒                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 迟到的 -3 会算到第二次加载上                                                                                                                                                                                                                                                                                               | 协调者                                                                              |
| 2026-12-31 | 窗口用例先等启动完成（`loadedWindow` 等待主窗口的首次加载结束），再重新加载页面。只改等待，原断言不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 启动途中重新加载会使应用再加载一次                                                                                                                                                                                                                                                                                         | 协调者                                                                              |
| 2026-12-31 | **K1、K3、K4 已答复：** K1 跟随；X1 和 U3 都去掉，不加回；K4 已确认。LA12 的“不跟随”部分不适用                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 用户的决定                                                                                                                                                                                                                                                                                                                 | 用户                                                                                |
| 2026-12-31 | **M5-0e：** `AnalysisTab.test.tsx` 中 `discovery-analysis-v1` 的断言由“无法核对依据。”改为“依据：只有论文摘要或来源提供的简介。”（英文 `Based only on the abstract or the description from the source.`）。名称仍为“相关性初步评估”，不认识的版本仍为“无法核对依据。”                                                                                                                                                                                                                                                                                                                                  | v1 的依据是确定的。逐个核对使用 v1 的提交：`c6e502a`、`85577a0` 用于所有条目，`7e24df9`、`a514197`、`743a6c8` 只用于非论文，`0194f4f` 换成 v2。这些请求的正文都只有来源的摘要或简介（`item.summary`，标为 `Abstract or repository description`），此外只有来源、标题、地址、日期、分数和匹配理由。版本号不能说明是不是论文 | 协调者批准                                                                          |
| 2026-12-31 | **R3-01：** 英文的来源错误中，“本机记录没有更新”的每个数量都要是直到句末的完整十进制整数，才能相加；任一不确定时显示 `Unknown reason`。中文不变                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `1.5` 和 `0001` 显示为 1                                                                                                                                                                                                                                                                                                   | 协调者                                                                              |
| 2026-12-31 | **R3-02：** `unified-language-walk.spec.ts` 在换语言之前采集朗读区的文字，换语言时新增的旧语言消息不再豁免                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 契约只豁免换语言前读出的消息                                                                                                                                                                                                                                                                                               | 协调者                                                                              |
| 2027-01-01 | 同一段增加“加载期间退出”，并在重新加载之前再核对 5 秒。`mainWindow.test.ts` 中 3 处退出时的断言由“以 -3 拒绝”改为“返回 false”                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | M5-1b 限定审查 Q1、Q2                                                                                                                                                                                                                                                                                                      | 协调者                                                                              |
| 2027-01-01 | **M5-0e 审查 R1-01：** 英文请求过长时只裁减来源的文字并注明，固定指令、分隔符和全部标题完整。中文请求不变。`-en` 版本号还没有发布，所以不提高；没有超限的英文请求不变                                                                                                                                                                                                                                                                                                                                                                                                                                  | 整体截断使英文请求丢失末尾的规则，超过更多时丢失语言要求，却仍记为英文版本                                                                                                                                                                                                                                                 | 协调者                                                                              |
| 2027-01-01 | **M5-0e 审查 R1-02：** 任务的开始定义为主进程收到分析请求时，不是页面显示“正在分析”时。代码不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 协调者裁定：为这一小段时间增加跨进程的标识和清理，风险大于收益。已核对：页面在此之前只调用 `getLocalResearch` 和 `library.work`，两者只读本机数据，没有联网                                                                                                                                                                | 协调者                                                                              |
| 2027-01-01 | **M5-0e 审查 R1-03：** 英文在组装前检查全部带数量的句子（全部拒绝、忽略的条目、本机记录没有更新）；任一数量不是完整的十进制整数时，只显示 `Unknown reason`。中文不变                                                                                                                                                                                                                                                                                                                                                                                                                                   | 数量完全不能读取时，原来的检查没有运行，只显示了其他分句                                                                                                                                                                                                                                                                   | 协调者                                                                              |
| 2027-01-01 | **跨年后的旧测试：** `DiscoverPage.test.tsx`、`WorkPane.test.tsx`、`savedUpdate.test.tsx` 以及窗口用例 `unified-discover.spec.ts`、`unified-m2-flow.spec.ts` 中相关的步骤，把页面的当前日期固定为 2026-12-31。只固定 `Date`，断言和产品代码不变                                                                                                                                                                                                                                                                                                                                                        | 界面对往年日期显示年份，这是正确的；这些测试只期望“12月28日”这样的文字，从 2027-01-01 起失败                                                                                                                                                                                                                               | 协调者                                                                              |
| 2027-01-01 | **M5-0e 审查 R2-01：** 英文请求把来源中与起止标记冲突的文字改写为固定的说明，再计算长度。中文请求不变，写入已知限制                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 来源可以写出相同的结束标记，使边界不唯一                                                                                                                                                                                                                                                                                   | 协调者                                                                              |
| 2027-01-01 | **M5-0e 审查 R2-02：** 英文校验只在本分句内找冒号和数量。中文不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 缺少数量时，读走了下一句的数字                                                                                                                                                                                                                                                                                             | 协调者                                                                              |
| 2027-01-01 | 窗口用例在启动后先等快捷键可用（`readyForKeys`：搜索框可见，并且页面已登记按键监听），再按第一个键。只改等待，断言和产品代码不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `unified-search.spec.ts` 的 Q3 偶发失败：搜索框先显示，⌘K 随后才登记，中间的按键会丢失。平时相差不到 2 毫秒；处理器放慢 6 倍时，40 次丢失 15 次，等待后为 0 次                                                                                                                                                             | 协调者要求查明并修正                                                                |
| 2027-01-01 | **M5-0e 审查 R3-01、R3-02：** 英文请求只改写完整的 `BEGIN`、`END`，不截开 `recommend` 这样的单词；数量的分句边界也包括 U+0085、U+2028、U+2029 和“。；！？”。中文都不变                                                                                                                                                                                                                                                                                                                                                                                                                                 | 改写破坏了正常的摘要；Unicode 换行之后的状态码被当作数量                                                                                                                                                                                                                                                                   | 协调者                                                                              |
| 2027-01-01 | `unified-language-pages`、`unified-key-refused`、`unified-language-switch`、`unified-settings` 四个窗口用例也改用 `loadedWindow`。只改等待，断言不变                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 合并默认启动后，前两个文件有 4 条在启动途中重新加载页面，得到 `ERR_ABORTED`。规则与 2026-12-31 的同类修改相同                                                                                                                                                                                                              | 协调者已批准的做法                                                                  |
| 2027-01-01 | **M5-1c：** `check:packages` 增加版本核对：包内 `package.json` 和应用信息中的两个版本号都等于仓库的版本。这是第 11 节已有的要求，原来没有实现。默认包真实启动的前提检查只满足一项，所以按 Uncertainty Reducer 写“待验”。同时更新 `skills/therss-ui-improvement` 中“AppKit 是默认界面”的两处说明                                                                                                                                                                                                                                                                                                        |
| 2027-01-01 | **合并结果审查第 1 轮：** 第 9 节的步骤和还原重写（H1、M1）：旧包的指纹写入锁和回执，按实际布局处理；先记录、再停用、再核对。fsat 冒烟直接启动要安装的包（H2）。显示窗口的检查只运行 4 项；两项旧界面检查和一项凭据检查不运行，理由在报告中。人名改为角色，本机状态移出仓库（M5）                                                                                                                                                                                                                                                                                                                      | 审查 H1、H2、M1 至 M5、L1 至 L5                                                                                                                                                                                                                                                                                            | 协调者                                                                              |
| 2027-01-01 | **合并结果审查第 2 轮：** 第 9 节：改名之前和写回执之前再核对旧包；残锁的第一行同时核对新包和旧包；还原命令使用完整路径，失败就停止；没有锁也没有有效回执时停止。启动收尾的两类回执分开写。窗口检查只保留一次执行的入口                                                                                                                                                                                                                                                                                                                                                                                | 审查的 1 High、4 Medium、3 Low                                                                                                                                                                                                                                                                                             | 协调者                                                                              |
| 2027-01-01 | **合并结果审查第 3 轮：** 窗口检查的入口先去掉两个 Node 调试变量，遇到它们时停止；第 4 项不能确认退出时不再启动                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 审查的 1 Medium、1 Low                                                                                                                                                                                                                                                                                                     | 协调者                                                                              |
| 2027-01-01 | **代理实测后的修正：** 选择文件夹的系统窗口是表单，没有标题栏，所以同一句用途也作为说明文字传入。窗口按钮的位置不改代码，记为已知限制（报告“已知限制”第 12 条），由可见检查确认                                                                                                                                                                                                                                                                                                                                                                                                                        | 代理实测的截图和读数                                                                                                                                                                                                                                                                                                       | 协调者                                                                              |
| 2027-01-01 | **M5-2 重写（第 12 至 18 节），未冻结：** 重新计算范围；R1 至 R7 合并为 D1 至 D5；逐条写明旧测试的去向；加入 U1 的排序基线、退回 0.6.0 的方法，以及用户要求的删除全部旧界面（RM1 至 RM7）                                                                                                                                                                                                                                                                                                                                                                                                              | 用户验收 0.6.0 并要求删除旧界面                                                                                                                                                                                                                                                                                            | 待独立审查和协调者冻结                                                              |
| 2027-01-01 | **M5-2 审查第 1 轮（`27ee30d`）：** 每个步骤补上漏列的文件和测试；第 12 节只作为基线，D2 起从真实入口核对；清单增加四条规则和逐条的例外；写明启动身份、接口和往返的用例；改正“顺序不变”的说法；退出判断写明取消和等待询问时的结果；旧包丢失时停止。T1 至 T5 已决定                                                                                                                                                                                                                                                                                                                                     | 审查的 3 High、7 Medium、1 Low                                                                                                                                                                                                                                                                                             | 协调者                                                                              |
| 2027-01-01 | **M5-2 审查第 2 轮（`c478f80`）：** D2 和 D4 补上漏列的文件和测试；加入漏列文件的总规则；写明 D2 的暂留部分；清单包括被忽略的文件，例外与 D1c 一致；“没有读取兴趣档案”的断言改为保留；D5b 先运行 RM7，再制作两个包；RM7 脚本写明路径和负责人                                                                                                                                                                                                                                                                                                                                                           | 审查的 2 High、5 Medium、1 Low，以及 D1c 的结果                                                                                                                                                                                                                                                                            | 协调者                                                                              |
| 2027-01-01 | **M5-2 审查第 3 轮（`95dd8a4`），第 12 至 18 节冻结：** 摘要清单只包括产品文件，测试按第 14 节核对；页面接口的调用增加可选链、换行、方括号和解构的写法；应用包中 `native-ui.json` 合计最多一次；CI 的修改按技能核对                                                                                                                                                                                                                                                                                                                                                                                    | 审查的 2 Medium、1 Low，没有 High                                                                                                                                                                                                                                                                                          | 协调者                                                                              |

## Independent Review 和 Evidence Closeout

第 1 轮审查（`4d22f2c`）为 `CHANGES_REQUESTED`：11 High、8 Medium，已按协调者裁定修订。第 2 轮（`c93b410`）为 `CHANGES_REQUESTED`：1 High、5 Medium、2 Low，全部采纳。协调者核对这次差异后，冻结生效；不再做第 3 轮契约审查。英文界面的第 1 轮合并审查（`9fa409b..b126160`）为 `CHANGES_REQUESTED`：4 Medium、3 Low，全部采纳。第 2 轮（`b126160..5fd64bf`）为 `CHANGES_REQUESTED`：2 Medium、2 Low，全部采纳；R2-02 按裁定的退路处理。第 3 轮（`5fd64bf..ba6db4a`）为 `APPROVED`：2 Low，由 M5-0e 的工作区用单独的提交修正。M5-1b 经过三轮审查和一次限定审查，协调者确认通过，合并的提交是 `c6bb5fb`。M5-0e 的第 1 轮（`ba6db4a..7bc424f`）为 `CHANGES_REQUESTED`：2 Medium、1 Low；R1-01 和 R1-03 采纳，R1-02 按裁定只改契约的定义。第 2 轮（`7bc424f..86b03e9`）为 `CHANGES_REQUESTED`：1 Medium、1 Low，全部采纳。第 3 轮（`86b03e9..aba363a`）为 `APPROVED`：2 Low，合并后用单独的提交修正。已知限制：约 196 条失败类文字没有逐条在窗口中打开，协调者批准只保留清单。M5-1c 写 `M5_REPORT.md`：提交、命令和退出码、每个编号的结果、截图、升级检查的数量、替换的记录，以及没有核实的内容。

M5-1c 的结果、证据、待验项和显示窗口的检查清单见 [M5_REPORT.md](M5_REPORT.md)。合并结果的第 1 轮审查（`ba6db4a..5e1bbac`）为 `CHANGES_REQUESTED`：2 High、5 Medium、5 Low，全部采纳。第 2 轮（`5e1bbac..1b296c7`）为 `CHANGES_REQUESTED`：1 High、4 Medium、3 Low，全部采纳。第 3 轮（`1b296c7..7bf234b`）为 `CHANGES_REQUESTED`：1 Medium、1 Low，没有 Critical 或 High，全部采纳；差异由协调者核对，不再开审查轮次。

M5-2 方案的第 1 轮审查（`6e4f953..27ee30d`）为 `CHANGES_REQUESTED`：3 High、7 Medium、1 Low，全部采纳。第 2 轮（`27ee30d..c478f80`）为 `CHANGES_REQUESTED`：2 High、5 Medium、1 Low，全部采纳。第 3 轮（`c478f80..95dd8a4`）为 `CHANGES_REQUESTED`：0 High、2 Medium、1 Low，全部采纳；由协调者裁定并核对差异，不再开审查轮次。第 12 至 18 节于 2027-01-01 由协调者冻结。
