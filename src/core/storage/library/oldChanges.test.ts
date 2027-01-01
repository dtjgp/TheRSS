import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { ChangeResult } from '../../../shared/library'
import type { SavedSourceUpdateRequest } from '../../../shared/savedSourceUpdate'
import { getSavedSourceUpdate } from '../savedSourceUpdateStore'
import type { FoundItem } from './items'
import { A, B, Lab, T0, changeIdOf, day, done, refusal, work } from './lab.testSupport'

const P = '2612.00001'
const Q = '2612.00002'
const HERE = { kind: 'work' } as const
const PRIVATE_TEXT = 'Private-marker-text'
const outside = (lab: Lab) => {
  const { status } = lab.library
  return status.phase === 'ready' ? status.outside : -1
}
const states = (lab: Lab) => lab.rows('SELECT id, triage_state FROM discovery_item ORDER BY id')

/** What a refresh of the daily list stores, with the content of the item and a change. */
const refresh = (lab: Lab, id: string, change: { summary?: string; excluded?: boolean } = {}) => {
  const item = lab.repository.getDiscoveryRecord(id)
  if (!item) throw new Error('Expected an item')
  const { summary = item.summary, excluded = false } = change
  const ranked = { item: { ...item, summary }, score: 9, excluded, reasons: [] }
  lab.repository.replaceDailySourceItems(item.source, [ranked], day(21))
}

describe('R06: a write of the old interface in the same process', () => {
  const make = () => {
    const lab = new Lab()
      .item('v1', { externalId: `${P}v1`, triage: 'viewed' })
      .item('repo', { source: 'github', kind: 'repository' })
      .session('same', day(10), [{ id: 'v1', externalId: `${P}v1` }])
      .session('other', day(11), [{ id: 'v1', externalId: `${P}v1`, summary: 'Another text' }])
    lab.open()
    return lab
  }
  const saveOld = (lab: Lab, session: string) => {
    lab.repository.saveDiscoverResult(session, 'v1', day(22))
    lab.library.takeOver(true)
  }

  it('that saves the same item with another content ends the undo, and stays', () => {
    const lab = make()
    const saved = lab.mark(P, 'saved', true)
    saveOld(lab, 'other')
    expect(refusal(lab.undo(saved))).toBe('stale')
    expect(states(lab)).toContainEqual({ id: 'v1', triage_state: 'saved' })
    expect(lab.marks(P)).toBe('saved')
    expect(outside(lab)).toBe(1)
  })

  it('that refreshes a content ends the undo without a word to the library', () => {
    const lab = make()
    done(lab.mark(P, 'saved', true))
    const removed = lab.mark(P, 'saved', false)
    refresh(lab, 'v1', { summary: 'Refreshed' })
    expect(refusal(lab.undo(removed))).toBe('stale')
    expect(lab.marks(P)).toBe('')
  })

  it.each([
    ['of another work', (lab: Lab) => refresh(lab, 'repo', { summary: 'Refreshed' })],
    ['that hides an item', (lab: Lab) => refresh(lab, 'v1', { excluded: true })],
    ['that adds a version', (lab: Lab) => void lab.item('v2', { externalId: `${P}v2` })],
    ['that adds a work', (lab: Lab) => void lab.item('new', { externalId: Q })],
    [
      'that comes back to the first content',
      (lab: Lab) => {
        refresh(lab, 'v1', { summary: 'Refreshed' })
        refresh(lab, 'v1', { summary: 'Summary of v1' })
      }
    ],
    [
      'that comes back to the first mark',
      (lab: Lab) => void lab.triage('repo', 'saved').triage('repo', 'new')
    ],
    ['in the old Reader', (lab: Lab) => void lab.reader(A, Q, { read: true })]
  ])('%s ends the undo of any kind', (_name, write) => {
    for (const change of [
      { kind: 'create-project', projectId: randomUUID(), name: 'Edge', first: null },
      { kind: 'mark', key: work(P), origin: HERE, mark: 'queued', value: true, by: 'user' }
    ] as const) {
      const lab = make()
      const result = lab.change(change)
      write(lab)
      expect(refusal(lab.undo(result))).toBe('stale')
    }
  })

  it.each([
    ['that changes nothing', (lab: Lab) => refresh(lab, 'v1')],
    ['that saves what is saved', (lab: Lab) => saveOld(lab, 'same')],
    [
      'that is rolled back',
      (lab: Lab) => {
        const write = lab.database.transaction(() => {
          refresh(lab, 'v1', { summary: 'Refreshed' })
          lab.triage('repo', 'saved')
          throw new Error('Injected')
        })
        expect(write).toThrow('Injected')
      }
    ],
    ['that is refused', (lab: Lab) => expect(() => lab.triage('none', 'saved')).toThrow()]
  ])('%s keeps the undo', (_name, write) => {
    const lab = make()
    const saved = lab.mark(P, 'saved', true)
    write(lab)
    lab.library.takeOver(true)
    expect(outside(lab)).toBe(0)
    done(lab.undo(saved))
    expect(lab.marks(P)).toBe('')
  })

  it('is not the insertion of a search result by the new interface', () => {
    const lab = make().session('found', day(12), [{ id: 'q1', externalId: Q }])
    const saved = lab.mark(P, 'saved', true)
    const origin = { kind: 'session', sessionId: 'found', itemId: 'q1' } as const
    const read = { kind: 'mark', key: work(Q), origin, mark: 'read', value: true } as const
    done(lab.change({ ...read, by: 'opening' }))
    expect(states(lab)).toContainEqual({ id: 'q1', triage_state: 'new' })
    expect(outside(lab)).toBe(0)
    done(lab.undo(saved))
  })

  it('shows at the next read, which also ends the lists that were read before', () => {
    const lab = make()
    lab.marks(P)
    const { generation } = lab.library
    refresh(lab, 'repo')
    lab.marks(P)
    expect([outside(lab), lab.library.generation]).toEqual([0, generation])
    refresh(lab, 'repo', { summary: 'Refreshed' })
    lab.marks(P)
    expect(outside(lab)).toBe(1)
    expect(lab.library.generation).not.toBe(generation)
  })

  it('has one count in a connection that opens the library again (N04)', () => {
    const lab = make()
    lab.open()
    lab.open()
    expect(lab.rows('SELECT count FROM temp.library_old_change')).toHaveLength(1)
  })

  it('leaves nothing in the file', () => {
    const lab = make()
    done(lab.mark(P, 'saved', true))
    expect(lab.rows("SELECT name FROM sqlite_master WHERE type = 'trigger'")).toEqual([])
    expect(lab.rows("SELECT name FROM sqlite_master WHERE name LIKE '%old_change%'")).toEqual([])
  })
})

describe('R04, R05 and R09: the saved source update', () => {
  const make = (authors = '["A. Author"]') => {
    const lab = new Lab()
      .item('v1', { externalId: P, triage: 'saved', seenAt: day(1) })
      .session('newer', day(5), [{ id: 'v1', externalId: P, summary: 'Newer' }])
    lab.open()
    const update = getSavedSourceUpdate(lab.database, 'v1')
    if (!update) throw new Error('Expected an update')
    const request: SavedSourceUpdateRequest = {
      itemId: 'v1',
      sessionId: 'newer',
      expectedSourceHash: update.currentSourceHash,
      sourceHash: update.sourceHash
    }
    lab.sql('UPDATE discover_result SET authors_json = ?', authors)
    const apply = () =>
      lab.library.updateContent('v1', (now, obtained) =>
        lab.repository.applySavedSourceUpdate(request, now, obtained)
      )
    return { lab, request, apply }
  }
  const everything = (lab: Lab) =>
    lab
      .rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'library_%'")
      .map(({ name }) => [name, lab.rows(`SELECT * FROM ${String(name)}`)])
  const content = (lab: Lab) => lab.rows('SELECT summary FROM discovery_item')

  it.each([1, 2])('of the old interface writes no table of a library %i', (version) => {
    const { lab, request } = make()
    lab.sql('UPDATE library_meta SET version = ?', version)
    const before = everything(lab)
    expect(before).toHaveLength(9)
    expect(lab.repository.applySavedSourceUpdate(request)).toBe('updated')
    expect(content(lab)).toEqual([{ summary: 'Newer' }])
    expect(everything(lab)).toEqual(before)
  })

  it('of the library stores the time of the search', () => {
    const { lab, apply } = make()
    expect(apply()).toBe('updated')
    expect(lab.rows('SELECT obtained_at FROM library_item')).toEqual([{ obtained_at: day(5) }])
  })

  it.each([
    ['was skipped', "UPDATE discovery_item SET triage_updated_at = 'never'"],
    ['stands for another work', "UPDATE library_item SET work_key = 'arxiv:2612.00009'"]
  ])('does not write a row that %s', (_name, damage) => {
    const { lab, apply } = make()
    lab.sql(damage)
    lab.library.takeOver(true)
    const [before, old] = [everything(lab), lab.oldRows()]
    expect(apply()).toBe('unavailable')
    expect([everything(lab), lab.oldRows()]).toEqual([before, old])
  })

  it('is not available for a row that is missing after the takeover', () => {
    const { lab } = make()
    const store = vi.fn()
    expect(lab.library.updateContent('none', store)).toBe('unavailable')
    expect(store).not.toHaveBeenCalled()
  })

  /** Each one against the stored item, and against the search result that would replace it (N03). */
  const LISTS = ['{}', '[3]', 'null', '"A"', '[["A"]]', `["${PRIVATE_TEXT}"`, '']
  it.each(LISTS)('is not available for authors that are no list of names: %s', (list) => {
    for (const table of ['discover_result', 'discovery_item']) {
      const { lab, request, apply } = make()
      lab.library.takeOver(true)
      lab.sql(`UPDATE ${table} SET authors_json = ?`, list)
      const rows = () => lab.rows('SELECT * FROM discovery_item')
      const before = rows()
      expect(getSavedSourceUpdate(lab.database, 'v1')).toBeNull()
      expect(lab.repository.applySavedSourceUpdate(request)).toBe('unavailable')
      expect(apply()).toBe('unavailable')
      expect(rows()).toEqual(before)
      const message = 'The local index contains an invalid string list'
      if (table === 'discover_result') {
        // The other writes that would copy the damaged list, also without a library.
        lab.sql("UPDATE discovery_item SET triage_state = 'viewed'")
        const viewed = rows()
        expect(() => lab.repository.saveDiscoverResult('newer', 'v1')).toThrow(message)
        expect(() => lab.repository.materializeDiscoverResultForAnalysis('newer', 'v1')).toThrow(
          message
        )
        expect(rows()).toEqual(viewed)
      } else expect(() => lab.repository.getDiscoveryRecord('v1')).toThrow(message)
    }
  })

  it('is not available when the authors cannot be read, and shows no text of them', () => {
    const { lab, request, apply } = make(PRIVATE_TEXT)
    expect(getSavedSourceUpdate(lab.database, 'v1')).toBeNull()
    expect(lab.repository.applySavedSourceUpdate(request)).toBe('unavailable')
    expect(apply()).toBe('unavailable')
    expect(content(lab)).toEqual([{ summary: 'Summary of v1' }])
    lab.sql("UPDATE discovery_item SET triage_state = 'viewed'")
    let error: unknown
    try {
      lab.library.useSessionItem('newer', 'v1', () => undefined)
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(Error)
    expect([String(error), (error as Error).stack, (error as Error).cause].join()).not.toContain(
      PRIVATE_TEXT.slice(0, 8)
    )
  })
})

describe('R07: an old Reader row whose key was damaged', () => {
  const make = () => {
    const lab = new Lab()
      .item('v1', { externalId: P })
      .reader(A, P, { bookmarked: true, notes: ['X'], projects: ['Edge'] })
    lab.open()
    return lab
  }
  const skipped = (lab: Lab) => {
    const { status } = lab.library
    return status.phase === 'ready' ? status.skipped : -1
  }
  const move = (lab: Lab, scope: string) => {
    lab.sql('UPDATE reader_paper_state SET scope = ?', scope)
    lab.library.takeOver(true)
  }
  const removeAll = (lab: Lab) => {
    done(lab.mark(P, 'saved', false))
    const { id } = lab.noteRows(P)[0]!
    done(lab.change({ kind: 'delete-note', key: work(P), noteId: id, expected: 'X' }))
    done(lab.mark(P, 'read', true))
  }

  it('does not stop later writes, and its marks, notes and origins stay', () => {
    const lab = make()
    const queued = lab.mark(P, 'queued', true)
    move(lab, 'a damaged key')
    expect(skipped(lab)).toBe(1)
    expect(refusal(lab.undo(queued))).toBe('stale')
    expect([lab.marks(P), lab.notes(P), lab.projects(P)]).toEqual(['saved queued', ['X'], ['Edge']])
    expect(lab.rows('SELECT scopes_json FROM library_note')).toEqual([
      { scopes_json: JSON.stringify([A]) }
    ])
    expect(lab.rows('SELECT scope FROM library_reader')).toEqual([])
    const old = lab.oldPlaces()[1]
    removeAll(lab)
    expect([lab.marks(P), lab.notes(P)]).toEqual(['queued read', []])
    expect(lab.oldPlaces()[1]).toEqual(old)
  })

  it('counts as another row after the correction, and is written again', () => {
    const lab = make()
    move(lab, 'a damaged key')
    move(lab, B)
    expect(skipped(lab)).toBe(0)
    expect(lab.notes(P)).toEqual(['X'])
    expect(lab.rows('SELECT scope FROM library_reader')).toEqual([{ scope: B }])
    removeAll(lab)
    expect(lab.rows('SELECT bookmarked, notes_json FROM reader_paper_state')).toEqual([
      { bookmarked: 0, notes_json: '[]' }
    ])
  })

  it('keeps the baseline of a row whose values alone are damaged', () => {
    const lab = make().reader(A, P, { at: 'never' })
    lab.library.takeOver(true)
    expect(lab.rows('SELECT scope, skipped FROM library_reader')).toEqual([
      { scope: A, skipped: 1 }
    ])
  })
})

describe('R10: an item ID that is stored for another item', () => {
  const make = (more: { externalId?: string; source?: string }) => {
    const lab = new Lab()
      .item('v1', { externalId: P, triage: 'saved' })
      .session('found', day(5), [{ id: 'v1', summary: 'Other work', ...more }])
    lab.open()
    return lab
  }
  it.each<[string, { externalId: string; source?: string }]>([
    ['external identifier', { externalId: Q }],
    ['version', { externalId: `${P}v2` }],
    ['source', { externalId: P, source: 'openalex' }]
  ])('is refused when the %s differs', (_name, more) => {
    const lab = make(more)
    const rows = [lab.newRows(), lab.oldRows()]
    expect(() =>
      lab.library.useSessionItem('found', 'v1', (now) =>
        lab.repository.materializeDiscoverResultForAnalysis('found', 'v1', now)
      )
    ).toThrow('another one')
    const id = more.source ? 'v1' : more.externalId.replace(/v\d$/u, '')
    const origin = { kind: 'session', sessionId: 'found', itemId: 'v1' } as const
    expect(refusal(lab.mark(id, 'queued', true, origin))).toBe('missing')
    expect([lab.newRows(), lab.oldRows()]).toEqual(rows)
  })

  it('is refused for a paper that was looked up', () => {
    const lab = make({ externalId: P })
    const paper: FoundItem = {
      ...({ item_id: 'v1', source: 'arxiv', item_kind: 'paper', external_id: Q } as const),
      ...{ title: 'T', summary: 'S', authors_json: '[]', url: 'https://example.test/q' },
      ...{ published_at: T0, updated_at: T0, categories_json: '[]', topics_json: '[]' },
      ...{ language: null, stars: null }
    }
    expect(() => lab.library.addPaper(work(Q), paper, day(6))).toThrow('not of this work')
    expect(lab.rows('SELECT work_key FROM library_work')).toEqual([{ work_key: work(P) }])
  })
})

describe('R12: the number of something that was removed', () => {
  const add = (lab: Lab, noteId: string, text: string) =>
    lab.change({ kind: 'add-note', key: work(P), origin: HERE, noteId, text })
  const make = () => {
    const lab = new Lab().item('v1', { externalId: P }).reader(A, P, { notes: ['X'] })
    lab.open()
    return { lab, noteId: lab.noteRows(P)[0]!.id }
  }

  it('cannot be used for another note, and the undo still works', () => {
    const { lab, noteId } = make()
    const change = { kind: 'delete-note', key: work(P), noteId, expected: 'X' } as const
    const removed = lab.change(change)
    expect(refusal(add(lab, noteId, 'Y'))).toBe('conflict')
    expect(refusal(add(lab, noteId, 'X'))).toBe('conflict')
    lab.addNote(P, 'Z')
    done(lab.undo(removed))
    expect(lab.notes(P)).toEqual(['X', 'Z'])
    const again = lab.change(change)
    done(lab.mark(P, 'queued', true))
    expect(refusal(lab.undo(again))).toBe('stale')
    expect(refusal(add(lab, noteId, 'Y'))).toBe('conflict')
  })

  it('still answers a repeated addition with the state of now', () => {
    const { lab } = make()
    const noteId = lab.addNote(P, 'Y')
    done(lab.change({ kind: 'delete-note', key: work(P), noteId, expected: 'Y' }))
    expect(add(lab, noteId, 'Y')).toMatchObject({ result: 'done', changeId: null })
    expect(refusal(add(lab, noteId, 'Z'))).toBe('conflict')
    expect(lab.notes(P)).toEqual(['X'])
  })

  it('cannot be used for another project', () => {
    const { lab } = make()
    const projectId = randomUUID()
    const create = (name: string) =>
      lab.change({ kind: 'create-project', projectId, name, first: null })
    done(create('Edge'))
    const removed = lab.change({ kind: 'delete-project', projectId })
    expect(refusal(create('Grid'))).toBe('conflict')
    done(lab.undo(removed))
    expect(lab.rows('SELECT id, name FROM library_project')).toEqual([
      { id: projectId, name: 'Edge' }
    ])
  })
})

describe('S1: an undo that was refused', () => {
  it('has the same answer again, and does not end a newer undo', () => {
    const lab = new Lab().item('v1', { externalId: P })
    lab.open()
    const first = changeIdOf(lab.mark(P, 'queued', true))
    const second = lab.mark(P, 'saved', true)
    const refused = lab.library.undo(first)
    expect(refusal(refused.value as ChangeResult)).toBe('stale')
    lab.addNote(P, 'Later')
    expect(lab.library.undo(first)).toEqual(refused)
    const accepted = lab.library.undo(changeIdOf(second))
    done(accepted.value as ChangeResult)
    expect(lab.library.undo(first)).toEqual(refused)
    expect(lab.library.undo(changeIdOf(second))).toEqual(accepted)
    expect(lab.marks(P)).toBe('queued')
  })
})
