import type { LibrarySearch, SearchGroup, SearchHit, SearchScope } from '../../../../shared/library'
import type { LibrarySnapshot, LibraryStore } from '../app/library'
import { libraryPhase, type LibraryPhase } from '../app/libraryPhase'
import { MOST_READS } from '../app/libraryReads'
import { Published, type Observable } from '../app/observable'

const TYPING_PAUSE = 250
/** The main process does not tell when it has read the reports, so an open search asks again. */
export const INDEX_PAUSE = 1000
/** As the main process counts them: characters, not halves of a pair. */
const SHORTEST = 2

/** The last line: it searches the sources instead of the local records. */
export const DISCOVER_ROW = 'discover'

/** Names the record and not its group, so a row stays selected when it moves to another group. */
export function rowOf(hit: SearchHit): string {
  switch (hit.kind) {
    case 'work':
      return `work:${hit.entry.state.key}`
    case 'note':
      return `note:${hit.noteId}`
    case 'project':
      return `project:${hit.project.id}`
    case 'analysis':
      return hit.entry ? `work:${hit.entry.state.key}` : `analysis:${hit.analysisId}`
  }
}

/** The identifier of a row in the document; the field names the selected one with it. */
export const rowId = (listId: string, row: string): string => `${listId}-${row}`

export type Scope = SearchScope | 'all'

export interface SearchSnapshot {
  readonly open: boolean
  readonly text: string
  readonly scope: Scope
  /** `short`: the text has less than two characters. Only `ready` has results that can be opened. */
  readonly phase: 'short' | 'pending' | 'ready' | 'failed'
  /** While `pending` these still belong to the last question. */
  readonly groups: LibrarySearch['groups']
  /** How much of the daily reports was searched. Null before the first reply. */
  readonly index: LibrarySearch['index'] | null
  /** The results could not be read again, so something newer can exist. */
  readonly outdated: boolean
  /** The user asked to read the reports again, and that request is on its way. */
  readonly indexing: boolean
  readonly selected: string | null
}

export type SearchChoice =
  | { readonly kind: 'hit'; readonly hit: SearchHit; readonly group: SearchGroup }
  | { readonly kind: 'discover'; readonly intent: string }

export interface SearchController extends Observable<SearchSnapshot> {
  /** Follows the library until the returned function is called. That also ends every question. */
  readonly start: () => () => void
  /** Reads a remaining question again, because records can be new since then. */
  readonly show: () => void
  readonly hide: () => void
  /** Keeps the question, its scope and the selected row. The returned function brings them back. */
  readonly keep: () => () => void
  /** Also closes the list. The scope stays. */
  readonly clear: () => void
  readonly setText: (text: string, composing: boolean) => void
  readonly endComposition: () => void
  readonly setScope: (scope: Scope) => void
  /** Asks again, and opens the library first when that had failed. */
  readonly retry: () => void
  /** Lets the main process read the daily reports again. */
  readonly retryIndex: () => void
  readonly move: (key: 'ArrowDown' | 'ArrowUp') => void
  /** Selects one row, for a press on it. */
  readonly select: (row: string) => void
  /** What Enter does now; null while nothing is selected or the reply is not there. */
  readonly chosen: () => SearchChoice | null
}

type Library = Pick<LibraryStore, 'subscribe' | 'getSnapshot' | 'read' | 'retry'>

const NOTHING = { groups: [], index: null, outdated: false, selected: null } as const

const queryOf = (text: string): string | null => {
  const query = text.trim()
  return [...query].length < SHORTEST ? null : query
}
const rowsOf = (groups: LibrarySearch['groups']): string[] =>
  groups.flatMap(({ hits }) => hits.map(rowOf))
/** What a search needs to know about a change of the library. */
interface Seen extends Pick<LibrarySnapshot, 'relist' | 'writing' | 'projects'> {
  readonly phase: LibraryPhase
}
const seenOf = (snapshot: LibrarySnapshot): Seen => ({
  phase: libraryPhase(snapshot),
  relist: snapshot.relist,
  writing: snapshot.writing,
  projects: snapshot.projects
})
const namesOf = (projects: Seen['projects']): string =>
  JSON.stringify(projects?.map(({ id, name }) => [id, name]))
/**
 * Whether the user wrote something since then, so that other records can match. A write of a work
 * counts when its result is known, also after a failure. A project has no such signal, but its name
 * is all that a search finds of it.
 */
const hasWritten = (before: Seen, now: Seen): boolean =>
  (now.writing !== before.writing && [...before.writing].some((key) => !now.writing.has(key))) ||
  (now.projects !== before.projects &&
    before.projects !== null &&
    now.projects !== null &&
    namesOf(now.projects) !== namesOf(before.projects))

/** The question, its one valid request and the selection, without React. */
class DefaultSearchController implements SearchController {
  private state: SearchSnapshot = {
    open: false,
    text: '',
    scope: 'all',
    phase: 'short',
    indexing: false,
    ...NOTHING
  }
  private readonly published = new Published(this.state)
  readonly subscribe = this.published.subscribe
  readonly getSnapshot = this.published.getSnapshot
  private request = 0
  /** The request whose reply is on its way. */
  private asked: number | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  /** The row that a pending question selects again. */
  private kept: string | null = null
  /** The pending question waits for the library or for the user, and nothing was sent yet. */
  private waitsFor: 'library' | 'typing' | null = null
  private seen: Seen

  constructor(private readonly library: Library) {
    this.seen = seenOf(library.getSnapshot())
  }

  readonly start = (): (() => void) => {
    this.seen = seenOf(this.library.getSnapshot())
    const stop = this.library.subscribe(this.follow)
    return () => {
      stop()
      this.cancel()
    }
  }

  readonly show = (): void => {
    if (this.state.open) return
    this.change({ open: true })
    this.ask(this.state.selected ?? this.kept)
  }

  /** Nobody sees the reply any more; `show` asks again. */
  readonly hide = (): void => {
    this.cancel()
    this.change({ open: false })
  }

  /** The list comes back closed; `show` reads the question again and drops every other reply. */
  readonly keep = (): (() => void) => {
    const { state, kept } = this
    return () => {
      this.cancel()
      this.kept = kept
      this.change({ ...state, open: false, indexing: this.state.indexing })
    }
  }

  readonly clear = (): void => {
    this.cancel()
    this.kept = null
    this.change({ open: false, text: '', phase: 'short', ...NOTHING })
  }

  readonly setText = (text: string, composing: boolean): void => {
    const isSame = text.trim() === this.state.text.trim()
    this.change({ text })
    if (isSame) return
    this.cancel()
    this.kept = null
    if (!queryOf(text)) this.change({ phase: 'short', ...NOTHING })
    else {
      this.waitsFor = 'typing'
      this.change({ phase: 'pending', selected: null })
      if (!composing) this.askLater()
    }
  }

  readonly endComposition = (): void => {
    if (this.waitsFor === 'typing') this.askLater()
  }

  readonly setScope = (scope: Scope): void => {
    if (scope === this.state.scope) return
    this.change({ scope })
    this.ask(null)
  }

  readonly retry = (): void => {
    if (this.waitsFor === 'library') return
    if (libraryPhase(this.library.getSnapshot()) !== 'failed') {
      this.ask(this.state.selected)
      return
    }
    this.cancel()
    this.waitsFor = 'library'
    this.change({ phase: 'pending', ...NOTHING })
    this.library.retry()
    // Without an interface to the library nothing begins, and nothing would tell the end.
    if (libraryPhase(this.library.getSnapshot()) === 'failed') this.fail()
  }

  readonly retryIndex = (): void => {
    if (this.state.indexing) return
    this.change({ indexing: true })
    void this.library
      .read('retry-index', (api) => api.retryIndex())
      .then(() => {
        this.change({ indexing: false })
        if (!this.state.open || this.waitsFor !== null) return
        // A question that is on its way can still have the old state of the reports.
        if (this.state.phase === 'ready') this.refresh()
        else if (this.state.phase === 'pending') this.ask(this.kept)
      })
  }

  readonly move = (key: 'ArrowDown' | 'ArrowUp'): void => {
    const { phase, text, groups, selected } = this.state
    if (phase === 'pending' || !text.trim()) return
    const rows = [...rowsOf(groups), DISCOVER_ROW]
    const index = selected === null ? -1 : rows.indexOf(selected)
    const next = key === 'ArrowDown' ? index + 1 : index < 0 ? rows.length - 1 : index - 1
    this.change({ selected: rows[(next + rows.length) % rows.length]! })
  }

  readonly select = (selected: string): void => this.change({ selected })

  readonly chosen = (): SearchChoice | null => {
    const { selected, text, groups } = this.state
    if (selected === DISCOVER_ROW) return { kind: 'discover', intent: text.trim() }
    for (const { group, hits } of groups) {
      const hit = hits.find((one) => rowOf(one) === selected)
      if (hit) return { kind: 'hit', hit, group }
    }
    return null
  }

  /** The library was opened, failed, or may have other records now. */
  private readonly follow = (): void => {
    const before = this.seen
    this.seen = seenOf(this.library.getSnapshot())
    const { phase, relist } = this.seen
    if (!this.state.open) return
    if (this.waitsFor === 'library') {
      if (phase === 'ready') this.ask(null)
      else if (phase !== 'opening') this.fail()
    } else if (this.state.phase === 'ready') {
      if (phase === 'failed') this.fail()
      else if (relist !== before.relist) this.refresh()
      // A reply that is on its way has the write already, or the library refuses it as too old.
      else if (hasWritten(before, this.seen) && this.asked !== this.request) this.refresh()
    } else if (this.state.phase === 'failed' && phase === 'ready' && before.phase !== 'ready')
      this.ask(null)
  }

  /** A waiting question ends and the reply of a sent one is dropped. */
  private cancel(): void {
    clearTimeout(this.timer)
    this.request++
    this.waitsFor = null
  }

  private fail(): void {
    this.cancel()
    this.change({ phase: 'failed', ...NOTHING })
  }

  private askLater(): void {
    this.cancel()
    this.waitsFor = 'typing'
    this.timer = setTimeout(() => this.ask(null), TYPING_PAUSE)
  }

  /** A question of the user. `keep` is selected again when the reply still has it. */
  private ask(keep: string | null): void {
    this.cancel()
    if (!queryOf(this.state.text)) return
    this.kept = keep
    this.change({ phase: 'pending', selected: null, outdated: false })
    void this.find().then((found) => {
      if (found === 'replaced') return
      // The raw error may contain a path.
      if (!found) return this.fail()
      const rows = rowsOf(found.groups)
      this.take(found, keep !== null && rows.includes(keep) ? keep : (rows[0] ?? null))
    })
  }

  /** The same question without the user: the results stay usable, and so does the selected row. */
  private refresh(): void {
    this.cancel()
    void this.find().then((found) => {
      if (found === 'replaced') return
      if (!found) {
        this.cancel()
        this.change({ outdated: true })
        return
      }
      const { selected, groups } = this.state
      const rows = rowsOf(found.groups)
      const isThere = selected === DISCOVER_ROW || (selected !== null && rows.includes(selected))
      const first = selected === null && groups.length === 0 ? (rows[0] ?? null) : null
      this.take(found, isThere ? selected : first)
    })
  }

  /** Null: no answer. A reply can be older than the last write, so a few more are asked for. */
  private async find(): Promise<LibrarySearch | null | 'replaced'> {
    const query = queryOf(this.state.text)!
    const { scope } = this.state
    const mine = this.request
    const isWanted = () => mine === this.request
    this.asked = mine
    try {
      for (let reads = 0; reads < MOST_READS; reads++) {
        const result = await this.library.read(
          `search:${scope}:${query}`,
          (api) => api.search(query, scope),
          isWanted
        )
        if (!isWanted()) return 'replaced'
        if (result === 'failed') return null
        if (result !== 'refused') return result.value
      }
      return null
    } finally {
      if (this.asked === mine) this.asked = null
    }
  }

  private take({ groups, index }: LibrarySearch, selected: string | null): void {
    this.change({ phase: 'ready', groups, index, outdated: false, selected })
    if (index.state === 'running') this.timer = setTimeout(() => this.refresh(), INDEX_PAUSE)
  }

  private change(next: Partial<SearchSnapshot>): void {
    this.state = { ...this.state, ...next }
    this.published.publish(this.state)
  }
}

export const createSearchController = (library: Library): SearchController =>
  new DefaultSearchController(library)
