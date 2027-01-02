import type { DiscoverSource } from '../../shared/discover'
import type { DiscoveryItem } from '../../shared/discovery'
import { sourceDisplayName } from '../../shared/sourceIdentity'

/**
 * Fixed Discover results of the trial. Every title, person and number is invented. An identifier
 * only has a valid shape; it may belong to a real paper that has nothing to do with the text here.
 */

/** Matches a term of the fixed plan, so that no result is dropped as unrelated. */
const TERM = 'edge intelligence'

const BASE = {
  updatedAt: '2026-12-18T00:00:00.000Z',
  publishedAt: '2026-12-18T00:00:00.000Z',
  authors: [],
  categories: [],
  topics: [],
  language: null,
  stars: null,
  metrics: {}
} as const

function paper(externalId: string, title: string, summary: string, author: string): DiscoveryItem {
  return {
    ...BASE,
    id: `arxiv:${externalId}`,
    source: 'arxiv',
    kind: 'paper',
    externalId,
    title: `【模拟】${title}`,
    summary: `${summary} Synthetic abstract about ${TERM}.`,
    url: `https://arxiv.org/abs/${externalId}`,
    authors: [author, 'Bo Example'],
    categories: ['cs.LG']
  }
}

function repository(name: string, summary: string, stars: number): DiscoveryItem {
  return {
    ...BASE,
    id: `github:trial-example/${name}`,
    source: 'github',
    kind: 'repository',
    externalId: `trial-example/${name}`,
    title: `【模拟】trial-example/${name}`,
    summary: `${summary} Synthetic repository about ${TERM}.`,
    url: `https://github.com/trial-example/${name}`,
    topics: ['edge-intelligence'],
    language: 'Python',
    stars
  }
}

/** The first paper is "Sparse Memory Routing" of the synthetic daily report of 2026-12-20. */
const PAPERS = [
  paper(
    '2601.00001v2',
    'Sparse Memory Routing',
    'Routes tokens to a small set of memory slots.',
    'Ada Example'
  ),
  paper(
    '2601.00201v1',
    'Layer Budgets for Small Devices',
    'Splits a compute budget over the layers of a network.',
    'Cleo Example'
  ),
  paper(
    '2601.00202v3',
    'Measured Energy of Pruned Networks',
    'Compares the energy use of pruned networks on three boards.',
    'Dev Example'
  )
]
const REPOSITORIES = [
  repository('edge-routing', 'Reference code for routed memory.', 128),
  repository('layer-budgets', 'Tools that split a compute budget.', 42)
]

/** These two sources find nothing, so that this state can be seen too. */
const EMPTY_SOURCES: ReadonlySet<DiscoverSource> = new Set(['folo:77', 'folo:177'])

export function trialResults(source: DiscoverSource): DiscoveryItem[] {
  if (source === 'arxiv') return PAPERS
  if (source === 'github') return REPOSITORIES
  if (EMPTY_SOURCES.has(source)) return []
  const slug = source.replace(':', '-')
  const isModel = source === 'folo:64'
  return [
    {
      ...BASE,
      id: `${source}:${isModel ? 'model' : 'article'}:trial-1`,
      source,
      kind: isModel ? 'model' : 'article',
      externalId: 'trial-1',
      title: `【模拟】${sourceDisplayName(source)}：synthetic item ${slug}`,
      summary: `A synthetic item about ${TERM}.`,
      url: `https://${slug}.example/trial-1`
    }
  ]
}

export const TRIAL_PLAN = JSON.stringify({
  version: 'discover-plan-v1',
  intentSummary: '【模拟】固定的检索计划，不随问题改变。',
  arxiv: {
    categories: ['cs.LG'],
    keywords: [TERM, 'sparse memory routing'],
    excludeKeywords: []
  },
  github: { keywords: [TERM], topics: ['edge-intelligence'], languages: ['Python'] },
  rationale: '【模拟】计划和结果都是固定的模拟数据。'
})

export const TRIAL_ANALYSIS = `【模拟分析】不是对论文的真实评价。

## 要点

这段文字是固定的，只用来检查分析的显示。它没有读取论文，也没有调用模型。

## 方法

- 第一项：模拟的方法说明。
- 第二项：含公式的行 $E = P \\cdot t$。

## 证据和限制

| 项目 | 状态 |
| --- | --- |
| 依据 | 模拟摘要 |
| 结论 | 没有结论 |
`
