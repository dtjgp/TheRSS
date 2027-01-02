import {
  DISCOVER_SOURCE_IDS,
  type DiscoverResultItem,
  type DiscoverSearchRequest,
  type DiscoverSnapshot,
  type DiscoverSource
} from '../../../../shared/discover'
import { filterAndSortDiscoverItems } from '../../../../shared/discoverViewFilter'
import { llmWikiArxivId, type LlmWikiLibraryStatus } from '../../../../shared/llmWikiLibrary'
import { workKeyOf } from '../../../../shared/library'
import { matchesLlmWikiListFilter } from '../../../../shared/llmWikiListFilter'
import type { RunnerSnapshot } from '../app/runners'
import type { WikiMatch } from '../app/wikiStatus'
import type { ShownWorks } from '../today/lastConfirmed'
import type { DiscoverFilters, DiscoverState, SourceChoice } from './types'

type Statuses = ReadonlyMap<string, WikiMatch>

/** The arXiv papers of a list, without their versions. Only they can have a wiki status. */
export const paperIds = (items: readonly DiscoverResultItem[]): readonly string[] => [
  ...new Set(items.flatMap((item) => llmWikiArxivId(item) ?? []))
]

const knownStatus = (match: WikiMatch | undefined): LlmWikiLibraryStatus | undefined =>
  typeof match === 'object' ? match : undefined

/** A failed scan answers normally but knows nothing about any paper. Other pages do not count. */
export function isWikiUnreadable(
  items: readonly DiscoverResultItem[],
  statuses: Statuses
): boolean {
  const ids = paperIds(items)
  return (
    ids.length > 0 &&
    ids.every((id) => {
      const match = statuses.get(id)
      return match === 'failed' || knownStatus(match)?.status === 'unavailable'
    })
  )
}

/** The results whose work is not dismissed. One that nobody knows yet is listed. */
export function listedResults(
  items: readonly DiscoverResultItem[],
  works: ShownWorks
): readonly DiscoverResultItem[] {
  const listed = items.filter((item) => {
    const key = workKeyOf(item)
    return key === null || works.get(key)?.marks.dismissed !== true
  })
  return listed.length === items.length ? items : listed
}

export interface ResultRows {
  readonly rows: readonly DiscoverResultItem[]
  /** All results that match, also those after the shown rows. */
  readonly matching: number
}

/** Filters and orders the results. The open one stays at its place until the user closes it. */
export function resultRows({
  items,
  filters,
  referenceTime,
  statuses,
  openId,
  limit
}: {
  readonly items: readonly DiscoverResultItem[]
  readonly filters: DiscoverFilters
  readonly referenceTime: number
  readonly statuses: Statuses
  readonly openId: string | null
  readonly limit: number
}): ResultRows {
  const { kind, timeRange, sortOrder } = filters
  const wiki = isWikiUnreadable(items, statuses) ? 'all' : filters.wiki
  const inFilter = new Set(
    filterAndSortDiscoverItems(items, { kind, timeRange, sortOrder, referenceTime })
  )
  const matching = filterAndSortDiscoverItems(items, {
    kind: 'all',
    timeRange: 'all',
    sortOrder
  }).filter((item) => {
    if (item.id === openId) return true
    const id = llmWikiArxivId(item)
    const status = id === null ? undefined : knownStatus(statuses.get(id))
    return inFilter.has(item) && matchesLlmWikiListFilter(status, id !== null, wiki)
  })
  const open = matching.findIndex(({ id }) => id === openId)
  return { rows: matching.slice(0, Math.max(limit, open + 1)), matching: matching.length }
}

/** Failed, partly finished and canceled sources; only these may be retried. */
export const unfinishedSources = ({
  sourceOutcomes
}: Pick<DiscoverSnapshot, 'sourceOutcomes'>): DiscoverSource[] =>
  DISCOVER_SOURCE_IDS.filter((source) =>
    ['failed', 'partial', 'canceled'].includes(sourceOutcomes[source]?.status ?? '')
  )

/** The next two follow `deduplicateResults` of the main process. */
function sameAddress(value: string): string {
  if (!URL.canParse(value)) return value
  const url = new URL(value)
  for (const key of [...url.searchParams.keys()])
    if (key.startsWith('utm_') || key === 'ref' || key === 'source') url.searchParams.delete(key)
  url.hash = ''
  return url.toString().replace(/\/$/u, '')
}

/** A short title is no proof that two results are the same. */
function sameTitle(value: string): string | null {
  const words = value
    .toLocaleLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  return words.length >= 24 ? words : null
}

/** How many earlier results a retry removed: neither identifier, address nor title is left. */
export function lostResults(
  before: readonly DiscoverResultItem[],
  after: readonly DiscoverResultItem[]
): number {
  const ids = new Set(after.map(({ id }) => id))
  const addresses = new Set(after.map(({ url }) => sameAddress(url)))
  const titles = new Set(after.map(({ title }) => sameTitle(title)))
  return before.filter((item) => {
    const title = sameTitle(item.title)
    return (
      !ids.has(item.id) &&
      !addresses.has(sameAddress(item.url)) &&
      (title === null || !titles.has(title))
    )
  }).length
}

export type SearchBlock =
  | 'question'
  | 'sources-loading'
  | 'sources-failed'
  | 'no-source'
  | 'runner-loading'
  | 'runner-failed'
  | 'runner-unavailable'
  | 'no-runner'

export interface BlockInput {
  readonly question: string
  readonly sources: SourceChoice
  readonly runners: RunnerSnapshot
}

/** The first reason why a search cannot start. A search never waits for a reason to go away. */
export function searchBlock({ question, sources, runners }: BlockInput): SearchBlock | null {
  if (!question.trim()) return 'question'
  if (sources.phase === 'loading') return 'sources-loading'
  if (sources.phase === 'failed') return 'sources-failed'
  if (sources.selected.length === 0) return 'no-source'
  if (runners.phase === 'loading') return 'runner-loading'
  if (runners.phase === 'failed') return 'runner-failed'
  if (runners.current === null) return 'no-runner'
  const current = runners.runners.find(({ id }) => id === runners.current)
  return current?.available ? null : 'runner-unavailable'
}

/** What a search would send now; null while something blocks it. */
export function nextRequest(input: BlockInput): DiscoverSearchRequest | null {
  const { current } = input.runners
  if (current === null || searchBlock(input)) return null
  return { intent: input.question.trim(), runner: current, sources: [...input.sources.selected] }
}

/** The failed search, while the input still says exactly the same; else null. */
export function repeatable(
  { failed, draft, sources }: Pick<DiscoverState, 'failed' | 'draft' | 'sources'>,
  runners: RunnerSnapshot
): DiscoverSearchRequest | null {
  const next = nextRequest({ question: draft.text, sources, runners })
  const isSame =
    failed?.intent === next?.intent &&
    failed?.runner === next?.runner &&
    failed?.sources.join() === next?.sources.join()
  return isSame ? next : null
}

export interface Ownership {
  /** The question in the field was not searched. */
  readonly isUnsearched: boolean
  /** The question of the results that are shown, when it is not the one in the field. */
  readonly owner: string | null
}

/** Whose results are shown. Null when they belong to the question in the field, or none are shown. */
export function ownership({
  draft,
  session,
  run,
  history,
  latest,
  filled
}: DiscoverState): Ownership | null {
  if (run?.kind === 'search') return null
  const question = draft.text.trim()
  const intent = session?.snapshot.intent ?? null
  const isReading = history?.phase === 'reading' || (session === null && latest === 'reading')
  const isOther = question !== intent && (question !== '' || intent !== null)
  const isUnsearched = !isReading && (isOther || filled === draft.revision)
  const owner = session?.snapshot.items.length && (isOther || isUnsearched) ? intent : null
  return isUnsearched || owner !== null ? { isUnsearched, owner } : null
}
