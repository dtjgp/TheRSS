import { describe, expect, it } from 'vitest'
import { A, B, Lab, T0, day, done, work } from './lab.testSupport'

const P = '2612.00001'
const scopes = (lab: Lab, table: string, by = 'body') =>
  Object.fromEntries(
    lab
      .rows(
        table === 'library_note'
          ? 'SELECT body, scopes_json FROM library_note ORDER BY position'
          : `SELECT p.name, m.scopes_json FROM library_project_work m
             JOIN library_project p ON p.id = m.project_id ORDER BY p.name`
      )
      .map((row) => [row[by], JSON.parse(String(row['scopes_json']))])
  )

describe('D2: the first takeover', () => {
  it('prefers a saved place to a dismissed one and keeps every old row', () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, triage: 'dismissed', at: day(2) })
      .item('v2', { externalId: `${P}v2`, triage: 'saved', at: day(3) })
    const before = lab.oldRows()
    expect(lab.marks(P)).toBe('saved')
    expect(lab.oldRows()).toBe(before)
    expect(lab.rows('SELECT saved_at, display_item_id FROM library_work')).toEqual([
      { saved_at: day(3), display_item_id: 'v2' }
    ])
  })

  it('makes nothing read or queued from viewed and unread records', () => {
    const lab = new Lab().item('v1', { externalId: P, triage: 'viewed' }).reader(A, P, {})
    expect(lab.marks(P)).toBe('')
    lab.item('v2', { externalId: `${P}v2` }).triage('v2', 'viewed')
    lab.library.takeOver(true)
    expect(lab.marks(P)).toBe('')
  })

  it('takes the earliest time of each mark', () => {
    const lab = new Lab()
      .item('v1', { externalId: P, triage: 'saved', at: day(9) })
      .reader(A, P, { bookmarked: true, read: true, at: day(4) })
      .reader(B, P, { read: true, at: day(3) })
    expect(lab.marks(P)).toBe('saved read')
    expect(lab.rows('SELECT saved_at, read_at FROM library_work')).toEqual([
      { saved_at: day(4), read_at: day(3) }
    ])
  })
})

describe('D2: one later takeover', () => {
  it('prefers a newly saved place to a newly dismissed one', () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, triage: 'viewed' })
      .item('v2', { externalId: `${P}v2` })
    lab.open()
    lab.triage('v1', 'dismissed').triage('v2', 'saved')
    lab.library.takeOver(true)
    expect(lab.marks(P)).toBe('saved')
    // The dismissed version returns, so the old interface shows the same.
    expect(lab.rows('SELECT id, triage_state FROM discovery_item ORDER BY id')).toEqual([
      { id: 'v1', triage_state: 'viewed' },
      { id: 'v2', triage_state: 'saved' }
    ])
  })
})

describe('D4: additions of the old interface', () => {
  it('come back after a restart with their times', () => {
    const lab = new Lab()
      .item('v1', { externalId: P })
      .item('repo', { source: 'github', kind: 'repository' })
    lab.open()
    lab.triage('repo', 'saved', day(5)).reader(A, P, {
      bookmarked: true,
      read: true,
      projects: ['Edge'],
      notes: ['One'],
      at: day(6)
    })
    lab.restart()
    expect(lab.marks('repo')).toBe('saved')
    expect(lab.marks(P)).toBe('saved read')
    expect(lab.projects(P)).toEqual(['Edge'])
    expect(lab.notes(P)).toEqual(['One'])
    expect(lab.rows('SELECT work_key, saved_at, read_at FROM library_work ORDER BY 1')).toEqual([
      { work_key: work(P), saved_at: day(6), read_at: day(6) },
      { work_key: 'item:repo', saved_at: day(5), read_at: null }
    ])
    expect(lab.rows('SELECT added_at FROM library_project_work')).toEqual([{ added_at: day(6) }])
    expect(lab.noteRows(P)).toMatchObject([{ createdAt: null, updatedAt: null }])

    lab.triage('repo', 'dismissed', day(7)).restart()
    expect(lab.marks('repo')).toBe('saved dismissed')
    lab.triage('repo', 'viewed', day(8)).restart()
    expect(lab.marks('repo')).toBe('saved')
    expect(lab.marks(P)).toBe('saved read')
  })

  it('keeps the first time of a mark that the work already has', () => {
    const lab = new Lab().reader(A, P, { bookmarked: true, at: day(2) })
    lab.open()
    lab.reader(B, P, { bookmarked: true, at: day(1) })
    lab.library.takeOver(true)
    expect(lab.rows('SELECT saved_at FROM library_work')).toEqual([{ saved_at: day(2) }])
  })

  it('accepts names with spaces, repeated names and CRLF as the old Reader does', () => {
    const lab = new Lab().reader(A, P, {
      projects: [' Edge ', 'Edge', 'edge'],
      notes: ['a\r\nb', 'a\nb']
    })
    expect(lab.projects(P)).toEqual(['Edge', 'edge'])
    expect(lab.notes(P)).toEqual(['a\nb', 'a\nb'])
  })
})

describe('D5: removals of the old interface', () => {
  it('do not change the library', () => {
    const lab = new Lab()
      .item('v1', { externalId: P, triage: 'saved' })
      .reader(A, P, { bookmarked: true, read: true, projects: ['Edge'], notes: ['One', 'Two'] })
    lab.open()
    lab
      .triage('v1', 'viewed')
      .reader(A, P, { bookmarked: false, read: false, projects: [], notes: ['Two'] })
    lab.restart()
    expect(lab.marks(P)).toBe('saved read')
    expect(lab.projects(P)).toEqual(['Edge'])
    expect(lab.notes(P)).toEqual(['One', 'Two'])
  })

  it('keep both texts of a note that was changed there', () => {
    const lab = new Lab().reader(A, P, { notes: ['Before'] })
    lab.open()
    lab.reader(A, P, { notes: ['After'] })
    expect(lab.library.takeOver(true)).toBeUndefined()
    expect(lab.notes(P)).toEqual(['Before', 'After'])
  })

  it('leave a note that the new interface changed at the same time', () => {
    const lab = new Lab().reader(A, P, { notes: ['One', 'Two'] })
    const [one] = lab.noteRows(P)
    lab.reader(A, P, { notes: ['One', 'Two of the old interface'] })
    done(
      lab.change({
        kind: 'edit-note',
        key: work(P),
        noteId: String(one?.id),
        expected: 'One',
        text: 'One of the new interface'
      })
    )
    lab.restart()
    expect(lab.notes(P)).toEqual(['One of the new interface', 'Two', 'Two of the old interface'])
  })
})

/** The scopes are read in the order of their names, so other names give the opposite order. */
describe.each([
  ['the usual order', A, B],
  ['the opposite order', B, A]
])('D6: notes and projects in %s', (_name, one, other) => {
  const absorbed = (lab: Lab) => {
    lab.library.takeOver(true)
    return lab.notes(P)
  }

  it('keeps X of the new interface while an old source adds, changes and deletes X', () => {
    const lab = new Lab().reader(one, P, {})
    lab.open()
    lab.addNote(P, 'X')
    expect(absorbed(lab.reader(one, P, { notes: ['X'] }))).toEqual(['X'])
    expect(absorbed(lab.reader(one, P, { notes: ['Y'] }))).toEqual(['X', 'Y'])
    expect(absorbed(lab.reader(one, P, { notes: [] }))).toEqual(['X', 'Y'])
    expect(scopes(lab, 'library_note')).toEqual({ X: [one], Y: [one] })
    lab.restart()
    expect(scopes(lab, 'library_note')).toEqual({ X: [one], Y: [one] })
  })

  it('sees no change in another order', () => {
    const lab = new Lab().reader(one, P, { notes: ['X', 'Y', 'Z'] })
    lab.open()
    expect(absorbed(lab.reader(one, P, { notes: ['Z', 'X', 'Y'] }))).toEqual(['X', 'Y', 'Z'])
  })

  it('takes one Y when two sources change X to Y', () => {
    const lab = new Lab().reader(one, P, { notes: ['X'] }).reader(other, P, { notes: ['X'] })
    expect(lab.notes(P)).toEqual(['X'])
    lab.reader(one, P, { notes: ['Y'] }).reader(other, P, { notes: ['Y'] })
    expect(absorbed(lab)).toEqual(['X', 'Y'])
    expect(scopes(lab, 'library_note')).toEqual({ X: [A, B], Y: [A, B] })
  })

  it('keeps two copies of one source and joins one copy of each source', () => {
    expect(new Lab().reader(one, P, { notes: ['X', 'X'] }).notes(P)).toEqual(['X', 'X'])
    const both = new Lab().reader(one, P, { notes: ['X'] }).reader(other, P, { notes: ['X'] })
    expect(both.notes(P)).toEqual(['X'])
  })

  it('takes the largest request when one source goes from 1 to 2 and another from 0 to 1', () => {
    const lab = new Lab().reader(one, P, { notes: ['X'] }).reader(other, P, {})
    lab.open()
    lab.reader(one, P, { notes: ['X', 'X'] }).reader(other, P, { notes: ['X'] })
    expect(absorbed(lab)).toEqual(['X', 'X'])
  })

  it('records both sources when the work already has the text', () => {
    const lab = new Lab().reader(one, P, {}).reader(other, P, {})
    lab.open()
    lab.addNote(P, 'X')
    lab.reader(one, P, { notes: ['X'], projects: ['Edge'] })
    lab.reader(other, P, { notes: ['X'], projects: ['Edge'] })
    expect(absorbed(lab)).toEqual(['X'])
    expect(scopes(lab, 'library_note')).toEqual({ X: [A, B] })
    expect(scopes(lab, 'projects', 'name')).toEqual({ Edge: [A, B] })
    lab.reader(one, P, { notes: [], projects: [] })
    lab.restart()
    expect(scopes(lab, 'library_note')).toEqual({ X: [A, B] })
    expect(scopes(lab, 'projects', 'name')).toEqual({ Edge: [A, B] })
  })

  it('does not bring back a note of the new interface that a source never had', () => {
    const lab = new Lab().reader(one, P, { projects: ['Edge'] })
    lab.open()
    lab.addNote(P, 'X')
    lab.reader(one, P, { projects: [] })
    expect(absorbed(lab)).toEqual(['X'])
    expect(lab.projects(P)).toEqual(['Edge'])
  })
})

describe('D13: dismissal in both interfaces', () => {
  const two = (first: 'viewed' | 'saved' = 'viewed') =>
    new Lab()
      .item('v1', { externalId: `${P}v1`, triage: first })
      .item('v2', { externalId: `${P}v2` })
  const states = (lab: Lab) =>
    lab
      .rows('SELECT triage_state FROM discovery_item ORDER BY id')
      .map((row) => row['triage_state'])
  const settled = (lab: Lab) => {
    const rows = [lab.oldRows(), lab.newRows()]
    lab.library.takeOver(true)
    expect([lab.oldRows(), lab.newRows()]).toEqual(rows)
  }

  it('the old interface dismisses and the new one restores', () => {
    const lab = two('saved')
    lab.open()
    lab.triage('v1', 'dismissed').library.takeOver(true)
    expect(lab.marks(P)).toBe('saved dismissed')
    done(lab.mark(P, 'dismissed', false))
    expect(states(lab)).toEqual(['saved', 'new'])
    settled(lab)
  })

  it('the new interface dismisses two versions and the old one restores one of them', () => {
    const lab = two('saved')
    done(lab.mark(P, 'dismissed', true))
    expect(states(lab)).toEqual(['dismissed', 'dismissed'])
    settled(lab)
    lab.triage('v2', 'viewed').library.takeOver(true)
    expect(lab.marks(P)).toBe('saved')
    expect(states(lab)).toEqual(['saved', 'viewed'])
    settled(lab)
  })

  it('the old interface saves at another place', () => {
    const lab = two()
    done(lab.mark(P, 'dismissed', true))
    lab.reader(A, P, { bookmarked: true }).library.takeOver(true)
    expect(lab.marks(P)).toBe('saved')
    expect(states(lab)).toEqual(['viewed', 'new'])
    settled(lab)
  })

  it('returns to viewed what was dismissed before the migration', () => {
    const lab = new Lab().item('v1', { externalId: P, triage: 'dismissed' })
    done(lab.mark(P, 'dismissed', false))
    expect(states(lab)).toEqual(['viewed'])
    settled(lab)
  })
})

describe('the work of an analysed item', () => {
  it('exists after the migration and after a later analysis', () => {
    const lab = new Lab().item('v1', { externalId: P }).analysis('one', 'v1')
    expect(lab.state(P).analysisCount).toBe(1)
    expect(lab.rows('SELECT work_key FROM library_work')).toEqual([{ work_key: work(P) }])
    lab.item('repo', { source: 'github', kind: 'repository' }).analysis('two', 'repo')
    lab.library.takeOver(true)
    expect(lab.rows('SELECT kind, added_at > ? AS later FROM library_work ORDER BY 1', T0)).toEqual(
      [
        { kind: 'paper', later: 1 },
        { kind: 'repository', later: 1 }
      ]
    )
  })
})
