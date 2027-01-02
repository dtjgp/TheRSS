import type {
  LibraryEntry,
  LibrarySearch,
  SearchGroup,
  SearchHit,
  SearchPlace,
  SearchScope,
  WorkOrigin,
  WorkVersion
} from '../../../../shared/library'
import type { FakeLibrary } from './fakeLibrary.testSupport'

/**
 * A result of a stored search. Only its title is searched here. The real search also finds it by
 * its summary, its reasons, its number and the question of the user.
 */
export interface FoundBySearch {
  readonly sessionId: string
  readonly itemId: string
  readonly title: string
  /** The day of the search. */
  readonly date: string
  /** What else a row shows of an item that is not stored. Without them it shows the work's own. */
  readonly source?: WorkVersion['source']
  readonly publishedAt?: string
}
/** The stored version or the search result that a row shows, and that a write from it uses. */
type Shown = Partial<Pick<WorkVersion, 'source' | 'publishedAt'>> & Pick<WorkVersion, 'title'>
interface Target {
  readonly origin: WorkOrigin
  readonly shown?: Shown | undefined
  /** The edition whose text the row shows, when that is the origin. */
  readonly edition?: string
}

const GROUPS: readonly SearchGroup[] = [
  'daily',
  'saved',
  'other',
  'results',
  'notes',
  'projects',
  'analyses'
]
/** As the report reader of the tests gives it. */
const TICKET = `1.${'d'.repeat(64)}`

/**
 * The search of the main process over the works of a test. What a hit sends back with a write is
 * the point here: nearly always a stored `item`, else the `work`, else the search or the report.
 */
export function searchWorks(
  library: FakeLibrary,
  text: string,
  scope: SearchScope | 'all'
): LibrarySearch['groups'] {
  const query = text.trim().toLowerCase()
  if ([...query].length < 2) return []
  const matches = (...texts: readonly (string | null | undefined)[]) =>
    texts.some((one) => one?.toLowerCase().includes(query))

  const all = [...library.works].map(([key, work]) => {
    const entry = library.entryOf(key)
    const { marks, projectIds, notes, editions } = { ...work, ...entry.state }
    const kept = work.keptTitle ?? (entry.title?.from === 'item' ? null : entry.title)
    // Neither a match nor an origin comes from a row that no write accepts.
    const isUsable = ({ itemId }: { readonly itemId: string }) => !library.unusable.has(itemId)
    const versions = work.versions.filter(isUsable)
    const found = work.found.filter(isUsable)
    const title = entry.title
    const hasRecord = Object.values(marks).some(Boolean) || projectIds.length + notes.length > 0
    const isStored = work.isStored || hasRecord
    // Each edition is found by its own text.
    const matched = editions.filter((date) => {
      const { title: text, reason } = work.editionTexts[date] ?? {
        title: title?.text,
        reason: entry.reason
      }
      return matches(text, reason, entry.arxivId)
    })
    const byWork = matches(entry.arxivId, kept?.text)
    const matching = versions.find((version) =>
      matches(version.title, version.summary, version.externalId)
    )
    const inWork = byWork || matching !== undefined
    const places: SearchPlace[] = []
    const add = (group: SearchGroup, date: string | null = null, weekly = false) =>
      places.push({ group, date, weekly })
    // An edition that was not read yet gives no paper that is stored nowhere else.
    // `failed` ends a run too: one edition had no result, and all the others are stored.
    const { state } = library.index
    const isIndexed = state === 'done' || state === 'failed' || (state === 'running' && isStored)
    if (isIndexed) for (const date of matched) add('daily', date)
    if (hasRecord && inWork) {
      const from = kept && kept.from !== 'item' && matches(kept.text) ? kept.from : null
      const isListed = from?.report === 'daily' && places.some(({ date }) => date === from.date)
      const date = from && !isListed ? from.date : null
      add(marks.saved ? 'saved' : 'other', date, date !== null && from?.report === 'weekly')
    }
    const result = found.find((one) => matches(one.title))
    if (result) add('results', result.date)
    const hits = notes.filter((note) => matches(note.text))
    if (places.length > 0 && hits.length > 0) add('notes')
    const analysis = work.analyses
      .filter(({ artifact }) => isUsable(artifact))
      .find(({ artifact: { content, model, providerName, itemId } }) =>
        matches(content, model, providerName, versions.find((one) => one.itemId === itemId)?.title)
      )
    if (analysis) add('analyses')
    // The usual version, or the one that matched when the usual one does not.
    const chosen = byWork ? versions[0] : (matching ?? versions[0])
    return { key, entry, versions, chosen, places, hits, analysis, result, isStored }
  })
  type Found = (typeof all)[number]

  const ofItem = (version: WorkVersion): Target => ({
    origin: { kind: 'item', itemId: version.itemId },
    shown: version
  })
  const targetOf = (
    { entry, versions, chosen, places, result, isStored }: Found,
    group: SearchGroup
  ): Target => {
    const stored = versions.find(({ itemId }) => itemId === result?.itemId)
    const ofSearch: Target | null = stored
      ? ofItem(stored)
      : result
        ? {
            origin: { kind: 'session', sessionId: result.sessionId, itemId: result.itemId },
            shown: result
          }
        : null
    if (group === 'results' && ofSearch) return ofSearch
    const version = group === 'saved' || group === 'other' ? chosen : versions[0]
    if (version) return ofItem(version)
    if (isStored) return { origin: { kind: 'work' } }
    const date = places.find((place) => place.group === 'daily')?.date
    return date && entry.arxivId !== null
      ? {
          origin: { kind: 'report', ticket: TICKET, arxivId: entry.arxivId, report: 'daily', date },
          edition: date
        }
      : (ofSearch ?? { origin: { kind: 'work' } })
  }
  /** The entry of the work, with the text of the version or the edition that this row is about. */
  const entryWith = (
    { key, entry, versions }: Found,
    { shown, edition }: Pick<Target, 'shown' | 'edition'>
  ): LibraryEntry => {
    const { editions, editionTexts } = library.works.get(key)!
    const text = edition === undefined ? undefined : editionTexts[edition]
    if (edition !== undefined && text) {
      const { title, reason, priority } = text
      const from = { report: 'daily', date: edition } as const
      return { ...entry, title: { text: title, from }, reason, priority, date: edition }
    }
    // The usual version is what the entry of the test shows already.
    if (!shown || shown === versions[0]) return entry
    return {
      ...entry,
      title: shown.title.trim() ? { text: shown.title, from: 'item' } : entry.title,
      source: shown.source ?? entry.source,
      date: editions[0] ?? shown.publishedAt?.slice(0, 10) ?? entry.date
    }
  }
  const hitsOf = (group: SearchGroup): SearchHit[] => {
    if (group === 'projects')
      return library
        .projectList()
        .filter(({ name }) => matches(name))
        .map((project) => ({ kind: 'project', project }))
    const isDismissed = ({ entry }: Found) => Number(entry.state.marks.dismissed)
    const works = [...all].sort((one, other) => isDismissed(one) - isDismissed(other))
    if (group === 'notes')
      return works.flatMap(({ entry, hits }) =>
        hits.map(
          ({ id, text }) =>
            // On one line. The real one also cuts a long text around the match.
            ({
              kind: 'note',
              entry,
              noteId: id,
              excerpt: text.replace(/\s+/gu, ' ').trim()
            }) as const
        )
      )
    return works
      .filter(({ places }) =>
        scope === 'all' ? places[0]?.group === group : places.some((place) => place.group === group)
      )
      .map((work): SearchHit => {
        const { places: found, versions, analysis } = work
        if (group === 'analyses' && analysis) {
          const { id, itemId } = analysis.artifact
          const analyzed = versions.find((version) => version.itemId === itemId)
          return { kind: 'analysis', entry: entryWith(work, { shown: analyzed }), analysisId: id }
        }
        const target = targetOf(work, group)
        return { kind: 'work', entry: entryWith(work, target), origin: target.origin, found }
      })
  }
  const limit = scope === 'all' ? 5 : 50
  return GROUPS.filter((group) => scope === 'all' || group === scope).flatMap((group) => {
    const hits = hitsOf(group)
    return hits.length > 0 ? [{ group, hits: hits.slice(0, limit), more: hits.length > limit }] : []
  })
}
