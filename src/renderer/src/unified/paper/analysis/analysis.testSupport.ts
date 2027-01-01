import type { TheRSSApi } from '../../../../../shared/api'
import type { AnalysisArtifact, AnalysisArtifactState } from '../../../../../shared/models'
import type { LocalResearchRecord } from '../../../../../shared/localResearch'
import type { AnalysisFreshness } from '../../../../../shared/models'
import { PAPER_L1_ANALYSIS_PROMPT_VERSION } from '../../../../../shared/analysis'
import type { WorkKey, WorkRecord, WorkVersion } from '../../../../../shared/library'
import { arxivKey, itemKey, type FakeLibrary } from '../../app/fakeLibrary.testSupport'
import { FakeMethod } from '../../today/fakeReader.testSupport'
import type { AnalysisTarget } from './analysisRuns'

export const ITEM = 'arxiv:2601.00001'
export const OTHER = 'arxiv:2601.00002'
export const TITLE = 'Sparse Memory Routing'
/** One paper has one text, whatever names it. */
export const ABSTRACT = 'An abstract.'

/** The number of an item as a search has it; that of `ITEM` has a version. */
const numberOf = (itemId: string): string =>
  itemId === ITEM ? '2601.00001v2' : itemId.slice(itemId.indexOf(':') + 1)

export const target = (itemId = ITEM, extra: Partial<AnalysisTarget> = {}): AnalysisTarget => ({
  itemId,
  itemKind: 'paper',
  title: TITLE,
  summary: ABSTRACT,
  externalId: numberOf(itemId),
  sessionId: 'session',
  workKey: keyOf(itemId),
  shows: extra.sessionId === null ? 'stored' : 'search',
  ...extra
})

/** The number of a paper with its version stands in its item. */
export const keyOf = (itemId: string): WorkKey =>
  itemId.startsWith('arxiv:')
    ? arxivKey(itemId.slice('arxiv:'.length).replace(/v\d+$/u, ''))
    : itemKey(itemId)

export const versionOf = (itemId: string, extra: Partial<WorkVersion> = {}): WorkVersion => ({
  itemId,
  source: 'arxiv',
  externalId: itemId.slice('arxiv:'.length),
  title: TITLE,
  authors: ['A. Author'],
  summary: ABSTRACT,
  url: `https://arxiv.org/abs/${itemId.slice('arxiv:'.length)}`,
  publishedAt: '2026-12-17T00:00:00.000Z',
  obtainedAt: new Date(2026, 11, 28, 14, 5).toISOString(),
  about: false,
  saved: false,
  ...extra
})

/** Stored analyses, and the calls that a test can hold back. */
export class FakeAnalyses {
  readonly stored = new Map<string, AnalysisArtifact>()
  readonly freshness = new Map<string, AnalysisFreshness>()
  readonly saved = new Set<string>()
  /** Analyses that the record of the work does not have. */
  readonly hidden = new Set<string>()
  private lastId = 0

  readonly fromSession = new FakeMethod<readonly string[], AnalysisArtifact>(([, itemId, runner]) =>
    this.add(itemId!, { providerId: `local-agent:${runner}` })
  )
  readonly fromItem = new FakeMethod<readonly string[], AnalysisArtifact>(([itemId, runner]) =>
    this.add(itemId!, { providerId: `local-agent:${runner}` })
  )
  readonly read = new FakeMethod<string, AnalysisArtifactState | null>((id) => {
    const artifact = this.stored.get(id)
    const freshness = this.freshness.get(id) ?? 'current'
    return artifact ? { artifact, freshness, currentSourceHash: null } : null
  })
  readonly latest = new FakeMethod<string, AnalysisArtifact | null>(
    (itemId) => this.of(itemId)[0] ?? null
  )
  readonly record = new FakeMethod<string, LocalResearchRecord | null>((itemId) =>
    this.saved.has(itemId)
      ? ({
          kind: 'saved',
          item: { id: itemId, title: TITLE, summary: ABSTRACT }
        } as unknown as LocalResearchRecord)
      : null
  )
  /** What a search returned for an item. */
  readonly result: { externalId?: string; summary: string } = { summary: ABSTRACT }
  /** This result as its search has it. */
  resultOf(itemId: string): object {
    const source = itemId.slice(0, itemId.indexOf(':'))
    return { id: itemId, source, externalId: numberOf(itemId), ...this.result }
  }
  readonly searched = new FakeMethod<string, LocalResearchRecord | null>(
    (itemId) =>
      ({
        ...{ kind: 'discover', itemId },
        snapshot: { items: [this.resultOf(itemId)] }
      }) as unknown as LocalResearchRecord
  )
  readonly api: Partial<TheRSSApi> = {
    analyzeDiscoverResult: (...args) => this.fromSession.invoke(args),
    analyzeItem: (...args) => this.fromItem.invoke(args),
    getAnalysisArtifact: this.read.invoke,
    getLatestAnalysis: this.latest.invoke,
    getLocalResearch: (wanted) =>
      wanted.kind === 'saved'
        ? this.record.invoke(wanted.itemId)
        : wanted.kind === 'discover'
          ? this.searched.invoke(wanted.itemId)
          : Promise.resolve(null)
  }

  /** The library names the analyses of all versions in its record of a work, the newest first. */
  feed(library: FakeLibrary): void {
    library.work.auto = (key) => {
      const analyses = this.statesOf(key)
      const known = library.works.get(key)
      const analyzed = analyses.map(({ artifact }) => artifact.itemId)
      const saved = [...this.saved].filter((itemId) => keyOf(itemId) === key)
      if (known || analyses.length > 0 || saved.length > 0)
        library.put(key, {
          analyses,
          analysisCount: analyses.length,
          versions: known?.versions.length
            ? known.versions
            : [...new Set([...saved, ...(key.startsWith('arxiv:') ? analyzed : [])])].map((id) =>
                versionOf(id)
              )
        })
      return library.recordReply(key)
    }
  }
  private statesOf(key: WorkKey): WorkRecord['analyses'] {
    return [...this.stored.values()]
      .filter(({ id, itemId }) => keyOf(itemId) === key && !this.hidden.has(id))
      .map((artifact) => ({
        artifact,
        freshness: this.freshness.get(artifact.id) ?? 'current',
        currentSourceHash: null
      }))
      .reverse()
  }

  add(itemId = ITEM, extra: Partial<AnalysisArtifact> = {}): AnalysisArtifact {
    const id = `analysis-${++this.lastId}`
    const artifact: AnalysisArtifact = {
      id,
      itemId,
      providerId: 'local-agent:claude',
      providerName: 'Claude Code',
      model: 'synthetic-model',
      promptVersion: PAPER_L1_ANALYSIS_PROMPT_VERSION,
      sourceHash: 'hash',
      content: `Text of ${id}`,
      createdAt: `2026-12-20T00:00:${String(this.lastId).padStart(2, '0')}.000Z`,
      ...extra
    }
    this.stored.set(id, artifact)
    return artifact
  }

  /** The newest first, like the database. */
  of(itemId: string): readonly AnalysisArtifact[] {
    return [...this.stored.values()].filter((entry) => entry.itemId === itemId).reverse()
  }
}
