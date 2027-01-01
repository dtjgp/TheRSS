import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

/**
 * Synthetic Paper Reader sources, shared by the desktop tests and the isolated trial. Every title,
 * number and note is invented. arXiv IDs only have a valid shape: an ID may happen to belong to a
 * real paper, which has nothing to do with the example shown here.
 */

const DAILY = 'Literatures/Digests/ArXiv_Daily'
const WEEKLY = 'Literatures/Digests/ArXiv_Weekly'
const NOTES = 'Literatures/Notes'
const FULL_NOTE = `${NOTES}/2601.00101_Example_Layer_Budgets.md`

/**
 * Writes new files below `root` and nothing else. Every folder below it is created here, one level
 * at a time, and `mkdir` and the `wx` flag refuse whatever already exists, links included.
 */
function newFiles(root) {
  const created = new Set([resolve(root)])
  const folder = async (path) => {
    if (created.has(path)) return
    await folder(dirname(path))
    await mkdir(path)
    created.add(path)
  }
  return async (relPath, content) => {
    const full = resolve(root, relPath)
    try {
      await folder(dirname(full))
      await writeFile(full, content, { encoding: 'utf8', flag: 'wx' })
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      throw new Error(`合成报告没有写入：目录中已有 ${error.path}`, { cause: error })
    }
  }
}

/** The editions and the note that the window tests assert. Keep the content stable. */
async function writeBaseReports(put) {
  // Strict Daily JSON v1 (2026-12-20): no extra keys beyond llmWikiDailyExportV1Schema.
  await put(
    'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-20.json',
    JSON.stringify({
      schemaVersion: 1,
      source: 'arxiv',
      date: '2026-12-20',
      runStatus: 'completed',
      scanned: 18,
      selected: 2,
      papers: [
        {
          arxivId: '2601.00001',
          title: 'Sparse Memory Routing',
          priority: 'direct',
          score: 9,
          reason: 'Direct fit for synthetic memory compression.',
          notePath: 'Literatures/Notes/2601.00001_Sparse_Memory_Routing.md'
        },
        {
          arxivId: '2601.00002',
          title: 'Quantized Attention',
          priority: 'adjacent',
          score: 7,
          reason: 'Adjacent quantization baseline.',
          notePath: null
        }
      ]
    })
  )

  // Malformed JSON + valid companion Markdown (2026-12-19): Auto MUST fail closed without showing MD or stale note.
  await put('Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-19.json', '{malformed-json')
  await put(
    'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-19.md',
    [
      '---',
      'type: feed',
      'source: arxiv',
      "date: '2026-12-19'",
      'run_status: completed',
      'scanned: 12',
      'selected: 1',
      '---',
      '# Synthetic daily 2026-12-19',
      '',
      '## Selected papers',
      '',
      '### 1. Explicit Markdown Recovery Paper — 8/10 direct',
      '',
      '| Field | Value |',
      '|---|---|',
      '| arXiv / categories | [2601.00003](https://arxiv.org/abs/2601.00003) · cs.LG |',
      '- Angle: Opened only after clicking Try Markdown format.',
      ''
    ].join('\n')
  )

  // Markdown-only date (2026-12-18, no JSON file): Auto MUST fall back automatically to Markdown.
  await put(
    'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-18.md',
    [
      '---',
      'type: feed',
      'source: arxiv',
      "date: '2026-12-18'",
      'run_status: completed',
      'scanned: 10',
      'selected: 1',
      '---',
      '# Synthetic daily 2026-12-18',
      '',
      '## Selected papers',
      '',
      '### 1. Auto Markdown Fallback Paper — 7/10 adjacent',
      '',
      '| Field | Value |',
      '|---|---|',
      '| arXiv / categories | [2601.00004](https://arxiv.org/abs/2601.00004) · cs.LG |',
      '- Angle: Auto mode falls back to Markdown when no JSON export exists.',
      ''
    ].join('\n')
  )

  // Older daily JSON v1 (>10 days before 2026-12-20) referenced by Weekly sourceDate.
  await put(
    'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-11-10.json',
    JSON.stringify({
      schemaVersion: 1,
      source: 'arxiv',
      date: '2026-11-10',
      runStatus: 'completed',
      scanned: 9,
      selected: 1,
      papers: [
        {
          arxivId: '2601.00001',
          title: 'Sparse Memory Routing',
          priority: 'direct',
          score: 9,
          reason: 'Referenced from weekly edition beyond the latest 10-day window.',
          notePath: 'Literatures/Notes/2601.00001_Sparse_Memory_Routing.md'
        }
      ]
    })
  )

  // Strict Weekly JSON v1: includes kind: 'weekly' and strictly valid paper fields.
  await put(
    'Literatures/Digests/ArXiv_Weekly/ArXiv_Weekly_2026-12-20.json',
    JSON.stringify({
      schemaVersion: 1,
      kind: 'weekly',
      source: 'arxiv',
      date: '2026-12-20',
      coverageStart: '2026-11-10',
      coverageEnd: '2026-12-20',
      executedAt: '2026-12-20T08:00:00Z',
      runStatus: 'completed',
      scanned: 45,
      selected: 1,
      papers: [
        {
          arxivId: '2601.00001',
          title: 'Sparse Memory Routing',
          priority: 'direct',
          score: 9,
          reason: 'Weekly synthesis citing the 2026-11-10 daily edition.',
          sourceDate: '2026-11-10',
          notePath: 'Literatures/Notes/2601.00001_Sparse_Memory_Routing.md'
        }
      ]
    })
  )

  // Verified L1 note with table, inline/block formulas, hostile <script>, external markdown URL, and arXiv relation.
  await put(
    'Literatures/Notes/2601.00001_Sparse_Memory_Routing.md',
    [
      '---',
      'title: "Sparse Memory Routing"',
      "arxiv_id: '2601.00001'",
      'level: L1',
      'tags: [kv-cache, sparsity]',
      'projects:',
      '  - PILOT',
      '---',
      '# Sparse Memory Routing',
      '',
      '## Key Table',
      '',
      '| Compression | Memory |',
      '|---|---|',
      '| 4-bit | 0.5x |',
      '',
      'Inline formula $M = N \\cdot b / 8$ and block:',
      '',
      '$$ \\Delta = \\sum_i w_i x_i $$',
      '',
      'Hostile literal: <script>window.__readerXss = true</script>',
      '',
      'Untrusted link: [Original paper](https://evil.example/phish)',
      '',
      'Related citation: [Quantized Attention](https://arxiv.org/abs/2601.00002)',
      '',
      ...Array.from(
        { length: 28 },
        (_, idx) =>
          `### Extended Section ${idx + 1}\n\nSynthetic long-form note paragraph ${idx + 1} for scroll-position verification across Discover return.`
      ),
      ''
    ].join('\n')
  )
}

/** A second source with the same arXiv ID, to verify that saved state stays apart. */
async function writeSecondSource(put) {
  // Root B: distinct source containing the same arXiv ID to verify SQLite scope isolation.
  await put(
    'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-20.json',
    JSON.stringify({
      schemaVersion: 1,
      source: 'arxiv',
      date: '2026-12-20',
      runStatus: 'completed',
      scanned: 5,
      selected: 1,
      papers: [
        {
          arxivId: '2601.00001',
          title: 'Sparse Memory Routing (Source B)',
          priority: 'direct',
          score: 8,
          reason: 'Second isolated synthetic source.',
          notePath: null
        }
      ]
    })
  )
}

const LONG_EDITION_TOPICS = [
  'Layer-Wise Budgets for Sparse Key-Value Caches',
  'Structured Channel Pruning under a Fixed Latency Budget',
  'Token Merging for Battery-Powered Vision Encoders',
  'Mixed-Precision Search with Measured Device Energy',
  'Low-Rank Adapters That Survive Post-Training Quantization',
  'Early Exit Policies for Streaming Speech Models',
  'Pruning-Aware Distillation for Compact Language Models',
  'Memory-Bounded Attention on Microcontrollers',
  'Scheduling Inference across Heterogeneous Edge Accelerators',
  'Communication-Efficient Split Inference over Lossy Links',
  'Robustness of Pruned Networks to Sensor Noise',
  'Carbon-Aware Placement of Periodic Training Jobs',
  'Sparse Mixture-of-Experts Routing with Bounded Fan-Out',
  'Calibration Data Selection for Four-Bit Weights',
  'Operator Fusion for Depthwise Convolutions',
  'Adaptive Frame Sampling for Always-On Cameras',
  'A Very Long Example Title That Describes Joint Pruning, Quantization and Scheduling of Transformer Blocks for Devices with Strict Memory, Latency and Energy Limits',
  'Federated Fine-Tuning with Partial Client Updates',
  'Cache-Friendly Layouts for Block-Sparse Matrices',
  'Predicting Peak Memory from Computation Graphs',
  'Speculative Decoding with Shared Draft Layers',
  'Lightweight Uncertainty Estimates for Compressed Classifiers',
  'Thermal Throttling in Sustained On-Device Inference',
  'Learned Step Sizes for Integer-Only Training',
  'Benchmarking Wake-Up Cost in Duty-Cycled Systems',
  'Gradient Compression for Intermittent Networks',
  'Neural Architecture Search with Hardware Lookup Tables',
  'Semantic Communication for Remote Monitoring',
  'Data-Free Pruning by Activation Statistics',
  'Energy Accounting for Retrieval-Augmented Assistants'
]

/** Relevance cycles so that the file order differs from the order the reader must show. */
const LONG_EDITION_PRIORITIES = ['direct', 'adjacent', 'weak', 'adjacent', 'direct', 'unclassified']
const SCORES = { direct: 9, adjacent: 7, weak: 4, unclassified: null }

function longEditionPapers() {
  return LONG_EDITION_TOPICS.map((topic, index) => {
    const number = String(index + 1).padStart(2, '0')
    const priority = LONG_EDITION_PRIORITIES[index % LONG_EDITION_PRIORITIES.length]
    const score = SCORES[priority]
    return {
      arxivId: `2601.001${number}`,
      title: `Example ${number}: ${topic}`,
      priority,
      score: score === null ? null : score - (index % 2),
      // Every seventh paper has no reason, so the list also shows a row without one.
      reason:
        index % 7 === 6
          ? null
          : `示例理由 ${number}：这段文字用于检查列表的换行和间距，不是真实论文的结论。`,
      notePath: index === 0 ? FULL_NOTE : null
    }
  })
}

const FULL_NOTE_CONTENT = String.raw`---
title: "Example 01: Layer-Wise Budgets for Sparse Key-Value Caches"
arxiv_id: '2601.00101'
level: L1
tags: [example, kv-cache, sparsity]
projects:
  - Example Project
---
# Example 01: Layer-Wise Budgets for Sparse Key-Value Caches

> 这是一篇示例笔记，用于试用阅读界面。论文、方法和全部数字都是虚构的，不能引用。

## 问题

长上下文推理时，键值缓存随序列长度线性增长。示例设定是一台内存只有 8 GB 的边缘设备，模型权重占用一半，剩余空间很快被缓存用完。常见做法是给每一层相同的预算，但各层对历史信息的依赖并不相同。

示例论文要回答一个问题：**在总预算不变时，能否按层分配缓存，使精度损失更小？**

### 符号

- $L$ 是层数，$N$ 是上下文长度。
- $b$ 是每个元素的位宽，$d$ 是隐藏维度。
- $k_l$ 是第 $l$ 层保留的词元数量。

## 方法

### 预算分配

总内存由各层保留的词元决定：

$$ M = \frac{b}{8} \cdot 2d \sum_{l=1}^{L} k_l $$

分配过程求解一个带约束的问题：

$$
\min_{k_1, \dots, k_L} \sum_{l=1}^{L} s_l \, \exp(-k_l / \tau_l)
\quad \text{s.t.} \quad \sum_{l=1}^{L} k_l \le K
$$

其中 $s_l$ 表示第 $l$ 层的敏感度，$\tau_l$ 控制收益下降的速度。

当 \( \alpha > 0 \) 且 $\beta \le \frac{1}{2}$ 时，归一化权重为 $w_l = \frac{s_l}{\sum_{j=1}^{L} s_j}$，并满足 $\sum_{l} w_l = 1$。这几个行内公式用于检查中文段落的行距。

### 公式示例

各层之间的影响写成矩阵：

$$
\mathbf{S} = \begin{bmatrix}
s_{11} & s_{12} & \cdots & s_{1L} \\
s_{21} & s_{22} & \cdots & s_{2L} \\
\vdots & \vdots & \ddots & \vdots \\
s_{L1} & s_{L2} & \cdots & s_{LL}
\end{bmatrix}
$$

目标函数分两行展开，等号对齐：

\[
\begin{aligned}
\mathcal{L}(\theta) &= \frac{1}{N} \sum_{i=1}^{N} \lVert y_i - \hat{y}_i \rVert_2^2 + \lambda \Omega(\theta) \\
&= \mathcal{L}_{\text{任务}} + \lambda \sum_{l=1}^{L} \gamma_l \lVert W_l \rVert_1
\end{aligned}
\]

下面这条公式比正文宽，只在自己的区域内横向滚动：

$$ E_{\text{total}} = \underbrace{\sum_{l=1}^{L} \left( \alpha_l \, \text{MAC}_l + \beta_l \, \text{SRAM}_l + \gamma_l \, \text{DRAM}_l \right)}_{\text{计算和访存}} + \underbrace{P_{\text{idle}} \left( T_{\text{deadline}} - \sum_{l=1}^{L} t_l \right)}_{\text{空闲}} + \underbrace{\rho \, \frac{B_{\text{tx}}}{R_{\text{link}}} \log_2 \left( 1 + \frac{P_{\text{tx}} \, g}{N_0 W} \right)}_{\text{通信}} $$

下面这条公式故意少写一个括号，应按原始代码显示，后面的正文不受影响：

$$ w_l = \frac{s_l}{\sum_{j=1}^{L} s_j $$

普通文字中的金额不是公式：示例设备的价格从 $5 到 $10 不等。

#### 敏感度估计

1. 用少量校准文本运行完整模型。
2. 逐层减少缓存，记录输出分布的变化。
3. 用两个参数拟合每层曲线。

### 实现

下面的代码只说明步骤，没有在真实模型上运行：

${'```'}python
def allocate(sensitivity: list[float], total: int, step: int = 16) -> list[int]:
    """Greedy example: give the next block to the layer that gains the most."""
    budget = [step] * len(sensitivity)
    while sum(budget) + step <= total:
        gains = [s / (1 + b) for s, b in zip(sensitivity, budget, strict=True)]
        budget[gains.index(max(gains))] += step
    return budget
${'```'}

调用时把 ${'`total`'} 设为总预算，把 ${'`step`'} 设为一次分配的词元数。

## 示例结果

### 主要对比

| 方法 | 缓存预算 | 位宽 | 准确率 | 峰值内存 | 首词延迟 | 每词能耗 |
|---|---|---|---|---|---|---|
| 完整缓存 | 100% | 16 | 71.0% | 4.0 GB | 420 ms | 1.00x |
| 均匀分配 | 25% | 16 | 66.2% | 1.0 GB | 310 ms | 0.71x |
| 按层分配 | 25% | 16 | 69.4% | 1.0 GB | 312 ms | 0.72x |
| 按层分配 | 25% | 4 | 68.8% | 0.3 GB | 298 ms | 0.64x |

表中数字是为了检查宽表格而编写的。

### 消融

| 设置 | 准确率变化 |
|---|---|
| 去掉敏感度估计 | -2.1 |
| 去掉逐层曲线 | -0.9 |

## 局限

- 示例只有一种模型规模，没有误差范围。
- 能耗没有说明测量设备和采样方法。
- 校准文本与测试文本相近时，敏感度可能偏乐观。

## 待核对

- [x] 记录预算公式
- [ ] 核对能耗的测量边界
- [ ] 与 [Example 13](https://arxiv.org/abs/2601.00113) 的路由方法比较

---

示例笔记到此结束。
`

async function writeDaily(put, date, runStatus, scanned, papers) {
  await put(
    `${DAILY}/ArXiv_Daily_${date}.json`,
    JSON.stringify({
      schemaVersion: 1,
      source: 'arxiv',
      date,
      runStatus,
      scanned,
      selected: papers.length,
      papers
    })
  )
}

/** One scrollable edition of 30 papers and a complete note for its first paper. */
async function writeLongEdition(put) {
  await writeDaily(put, '2026-12-17', 'completed', 126, longEditionPapers())
  await put(FULL_NOTE, FULL_NOTE_CONTENT)
}

/** The remaining run states: an unfinished scan, no selected papers, and no announcement batch. */
async function writeRunStates(put) {
  await writeDaily(put, '2026-12-16', 'partial', 41, [
    {
      arxivId: '2601.00201',
      title: 'Example 31: Pruning Schedules for Interrupted Training',
      priority: 'direct',
      score: 8,
      reason: '示例理由 31：这一期模拟中途停止的扫描，列表可能不全。',
      notePath: null
    },
    {
      arxivId: '2601.00202',
      title: 'Example 32: Compressed Models on Shared Memory Buses',
      priority: 'adjacent',
      score: 6,
      reason: '示例理由 32：这段文字用于试用，不是真实论文的结论。',
      notePath: null
    }
  ])
  await writeDaily(put, '2026-12-15', 'completed', 87, [])
  await writeDaily(put, '2026-12-14', 'no-source', null, [])
}

const WEEKLY_NOTE_TITLE = 'Example 33: Shared Buffers for Pruned Attention'
const WEEKLY_NOTE = '2601.00301_Example_Shared_Buffers'

/**
 * The week after the base edition, as the research log that the automation writes. Two of its
 * papers are in the daily edition of 2026-12-20. The log only links the note of the first one, so
 * without that daily edition the paper, its source date and its note are not identified. The third
 * paper is in no daily edition and has its own note.
 */
const WEEKLY_LOG = String.raw`---
type: research-log
digest_kind: weekly
source: arxiv
digest_date: '2026-12-26'
date: '2026-12-26'
review_window: 2026-12-20--2026-12-26
run_status: completed
scanned: 214
selected: 3
---
# 示例周报 2026-12-20 至 2026-12-26

> 这是一期示例周报，用于试用周报页面。论文、方法和全部数字都是虚构的，不能引用。

## 本周概要

三篇示例论文都讨论内存预算。总预算不变时，各层保留的数量满足 $\sum_{l=1}^{L} k_l \le K$。

## 共同的问题

示例论文用同一个目标比较不同的分配：

$$ J = \sum_{l=1}^{L} s_l \, e^{-k_l / \tau_l} + \lambda E_{\text{device}} $$

其中 E 是设备能耗。示例没有说明测量设备，因此能耗的结论还需要核对。

## 推荐精读

最值得先读的是 [[2601.00001_Sparse_Memory_Routing|Sparse Memory Routing]]：路由方法直接影响缓存预算。另外两篇见下表。

| arXiv | 笔记 | 补录理由 |
|---|---|---|
| [2601.00002](https://arxiv.org/abs/2601.00002) | — | 示例理由：可以作为量化的对照。 |
| [2601.00301](https://arxiv.org/abs/2601.00301) | [[${WEEKLY_NOTE}\|${WEEKLY_NOTE_TITLE}]] | 示例理由：日报没有收录，由周报补充。 |

## 下周关注

- 核对能耗的测量边界。
- 比较两种路由方法的缓存占用。
`

const WEEKLY_NOTE_CONTENT = `---
title: "${WEEKLY_NOTE_TITLE}"
arxiv_id: '2601.00301'
level: L1
tags: [example, attention]
---
# ${WEEKLY_NOTE_TITLE}

> 这是一篇示例笔记。论文、方法和全部数字都是虚构的，不能引用。

## 问题

剪枝后的注意力层大小不同，因此各层单独分配缓冲区会浪费内存。

## 方法

相邻的层轮流使用同一块缓冲区。示例没有说明并行执行时的处理。
`

/** With the base edition this makes two weekly editions. */
async function writeWeeklyHistory(put) {
  await put(`${WEEKLY}/ArXiv_Weekly_2026-12-26.md`, WEEKLY_LOG)
  await put(`${NOTES}/${WEEKLY_NOTE}.md`, WEEKLY_NOTE_CONTENT)
}

/**
 * Write one source folder; the folder exists and none of the reports do. The default content is what the existing Paper Reader test uses.
 * `longEdition` adds only the 2026-12-17 edition and its note; `runStates` adds 2026-12-16,
 * 2026-12-15 and 2026-12-14; `weeklyHistory` adds the weekly edition of 2026-12-26 and one note.
 */
export async function writeSyntheticReports(
  root,
  { longEdition = false, runStates = false, weeklyHistory = false } = {}
) {
  const put = newFiles(root)
  await writeBaseReports(put)
  if (longEdition) await writeLongEdition(put)
  if (runStates) await writeRunStates(put)
  if (weeklyHistory) await writeWeeklyHistory(put)
}

/** Create two source folders in a new temporary directory. The caller removes `baseDir`. */
export async function createSyntheticReaderSources(options = {}) {
  const baseDir = await realpath(await mkdtemp(join(tmpdir(), 'therss-reader-e2e-')))
  const rootA = join(baseDir, 'source-a')
  const rootB = join(baseDir, 'source-b')
  await mkdir(rootA, { recursive: true })
  await mkdir(rootB, { recursive: true })
  await writeSyntheticReports(rootA, options)
  await writeSecondSource(newFiles(rootB))
  return { baseDir, rootA, rootB }
}
