/**
 * A second statement of the rules of M3_CONTRACT.md, sections 9.4 to 9.6, for the random test. It
 * was written from the contract, uses plain lists instead of SQL, and shares no code with the
 * library. An undo here compares two complete states, and the library reverses a list of steps.
 */
export type State = 'new' | 'viewed' | 'saved' | 'dismissed'
export type Mark = 'saved' | 'queued' | 'read' | 'dismissed'
export type Outcome = 'done' | 'unchanged' | 'dismissed' | 'missing' | 'duplicate' | 'stale'

export interface ModelItem {
  readonly work: string
  state: State
  /** The time is not readable. It matters only for a saved or dismissed item. */
  broken: boolean
  seen: State
  before: State | null
  skipped: boolean
}
interface Values {
  bookmarked: boolean
  read: boolean
  projects: string[]
  notes: string[]
}
export interface ModelReader extends Values {
  readonly work: string
  readonly scope: string
  broken: boolean
  /** Null before the first takeover of the row. */
  seen: Values | null
  skipped: boolean
  wasBad: boolean
}
interface Note {
  readonly id: number
  text: string
  scopes: string[]
}
interface Work {
  exists: boolean
  saved: boolean
  queued: boolean
  read: boolean
  dismissed: boolean
  notes: Note[]
  /** The scopes for each project number. */
  projects: Record<number, string[]>
}
interface Data {
  items: Record<string, ModelItem>
  readers: Record<string, ModelReader>
  works: Record<string, Work>
  projects: Record<number, string>
}

/** Where the user acts: the open source, a report of a source, or one version. */
export type Origin =
  | { readonly kind: 'work'; readonly open: string | null }
  | { readonly kind: 'report'; readonly scope: string }
  | { readonly kind: 'item'; readonly itemId: string }

export type Edit =
  | { kind: 'mark'; work: string; origin: Origin; mark: Mark; value: boolean; opening: boolean }
  | { kind: 'member'; work: string; origin: Origin; project: string; value: boolean }
  | { kind: 'create'; name: string; first: { work: string; origin: Origin } | null }
  | { kind: 'rename'; project: string; name: string }
  | { kind: 'remove'; project: string }
  | { kind: 'add-note'; work: string; origin: Origin; text: string }
  | { kind: 'edit-note'; work: string; index: number; text: string | null }

const NOTHING: Values = { bookmarked: false, read: false, projects: [], notes: [] }
const MOST = 20
const copies = (list: readonly string[], text: string): number =>
  list.filter((entry) => entry === text).length
const same = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other)
const withScope = (scopes: readonly string[], scope: string): string[] =>
  [...new Set([...scopes, scope])].sort()
const valuesOf = ({ bookmarked, read, projects, notes }: Values): Values =>
  structuredClone({ bookmarked, read, projects, notes })

export class Model {
  data: Data = { items: {}, readers: {}, works: {}, projects: {} }
  skipped = 0
  #last = 0
  #undo: { before: Data; after: Data } | null = null

  /** `versions` names the items of each work. The first one that is not damaged stands for it. */
  constructor(private readonly versions: Readonly<Record<string, readonly string[]>>) {}

  /** Null when no version can be written. */
  shown(work: string, among = this.versions[work] ?? []): string | null {
    const isGood = (id: string) => among.includes(id) && !this.data.items[id]?.skipped
    return this.versions[work]?.find(isGood) ?? null
  }

  // ---------- What the old interface has

  item(id: string, work: string, state: State = 'new'): void {
    this.data.items[id] = {
      work,
      state,
      broken: false,
      seen: 'new',
      before: null,
      skipped: false
    }
    this.#work(work)
  }
  reader(scope: string, work: string): ModelReader {
    this.#work(work)
    return (this.data.readers[`${scope} ${work}`] ??= {
      ...structuredClone(NOTHING),
      work,
      scope,
      broken: false,
      seen: null,
      skipped: false,
      wasBad: false
    })
  }

  #work(key: string): Work {
    return (this.data.works[key] ??= {
      exists: false,
      saved: false,
      queued: false,
      read: false,
      dismissed: false,
      notes: [],
      projects: {}
    })
  }
  #itemsOf(work: string): ModelItem[] {
    return Object.values(this.data.items).filter((item) => item.work === work)
  }
  /** In the order of their scopes. */
  #readersOf(work: string): ModelReader[] {
    return Object.values(this.data.readers)
      .filter((row) => row.work === work)
      .sort((one, other) => (one.scope < other.scope ? -1 : 1))
  }

  /** Each real change of a value there ends the undo, also when a later one brings it back. */
  oldWrite(changed: boolean): void {
    if (changed) this.#undo = null
  }

  // ---------- The takeover

  takeOver(first = false): void {
    let changed = false
    this.skipped = 0
    const events: Record<string, Set<'saved' | 'dismissed' | 'read' | 'restored'>> = {}
    const event = (work: string, name: 'saved' | 'dismissed' | 'read' | 'restored') =>
      (events[work] ??= new Set()).add(name)

    for (const item of Object.values(this.data.items)) {
      if (item.broken && (item.state === 'saved' || item.state === 'dismissed')) {
        this.skipped += 1
        changed ||= !item.skipped
        item.skipped = true
        continue
      }
      const wasSkipped = item.skipped
      const seen = item.seen
      if (!wasSkipped && item.state === seen) continue
      changed = true
      item.skipped = false
      if (item.state === seen) continue
      item.seen = item.state
      item.before = item.state === 'dismissed' ? (first ? 'viewed' : seen) : null
      if (wasSkipped) continue
      if (item.state === 'saved' || item.state === 'dismissed') {
        this.#work(item.work).exists = true
        event(item.work, item.state)
      }
      if (seen === 'dismissed') event(item.work, 'restored')
    }

    for (const key of Object.keys(this.data.works)) {
      const work = this.#work(key)
      const atStart = work.notes.map(({ text }) => text)
      const added: { row: ModelReader; seen: Values }[] = []
      for (const row of this.#readersOf(key)) {
        if (row.broken) {
          this.skipped += 1
          changed ||= !row.skipped
          row.skipped = true
          row.wasBad = true
          row.seen ??= structuredClone(NOTHING)
          work.exists = true
          continue
        }
        if (row.seen && !row.skipped && same(valuesOf(row), row.seen)) continue
        changed = true
        const seen = row.seen ?? NOTHING
        work.exists = true
        if (!row.skipped) {
          if (row.bookmarked && !seen.bookmarked) event(key, 'saved')
          if (row.read && !seen.read) event(key, 'read')
        }
        added.push({ row, seen })
        row.skipped = false
        row.seen = valuesOf(row)
      }
      this.#addProjects(work, added)
      this.#addNotes(work, atStart, added)
    }

    for (const [key, names] of Object.entries(events)) {
      const work = this.#work(key)
      if (names.has('saved')) work.saved = true
      if (names.has('read')) work.read = true
      if (names.has('saved') || names.has('restored')) {
        work.dismissed = false
        if (!first) this.#restoreItems(key)
      } else if (names.has('dismissed')) work.dismissed = true
    }
    if (changed) this.#undo = null
  }

  #addProjects(work: Work, added: readonly { row: ModelReader; seen: Values }[]): void {
    for (const { row, seen } of added)
      for (const name of row.projects.filter((project) => !seen.projects.includes(project))) {
        const id = this.#projectId(name) ?? this.#addProject(name)
        work.projects[id] = withScope(work.projects[id] ?? [], row.scope)
      }
  }

  #addNotes(
    work: Work,
    atStart: readonly string[],
    added: readonly { row: ModelReader; seen: Values }[]
  ): void {
    const texts = new Set(added.flatMap(({ row }) => row.notes))
    const missing = new Map<string, number>()
    for (const text of texts) {
      const wanted = added.map(({ row, seen }) => {
        const now = copies(row.notes, text)
        return Math.min(now - copies(seen.notes, text), now - copies(atStart, text))
      })
      missing.set(text, Math.max(0, ...wanted))
    }
    // The first source that has a copy says where it goes.
    for (const { row } of added)
      row.notes.forEach((text, place) => {
        const have = work.notes.filter((note) => note.text === text).length
        const copy = copies(row.notes.slice(0, place + 1), text)
        if (copy <= have || !missing.get(text)) return
        missing.set(text, (missing.get(text) ?? 0) - 1)
        work.notes.push({ id: (this.#last += 1), text, scopes: [] })
      })
    for (const { row, seen } of added)
      for (const text of texts) {
        const now = copies(row.notes, text)
        if (now <= copies(seen.notes, text)) continue
        for (const note of work.notes.filter((entry) => entry.text === text).slice(0, now))
          note.scopes = withScope(note.scopes, row.scope)
      }
  }

  #restoreItems(work: string): void {
    for (const item of this.#itemsOf(work))
      if (item.state === 'dismissed' && !item.skipped) this.#setItem(item, item.before as State)
  }

  // ---------- The writes of the new interface

  /** The refusal keeps the takeover, and nothing else of the write. */
  edit(edit: Edit): Outcome {
    this.takeOver()
    const before = structuredClone(this.data)
    const outcome = this.#write(edit)
    if (outcome !== 'done') this.data = before
    else if (edit.kind !== 'add-note' && !(edit.kind === 'mark' && edit.opening))
      this.#undo = { before, after: structuredClone(this.data) }
    return outcome
  }

  #write(edit: Edit): Outcome {
    switch (edit.kind) {
      case 'mark':
        return this.#start(edit.work, edit.origin) ?? this.#mark(edit)
      case 'member': {
        const id = this.#projectId(edit.project)
        const missing = this.#start(edit.work, edit.origin)
        if (missing || id === null) return 'missing'
        const work = this.#work(edit.work)
        if (work.dismissed) return 'dismissed'
        if (id in work.projects === edit.value) return 'unchanged'
        if (edit.value) return this.#join(edit.work, edit.origin, id)
        delete work.projects[id]
        for (const row of this.#readersOf(edit.work)) this.#renameIn(row, edit.project, null)
        return 'done'
      }
      case 'create': {
        if (this.#isTaken(edit.name)) return 'duplicate'
        const id = this.#addProject(edit.name)
        if (!edit.first) return 'done'
        return (
          this.#start(edit.first.work, edit.first.origin) ??
          this.#join(edit.first.work, edit.first.origin, id)
        )
      }
      case 'rename':
      case 'remove': {
        const id = this.#projectId(edit.project)
        if (id === null) return 'missing'
        const name = edit.kind === 'rename' ? edit.name : null
        if (name === edit.project) return 'unchanged'
        if (name !== null && this.#isTaken(name, id)) return 'duplicate'
        if (name === null) {
          delete this.data.projects[id]
          for (const work of Object.values(this.data.works)) delete work.projects[id]
        } else this.data.projects[id] = name
        for (const row of Object.values(this.data.readers)) this.#renameIn(row, edit.project, name)
        return 'done'
      }
      case 'add-note': {
        const missing = this.#start(edit.work, edit.origin)
        if (missing) return missing
        const scope = this.#scope(edit.work, edit.origin)
        const scopes = scope === null ? [] : [scope]
        this.#work(edit.work).notes.push({ id: (this.#last += 1), text: edit.text, scopes })
        const row = this.#place(edit.work, scope)
        if (row && row.notes.length < MOST)
          this.#setReader(row, { notes: [...row.notes, edit.text] })
        return 'done'
      }
      case 'edit-note':
        return this.#editNote(edit.work, edit.index, edit.text)
    }
  }

  #start(key: string, origin: Origin): Outcome | null {
    const work = this.#work(key)
    if (origin.kind === 'item') {
      const item = this.data.items[origin.itemId]
      if (item?.work !== key || item.skipped) return 'missing'
    }
    if (!work.exists && origin.kind !== 'report' && this.#itemsOf(key).length === 0)
      return 'missing'
    work.exists = true
    return null
  }

  #scope(work: string, origin: Origin): string | null {
    if (origin.kind === 'report') return origin.scope
    if (origin.kind === 'item' || origin.open === null) return null
    return `${origin.open} ${work}` in this.data.readers ? origin.open : null
  }
  /** The old Reader row that a new entry goes to. */
  #place(work: string, scope: string | null): ModelReader | null {
    if (scope === null) return null
    const row = this.reader(scope, work)
    row.seen ??= structuredClone(NOTHING)
    return row.skipped ? null : row
  }

  #setItem(item: ModelItem, state: State): void {
    if (item.skipped) return
    item.before = state === 'dismissed' ? item.state : null
    item.state = state
    item.seen = state
    item.broken = false
  }
  #setReader(row: ModelReader, values: Partial<Values>): void {
    if (row.skipped) return
    Object.assign(row, structuredClone(values))
    row.seen = valuesOf(row)
  }

  #mark({ work: key, origin, mark, value }: Extract<Edit, { kind: 'mark' }>): Outcome {
    const work = this.#work(key)
    if (work.dismissed && (mark === 'saved' || mark === 'queued')) return 'dismissed'
    if (mark === 'read' && !key.startsWith('arxiv:')) return 'unchanged'
    if (work[mark] === value) return 'unchanged'
    work[mark] = value
    if (mark === 'saved') this.#markSaved(key, origin, value)
    if (mark === 'read') {
      if (!value) for (const row of this.#readersOf(key)) this.#setReader(row, { read: false })
      else {
        const row = this.#place(key, this.#scope(key, origin))
        if (row) this.#setReader(row, { read: true })
      }
    }
    if (mark === 'dismissed') {
      if (!value) this.#restoreItems(key)
      else
        for (const item of this.#itemsOf(key))
          if (item.state !== 'dismissed') this.#setItem(item, 'dismissed')
    }
    return 'done'
  }

  #markSaved(key: string, origin: Origin, value: boolean): void {
    if (!value) {
      for (const item of this.#itemsOf(key)) {
        if (item.state === 'saved') this.#setItem(item, 'viewed')
        if (item.before === 'saved' && !item.skipped) item.before = 'viewed'
      }
      for (const row of this.#readersOf(key)) this.#setReader(row, { bookmarked: false })
      return
    }
    const id =
      origin.kind === 'item'
        ? origin.itemId
        : origin.kind === 'work'
          ? (this.shown(key) ?? this.versions[key]?.[0])
          : null
    const item = id ? this.data.items[id] : undefined
    if (item) return this.#setItem(item, 'saved')
    const row = this.#place(key, this.#scope(key, origin))
    if (row) this.#setReader(row, { bookmarked: true })
  }

  projectNames(): string[] {
    return Object.values(this.data.projects)
  }
  #projectId(name: string): number | null {
    const found = Object.entries(this.data.projects).find(([, project]) => project === name)
    return found ? Number(found[0]) : null
  }
  #addProject(name: string): number {
    this.#last += 1
    this.data.projects[this.#last] = name
    return this.#last
  }
  #isTaken(name: string, except?: number): boolean {
    return Object.entries(this.data.projects).some(
      ([id, project]) => Number(id) !== except && project.toLowerCase() === name.toLowerCase()
    )
  }
  #join(key: string, origin: Origin, id: number): Outcome {
    const work = this.#work(key)
    if (work.dismissed) return 'dismissed'
    const scope = this.#scope(key, origin)
    work.projects[id] = scope === null ? [] : [scope]
    const row = this.#place(key, scope)
    const name = this.data.projects[id] as string
    if (row && row.projects.length < MOST && !row.projects.includes(name))
      this.#setReader(row, { projects: [...row.projects, name] })
    return 'done'
  }
  #renameIn(row: ModelReader, old: string, name: string | null): void {
    if (!row.projects.includes(old)) return
    const projects = row.projects.flatMap((project) =>
      project !== old ? [project] : name === null || row.projects.includes(name) ? [] : [name]
    )
    this.#setReader(row, { projects })
  }

  #editNote(key: string, index: number, text: string | null): Outcome {
    const { notes } = this.#work(key)
    const note = notes[index]
    if (!note) return 'missing'
    const old = note.text
    if (old === text) return 'unchanged'
    if (text === null) notes.splice(index, 1)
    else note.text = text
    const kept = notes.filter((entry) => entry.text === old).length
    const wanted = notes.filter((entry) => entry.text === text).length
    for (const row of this.#readersOf(key)) {
      const list = [...row.notes]
      for (let place = list.length - 1; place >= 0 && copies(list, old) > kept; place -= 1) {
        if (list[place] !== old) continue
        if (text !== null && copies(list, text) < wanted) list[place] = text
        else list.splice(place, 1)
      }
      if (!same(list, row.notes)) this.#setReader(row, { notes: list })
    }
    return 'done'
  }

  // ---------- The undo

  forgetUndo(): void {
    this.#undo = null
  }

  /** Puts back each field in which the two states of the write differ. */
  undo(): Outcome {
    this.takeOver()
    if (!this.#undo) return 'stale'
    const { before, after } = this.#undo
    this.#undo = null
    if (!same(before.projects, after.projects)) this.data.projects = before.projects
    for (const [id, item] of Object.entries(this.data.items))
      if (!same(before.items[id], after.items[id])) Object.assign(item, before.items[id])
    for (const [key, work] of Object.entries(this.data.works)) {
      const [was, written] = [before.works[key], after.works[key]]
      if (!written) continue
      for (const mark of ['saved', 'queued', 'read', 'dismissed'] as const)
        if ((was?.[mark] ?? false) !== written[mark]) work[mark] = was?.[mark] ?? false
      if (!same(was?.projects, written.projects)) work.projects = was?.projects ?? {}
      if (!same(was?.notes, written.notes)) {
        const known = new Set(written.notes.map(({ id }) => id))
        work.notes = [...(was?.notes ?? []), ...work.notes.filter(({ id }) => !known.has(id))]
      }
    }
    for (const [key, row] of Object.entries(this.data.readers)) {
      const written = after.readers[key]
      if (!written) continue
      const was = before.readers[key] ?? NOTHING
      const values: Partial<Values> = {}
      if (was.bookmarked !== written.bookmarked) values.bookmarked = was.bookmarked
      if (was.read !== written.read) values.read = was.read
      if (!same(was.projects, written.projects)) values.projects = was.projects
      if (!same(was.notes, written.notes)) {
        const notes = [...was.notes, ...row.notes.slice(written.notes.length)]
        if (notes.length <= MOST) values.notes = notes
      }
      if (Object.keys(values).length > 0) this.#setReader(row, values)
    }
    return 'done'
  }
}
