import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { ChangeResult, LibraryChange, WorkKey, WorkOrigin } from '../../../shared/library'
import { A, B, Lab, day, refusal } from './lab.testSupport'
import { Model, type Edit, type Origin, type State } from './model.testSupport'
import { findInLibrary } from './search'

const P = 'arxiv:2612.00001'
const Q = 'arxiv:2612.00002'
const REPOSITORY = 'item:tool'
const TEXTS = ['X', 'Y', 'Z', 'x']
const SUMMARIES = ['One', 'Two']
const NAMES = ['Edge', 'edge', 'Grid', 'Chip', 'Core', 'Audio', 'Radio', 'Power', 'Depth']
const ITEMS: Readonly<Record<string, readonly string[]>> = {
  [P]: ['p1', 'p2', 'p3'],
  [Q]: [],
  [REPOSITORY]: ['tool']
}
const WORKS = Object.keys(ITEMS)
const FULL = Array.from({ length: 18 }, (_value, index) => `Filler ${index}`)
const arxivId = (work: string): string => work.slice('arxiv:'.length)

/** Mulberry32. The same seed gives the same operations on every computer. */
function generator(seed: number) {
  let state = seed
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
  return {
    chance: (part: number): boolean => next() < part,
    pick: <T>(values: readonly T[]): T => values[Math.floor(next() * values.length)] as T
  }
}

class Pair {
  readonly lab = new Lab()
  readonly model = new Model({ [P]: ['p2', 'p1', 'p3'], [REPOSITORY]: ['tool'] })
  readonly random: ReturnType<typeof generator>
  readonly seen = new Map<string, number>()
  readonly summaries = new Map<string, string>()
  #lastChange: string | null = null

  constructor(seed: number) {
    this.random = generator(seed)
    const { lab, model } = this
    lab.item('p1', { externalId: '2612.00001v1', triage: 'saved' })
    lab.item('p2', { externalId: '2612.00001v2' })
    lab.item('p3', { externalId: '2612.00001', source: 'folo:64', triage: 'dismissed' })
    lab.item('tool', { source: 'github', kind: 'repository' })
    model.item('p1', P, 'saved')
    model.item('p2', P)
    model.item('p3', P, 'dismissed')
    model.item('tool', REPOSITORY)
    for (const [scope, work, notes, projects] of [
      [A, P, [...FULL, 'X'], ['Edge', ...FULL]],
      [B, P, ['X', 'X', 'Y'], ['Edge']],
      [B, Q, [], []]
    ] as const) {
      lab.reader(scope, arxivId(work), { notes, projects, read: scope === B })
      Object.assign(model.reader(scope, work), {
        notes: [...notes],
        projects: [...projects],
        read: scope === B
      })
    }
    const versions = [
      { id: 'p1', externalId: '2612.00001v1' },
      { id: 'p2', externalId: '2612.00001v2' },
      { id: 'tool', source: 'github', kind: 'repository' }
    ]
    SUMMARIES.forEach((summary, index) =>
      lab.session(
        summary,
        day(1 + index),
        versions.map((version) => ({ ...version, summary }))
      )
    )
    for (const { id } of versions) this.summaries.set(id, `Summary of ${id}`)
    lab.open()
    model.takeOver(true)
    this.compare()
  }

  count(name: string): void {
    this.seen.set(name, (this.seen.get(name) ?? 0) + 1)
  }

  // ---------- The old interface. It writes only its own tables.

  oldEdit(): void {
    const { random, lab, model } = this
    this.count('old')
    if (random.chance(0.1)) return this.#oldContent()
    if (random.chance(0.35)) {
      const id = random.pick(['p1', 'p2', 'p3', 'tool'])
      const item = model.data.items[id]!
      const was = item.state
      if (random.chance(0.25)) item.broken = !item.broken
      else item.state = random.pick<State>(['new', 'viewed', 'saved', 'dismissed'])
      lab.sql(
        'UPDATE discovery_item SET triage_state = ?, triage_updated_at = ? WHERE id = ?',
        item.state,
        item.broken ? 'never' : day(20),
        id
      )
      model.oldWrite(item.state !== was)
      return
    }
    const row = model.reader(random.pick([A, B]), random.pick([P, Q]))
    const was = JSON.stringify([row.bookmarked, row.read, row.notes, row.projects])
    const action = random.pick([
      'mark',
      'mark',
      'note',
      'note',
      'note',
      'project',
      'project',
      'bad'
    ])
    if (action === 'mark') {
      if (random.chance(0.5)) row.bookmarked = !row.bookmarked
      else row.read = !row.read
    } else if (action === 'bad') row.broken = !row.broken
    else if (action === 'note') row.notes = this.#editList(row.notes, TEXTS, true)
    else row.projects = this.#editList(row.projects, NAMES, false)
    const { bookmarked, read, notes, projects } = row
    const at = row.broken ? 'never' : day(20)
    lab.reader(row.scope, arxivId(row.work), { bookmarked, read, notes, projects, at })
    model.oldWrite(was !== JSON.stringify([bookmarked, read, notes, projects]))
  }

  /** A refresh or a save of the old interface in this process, often with the same content. */
  #oldContent(): void {
    const { random, lab, model } = this
    const id = random.pick(['p1', 'p2', 'tool'])
    const summary = random.pick([...SUMMARIES, this.summaries.get(id)!])
    const isSame = summary === this.summaries.get(id)
    const item = model.data.items[id]!
    let isChanged = !isSame
    if (random.chance(0.5) && SUMMARIES.includes(summary)) {
      lab.repository.saveDiscoverResult(summary, id, day(20))
      isChanged ||= item.state !== 'saved'
      Object.assign(item, { state: 'saved', broken: false })
    } else {
      const known = lab.repository.getDiscoveryRecord(id)!
      const ranked = { item: { ...known, summary }, score: 1, excluded: false, reasons: [] }
      lab.repository.replaceDailySourceItems(known.source, [ranked], day(20))
    }
    this.summaries.set(id, summary)
    model.oldWrite(isChanged)
    this.count(isChanged ? 'content: changed' : 'content: same')
  }

  #editList(list: readonly string[], pool: readonly string[], repeats: boolean): string[] {
    const { random } = this
    const text = random.pick(pool)
    const action = random.pick(['add', 'add', 'remove', 'replace', 'turn'])
    if (action === 'turn') return [...list].reverse()
    if (action === 'remove') return list.filter((_entry, index) => index !== list.length - 1)
    if (!repeats && list.includes(text)) return list.filter((entry) => entry !== text)
    if (action === 'add') return list.length < 20 ? [...list, text] : [...list]
    return list.length === 0 ? [text] : [...list.slice(0, -1), text]
  }

  // ---------- The new interface

  #origin(work: string): Origin {
    const { random } = this
    const items = ITEMS[work]!
    if (work !== REPOSITORY && random.chance(0.4))
      return { kind: 'report', scope: random.pick([A, B]) }
    if (items.length > 0 && random.chance(0.4)) return { kind: 'item', itemId: random.pick(items) }
    return { kind: 'work', open: random.pick([A, B, null]) }
  }

  #edit(): Edit {
    const { random, model } = this
    const work = random.pick([P, P, ...WORKS])
    const origin = this.#origin(work)
    const projects = model.projectNames().filter((name) => !name.startsWith('Filler'))
    const project = random.pick(projects.length > 0 ? projects : ['None'])
    switch (
      random.pick(['mark', 'mark', 'mark', 'add', 'add', 'text', 'text', 'member', 'project'])
    ) {
      case 'mark': {
        const mark = random.pick(['saved', 'queued', 'read', 'dismissed'] as const)
        const opening = mark === 'read' && random.chance(0.5)
        const value = opening || !(model.data.works[work]?.[mark] ?? false)
        return { kind: 'mark', work, origin, mark, value: random.chance(0.9) === value, opening }
      }
      case 'add':
        return { kind: 'add-note', work, origin, text: random.pick(TEXTS) }
      case 'text': {
        const last = (model.data.works[work]?.notes.length ?? 0) - 1
        // Mostly the later notes, because the first ones are the fillers.
        const index = Math.max(0, last - random.pick([0, 0, 1, 2, 3, 19]))
        return { kind: 'edit-note', work, index, text: random.pick([null, ...TEXTS]) }
      }
      case 'member': {
        const isMember = random.chance(0.5)
        return { kind: 'member', work, origin, project, value: isMember }
      }
      default: {
        const name = random.pick(NAMES)
        if (random.chance(0.4)) return { kind: 'rename', project, name }
        if (random.chance(0.3)) return { kind: 'remove', project }
        return { kind: 'create', name, first: random.chance(0.6) ? { work, origin } : null }
      }
    }
  }

  /** What a search result shows is what a save from it stores, as the model says. */
  searchEdit(): void {
    const { lab, model, random } = this
    this.sync()
    const work = random.pick([P, P, Q, REPOSITORY])
    const id = random.pick(ITEMS[work]!)
    const isNumber = work === Q || (work === P && random.chance(0.4))
    const [query, among] = isNumber ? [arxivId(work), ITEMS[work]!] : [`Title of ${id}`, [id]]
    const { groups } = findInLibrary(lab.library.tables, query, 'all', () => null)
    const hits = groups
      .filter(({ group }) => group === 'saved' || group === 'other')
      .flatMap((group) => group.hits)
      .flatMap((hit) => (hit.kind === 'work' && hit.entry.state.key === work ? [hit] : []))
    const { saved, queued, read, dismissed, notes, projects, exists } = model.data.works[work]!
    const isMarked = [saved, queued, read, dismissed, notes.length, Object.keys(projects).length]
    const shown = model.shown(work, among)
    const isFound = exists && isMarked.some(Boolean) && (isNumber || shown !== null)
    const origin: Origin =
      shown === null ? { kind: 'work', open: null } : { kind: 'item', itemId: shown }
    expect([query, hits.map((hit) => hit.origin)]).toEqual([
      query,
      isFound ? [shown === null ? { kind: 'work' } : origin] : []
    ])
    if (!isFound) return
    const edit = { kind: 'mark', work, origin, mark: 'saved', value: true, opening: false } as const
    this.newEdit(edit)
    const titles = lab.rows('SELECT title FROM discovery_item WHERE id = ?', shown ?? '')
    const row = lab.rows('SELECT fallback_title FROM library_work WHERE work_key = ?', work)[0]
    const title = hits[0]?.entry.title?.text ?? null
    expect(title).toBe(shown === null ? row?.['fallback_title'] : titles[0]?.['title'])
    this.count(shown === null ? 'search: no version' : 'search: a version')
    if (shown !== null && shown !== ITEMS[work]![1]) this.count('search: another version')
  }

  newEdit(given?: Edit): void {
    const { lab, model } = this
    // Reads the numbers of the notes and projects. This takes over what the old interface did.
    this.sync()
    if (!given && this.random.chance(0.3)) this.oldEdit()
    const edit = given ?? this.#edit()
    const old =
      edit.kind === 'edit-note' ? model.data.works[edit.work]?.notes[edit.index]?.text : undefined
    const [change, origin] = this.#change(edit, old)
    if (!change) return
    const scope = origin?.kind === 'report' ? origin.scope : null
    const result = lab.change(change, {
      openScope: origin?.kind === 'work' ? origin.open : null,
      report:
        scope === null || change.kind === 'delete-note' || change.kind === 'edit-note'
          ? null
          : {
              scope,
              arxivId: arxivId(this.#workOf(edit)),
              title: 'Title',
              report: 'daily',
              date: '2026-12-20'
            }
    })
    const outcome = model.edit(edit)
    expect([edit, refusal(result)]).toEqual([edit, outcome])
    this.count(`${edit.kind}: ${outcome}`)
    if (result.result === 'done' && result.changeId) this.#lastChange = result.changeId
    this.compare()
    if (old !== undefined && outcome === 'done') this.#requireNoOldCopy(this.#workOf(edit), old)
  }

  #workOf(edit: Edit): string {
    if ('work' in edit) return edit.work
    return edit.kind === 'create' && edit.first ? edit.first.work : P
  }

  #change(edit: Edit, old: string | undefined): [LibraryChange | null, Origin | null] {
    const { lab } = this
    const originOf = (work: string, origin: Origin): WorkOrigin =>
      origin.kind === 'work'
        ? { kind: 'work' }
        : origin.kind === 'item'
          ? origin
          : {
              kind: 'report',
              ticket: `1.${'a'.repeat(64)}`,
              arxivId: arxivId(work),
              report: 'daily',
              date: '2026-12-20'
            }
    const projectId = (name: string): string =>
      String(lab.rows('SELECT id FROM library_project WHERE name = ?', name)[0]?.['id'] ?? 'none')
    switch (edit.kind) {
      case 'mark': {
        const { work, mark, value, opening } = edit
        const by = opening ? 'opening' : 'user'
        const origin = originOf(work, edit.origin)
        return [{ kind: 'mark', key: work as WorkKey, origin, mark, value, by }, edit.origin]
      }
      case 'member': {
        const { work, value } = edit
        const origin = originOf(work, edit.origin)
        const id = projectId(edit.project)
        return [{ kind: 'member', key: work as WorkKey, origin, projectId: id, value }, edit.origin]
      }
      case 'create': {
        const { first, name } = edit
        const on = first && {
          key: first.work as WorkKey,
          origin: originOf(first.work, first.origin)
        }
        const origin = first?.origin ?? null
        return [{ kind: 'create-project', projectId: randomUUID(), name, first: on }, origin]
      }
      case 'rename':
        return [
          { kind: 'rename-project', projectId: projectId(edit.project), name: edit.name },
          null
        ]
      case 'remove':
        return [{ kind: 'delete-project', projectId: projectId(edit.project) }, null]
      case 'add-note': {
        const { work, text } = edit
        const origin = originOf(work, edit.origin)
        return [
          { kind: 'add-note', key: work as WorkKey, origin, noteId: randomUUID(), text },
          edit.origin
        ]
      }
      case 'edit-note': {
        const key = edit.work as WorkKey
        const note = lab.rows(
          'SELECT id FROM library_note WHERE work_key = ? ORDER BY position, id',
          key
        )[edit.index]
        if (!note || old === undefined) return [null, null]
        const noteId = String(note['id'])
        return edit.text === null
          ? [{ kind: 'delete-note', key, noteId, expected: old }, null]
          : [{ kind: 'edit-note', key, noteId, expected: old, text: edit.text }, null]
      }
    }
  }

  undo(): void {
    if (!this.#lastChange) return
    const outcome = this.model.undo()
    const result = this.lab.library.undo(this.#lastChange).value as ChangeResult
    this.#lastChange = null
    expect(refusal(result)).toBe(outcome)
    this.count(`undo: ${outcome}`)
    this.compare()
  }

  restart(): void {
    this.lab.restart()
    this.model.forgetUndo()
    this.model.takeOver()
    this.#lastChange = null
    this.count('restart')
    this.compare()
  }

  // ---------- The invariants of D19

  sync(): void {
    const { lab, model } = this
    const before = this.#holdings()
    lab.library.takeOver(true)
    model.takeOver()
    this.compare()
    const after = this.#holdings()
    for (const [name, count] of before)
      expect([name, (after.get(name) ?? 0) >= count]).toEqual([name, true])
    const [rows, old] = [lab.newRows(), lab.oldRows()]
    lab.library.takeOver(true)
    expect(lab.newRows()).toEqual(rows)
    expect(lab.oldRows()).toBe(old)
    for (const row of lab.rows('SELECT projects_json, notes_json FROM reader_paper_state'))
      for (const list of Object.values(row))
        expect((JSON.parse(String(list)) as string[]).length).toBeLessThanOrEqual(20)
  }

  /** How many of each mark, note, membership, project and origin the new tables have. */
  #holdings(): Map<string, number> {
    const found = new Map<string, number>()
    const add = (name: string): void => void found.set(name, (found.get(name) ?? 0) + 1)
    for (const work of this.lab.rows('SELECT * FROM library_work'))
      for (const mark of ['saved_at', 'to_read_at', 'read_at'])
        if (work[mark] !== null) add(`${mark} ${work['work_key']}`)
    for (const table of ['library_note', 'library_project_work'])
      for (const row of this.lab.rows(`SELECT * FROM ${table}`)) {
        const name = `${row['work_key']} ${row['id'] ?? row['project_id']} ${row['body'] ?? ''}`
        add(name)
        for (const scope of JSON.parse(String(row['scopes_json'])) as string[])
          add(`${name} ${scope}`)
      }
    for (const { id, name } of this.lab.rows('SELECT * FROM library_project')) add(`${id} ${name}`)
    return found
  }

  #requireNoOldCopy(work: string, text: string): void {
    const kept = this.lab.notes(work.replace('arxiv:', '').replace('item:', ''))
    const count = (list: readonly string[]) => list.filter((entry) => entry === text).length
    for (const row of Object.values(this.model.data.readers))
      if (row.work === work && !row.wasBad)
        expect(count(row.notes)).toBeLessThanOrEqual(count(kept))
  }

  /** Every value except the times and the random numbers. */
  compare(): void {
    const { lab, model } = this
    const { data } = model
    const { status } = lab.library
    const actual = {
      skipped: status.phase === 'ready' ? status.skipped : -1,
      projects: lab.rows('SELECT name FROM library_project').map(({ name }) => String(name)),
      works: lab.rows('SELECT * FROM library_work ORDER BY work_key').map((work) => [
        work['work_key'],
        ...['saved_at', 'to_read_at', 'read_at', 'dismissed_at'].map((at) => work[at] !== null),
        lab
          .rows(
            `SELECT body, scopes_json FROM library_note WHERE work_key = ?
               ORDER BY position, id`,
            work['work_key']!
          )
          .map((note) => `${note['body']} ${note['scopes_json']}`),
        lab
          .rows(
            `SELECT p.name, m.scopes_json FROM library_project_work m
               JOIN library_project p ON p.id = m.project_id WHERE m.work_key = ?`,
            work['work_key']!
          )
          .map((member) => `${member['name']} ${member['scopes_json']}`)
          .sort()
      ]),
      items: lab
        .rows(
          `SELECT d.id, d.triage_state, d.triage_updated_at = 'never' AS broken, l.seen_triage,
                  l.before_dismiss, l.skipped
           FROM discovery_item d JOIN library_item l ON l.item_id = d.id ORDER BY d.id`
        )
        .map((row) => Object.values(row)),
      readers: lab
        .rows(
          `SELECT r.scope, l.work_key, r.updated_at = 'never' AS broken, l.skipped, r.bookmarked,
                  r.is_read, r.projects_json, r.notes_json, l.bookmarked AS b, l.is_read AS r,
                  l.projects_json AS p, l.notes_json AS n
           FROM reader_paper_state r
           JOIN library_reader l ON l.scope = r.scope AND l.arxiv_id = r.arxiv_id
           ORDER BY r.scope, l.work_key`
        )
        .map((row) => Object.values(row))
    }
    const values = (row: {
      bookmarked: boolean
      read: boolean
      projects: string[]
      notes: string[]
    }) => [
      Number(row.bookmarked),
      Number(row.read),
      JSON.stringify(row.projects),
      JSON.stringify(row.notes)
    ]
    expect({ ...actual, projects: actual.projects.sort() }).toEqual({
      skipped: model.skipped,
      projects: model.projectNames().sort(),
      works: Object.entries(data.works)
        .filter(([, work]) => work.exists)
        .sort(([one], [other]) => (one < other ? -1 : 1))
        .map(([key, work]) => [
          key,
          work.saved,
          work.queued,
          work.read,
          work.dismissed,
          work.notes.map(({ text, scopes }) => `${text} ${JSON.stringify(scopes)}`),
          Object.entries(work.projects)
            .map(([id, scopes]) => `${data.projects[Number(id)]} ${JSON.stringify(scopes)}`)
            .sort()
        ]),
      items: Object.entries(data.items)
        .sort(([one], [other]) => (one < other ? -1 : 1))
        .map(([id, item]) => [
          id,
          item.state,
          Number(item.broken),
          item.seen,
          item.before,
          Number(item.skipped)
        ]),
      readers: Object.values(data.readers)
        .sort((one, other) =>
          `${one.scope} ${one.work}` < `${other.scope} ${other.work}` ? -1 : 1
        )
        .map((row) => [
          row.scope,
          row.work,
          Number(row.broken),
          Number(row.skipped),
          ...values(row),
          ...values(row.seen!)
        ])
    })
  }
}

describe('D19: random operations against a model that was written separately', () => {
  it.each([20261228, 1, 77, 4096])(
    'every step agrees and keeps the invariants with the seed %i',
    (seed) => {
      const pair = new Pair(seed)
      for (let step = 0; step < 900; step += 1) {
        const { random } = pair
        try {
          if (random.chance(0.25)) {
            // One edit, or several between two takeovers.
            const edits = random.pick([1, 1, 2, 3, 5])
            for (let edit = 0; edit < edits; edit += 1) pair.oldEdit()
            if (edits > 1) pair.count('several old edits')
            pair.sync()
          } else if (random.chance(0.2)) pair.undo()
          else if (random.chance(0.03)) pair.restart()
          else if (random.chance(0.15)) pair.searchEdit()
          else pair.newEdit()
        } catch (error) {
          throw new Error(`Seed ${seed}, step ${step}`, { cause: error })
        }
      }
      // The run is worth something only when it reached the special cases.
      for (const name of [
        'several old edits',
        'search: a version',
        'search: another version',
        'search: no version',
        'content: changed',
        'content: same',
        'restart',
        'undo: done',
        'undo: stale',
        'mark: done',
        'mark: dismissed',
        'member: done',
        'create: done',
        'create: duplicate',
        'rename: done',
        'remove: done',
        'add-note: done',
        'edit-note: done'
      ])
        expect([name, (pair.seen.get(name) ?? 0) > 0]).toEqual([name, true])
      expect(Object.values(pair.model.data.readers).some(({ wasBad }) => wasBad)).toBe(true)
    },
    60_000
  )
})
