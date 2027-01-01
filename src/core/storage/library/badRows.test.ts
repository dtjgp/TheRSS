import { describe, expect, it } from 'vitest'
import { A, B, Lab, day, done, refusal, work } from './lab.testSupport'

const P = '2612.00001'
const Q = '2612.00002'
const BAD_READER = [
  ['reader-json', "projects_json = '{'"],
  ['reader-values', "notes_json = '[7]'"],
  ['reader-time', "updated_at = 'yesterday'"]
] as const

const skipped = (lab: Lab): number => {
  lab.library.takeOver(true)
  const { status } = lab.library
  return status.phase === 'ready' ? status.skipped : -1
}
const readerRow = (lab: Lab, scope = A) =>
  JSON.stringify(lab.rows('SELECT * FROM reader_paper_state WHERE scope = ?', scope))

describe('D25: a row becomes bad after the migration', () => {
  it.each(BAD_READER)('skips and counts %s, and takes over the other rows', (_category, change) => {
    const lab = new Lab().reader(A, P, { bookmarked: true, projects: ['Edge'], notes: ['X'] })
    lab.open()
    lab.sql(`UPDATE reader_paper_state SET ${change} WHERE scope = ?`, A)
    const bad = readerRow(lab)
    lab.reader(B, Q, { bookmarked: true })
    expect(skipped(lab)).toBe(1)
    expect(lab.marks(Q)).toBe('saved')
    expect(lab.marks(P)).toBe('saved')
    // No write of the new interface touches the bad row.
    const [project] = lab.rows('SELECT id FROM library_project')
    const place = { openScope: A }
    const origin = { kind: 'work' } as const
    const key = work(P)
    done(lab.change({ kind: 'mark', key, origin, mark: 'read', value: true, by: 'user' }, place))
    done(lab.undo(lab.mark(P, 'saved', false)))
    done(lab.mark(P, 'dismissed', true))
    done(lab.mark(P, 'dismissed', false))
    const [note] = lab.noteRows(P)
    const id = String(note?.id)
    done(lab.change({ kind: 'edit-note', key, noteId: id, expected: 'X', text: 'Y' }))
    done(lab.change({ kind: 'rename-project', projectId: String(project?.['id']), name: 'Other' }))
    done(lab.change({ kind: 'delete-project', projectId: String(project?.['id']) }))
    expect(readerRow(lab)).toBe(bad)
    expect(skipped(lab)).toBe(1)
  })

  it('counts rows without a usable name or identifier and gives them no baseline', () => {
    const lab = new Lab()
    lab.open()
    lab.reader('not a scope', P, { bookmarked: true }).reader(A, `${P}v2`, { bookmarked: true })
    lab.item('x'.repeat(301), { triage: 'saved' })
    expect(skipped(lab)).toBe(3)
    expect(lab.rows('SELECT * FROM library_work')).toEqual([])
    expect(lab.rows('SELECT * FROM library_reader')).toEqual([])
    lab.sql('UPDATE reader_paper_state SET arxiv_id = ? WHERE scope = ?', P, A)
    expect(skipped(lab)).toBe(2)
    expect(lab.marks(P)).toBe('saved')
  })

  it('skips an item in which only the time became bad', () => {
    const lab = new Lab().item('v1', { externalId: P, triage: 'saved' })
    lab.open()
    lab.sql("UPDATE discovery_item SET triage_updated_at = 'never'")
    expect(skipped(lab)).toBe(1)
    done(lab.mark(P, 'saved', false))
    expect(lab.rows('SELECT triage_state, triage_updated_at FROM discovery_item')).toEqual([
      { triage_state: 'saved', triage_updated_at: 'never' }
    ])
    lab.sql('UPDATE discovery_item SET triage_updated_at = ?', day(20))
    expect(skipped(lab)).toBe(0)
    // The bookmark that the user removed meanwhile does not come back.
    expect(lab.marks(P)).toBe('')
  })

  it('skips an item with a bad time and never writes it', () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, triage: 'saved' })
      .item('v2', { externalId: `${P}v2` })
    lab.open()
    lab.triage('v1', 'dismissed', 'never')
    expect(skipped(lab)).toBe(1)
    expect(lab.marks(P)).toBe('saved')
    done(lab.mark(P, 'dismissed', true))
    done(lab.mark(P, 'dismissed', false))
    done(lab.mark(P, 'saved', false))
    expect(
      lab.rows("SELECT triage_state, triage_updated_at FROM discovery_item WHERE id = 'v1'")
    ).toEqual([{ triage_state: 'dismissed', triage_updated_at: 'never' }])
    // The repair is no new dismissal, and the next change is.
    lab.triage('v1', 'dismissed')
    expect(skipped(lab)).toBe(0)
    expect(lab.marks(P)).toBe('')
    lab.triage('v1', 'saved')
    expect(skipped(lab)).toBe(0)
    expect(lab.marks(P)).toBe('saved')
  })

  it('counts a new item with a bad time, and its marks do not come back with the repair', () => {
    const lab = new Lab()
    lab.open()
    lab.item('v1', { externalId: P, triage: 'saved', at: '' })
    expect(skipped(lab)).toBe(1)
    lab.triage('v1', 'saved')
    expect(skipped(lab)).toBe(0)
    expect(lab.marks(P)).toBe('')
    lab.triage('v1', 'dismissed')
    expect(skipped(lab)).toBe(0)
    expect(lab.marks(P)).toBe('dismissed')
  })
})

describe('D25: a bad row is repaired', () => {
  it('brings back new notes and projects once, and no marks', () => {
    const lab = new Lab().reader(A, P, {})
    lab.open()
    lab.reader(A, P, {
      bookmarked: true,
      read: true,
      projects: ['Edge'],
      notes: ['X'],
      at: 'broken'
    })
    expect(skipped(lab)).toBe(1)
    expect(lab.notes(P)).toEqual([])
    lab.reader(A, P, { at: day(21) })
    expect(skipped(lab)).toBe(0)
    expect(lab.notes(P)).toEqual(['X'])
    expect(lab.projects(P)).toEqual(['Edge'])
    expect(lab.marks(P)).toBe('')
    lab.restart()
    expect(lab.notes(P)).toEqual(['X'])
    expect(lab.marks(P)).toBe('')
    lab.reader(A, P, { bookmarked: false }).library.takeOver(true)
    lab.reader(A, P, { bookmarked: true }).library.takeOver(true)
    expect(lab.marks(P)).toBe('saved')
  })

  it('does not bring back what the last valid baseline already had', () => {
    const lab = new Lab().reader(A, P, { bookmarked: true, projects: ['Edge'], notes: ['X'] })
    const [note] = lab.noteRows(P)
    lab.sql("UPDATE reader_paper_state SET updated_at = 'broken'")
    expect(skipped(lab)).toBe(1)
    done(lab.change({ kind: 'delete-note', key: work(P), noteId: String(note?.id), expected: 'X' }))
    const [project] = lab.rows('SELECT id FROM library_project')
    const projectId = String(project?.['id'])
    const origin = { kind: 'work' } as const
    done(lab.change({ kind: 'member', key: work(P), origin, projectId, value: false }))
    done(lab.mark(P, 'saved', false))
    lab.sql('UPDATE reader_paper_state SET updated_at = ?', day(21))
    expect(skipped(lab)).toBe(0)
    lab.restart()
    expect(lab.notes(P)).toEqual([])
    expect(lab.projects(P)).toEqual([])
    expect(lab.marks(P)).toBe('')
  })

  it('brings back what a source without a valid baseline has, once and with its origin', () => {
    const lab = new Lab().reader(B, P, { projects: ['Edge'], notes: ['X'] })
    const [note] = lab.noteRows(P)
    lab.reader(A, P, { bookmarked: true, projects: ['Edge'], notes: ['X'], at: 'broken' })
    expect(skipped(lab)).toBe(1)
    done(lab.change({ kind: 'delete-note', key: work(P), noteId: String(note?.id), expected: 'X' }))
    const [project] = lab.rows('SELECT id FROM library_project')
    done(lab.change({ kind: 'delete-project', projectId: String(project?.['id']) }))
    lab.sql('UPDATE reader_paper_state SET updated_at = ? WHERE scope = ?', day(21), A)
    expect(skipped(lab)).toBe(0)
    for (let run = 0; run < 2; run += 1) {
      expect(lab.notes(P)).toEqual(['X'])
      expect(lab.projects(P)).toEqual(['Edge'])
      expect(lab.marks(P)).toBe('')
      expect(lab.rows('SELECT scopes_json FROM library_note')).toEqual([
        { scopes_json: JSON.stringify([A]) }
      ])
      lab.restart()
    }
  })

  it('ends the undo when a row becomes bad and when it is repaired', () => {
    const lab = new Lab().reader(A, P, {}).item('repo', { source: 'github', kind: 'repository' })
    const first = lab.mark('repo', 'saved', true)
    lab.sql("UPDATE reader_paper_state SET updated_at = 'broken'")
    lab.library.takeOver(true)
    expect(refusal(lab.undo(first))).toBe('stale')
    const second = lab.mark('repo', 'queued', true)
    lab.sql('UPDATE reader_paper_state SET updated_at = ?', day(21))
    lab.library.takeOver(true)
    expect(refusal(lab.undo(second))).toBe('stale')
  })
})
