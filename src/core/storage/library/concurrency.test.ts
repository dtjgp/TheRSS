import { spawn } from 'node:child_process'
import { once } from 'node:events'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { A, Lab, day, done, refusal, work } from './lab.testSupport'
import { LibraryFailure } from './problems'

const P = '2612.00001'
const outside = (lab: Lab) => {
  const { status } = lab.library
  return status.phase === 'ready' ? status.outside : -1
}
/** Another connection that holds the write lock until the returned function runs. */
const lock = (lab: Lab) => {
  const other = new Database(lab.path)
  other.exec('BEGIN IMMEDIATE')
  return (end: 'COMMIT' | 'ROLLBACK' = 'ROLLBACK') => {
    other.exec(end)
    other.close()
  }
}
/** A process that holds the lock for some time, because this one waits without its event loop. */
const lockElsewhere = async (lab: Lab, milliseconds: number) => {
  const child = spawn(
    process.execPath,
    [
      '-e',
      `const db = new (require('better-sqlite3'))(${JSON.stringify(lab.path)})
       db.exec('BEGIN IMMEDIATE'); process.stdout.write('locked')
       setTimeout(() => { db.exec('ROLLBACK'); db.close() }, ${milliseconds})`
    ],
    { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'inherit'] }
  )
  const ended = once(child, 'exit')
  await once(child.stdout, 'data')
  return ended
}

describe('D11: two connections', () => {
  it('write one work in turns without a lost addition', () => {
    const lab = new Lab().item('v1', { externalId: P })
    lab.open()
    const other = new Database(lab.path)
    for (let index = 0; index < 6; index += 1) {
      lab.addNote(P, `Here ${index}`)
      other
        .prepare(
          `INSERT INTO reader_paper_state VALUES ('scope-a', ?, 0, 0, '[]', ?, ?)
           ON CONFLICT DO UPDATE SET notes_json = excluded.notes_json`
        )
        .run(P, JSON.stringify([`There ${index}`]), day(index + 1))
    }
    other.close()
    const notes = lab.notes(P)
    for (let index = 0; index < 6; index += 1)
      expect(notes).toEqual(expect.arrayContaining([`Here ${index}`, `There ${index}`]))
    expect(outside(lab)).toBe(6)
  })

  it('does not lose a write between the commit and the next read (N1)', () => {
    const lab = new Lab().item('v1', { externalId: P })
    const noteId = lab.addNote(P, 'X')
    const result = lab.mark(P, 'queued', true)
    const before = outside(lab)
    const other = new Database(lab.path)
    other.prepare('UPDATE library_note SET body = ? WHERE id = ?').run('X of there', noteId)
    other.close()
    expect(lab.notes(P)).toEqual(['X of there'])
    expect(outside(lab)).toBe(before + 1)
    expect(refusal(lab.undo(result))).toBe('stale')
  })

  it('counts a write that another connection commits directly after our own commit (N1)', () => {
    const lab = new Lab().item('v1', { externalId: P })
    const noteId = lab.addNote(P, 'X')
    const other = new Database(lab.path)
    const exec = lab.database.exec.bind(lab.database)
    // The other write is complete before our own `COMMIT` returns.
    const gap = vi.spyOn(lab.database, 'exec').mockImplementation((text) => {
      exec(text)
      if (text !== 'COMMIT') return lab.database
      gap.mockRestore()
      other.prepare('UPDATE library_note SET body = ? WHERE id = ?').run('X of there', noteId)
      other.close()
      return lab.database
    })
    const change = { kind: 'edit-note', key: work(P), noteId, expected: 'X', text: 'Y' } as const
    const edited = lab.change(change)
    expect(other.open).toBe(false)
    expect(refusal(lab.undo(edited))).toBe('stale')
    expect(outside(lab)).toBe(1)
    expect(lab.notes(P)).toEqual(['X of there'])
  })

  it('reads without the lock, and the next read takes over', () => {
    const lab = new Lab().item('v1', { externalId: P })
    lab.open()
    lab.reader(A, P, { read: true })
    const other = new Database(lab.path)
    other.prepare('UPDATE discovery_item SET score = 6').run()
    other.close()
    const unlock = lock(lab)
    const start = Date.now()
    expect(lab.marks(P)).toBe('')
    expect(Date.now() - start).toBeLessThan(500)
    expect(lab.library.status).toEqual({ phase: 'ready', outside: 0, skipped: 0 })
    unlock()
    expect(lab.marks(P)).toBe('read')
    expect(outside(lab)).toBe(1)
  })

  it('retries an own old write that could not be taken over', () => {
    const lab = new Lab().item('v1', { externalId: P })
    lab.open()
    lab.reader(A, P, { read: true })
    const unlock = lock(lab)
    lab.library.takeOver(true)
    unlock()
    // The other connection wrote nothing, so `data_version` alone does not show the work.
    expect(lab.marks(P)).toBe('read')
  })
})

describe('D16: another process has the write lock', () => {
  it('a short wait succeeds', async () => {
    const lab = new Lab().item('v1', { externalId: P })
    lab.open()
    const ended = await lockElsewhere(lab, 400)
    done(lab.mark(P, 'saved', true))
    await ended
    expect(lab.marks(P)).toBe('saved')
  })

  it('a long wait ends after about two seconds as busy, and nothing changed', () => {
    const lab = new Lab().item('v1', { externalId: P })
    const queued = lab.mark(P, 'queued', true)
    const rows = lab.newRows()
    const unlock = lock(lab)
    const start = Date.now()
    expect(lab.mark(P, 'saved', true)).toEqual({ result: 'failed', problem: 'busy' })
    const waited = Date.now() - start
    expect(waited).toBeGreaterThan(1_500)
    expect(waited).toBeLessThan(3_500)
    unlock()
    expect(lab.newRows()).toEqual(rows)
    expect(lab.database.pragma('busy_timeout', { simple: true })).toBe(5_000)
    done(lab.undo(queued))
  })

  it('a start reports busy, and a later one succeeds', () => {
    const lab = new Lab().item('v1', { externalId: P })
    const unlock = lock(lab)
    let problem = ''
    try {
      lab.open()
    } catch (error) {
      problem = error instanceof LibraryFailure ? error.problem : 'unexpected'
    }
    expect(problem).toBe('busy')
    unlock()
    lab.open()
    expect(lab.marks(P)).toBe('')
  })
})
