import type Database from 'better-sqlite3'
import { isWanted, requireWanted, type StillWanted } from '../core/stillWanted'
import type { ResearchRepository } from '../core/storage/researchRepository'
import { readRecord } from '../core/storage/library/entries'
import { Library, type LibraryOptions } from '../core/storage/library/library'
import { readList } from '../core/storage/library/lists'
import { LibraryFailure, failureOf } from '../core/storage/library/problems'
import { findInLibrary } from '../core/storage/library/search'
import { readProjects, readState } from '../core/storage/library/states'
import {
  libraryArguments,
  type LibraryApi,
  type LibraryChange,
  type LibrarySearch,
  type Reply,
  type SearchScope,
  type WorkOrigin
} from '../shared/library'
import type { SavedSourceUpdateRequest, SavedSourceUpdateStatus } from '../shared/savedSourceUpdate'
import { checkSavedSources, type LibraryAccess } from './libraryAccess'
import type { LibraryEditions } from './libraryEditions'
import { LibraryPaperInfo, type PaperLookup } from './libraryPaperInfo'
import type { LibraryReportIndex } from './libraryReportIndex'

/**
 * The only way of the main process into the library. The first call opens it. The writes of the
 * old interface wait for it too, and are refused when it could not open. Errors of the database,
 * of files and of the input never leave this module. Contract: M3_CONTRACT.md, section 9.3.
 */
type Method = keyof LibraryApi
type Answer = Promise<Reply<unknown>>
type Handlers = {
  readonly [K in Method]: (
    stillWanted: StillWanted | undefined,
    ...args: Parameters<LibraryApi[K]>
  ) => ReturnType<LibraryApi[K]>
}

const NO_INDEX = { state: 'none', done: 0, total: 0 } as const
const NOT_READY = 'The library is not ready. Nothing was saved.'

export interface LibraryServiceOptions extends Omit<LibraryOptions, 'nextSeq'> {
  readonly database: Database.Database
  readonly repository: Pick<
    ResearchRepository,
    | 'materializeDiscoverResultForAnalysis'
    | 'materializeDiscoverResultForLlmWikiPromotion'
    | 'materializeDiscoverResultForLlmWikiInboxCapture'
    | 'applySavedSourceUpdate'
    | 'getReaderSettings'
    | 'getLlmWikiVaultPath'
    | 'guardOldWrites'
  >
  readonly editions: LibraryEditions
  readonly index?: LibraryReportIndex | undefined
  /** Asks arXiv for one paper. The trial and the desktop tests replace it. */
  readonly fetchPaper?: PaperLookup | undefined
  /** Null when the wiki cannot be read. */
  readonly recordedIds: (stillWanted?: StillWanted) => Promise<ReadonlySet<string> | null>
}
export type SessionUse = 'analysis' | 'promotion' | 'capture'

export class LibraryService {
  #state: Library | LibraryFailure | null = null
  #seq = 0
  #recorded: ReadonlySet<string> | null = null

  readonly #paperInfo: LibraryPaperInfo

  constructor(private readonly options: LibraryServiceOptions) {
    this.#paperInfo = new LibraryPaperInfo(options.fetchPaper)
    // Also the writes that no page asks for, such as each source of a refresh.
    options.repository.guardOldWrites((rows, write) => this.#require().oldWrite(rows, write))
  }

  /** Answers one method of `TheRSSApi.library` from arguments that were not checked yet. */
  async call(method: Method, args: readonly unknown[], stillWanted?: StillWanted): Answer {
    const parsed = libraryArguments[method].safeParse(args)
    if (!parsed.success) throw new Error('Invalid library request')
    try {
      return await (Reflect.apply(this.#handlers[method], undefined, [
        stillWanted,
        ...parsed.data
      ]) as Answer)
    } catch {
      throw new Error('The library could not answer')
    }
  }

  // ---------- The writes of the old interface

  /**
   * An old write, an analysis or a promotion. What it changed is in the library at the end, also
   * when it failed after its first change. For a window that was left, the next read does it.
   */
  async withOldWrite<T>(write: () => T | Promise<T>, stillWanted?: StillWanted): Promise<T> {
    this.#require()
    try {
      return await write()
    } finally {
      if (isWanted(stillWanted)) this.takeOver()
    }
  }

  /** Stores the search result that an analysis, a promotion or a capture is about to use. */
  useSessionItem(use: SessionUse, sessionId: string, itemId: string): void {
    const { repository } = this.options
    this.#require().useSessionItem(sessionId, itemId, (now) => {
      if (use === 'analysis')
        repository.materializeDiscoverResultForAnalysis(sessionId, itemId, now)
      else if (use === 'promotion')
        repository.materializeDiscoverResultForLlmWikiPromotion(sessionId, itemId, now)
      else repository.materializeDiscoverResultForLlmWikiInboxCapture(sessionId, itemId, now)
    })
  }

  applySavedSourceUpdate(request: SavedSourceUpdateRequest): SavedSourceUpdateStatus {
    return this.#require().updateContent(request.itemId, (now, obtained) =>
      this.options.repository.applySavedSourceUpdate(request, now, obtained)
    )
  }

  /** The write itself is stored. A failed takeover is repeated before the next read. */
  takeOver(): void {
    const library = this.#open()
    if (library instanceof LibraryFailure) return
    try {
      library.takeOver(true)
    } catch {
      // The next read takes over again and reports the error.
    }
  }

  // ----------

  #open(retry = false): Library | LibraryFailure {
    const failed = this.#state instanceof LibraryFailure ? this.#state : null
    if (this.#state === null || (retry && failed && failed.problem !== 'newer')) {
      const { database } = this.options
      try {
        const library = Library.open(database, {
          ...this.options,
          nextSeq: () => (this.#seq += 1)
        })
        this.#state = library
        this.options.index?.open(library.tables)
      } catch (error) {
        this.#state = failureOf(error)
      }
    }
    return this.#state as Library | LibraryFailure
  }

  #require(): Library {
    const library = this.#open()
    if (library instanceof LibraryFailure) throw new Error(NOT_READY)
    return library
  }

  /** Every reply of a library that is not ready says why and has no value. */
  #ready<T>(answer: (library: Library) => Reply<T>, retry = false): Reply<T> {
    const library = this.#open(retry)
    if (!(library instanceof LibraryFailure)) return answer(library)
    const { problem, fault } = library
    this.#seq += 1
    return { seq: this.#seq, status: { phase: 'failed', problem, fault }, value: null }
  }

  /** The recorded papers. Another set can bring earlier entries of a filtered list back. */
  async #findRecorded(stillWanted?: StillWanted): Promise<ReadonlySet<string> | null> {
    const recorded = await this.options.recordedIds(stillWanted).catch(() => null)
    requireWanted(stillWanted)
    const known = this.#recorded
    if (!recorded) return null
    if (known && (known.size !== recorded.size || [...known].some((id) => !recorded.has(id))))
      if (this.#state instanceof Library) this.#state.relist()
    this.#recorded = recorded
    return recorded
  }

  async #change(change: LibraryChange, stillWanted: StillWanted | undefined) {
    const { editions } = this.options
    const origin: WorkOrigin | undefined =
      change.kind === 'create-project'
        ? change.first?.origin
        : 'origin' in change
          ? change.origin
          : undefined
    const report = origin?.kind === 'report' ? await editions.verify(origin, stillWanted) : null
    if (origin) {
      requireWanted(stillWanted)
      await editions.findScope(stillWanted)
    }
    requireWanted(stillWanted)
    const { generation, openScope } = editions
    const isVerified = report?.generation === generation
    return this.#ready((library) =>
      library.change(change, () =>
        // Under the write lock, so that no other process can change the settings after it.
        editions.isCurrent(generation)
          ? { report: isVerified ? report : null, openScope }
          : { report: null, openScope: null }
      )
    )
  }

  async #search(
    query: string,
    scope: SearchScope | 'all',
    stillWanted: StillWanted | undefined
  ): Promise<Reply<LibrarySearch>> {
    const { editions, index } = this.options
    /** An edition is read once for this search. It can still have no ticket after that. */
    const tried = new Set<string>()
    let generation: number | null = null
    for (;;) {
      index?.check()
      if (editions.generation !== generation) tried.clear()
      generation = editions.generation
      let needed: readonly string[] = []
      const reply = this.#ready((library) =>
        library.read((): LibrarySearch => {
          const { tables } = library
          const found = findInLibrary(tables, query, scope, (row) => {
            const ticket = tables.admitReport(row)
            return ticket === undefined && tried.has(row.edition_date) ? null : ticket
          })
          needed = found.ticketsNeeded
          return { groups: found.groups, index: index?.progress ?? NO_INDEX }
        })
      )
      if (needed.length === 0) return reply
      // The editions of an earlier run are not read again until someone needs one. Another content
      // can bring other papers into the first rows, so the search is repeated until all are known.
      for (const date of needed) tried.add(date)
      await index?.findTickets(needed, stillWanted)
      requireWanted(stillWanted)
    }
  }

  readonly #handlers: Handlers = {
    open: async (_, retry) => this.#ready((library) => library.read(() => null), retry),
    states: async (_, keys) =>
      this.#ready((library) =>
        library.read(() => keys.map((key) => readState(library.tables, key)))
      ),
    list: async (stillWanted, request) => {
      const recorded = await this.#findRecorded(stillWanted)
      this.options.index?.check()
      return this.#ready((library) =>
        library.read(() => readList(library.tables, request, recorded, library.generation))
      )
    },
    work: async (_, key) => {
      this.options.index?.check()
      return this.#ready((library) => {
        const reply = library.read(() => readRecord(library.tables, key))
        return { ...reply, value: reply.value ?? null }
      })
    },
    projects: async () =>
      this.#ready((library) => library.read(() => readProjects(library.tables))),
    search: (stillWanted, query, scope) => this.#search(query, scope, stillWanted),
    retryIndex: async () =>
      this.#ready((library) => {
        this.options.index?.retry()
        return library.read(() => null)
      }),
    change: (stillWanted, change) => this.#change(change, stillWanted),
    undo: async (_, changeId) => this.#ready((library) => library.undo(changeId)),
    fetchPaperInfo: async (stillWanted, key) => {
      const library = this.#open()
      const result =
        library instanceof LibraryFailure
          ? null
          : await this.#paperInfo.find(library, key, stillWanted)
      requireWanted(stillWanted)
      return this.#ready((ready) => ready.reply(result ?? 'failed'))
    }
  }
}

/** Undefined in every start that must not have a library. Then no table is ever created. */
export function createLibraryService(
  access: LibraryAccess,
  editions: LibraryEditions | undefined,
  options: Omit<LibraryServiceOptions, 'check' | 'editions' | 'onStep' | 'clock'>
): LibraryService | undefined {
  if (access.kind !== 'open' || !editions) return undefined
  return new LibraryService({
    ...options,
    editions,
    check: () => {
      access.check()
      checkSavedSources(access, options.repository)
    }
  })
}
