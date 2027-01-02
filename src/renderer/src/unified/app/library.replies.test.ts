import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LIBRARY_STATES_MAX, type LibrarySearch, type WorkKey } from '../../../../shared/library'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { arxivKey, FakeLibrary } from './fakeLibrary.testSupport'
import {
  adopts,
  OTHER,
  PAPER,
  setupLibrary,
  workRef,
  type LibrarySetup
} from './library.testSupport'

let library: FakeLibrary
let app: LibrarySetup
const snapshot = () => app.store.getSnapshot()

beforeEach(() => {
  library = new FakeLibrary()
  app = setupLibrary(library)
})

describe('asking for works', () => {
  it('asks once for all unknown works of one moment, at most 200 together', async () => {
    const keys = Array.from({ length: LIBRARY_STATES_MAX + 1 }, (_, index) =>
      arxivKey(`2612.${String(10_000 + index)}`)
    )
    app.store.request(keys.slice(0, 3))
    app.store.request(keys)
    await flush()
    expect(library.states.calls.map(({ args }) => args.length)).toEqual([LIBRARY_STATES_MAX, 1])
    app.store.request(keys)
    await flush()
    expect(library.states.count).toBe(2)
    app.store.request(keys.slice(0, 2), true)
    await flush()
    expect(library.states.last.args).toEqual(keys.slice(0, 2))
  })

  it('keeps an unread work unknown until `retry`', async () => {
    library.states.auto = refuse
    app.store.request([PAPER])
    await flush()
    expect(snapshot()).toMatchObject({ unread: true })
    expect(app.state()).toBeUndefined()
    library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
    app.store.retry()
    await flush()
    expect(snapshot().unread).toBe(false)
    expect(app.marks()).toMatchObject({ saved: false })
  })

  it('publishes nothing when nothing changed', async () => {
    app.store.request([PAPER])
    await flush()
    const before = snapshot()
    const listener = vi.fn()
    app.store.subscribe(listener)
    app.store.request([PAPER], true)
    await flush()
    expect(listener).not.toHaveBeenCalled()
    expect(snapshot()).toBe(before)
  })
})

describe('replies in the wrong order', () => {
  /** Two replies of one kind: `old` was read before the paper lost its star. */
  async function starred() {
    library.put(PAPER, { marks: { saved: true } })
    app.store.request([PAPER])
    await flush()
  }
  const entry = () => library.entryOf(PAPER)
  const found = (): LibrarySearch => ({
    groups: [
      {
        ...{ group: 'saved', more: false },
        hits: [{ kind: 'work', entry: entry(), origin: { kind: 'work' }, found: [] }]
      }
    ],
    index: { state: 'none', done: 0, total: 0 }
  })
  const page = () => ({ entries: [entry()], total: 1, others: 0, next: null, wikiReadable: true })
  const record = (key = PAPER) => ({
    ...{ entry: library.entryOf(key), versions: [], editions: [], notes: [], analyses: [] }
  })

  it.each([
    ['states', 'states', () => [library.stateOf(PAPER)]],
    ['a list', 'list:saved', page],
    ['a detail', `work:${PAPER}`, () => record()],
    ['a search', 'search', found]
  ] as const)('an old star in %s does not come back', async (_name, channel, read) => {
    await starred()
    const old = library.reply<unknown>(read())
    library.put(PAPER, { marks: { saved: false } })
    expect(await adopts(app.store, channel, library.reply<unknown>(read()))).toBe(true)
    expect(app.marks()!.saved).toBe(false)
    expect(await adopts(app.store, channel, old)).toBe(false)
    expect(app.marks()!.saved).toBe(false)
  })

  it('a deleted project does not come back', async () => {
    const project = library.putProject('Edge')
    library.put(PAPER, { projectIds: [project.id] })
    const old = library.reply(library.projectList())
    const oldPage = library.reply(page())
    await app.store.change({ kind: 'delete-project', projectId: project.id })
    await adopts(app.store, 'projects', old)
    await adopts(app.store, 'list:other', oldPage)
    await flush()
    expect(snapshot().projects).toEqual([])
    app.store.request([PAPER])
    await flush()
    expect(app.state()!.projectIds).toEqual([])
  })

  it('a list from before the last confirmed write is refused, but not a detail', async () => {
    await starred()
    const old = library.reply(page())
    const oldRecord = library.reply(record(OTHER))
    app.mark('queued', true, PAPER)
    await flush()
    expect(await adopts(app.store, 'list:saved', old)).toBe(false)
    expect(await adopts(app.store, `work:${OTHER}`, oldRecord)).toBe(true)
    expect(app.marks()).toMatchObject({ saved: true, queued: true })
  })

  it('a work without a record has no notes, and an older detail does not bring them back', async () => {
    library.putNotes(PAPER, ['a'])
    const old = await library.api.work(PAPER)
    const none = await library.api.work(OTHER)
    await adopts(app.store, `work:${OTHER}`, none)
    expect(snapshot().notes.get(OTHER)).toEqual([])
    await adopts(app.store, `work:${PAPER}`, library.reply(null))
    await adopts(app.store, `work:${PAPER}`, old)
    expect(snapshot().notes.get(PAPER)).toEqual([])
  })

  it('an intent stays in front of every reply until its own receipt', async () => {
    await starred()
    library.change.auto = null
    app.mark('saved', false)
    app.store.request([PAPER], true)
    await flush()
    expect(app.marks()!.saved).toBe(false)
    library.change.last.reply(library.commit(library.change.last.args))
    await flush()
    expect(app.marks()!.saved).toBe(false)
  })
})

describe('changes of another process', () => {
  it('reads the known works, the projects and the lists again', async () => {
    app.store.start()
    app.store.request([PAPER, OTHER])
    await flush()
    const { relist } = snapshot()
    const { count } = library.projects
    library.changeOutside(() => {
      library.put(PAPER, { marks: { saved: true } })
      library.putProject('Edge')
    })
    app.store.focused()
    await flush()
    expect(library.open.last.args).toBe(false)
    expect(app.marks()!.saved).toBe(true)
    expect(snapshot().projects).toHaveLength(1)
    expect(snapshot().relist).toBe(relist + 1)
    expect(library.projects.count).toBe(count + 1)
    const reads = library.states.count
    app.store.focused()
    await flush()
    expect(library.states.count).toBe(reads)
    expect(snapshot().relist).toBe(relist + 1)
  })

  it('lists are also read again after an own restore and an undo, not after other marks', async () => {
    app.store.request([PAPER])
    await flush()
    const { relist } = snapshot()
    app.mark('dismissed', true)
    app.mark('read', true)
    await flush()
    expect(snapshot().relist).toBe(relist)
    app.mark('dismissed', false)
    await flush()
    expect(snapshot().relist).toBe(relist + 1)
    await app.undo.run()
    expect(snapshot().relist).toBe(relist + 2)
  })
})

describe('the start', () => {
  it('knows nothing until the library is open', async () => {
    library.projects.auto = null
    library.states.auto = null
    app.store.start()
    app.store.request([PAPER])
    await flush()
    expect(snapshot()).toMatchObject({ status: null, projects: null })
    expect(app.state()).toBeUndefined()
  })

  it('reads everything that was wanted after a failed start was repeated', async () => {
    const project = library.putProject('Edge')
    library.fail('backup')
    app.store.start()
    app.store.request([PAPER])
    await flush()
    expect(snapshot()).toMatchObject({
      status: { phase: 'failed', problem: 'backup' },
      projects: null
    })
    app.store.setMark(workRef(), 'saved', true, 'user')
    await expect(
      app.store.change({ kind: 'rename-project', projectId: project.id, name: 'B' })
    ).resolves.toMatchObject({ result: 'failed' })
    expect(library.change.calls.filter(({ args }) => args.kind === 'mark')).toEqual([])
    library.open.auto = (retry) => {
      if (retry) library.status = { phase: 'ready', outside: 0, skipped: 3 }
      return library.reply(null)
    }
    app.store.retry()
    await flush()
    expect(snapshot()).toMatchObject({ status: { phase: 'ready', skipped: 3 } })
    expect(snapshot().projects).toHaveLength(1)
    expect(app.marks()).toMatchObject({ saved: false })
  })

  it('keeps what is known when a later opening fails, and sends nothing until it works', async () => {
    const project = library.putProject('Edge')
    app.store.start()
    app.store.request([PAPER])
    await flush()
    app.mark('saved', true)
    app.store.setMember(workRef(), project, true)
    await flush()
    await flush()
    const known = snapshot()
    expect(known.works.get(PAPER)).toMatchObject({ projectIds: [project.id] })
    const ready = library.status
    library.fail('busy')
    app.store.focused()
    await flush()
    expect(snapshot().status).toMatchObject({ phase: 'failed', problem: 'busy' })
    expect(snapshot().works).toEqual(known.works)
    expect(snapshot().projects).toEqual(known.projects)
    const sent = library.change.count
    app.mark('queued', true)
    await flush()
    expect(library.change.count).toBe(sent)
    expect(app.marks()).toMatchObject({ saved: true, queued: false })
    library.open.auto = () => {
      library.status = ready
      return library.reply(null)
    }
    app.store.retry()
    await flush()
    expect(snapshot()).toMatchObject({ status: { phase: 'ready' }, unread: false })
    expect(app.marks()).toMatchObject({ saved: true, queued: false })
  })

  it('counts as failed without the interface', () => {
    const { store } = setupLibrary({ api: undefined } as unknown as FakeLibrary)
    store.start()
    store.request([PAPER as WorkKey])
    expect(store.getSnapshot().status).toMatchObject({ phase: 'failed', problem: 'other' })
  })

  it('needs `retry` when even the first call has no answer', async () => {
    library.projects.auto = refuse
    app.store.start()
    await flush()
    expect(snapshot()).toMatchObject({ unread: true, projects: null })
    library.projects.auto = () => library.reply([])
    app.store.retry()
    await flush()
    expect(snapshot()).toMatchObject({ unread: false, projects: [] })
  })
})
