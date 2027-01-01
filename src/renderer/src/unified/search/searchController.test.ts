import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibrarySearch, SearchScope } from '../../../../shared/library'
import { arxivKey, FakeLibrary } from '../app/fakeLibrary.testSupport'
import { setupLibrary } from '../app/library.testSupport'
import { MOST_READS } from '../app/libraryReads'
import { createSearchController, DISCOVER_ROW, INDEX_PAUSE, rowOf } from './searchController'

const ONE = arxivKey('2601.00001')
const TWO = arxivKey('2601.00002')
const THREE = arxivKey('2601.00003')
const rowOne = `work:${ONE}`
const rowTwo = `work:${TWO}`
const titled = (text: string) => ({
  marks: { saved: true },
  entry: { title: { text, from: 'item' } as const },
  versions: [
    {
      itemId: `arxiv:${text}`,
      source: 'arxiv' as const,
      externalId: text,
      title: text,
      authors: [],
      summary: null,
      url: 'https://arxiv.org/abs/1',
      publishedAt: '2026-12-01T00:00:00.000Z',
      obtainedAt: '2026-12-01T00:00:00.000Z',
      about: false,
      saved: true
    }
  ]
})
const running = (done: number) => ({ state: 'running', done, total: 40 }) as const

function setup(library = new FakeLibrary()) {
  library.put(ONE, titled('KV one'))
  library.put(TWO, titled('KV two'))
  const { store } = setupLibrary(library)
  const search = createSearchController(store)
  const stop = search.start()
  const asked = () => library.search.calls.map(({ args: { query, scope } }) => [query, scope])
  const state = () => search.getSnapshot()
  const rows = () => state().groups.flatMap(({ hits }) => hits.map(rowOf))
  const settle = () => vi.advanceTimersByTimeAsync(0)
  const type = async (text: string) => {
    search.setText(text, false)
    await vi.advanceTimersByTimeAsync(250)
  }
  /** The next answers wait for the test. */
  const hold = () => {
    const { auto } = library.search
    library.search.auto = null
    /** Answers the call with what the library has now. */
    const answer = async (index = library.search.count - 1) => {
      const call = library.search.calls[index]!
      call.reply(await auto!(call.args))
      await settle()
    }
    return { answer, release: () => (library.search.auto = auto) }
  }
  search.show()
  return { library, store, search, stop, asked, state, rows, settle, type, hold }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('requests', () => {
  it('asks once, 250 ms after the last change, for the text without outer spaces', async () => {
    const { search, asked, state } = setup()
    for (const text of ['K', ' KV', ' KV o']) {
      search.setText(text, false)
      await vi.advanceTimersByTimeAsync(249)
    }
    expect(asked()).toEqual([])
    expect(state().phase).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(asked()).toEqual([['KV o', 'all']])
    // Only an outer space more: it is the same question.
    search.setText(' KV o ', false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked()).toHaveLength(1)
  })

  it.each(['K ', '\u{1F600}'])('does not ask for one character: “%s”', async (text) => {
    const { asked, state, type } = setup()
    await type('KV')
    await type(text)
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked()).toHaveLength(1)
    expect(state()).toMatchObject({ phase: 'short', groups: [], index: null, selected: null })
  })

  it('drops the late reply and the late failure of an older question', async () => {
    const { library, state, rows, type, hold } = setup()
    const { answer } = hold()
    for (const text of ['KV one', 'KV none', 'KV two']) await type(text)
    await answer(2)
    await answer(0)
    library.search.calls[1]!.fail()
    await vi.advanceTimersByTimeAsync(1000)
    expect(state().phase).toBe('ready')
    expect(rows()).toEqual([rowTwo])
    expect(library.search.count).toBe(3)
  })

  it('asks at once in another scope, and the old results cannot be opened until the reply', async () => {
    const { search, asked, state, rows, type, hold } = setup()
    await type('KV')
    expect(search.chosen()).toMatchObject({ kind: 'hit', group: 'saved', hit: { kind: 'work' } })
    const { answer } = hold()
    search.setScope('results')
    expect(asked().at(-1)).toEqual(['KV', 'results'])
    expect(state()).toMatchObject({ phase: 'pending', selected: null })
    expect(rows()).toEqual([rowOne, rowTwo])
    expect(search.chosen()).toBeNull()
    search.move('ArrowDown')
    expect(search.chosen()).toBeNull()
    await answer()
    expect(state()).toMatchObject({ phase: 'ready', scope: 'results', groups: [] })
    search.setScope('results')
    expect(asked()).toHaveLength(2)
  })

  it('disables the results as soon as the text changes', async () => {
    const { search, state, rows, type } = setup()
    await type('KV')
    search.setText('KV o', false)
    expect(state()).toMatchObject({ phase: 'pending', selected: null })
    expect(rows()).toEqual([rowOne, rowTwo])
    expect(search.chosen()).toBeNull()
  })

  it('waits for the end of a composition', async () => {
    const { search, asked, state, type } = setup()
    await type('KV')
    search.setText('KV huan', true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked()).toHaveLength(1)
    expect(state().phase).toBe('pending')
    search.setText('KV 缓', true)
    search.endComposition()
    await vi.advanceTimersByTimeAsync(250)
    expect(asked().slice(1)).toEqual([['KV 缓', 'all']])
  })

  it.each(['stop', 'hide', 'clear'] as const)('%s ends the waiting question', async (end) => {
    const { search, asked, stop } = setup()
    search.setText('KV', false)
    if (end === 'stop') stop()
    else search[end]()
    await vi.advanceTimersByTimeAsync(5000)
    expect(asked()).toEqual([])
  })
})

describe('answers that do not count', () => {
  /** A write that was confirmed after the search had begun makes its reply too old. */
  const setupOld = () => {
    const f = setup()
    const { answer } = f.hold()
    const save = async (value: boolean) => {
      f.store.setMark({ key: ONE, origin: { kind: 'work' }, label: 'one' }, 'queued', value, 'user')
      await f.settle()
    }
    return { ...f, answer, save }
  }

  it('asks again after a reply that is too old, and shows only the newer one', async () => {
    const { library, store, settle, type, save, state, rows, answer } = setupOld()
    store.request([ONE])
    await settle()
    await type('KV')
    const old = library.search.last
    const tooOld = library.reply<LibrarySearch>({
      groups: [],
      index: { state: 'none', done: 0, total: 0 }
    })
    await save(true)
    old.reply(tooOld)
    await settle()
    expect(state()).toMatchObject({ phase: 'pending', groups: [] })
    expect(library.search.count).toBe(2)
    await answer()
    expect(state().phase).toBe('ready')
    expect(rows()).toEqual([rowOne, rowTwo])
  })

  it('stops after a few of them and says that the search failed', async () => {
    const { library, store, settle, type, save, state } = setupOld()
    store.request([ONE])
    await settle()
    await type('KV')
    for (let read = 1; read <= MOST_READS; read++) {
      expect(library.search.count).toBe(read)
      const { last } = library.search
      const tooOld = library.reply<LibrarySearch>({
        groups: [],
        index: { state: 'none', done: 0, total: 0 }
      })
      await save(read % 2 === 1)
      last.reply(tooOld)
      await settle()
    }
    expect(state()).toMatchObject({ phase: 'failed', groups: [], selected: null })
    await vi.advanceTimersByTimeAsync(5000)
    expect(library.search.count).toBe(MOST_READS)
  })

  it('does not ask again for a question that was replaced', async () => {
    const { library, search, settle, type, state } = setupOld()
    await type('KV')
    search.clear()
    library.search.last.fail()
    await settle()
    expect(library.search.count).toBe(1)
    expect(state().phase).toBe('short')
  })
})

describe('failures', () => {
  it('shows a failure and asks the same again', async () => {
    const { library, search, asked, state, settle, type, hold } = setup()
    const { release } = hold()
    await type('KV')
    library.search.last.fail()
    await settle()
    expect(state()).toMatchObject({ phase: 'failed', groups: [], selected: null })
    release()
    search.retry()
    expect(state().phase).toBe('pending')
    await settle()
    expect(asked()).toEqual([
      ['KV', 'all'],
      ['KV', 'all']
    ])
    expect(state()).toMatchObject({ phase: 'ready', selected: rowOne })
  })

  it('opens the library again before the next question, and only once', async () => {
    const { library, search, state, asked, settle, type } = setup()
    library.fail('busy')
    await type('KV')
    expect(state().phase).toBe('failed')
    library.open.auto = null
    search.retry()
    search.retry()
    expect(state().phase).toBe('pending')
    expect(library.open.calls.map(({ args }) => args)).toEqual([true])
    expect(asked()).toHaveLength(1)
    library.status = { phase: 'ready', outside: 0, skipped: 0 }
    library.open.last.reply(library.reply(null))
    await settle()
    expect(state()).toMatchObject({ phase: 'ready', selected: rowOne })
    expect(asked()).toHaveLength(2)
  })

  it.each(['reply', 'rejection'])(
    'says so when the library still does not open: %s',
    async (by) => {
      const { library, search, state, asked, settle, type } = setup()
      library.fail('busy')
      await type('KV')
      library.open.auto = null
      search.retry()
      if (by === 'reply') library.open.last.reply(library.reply(null))
      else library.open.last.fail()
      await settle()
      expect(state().phase).toBe('failed')
      expect(asked()).toHaveLength(1)
      // The user can try again.
      search.retry()
      expect(state().phase).toBe('pending')
    }
  )

  it('searches by itself when the library was opened from another place', async () => {
    const { library, store, state, settle, type } = setup()
    library.fail('busy')
    await type('KV')
    expect(state().phase).toBe('failed')
    library.status = { phase: 'ready', outside: 0, skipped: 0 }
    store.retry()
    await settle()
    expect(state()).toMatchObject({ phase: 'ready', selected: rowOne })
  })

  it('does not wait for the library after another question', async () => {
    const { library, search, state, asked, settle, type } = setup()
    library.fail('busy')
    await type('KV')
    library.open.auto = null
    search.retry()
    search.clear()
    library.status = { phase: 'ready', outside: 0, skipped: 0 }
    library.open.last.reply(library.reply(null))
    await settle()
    expect(state().phase).toBe('short')
    expect(asked()).toHaveLength(1)
  })
})

describe('while the reports are read', () => {
  it('asks again at a fixed distance until the end, without the words of a new question', async () => {
    const { library, search, state, rows, asked, type } = setup()
    library.put(THREE, {
      entry: { title: { text: 'KV three', from: { report: 'daily', date: '2026-12-20' } } },
      editions: ['2026-12-20']
    })
    library.index = running(12)
    await type('KV')
    expect(state()).toMatchObject({ phase: 'ready', index: running(12) })
    expect(rows()).toEqual([rowOne, rowTwo])
    search.move('ArrowDown')
    const phases = new Set<string>()
    const end = search.subscribe(() => phases.add(state().phase))
    library.index = running(30)
    await vi.advanceTimersByTimeAsync(INDEX_PAUSE - 1)
    expect(asked()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(asked()).toHaveLength(2)
    expect(state()).toMatchObject({ index: running(30), selected: rowTwo })
    library.index = { state: 'done', done: 40, total: 40 }
    await vi.advanceTimersByTimeAsync(INDEX_PAUSE)
    // The new group is above, and the selected row is still the same record.
    expect(rows()).toEqual([`work:${THREE}`, rowOne, rowTwo])
    expect(state()).toMatchObject({ index: { state: 'done' }, selected: rowTwo })
    await vi.advanceTimersByTimeAsync(20 * INDEX_PAUSE)
    expect(asked()).toHaveLength(3)
    expect([...phases]).toEqual(['ready'])
    end()
  })

  it('keeps a row that the user selects while the question is on its way', async () => {
    const { library, search, state, type, hold } = setup()
    library.index = running(1)
    await type('KV')
    const { answer } = hold()
    await vi.advanceTimersByTimeAsync(INDEX_PAUSE)
    expect(search.chosen()).toMatchObject({ kind: 'hit' })
    search.move('ArrowUp')
    await answer()
    expect(state().selected).toBe(DISCOVER_ROW)
  })

  it('selects the first record when there was none before', async () => {
    const { library, state, type } = setup()
    library.works.clear()
    library.index = running(1)
    await type('KV')
    expect(state().selected).toBeNull()
    library.put(ONE, titled('KV one'))
    await vi.advanceTimersByTimeAsync(INDEX_PAUSE)
    expect(state().selected).toBe(rowOne)
  })

  it('selects nothing in place of a record that is gone', async () => {
    const { library, state, rows, type } = setup()
    library.index = running(1)
    await type('KV')
    library.works.delete(ONE)
    await vi.advanceTimersByTimeAsync(INDEX_PAUSE)
    expect(rows()).toEqual([rowTwo])
    expect(state().selected).toBeNull()
  })

  it.each([
    ['hide', 'waits'],
    ['clear', 'waits'],
    ['stop', 'waits'],
    ['hide', 'asks'],
    ['clear', 'asks'],
    ['stop', 'asks']
  ] as const)('%s ends it while it %s', async (end, moment) => {
    const { library, search, stop, asked, type, hold } = setup()
    library.index = running(1)
    await type('KV')
    const { answer } = hold()
    if (moment === 'asks') await vi.advanceTimersByTimeAsync(INDEX_PAUSE)
    const { length } = asked()
    if (end === 'stop') stop()
    else search[end]()
    const before = search.getSnapshot()
    if (moment === 'asks') await answer()
    await vi.advanceTimersByTimeAsync(10 * INDEX_PAUSE)
    expect(asked()).toHaveLength(length)
    expect(search.getSnapshot()).toBe(before)
  })

  it.each(['text', 'scope'] as const)('goes on with the other question: %s', async (change) => {
    const { library, search, asked, type } = setup()
    library.index = running(1)
    await type('KV')
    if (change === 'text') await type('KV one')
    else search.setScope('daily')
    await vi.advanceTimersByTimeAsync(2 * INDEX_PAUSE)
    const next = change === 'text' ? ['KV one', 'all'] : ['KV', 'daily']
    expect(asked()).toEqual([['KV', 'all'], next, next, next])
  })

  it('keeps the results of a repetition without an answer, says so, and stops', async () => {
    const { library, search, state, rows, asked, settle, type, hold } = setup()
    library.index = running(1)
    await type('KV')
    const { release } = hold()
    await vi.advanceTimersByTimeAsync(INDEX_PAUSE)
    library.search.last.fail()
    await settle()
    expect(state()).toMatchObject({ phase: 'ready', outdated: true, selected: rowOne })
    expect(rows()).toEqual([rowOne, rowTwo])
    await vi.advanceTimersByTimeAsync(10 * INDEX_PAUSE)
    expect(asked()).toHaveLength(2)
    release()
    search.retry()
    await settle()
    expect(state()).toMatchObject({ phase: 'ready', outdated: false, selected: rowOne })
  })
})

describe('reading the reports again', () => {
  const failed = { state: 'failed', done: 7, total: 8 } as const

  it('starts once, and then follows the new run to its end', async () => {
    const { library, search, state, asked, settle, type } = setup()
    library.index = failed
    await type('KV')
    expect(state().index).toEqual(failed)
    await vi.advanceTimersByTimeAsync(10 * INDEX_PAUSE)
    expect(asked()).toHaveLength(1)
    search.move('ArrowDown')
    library.retryIndex.auto = null
    search.retryIndex()
    search.retryIndex()
    expect(library.retryIndex.count).toBe(1)
    expect(state()).toMatchObject({ phase: 'ready', indexing: true, selected: rowTwo })
    library.index = running(0)
    library.retryIndex.last.reply(library.reply(null))
    await settle()
    expect(state()).toMatchObject({ indexing: false, index: running(0), selected: rowTwo })
    library.index = { state: 'done', done: 8, total: 8 }
    await vi.advanceTimersByTimeAsync(INDEX_PAUSE)
    expect(state().index?.state).toBe('done')
  })

  it('can be repeated when the call had no answer', async () => {
    const { library, search, state, settle, type } = setup()
    library.index = failed
    await type('KV')
    library.retryIndex.auto = null
    search.retryIndex()
    library.retryIndex.last.fail()
    await settle()
    expect(state()).toMatchObject({ indexing: false, index: failed })
    search.retryIndex()
    expect(library.retryIndex.count).toBe(2)
  })

  it('asks a question again that was on its way before the new run', async () => {
    const { library, search, state, asked, settle, type, hold } = setup()
    library.index = failed
    await type('KV')
    library.retryIndex.auto = null
    search.retryIndex()
    const { release } = hold()
    search.setScope('daily')
    const old = library.search.last
    const oldReply = library.reply<LibrarySearch>({ groups: [], index: failed })
    release()
    library.index = running(0)
    library.retryIndex.last.reply(library.reply(null))
    old.reply(oldReply)
    await settle()
    expect(state()).toMatchObject({ phase: 'ready', index: running(0) })
    expect(asked().at(-1)).toEqual(['KV', 'daily'])
  })

  it('does not ask for a closed search', async () => {
    const { library, search, asked, settle, type } = setup()
    library.index = failed
    await type('KV')
    library.retryIndex.auto = null
    search.retryIndex()
    search.hide()
    library.retryIndex.last.reply(library.reply(null))
    await settle()
    expect(asked()).toHaveLength(1)
    expect(search.getSnapshot().indexing).toBe(false)
  })
})

describe('changes of the library', () => {
  it('reads open results again after a change from outside', async () => {
    const { library, store, search, state, rows, settle, type } = setup()
    await type('KV')
    search.move('ArrowDown')
    library.changeOutside(() => library.works.delete(ONE))
    store.focused()
    await settle()
    expect(rows()).toEqual([rowTwo])
    expect(state()).toMatchObject({ phase: 'ready', selected: rowTwo })
  })

  it('reads once again after each write of the user, also when the write failed', async () => {
    const { library, store, search, asked, state, rows, settle, type, hold } = setup()
    await type('KV')
    expect(rows()).toEqual([rowOne, rowTwo])
    const { answer, release } = hold()
    library.change.auto = null
    const forget = (key = ONE) =>
      store.setMark({ key, origin: { kind: 'work' }, label: 'KV' }, 'saved', false, 'user')
    forget()
    await settle()
    // While nobody knows the result, a search tells nothing about it.
    expect(asked()).toHaveLength(1)
    library.works.set(ONE, { ...library.works.get(ONE)!, versions: [] })
    library.finishChange()
    await settle()
    expect(asked()).toHaveLength(2)
    await answer()
    expect(rows()).toEqual([rowTwo])
    expect(state()).toMatchObject({ phase: 'ready', outdated: false })

    release()
    forget(TWO)
    await settle()
    library.change.last.fail()
    await vi.advanceTimersByTimeAsync(1000)
    const { length } = asked()
    expect(length).toBeGreaterThan(2)
    expect(rows()).toEqual([rowTwo])
    // Nothing goes on by itself.
    await vi.advanceTimersByTimeAsync(10 * INDEX_PAUSE)
    expect(asked()).toHaveLength(length)
    expect(search.getSnapshot().phase).toBe('ready')
  })

  it('needs no second reading for a question that is on its way when the write ends', async () => {
    const { library, store, asked, state, rows, settle, type, hold } = setup()
    store.request([ONE])
    await settle()
    library.change.auto = null
    store.setMark({ key: ONE, origin: { kind: 'work' }, label: 'KV' }, 'saved', false, 'user')
    await settle()
    const { answer, release } = hold()
    await type('KV')
    expect(asked()).toHaveLength(1)
    library.works.set(ONE, { ...library.works.get(ONE)!, versions: [] })
    library.finishChange()
    await settle()
    expect(asked()).toHaveLength(1)
    await answer()
    release()
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked()).toHaveLength(1)
    expect(rows()).toEqual([rowTwo])
    expect(state().phase).toBe('ready')
  })

  it('reads again after a project got another name, was made or was removed', async () => {
    const { library, store, asked, rows, settle, type } = setup()
    const { id } = library.putProject('KV project')
    store.start()
    await type('KV')
    expect(rows()).toContain(`project:${id}`)
    await store.change({ kind: 'rename-project', projectId: id, name: 'Another name' })
    await settle()
    expect(asked()).toHaveLength(2)
    expect(rows()).not.toContain(`project:${id}`)
    await store.change({ kind: 'rename-project', projectId: id, name: 'KV again' })
    await settle()
    expect(asked()).toHaveLength(3)
    expect(rows()).toContain(`project:${id}`)
    await store.change({ kind: 'delete-project', projectId: id })
    await settle()
    expect(asked()).toHaveLength(4)
    expect(rows()).not.toContain(`project:${id}`)
  })

  it('reads once for several writes that end together', async () => {
    const { library, store, asked, rows, settle, type, hold } = setup()
    await type('KV')
    library.change.auto = null
    for (const key of [ONE, TWO])
      store.setMark({ key, origin: { kind: 'work' }, label: 'KV' }, 'queued', true, 'user')
    await settle()
    const { answer } = hold()
    library.works.set(ONE, { ...library.works.get(ONE)!, versions: [] })
    library.finishChange(0)
    library.finishChange(1)
    await settle()
    expect(asked()).toHaveLength(2)
    await answer()
    expect(asked()).toHaveLength(2)
    expect(rows()).toEqual([rowTwo])
  })

  it('shows nothing any more when the library cannot be used', async () => {
    const { library, store, search, state, settle, type } = setup()
    await type('KV')
    library.fail('newer')
    store.focused()
    await settle()
    expect(state()).toMatchObject({ phase: 'failed', groups: [], selected: null })
    expect(search.chosen()).toBeNull()
  })

  it('does not ask while the search is closed', async () => {
    const { library, store, search, asked, settle, type } = setup()
    await type('KV')
    search.hide()
    library.changeOutside()
    store.focused()
    await settle()
    expect(asked()).toHaveLength(1)
  })
})

describe('selection', () => {
  it('starts at the first result and goes through the last line in both directions', async () => {
    const { search, state, type } = setup()
    await type('KV')
    const steps = (['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp'] as const).map(
      (key) => {
        search.move(key)
        return state().selected
      }
    )
    expect(steps).toEqual([rowTwo, DISCOVER_ROW, rowOne, DISCOVER_ROW, rowTwo])
    search.move('ArrowDown')
    expect(search.chosen()).toEqual({ kind: 'discover', intent: 'KV' })
  })

  it.each(['ArrowDown', 'ArrowUp'] as const)(
    'never selects the last line by itself, but %s reaches it',
    async (key) => {
      const { search, state, type } = setup()
      await type('  nothing ')
      expect(state()).toMatchObject({ phase: 'ready', selected: null })
      expect(search.chosen()).toBeNull()
      search.move(key)
      expect(search.chosen()).toEqual({ kind: 'discover', intent: 'nothing' })
    }
  )

  it('names every kind of row by its record, in every group', async () => {
    const { library, search, state, type } = setup()
    library.putNotes(ONE, ['about KV', 'KV again'])
    const project = library.putProject('KV project')
    await type('KV')
    const [first, second] = library.works.get(ONE)!.notes
    const ids = state().groups.map(({ group, hits }) => [group, hits.map(rowOf)])
    expect(ids).toEqual([
      ['saved', [rowOne, rowTwo]],
      ['notes', [`note:${first!.id}`, `note:${second!.id}`]],
      ['projects', [`project:${project.id}`]]
    ])
    search.select(`project:${project.id}`)
    expect(search.chosen()).toEqual({
      kind: 'hit',
      group: 'projects',
      hit: { kind: 'project', project }
    })
  })

  it('has nothing to select without a text', async () => {
    const { search, state } = setup()
    search.move('ArrowDown')
    expect(state().selected).toBeNull()
    search.setText('K', false)
    search.move('ArrowDown')
    expect(search.chosen()).toEqual({ kind: 'discover', intent: 'K' })
  })
})

describe('opening', () => {
  it('keeps text, scope and selection, and reads again because records can be new', async () => {
    const { search, asked, state, rows, settle, type } = setup()
    await type('KV')
    search.move('ArrowDown')
    search.hide()
    search.show()
    search.show()
    expect(asked()).toHaveLength(2)
    expect(state()).toMatchObject({ open: true, text: 'KV', phase: 'pending' })
    expect(rows()).toEqual([rowOne, rowTwo])
    // Closing it before the reply does not lose the row either.
    search.hide()
    search.show()
    await settle()
    expect(state().selected).toBe(rowTwo)
  })

  it('selects the first result when the selected one is not there any more', async () => {
    const { library, search, state, settle, type } = setup()
    await type('KV')
    search.move('ArrowDown')
    search.hide()
    library.works.delete(TWO)
    search.show()
    await settle()
    expect(state().selected).toBe(rowOne)
  })

  it('clears text and results, but keeps the scope', async () => {
    const { search, asked, state, type } = setup()
    search.setScope('saved')
    await type('KV')
    search.clear()
    expect(state()).toEqual({
      open: false,
      text: '',
      scope: 'saved',
      phase: 'short',
      groups: [],
      index: null,
      outdated: false,
      indexing: false,
      selected: null
    })
    search.show()
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked()).toHaveLength(1)
  })
})

describe('a kept search', () => {
  it('comes back closed, and asks once for its own question when it is shown', async () => {
    const { search, asked, state, settle, type, hold } = setup()
    search.setScope('saved')
    await type('KV')
    search.select(rowTwo)
    const restore = search.keep()
    search.hide()
    search.show()
    search.setScope('all')
    await type('KV one')
    // One question of the second search is on its way, and one still waits for the pause.
    const { answer, release } = hold()
    await type('third')
    const late = asked().length - 1
    search.setText('fourth', false)
    const { length } = asked()

    restore()
    expect(state()).toMatchObject({ open: false, text: 'KV', scope: 'saved' })
    await answer(late)
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked()).toHaveLength(length)
    release()
    search.show()
    expect(asked().slice(length)).toEqual([['KV', 'saved']])
    expect(state()).toMatchObject({ open: true, phase: 'pending', selected: null })
    expect(search.chosen()).toBeNull()
    await settle()
    expect(state()).toMatchObject({ phase: 'ready', selected: rowTwo })
    expect(asked()).toHaveLength(length + 1)
  })

  it('asks nothing without a text', async () => {
    const { search, asked, state, type } = setup()
    const empty = search.keep()
    await type('KV')
    const { length } = asked()
    empty()
    search.show()
    await vi.advanceTimersByTimeAsync(1000)
    expect(state()).toMatchObject({ open: true, text: '', phase: 'short', groups: [] })
    expect(asked()).toHaveLength(length)
  })
})

it('knows every scope of the library', async () => {
  const { search, asked, type } = setup()
  await type('KV')
  const scopes: SearchScope[] = ['daily', 'saved', 'results', 'notes', 'projects', 'analyses']
  for (const scope of scopes) search.setScope(scope)
  expect(asked().slice(1)).toEqual(scopes.map((scope) => ['KV', scope]))
})
