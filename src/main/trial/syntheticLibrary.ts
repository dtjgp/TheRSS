import { lstatSync, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import { hashAnalysisSource } from '../../core/analysis/sourceSnapshot'
import type { ResearchRepository } from '../../core/storage/researchRepository'
import type { DiscoveryItem, DiscoveryItemKind, DiscoverySource } from '../../shared/discovery'
import { TRIAL_LIBRARY } from './libraryFacts'
import { TRIAL_ANALYSIS } from './syntheticResults'

/**
 * The first library of a trial, written into the old tables, so that the trial runs the real
 * backup and migration. Every title, person, note and number is invented. An identifier only has
 * a valid shape; it may belong to a real paper that has nothing to do with the text here.
 * Contract: M3_CONTRACT.md, section 11.
 */
const GENERATED = { paper: 83, repository: 25, article: 20, model: 15 } as const
const SOURCES: Record<keyof typeof GENERATED, DiscoverySource> = {
  paper: 'arxiv',
  repository: 'github',
  article: 'folo:302',
  model: 'folo:64'
}
const TOPICS = [
  'Sparse Attention',
  'Channel Pruning',
  'Split Inference',
  'Weight Quantization',
  'Early Exit',
  'Token Merging',
  'Cache Budgets',
  'Federated Tuning',
  'Energy Accounting',
  'Draft Models',
  'Low-Rank Adapters'
]
const PLACES = [
  'Small Devices',
  'Battery-Powered Cameras',
  'Lossy Links',
  'Mixed Accelerators',
  'Long Contexts',
  'Streaming Speech',
  'Intermittent Power'
]
const OTHER_SCOPE = 'src_trial_other_report_folder'

interface Entry {
  readonly id: string
  readonly source: DiscoverySource
  readonly kind: DiscoveryItemKind
  readonly externalId: string
  readonly title: string
  readonly summary: string
  readonly url: string
  readonly triage: 'viewed' | 'saved' | 'dismissed'
  readonly at: string
}

const time = (day: number, minute = 0): string =>
  new Date(Date.UTC(2026, 10, 1 + day, 9, minute)).toISOString()

const paper = (
  externalId: string,
  title: string,
  triage: Entry['triage'],
  at: string,
  summary = `Synthetic abstract: ${title}.`
): Entry => ({
  id: `arxiv:${externalId}`,
  source: 'arxiv',
  kind: 'paper',
  externalId,
  title: `【模拟】${title}`,
  summary,
  url: `https://arxiv.org/abs/${externalId}`,
  triage,
  at
})

/** The kinds alternate, so that every page of the library has all of them. */
function generatedEntries(): Entry[] {
  const left: Record<string, number> = { ...GENERATED }
  const kinds = Object.keys(GENERATED) as (keyof typeof GENERATED)[]
  const order: (keyof typeof GENERATED)[] = []
  while (kinds.some((kind) => (left[kind] ?? 0) > 0))
    for (const kind of [...kinds, 'paper', 'paper'] as const)
      if ((left[kind] ?? 0) > 0) {
        order.push(kind)
        left[kind] = (left[kind] ?? 0) - 1
      }
  return order.map((kind, index): Entry => {
    const number = String(index + 1).padStart(3, '0')
    const title = `${TOPICS[index % TOPICS.length]} for ${PLACES[index % PLACES.length]} ${number}`
    const at =
      index < TRIAL_LIBRARY.sameTimeCount ? TRIAL_LIBRARY.sameTime : time(index % 28, index)
    if (kind === 'paper') return paper(`2602.00${number}v1`, title, 'saved', at)
    const source = SOURCES[kind]
    const externalId =
      kind === 'repository' ? `trial-example/library-${number}` : `trial-library-${number}`
    return {
      id: `${source}:${kind === 'repository' ? '' : `${kind}:`}${externalId}`,
      source,
      kind,
      externalId,
      title: `【模拟】${kind === 'repository' ? externalId : title}`,
      summary: `Synthetic ${kind} about ${title}.`,
      url:
        kind === 'repository'
          ? `https://github.com/${externalId}`
          : `https://trial.example/${externalId}`,
      triage: 'saved',
      at
    }
  })
}

const SPECIAL: readonly Entry[] = [
  paper(
    `${TRIAL_LIBRARY.versions}v1`,
    'Two Versions of One Paper',
    'saved',
    time(48),
    'Synthetic abstract of version 1: a fixed budget for each layer.'
  ),
  paper(
    `${TRIAL_LIBRARY.versions}v2`,
    'Two Versions of One Paper',
    'viewed',
    time(50),
    'Synthetic abstract of version 2: a learned budget for each layer.'
  ),
  paper(
    `${TRIAL_LIBRARY.dismissedAndSaved}v1`,
    'Dismissed in Discover, Saved in the Reader',
    'dismissed',
    time(47)
  ),
  paper(`${TRIAL_LIBRARY.notes}v1`, 'A Paper with Many Notes', 'saved', time(46)),
  ...TRIAL_LIBRARY.otherFolder.map((id, index) =>
    paper(`${id}v1`, `Saved from Another Report Folder ${index + 1}`, 'viewed', time(45, index))
  ),
  // Not in the 150: these are only in the list of dismissed works.
  paper('2602.09021v1', 'A Dismissed Paper', 'dismissed', time(44)),
  paper('2602.09022v1', 'Another Dismissed Paper', 'dismissed', time(43))
]

/** The scope of the folder, as the reader builds it. */
export function reportScope(vault: string): string {
  const { dev, ino } = lstatSync(vault, { bigint: true })
  const name = `${realpathSync(vault)}\0${dev}:${ino}`
  return `src_${createHash('sha256').update(name).digest('hex').slice(0, 32)}`
}

const note = (index: number): string => `【模拟】摘记 ${index}：这条文字只用来检查显示。`
const notes = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, index) => note(from + index))

export function writeTrialLibrary(
  repository: ResearchRepository,
  database: Database.Database,
  scope: string
): void {
  const addItem = database.prepare(
    `INSERT INTO discovery_item(
       id, source, item_kind, external_id, title, summary, url, published_at, updated_at,
       authors_json, categories_json, topics_json, language, stars, score, excluded, reasons_json,
       in_daily_inbox, triage_state, triage_updated_at, first_seen_at, last_seen_at
     ) VALUES (@id, @source, @kind, @externalId, @title, @summary, @url, @published, @published,
               '["Ada Example","Bo Example"]', '[]', '[]', NULL, NULL, 5, 0,
               '["edge intelligence"]', 0, @triage, @at, @published, @published)`
  )
  for (const entry of [...SPECIAL, ...generatedEntries()])
    addItem.run({ ...entry, published: '2026-10-30T00:00:00.000Z' })

  const {
    versions,
    untitled,
    dismissedAndSaved,
    notes: noted,
    otherFolder,
    project
  } = TRIAL_LIBRARY
  const analyzed = repository.getDiscoveryItem(`arxiv:${versions}v1`)
  if (!analyzed) throw new Error('The analyzed paper of the trial is missing')
  repository.saveAnalysis(
    {
      id: 'trial-analysis-v1',
      itemId: analyzed.id,
      providerId: 'local-agent:codex',
      providerName: '模拟 Codex CLI',
      model: '模拟模型',
      promptVersion: 'trial-v1',
      sourceHash: hashAnalysisSource(analyzed),
      content: TRIAL_ANALYSIS,
      createdAt: time(49)
    },
    { inputTokens: null, outputTokens: null }
  )

  const addState = database.prepare(
    `INSERT INTO reader_paper_state(
       scope, arxiv_id, bookmarked, is_read, projects_json, notes_json, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
  const state = (
    folder: string,
    id: string,
    { saved = true, read = false, projects = [] as string[], texts = [] as string[] },
    at: string
  ) =>
    addState.run(
      folder,
      id,
      Number(saved),
      Number(read),
      JSON.stringify(projects),
      JSON.stringify(texts),
      at
    )
  state(
    scope,
    versions,
    { read: true, projects: [project], texts: ['【模拟】在 Reader 中写的摘记。'] },
    time(49, 30)
  )
  state(scope, untitled, {}, time(51))
  state(scope, dismissedAndSaved, {}, time(47, 30))
  state(scope, noted, { read: true, projects: [project], texts: notes(1, 15) }, time(46, 30))
  state(OTHER_SCOPE, noted, { saved: false, texts: notes(12, 23) }, time(46, 40))
  for (const [index, id] of otherFolder.entries())
    state(
      OTHER_SCOPE,
      id,
      { read: index === 0, projects: index < 2 ? [project] : [] },
      time(45, 30 + index)
    )
}

/** The answer of the simulated arXiv for any identifier. */
export function trialPaper(arxivId: string): DiscoveryItem {
  return {
    id: `arxiv:${arxivId}v1`,
    source: 'arxiv',
    kind: 'paper',
    externalId: `${arxivId}v1`,
    title: `【模拟】Looked-Up Paper ${arxivId}`,
    summary: 'Synthetic abstract from the simulated lookup. It is not the text of a real paper.',
    url: `https://arxiv.org/abs/${arxivId}v1`,
    publishedAt: '2026-10-30T00:00:00.000Z',
    updatedAt: '2026-10-30T00:00:00.000Z',
    authors: ['Ada Example', 'Bo Example'],
    categories: ['cs.LG'],
    topics: [],
    language: null,
    stars: null,
    metrics: {}
  }
}
