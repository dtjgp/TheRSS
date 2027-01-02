# M1 契约：今日和阅读

> 本文中的提交号来自合并前的本地历史，公开仓库中没有这些提交。

- 状态：第 3 轮独立审查已通过，协调者已接受。实现进行中。
- 日期：2026-12-27。编写角色：`technical-pm`。实现角色：`native-ui`。复审角色：`qa-security-reviewer`（只读）。
- 依据：[已批准方案](PLAN_DRAFT.md) 第 9 节 M1、[ADR 0014](../../decisions/0014-single-web-interface.md)、[界面规格](../../UNIFIED_UI_SPEC.md)。
- 分工：外观数值以界面规格为准，行为、文字和范围以本文为准。两者冲突时先停下受影响的部分，由 `technical-pm` 修订，不由实现者选择。

## Feature Intake

- **User outcome:** 使用者在一个中文窗口中看到当天入选论文，点击后在右侧阅读速览、完整笔记、公式和表格。
- **Observed problem/evidence:** 日报现在藏在 Discover 的两个按钮后面，打开时整窗切换；两套界面各写一遍（方案第 2 节）。
- **Product fit and relevant non-goal:** 符合“本机优先的研究阅读”。不做通用新闻阅读器，不改报告文件。
- **Alternatives considered, including no change:** 在旧 web 页面上换样式。未采用，因为旧全局样式和 `App.tsx` 状态会带入新页面。
- **Cost:** 新增一个页面入口、一组小组件和一份字体（128,484 字节）。不新增运行时依赖，不调用外部服务。
- **Boundary changes:** 主进程增加界面选择；打包清单增加许可文件。SQLite、IPC 接口、网络和内容安全策略的来源范围都不变。
- **Kill criterion:** 如果不改变数据库结构或 IPC 接口就无法完成第 1 至第 10 项验收，停止并回到契约修订。
- **Decision:** proceed。

## Capability Contract

### Objective 和 Goals

1. 打开开发开关后显示新界面；关闭后应用与现在完全相同。
2. 今日页能切换日期、筛选、标记收藏，并清楚区分完整、部分、无入选、无公告、缺失、不可用和损坏。
3. 右侧能阅读一篇论文，也能阅读整期报告正文。
4. 字体和图标离线可用，许可文件随仓库保存。

### Non-goals

- 收藏合并、待读、不感兴趣、撤销、项目操作。
- 关联、摘记、分析三个标签的内容；完整搜索；周报、发现、资料库、统计和设置页面。
- 默认界面切换、应用包和 Dock 图标、菜单中文化、⌘K、⌘F、⌘1–5、手动切换外观、保存缩放。
- 在新界面调用 Discover、llm-wiki、分析、旧 Daily Papers 或信息源接口。
- 修改旧界面的外观、文字或行为。

### 1. 开发开关

沿用现有环境变量 `THERSS_UI`，不新增变量。

| 取值                    | 结果                                          | 与现在相比 |
| ----------------------- | --------------------------------------------- | ---------- |
| 未设置，或其他未知值    | macOS 26 及以上用 AppKit，其余用现有 web 界面 | 不变       |
| `appkit`                | 同上                                          | 不变       |
| `web`                   | 现有 web 界面                                 | 不变       |
| `unified`，未打包的应用 | 新界面，任何平台都一样                        | 新增       |
| `unified`，已打包的应用 | 忽略，按“未设置”处理                          | 不变       |

- 取值区分大小写，不去除空格。
- 由主进程决定。新建 `src/main/interfaceRoute.ts`，导出纯函数：

  ```ts
  export type InterfaceRoute = 'appkit' | 'web' | 'unified'
  export function resolveInterfaceRoute(input: {
    readonly platform: NodeJS.Platform
    readonly kernel: string
    readonly requested: string | undefined
    readonly packaged: boolean
  }): InterfaceRoute
  ```

- `src/main/index.ts` 启动时用 `app.isPackaged` 计算一次并保存。文件中三处 `shouldUseAppKit()`（创建窗口、打开设置、原生菜单动作）都改用该结果；漏改会让新界面打开 AppKit 设置窗口。
- `shouldUseAppKit()` 保留原签名、行为和测试。`resolveInterfaceRoute` 在非 `unified` 分支调用它或使用相同条件，并用测试证明两者对所有现有取值的结果一致。
- 页面不能读取或改变开关，也不通过 IPC、URL 参数或本地存储切换。
- 测试包中的开启方法由 M4 契约决定。

### 2. 窗口

新路线创建窗口时：

- 尺寸、最小尺寸 820 × 600、位置恢复、预加载脚本、`contextIsolation`、`sandbox`、外部链接处理和关闭流程与现有 web 路线相同。
- macOS 使用 `titleBarStyle: 'hiddenInset'` 和 `trafficLightPosition: { x: 16, y: 26 }`。
- 不调用 `attachNativeGlass`，不设置 `vibrancy` 或 `visualEffectState`。
- 背景不透明：浅色 `#f8fafd`，深色 `#131314`，按 `nativeTheme.shouldUseDarkColors` 选择；系统外观改变时用 `setBackgroundColor` 更新。
- 加载 `unified.html`。开发服务器下使用 `new URL('unified.html', ELECTRON_RENDERER_URL)`，否则加载 `../renderer/unified.html`。

菜单保持英文和现有项目。命令对应关系：

| 命令                            | 新界面的结果       |
| ------------------------------- | ------------------ |
| `show-discover`                 | 打开“发现”说明页   |
| `show-saved`                    | 打开“资料库”说明页 |
| `show-analytics`                | 打开“统计”说明页   |
| `show-sources`、`open-settings` | 打开“设置”说明页   |
| `toggle-sidebar`                | 展开或收起导航     |
| 其余命令                        | 不处理，也不报错   |

### 3. 入口和目录

```text
src/renderer/unified.html
src/renderer/src/unified/
  main.tsx                 入口，只加载本目录样式
  UnifiedApp.tsx           当前页面、当前论文、导航状态
  copy/zh.ts               全部界面文字和格式函数
  styles/tokens.css        颜色、字号、间距、圆角变量
  styles/*.css             按区域分文件，类名和变量都用 tr- 前缀
  fonts/app-ui-sans-variable.woff2
  icons/Icon.tsx           图标组件，按名称取路径
  icons/source/*.svg       上游原文件
  icons/manifest.json      图标清单
  components/              按钮、图标按钮、筛选、标签、菜单、提示条、空状态
  shell/                   顶栏、导航、图标栏、说明页
  today/                   加载模块、列表、日期、空状态
  paper/                   右侧阅读区、工具栏、完整报告
src/renderer/src/reading/  新旧界面共用的阅读正文
```

- `unified.html` 使用 `lang="zh-CN"`。内容安全策略不能比 `index.html` 宽松，并增加 `object-src 'none'; base-uri 'none'; form-action 'none'`。
- `electron.vite.config.ts` 的 renderer 部分把 `index.html` 和 `unified.html` 都列为输入，并让 `assetsInlineLimit` 对 `.woff2` 返回 `false`。旧入口的产物仍是 `out/renderer/index.html`。
- `src/renderer/src/unified/` 的产品代码只能引用：
  - 外部包：`react`、`react/jsx-runtime`、`react/jsx-dev-runtime`、`react-dom/client`；
  - 仓库内：自身、`src/renderer/src/reading/`、`src/shared/`、`reportReaderMutationStore.ts`、`reportReaderSession.ts` 中的 `readerSourceMismatch`、`useReaderPageZoom.ts`；
  - 资源：`assets/brand/therss-icon-r.svg`。

  测试文件另可引用 `vitest`、Testing Library 和 Node 内置模块。用一个测试扫描引用，阻止引入 `App.tsx`、旧 `styles`、`lucide-react` 或 `ReaderIcons.tsx`。

- 旧代码不能引用 `unified/`。
- 每个 `src/` 文件不超过 800 行。
- 中文只写在 `copy/zh.ts`；复用 `src/shared/readerDisplay.ts` 的日期和相关度函数，不复制。组件测试从文案模块取文字；E2E 写出最终可见文字。

### 4. 框架和未完成的页面

- 顶栏：导航按钮、字母 r 标志和“TheRSS”、搜索框、设置按钮。搜索框为停用状态，文字“搜索将在后续版本提供”，不显示 ⌘K。
- 字母 r 使用 `therss-icon-r.svg` 原图，存为 `assets/brand/therss-icon-r.svg`，SHA-256 `ce6653e82fa60d4a0fb163413d68bcf10a52c0f17ab9db4b7d609fca860f96cb`。应用包图标不变。
- 导航：今日、周报、发现、资料库、统计。启动时总是进入“今日”。“今日”右侧数字是**已读取到的最新一期**的未读数；没有读取成功或数量为 0 时不显示数字。
- “项目”标题下显示“项目将在后续版本提供”，没有添加按钮；图标栏不显示项目按钮。
- 周报、发现、资料库、统计、设置显示标题和一句话：“周报将在后续版本提供。现在可以在原界面中使用。”各页替换页面名。
- 导航宽度、图标栏和断点见界面规格第 5、8 节。图标栏由窗口宽度决定；用户手动收起只在本次运行中有效。
- 系统窗口按钮占用的 80 个窗口点在任何缩放下都不能被覆盖。可以复用 `useReaderPageZoom.ts`。非 macOS 系统不留这段空位。

### 5. 首次使用和文件夹

读取顺序固定为：`getReaderConfig` → 仅当 `status === 'ready'`、`settings.enabled` 和 `settings.daily` 都成立时，才读取阅读状态和日报。其他情况不得调用 `readReaderReport`。

| 条件                                    | 页面                                                                                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 未启用或未配置，没有环境指定路径        | 标题“选择日报文件夹”；说明“TheRSS 只读取你选择的文件夹，不修改其中的文件。选择之前不会读取任何报告。”；主按钮“选择文件夹”                            |
| 未启用，`envOverridePath` 有值          | 同上，并显示该路径和主按钮“使用这个文件夹”；此时环境路径优先，因此不显示“选择文件夹”                                                                 |
| `status` 为 `unavailable`，没有确认令牌 | 标题“日报文件夹不可用”；说明“文件夹可能已移动、改名或断开。收藏和阅读记录没有删除。”；按钮“重新检查”，没有环境指定路径时再加“选择其他文件夹”         |
| 有 `rootConfirmationToken`              | 标题“日报文件夹已被替换”；显示路径；说明“同一位置现在是另一个文件夹。确认后才会读取。”；按钮“使用当前文件夹”，没有环境指定路径时再加“选择其他文件夹” |
| 已启用，但 `settings.daily` 为假        | 标题“日报已关闭”；按钮“打开日报”                                                                                                                     |
| `getReaderConfig` 失败                  | 标题“读不到阅读设置”；按钮“重试”                                                                                                                     |

- “选择文件夹”调用 `chooseReaderFolder`。用户取消时页面不变。选择后保存 `{ ...当前设置, root: 路径, enabled: true, daily: true }`。
- “使用这个文件夹”保存 `{ ...当前设置, enabled: true, daily: true }`，不改 `root`。
- “使用当前文件夹”调用 `confirmReaderRoot`。只有返回 `rootConfirmationAccepted: true` 才继续；否则按返回的新状态重新显示。
- 保存失败时，在按钮下方显示“没有保存。请重试。”，不关闭页面。

### 6. 今日加载模块

放在 `src/renderer/src/unified/today/`，分为无 React 依赖的控制器和一个薄 hook。不修改也不调用 `useReportReaderLoader.ts`。

**输入**

```ts
type TodayApi = Pick<
  TheRSSApi,
  | 'getReaderConfig'
  | 'saveReaderSettings'
  | 'chooseReaderFolder'
  | 'confirmReaderRoot'
  | 'readReaderReport'
  | 'getReaderState'
  | 'updateReaderState'
>
```

这七个接口在 `TheRSSApi` 中是可选的。任一缺失时按“读不到阅读设置”处理。

现有 `ReportReaderMutationStore.mutateState` 要求传入完整的 `TheRSSApi`，`TodayApi` 不能直接传给它。因此控制器不接触完整接口，由外层 hook 注入已绑定的写函数：

```ts
interface TodayControllerDeps {
  readonly api: TodayApi
  readonly store: ReportReaderMutationStore // getReportReaderMutationStore(window.therss)
  readonly write: (change: ReaderChange) => Promise<boolean> // (change) => store.mutateState(window.therss, change)
}
```

**输出**

```ts
type TodayView =
  | { phase: 'starting' }
  | { phase: 'setup'; reason: SetupReason; path: string | null; canChoose: boolean }
  | { phase: 'loading'; date: string | null; dates: readonly string[] }
  | { phase: 'edition'; result: ReportReaderResult; dates: readonly string[] }
  | {
      phase: 'failed'
      code: EditionFailure
      date: string | null
      dates: readonly string[]
      format: 'auto' | 'json' | 'markdown' // 已保存的设置，没有设置时为 auto
      directories: readonly string[] // 查找过的相对目录，规则见第 7 节
    }

type SetupReason =
  'unconfigured' | 'environment' | 'unavailable' | 'replaced' | 'daily-off' | 'config-error'
type EditionFailure =
  'invalid' | 'missing' | 'empty' | 'unavailable' | 'interrupted' | 'request-failed'

type PaperView =
  | { phase: 'closed' }
  | { phase: 'loading'; paper: ReportPaper }
  | { phase: 'open'; paper: ReportPaper; note: ReportNote | null }
  | { phase: 'changed'; paper: ReportPaper }
  | { phase: 'failed'; paper: ReportPaper }

type ReadingState =
  | { phase: 'loading' }
  | { phase: 'ready' } // 数值取自 store，再叠加尚未确认的用户意图
  | { phase: 'failed' }
```

动作：`start`、`retry`、`selectDate(date)`、`openPaper(arxivId)`、`closePaper`、`reloadEdition`、`setSaved(arxivId, saved)`、`setRead(arxivId, read)`、`retryState`、`dispose`。

**实现时增加的公开类型（协调者 2026-12-27 批准）**

`createTodayController(deps)` 返回控制器，hook 用 `subscribe` 和 `getSnapshot` 读取。快照没有变化时返回同一个引用：

```ts
interface TodaySnapshot {
  view: TodayView
  paper: PaperView
  reading: ReadingState
  marks: { saved: ReadonlySet<string>; read: ReadonlySet<string> } // 已叠加尚未确认的意图
  notice: { id: number; kind: 'not-saved' | 'paper-gone' } | null
  latestUnread: number | null // 未知时为 null
}
```

另增加动作 `chooseFolder`、`acceptEnvironmentFolder`、`confirmFolder`、`enableDaily` 和 `dismissNotice`。前四个返回 `done`、`cancelled` 或 `failed`；`failed` 表示没有保存。

**契约原文没有写明的六种情况（协调者 2026-12-27 接受）**

1. `confirmReaderRoot` 没有返回接受凭据，但状态已经是 `ready`：显示“日报来源已改变”，用户点击后才读取。
2. 确认被拒绝时，动作返回 `failed`。按钮下方显示“没有保存。请重试。”，页面同时按新状态刷新。
3. 状态为 `unavailable` 或 `invalid`，且接口没有返回日期：保留原来的日期条，用户仍可切换到其他日期。
4. 重发之后，又因写入失败而重查：没有出现来源不一致的读取再发一次。只有重发后仍不一致才停止。
5. 四个设置动作共用一个进行中的操作。页面在任一动作进行时停用全部设置按钮。
6. 状态读取失败时，`marks` 保留上次已知的值。页面只在 `reading.phase` 为 `ready` 时使用它。

**读取规则**

1. 首次请求不带日期，由服务返回最新一期。切换日期带 `date`。请求固定使用 `kind: 'daily'`，不传 `format`，因此沿用用户已保存的格式设置。
2. 每个回复用 `readerSourceMismatch` 与开始时的 `sourceScope` 比较。不一致时丢弃回复，执行下面的“配置重查”。不自动显示另一来源的内容。
3. `readerEnabled` 或 `moduleEnabled` 为假时，同样执行“配置重查”。
4. 切换日期时立即关闭当前论文，并保留日期条。失败时标题仍为用户选择的日期，不能显示其他日期的论文。
5. 格式优先级由已保存的设置决定。`auto` 时优先 JSON，没有 JSON 才读取 Markdown；JSON 损坏即失败，不自动改用 Markdown。固定为 `json` 或 `markdown` 时，服务只列出并读取该格式的日期。
6. `papers` 和 `dates` 以接口返回为准。服务已按相关度稳定排序论文，并最多返回最近 1,000 期；界面不再排序，也不声称这是文件夹中的全部日期。
7. 错误只转换为上面的代码。不得显示 IPC 原文、文件路径、SQL 或 `detail` 中的英文。未知错误为 `request-failed`。

**请求何时作废**

每个日期请求和论文请求都带递增编号。IPC 不能中止，因此“取消”就是丢弃迟到的回复，包括成功和错误。作废的回复不得改变界面，也不得写入已读。

| 事件                                     | 作废日期请求               | 作废论文请求               |
| ---------------------------------------- | -------------------------- | -------------------------- |
| 切换日期、重新读取本期                   | 是                         | 是                         |
| 打开另一篇论文                           | 否                         | 是                         |
| 关闭阅读区                               | 否                         | 是                         |
| 改看完整报告                             | 否                         | 是                         |
| 更换筛选后，打开的论文不在结果中（见下） | 否                         | 是                         |
| 离开“今日”页                             | 否                         | 是                         |
| 来源改变                                 | 是                         | 是                         |
| 配置重查（见下）                         | 是；仍是同一来源时重发一次 | 是；仍是同一来源时重发一次 |
| `dispose`                                | 是                         | 是                         |

- 更换筛选后，如果打开的论文不符合新条件，关闭阅读区，焦点留在筛选按钮。
- 离开“今日”页会关闭论文。返回时显示同一期列表，不自动重新打开论文。

**配置重查**

服务发现来源改变时，`getReaderState(expectedScope)` 和 `updateReaderState` 会**直接拒绝**，不返回可以比较的 `sourceScope`。因此只比较回复不够，拒绝也必须触发重查。下列情况都执行同一个步骤：

- 报告或状态回复的来源不一致，或报告回复说明阅读器或日报已关闭；
- 当前有效的 `getReaderState` 被拒绝；
- 写入失败或被拒绝。

“当前有效”指读取编号仍是最新，来源没有改变，控制器没有 `dispose`。已经过期的拒绝直接丢弃，不触发重查。

1. 暂停写入队列，作废在途的日期、论文和状态读取，然后调用**一次** `getReaderConfig`。重查也带递增编号；过期的重查结果丢弃。
2. 重查结束前不发出其他读取或写入。用户此时切换日期或打开论文，只记录新的目标，由第 4 步发出。此时到达的写入失败不另外发起重查，由本次结果一并处理。
3. 只有 `status` 为 `ready`、`sourceScope` 与原来相同、`settings.enabled` 和 `settings.daily` 都为真时，才算**仍是同一来源**。
4. 仍是同一来源时，保留日期、列表和已打开的论文，再按起因处理：
   - 状态读取被拒绝：`ReadingState` 变为 `failed`，按“阅读状态的读取”显示“读不到收藏和阅读记录”。清空尚未发送的意图，如有则提示“没有保存。请重试。”。不自动重试；用户点击“重试”后再读取一次。
   - 写入失败：重新读取一次状态，见“写入顺序”第 6 条。
   - 被本次重查作废、但仍然需要的读取：对**当前仍选中的目标**各重发一次，包括日期、论文和状态。已经读取成功的内容不重发。
   - 重发后来源仍不一致，而重查又显示同一来源时，不再重发：日期进入 `request-failed`，论文进入 `failed`，状态进入 `failed`，由用户重试。任何一项都不能停在加载状态。
5. 其他任何结果都按**来源改变**处理：清除旧列表、日期、论文和写入队列，用 `store.syncScope` 设为重查返回的 `sourceScope`（没有时为 `null`），然后显示：
   - 另一个可用来源：“日报来源已改变”和“重新读取”；
   - 有确认令牌、不可用、未启用、日报已关闭或 `getReaderConfig` 失败：第 5 节对应的页面。

   用户确认或点击按钮之前，不调用 `readReaderReport`、`getReaderState` 或 `updateReaderState`。之后按第 5 节的顺序从 `getReaderConfig` 重新开始。

**打开论文**

用当前日期和 `arxivId` 再请求一次以取得笔记。列表继续显示，不变成加载状态。两次读取之间，文件可能被原地替换；此时 `sourceScope` 不变，回复仍是正常的 IPC 结果，所以只比较来源不够。

只有下列条件**全部**成立，才显示论文内容：

1. 请求没有作废，目标仍是当前打开的论文；
2. 来源与当前期次的来源相同；
3. `result.kind` 为 `daily`，`result.date` 与当前期次日期相同；
4. `result.status` 为 `completed` 或 `partial`，且 `papers` 不为空；
5. 返回的 `papers` 仍包含该 `arxivId`；
6. 有 `note` 时，`note.arxivId` 与该 `arxivId` 相同；
7. 两次读取都有 `editionToken`，且相同。

- 条件 1 不成立：丢弃回复。条件 2 不成立：执行“配置重查”。
- 条件 3 至 7 任一不成立：进入 `changed`。阅读区显示“这一期日报已更新”和“重新读取”，不显示旧详情，也不显示新回复中的内容。
- “重新读取”读取同一日期。成功且论文仍在列表中时，重新打开它；论文已不在时关闭阅读区，并提示“这篇论文已不在这一期中”。
- 请求本身失败：进入 `failed`，见第 8 节。
- `editionToken` 只对应主报告文件。JSON 有同日 Markdown 时，它不反映 Markdown 正文的变化；M1 接受这一点，因为论文详情不显示该正文。
- 没有笔记、笔记读不到或笔记关联已关闭都是正常结果，论文仍可打开。

**自动标为已读**

显示论文内容的 7 个条件全部成立后，还要同时满足以下 4 项才写入：

1. `ReadingState` 为 `ready`；
2. 该论文当前显示为未读；
3. 从这次打开起，用户没有手动改过它的已读状态；
4. 从这次打开起，还没有尝试过自动标记。

**每次打开最多自动标记一次。** 意图进入写入队列即算一次，不论结果。写入失败后，重新读取的状态仍是未读，但不得再次自动写入，否则持续失败会反复触发写入和重查。论文请求重发、点击“重试”和状态重新加载都属于同一次打开。用户仍可在“更多”中手动标记。关闭后再打开，才算新的一次。

阅读状态尚未加载完成时不写入，也不算尝试。加载完成时，如果论文仍然打开且条件都成立，再写入。自动标记只表示“打开过这一页”，界面和文档不得写成“已读全文”。

**阅读状态的读取**

- 用配置返回的来源调用 `getReaderState(expectedScope)`，不能省略参数。回复的 `sourceScope` 必须与它相同。状态与报告分别校验，任一不一致都执行“配置重查”。
- 读取前用 `store.syncScope` 设置来源，再用 `store.beginStateRead` 和 `store.applyLoadedState` 应用结果。
- `getReaderState` 被拒绝时，先执行“配置重查”，不能直接当作普通失败。这种重查期间 `ReadingState` 为 `loading`。
- 只有重查确认仍是同一来源，才进入 `failed`：仍显示论文，但停用收藏、已读操作和“未读”筛选，隐藏“未读”数量和导航数字，并提示“读不到收藏和阅读记录”，附“重试”。如果当时正在使用“未读”筛选，改为“全部”。加载过程中同样停用这些操作并隐藏数量，但不提示失败。

**收藏和已读的写入顺序**

现有 store 会忽略较早写入的迟到回复，但不保证数据库按点击顺序保存。连续发出 `read: true` 和 `read: false` 时，如果逆序完成，界面会显示未读，而数据库保存已读。因此由新控制器串行写入，**不修改旧 store**；`syncScope`、`beginStateRead`、`applyLoadedState` 和 `mutateState` 已足够。

1. 每个来源最多有一个写入在途。前一个结束后才发送下一个。
2. 等待中的内容按“论文 + 字段”保存，字段是收藏或已读。同一字段只保留用户最后一次的意图；不同字段互不覆盖。
3. 界面立即显示用户意图。写入在途时不停用按钮，用户可以再次修改。
4. 一次写入成功后，如果等待中的值与 store 已确认的值相同，不再发送；否则发送。前一次写入失败时，等待中的值必须发送，因为不能确定数据库的状态。
5. 发送前确认 `store.activeScope` 仍是该意图产生时的来源，否则丢弃。
6. 写入失败或被拒绝时：执行“配置重查”。仍是同一来源时，用 `expectedScope` 重新读取一次状态，以读到的值为准，再继续发送等待中的意图。在此期间 `ReadingState` 保持 `ready`，用户的新意图继续排队。这次状态读取也被拒绝时，再重查一次并按该节第 4 步处理，不循环。没有更新意图的字段恢复为已保存的值，并提示“没有保存。请重试。”。store 的英文 `saveError` 不显示。
7. 来源改变时，按“配置重查”第 5 步清空队列并等待用户确认。已经在途的旧写入可能在旧来源中完成，这是用户当时的操作；它的回复不得改变新来源的显示。
8. 离开“今日”页不清空队列。应用退出时，尚未发送的意图可能丢失；已发送的写入由主进程完成。

### 7. 今日列表

- 标题“12月20日”，由 `formatZhMonthDay` 生成。只有与最新一期年份不同时才加年份。不使用系统时钟判断。
- 日期条用 `selectVisibleDateStrip` 显示最多 5 期，旧日期在左。标题和日期始终在同一行，放不下时减少显示的期数，保留当前日期。与标题同月时显示日，例如“19”；不同月时显示“11月10日”。每个按钮的无障碍名称都是完整日期。
- 有日期没有显示在日期条中时，日期条后有“更多日期”按钮，打开按时间倒序的列表，内容为接口返回的全部 `dates`。
- 列表打开时缩短窗口，有焦点的一项仍然可见。只滚动列表本身，主区域不移动。
- 摘要行“扫描 18 篇，入选 2 篇”。`scanned` 或 `selected` 为 `null` 时省略该部分，不写 0。
- 筛选为“全部”“直接相关”“相邻”“未读”，带数量。弱相关和未分类只出现在“全部”和“未读”，并显示自己的标签。切换日期后回到“全部”。
- 列表顺序为接口返回的 `papers` 顺序，不分组，不重新排序。
- 行内容：标题、理由、信息行“直接相关 · arXiv 2601.00001 · 12月20日 · 有摘记”。没有理由或摘记时省略。评分不放在列表中。
- 行操作只有收藏。待读和不感兴趣在 M3 之前不显示，也不留空位。
- 打开论文后，按第 6 节的条件标记为已读。这会写入现有阅读记录；用户可在“更多”中选择“标为未读”。
- 使用“未读”筛选时，已打开的论文留在列表中，直到关闭阅读区或更换筛选。关闭后的焦点见第 8 节。
- 按钮文字“查看完整报告”，位于摘要行。

| 状态                        | 显示                                                                                                                    | 操作     |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------- |
| `completed`                 | 列表                                                                                                                    | —        |
| `partial`                   | 列表，上方提示“这次扫描没有完成，结果可能不全。”                                                                        | —        |
| `no-results`                | “这一天没有入选论文”，“扫描已经完成，没有论文达到入选条件。”                                                            | —        |
| `no-source`                 | “这一天没有取得论文公告”，“这不表示没有相关论文。”                                                                      | —        |
| `missing`，有其他日期       | “没有找到这一期日报”                                                                                                    | 重新读取 |
| `unavailable`               | “暂时读不到这一期日报”                                                                                                  | 重新读取 |
| `invalid`                   | “文件读取失败”，“文件存在，但内容不完整或格式不对。原文件没有改动。”                                                    | 重新读取 |
| 来源在读取中改变            | “日报来源已改变”                                                                                                        | 重新读取 |
| 请求失败                    | “读取失败”                                                                                                              | 重新读取 |
| 没有日期，格式为 `auto`     | “没有找到日报”，显示查找过的目录                                                                                        | 重新读取 |
| 没有日期，格式为 `json`     | “没有找到 JSON 格式的日报”，“阅读设置只读取 JSON，文件夹中可能有其他格式的日报。可以在原界面的阅读设置中修改。”         | 重新读取 |
| 没有日期，格式为 `markdown` | “没有找到 Markdown 格式的日报”，“阅读设置只读取 Markdown，文件夹中可能有其他格式的日报。可以在原界面的阅读设置中修改。” | 重新读取 |
| 筛选后没有论文              | “没有符合条件的论文”                                                                                                    | 显示全部 |

“没有日期”指 `missing` 且 `dates` 为空，代码为 `empty`。查找的位置按接口返回的 `result.layout` 显示，不能固定写一个目录：

| `result.layout` | 显示的目录                                           |
| --------------- | ---------------------------------------------------- |
| `custom`        | 用户设置的 `dailyDir`                                |
| `current`       | `Literatures/Digests/ArXiv_Daily`                    |
| `legacy`        | `Literature/Digests/ArXiv_Daily`                     |
| 没有值          | 上面两个默认目录都显示，因为服务都查找过，但都不存在 |

空结果只说明没有找到可用的日报，不说明文件夹是空的。

### 8. 阅读区

- 工具栏左侧：关闭、上一篇、下一篇，顺序按当前筛选。右侧：收藏、打开原文、专注阅读、更多。“更多”包含“标为未读”或“标为已读”、“复制论文编号”。
- “打开原文”使用 `readerPaperArxivUrl` 和现有外部链接检查。报告正文中的网址不能点击。
- 标题下依次为 arXiv 编号、日期、相关度。
- 标签“阅读、关联、摘记、分析”都显示。后三个标签的内容是一句话：“关联将在后续版本提供。”各自替换名称。打开另一篇论文时回到“阅读”。
- “阅读”依次为：
  1. **速览**：报告理由。没有理由时显示“这一期没有提供速览。”
  2. **完整笔记**：正文。首个一级标题与论文标题相同时不重复显示。
  3. **没有笔记时**，按 `note.status` 显示：`missing` 或没有笔记信息“这篇论文还没有本地笔记。”；`mismatch` 和 `ambiguous`“找到的笔记不能确认属于这篇论文，因此没有显示。”；`unavailable`“笔记暂时读不到。”；`disabled`“笔记关联已关闭。”
  4. **出处**：默认收起。包含 arXiv 编号、日报日期、文件格式、评分、扫描执行时间、笔记等级。没有的值省略。
- 目录由“速览”和笔记中的二级标题组成，少于两项时不显示。锚点用序号生成，不使用标题原文。
- 笔记的一、二级标题使用规格中的“Article section heading”；三级及以下使用 16 / 28、字重 500。
- 公式沿用现有文本显示方式，不新增公式库。宽表格在自己的区域内横向滚动。
- 论文内容请求失败时，阅读区保留标题，显示“这篇论文读取失败”和“重试”。列表不受影响，论文不标记为已读。
- “查看完整报告”在同一阅读区显示本期正文，标题“12月18日 完整报告”，没有论文标签和收藏。正文为空时显示“这一期没有报告正文。论文列表来自结构化数据文件。”
- Esc 依次关闭菜单、专注阅读、阅读区。关闭论文后焦点回到它的行，关闭完整报告后焦点回到“查看完整报告”按钮，列表不滚动。中文输入法组字时不响应。
- 关闭后原行已不在列表中时（例如“未读”筛选下刚读过的论文），焦点依次选择：关闭前列表中的下一行、上一行、“未读”筛选按钮。只有新获得焦点的行不在可见范围内时才滚动。
- 阅读区打开时，焦点移到阅读区标题，并由屏幕阅读器读出。

### 9. 拆分阅读正文

目标：新旧界面共用同一套不可信文本渲染，旧页面的 DOM 不变。

1. **先固定现状。** 在改动前新增特征测试，保存旧详情“阅读”标签的完整 HTML，覆盖：有完整笔记、有报告正文、各种无笔记状态、文档过长、不规则表格、恶意脚本和外部链接。此测试对未改动代码必须通过。
2. **移动渲染函数。** 把 `SafeMarkdownBlocks` 及其私有函数从 `ReportReaderContent.tsx` 移到 `src/renderer/src/reading/SafeMarkdownBlocks.tsx`，原文件重新导出同名组件。增加两个可选参数：`labels`（“Display limit reached”等提示，默认仍为现有英文）和 `headingId`（返回标题锚点，默认没有）。
3. **拆出正文。** 把 `ReportReaderDetail.tsx` 中 `rr-reading-body` 的内容移到 `src/renderer/src/reading/PaperReadingContent.tsx`。它只接收数据和显示参数：

   ```ts
   interface PaperReadingContentProps {
     readonly result: ReportReaderResult
     readonly paper: ReportPaper
     readonly note: ReportNote | undefined
     readonly isRead: boolean
     readonly copy: PaperReadingCopy // 标题、说明和 Markdown 提示文字
     readonly fit?: string // 旧页面的“与我研究的关联”；新页面不传
     readonly renderHeadingIcon?: (section: 'summary' | 'fit' | 'jump') => ReactNode
     readonly noteRef?: Ref<HTMLElement>
     readonly onShowNote?: () => void // 旧页面的“查看完整笔记”；新页面不传
     readonly provenance: 'grid' | 'collapsed'
     readonly showEditionBody: boolean // 旧页面为 true，新页面为 false
     readonly headingId?: (index: number, level: number) => string | undefined
   }
   ```

   组件不读取 API、存储或全局状态，不引入样式文件，不显示工具栏、标签或图标库。

4. **验收。** 第 1 步的 HTML 必须逐字相同；`ReportReader*.test.tsx` 和 `e2e/paper-reader.spec.ts` 的断言不改。
5. 参数可以按实现需要增减，但第 4 步和“组件不读取外部状态”不能改变。

### Interfaces and public API invariants

- `src/shared/api.ts`、`src/shared/ipc.ts`、`src/preload/index.ts` 和 `src/main/windowApplication.ts` 不变。
- 新界面在 M1 只调用第 6 节的七个接口，以及窗口命令订阅 `onAppCommand`。用一个会拒绝其他调用的测试接口证明；向 store 传入完整接口只是为了满足类型。

### Data ownership and evidence semantics

- 收藏和已读写入现有 Reader 数据，按文件夹来源隔离，不与 Saved 合并。
- 报告文件只读。论文理由和笔记是派生内容；没有完整笔记时不能写成“已读全文”或“已验证”。
- 不新增本地存储键，不记录报告正文、路径或论文标题到日志。

### Migration and rollback

没有数据库迁移。关闭应用并去掉 `THERSS_UI=unified` 即回到原界面；撤销 M1 提交即移除新入口。M1 期间写入的收藏和已读在旧 Reader 中同样可见。

### Observability/diagnostics

错误代码只用于界面和测试。不新增日志或遥测。

### Allowed scope

除下列路径外，M1 不得修改其他文件。

| 路径                                                                                                                                               | 修改者         | 允许的改动                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------------------- |
| `src/renderer/unified.html`、`src/renderer/src/unified/**`、`src/renderer/src/reading/**`                                                          | `native-ui`    | 新增                                                       |
| `src/renderer/src/ReportReaderDetail.tsx`、`ReportReaderContent.tsx`                                                                               | `native-ui`    | 只做第 9 节的拆分                                          |
| `src/main/index.ts`                                                                                                                                | `native-ui`    | 只做第 1、2 节的路线和窗口选项                             |
| `src/main/interfaceRoute.ts` 及其测试                                                                                                              | `native-ui`    | 新增                                                       |
| `electron.vite.config.ts`                                                                                                                          | `native-ui`    | 第二个入口和字体内联规则                                   |
| `vitest.config.ts`                                                                                                                                 | `native-ui`    | 把 `unified/**` 和 `reading/**` 加入覆盖率，各项不低于 80% |
| `e2e/unified-*.spec.ts`、`e2e/support/**`                                                                                                          | `native-ui`    | 新增                                                       |
| `e2e/paper-reader.spec.ts`                                                                                                                         | `native-ui`    | 只允许改为引用共用的合成报告；断言不变                     |
| `scripts/synthetic-reader-reports.mjs`、`scripts/synthetic-reader-reports.d.mts`、`scripts/trial-unified-ui.mjs`、`scripts/trial-unified-ui.d.mts` | `native-ui`    | 新增                                                       |
| `package.json`                                                                                                                                     | `native-ui`    | 只增加 `trial:unified` 脚本和 `extraResources`             |
| `scripts/smoke-packaged-app.mjs`                                                                                                                   | `native-ui`    | 只增加许可文件检查                                         |
| `assets/third-party-licenses/**`、`assets/brand/therss-icon-r.svg`                                                                                 | `native-ui`    | 新增                                                       |
| `.prettierignore`                                                                                                                                  | `native-ui`    | 只排除逐字保存的许可原文                                   |
| `docs/audits/2026-12-27-unified-ui/M1_REPORT.md`                                                                                                   | `native-ui`    | 新增结果报告                                               |
| `GOALS.md`、`task_plan.md`、本契约、`docs/UNIFIED_UI_SPEC.md`                                                                                      | `technical-pm` | 状态和经批准的修订                                         |

`scripts/`、`package.json` 平时归 `release-devops`；本契约把上面列出的改动交给 `native-ui`。这项授权只限上表的改动和 M1，并优先于 `roster.json` 中的平时归属。`src/main/readerService*.ts`、`readerWiring*.ts`、`readerRootTrust.ts`、`windowApplicationRuntime.ts`、`src/core/**`、`src/shared/**`、`src/preload/**`、`native/**`、`src/main/appkit/**` 在 M1 不可修改。`package-lock.json` 和依赖不变。

### Persistent writeback

完成后更新 `GOALS.md` 和 `task_plan.md`，结果写入 `M1_REPORT.md`。`README.md` 和 `docs/USER_GUIDE.md` 不提前描述新界面。

## 字体、图标和许可

许可核对已完成并由协调者采纳。这是工程核对，不是法律意见。依据是仓库外的许可核对报告和它的 `SHA256SUMS`；`SHA256SUMS` 已在 2026-12-27 复核，5 项全部一致。

### 字体

- 使用 Google Sans v14.000 的修改版，许可为 OFL 1.1。修改内容：裁剪字符，删除 Google 徽标字形和 20 条连字规则，内部名改为 `App UI Sans`，转为 WOFF2。
- **不得使用官方原文件。** 它会把 `google_logo` 等普通文本显示为 Google 徽标，而应用会显示仓库名和论文文本。
- 单个可变字体，字重 400 到 700，没有斜体文件。界面样式不使用斜体；论文正文中的斜体允许浏览器合成。
- Roboto v3.015（OFL 1.1）只作备选。改用它需要先修订本契约。

| 仓库内文件                                                  | 来源                                   | SHA-256                                                            |
| ----------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------ |
| `src/renderer/src/unified/fonts/app-ui-sans-variable.woff2` | `font/app-ui-sans-variable.woff2`      | `ac77fc68001d9da64f38e86c45103e9eae44f97fbaebfd8f45ba5df843a8ab43` |
| `assets/third-party-licenses/GoogleSans-OFL.txt`            | `licenses/GoogleSans-OFL.txt`          | `2b75ef20f13d83a7514aee452c4782c20cdc9ff2dee17600f44d37a06d4fb958` |
| `assets/third-party-licenses/GoogleSans-TRADEMARKS.md`      | `licenses/GoogleSans-TRADEMARKS.md`    | `215bc8c1ce46d1b81531f33ebb5af201e7a5da76b8f3ae4c705336fd70fc89e1` |
| `assets/third-party-licenses/MaterialSymbols-LICENSE.txt`   | `licenses/MaterialSymbols-LICENSE.txt` | `58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd` |

- `font-license/source/` 中的原始 TTF 不进入仓库。
- 另写 `assets/third-party-licenses/README.md`，列出来源、版本、修改内容和 SHA-256。

### 图标

- 使用 Material Symbols Outlined 的单个 SVG，许可为 Apache 2.0。来源固定为 `google/material-design-icons` 提交 `10ecc14790612ca8fd164e3f4ffe9c16fc50d5b7`，路径 `symbols/web/<图标名>/materialsymbolsoutlined/<图标名>[_fill1]_24px.svg`。
- 只收入 M1 用到的图标。原文件放在 `icons/source/`，`Icon.tsx` 使用其路径数据和 `currentColor`。
- `icons/manifest.json` 每项记录图标名、变体、提交编号、上游路径、原文件 SHA-256 和 `modified`。改成组件或 `currentColor` 都算修改，填 `true`。
- 测试核对：清单、原文件和组件一一对应；原文件校验值一致；组件路径与原文件相同。
- M1 预计使用：`today`、`date_range`、`travel_explore`、`collections_bookmark`、`bar_chart` 及其填充版（有填充版的），`menu`、`search`、`settings`、`close`、`keyboard_arrow_up`、`keyboard_arrow_down`、`star` 及填充版、`open_in_new`、`fullscreen`、`fullscreen_exit`、`more_vert`、`check`、`info`、`refresh`、`article`、`folder`、`content_copy`、`mark_email_read`。最终以清单为准。

### 打包和措辞

- `package.json` 的 `build` 增加 `"extraResources": [{ "from": "assets/third-party-licenses", "to": "licenses" }]`。
- `scripts/smoke-packaged-app.mjs` 检查包内 `Contents/Resources/licenses/` 的四个文件存在且不为空。
- **M1 验证：** 实际构建中字体离线加载，且 `out/renderer/` 中字体是独立文件。**M4 验证：** 生成测试包后，包内许可文件存在。M1 报告要写明后者尚未执行。
- 界面、文档和宣传不得写成或暗示由 Google 出品或认可。许可说明中可以如实写“字体基于 Google Sans v14.000 修改”。

## 隔离试用

增加 `npm run trial:unified`，由 `scripts/trial-unified-ui.mjs` 执行。它只支持 macOS，在其他系统上说明原因并退出。

### 准备和启动

1. 用干净的环境构建应用（见“环境变量”）。构建失败时不启动。
2. 在系统临时目录用 `mkdtemp` 新建 `therss-unified-trial-*`，**先对它取 `realpath`**，再创建子目录。本机的临时目录经过符号链接，直接使用会被现有的文件夹检查拒绝。
3. 在真实路径下创建 `profile/`（应用数据）和 `vault/`（合成报告）。报告由 `scripts/synthetic-reader-reports.mjs` 生成，E2E 使用同一模块。
4. 写入 `trial.json`，包含本次随机编号、状态、日志位置，以及启动后的主进程 PID 和完整启动参数。
5. **路径检查**执行两次：创建子目录后、写入合成报告之前一次，启动应用之前一次。两个子目录都不是符号链接；各自的 `realpath` 都在试用目录内，并与将要使用的路径完全相同。第一次检查不符时退出，不写入报告，也不启动应用。第二次检查不符时，报告可能已经生成；此时停止后续写入，不启动应用，并确保符号链接指向的目录没有变化。
6. 启动本仓库 `node_modules` 中的 Electron，参数依次为 `--user-data-dir=<profile>`、仓库根目录和 `--therss-trial-id=<编号>`，不增加调试端口。应用不读取编号，它只用于核对进程。页面只能是本次构建的 `file:` 地址，路径为 `out/renderer/unified.html`。

`THERSS_LLM_WIKI_PATH` 与报告文件夹必须是**同一个**合成目录，因为环境变量优先于用户选择的文件夹；分开设置会让所选文件夹不起作用。

### 环境变量

不从继承的环境中逐个删除，而是只保留一份允许清单，避免遗漏：

- 从当前环境保留：`PATH`、`HOME`、`USER`、`LOGNAME`、`SHELL`、`TMPDIR`、`LANG`、`LC_*`、`__CF_USER_TEXT_ENCODING`。
- 启动应用时只增加：`THERSS_UI=unified`、`THERSS_LLM_WIKI_PATH=<vault>`。
- 其他变量都不传入。这包括 `ELECTRON_RENDERER_URL`（会改为加载开发服务器页面）、`ELECTRON_RUN_AS_NODE`、`ELECTRON_OVERRIDE_DIST_PATH`、`NODE_OPTIONS`，以及令牌、测试夹具和数据库路径等所有其他 `THERSS_*`。

构建步骤和守护进程使用同一允许清单，不含两个 `THERSS_*` 变量。脚本自身也不能受影响：`require('electron')` 会读取 `ELECTRON_OVERRIDE_DIST_PATH`，因此脚本取得 Electron 路径前先从自己的环境中删除该变量，并确认得到的路径在本仓库的 `node_modules/electron/` 内。

### 命令

| 命令                                       | 作用                                                                                    |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| `npm run trial:unified`                    | 在当前终端运行。应用退出后清理                                                          |
| `npm run trial:unified -- --detach`        | 窗口保持打开，不依赖终端会话。窗口显示后命令才返回                                      |
| `npm run trial:unified -- --status <目录>` | 输出 JSON：进程是否运行、窗口是否在屏幕上、窗口编号和大小。窗口可见时退出码 0，否则非 0 |
| `npm run trial:unified -- --stop <目录>`   | 核对后请求应用正常退出，最多等待 10 秒，然后由守护进程清理。超时即报告失败，不强制结束  |
| `--keep`                                   | 可与前两条命令同用。应用退出后保留试用目录                                              |

`<目录>` 是启动时显示的真实路径。另有只供自动测试使用的 `--no-build`：E2E 已先完成构建，测试中途再次构建会改变其他测试正在使用的文件。它要求 `out/renderer/unified.html` 已存在，并在输出中写明没有重新构建。给使用者试用时不得使用它。

**先核对，再操作。** `--status` 和 `--stop` 都先核对下列各项；`--stop` 在发送信号前再核对一次：

1. `<目录>` 是绝对路径，与自己的 `realpath` 完全相同；名称以 `therss-unified-trial-` 开头；父目录是系统临时目录的真实路径；它属于当前用户。
2. `trial.json` 是普通文件，格式正确，其中的目录与 `<目录>` 相同。
3. 记录的主进程 PID 存在，属于当前用户。用 `ps -ww` 读取的完整命令行与记录的可执行文件和全部参数**逐字相同**，其中包含本目录的 `profile` 和本次编号。

任一不符时返回非 0，说明是哪一项，不发送信号，也不删除文件。主进程已经退出时单独说明，不算核对失败。只向核对过的 PID 发送信号；不得按名称、部分路径或子串查找进程，因为辅助进程和其他 TheRSS 可能含有相似的参数。守护进程只管理自己启动的应用。

2026-12-27 已在本机用一个空白 Electron 应用确认：`ps -ww` 显示的主进程命令行与启动参数相同，包括附加的编号。

**保持窗口打开。** 协调者使用 `npm run trial:unified -- --detach`。脚本用 `spawn` 的 `detached: true` 启动一个守护进程，标准输入关闭，输出写入试用目录中的 `trial.log`，并调用 `unref()`。守护进程启动应用、等待它退出并负责清理。按设计，关闭终端或结束智能体会话不影响窗口。第 2 轮审查用短时进程证实了可以脱离普通终端；真实 Electron 窗口和会话清理后的情况尚未验证。因此协调者打开窗口后，还要在原会话结束后从另一个终端运行 `--status` 复查。

**确认窗口已显示。** `--detach` 最多等待 30 秒，直到系统窗口列表中出现属于该应用进程、位于屏幕上、层级为 0 且不透明度大于 0 的窗口。成功时输出一行 JSON：

```json
{ "state": "window-visible", "pid": 0, "windowId": 0, "bounds": {}, "directory": "", "log": "" }
```

- 用 `osascript -l JavaScript` 调用 `CGWindowListCopyWindowInfo` 取得列表，只读取进程号、窗口编号、位置、层级和不透明度。2026-12-27 已在本机确认，这种查询不需要屏幕录制权限。
- 超时或应用提前退出时，返回非 0，显示日志末尾，请求应用退出并清理。
- 这只证明窗口在屏幕上，不证明内容正确。协调者还要查看窗口：首次打开应显示“选择日报文件夹”、合成目录路径和“使用这个文件夹”。点击后应显示 12月20日的 2 篇论文。
- 在 macOS 上，关闭窗口不会退出应用。此时 `--status` 显示进程仍在运行、窗口不可见；点击 Dock 图标可重新打开。用 ⌘Q 或 `--stop` 结束试用。

### 清理

- 应用退出后删除本次目录；使用 `--keep` 时保留并显示位置。
- 删除前再次确认：目录名以 `therss-unified-trial-` 开头；父目录是系统临时目录的真实路径；它不是符号链接；`trial.json` 中的目录和编号与本次相同；目录的 inode 与创建时记录的相同，即目录没有被替换。任一不符就不删除，并报告位置。
- 应用退出后，辅助进程可能还在写入 `profile`。先保留整个目录和 `trial.json`，等待命令行中含有完整参数 `--user-data-dir=<profile>` 的当前用户进程全部结束，最多 5 秒。这里只读取进程列表，不发送信号。然后重新核对上一条的全部内容，**只删除一次**。
- 等待超时、无法读取进程列表或核对不符时，保留目录并说明位置和原因。
- 删除后，同一位置再出现的内容不属于本次试用。不再删除，只在输出中说明。
- 守护进程收到 `SIGINT`、`SIGTERM` 或 `SIGHUP` 时，先请求应用退出，再清理。守护进程被强制结束时目录会留下；下次启动时只列出遗留目录，不自动删除。

### 限制

- 不使用 `THERSS_UI=unified npm run dev` 试用，因为它不隔离应用数据和知识库路径。
- 试用期间不要在同一工作树重新构建，否则重新加载时会读到新的文件。
- 试用不关闭或影响正在运行的其他 TheRSS 窗口。合成论文的编号格式有效，可能与某篇真实论文的编号相同，但与示例标题无关。“打开原文”会在默认浏览器中访问外部网站，因此试用验证不点击它；自动测试只检查传给外部链接函数的网址，不实际打开。

## Uncertainty Reducer

- **Change class:** 新的用户可见界面，加一次不改变行为的重构。
- **Chosen artifact:** 已定稿的 Demo，加旧阅读正文的特征测试。
- **Question it must answer:** 新界面能否只用现有接口完成今日和阅读；拆分是否改变旧页面。
- **What it does not prove:** 真实报告的排版、长列表性能、VoiceOver 和使用者的使用体验。这些由试用和 M5-1 验收。

需要最先验证的两点：内容安全策略下，`file://` 页面能否加载打包的 WOFF2；`trafficLightPosition` 在不同缩放下是否与顶栏对齐。前者失败时停止并修订契约，不得放宽策略来源。

## Frozen Acceptance Contract

### 验收样例和自动测试

E2E 使用合成报告、一次性数据目录和 `THERSS_UI=unified`。测试名以编号开头，便于复审。

| #   | 验收样例                                                                  | 自动测试                                                                                                                                                                                                                                                                       |
| --- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | 显示 2026-12-20 一期：扫描 18 篇，入选 2 篇                               | `e2e/unified-today.spec.ts`「A1」：标题“12月20日”，摘要“扫描 18 篇，入选 2 篇”，恰好 2 行                                                                                                                                                                                      |
| 2   | 点击“Sparse Memory Routing”，右侧打开；列表不消失；Esc 关闭后焦点回到该行 | 同文件「A2」：阅读区和两行同时可见；显示表格“4-bit”和公式；Esc 后该行标题按钮获得焦点。再切到 2026-12-17 的 30 篇合成日报，先滚动列表并确认 `scrollTop` 大于 0，打开一篇再关闭，`scrollTop` 与打开前相同                                                                       |
| 3   | “直接相关”只剩 1 篇；“相邻”只剩另 1 篇                                    | 同文件「A3」：核对两次筛选后的论文标题、按钮数量和选中状态                                                                                                                                                                                                                     |
| 4   | 2026-12-19 显示“文件读取失败”和“重新读取”，不显示其他日期的内容           | 同文件「A4」：先打开 12-20 的论文再切换；两行和阅读区都消失；不出现“Explicit Markdown Recovery Paper”。在合成目录中修复该 JSON 后点击“重新读取”，显示修复后的论文，标题仍为“12月19日”                                                                                          |
| 5   | 2026-12-18 没有 JSON 时能读取 Markdown                                    | 同文件「A5」：显示“Auto Markdown Fallback Paper”，相关度为“相邻”                                                                                                                                                                                                               |
| 6   | “查看完整报告”能读到正文；没有正文时明确说明                              | 同文件「A6」：12-18 显示报告正文；12-20 显示“这一期没有报告正文”                                                                                                                                                                                                               |
| 7   | 没有选择文件夹时只显示选择说明，不读取文件夹                              | `e2e/unified-setup.spec.ts`「A7」：无路径、环境指定路径两种情况都只显示说明，不出现论文；取消选择后不变；选择合成目录后显示 12-20。`today/` 控制器测试证明此时没有调用 `readReaderReport` 和 `getReaderState`                                                                  |
| 8   | 断网后字体、图标和页面不变，也没有对外请求                                | `e2e/unified-offline.spec.ts`「A8」：在主进程会话上记录请求并模拟断网，重新加载后执行打开论文；记录和断网都在重新导航前开始，并清空会话缓存；请求只含本应用的 `file:` 地址，其中包括字体文件；`App UI Sans` 已加载；图标的路径数据和尺寸不为空；截图与联网时相同               |
| 9   | 浅色和深色均可读；窄窗口的导航收为图标栏                                  | `styles/tokens.test.ts` 从 `tokens.css` 计算规格第 2 节的全部对比度；`e2e/unified-layout.spec.ts`「A9」在 1360、1040、860、820 宽和 820 宽 150% 缩放下检查导航宽度、列表显示和无横向滚动，并保存浅色、深色截图                                                                 |
| 10  | 去掉开关后，启动的仍是原来的界面                                          | `src/main/interfaceRoute.test.ts` 覆盖第 1 节整张表。`e2e/unified-route.spec.ts` 用同一环境启动三次：「A10 正向」`unified` 加载 `unified.html`；「A10 基线」未设置时加载 `native-host.html`（macOS 26 及以上）或 `index.html`，`web` 时加载 `index.html`，后两者都不出现新界面 |

### 其他测试

- **E2E 夹具：** 使用 `THERSS_E2E_FIXTURES=1` 时，环境指定路径来自 `THERSS_E2E_READER_ENV_PATH`，不是 `THERSS_LLM_WIKI_PATH`；文件夹选择默认返回“取消”。A7 测试选择文件夹时，设置 `THERSS_E2E_NATIVE_DIALOGS=1`，并在主进程中替换 `dialog.showOpenDialog` 的返回值。
- **RED verifier：** 写实现前先运行测试并记录结果。必须失败：A1 至 A9 和「A10 正向」，原因是没有新入口或新样式。必须通过：旧阅读正文的特征测试和「A10 基线」的两项，它们用来发现回退。
- **合成报告：** 共用模块默认生成与 `e2e/paper-reader.spec.ts` 相同的内容。选项 `longEdition` 另加 2026-12-17 一期，含 30 篇论文；新界面的 E2E 和试用使用它，旧测试不使用。
- **日期和来源：** 快速切换日期只显示最后一期；过期错误被丢弃；`dispose` 后无更新；来源在读取中改变；替换文件夹的确认被拒绝；未知错误不泄露原文。“重新读取”再次发出请求，且日期与失败的请求相同。
- **论文请求作废：** 连续打开两篇只显示后一篇。关闭阅读区、改看完整报告、离开今日、切换日期，或更换筛选使该论文不在结果中之后，迟到的成功和错误都不改变界面，也不写入已读。
- **同一来源内的变化：** 两次读取之间，论文被移出本期、文件换成新版本、JSON 损坏、文件被删除，都进入“这一期日报已更新”，没有写入，不显示旧详情。重新读取后，论文仍在则重新打开，不在则关闭并提示。
- **已读条件：** 逐项否定第 6 节的条件，每次都没有写入。没有笔记、笔记读不到、笔记关联关闭时，论文仍能打开并标为已读。阅读状态在论文打开后才加载完成时，只写入一次。
- **自动标记只尝试一次：** `updateReaderState` 持续拒绝，重查始终为同一来源，重新读取的状态始终为未读。打开一篇论文并等待所有请求结束后，`updateReaderState` 恰好调用 1 次；关闭再打开后为 2 次。另测论文请求先失败再重试、状态先失败再重试：每次打开仍最多调用 1 次。
- **写入顺序：** 使用真实的 `ReportReaderMutationStore` 和可控制完成顺序的合成接口：打开后立即标为未读，最终保存为未读；收藏与已读交错，两者都保存；连续切换收藏时，已经发送的一次照常完成，尚未发送的意图只发送最后一次；前一次写入未完成时没有第二次调用；前一次失败后仍发送最后的意图；写入被拒绝后重查配置。
- **切换来源：** 旧写入在切换后才完成，新来源的显示不变；旧队列不再发送；状态与报告的来源不同时不混用。
- **状态读取被拒绝：** 日报先读取成功并打开一篇论文，然后让 `getReaderState` 返回的 Promise **真正被拒绝**。只返回不同 `sourceScope` 的假接口不能代替这两项。
  - 对照 1，重查返回同一来源且 `ready`：列表和论文仍可阅读；显示“读不到收藏和阅读记录”；收藏、已读和“未读”筛选停用；`getReaderConfig` 只多调用 1 次；没有写入。点击“重试”后只再读取一次状态。
  - 对照 2，重查返回 `unavailable` 和确认令牌：旧列表、日期和论文都消失；显示“日报文件夹已被替换”；旧队列清空；确认之前 `readReaderReport`、`getReaderState` 和 `updateReaderState` 的调用次数不再增加。
  - 另测：重查返回另一个可用来源、日报已关闭、`getReaderConfig` 被拒绝；这三种都不保留旧内容。
  - 过期的拒绝不触发重查；重查期间 `dispose` 或又有新的重查时，旧结果不改变界面。
- **重查后的重发：** 状态被拒绝时，日期请求或论文请求仍在途。重查为同一来源后，对当前选中的目标恰好重发 1 次并显示结果，作废的旧回复不起作用。重查期间改选日期时，只请求新日期。重发后仍不一致时显示失败和“重新读取”或“重试”，不停在加载状态，也不继续重发。
- **真实服务的拒绝：** `e2e/unified-setup.spec.ts` 在实际应用中读取日报，然后保持路径不变并替换合成目录，再点击收藏。真实服务拒绝写入后，旧列表消失并显示“日报文件夹已被替换”；确认之前不显示新目录的内容，也没有保存收藏。这一项证明写入被拒绝的路径；状态读取被拒绝的路径由上面的控制器测试证明。
- **持久状态：** `e2e/unified-today.spec.ts` 中快速执行“打开、标为未读、收藏”，退出前先通过 `getReaderState` 轮询，直到主进程返回的已保存状态为未读且已收藏；不能用界面的即时显示代替。然后退出，用同一数据目录重新启动，显示未读和已收藏。此项使用真实 SQLite。
- **格式：** `auto`、`json`、`markdown` 三种设置分别测试日期列表、读取结果和空结果文字；空结果的目录提示覆盖 `custom`、`current`、`legacy` 和两个默认目录都不存在；更改文件夹时保留已保存的格式。
- **列表：** 七种报告状态、跨月和跨年日期、超过 5 期、弱相关和未分类、`scanned` 为 `null`、接口返回的顺序保持不变。阅读状态读取失败时，“未读”筛选停用，数量和导航数字隐藏。
- **关闭后的焦点：** “未读”筛选下关闭刚读过的论文：不是最后一篇时到下一行；是最后一行时到上一行；列表变空时到“未读”按钮。
- **阅读区：** 六种笔记情况、重复标题、目录少于两项、专注阅读、标签键盘操作、中文输入法组字时按 Esc、论文读取失败。
- **试用脚本：** `e2e/unified-trial.spec.ts` 使用受污染的合成环境：`ELECTRON_RENDERER_URL` 指向无效的本机地址，`THERSS_LLM_WIKI_PATH` 指向另一个含标记文件的临时目录，并设置假的令牌、`THERSS_DB_PATH`、`THERSS_E2E_FIXTURES` 和 `NODE_OPTIONS`。
  - 用脚本导出的准备函数启动后，核对：启动参数；页面为本次构建的 `file:` 地址；`app.getPath('userData')` 在试用目录内；阅读资料和知识库两处来源都指向 `vault/`；首次确认后能读到 12月20日；标记目录没有变化。
  - **环境变量清单：** 构建、守护进程和应用由同一个可注入的启动函数创建。测试记录三次传入的环境，断言变量名集合**恰好**等于允许清单中当前存在的变量，应用另加两个规定的 `THERSS_*`。再从实际应用的主进程读取变量名，确认污染变量都不存在。假令牌或 `NODE_OPTIONS` 泄漏不一定改变页面，所以不能只看页面结果。断言只比较变量名，不输出值。
  - 临时目录经过符号链接时仍能启动；子目录在写入报告前或启动前被换成符号链接时，都拒绝继续，链接指向的目录没有变化。
  - 另设 `ELECTRON_OVERRIDE_DIST_PATH` 指向空的临时目录，脚本仍使用本仓库的 Electron。
  - 用 `--no-build` 运行真实命令：`--detach` 在窗口可见后返回；启动它的进程结束后窗口仍在；守护进程有独立的进程组，没有控制终端；`--status` 返回 0；`--stop` 后进程结束且目录被删除；`--keep` 保留目录；编号不符的目录不会被删除。
  - `--stop` 拒绝下列目标，不发送信号，也不删除：普通临时目录；其他位置的同名前缀目录；名称相似的目录；指向试用目录的符号链接；`trial.json` 缺失、损坏或目录不符；PID 指向测试自己启动的另一个进程，且其参数只部分相同。每次都确认该进程仍在运行，目录仍存在。这些测试只在 macOS 上运行；在其他系统上标为跳过，并写明原因。
- **安全：** 笔记中的 `<script>` 按文字显示且不执行；外部链接没有 `href`；新页面的内容安全策略不比旧页面宽松；新目录中没有 `dangerouslySetInnerHTML`、`http:`、`https:` 资源地址或 `localStorage`。许可说明和 arXiv 链接函数不在此限。
- **旧界面不变：** A10 只证明入口。菜单、背景、玻璃材质和设置窗口由现有 E2E、`smoke:appkit` 和 `smoke:native` 检查。
- **引用边界：** 第 3 节的允许引用清单。
- **Migration/rollback cases：** 无迁移。用同一数据目录先在新界面收藏，再用 `THERSS_UI=web` 打开旧 Reader，收藏仍在。
- **Security/dependency impact：** 不新增依赖；`npm audit` 结果不受影响。
- **Package/install/live opt-in impact：** 不安装、不替换应用、不访问网络。生成安装包留到 M4。

### Full verifier

```bash
npm run check
npm run test:e2e
npm run smoke:appkit
npm run smoke:native
```

四条命令的退出码都必须为 0。失败时记录原始输出；只有确认与本次改动无关的已有失败才能单独列出，且不能写成通过。截图由人检查，不能只凭测试通过。

### Stop condition

十项验收都有通过的测试；四条命令通过；独立复审没有未解决的 Critical 或 High；使用者在隔离试用中接受。协调者可以替使用者用 `npm run trial:unified -- --detach` 打开窗口。

### Acceptance-change log

| Date       | Contract change                                                                                                            | Evidence/reason                                     | Reviewer                         |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------- |
| 2026-12-27 | 初始冻结                                                                                                                   | 已批准方案第 9 节 M1；协调者许可核对结论            | 第 1 轮：要求修改                |
| 2026-12-27 | 写明论文请求作废、显示和已读条件；串行写入；格式和空结果；关闭后的焦点                                                     | 第 1 轮 R1、R2、R5、R9，已对照代码核实              | 第 2 轮：R2 部分解决，其余已解决 |
| 2026-12-27 | 重写隔离试用：真实路径、环境变量允许清单、独立窗口、状态查询和清理                                                         | 第 1 轮 R3；协调者要求代使用者打开窗口              | 第 2 轮：已解决，待运行验证      |
| 2026-12-27 | A2 增加可滚动日报；A4 改为修复后恢复；A8 在导航前拦截；A10 增加正向检查；完整检查增加 `smoke:native`                       | 第 1 轮 R4 和 A8 建议                               | 第 2 轮：已解决                  |
| 2026-12-27 | 允许引用、写函数注入、契约授权优先、审查回填分工                                                                           | 第 1 轮 R6                                          | 第 2 轮：已解决                  |
| 2026-12-27 | 增加统一的配置重查；状态读取被拒绝后先重查，再区分普通失败和来源改变                                                       | 第 2 轮 R2；`readerService.getState` 换源时直接抛错 | 第 3 轮：已解决                  |
| 2026-12-27 | 每次打开只自动标记一次；重启测试等待写入确认；空结果按目录布局显示；停止试用前核对进程；断言环境变量清单；修正合成编号说明 | 第 2 轮 N1 至 N5                                    | 第 3 轮：已解决                  |
| 2026-12-27 | 分开写明两次路径检查失败后的结果；删除“只在开始和重试时读取状态”，因为写入失败后也会重新读取                               | 第 3 轮两条 LOW 注意事项                            | 第 3 轮审查建议，协调者已接受    |
| 2026-12-27 | 第 6 节增加控制器公开类型：`createTodayController`、`subscribe`、`getSnapshot`、快照字段、四个设置动作和 `dismissNotice`   | 页面需要订阅状态和执行设置动作；不改变行为          | 协调者已批准                     |
| 2026-12-27 | 第 6 节写明六种原文没有说明的情况                                                                                          | 今日加载模块的实现和测试                            | 协调者已接受                     |
| 2026-12-27 | 合成报告增加可选参数 `runStates`：12-16 部分完成，12-15 无入选，12-14 无公告；默认内容不变                                 | E2E 和试用需要显示这三种状态                        | 协调者已批准                     |
| 2026-12-27 | 未选中的导航项和图标按钮用 `text-1`，日期和筛选按钮文字为 14px；界面规格和对比度表同步                                     | 使用者定稿的是 Demo 的实际显示                      | 协调者已决定                     |
| 2026-12-27 | 第 7 节：标题和日期始终在同一行，放不下的日期不显示；只要有日期没有显示，就提供“更多日期”                                  | 实现审查：跨月时日期条换行；协调者要求保持一行      | 协调者要求，待第 2 轮实现审查    |
| 2026-12-27 | 第 7 节：阅读状态失败的提示在每种日报状态下都显示；“显示全部”只在筛选后为空时出现；重新读取后相关度改变时改为“全部”        | 实现审查 N2、N3                                     | 待第 2 轮实现审查                |
| 2026-12-27 | 试用脚本：合成报告只新建、不覆盖；停止前核对本仓库的启动命令；进程身份无法确认时保留目录                                   | 实现审查 R2、N6                                     | 待第 2 轮实现审查                |
| 2026-12-27 | 试用清理：等辅助进程结束并重新核对后只删除一次；`trial.json` 增加 `inode`；同一位置再出现的内容只说明、不删除              | 实现审查第 2 轮 R6；协调者规定做法                  | 待第 3 轮实现审查                |
| 2026-12-27 | 第 7 节：日期列表打开时缩短窗口，有焦点的一项仍然可见                                                                      | 实现审查第 2 轮 N7                                  | 待第 3 轮实现审查                |

## Implementation Slices

1. **基础：** 特征测试、开关、第二入口、窗口选项、A10。此时新窗口只显示框架。
2. **外观：** 变量、字体、图标、许可文件、基础组件、中文文案、导航和说明页；A8、A9 和对比度。
3. **今日：** 加载模块、首次使用、日期、筛选、状态；A1、A3、A4、A5、A7。
4. **阅读：** 拆分正文、阅读区、完整报告、焦点和 Esc；A2、A6。
5. **试用：** 试用脚本及其测试、截图、结果报告。

每一步结束时应用必须能启动，`npm run check` 通过。第 1 步完成前不要开始拆分；拆分单独提交，便于撤销。

## Independent Review

`qa-security-reviewer` 只提交独立审查报告，不修改本文件；结论由 `technical-pm` 回填。

- **第 1 轮（2026-12-27，M0-2 文档）：** CHANGES_REQUESTED。没有 CRITICAL 或 HIGH；MEDIUM 3 条（R1 至 R3），LOW 7 条（R4 至 R10）。全部接受并已修订。
- **第 2 轮（2026-12-27，增量复核 `99e8e44`）：** CHANGES_REQUESTED。R2 部分解决，留有 1 条 MEDIUM：状态读取被拒绝时没有重查配置。R1 和 R3 至 R10 已解决，其中 R3 待 M1 运行验证。新增 5 条 LOW 建议（N1 至 N5）。全部接受并已修订。
- **第 3 轮（2026-12-27，增量复核 `99e8e44..ed6ac4f`）：** APPROVED。R2 已解决，N1 至 N5 已落实，没有需要改变 M1 方向的新矛盾。新增 2 条 LOW 注意事项，已修订。批准只适用于文档和验收约定；代码覆盖率、实际回退、运行时安全和真实窗口留待实现验收。

M1 实现完成后重点核对：

- 十项验收是否真正检查了可见结果；
- 旧界面的 DOM 和断言是否未变；
- 未选择文件夹时是否确实没有读取；
- 不可信内容、内容安全策略和错误信息；
- 改动是否都在允许路径内；
- 试用脚本是否可能接触真实数据。

## Evidence Closeout

实现完成后填写到 `M1_REPORT.md`：改动文件、有意未改的文件、每项验收的测试结果、四条命令的退出码、截图、未执行的检查、剩余风险、回退方法，以及提交和推送状态。

## 与 Demo 和方案的差异

外观差异见界面规格第 10 节。行为差异如下：

| 内容       | Demo 或方案                                 | M1 的处理                                                      |
| ---------- | ------------------------------------------- | -------------------------------------------------------------- |
| 损坏的日报 | Demo 写“读不到这一期日报”                   | 按方案验收文字写“文件读取失败”                                 |
| 较早的日期 | Demo 只显示固定几天                         | 增加“更多日期”                                                 |
| 列表操作   | Demo 有待读、不感兴趣和项目                 | 只有收藏，M3 补齐                                              |
| 标为已读   | 现有 Reader 由用户手动标记，Demo 打开即已读 | 按 Demo，打开成功后标为已读                                    |
| 试用路径   | 方案要求分别指定报告文件夹和知识库路径      | 两者指向同一合成目录，因为环境变量会覆盖所选文件夹             |
| 完整报告   | Demo 没有                                   | 放在同一阅读区；旧 Reader 把它附在每篇论文后面，新界面不这样做 |
