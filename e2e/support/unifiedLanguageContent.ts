import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { FILE_PATH, FOLDER_PATH, type Language, type OwnTexts } from './unifiedLanguage'

/**
 * Synthetic content of one language only, so that every text of the other one comes from the
 * interface. The files replace those of `createSyntheticReaderSources` in a folder of one test.
 */
export const CONTENT = {
  en: {
    first: 'Sparse Memory Routing',
    second: 'Quantized Attention',
    week: 'Weekly example',
    reason: 'A synthetic reason for this list.',
    project: 'Edge project',
    tag: 'sparsity',
    heading: 'Method',
    text: 'A synthetic paragraph of the note.',
    note: 'An own note',
    changed: 'The same note, changed elsewhere',
    edited: 'The same note, edited here',
    question: 'structured pruning',
    summary: 'Synthetic abstract about edge intelligence.',
    author: 'Ada Example',
    analysis: '## Research fit\n\nA synthetic analysis.\n\n- One point.'
  },
  zh: {
    first: '稀疏记忆路由',
    second: '量化注意力',
    week: '周报示例论文',
    reason: '用于检查列表的示例理由。',
    project: '边缘推理项目',
    tag: '稀疏',
    heading: '方法',
    text: '笔记中的一段示例文字。',
    note: '自己的摘记',
    changed: '在别处改写的同一条摘记',
    edited: '在这里改写的同一条摘记',
    question: '结构化剪枝',
    summary: '关于边缘智能的示例摘要。',
    author: '示例作者',
    analysis: '## 研究相关性\n\n一段示例分析。\n\n- 一个要点。'
  }
} as const satisfies Record<Language, Record<string, string>>

const DAILY = 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_'
const WEEKLY = 'Literatures/Digests/ArXiv_Weekly/ArXiv_Weekly_'
const NOTE = 'Literatures/Notes/2601.00001_Sparse_Memory_Routing.md'

/** Daily: 12-20 with papers, 12-19 broken, 12-17 nothing, 12-16 no source, 12-15 partial. */
export async function writeReports(root: string, language: Language): Promise<void> {
  const words = CONTENT[language]
  const paper = (arxivId: string, title: string, extra: object = {}) => ({
    ...{ arxivId, title, priority: 'direct', score: 9, reason: words.reason, notePath: null },
    ...extra
  })
  const first = paper('2601.00001', words.first, { notePath: NOTE })
  const second = paper('2601.00002', words.second, { priority: 'adjacent', score: 7 })
  const daily = (date: string, papers: readonly object[], runStatus = 'completed') =>
    writeFile(
      join(root, `${DAILY}${date}.json`),
      JSON.stringify({
        ...{ schemaVersion: 1, source: 'arxiv', date, runStatus },
        ...{ scanned: 18, selected: papers.length, papers }
      })
    )
  const weekly = (date: string, start: string, papers: readonly object[], runStatus: string) =>
    writeFile(
      join(root, `${WEEKLY}${date}.json`),
      JSON.stringify({
        ...{ schemaVersion: 1, kind: 'weekly', source: 'arxiv', date, runStatus },
        ...{ coverageStart: start, coverageEnd: date, executedAt: '2026-12-26T08:00:00Z' },
        ...{ scanned: 45, selected: papers.length, papers }
      })
    )
  await daily('2026-12-20', [first, second])
  await daily('2026-12-17', [])
  await daily('2026-12-16', [], 'no-source')
  await daily('2026-12-15', [first], 'partial')
  await weekly(
    '2026-12-26',
    '2026-12-20',
    [
      { ...paper('2601.00101', words.week), sourceDate: '2026-12-17' },
      { ...second, sourceDate: null }
    ],
    'completed'
  )
  await weekly('2026-12-20', '2026-12-14', [{ ...first, sourceDate: null }], 'partial')
  await weekly('2026-12-13', '2026-12-07', [], 'completed')
  await weekly('2026-12-06', '2026-11-30', [], 'no-source')
  await writeFile(join(root, `${WEEKLY}2026-11-29.json`), '{broken')
  await writeFile(
    join(root, NOTE),
    [
      '---',
      `title: "${words.first}"`,
      "arxiv_id: '2601.00001'",
      `tags: [${words.tag}]`,
      'projects:',
      `  - ${words.project}`,
      '---',
      `# ${words.first}`,
      '',
      `## ${words.heading}`,
      '',
      words.text,
      '',
      `[${words.second}](https://arxiv.org/abs/2601.00002)`,
      ''
    ].join('\n')
  )
}

/** One result of a simulated search. The term is one of the fixed plan, which is always Latin. */
export const resultOf = (language: Language, number: string, title: string, source = 'arxiv') => ({
  id: source === 'arxiv' ? `arxiv:${number}` : `github:${number}`,
  source,
  kind: source === 'arxiv' ? 'paper' : 'repository',
  externalId: number,
  title,
  summary: `${CONTENT[language].summary} edge intelligence`,
  url: source === 'arxiv' ? `https://arxiv.org/abs/${number}` : `https://github.com/${number}`,
  publishedAt: '2026-12-18T00:00:00.000Z',
  updatedAt: '2026-12-18T00:00:00.000Z',
  authors: [CONTENT[language].author],
  categories: ['cs.LG'],
  topics: [],
  language: null,
  stars: source === 'arxiv' ? null : 12,
  metrics: {}
})

/**
 * The names and sentences of the trial, which are always Chinese. `src/windowLanguageScan.test.ts`
 * compares them with the services of the trial.
 */
export const TRIAL = {
  service: '模拟模型服务',
  model: '模拟模型',
  codex: '模拟 Codex CLI',
  claude: '模拟 Claude Code',
  summary: '【模拟】固定的检索计划，不随问题改变。',
  rationale: '【模拟】计划和结果都是固定的模拟数据。',
  routing: '【模拟】固定的归类理由，没有读取论文。',
  sourceError: '模拟的失败：GitHub 第一次总是失败，重试会成功。'
}
/** The day of the run, in the way of a line of the analyses. */
const TODAY = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const HASH = /^[0-9a-f]{64}$/u
const PREVIEW_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u

/** What a trial shows in the other language, each text at its place. */
export const TRIAL_OWN: Readonly<Record<Language, readonly OwnTexts[]>> = {
  en: [
    { at: '.tr-menu [role="menuitemradio"] span', is: [TRIAL.service, TRIAL.codex, TRIAL.claude] },
    { at: '.tr-analysis-start option', is: [TRIAL.service, TRIAL.codex, TRIAL.claude] },
    { at: '.tr-ask .tr-chip-text', is: [`Plan: ${TRIAL.service}`] },
    {
      at: '.tr-menu [role="menuitemradio"] small, .tr-analysis-state p',
      is: [`Uses your service: ${TRIAL.service}, ${TRIAL.model}`]
    },
    {
      at: '.tr-analysis-line button',
      is: [`Initial paper assessment · v1 · ${TODAY} · ${TRIAL.service}`]
    },
    {
      at: '.tr-search-details dd',
      is: [TRIAL.summary, TRIAL.rationale, TRIAL.model, `Model service (${TRIAL.service})`]
    },
    { at: '.tr-search-details dd small', is: [TRIAL.sourceError] },
    { at: '.tr-wiki-facts dd', is: [TRIAL.routing] }
  ],
  // The plan is fixed, so its terms are always Latin.
  zh: [
    {
      at: '.tr-menu [role="menuitemradio"] span, .tr-analysis-start option',
      is: [TRIAL.codex]
    },
    {
      at: '.tr-search-details dd',
      is: [
        ...['edge intelligence', 'edge intelligence、sparse memory routing', 'edge-intelligence'],
        ...['cs.LG', 'Python', 'semantic-discover-v3', HASH]
      ]
    },
    {
      at: '.tr-row-reason',
      is: [
        /^摘要包含“edge intelligence”，arXiv 分类 cs\.LG，检索前 \d+ 天发布(?:，12 个 GitHub 星标)?$/u
      ]
    },
    { at: '.tr-reading li', is: ['摘要包含“edge intelligence”', 'arXiv 分类 cs.LG'] },
    { at: '.tr-reading .tr-formula-text', is: [`${CONTENT.zh.summary} edge intelligence`] },
    { at: '.tr-wiki-facts dd', is: ['L2', 'log.md', HASH, PREVIEW_ID, FILE_PATH] },
    { at: '.tr-path', is: [FOLDER_PATH] }
  ]
}

/** A newer edition with two digits in every filter, as a usual day has them. */
export async function addManyPapers(root: string): Promise<void> {
  const papers = Array.from({ length: 24 }, (_, index) => ({
    arxivId: `2601.002${String(index + 1).padStart(2, '0')}`,
    title: `Paper ${String(index + 1).padStart(2, '0')}`,
    priority: index % 2 ? 'adjacent' : 'direct',
    score: 8,
    reason: 'A synthetic reason.',
    notePath: null
  }))
  await writeFile(
    join(root, 'Literatures/Digests/ArXiv_Daily/ArXiv_Daily_2026-12-21.json'),
    JSON.stringify({
      ...{ schemaVersion: 1, source: 'arxiv', date: '2026-12-21', runStatus: 'completed' },
      ...{ scanned: 60, selected: papers.length, papers }
    })
  )
}
