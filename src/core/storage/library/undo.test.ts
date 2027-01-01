import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import type { ChangeResult, LibraryChange, WorkOrigin } from '../../../shared/library'
import { applySavedSourceUpdate, getSavedSourceUpdate } from '../savedSourceUpdateStore'
import { A, B, Lab, changeIdOf, day, done, refusal, work } from './lab.testSupport'

const P = '2612.00001'
const Q = '2612.00002'
const HERE: WorkOrigin = { kind: 'work' }
const project = (lab: Lab, name: string) =>
  String(lab.rows('SELECT id FROM library_project WHERE name = ?', name)[0]?.['id'])
const filled = (dismissed = false) => {
  const lab = new Lab()
    .item('v1', { externalId: `${P}v1`, triage: 'saved', at: day(2) })
    .item('v2', { externalId: `${P}v2`, excluded: 1, at: day(3) })
    .item('repo', { source: 'github', kind: 'repository' })
    .reader(A, P, {
      bookmarked: true,
      read: true,
      projects: ['One', 'Edge'],
      notes: ['X', 'Y', 'X'],
      at: day(4)
    })
    .reader(B, P, { projects: ['Edge'], notes: ['X'], at: day(5) })
    .reader(B, Q, { projects: ['Edge'], at: day(6) })
  lab.open()
  lab.place = { report: null, openScope: A }
  if (dismissed) done(lab.mark(P, 'dismissed', true))
  return lab
}
const note = (lab: Lab, index: number) => {
  const row = lab.noteRows(P)[index]
  return { key: work(P), noteId: String(row?.id), expected: String(row?.text) }
}
const mark = (name: 'saved' | 'queued' | 'read' | 'dismissed', value: boolean, origin = HERE) =>
  ({ kind: 'mark', key: work(P), origin, mark: name, value, by: 'user' }) as const

const WRITES: [string, (lab: Lab) => LibraryChange, boolean?][] = [
  ['unsave', () => mark('saved', false)],
  ['queue', () => mark('queued', true)],
  ['unread', () => mark('read', false)],
  ['dismiss', () => mark('dismissed', true)],
  ['restore', () => mark('dismissed', false), true],
  [
    'remove from a project',
    (lab) => ({
      kind: 'member',
      key: work(P),
      origin: HERE,
      projectId: project(lab, 'Edge'),
      value: false
    })
  ],
  [
    'add to a project',
    (lab) => ({
      kind: 'member',
      key: work(Q),
      origin: HERE,
      projectId: project(lab, 'One'),
      value: true
    })
  ],
  [
    'create a project',
    () => ({
      kind: 'create-project',
      projectId: randomUUID(),
      name: 'New',
      first: { key: work(P), origin: HERE }
    })
  ],
  [
    'rename a project',
    (lab) => ({ kind: 'rename-project', projectId: project(lab, 'Edge'), name: 'Core' })
  ],
  ['delete a project', (lab) => ({ kind: 'delete-project', projectId: project(lab, 'Edge') })],
  ['edit a note', (lab) => ({ kind: 'edit-note', ...note(lab, 2), text: 'Z' })],
  ['delete a note', (lab) => ({ kind: 'delete-note', ...note(lab, 0) })]
]

describe('D20: an undo', () => {
  it.each(WRITES)(
    'of "%s" returns every field to its value',
    (_name, change, dismissed = false) => {
      const lab = filled(dismissed)
      const before = [lab.newRows(), lab.oldRows()]
      const result = lab.change(change(lab))
      expect([lab.newRows(), lab.oldRows()]).not.toEqual(before)
      const undone = lab.undo(done(result))
      expect(undone).toMatchObject({ result: 'done', changeId: null })
      expect([lab.newRows(), lab.oldRows()]).toEqual(before)
      lab.library.takeOver(true)
      expect([lab.newRows(), lab.oldRows()]).toEqual(before)
    }
  )

  it('of a save returns the hidden state of the item too', () => {
    const lab = filled()
    done(lab.mark(P, 'saved', false))
    const before = [lab.newRows(), lab.oldRows()]
    const saved = lab.change(mark('saved', true, { kind: 'item', itemId: 'v2' } as never))
    expect(lab.rows("SELECT excluded FROM discovery_item WHERE id = 'v2'")).toEqual([
      { excluded: 0 }
    ])
    done(lab.undo(saved))
    expect([lab.newRows(), lab.oldRows()]).toEqual(before)
  })

  it('keeps an automatic read mark and new notes that came later', () => {
    const lab = filled()
    done(lab.mark(P, 'read', false))
    const removed = lab.change({ kind: 'delete-note', ...note(lab, 2) })
    lab.addNote(P, 'Later')
    done(lab.change({ ...mark('read', true), by: 'opening' }))
    done(lab.undo(removed))
    expect(lab.marks(P)).toBe('saved read')
    expect(lab.notes(P)).toEqual(['X', 'Y', 'X', 'Later'])
    expect(
      lab.rows('SELECT is_read, notes_json FROM reader_paper_state WHERE scope = ?', A)
    ).toEqual([{ is_read: 1, notes_json: '["X","Y","X","Later"]' }])
    lab.restart()
    expect(lab.notes(P)).toEqual(['X', 'Y', 'X', 'Later'])
  })

  it('gives 201 notes after a removal and an addition, and a full old list stays as it is', () => {
    const twenty = Array.from({ length: 20 }, (_, index) => `N${index}`)
    const lab = new Lab().reader(A, P, { notes: twenty })
    lab.open()
    lab.place = { report: null, openScope: A }
    for (let index = 20; index < 200; index += 1) lab.addNote(P, `N${index}`)
    const removed = lab.change({ kind: 'delete-note', ...note(lab, 0) })
    lab.addNote(P, 'N200')
    done(lab.undo(removed))
    expect(lab.notes(P)).toEqual(Array.from({ length: 201 }, (_, index) => `N${index}`))
    expect(lab.rows('SELECT notes_json FROM reader_paper_state')).toEqual([
      { notes_json: JSON.stringify([...twenty.slice(1), 'N200']) }
    ])
    lab.restart()
    expect(lab.notes(P)).toHaveLength(201)
  })
})

describe('D20: what ends the undo', () => {
  const stale = (lab: Lab, result: ChangeResult) => {
    const rows = () => [lab.rows('SELECT work_key, saved_at FROM library_work'), lab.notes(P)]
    const before = rows()
    const answer = lab.undo(result)
    expect(refusal(answer)).toBe('stale')
    expect(rows()).toEqual(before)
    expect(answer).toMatchObject({ works: [{ key: work(P) }] })
  }
  it('an old change of another work', () => {
    const lab = filled()
    const result = lab.mark(P, 'saved', false)
    lab.reader(B, Q, { read: true })
    stale(lab, result)
    expect(lab.marks(Q)).toBe('read')
  })

  it('an old change that brings nothing back', () => {
    const lab = filled()
    const result = lab.mark(P, 'saved', false)
    lab.reader(A, P, { notes: ['X', 'X', 'Y'] })
    stale(lab, result)
  })

  it('another process that writes the new tables alone', () => {
    const lab = filled()
    const result = lab.mark(P, 'saved', false)
    const other = new Database(lab.path)
    other
      .prepare("UPDATE library_work SET to_read_at = ? WHERE work_key = 'item:repo' OR 1")
      .run(day(9))
    other.close()
    stale(lab, result)
    expect(lab.library.status).toMatchObject({ outside: 1 })
  })

  it('a renamed project keeps a name that the old interface added at another source', () => {
    const lab = filled()
    const renamed = lab.change({
      kind: 'rename-project',
      projectId: project(lab, 'Edge'),
      name: 'Core'
    })
    lab.reader(B, Q, { projects: ['Core', 'Core two'] })
    expect(refusal(lab.undo(renamed))).toBe('stale')
    expect(lab.projects(P)).toEqual(['Core', 'One'])
    expect(lab.projects(Q)).toEqual(['Core', 'Core two'])
  })

  it('a newer change, which takes its place', () => {
    const lab = filled()
    const first = lab.mark(P, 'saved', false)
    const second = lab.mark(Q, 'queued', true)
    stale(lab, first)
    done(lab.undo(second))
    expect(lab.marks(Q)).toBe('')
  })
})

describe('D20 and T1: new content of a version', () => {
  const FIRST = { id: 'v1', externalId: `${P}v1`, summary: 'First' }
  const SECOND = { ...FIRST, summary: 'Second' }
  const make = () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, summary: 'First', triage: 'saved' })
      .session('first', day(10), [FIRST])
      .session('second', day(11), [SECOND])
    lab.open()
    return lab
  }
  const analyse = (lab: Lab, session: string) =>
    lab.library.useSessionItem(session, 'v1', (now) =>
      lab.repository.materializeDiscoverResultForAnalysis(session, 'v1', now)
    )
  const summary = (lab: Lab) =>
    lab.rows("SELECT summary FROM discovery_item WHERE id = 'v1'")[0]?.['summary']

  it('ends the undo of the marks, also when the first content returns', () => {
    const lab = make()
    const result = lab.mark(P, 'saved', false)
    analyse(lab, 'second')
    expect(summary(lab)).toBe('Second')
    analyse(lab, 'first')
    expect(summary(lab)).toBe('First')
    expect(refusal(lab.undo(result))).toBe('stale')
    expect(lab.marks(P)).toBe('')
    expect(lab.rows('SELECT triage_state FROM discovery_item')).toEqual([
      { triage_state: 'viewed' }
    ])
  })

  it('does not end it with the same content, or when the write fails', () => {
    const lab = make()
    const result = lab.mark(P, 'saved', false)
    analyse(lab, 'first')
    expect(() =>
      lab.library.useSessionItem('second', 'v1', (now) => {
        lab.repository.materializeDiscoverResultForAnalysis('second', 'v1', now)
        throw new Error('Injected')
      })
    ).toThrow('Injected')
    expect(summary(lab)).toBe('First')
    analyse(lab, 'first')
    done(lab.undo(result))
    expect(lab.marks(P)).toBe('saved')
  })

  it('does not end the undo of a project or a note, or of another work', () => {
    const lab = make().item('repo', { source: 'github', kind: 'repository' })
    done(lab.mark(P, 'saved', false))
    const created = lab.change({
      kind: 'create-project',
      projectId: randomUUID(),
      name: 'Edge',
      first: { key: work(P), origin: HERE }
    })
    analyse(lab, 'second')
    done(lab.undo(created))
    const other = lab.mark('repo', 'saved', true)
    analyse(lab, 'first')
    done(lab.undo(other))
  })

  it('counts a saved source update as new content', () => {
    const lab = make()
    const result = lab.mark(P, 'queued', true)
    const update = getSavedSourceUpdate(lab.database, 'v1')
    expect(update).toMatchObject({ sessionId: 'second' })
    if (!update) return
    const status = lab.library.updateContent('v1', (now) =>
      applySavedSourceUpdate(
        lab.database,
        {
          itemId: 'v1',
          sessionId: update.sessionId,
          expectedSourceHash: update.currentSourceHash,
          sourceHash: update.sourceHash
        },
        now
      )
    )
    expect(status).toBe('updated')
    expect(refusal(lab.undo(result))).toBe('stale')
    expect(lab.marks(P)).toBe('saved queued')
  })
})

describe('D21: the identifier of an undo', () => {
  it('works once, and a lost reply can be asked for again', () => {
    const lab = filled()
    const id = changeIdOf(lab.mark(P, 'saved', false))
    const first = lab.library.undo(id)
    const rows = [lab.newRows(), lab.oldRows()]
    lab.addNote(Q, 'Between')
    const again = lab.library.undo(id)
    expect(again).toEqual(first)
    expect(again.seq).toBe(first.seq)
    expect(lab.newRows()[0]).toEqual(rows[0]?.[0])
  })

  it('of another run or an unknown one is stale', () => {
    const lab = filled()
    const result = lab.mark(P, 'saved', false)
    lab.restart()
    expect(refusal(lab.undo(result))).toBe('stale')
    expect(refusal(lab.library.undo(randomUUID()).value as ChangeResult)).toBe('stale')
    expect(lab.marks(P)).toBe('read')
  })

  it('stays valid after an error of the database', () => {
    const lab = filled()
    const result = lab.mark(P, 'saved', false)
    const rows = [lab.newRows(), lab.oldRows()]
    lab.database.exec(
      `CREATE TEMP TRIGGER fail_undo BEFORE UPDATE ON main.library_reader
       BEGIN SELECT RAISE(ABORT, 'full'); END`
    )
    expect(lab.undo(result)).toEqual({ result: 'failed', problem: 'storage' })
    expect([lab.newRows(), lab.oldRows()]).toEqual(rows)
    lab.database.exec('DROP TRIGGER fail_undo')
    done(lab.undo(result))
    expect(lab.marks(P)).toBe('saved read')
  })
})
