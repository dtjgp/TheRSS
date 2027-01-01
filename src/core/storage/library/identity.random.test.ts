import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { expect, it } from 'vitest'
import type { ChangeResult, LibraryEntry, WorkOrigin } from '../../../shared/library'
import { readRecord } from './entries'
import { A, Lab, T0, changeIdOf, day, refusal, work } from './lab.testSupport'
import { readList } from './lists'
import { findInLibrary } from './search'

/**
 * D19, second part: old rows that get another number, go away and come back, IDs that a second
 * paper uses, IDs that name no work, batches in any order, and writes that fail in the middle.
 * Every text names its paper, so a text at the wrong work is visible. The model below follows
 * section 9.4 of the contract and shares no code with the library. It has its own old states, marks
 * and analyses, and reads the database only to compare (S4-1).
 */
const PAPERS = ['2612.00001', '2612.00002', '2612.00003'] as const
type Paper = (typeof PAPERS)[number]
const LONG = 'x'.repeat(301)
const GOOD_IDS = ['a', 'b', 'c', 'd']
const IDS = [...GOOD_IDS, LONG, '']
const MARKS = ['saved', 'queued', 'read', 'dismissed'] as const
type Mark = (typeof MARKS)[number]
type State = 'new' | 'viewed' | 'saved' | 'dismissed'

interface Row {
  paper: Paper
  version: number
  text: string
  state: State
  /** The time of the state is damaged. Only a saved or a dismissed row needs it. */
  broken: boolean
}
/** What the last takeover knew of an ID. It stays when the row is gone. */
interface Known {
  readonly paper: Paper
  state: State
  /** The state before a dismissal. */
  left: State | null
  /** The row was gone, damaged or another paper, so its next state brings no mark. */
  isOut: boolean
}
interface Entry {
  readonly id: string
  readonly paper: Paper
  readonly version: number
}
type Verdict = 'fits' | 'damaged' | 'other' | 'invalid'
const sessionOf = ({ id, paper, version }: Entry) =>
  `${GOOD_IDS.indexOf(id)}${id.length}-${paper}v${version}`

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
  readonly random: ReturnType<typeof generator>
  readonly seen = new Map<string, number>()
  /** The old table, and what the library knows of each ID. */
  readonly rows = new Map<string, Row>()
  readonly known = new Map<string, Known>()
  readonly made = new Map<Paper, { marks: Set<Mark>; notes: Set<string>; projects: Set<string> }>()
  readonly works = new Set<Paper>([PAPERS[0]])
  /** An analysis knows only the ID of its item, whatever paper that was. */
  readonly analyses = new Map<string, { item: string; of: Paper }>()
  readerBroken = false
  #texts = 0

  constructor(seed: number) {
    this.random = generator(seed)
    const { lab } = this
    GOOD_IDS.slice(0, 3).forEach((id, index) => {
      const version = index === 0 ? 1 : 2
      const paper = PAPERS[index === 2 ? 0 : index]!
      const text = this.#text(paper)
      lab.item(id, { externalId: `${paper}v${version}`, title: text, summary: text })
      this.rows.set(id, { paper, version, text, state: 'new', broken: false })
    })
    this.analyses.set('of-a', { item: 'a', of: PAPERS[0] })
    lab
      .analysis('of-a', 'a')
      .sql('UPDATE analysis_artifact SET content = ?', `Text of ${PAPERS[0]}`)
    lab.reader(A, PAPERS[0], { notes: ['First'], at: day(3) })
    for (const id of IDS)
      for (const paper of PAPERS)
        for (const version of [1, 2]) {
          const text = `Text of ${paper} from a search`
          const entry = { id, paper, version }
          lab.session(sessionOf(entry), day(4), [
            { id, externalId: `${paper}v${version}`, title: text, summary: text }
          ])
        }
    for (const paper of PAPERS)
      this.made.set(paper, {
        marks: new Set(),
        notes: new Set(paper === PAPERS[0] ? ['First'] : []),
        projects: new Set()
      })
    lab.open()
    lab.repository.guardOldWrites(lab.library.oldWrite)
    this.compare()
  }

  count = (name: string): void => void this.seen.set(name, (this.seen.get(name) ?? 0) + 1)
  #text = (paper: Paper): string => `Text of ${paper} number ${(this.#texts += 1)}`
  #entry(ids: readonly string[] = IDS): Entry {
    const { pick } = this.random
    // Usually the paper that has the ID, so that enough writes are accepted.
    const id = pick(ids)
    const row = this.rows.get(id)
    const isOwn = row && this.random.chance(0.6)
    return isOwn
      ? { id, paper: row.paper, version: row.version }
      : {
          id,
          paper: this.known.has(id) && this.random.chance(0.4) ? this.#ownerOf(id)! : pick(PAPERS),
          version: pick([1, 2])
        }
  }
  #ownerOf = (id: string): Paper | undefined => this.known.get(id)?.paper
  #isDamaged = (id: string): boolean => {
    const row = this.rows.get(id)
    return (
      row !== undefined &&
      (!GOOD_IDS.includes(id) || (row.broken && ['saved', 'dismissed'].includes(row.state)))
    )
  }
  verdict({ id, paper, version }: Entry): Verdict {
    const row = this.rows.get(id)
    if (row && (row.paper !== paper || row.version !== version)) return 'other'
    if ((this.#ownerOf(id) ?? paper) !== paper) return 'other'
    if (!row) return GOOD_IDS.includes(id) ? 'fits' : 'invalid'
    return this.#isDamaged(id) ? 'damaged' : 'fits'
  }
  /** The IDs whose row is a version of the paper that they always had. */
  versions = (paper: Paper): string[] =>
    [...this.rows]
      .filter(([id, row]) => row.paper === paper && this.#ownerOf(id) === paper)
      .map(([id]) => id)
      .sort()

  // ---------- What a takeover does

  takeOver(): void {
    const changes = new Map<Paper, Set<string>>()
    const note = (paper: Paper, change: string) =>
      changes.set(paper, (changes.get(paper) ?? new Set()).add(change))
    for (const [id, row] of this.rows) {
      if (!GOOD_IDS.includes(id)) continue
      const known: Known = this.known.get(id) ?? {
        ...{ paper: row.paper, state: 'new', left: null, isOut: false }
      }
      this.known.set(id, known)
      if (known.paper !== row.paper || this.#isDamaged(id)) known.isOut = true
      else {
        const before = known.state
        if (row.state !== before) {
          known.left = row.state === 'dismissed' ? before : null
          known.state = row.state
          if (known.isOut) this.count('takeover: a repaired row with another state')
          else {
            note(row.paper, row.state)
            if (before === 'dismissed') note(row.paper, 'restored')
          }
        }
        known.isOut = false
      }
    }
    for (const [id, known] of this.known) if (!this.rows.has(id)) known.isOut = true
    for (const [paper, change] of changes) {
      const { marks } = this.made.get(paper)!
      if (change.has('saved')) marks.add('saved')
      if (change.has('saved') || change.has('restored')) {
        if (marks.delete('dismissed')) this.count('takeover: a dismissal ended')
        this.#restore(paper, 'new')
      } else if (change.has('dismissed')) marks.add('dismissed')
      if (change.has('saved') || change.has('dismissed')) this.works.add(paper)
    }
    for (const paper of PAPERS) if (this.#analysesOf(paper).length > 0) this.works.add(paper)
  }
  /** The versions that a write to the paper may change. */
  #good = (paper: Paper): string[] =>
    this.versions(paper).filter((id) => !this.known.get(id)!.isOut)
  #analysesOf = (paper: Paper): string[] => {
    const versions = this.versions(paper)
    return [...this.analyses].filter(([, { item }]) => versions.includes(item)).map(([id]) => id)
  }
  /** The library writes a state to an old row and knows it at once. */
  #write(id: string, state: State): void {
    const [row, known] = [this.rows.get(id)!, this.known.get(id)!]
    known.left = state === 'dismissed' ? row.state : null
    row.state = known.state = state
    row.broken = false
  }
  #restore(paper: Paper, unknown: State): void {
    for (const id of this.#good(paper))
      if (this.rows.get(id)!.state === 'dismissed')
        this.#write(id, this.known.get(id)!.left ?? unknown)
  }
  /** A checked write that brings a row back starts again, unlike the row of another program. */
  #put(id: string, row: Row): void {
    const known = this.known.get(id)
    if (known && !this.rows.has(id))
      Object.assign(known, { state: 'new', left: null, isOut: false })
    this.rows.set(id, row)
  }

  // ---------- Another program, which knows nothing of the library

  elsewhere(): void {
    const { random, rows } = this
    const other = new Database(this.lab.path)
    other.pragma('foreign_keys = OFF')
    const run = (sql: string, ...values: (string | number)[]) => other.prepare(sql).run(...values)
    const id = random.pick(IDS)
    const row = rows.get(id)
    const kind = random.pick([
      'number',
      'number',
      'restore',
      'delete',
      'insert',
      'insert',
      'time',
      'time',
      'rename',
      'reader',
      'save',
      'dismiss',
      'view',
      'analysis',
      'analysis',
      'restore',
      'replace'
    ])
    const insert = (paper: Paper, state: State): void => {
      const added = { paper, version: 1, text: this.#text(paper), state, broken: false }
      run(
        `INSERT INTO discovery_item(id, source, item_kind, external_id, title, summary, url,
           published_at, updated_at, authors_json, categories_json, topics_json, score, excluded,
           reasons_json, in_daily_inbox, triage_state, triage_updated_at, first_seen_at, last_seen_at)
         VALUES (?, 'arxiv', 'paper', ?, ?, ?, 'https://example.test/x', ?, ?, '[]', '[]', '[]',
           1, 0, '[]', 0, ?, ?, ?, ?)`,
        ...[id, `${paper}v1`, added.text, added.text, T0, T0, state, T0, T0, T0]
      )
      rows.set(id, added)
    }
    const analyze = (of: Paper): void => {
      const text = this.#text(of)
      run(
        `INSERT INTO analysis_artifact(id, item_id, provider_id, provider_name, model,
           prompt_version, source_hash, content, created_at)
         VALUES (?, ?, 'local', 'Local', 'fixture', 'v1', ?, ?, ?)`,
        ...[text, id, 'a'.repeat(64), text, T0]
      )
      this.analyses.set(text, { item: id, of })
      if (this.known.has(id) && this.#ownerOf(id) !== of) this.count('analysis: of another paper')
    }
    const remove = (): void => {
      run('DELETE FROM analysis_artifact WHERE item_id = ?', id)
      run('DELETE FROM discovery_item WHERE id = ?', id)
      rows.delete(id)
      for (const [key, { item }] of this.analyses) if (item === id) this.analyses.delete(key)
    }
    const states = { save: 'saved', dismiss: 'dismissed', view: 'viewed' } as const
    if (kind === 'reader') {
      this.readerBroken = !this.readerBroken
      run('UPDATE reader_paper_state SET updated_at = ?', this.readerBroken ? 'bad' : day(3))
    } else if (kind === 'insert') {
      if (!row) {
        const paper = random.chance(0.5)
          ? (this.#ownerOf(id) ?? random.pick(PAPERS))
          : random.pick(PAPERS)
        insert(paper, random.pick(['new', 'saved', 'dismissed']))
        analyze(paper)
      }
    } else if (row) {
      if (kind === 'number' || kind === 'restore') {
        row.paper = kind === 'number' ? random.pick(PAPERS) : (this.#ownerOf(id) ?? row.paper)
        row.text = this.#text(row.paper)
        const values = [`${row.paper}v${row.version}`, row.text, row.text, id]
        run(
          'UPDATE discovery_item SET external_id = ?, title = ?, summary = ? WHERE id = ?',
          ...values
        )
      } else if (kind === 'delete') {
        remove()
      } else if (kind === 'replace') {
        // No takeover sees that the row was away, so this is an ordinary change of its state.
        remove()
        insert(row.paper, random.pick(['new', row.state]))
      } else if (kind === 'analysis') {
        analyze(row.paper)
      } else if (kind === 'time') {
        row.broken = !row.broken
        run(
          'UPDATE discovery_item SET triage_updated_at = ? WHERE id = ?',
          row.broken ? 'bad' : day(5),
          id
        )
      } else if (kind === 'save' || kind === 'dismiss' || kind === 'view') {
        row.state = states[kind]
        run('UPDATE discovery_item SET triage_state = ? WHERE id = ?', row.state, id)
      } else if (kind === 'rename' && id !== LONG && !rows.has(LONG)) {
        run('UPDATE discovery_item SET id = ? WHERE id = ?', LONG, id)
        run('UPDATE analysis_artifact SET item_id = ? WHERE item_id = ?', LONG, id)
        rows.delete(id)
        rows.set(LONG, row)
        for (const analysis of this.analyses.values())
          if (analysis.item === id) analysis.item = LONG
      }
    }
    other.close()
    this.count(`elsewhere: ${kind}`)
  }

  // ---------- The writes of the application

  /** Runs a write that must have the given effect on the texts and refuse in the given case. */
  #run(name: string, write: () => unknown, throws: boolean): void {
    let isRefused = false
    try {
      write()
    } catch (error) {
      if (!/Nothing was saved|another one|no valid ID/u.test((error as Error).message)) throw error
      isRefused = true
    }
    expect([name, isRefused]).toEqual([name, throws])
    this.count(`${name}: ${throws ? 'refused' : 'done'}`)
  }

  batch(): void {
    const { random, lab } = this
    const entries = Array.from({ length: random.pick([1, 2, 3, 4, 6]) }, () => this.#entry())
    if (random.chance(0.4)) entries.push({ ...random.pick(entries), paper: random.pick(PAPERS) })
    if (random.chance(0.5)) entries.reverse()
    const taken = new Map<string, Entry>()
    const expected = { damaged: 0, other: 0 }
    const next = new Map<string, Row>()
    const items = entries.map((entry) => {
      const text = this.#text(entry.paper)
      let verdict = this.verdict(entry)
      const first = taken.get(entry.id)
      if (verdict === 'fits' && first)
        if (first.paper !== entry.paper || first.version !== entry.version) verdict = 'other'
      if (verdict === 'fits') {
        taken.set(entry.id, entry)
        const { state, broken } = this.rows.get(entry.id) ?? { state: 'new', broken: false }
        next.set(entry.id, { paper: entry.paper, version: entry.version, text, state, broken })
      } else expected[verdict === 'other' ? 'other' : 'damaged'] += 1
      this.count(`batch entry: ${verdict}`)
      return {
        item: {
          ...{ id: entry.id, source: 'arxiv' as const, kind: 'paper' as const },
          ...{ externalId: `${entry.paper}v${entry.version}`, title: text, summary: text },
          ...{ url: 'https://example.test/x', publishedAt: T0, updatedAt: T0, authors: [] },
          ...{ categories: [], topics: [], language: null, stars: null, metrics: {} }
        },
        ...{ score: 1, excluded: false, reasons: [] }
      }
    })
    const { repository } = lab
    const write = random.pick([
      () => repository.upsertRankedItems(items, day(6)),
      () => repository.upsertSourceHistoryItems(items, day(6)),
      () => repository.replaceDailySourceItems('arxiv', items, day(6))
    ])
    expect(write()).toEqual(expected)
    for (const [id, row] of next) this.#put(id, row)
  }

  /** A search result that the old interface saved, or stored for an analysis. */
  #found({ id, paper, version }: Entry, isSaved: boolean): void {
    const { state, broken } = this.rows.get(id) ?? { state: 'viewed', broken: false }
    const row = { paper, version, text: `Text of ${paper} from a search`, state, broken }
    this.#put(id, isSaved ? { ...row, state: 'saved', broken: false } : row)
  }

  single(): void {
    const { random, lab } = this
    const entry = this.#entry()
    const { id } = entry
    const row = this.rows.get(id)
    const verdict = this.verdict(entry)
    const kind = random.pick(['save', 'analysis', 'triage'])
    if (kind === 'save') {
      const write = () => lab.repository.saveDiscoverResult(sessionOf(entry), id, day(7))
      this.#run('save', write, verdict !== 'fits')
      if (verdict === 'fits') this.#found(entry, true)
    } else if (kind === 'analysis') {
      const isKept = verdict === 'damaged' || this.#isKept(id)
      this.#run('analysis', () => this.use(entry), !GOOD_IDS.includes(id) || verdict === 'other')
      if (verdict === 'fits' && !isKept) this.#found(entry, false)
    } else {
      if (!row) return
      const isRefused = this.#isDamaged(id) || this.#ownerOf(id) !== row.paper
      const state = random.pick(['viewed', 'saved', 'dismissed'] as const)
      this.#run('triage', () => lab.repository.setTriageState(id, state, day(7)), isRefused)
      if (!isRefused) Object.assign(row, { state, broken: false })
    }
  }

  /** A saved version keeps its content, also while it is dismissed. */
  #isKept = (id: string): boolean =>
    this.rows.has(id) && [this.rows.get(id)!.state, this.known.get(id)?.left].includes('saved')
  use = (entry: Entry): void =>
    this.lab.library.useSessionItem(sessionOf(entry), entry.id, (now) =>
      this.lab.repository.materializeDiscoverResultForAnalysis(sessionOf(entry), entry.id, now)
    )

  reader(): void {
    const { lab } = this
    const paper = PAPERS[0]
    const row = lab.rows('SELECT notes_json FROM reader_paper_state WHERE arxiv_id = ?', paper)[0]
    const expectedNotes = JSON.parse(String(row?.['notes_json'])) as string[]
    if (expectedNotes.length >= 20) return
    const note = this.#text(paper)
    const change = { arxivId: `${paper}v2`, expectedNotes, notes: [...expectedNotes, note] }
    this.#run('reader', () => lab.repository.updateReaderState(A, change), this.readerBroken)
    if (!this.readerBroken) this.made.get(paper)!.notes.add(note)
  }

  // ---------- The new interface

  /** A change of the paper may write its good versions, and no other old row. */
  #leavingOthers<T>(paper: Paper, change: () => T): T {
    const stored = () =>
      new Map(this.lab.rows('SELECT * FROM discovery_item').map((row) => [String(row['id']), row]))
    const before = stored()
    const own = this.#good(paper)
    const result = change()
    const after = stored()
    for (const [id, row] of before) if (!own.includes(id)) expect(after.get(id)).toEqual(row)
    return result
  }

  #mark(): { result: ChangeResult; paper: Paper; mark: Mark; value: boolean } {
    const { random, lab } = this
    const entry = this.#entry()
    const [mark, value] = [random.pick(MARKS), random.chance(0.7)]
    const { paper } = entry
    let origin: WorkOrigin = { kind: 'work' }
    let isThere = this.works.has(paper) || this.versions(paper).length > 0
    const from = random.pick(['session', 'item', 'work'])
    if (from === 'session') {
      origin = { kind: 'session', sessionId: sessionOf(entry), itemId: entry.id }
      isThere = GOOD_IDS.includes(entry.id) && this.verdict(entry) === 'fits'
    } else if (from === 'item') {
      origin = { kind: 'item', itemId: entry.id }
      isThere = this.#good(paper).includes(entry.id)
    }
    const { marks } = this.made.get(paper)!
    const isStopped = marks.has('dismissed') && (mark === 'saved' || mark === 'queued')
    const isSame = marks.has(mark) === value
    const expected = !isThere ? 'missing' : isStopped ? 'dismissed' : isSame ? 'unchanged' : 'done'
    const result = this.#leavingOthers(paper, () => lab.mark(paper, mark, value, origin))
    expect([origin.kind, mark, refusal(result)]).toEqual([origin.kind, mark, expected])
    this.count(`mark ${origin.kind}: ${expected}`)
    // Only a stored change brings the item of the search with it.
    if (expected === 'done') {
      if (from === 'session' && !this.rows.has(entry.id)) {
        this.#found(entry, false)
        this.rows.get(entry.id)!.state = 'new'
        this.known.set(entry.id, { paper, state: 'new', left: null, isOut: false })
      }
      this.works.add(paper)
      this.#store(paper, mark, value, from === 'work' ? null : entry.id)
    }
    return { result, paper, mark, value }
  }

  /** Section 9.5: setting a mark writes one old place, clearing it writes all. */
  #store(paper: Paper, mark: Mark, value: boolean, itemId: string | null): void {
    const { marks } = this.made.get(paper)!
    if (value) marks.add(mark)
    else marks.delete(mark)
    const good = this.#good(paper)
    if (mark === 'dismissed') {
      if (!value) return this.#restore(paper, 'viewed')
      for (const id of good) if (this.rows.get(id)!.state !== 'dismissed') this.#write(id, mark)
    } else if (mark === 'saved' && value) {
      const saved = itemId ?? this.#shownOf(good)
      if (saved !== null && good.includes(saved)) this.#write(saved, 'saved')
    } else if (mark === 'saved')
      for (const id of good) {
        const known = this.known.get(id)!
        if (this.rows.get(id)!.state === 'saved') this.#write(id, 'viewed')
        else if (known.left === 'saved') known.left = 'viewed'
      }
  }
  /** The rule of the contract: the highest version, and of two equal ones the first ID. */
  #shownOf(ids: readonly string[]): string | null {
    const version = (id: string) => this.rows.get(id)!.version
    return [...ids].sort((a, b) => version(b) - version(a) || (a < b ? -1 : 1))[0] ?? null
  }

  /** A search result shows the version that a save from it stores. The model names it itself. */
  search(): void {
    const { random, lab } = this
    const paper = random.pick(PAPERS)
    const made = this.made.get(paper)!
    const ids = this.versions(paper)
    const good = this.#good(paper)
    const usual = this.#shownOf(good)
    const others = good.filter((id) => id !== usual)
    const isNumber = ids.length === 0 || random.chance(0.4)
    const id = random.pick(others.length > 0 && random.chance(0.5) ? others : ids)
    const query = isNumber ? paper : this.rows.get(id)!.text
    const matching = good.filter((id) => isNumber || this.rows.get(id)!.text.includes(query))
    const shown = usual !== null && matching.includes(usual) ? usual : this.#shownOf(matching)
    const { groups } = findInLibrary(lab.library.tables, query, 'all', () => null)
    const hits = groups
      .filter(({ group }) => group === 'saved' || group === 'other')
      .flatMap((group) => group.hits)
      .flatMap((hit) => (hit.kind === 'work' && hit.entry.state.key === work(paper) ? [hit] : []))
    const isMarked = made.marks.size + made.notes.size + made.projects.size > 0
    const isFound = this.works.has(paper) && isMarked && (isNumber || shown !== null)
    const origin: WorkOrigin = shown === null ? { kind: 'work' } : { kind: 'item', itemId: shown }
    const title = shown === null ? null : this.rows.get(shown)!.text
    expect(hits.map((hit) => [hit.origin, hit.entry.title?.text ?? null])).toEqual(
      isFound ? [[origin, title]] : []
    )
    if (!isFound) return
    const isDismissed = made.marks.has('dismissed')
    const expected = isDismissed ? 'dismissed' : made.marks.has('saved') ? 'unchanged' : 'done'
    const result = this.#leavingOthers(paper, () => lab.mark(paper, 'saved', true, origin))
    expect(refusal(result)).toBe(expected)
    this.count(`search: ${shown === null ? 'no version' : 'a version'}`)
    if (shown !== null && shown !== usual) this.count('search: another version')
    if (expected !== 'done') return
    this.#store(paper, 'saved', true, shown)
    if (shown !== null)
      expect(
        lab.rows('SELECT title, triage_state FROM discovery_item WHERE id = ?', shown)
      ).toEqual([{ title, triage_state: 'saved' }])
  }

  newEdit(): void {
    const { random, lab } = this
    const paper = random.pick(PAPERS)
    const made = this.made.get(paper)!
    if (random.chance(0.7)) return void this.#mark()
    if (!lab.rows('SELECT 1 FROM library_work WHERE work_key = ?', work(paper)).length) return
    const key = work(paper)
    const origin = { kind: 'work' } as const
    if (random.chance(0.6) && made.notes.size < 15) {
      const text = this.#text(paper)
      lab.addNote(paper, text)
      made.notes.add(text)
    } else if (made.projects.size < 8) {
      const name = `Project of ${paper} ${made.projects.size}`
      const result = lab.change({
        ...{ kind: 'create-project', projectId: randomUUID(), name, first: { key, origin } }
      })
      const isDismissed = made.marks.has('dismissed')
      expect(refusal(result)).toBe(isDismissed ? 'dismissed' : 'done')
      if (!isDismissed) made.projects.add(name)
    }
  }

  /** H05: a change, a write that fails in the middle, and the undo of the change. */
  failure(): void {
    const { random, lab } = this
    const before = PAPERS.map((paper) => lab.marks(paper))
    const was = structuredClone([this.rows, this.known, this.made] as const)
    const { result, paper } = this.#mark()
    if (result.result !== 'done' || !result.changeId) return
    // The paper of the change itself is the case in which a stored replacement ends its undo.
    const entries = GOOD_IDS.map((id) => ({
      ...{ id, paper, version: this.rows.get(id)?.version ?? 1 }
    })).filter((entry) => this.verdict(entry) === 'fits' && !this.#isKept(entry.id))
    const entry = random.pick(entries)
    if (!entry) return
    const [table, event] = random.pick([
      ['discovery_item', 'UPDATE'],
      ['discovery_item', 'INSERT'],
      ['library_item', 'UPDATE'],
      ['library_item', 'INSERT']
    ] as const)
    const stored = [lab.oldRows(), lab.newRows()]
    const isSave = table === 'discovery_item' && random.chance(0.5)
    lab.sql(`CREATE TEMP TRIGGER stop ${table === 'library_item' ? 'AFTER' : 'BEFORE'} ${event}
             ON main.${table} BEGIN SELECT RAISE(ABORT, 'Injected'); END`)
    let message = ''
    try {
      if (isSave) lab.repository.saveDiscoverResult(sessionOf(entry), entry.id, day(7))
      else this.use(entry)
    } catch (error) {
      message = (error as Error).message
    }
    lab.sql('DROP TRIGGER stop')
    if (message !== 'Injected') {
      // The write did not reach the trigger, so it is an ordinary one.
      expect(message).toBe('')
      this.count('failure: not reached')
      return this.#found(entry, isSave)
    }
    this.count(`failure: ${table}`)
    expect([lab.oldRows(), lab.newRows()]).toEqual(stored)
    expect(refusal(this.#leavingOthers(paper, () => lab.undo(result)))).toBe('done')
    expect(PAPERS.map((paper) => lab.marks(paper))).toEqual(before)
    // An undo takes the states and marks back. An item that came with the change stays.
    const [rows, known, made] = was
    for (const [id, row] of this.rows) {
      const before = rows.get(id)
      Object.assign(row, before ?? { state: 'new', broken: false })
      Object.assign(
        this.known.get(id) ?? {},
        (before && known.get(id)) ?? { state: 'new', left: null }
      )
    }
    for (const [name, value] of made) this.made.set(name, value)
    expect(changeIdOf(result)).not.toBe('')
  }

  // ---------- The comparison

  compare(): void {
    const { lab, rows } = this
    lab.library.takeOver(true)
    this.takeOver()
    // No write changed a row that it must leave, and every accepted one is there.
    const stored = lab.rows(
      'SELECT id, external_id, title, summary, triage_state FROM discovery_item ORDER BY id'
    )
    const expected = [...rows]
      .map(([id, { paper, version, text, state }]) => ({
        ...{ id, external_id: `${paper}v${version}`, title: text, summary: text },
        triage_state: state
      }))
      .sort((left, right) => (left.id < right.id ? -1 : 1))
    expect(stored).toEqual(expected)
    const { tables, generation } = lab.library
    const [saved, analyzed, dismissed] = (['saved', 'analyzed', 'dismissed'] as const).map(
      (view) => {
        const request = { view, type: 'all', wiki: 'all', cursor: null } as const
        const page = readList(tables, request, new Set(), generation)
        if (page === 'expired') throw new Error('Expected a page')
        return page.entries
      }
    ) as [LibraryEntry[], LibraryEntry[], LibraryEntry[]]
    for (const paper of PAPERS) {
      const key = work(paper)
      const record = readRecord(tables, key)
      const versions = record?.versions.map(({ itemId }) => itemId).sort() ?? []
      expect([paper, versions]).toEqual([paper, this.versions(paper)])
      const own = [saved, analyzed, dismissed].map((list) =>
        list.filter(({ state }) => state.key === key)
      )
      // Accepted limit: an analysis from a time as another paper appears after the repair.
      const analyses = this.#analysesOf(paper)
      expect([paper, record?.analyses.map(({ artifact }) => artifact.id).sort() ?? []]).toEqual([
        ...[paper, [...analyses].sort()]
      ])
      if (analyses.some((id) => this.analyses.get(id)!.of !== paper))
        this.count('analysis: of another paper, after the repair')
      const shown = JSON.stringify([record && { ...record, analyses: [] }, own])
      for (const other of PAPERS)
        if (other !== paper) expect(shown).not.toContain(`Text of ${other}`)
      const made = this.made.get(paper)!
      const state = lab.state(paper)
      for (const mark of MARKS)
        expect([paper, mark, state.marks[mark]]).toEqual([paper, mark, made.marks.has(mark)])
      const isDismissed = made.marks.has('dismissed')
      expect([paper, ...own.map((list) => list.length === 1)]).toEqual([
        ...[paper, made.marks.has('saved') && !isDismissed],
        ...[analyses.length > 0 && !isDismissed, isDismissed]
      ])
      expect(lab.notes(paper).sort()).toEqual([...made.notes].sort())
      expect(lab.projects(paper)).toEqual([...made.projects].sort())
    }
    const damaged = [...rows].filter(
      ([id, { paper }]) => this.#isDamaged(id) || this.#ownerOf(id) !== paper
    ).length
    expect(lab.library.status).toMatchObject({
      phase: 'ready',
      skipped: damaged + Number(this.readerBroken)
    })
  }
}

const STEPS = 800
const STEP: Readonly<Record<string, (pair: Pair) => void>> = {
  elsewhere: (pair) => {
    for (let edits = pair.random.pick([1, 1, 2, 3]); edits > 0; edits -= 1) pair.elsewhere()
  },
  batch: (pair) => pair.batch(),
  single: (pair) => pair.single(),
  reader: (pair) => pair.reader(),
  failure: (pair) => pair.failure(),
  newEdit: (pair) => pair.newEdit(),
  search: (pair) => pair.search(),
  restart: ({ lab }) => {
    lab.restart()
    lab.repository.guardOldWrites(lab.library.oldWrite)
  }
}
const KINDS = Object.entries({
  ...{
    elsewhere: 14,
    batch: 8,
    single: 6,
    reader: 2,
    failure: 7,
    newEdit: 9,
    search: 9,
    restart: 1
  }
}).flatMap(([kind, share]) => Array.from({ length: share }, () => kind))
let otherVersions = 0
it.each([1, 2, 3, 4, 5, 6])(
  'D19: no work shows another paper, seed %i',
  (seed) => {
    const pair = new Pair(seed)
    const { random } = pair
    for (let step = 1; step <= STEPS; step += 1)
      try {
        STEP[random.pick(KINDS)]!(pair)
        pair.compare()
      } catch (error) {
        throw new Error(`Seed ${seed}, step ${step}`, { cause: error })
      }
    otherVersions += pair.seen.get('search: another version') ?? 0
    // The run is worth something only when it reached the special cases.
    for (const name of [
      ...['number', 'restore', 'delete', 'insert', 'time', 'rename', 'reader', 'save'].map(
        (kind) => `elsewhere: ${kind}`
      ),
      ...['dismiss', 'view', 'analysis', 'replace'].map((kind) => `elsewhere: ${kind}`),
      ...['analysis: of another paper', 'analysis: of another paper, after the repair'],
      ...['takeover: a repaired row with another state', 'takeover: a dismissal ended'],
      ...['mark work: dismissed', 'mark work: unchanged'],
      ...['fits', 'damaged', 'other', 'invalid'].map((verdict) => `batch entry: ${verdict}`),
      ...['save', 'analysis', 'triage', 'reader'].flatMap((name) => [
        `${name}: done`,
        `${name}: refused`
      ]),
      ...['mark session: done', 'mark session: missing', 'mark item: done', 'mark item: missing'],
      ...['failure: discovery_item', 'failure: library_item'],
      ...['search: a version', 'search: no version']
    ])
      expect([name, (pair.seen.get(name) ?? 0) > 0]).toEqual([name, true])
  },
  60_000
)
it('D19: a search has shown a version that is not the usual one', () => {
  expect(otherVersions).toBeGreaterThan(5)
})
