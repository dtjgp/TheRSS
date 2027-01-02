import type {
  ChangeResult,
  LibraryApi,
  LibraryChange,
  LibraryEntry,
  LibraryListRequest,
  LibraryPage,
  LibrarySearch,
  LibraryStatus,
  PaperInfoResult,
  Project,
  Reply,
  SearchScope,
  WorkKey,
  WorkMark,
  WorkNote,
  WorkRecord,
  WorkState,
  WorkVersion
} from '../../../../shared/library'
import {
  isLibraryNoteText,
  isLibraryProjectName,
  libraryArguments,
  LIBRARY_PAGE_SIZE,
  LIBRARY_WORK_NOTES_MAX,
  LIBRARY_WORK_PROJECTS_MAX
} from '../../../../shared/library'
import { FakeMethod } from '../today/fakeMethod.testSupport'
import { searchWorks, type FoundBySearch } from './fakeSearch.testSupport'

export const arxivKey = (arxivId: string): WorkKey => `arxiv:${arxivId}` as WorkKey
export const itemKey = (itemId: string): WorkKey => `item:${itemId}` as WorkKey

/** A stored work. `entry` and `versions` matter only to the pages that show more than the state. */
export interface FakeWork {
  marks: Record<WorkMark, boolean>
  projectIds: string[]
  notes: WorkNote[]
  analysisCount: number
  entry: Partial<Omit<LibraryEntry, 'state'>>
  versions: WorkVersion[]
  editions: string[]
  /** What an edition says about the paper where it differs from `entry`, by its date. */
  editionTexts: Readonly<Record<string, EditionText>>
  /** The title that the first write kept from a report. By default the one of `entry`. */
  keptTitle: LibraryEntry['title']
  /** Written once. It stays so when the last mark is gone, and then stands for itself. */
  isStored: boolean
  analyses: WorkRecord['analyses']
  /** The stored searches that found it, the newest first. Their items need not be stored. */
  found: readonly FoundBySearch[]
}

export type EditionText = Pick<LibraryEntry, 'reason' | 'priority'> & { readonly title: string }

const NO_MARKS = { saved: false, queued: false, read: false, dismissed: false }
const emptyWork = (): FakeWork => ({
  marks: { ...NO_MARKS },
  projectIds: [],
  notes: [],
  analysisCount: 0,
  entry: {},
  versions: [],
  editions: [],
  editionTexts: {},
  keptTitle: null,
  isStored: false,
  analyses: [],
  found: []
})
const KINDS: Readonly<Record<LibraryListRequest['type'], readonly string[] | null>> = {
  all: null,
  paper: ['paper'],
  code: ['repository', 'model', 'dataset'],
  article: ['article', 'post']
}
const READY: LibraryStatus = { phase: 'ready', outside: 0, skipped: 0 }

/** The number at the end makes a valid UUID that a failed test can show. */
export const uuid = (number: number): string =>
  `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`

/** The check of the main process at its border. `change` has it where its request is stored. */
const checked =
  <Name extends keyof LibraryApi>(name: Name, call: LibraryApi[Name]) =>
  (...args: Parameters<LibraryApi[Name]>): ReturnType<LibraryApi[Name]> =>
    (libraryArguments[name].safeParse(args).success
      ? Reflect.apply(call, undefined, args)
      : Promise.reject(new Error('Invalid library request'))) as ReturnType<LibraryApi[Name]>

/**
 * A synthetic library with the answers, the numbers and the one undo of the real service.
 * `e2e/unified-m3-base.spec.ts` sends the same requests to both and compares the replies.
 *
 * It is simpler than the real one in these points, so a page test proves nothing about them:
 * - Lists have the order of insertion, not the newest first. A work that left a list and came back
 *   while the user browses is shown again.
 * - Every origin is accepted, except an item in `unusable`, and a write to an unknown work creates
 *   it. The real service refuses with `missing` when the report, the search or the item does not
 *   belong to the work. A write from a search does not store its item as a version here.
 * - Nothing expires by itself: `changeOutside` stands for the other process.
 */
export class FakeLibrary {
  works = new Map<WorkKey, FakeWork>()
  projectNames = new Map<string, string>()
  status: LibraryStatus = READY
  private seq = 0
  private lastId = 0
  private undoable: { readonly id: string; readonly restore: () => void } | null = null
  private readonly undone = new Map<string, Reply<ChangeResult>>()
  private readonly named = new Map<string, LibraryChange>()
  private readonly added = new Map<string, string>()
  /** The numbers of deleted notes and projects are never used again. */
  private readonly removed = new Set<string>()
  /** Which cursors are still good: a restored work, an undo and another process end all lists. */
  private lists = 0
  /** What each first page began: a cursor is good only for its tab, its filters and its works. */
  private readonly browsed: {
    readonly request: string
    readonly lists: number
    readonly members: ReadonlySet<WorkKey>
  }[] = []
  /**
   * The items whose old row is damaged or became another paper. No write that starts from one of
   * them is stored, also not from a stored search, and a write from the work leaves them out.
   */
  readonly unusable = new Set<string>()
  /**
   * `total` can be more than the days of a report: a list at its limit proves nothing about the
   * days that it does not name, so the days that were known stay.
   *
   * The daily index. Papers that are only in a report are found after its run, also a failed one. */
  index: LibrarySearch['index'] = { state: 'none', done: 0, total: 0 }
  /** The papers that the wiki has; null while it cannot be read. */
  recorded: ReadonlySet<string> | null = new Set()

  readonly open = new FakeMethod<boolean, Reply<null>>(() => this.reply(null))
  readonly states = new FakeMethod<readonly WorkKey[], Reply<readonly WorkState[]>>((keys) =>
    this.reply(keys.map(this.stateOf))
  )
  readonly list = new FakeMethod<LibraryListRequest, Reply<LibraryPage | 'expired'>>((request) =>
    this.reply(this.pageOf(request))
  )
  readonly work = new FakeMethod<WorkKey, Reply<WorkRecord>>((key) => this.recordReply(key))
  readonly projects = new FakeMethod<void, Reply<readonly Project[]>>(() =>
    this.reply(this.projectList())
  )
  readonly search = new FakeMethod<
    { readonly query: string; readonly scope: SearchScope | 'all' },
    Reply<LibrarySearch>
  >(({ query, scope }) =>
    this.reply({ groups: searchWorks(this, query, scope), index: this.index })
  )
  readonly retryIndex = new FakeMethod<void, Reply<null>>(() => this.reply(null))
  readonly change = new FakeMethod<LibraryChange, Reply<ChangeResult>>((change) =>
    this.commit(change)
  )
  readonly undo = new FakeMethod<string, Reply<ChangeResult>>((id) => this.takeBack(id))
  readonly info = new FakeMethod<WorkKey, Reply<PaperInfoResult>>(() => this.reply('failed'))

  readonly api: LibraryApi = {
    open: this.open.invoke,
    states: checked('states', this.states.invoke),
    list: checked('list', this.list.invoke),
    work: checked('work', this.work.invoke),
    projects: () => this.projects.invoke(),
    search: checked('search', (query, scope) => this.search.invoke({ query, scope })),
    retryIndex: () => this.retryIndex.invoke(),
    change: this.change.invoke,
    undo: checked('undo', this.undo.invoke),
    fetchPaperInfo: checked('fetchPaperInfo', this.info.invoke)
  }

  /** Reads now, like the main process, so a held reply is older than what follows. */
  reply<T>(value: T | null): Reply<T> {
    const { status } = this
    return { seq: ++this.seq, status, value: status.phase === 'ready' ? value : null }
  }

  /** Changes a work without a request, before the test or as another process. */
  put(
    key: WorkKey,
    work: Partial<Omit<FakeWork, 'marks'>> & { marks?: Partial<FakeWork['marks']> }
  ) {
    const old = this.works.get(key) ?? emptyWork()
    this.works.set(key, { ...old, ...work, marks: { ...old.marks, ...work.marks } })
  }
  putNotes(key: WorkKey, texts: readonly string[]): void {
    this.put(key, { notes: texts.map((text) => this.note(text)) })
  }
  putProject(name: string): Project {
    const id = uuid(900_000 + ++this.lastId)
    this.projectNames.set(id, name)
    return this.projectList().find((project) => project.id === id)!
  }
  /** From an old report folder, which does not know when it was written. */
  note(text: string): WorkNote {
    return { id: uuid(++this.lastId), text, createdAt: null, updatedAt: null }
  }
  /** Each write has a later time. */
  private now(): string {
    return new Date(Date.UTC(2026, 11, 20) + ++this.lastId * 1000).toISOString()
  }
  /** Another process wrote: the undo is gone and every later reply says so. */
  changeOutside(write: () => void = () => undefined): void {
    write()
    this.undoable = null
    this.lists += 1
    if (this.status.phase === 'ready')
      this.status = { ...this.status, outside: this.status.outside + 1 }
  }
  fail(problem: Extract<LibraryStatus, { phase: 'failed' }>['problem'] = 'busy'): void {
    this.status = { phase: 'failed', problem, fault: null }
  }

  /** Completes one waiting write, by default the newest. */
  finishChange(index = this.change.count - 1): void {
    const call = this.change.calls[index]!
    call.reply(this.commit(call.args))
  }

  readonly marks = (key: WorkKey) => this.stateOf(key).marks
  readonly texts = (key: WorkKey) => this.works.get(key)?.notes.map(({ text }) => text) ?? []
  readonly changes = () => this.change.calls.map(({ args }) => args)

  readonly stateOf = (key: WorkKey): WorkState => {
    const { marks, projectIds, notes, analysisCount, isStored, versions } =
      this.works.get(key) ?? emptyWork()
    const nameOf = (id: string) => this.projectNames.get(id) ?? ''
    const byName = [...projectIds].sort((one, other) => (nameOf(one) < nameOf(other) ? -1 : 1))
    const has = Object.values(marks).includes(true) || projectIds.length + notes.length > 0
    return {
      ...{ key, marks, projectIds: byName, noteCount: notes.length, analysisCount },
      isStored: isStored || has || versions.length > 0
    }
  }
  readonly entryOf = (key: WorkKey): LibraryEntry => ({
    arxivId: key.startsWith('arxiv:') ? key.slice(6) : null,
    itemKind: 'paper',
    title: null,
    reason: null,
    priority: null,
    source: null,
    date: null,
    ...this.works.get(key)?.entry,
    state: this.stateOf(key)
  })
  recordReply(key: WorkKey): Reply<WorkRecord> {
    return this.reply(this.works.has(key) ? this.recordOf(key) : null)
  }
  private recordOf(key: WorkKey): WorkRecord {
    const { versions, editions, notes, analyses } = this.works.get(key) ?? emptyWork()
    return { entry: this.entryOf(key), versions, editions, notes, analyses }
  }
  projectList(): Project[] {
    return [...this.projectNames]
      .map(([id, name]) => ({
        id,
        name,
        count: [...this.works.values()].filter(
          ({ marks, projectIds }) => !marks.dismissed && projectIds.includes(id)
        ).length
      }))
      .sort((one, other) => (one.name < other.name ? -1 : 1))
  }
  /** A cursor names the browsing and its last row, so a row that left moves no other one. */
  private pageOf({ view, type, wiki, cursor }: LibraryListRequest): LibraryPage | 'expired' {
    const request = JSON.stringify([view, type, wiki])
    const [, begun, last] = /^(\d+) (.+)$/u.exec(cursor ?? '') ?? []
    const known = this.browsed[Number(begun)]
    if (cursor !== null && (known?.request !== request || known.lists !== this.lists))
      return 'expired'
    const wikiReadable = this.recorded !== null
    if (wiki !== 'all' && !wikiReadable)
      return { entries: [], total: 0, others: 0, next: null, wikiReadable }
    const keys = [...this.works.keys()]
    const inView = keys.filter((key) => {
      const { marks, projectIds, analysisCount } = this.stateOf(key)
      if (view === 'dismissed') return marks.dismissed
      if (marks.dismissed) return false
      if (view === 'analyzed') return analysisCount > 0
      return typeof view === 'object' ? projectIds.includes(view.projectId) : marks[view]
    })
    const browse = known ?? { request, lists: this.lists, members: new Set(inView) }
    const number = known ? Number(begun) : this.browsed.push(browse) - 1
    const shown = inView.filter((key) => {
      const { arxivId, itemKind } = this.entryOf(key)
      const isRecorded = arxivId !== null && this.recorded?.has(arxivId) === true
      return (
        browse.members.has(key) &&
        KINDS[type]?.includes(itemKind) !== false &&
        (wiki === 'all' || isRecorded === (wiki === 'recorded'))
      )
    })
    const after = keys.indexOf(last as WorkKey)
    const rest = shown.filter((key) => keys.indexOf(key) > after)
    const page = rest.slice(0, LIBRARY_PAGE_SIZE)
    return {
      entries: page.map(this.entryOf),
      total: shown.length,
      others: shown.filter((key) => this.entryOf(key).itemKind !== 'paper').length,
      next: rest.length > page.length ? `${number} ${page.at(-1)}` : null,
      wikiReadable
    }
  }

  /** What the real service does with a request that reached it. */
  commit(sent: LibraryChange): Reply<ChangeResult> {
    // The same check at the border, which also trims a name. A failed library stores nothing.
    const parsed = libraryArguments.change.safeParse([sent])
    if (!parsed.success) throw new Error('Invalid library request')
    if (this.status.phase !== 'ready') return this.reply<ChangeResult>(null)
    const [change] = parsed.data
    const { works, projectNames } = this
    const before = { works: structuredClone(works), names: new Map(projectNames) }
    const addition =
      change.kind === 'add-note'
        ? { id: change.noteId, content: `${change.key} ${change.text}` }
        : change.kind === 'create-project'
          ? { id: change.projectId, content: `${change.first?.key ?? ''} ${change.name}` }
          : null
    const known = addition ? this.added.get(addition.id) : undefined
    if (known !== undefined)
      return this.answer(
        change,
        known === addition?.content ? { changeId: null } : { reason: 'conflict' }
      )
    const isUsed = addition !== null && this.removed.has(addition.id)
    const reason = isUsed ? 'conflict' : this.write(change)
    if (reason) {
      this.works = before.works
      this.projectNames = before.names
      return this.answer(change, { reason })
    }
    this.keep(change)
    if (addition) this.added.set(addition.id, addition.content)
    if (addition?.id && change.kind === 'add-note') return this.answer(change, { changeId: null })
    if (change.kind === 'mark' && change.by === 'opening')
      return this.answer(change, { changeId: null })
    if (change.kind === 'delete-note') this.removed.add(change.noteId)
    if (change.kind === 'delete-project') this.removed.add(change.projectId)
    if (change.kind === 'mark' && change.mark === 'dismissed' && !change.value) this.lists += 1
    const id = uuid(500_000 + ++this.lastId)
    this.named.set(id, change)
    this.undoable = { id, restore: this.reversal(change, before) }
    return this.answer(change, { changeId: id })
  }

  /** The first write stores the work, with the title of its report or of the newest one. */
  private keep(change: LibraryChange): void {
    const target = change.kind === 'create-project' ? change.first : change
    if (!target || !('origin' in target)) return
    const { key, origin } = target
    const work = this.works.get(key) ?? emptyWork()
    if (work.isStored) return
    const from =
      origin.kind === 'report'
        ? ({ report: origin.report, date: origin.date } as const)
        : ({ report: 'daily', date: work.editions[0] ?? '' } as const)
    const text = from.report === 'daily' ? work.editionTexts[from.date]?.title : undefined
    this.put(key, {
      isStored: true,
      ...(text !== undefined && !work.keptTitle ? { keptTitle: { text, from } } : {})
    })
  }

  /** Only what the change wrote goes back; a later note or an opened paper stays. */
  private reversal(
    change: LibraryChange,
    before: { readonly works: Map<WorkKey, FakeWork>; readonly names: Map<string, string> }
  ): () => void {
    const old = (key: WorkKey) => before.works.get(key) ?? emptyWork()
    return () => {
      if ('projectId' in change) {
        const name = before.names.get(change.projectId)
        if (name === undefined) this.projectNames.delete(change.projectId)
        else this.projectNames.set(change.projectId, name)
        for (const [key, work] of this.works)
          this.put(key, { ...work, projectIds: old(key).projectIds })
        return
      }
      const { key } = change
      const work = this.works.get(key) ?? emptyWork()
      if (change.kind === 'mark') {
        const { marks, versions } = old(key)
        const wasSaved = (id: string) => versions.find(({ itemId }) => itemId === id)?.saved
        this.put(key, {
          marks: { [change.mark]: marks[change.mark] },
          versions: work.versions.map((version) => ({
            ...version,
            saved: wasSaved(version.itemId) ?? version.saved
          }))
        })
        return
      }
      const { notes } = old(key)
      const added = work.notes.filter(({ id }) => !notes.some((note) => note.id === id))
      this.put(key, { notes: [...notes, ...added] })
    }
  }

  /** The number is used once, and asking again gives the same reply, also after a refusal. */
  takeBack(id: string): Reply<ChangeResult> {
    if (this.status.phase !== 'ready') return this.reply<ChangeResult>(null)
    const known = this.undone.get(id)
    if (known) return known
    const change = this.named.get(id) ?? null
    const isGood = this.undoable?.id === id
    if (isGood) {
      this.undoable!.restore()
      this.undoable = null
      this.lists += 1
    }
    const reply = this.answer(change, isGood ? { changeId: null } : { reason: 'stale' })
    this.undone.set(id, reply)
    return reply
  }

  private answer(
    change: LibraryChange | null,
    end:
      | { readonly changeId: string | null }
      | { readonly reason: Extract<ChangeResult, { result: 'refused' }>['reason'] }
  ): Reply<ChangeResult> {
    const key =
      change === null
        ? null
        : change.kind === 'create-project'
          ? (change.first?.key ?? null)
          : 'key' in change
            ? change.key
            : null
    const isNote = change?.kind.endsWith('note')
    const hasProjects =
      change && ('projectId' in change || (change.kind === 'mark' && change.mark === 'dismissed'))
    return this.reply<ChangeResult>({
      ...('reason' in end ? { result: 'refused', ...end } : { result: 'done', ...end }),
      works: key ? [this.stateOf(key)] : [],
      projects: hasProjects ? this.projectList() : null,
      notes: isNote && key ? [...(this.works.get(key)?.notes ?? [])] : null
    })
  }

  /** Saving stores one version, the one of the origin or the first usable one. */
  private savedVersions({ key, origin, value }: Extract<LibraryChange, { kind: 'mark' }>) {
    const versions = this.works.get(key)?.versions ?? []
    const usable = versions.filter(({ itemId }) => !this.unusable.has(itemId))
    const chosen =
      origin.kind === 'work' ? usable[0]?.itemId : 'itemId' in origin ? origin.itemId : undefined
    return versions.map((version) =>
      usable.includes(version) && (!value || version.itemId === chosen)
        ? { ...version, saved: value }
        : version
    )
  }

  private write(change: LibraryChange) {
    const { projectNames } = this
    const taken = (name: string, except: string) =>
      [...projectNames].some(
        ([id, other]) => id !== except && other.toLowerCase() === name.toLowerCase()
      )
    const join = (key: WorkKey, projectId: string) => {
      const { marks, projectIds } = this.stateOf(key)
      if (marks.dismissed) return 'dismissed'
      if (projectIds.length >= LIBRARY_WORK_PROJECTS_MAX) return 'limit'
      this.put(key, { projectIds: [...projectIds, projectId] })
      return null
    }
    const origin =
      change.kind === 'create-project'
        ? change.first?.origin
        : 'origin' in change
          ? change.origin
          : undefined
    if (origin && 'itemId' in origin && this.unusable.has(origin.itemId)) return 'missing'
    switch (change.kind) {
      case 'mark': {
        const { key, mark, value } = change
        const { marks } = this.stateOf(key)
        if (marks.dismissed && (mark === 'saved' || mark === 'queued')) return 'dismissed'
        // Only a paper can be read.
        const isRefused = mark === 'read' && this.entryOf(key).itemKind !== 'paper'
        if (isRefused || marks[mark] === value) return 'unchanged'
        this.put(key, {
          marks: { [mark]: value },
          ...(mark === 'saved' ? { versions: this.savedVersions(change) } : {})
        })
        return null
      }
      case 'member': {
        const { key, projectId, value } = change
        const { marks, projectIds } = this.stateOf(key)
        if (!projectNames.has(projectId)) return 'missing'
        if (marks.dismissed) return 'dismissed'
        if (projectIds.includes(projectId) === value) return 'unchanged'
        if (value) return join(key, projectId)
        this.put(key, { projectIds: projectIds.filter((id) => id !== projectId) })
        return null
      }
      case 'create-project': {
        const { projectId, name, first } = change
        if (projectNames.has(projectId)) return 'conflict'
        if (!isLibraryProjectName(name)) return 'limit'
        if (taken(name, projectId)) return 'duplicate'
        projectNames.set(projectId, name)
        return first ? join(first.key, projectId) : null
      }
      case 'rename-project': {
        const { projectId, name } = change
        if (!projectNames.has(projectId)) return 'missing'
        if (projectNames.get(projectId) === name) return 'unchanged'
        if (!isLibraryProjectName(name)) return 'limit'
        if (taken(name, projectId)) return 'duplicate'
        projectNames.set(projectId, name)
        return null
      }
      case 'delete-project': {
        const { projectId } = change
        if (!projectNames.delete(projectId)) return 'missing'
        for (const [key, { projectIds }] of this.works)
          this.put(key, { projectIds: projectIds.filter((id) => id !== projectId) })
        return null
      }
      case 'add-note': {
        const { key, noteId, text } = change
        const notes = this.works.get(key)?.notes ?? []
        if ([...this.works.values()].some((work) => work.notes.some(({ id }) => id === noteId)))
          return 'conflict'
        if (!isLibraryNoteText(text) || notes.length >= LIBRARY_WORK_NOTES_MAX) return 'limit'
        this.put(key, {
          notes: [...notes, { id: noteId, text, createdAt: this.now(), updatedAt: null }]
        })
        return null
      }
      case 'edit-note':
      case 'delete-note': {
        const { key, noteId, expected } = change
        const notes = this.works.get(key)?.notes ?? []
        const note = notes.find(({ id }) => id === noteId)
        if (!note) return 'missing'
        if (change.kind === 'edit-note' && note.text === change.text) return 'unchanged'
        if (note.text !== expected) return 'conflict'
        if (change.kind === 'edit-note' && !isLibraryNoteText(change.text)) return 'limit'
        this.put(key, {
          notes:
            change.kind === 'edit-note'
              ? notes.map((old) =>
                  old === note ? { ...old, text: change.text, updatedAt: this.now() } : old
                )
              : notes.filter((old) => old !== note)
        })
        return null
      }
    }
  }
}
