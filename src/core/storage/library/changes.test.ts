import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { LibraryChange, WorkOrigin } from '../../../shared/library'
import { READER_STATE_MAX_PAPERS } from '../../../shared/readerState'
import { A, B, Lab, T0, changeIdOf, day, done, refusal, work } from './lab.testSupport'

const P = '2612.00001'
const HERE: WorkOrigin = { kind: 'work' }
const item = (itemId: string): WorkOrigin => ({ kind: 'item', itemId })
const fromReport = (scope: string, arxivId = P) => ({
  report: {
    scope,
    arxivId,
    title: 'From the report',
    report: 'weekly' as const,
    date: '2026-12-20'
  }
})
const REPORT: WorkOrigin = {
  kind: 'report',
  ticket: `1.${'a'.repeat(64)}`,
  arxivId: P,
  report: 'weekly',
  date: '2026-12-20'
}
const reader = (lab: Lab, scope: string) =>
  lab.rows(
    `SELECT bookmarked, is_read, projects_json, notes_json FROM reader_paper_state WHERE scope = ?`,
    scope
  )[0]
const triage = (lab: Lab) =>
  Object.fromEntries(
    lab
      .rows('SELECT id, triage_state FROM discovery_item ORDER BY id')
      .map((row) => [row['id'], row['triage_state']])
  )
/** After every write the baseline equals the old row, so a takeover finds nothing. */
const settled = (lab: Lab) => {
  const rows = lab.newRows()
  const old = lab.oldRows()
  lab.library.takeOver(true)
  expect(lab.newRows()).toEqual(rows)
  expect(lab.oldRows()).toBe(old)
}
const createProject = (lab: Lab, name: string, first = false): string => {
  const projectId = randomUUID()
  done(
    lab.change({
      kind: 'create-project',
      projectId,
      name,
      first: first ? { key: work(P), origin: HERE } : null
    })
  )
  return projectId
}
const member = (projectId: string, value: boolean, id = P): LibraryChange => ({
  kind: 'member',
  key: work(id),
  origin: HERE,
  projectId,
  value
})

describe('D3 and D12: saved works', () => {
  it('sets the item of the action alone, and clears every place', () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, excluded: 1 })
      .item('v2', { externalId: `${P}v2`, triage: 'saved' })
      .reader(A, P, { bookmarked: true })
      .reader(B, P, { bookmarked: true })
    done(lab.mark(P, 'saved', false))
    expect(triage(lab)).toEqual({ v1: 'new', v2: 'viewed' })
    expect([reader(lab, A), reader(lab, B)]).toMatchObject([{ bookmarked: 0 }, { bookmarked: 0 }])
    settled(lab)
    done(lab.mark(P, 'saved', true, item('v1')))
    expect(triage(lab)).toEqual({ v1: 'saved', v2: 'viewed' })
    expect(lab.rows("SELECT excluded FROM discovery_item WHERE id = 'v1'")).toEqual([
      { excluded: 0 }
    ])
    expect(reader(lab, A)).toMatchObject({ bookmarked: 0 })
    settled(lab)
  })

  it('writes the displayed version from the library, and the open source without one', () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1` })
      .item('v10', { externalId: `${P}v10` })
      .item('v9', { externalId: `${P}v9` })
      .reader(A, P, {})
      .reader(A, '2612.00002', {})
    done(lab.mark(P, 'saved', true))
    expect(triage(lab)).toEqual({ v1: 'new', v10: 'saved', v9: 'new' })
    lab.place = { report: null, openScope: A }
    done(lab.mark('2612.00002', 'saved', true))
    expect(lab.rows('SELECT arxiv_id, bookmarked FROM reader_paper_state ORDER BY 1')).toEqual([
      { arxiv_id: P, bookmarked: 0 },
      { arxiv_id: '2612.00002', bookmarked: 1 }
    ])
    settled(lab)
  })

  it('stay unsaved after a restart, also with a saved version below a dismissal (R03)', () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, triage: 'saved' })
      .item('v2', { externalId: `${P}v2`, triage: 'saved' })
    lab.open()
    lab.triage('v1', 'dismissed').triage('v2', 'dismissed').library.takeOver(true)
    lab.triage('v2', 'saved')
    lab.library.takeOver(true)
    lab.triage('v1', 'dismissed').library.takeOver(true)
    done(lab.mark(P, 'dismissed', false))
    done(lab.mark(P, 'saved', false))
    done(lab.mark(P, 'dismissed', true))
    lab.triage('v2', 'viewed').library.takeOver(true)
    expect(triage(lab)).toEqual({ v1: 'viewed', v2: 'viewed' })
    lab.restart()
    expect(lab.marks(P)).toBe('')
  })

  it('unsaving also changes what a dismissed version returns to', () => {
    // The migration knows the saved v2, so v1 stays dismissed in the old table alone.
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, triage: 'saved' })
      .item('v2', { externalId: `${P}v2` })
    lab.open()
    lab.triage('v1', 'dismissed').triage('v2', 'saved')
    lab.sql("UPDATE discovery_item SET triage_updated_at = 'bad' WHERE id = 'v1'")
    lab.library.takeOver(true)
    lab.sql('UPDATE discovery_item SET triage_updated_at = ? WHERE id = ?', day(21), 'v1')
    lab.library.takeOver(true)
    expect(lab.rows("SELECT before_dismiss FROM library_item WHERE item_id = 'v1'")).toEqual([
      { before_dismiss: 'saved' }
    ])
    expect(lab.marks(P)).toBe('saved')
    done(lab.mark(P, 'saved', false))
    done(lab.mark(P, 'dismissed', true))
    done(lab.mark(P, 'dismissed', false))
    expect(triage(lab)).toEqual({ v1: 'viewed', v2: 'viewed' })
    lab.restart()
    expect(lab.marks(P)).toBe('')
  })
})

describe('D12: the other marks', () => {
  it('queued writes no old place', () => {
    const lab = new Lab().item('v1', { externalId: P }).reader(A, P, {})
    lab.open()
    const old = lab.oldRows()
    done(lab.mark(P, 'queued', true, item('v1')))
    expect(lab.marks(P)).toBe('queued')
    done(lab.mark(P, 'queued', false))
    expect(lab.oldRows()).toBe(old)
    settled(lab)
  })

  it('read sets the source of the report and unread clears all', () => {
    const lab = new Lab().reader(B, P, { read: false })
    lab.open()
    done(
      lab.change(
        { kind: 'mark', key: work(P), origin: REPORT, mark: 'read', value: true, by: 'opening' },
        fromReport(A)
      )
    )
    expect([reader(lab, A), reader(lab, B)]).toMatchObject([{ is_read: 1 }, { is_read: 0 }])
    settled(lab)
    lab.reader(B, P, { read: true })
    done(lab.mark(P, 'read', false))
    expect([reader(lab, A), reader(lab, B)]).toMatchObject([{ is_read: 0 }, { is_read: 0 }])
    settled(lab)
  })

  it('read is only for papers', () => {
    const lab = new Lab().item('repo', { source: 'github', kind: 'repository' })
    expect(refusal(lab.mark('repo', 'read', true))).toBe('unchanged')
  })

  it('a dismissed work refuses the marks and the project, and accepts notes and read', () => {
    const lab = new Lab().item('v1', { externalId: P, triage: 'saved' })
    const project = createProject(lab, 'Edge', true)
    done(lab.mark(P, 'dismissed', true))
    expect(triage(lab)).toEqual({ v1: 'dismissed' })
    const refused = [
      lab.mark(P, 'saved', false),
      lab.mark(P, 'queued', true),
      lab.change(member(project, false))
    ]
    expect(refused.map(refusal)).toEqual(['dismissed', 'dismissed', 'dismissed'])
    expect(refused[0]).toMatchObject({ works: [{ marks: { saved: true, dismissed: true } }] })
    expect(refusal(lab.mark(P, 'dismissed', true))).toBe('unchanged')
    done(lab.mark(P, 'read', true))
    lab.addNote(P, 'Still possible')
    done(lab.mark(P, 'dismissed', false))
    expect(triage(lab)).toEqual({ v1: 'saved' })
    expect(refusal(lab.mark(P, 'dismissed', false))).toBe('unchanged')
    settled(lab)
  })

  it('stores times that always increase, also when the clock goes back', () => {
    const lab = new Lab().item('v1', { triage: 'saved', at: '2027-01-01T00:00:00.000Z' }).item('v2')
    let now = Date.parse(day(20))
    lab.open({ clock: () => now })
    done(lab.mark('v2', 'saved', true))
    now -= 86_400_000
    done(lab.mark('v2', 'queued', true))
    const [row] = lab.rows(
      "SELECT saved_at, to_read_at FROM library_work WHERE work_key = 'item:v2'"
    )
    expect(String(row?.['saved_at']) > '2027-01-01T00:00:00.000Z').toBe(true)
    expect(String(row?.['to_read_at']) > String(row?.['saved_at'])).toBe(true)
  })
})

describe('D12: projects', () => {
  it('are added to the current source and removed, renamed and deleted everywhere', () => {
    const lab = new Lab()
      .reader(A, P, { projects: ['One', 'Edge', 'Two'] })
      .reader(B, P, { projects: ['Edge'] })
      .reader(B, '2612.00002', { projects: ['Edge', 'Three'] })
    lab.open()
    lab.place = { report: null, openScope: B }
    const added = createProject(lab, 'Added', true)
    expect(reader(lab, B)).toMatchObject({ projects_json: '["Edge","Added"]' })
    expect(reader(lab, A)).toMatchObject({ projects_json: '["One","Edge","Two"]' })
    settled(lab)
    const edge = String(lab.rows("SELECT id FROM library_project WHERE name = 'Edge'")[0]?.['id'])
    done(lab.change({ kind: 'rename-project', projectId: edge, name: 'Core' }))
    expect(
      lab.rows('SELECT projects_json FROM reader_paper_state ORDER BY arxiv_id, scope')
    ).toEqual([
      { projects_json: '["One","Core","Two"]' },
      { projects_json: '["Core","Added"]' },
      { projects_json: '["Core","Three"]' }
    ])
    settled(lab)
    done(lab.change(member(edge, false)))
    expect(lab.projects(P)).toEqual(['Added', 'One', 'Two'])
    expect(lab.projects('2612.00002')).toEqual(['Core', 'Three'])
    const removed = lab.change({ kind: 'delete-project', projectId: edge })
    expect(done(removed)).toMatchObject({
      works: [],
      projects: [{ name: 'Added', count: 1 }, {}, {}, {}]
    })
    expect(
      lab.rows('SELECT projects_json FROM reader_paper_state ORDER BY arxiv_id, scope')
    ).toEqual([
      { projects_json: '["One","Two"]' },
      { projects_json: '["Added"]' },
      { projects_json: '["Three"]' }
    ])
    settled(lab)
    expect(refusal(lab.change({ kind: 'delete-project', projectId: edge }))).toBe('missing')
    expect(refusal(lab.change({ kind: 'rename-project', projectId: edge, name: 'X' }))).toBe(
      'missing'
    )
    expect(refusal(lab.change(member(edge, true)))).toBe('missing')
    expect(refusal(lab.change(member(added, true)))).toBe('unchanged')
  })

  it('with the same name are refused without regard to case, and old ones stay apart', () => {
    const lab = new Lab().reader(A, P, { projects: ['Edge', 'edge'] })
    const other = createProject(lab, 'Other')
    const create = (name: string) =>
      lab.change({ kind: 'create-project', projectId: randomUUID(), name, first: null })
    expect(refusal(create('EDGE'))).toBe('duplicate')
    expect(refusal(lab.change({ kind: 'rename-project', projectId: other, name: 'EDGE' }))).toBe(
      'duplicate'
    )
    expect(refusal(lab.change({ kind: 'rename-project', projectId: other, name: 'Other' }))).toBe(
      'unchanged'
    )
    done(lab.change({ kind: 'rename-project', projectId: other, name: 'other' }))
    expect(refusal(create('x'.repeat(121)))).toBe('limit')
    expect(
      refusal(lab.change({ kind: 'rename-project', projectId: other, name: 'x'.repeat(121) }))
    ).toBe('limit')
    done(create('x'.repeat(120)))
    expect(lab.projects(P)).toEqual(['Edge', 'edge'])
  })
})

describe('D12: notes', () => {
  const edit = (lab: Lab, index: number, text: string | null) => {
    const note = lab.noteRows(P)[index]
    const base = { key: work(P), noteId: String(note?.id), expected: String(note?.text) }
    return lab.change(
      text === null ? { kind: 'delete-note', ...base } : { kind: 'edit-note', ...base, text }
    )
  }

  it('change each copy that the work no longer has, from the last one', () => {
    const lab = new Lab()
      .reader(A, P, { notes: ['X', 'Y', 'X'] })
      .reader(B, P, { notes: ['X', 'Z'] })
    expect(lab.notes(P)).toEqual(['X', 'Y', 'X', 'Z'])
    done(edit(lab, 2, 'W'))
    expect(reader(lab, A)).toMatchObject({ notes_json: '["X","Y","W"]' })
    expect(reader(lab, B)).toMatchObject({ notes_json: '["X","Z"]' })
    settled(lab)
    done(edit(lab, 0, 'V'))
    expect(reader(lab, A)).toMatchObject({ notes_json: '["V","Y","W"]' })
    expect(reader(lab, B)).toMatchObject({ notes_json: '["V","Z"]' })
    settled(lab)
    // Y becomes a text that both the work and this source have once already.
    done(edit(lab, 1, 'Z'))
    expect(reader(lab, A)).toMatchObject({ notes_json: '["V","Z","W"]' })
    done(edit(lab, 0, null))
    expect(lab.notes(P)).toEqual(['Z', 'W', 'Z'])
    expect(reader(lab, B)).toMatchObject({ notes_json: '["Z"]' })
    settled(lab)
  })

  it('answer missing, conflict and unchanged', () => {
    const lab = new Lab().reader(A, P, { notes: ['X'] })
    const note = { key: work(P), noteId: String(lab.noteRows(P)[0]?.id) }
    const change = (expected: string, text: string, of = note) =>
      refusal(lab.change({ kind: 'edit-note', ...of, expected, text }))
    expect(change('Old', 'New')).toBe('conflict')
    expect(change('Old', 'X')).toBe('unchanged')
    expect(change('X', 'x'.repeat(4_001))).toBe('limit')
    expect(change('X', 'New', { ...note, noteId: randomUUID() })).toBe('missing')
    expect(change('X', 'New', { ...note, key: work('2612.00002') })).toBe('missing')
    expect(refusal(lab.change({ kind: 'delete-note', ...note, expected: 'Old' }))).toBe('conflict')
    expect(lab.notes(P)).toEqual(['X'])
  })
})

describe('D7: the limits of the old places', () => {
  const twenty = Array.from({ length: 20 }, (_, index) => `N${index}`)

  it('a full list keeps its entries, and the new tables get the rest', () => {
    const lab = new Lab().reader(A, P, { notes: twenty, projects: twenty })
    lab.open()
    lab.place = { report: null, openScope: A }
    lab.addNote(P, 'Note 21')
    const project = createProject(lab, 'Project 21', true)
    expect(reader(lab, A)).toMatchObject({
      notes_json: JSON.stringify(twenty),
      projects_json: JSON.stringify(twenty)
    })
    expect(lab.notes(P)).toHaveLength(21)
    expect(lab.projects(P)).toHaveLength(21)
    settled(lab)
    // A full list still loses and changes entries.
    const [first] = lab.noteRows(P)
    done(
      lab.change({ kind: 'delete-note', key: work(P), noteId: String(first?.id), expected: 'N0' })
    )
    done(lab.change({ kind: 'rename-project', projectId: project, name: 'Later' }))
    const n1 = String(lab.rows("SELECT id FROM library_project WHERE name = 'N1'")[0]?.['id'])
    done(lab.change({ kind: 'rename-project', projectId: n1, name: 'M1' }))
    expect(reader(lab, A)).toMatchObject({
      notes_json: JSON.stringify(twenty.slice(1)),
      projects_json: JSON.stringify(twenty.map((name) => (name === 'N1' ? 'M1' : name)))
    })
    expect(lab.repository.getReaderState(A).papers).toHaveLength(1)
    settled(lab)
  })

  it('merged works above the limits keep everything, and old code reads each row', () => {
    const lab = new Lab()
      .reader(A, P, { notes: twenty, projects: twenty })
      .reader(B, P, { notes: ['a', 'b', 'c'], projects: ['a', 'b'] })
    expect(lab.notes(P)).toHaveLength(23)
    expect(lab.projects(P)).toHaveLength(22)
    expect([A, B].map((scope) => lab.repository.getReaderState(scope).papers.length)).toEqual([
      1, 1
    ])
  })

  it('a full source gets no new row, and an old identifier and no source write new tables', () => {
    const lab = new Lab().item('old', { externalId: 'math.GT/0309136' })
    const insert = lab.database.prepare(
      "INSERT INTO reader_paper_state VALUES (?, ?, 0, 0, '[]', '[]', ?)"
    )
    lab.database.transaction(() => {
      for (let index = 2; index <= READER_STATE_MAX_PAPERS + 1; index += 1)
        insert.run(A, `2612.${String(index).padStart(5, '0')}`, T0)
    })()
    lab.open()
    const read = {
      kind: 'mark',
      key: work(P),
      origin: REPORT,
      mark: 'read',
      value: true,
      by: 'user'
    } as const
    done(lab.change(read, fromReport(A)))
    expect(lab.marks(P)).toBe('read')
    expect(reader(lab, A)).toMatchObject({ is_read: 0 })
    expect(lab.rows('SELECT count(*) AS rows FROM reader_paper_state')).toEqual([
      { rows: READER_STATE_MAX_PAPERS }
    ])
    // A row that the full source already has can still change.
    done(lab.change({ ...read, key: work('2612.00002') }, fromReport(A, '2612.00002')))
    expect(lab.rows('SELECT count(*) AS rows FROM reader_paper_state WHERE is_read = 1')).toEqual([
      { rows: 1 }
    ])
    const legacy = { ...read, key: 'arxiv:math/0309136' as typeof read.key, origin: item('old') }
    done(lab.change(legacy, { openScope: B }))
    done(lab.mark('2612.00003', 'read', true))
    expect(lab.marks('2612.00003')).toBe('read')
    expect(lab.rows('SELECT count(*) AS rows FROM reader_paper_state WHERE is_read = 1')).toEqual([
      { rows: 1 }
    ])
  })
})

describe('D27: limits and repeated requests', () => {
  it('stops at 200 notes, 100 projects and 4,000 characters', () => {
    const lab = new Lab().item('v1', { externalId: P })
    for (let index = 0; index < 199; index += 1) lab.addNote(P, `Note ${index}`)
    const add = (text: string) =>
      lab.change({ kind: 'add-note', key: work(P), origin: HERE, noteId: randomUUID(), text })
    expect(refusal(add('🙂'.repeat(2_000) + 'x'))).toBe('limit')
    done(add('🙂'.repeat(2_000)))
    expect(refusal(add('Note 201'))).toBe('limit')
    for (let index = 0; index < 100; index += 1) createProject(lab, `Project ${index}`, true)
    const outcome = lab.change({
      kind: 'create-project',
      projectId: randomUUID(),
      name: 'Project 101',
      first: { key: work(P), origin: HERE }
    })
    expect(refusal(outcome)).toBe('limit')
    const loose = createProject(lab, 'Loose')
    expect(refusal(lab.change(member(loose, true)))).toBe('limit')
    expect(lab.rows("SELECT 1 FROM library_project WHERE name = 'Project 101'")).toEqual([])
  })

  it('a repeated addition returns the state and creates nothing', () => {
    const lab = new Lab().item('v1', { externalId: P })
    const noteId = randomUUID()
    const add = (text: string) =>
      lab.change({ kind: 'add-note', key: work(P), origin: HERE, noteId, text })
    done(add('X'))
    const newer = done(lab.mark(P, 'saved', true))
    expect(add('X')).toMatchObject({ result: 'done', changeId: null, notes: [{ text: 'X' }] })
    expect(refusal(add('Y'))).toBe('conflict')
    expect(refusal(lab.undo(newer))).toBe('done')
    done(lab.change({ kind: 'delete-note', key: work(P), noteId, expected: 'X' }))
    expect(add('X')).toMatchObject({ result: 'done', changeId: null, notes: [] })
    expect(lab.notes(P)).toEqual([])

    const projectId = randomUUID()
    const create = (name: string): LibraryChange => ({
      kind: 'create-project',
      projectId,
      name,
      first: { key: work(P), origin: HERE }
    })
    expect(changeIdOf(lab.change(create('Edge')))).toBeTruthy()
    done(lab.change({ kind: 'rename-project', projectId, name: 'Core' }))
    expect(lab.change(create('Edge'))).toMatchObject({
      changeId: null,
      projects: [{ name: 'Core' }]
    })
    expect(refusal(lab.change(create('Other')))).toBe('conflict')
    done(lab.change({ kind: 'delete-project', projectId }))
    expect(lab.change(create('Edge'))).toMatchObject({
      result: 'done',
      changeId: null,
      projects: []
    })
    // Another run knows the identifiers in the file alone.
    lab.restart()
    lab.addNote(P, 'X', noteId)
    lab.restart()
    expect(refusal(add('X'))).toBe('conflict')
  })

  it('a new project stays away when its first work cannot join', () => {
    const lab = new Lab().item('v1', { externalId: P })
    done(lab.mark(P, 'dismissed', true))
    const first = { key: work(P), origin: HERE }
    const create = { kind: 'create-project', projectId: randomUUID(), name: 'Edge', first } as const
    expect(refusal(lab.change(create))).toBe('dismissed')
    expect(lab.rows('SELECT * FROM library_project')).toEqual([])
    // A refused request is not remembered.
    done(lab.mark(P, 'dismissed', false))
    done(lab.change(create))
    expect(lab.projects(P)).toEqual(['Edge'])
  })
})

describe('D10: a key and an origin that do not belong together', () => {
  it('are refused and change nothing', () => {
    const lab = new Lab()
      .item('v1', { externalId: P })
      .item('repo', { source: 'github', kind: 'repository' })
      .session('s1', day(10), [{ id: 'found', externalId: '2612.00005' }])
    lab.open()
    const [rows, old] = [lab.newRows(), lab.oldRows()]
    const save = (key: string, origin: WorkOrigin, place = {}) =>
      refusal(
        lab.change(
          { kind: 'mark', key: work(key), origin, mark: 'saved', value: true, by: 'user' },
          place
        )
      )
    expect(save(P, item('repo'))).toBe('missing')
    expect(save(P, item('none'))).toBe('missing')
    expect(save('2612.00009', HERE)).toBe('missing')
    expect(save(P, { kind: 'session', sessionId: 's1', itemId: 'found' })).toBe('missing')
    expect(save('2612.00005', { kind: 'session', sessionId: 's2', itemId: 'found' })).toBe(
      'missing'
    )
    expect(save(P, REPORT)).toBe('missing')
    expect(save('2612.00002', REPORT, fromReport(A))).toBe('missing')
    expect(lab.newRows()).toEqual(rows)
    expect(lab.oldRows()).toBe(old)
  })
})

describe('D12: a refusal and an error', () => {
  it('a refusal keeps the takeover alone and returns the committed state', () => {
    const make = () => {
      const lab = new Lab()
        .item('v1', { externalId: P })
        .session('s1', day(10), [{ id: 'v2', externalId: `${P}v2` }])
      lab.open()
      done(lab.mark(P, 'dismissed', true))
      return lab.reader(A, P, { read: true })
    }
    const lab = make()
    const control = make()
    const save = lab.mark(P, 'saved', true, { kind: 'session', sessionId: 's1', itemId: 'v2' })
    expect(save).toMatchObject({
      reason: 'dismissed',
      works: [{ marks: { read: true, dismissed: true } }]
    })
    control.library.takeOver(true)
    const places = (of: Lab) => [
      of.rows('SELECT id, triage_state FROM discovery_item'),
      of.rows('SELECT work_key, saved_at, read_at FROM library_work'),
      of.rows('SELECT * FROM library_reader'),
      of.rows('SELECT item_id, seen_triage, before_dismiss FROM library_item')
    ]
    expect(places(lab)).toEqual(places(control))
  })

  it('an error takes back everything, also the takeover', () => {
    const lab = new Lab().item('v1', { externalId: P })
    lab.open()
    lab.reader(A, P, { read: true })
    const [rows, old] = [lab.newRows(), lab.oldRows()]
    lab.database.exec(
      `CREATE TEMP TRIGGER fail_save BEFORE UPDATE OF saved_at ON main.library_work
       BEGIN SELECT RAISE(ABORT, 'Private text'); END`
    )
    expect(lab.mark(P, 'saved', true)).toEqual({ result: 'failed', problem: 'storage' })
    expect(lab.newRows()).toEqual(rows)
    expect(lab.oldRows()).toBe(old)
    lab.database.exec('DROP TRIGGER fail_save')
    done(lab.mark(P, 'saved', true))
    expect(lab.marks(P)).toBe('saved read')
  })
})

describe('the title of a report', () => {
  it('is kept with the first write from there', () => {
    const lab = new Lab()
    done(
      lab.change(
        { kind: 'add-note', key: work(P), origin: REPORT, noteId: randomUUID(), text: 'X' },
        fromReport(A)
      )
    )
    expect(
      lab.rows('SELECT fallback_title, fallback_kind, fallback_date FROM library_work')
    ).toEqual([
      { fallback_title: 'From the report', fallback_kind: 'weekly', fallback_date: '2026-12-20' }
    ])
    expect(reader(lab, A)).toMatchObject({ notes_json: '["X"]' })
    expect(lab.rows('SELECT scopes_json FROM library_note')).toEqual([{ scopes_json: `["${A}"]` }])
  })
})
