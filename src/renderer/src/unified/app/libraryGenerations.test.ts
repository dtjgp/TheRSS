import { beforeEach, describe, expect, it } from 'vitest'
import type { LibraryListRequest, Project } from '../../../../shared/library'
import { libraryCopy } from '../copy/common'
import { storedNotes } from '../paper/notes/notes'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { arxivKey, FakeLibrary, uuid } from './fakeLibrary.testSupport'
import {
  adopts,
  beginRead,
  OTHER,
  PAPER,
  setupLibrary,
  workRef,
  type LibrarySetup
} from './library.testSupport'
import { MOST_READS } from './libraryReads'

/** What was read before a change that no reply names completely is never used after it. */

const NEW = arxivKey('2612.77777')
const QUEUED: LibraryListRequest = { view: 'queued', cursor: null, type: 'all', wiki: 'all' }

let library: FakeLibrary
let project: Project
let app: LibrarySetup

const states = (keys: readonly (typeof PAPER)[]) => library.reply(keys.map(library.stateOf))
const loseReceipt = (isStored = true) => {
  library.change.auto = (change) => {
    if (isStored) library.commit(change)
    return refuse()
  }
}
const works = () => {
  library.change.auto = (change) => library.commit(change)
}

beforeEach(async () => {
  library = new FakeLibrary()
  project = library.putProject('Edge')
  app = setupLibrary(library)
  app.store.start()
  app.store.request([PAPER, OTHER])
  await flush()
})

/** Each starts a new generation. The first read of the new work is on its way meanwhile. */
const EVENTS = [
  [
    'a change of another process',
    async () => {
      library.changeOutside(() => library.put(NEW, { marks: { saved: true } }))
      app.store.focused()
    }
  ],
  [
    'a deleted project',
    async () => {
      await app.store.change({ kind: 'delete-project', projectId: project.id })
    }
  ],
  [
    'a write without a receipt',
    async () => {
      loseReceipt()
      app.mark('saved', true)
    }
  ],
  ['another source of the reports', async () => app.store.sourceChanged()]
] as const

describe.each(EVENTS)('R06: after %s', (_name, happen) => {
  it('an answer from before it is not used, and the read is repeated', async () => {
    library.put(NEW, { projectIds: [project.id] })
    library.states.auto = null
    app.store.request([NEW])
    await flush()
    const early = library.states.last
    const old = states(early.args)
    library.states.auto = states
    await happen()
    await flush()
    expect(app.state(NEW)).toEqual(library.stateOf(NEW))
    early.reply(old)
    await flush()
    expect(app.state(NEW)).toEqual(library.stateOf(NEW))
  })

  it('the repeated read is enough when it has no answer at first', async () => {
    library.states.auto = null
    app.store.request([NEW])
    await flush()
    const early = library.states.last
    const old = states(early.args)
    await happen()
    await flush()
    early.reply(old)
    await flush()
    expect(app.state(NEW)).toBeUndefined()
    // The check of a lost write comes first, and the others are read when it has ended.
    for (let next = 1; next < library.states.count; next++) {
      const call = library.states.calls[next]!
      call.reply(states(call.args))
      await flush()
    }
    expect(app.state(NEW)).toEqual(library.stateOf(NEW))
    expect(app.store.getSnapshot().unread).toBe(false)
  })

  it('no list, search, detail or project of an earlier read is taken', async () => {
    const { generation } = app.store.getSnapshot()
    const early = {
      states: states([PAPER]),
      [`list:${JSON.stringify(QUEUED)}`]: await library.api.list(QUEUED),
      'search:edge': await library.api.search('edge', 'all'),
      [`work:${PAPER}`]: library.recordReply(PAPER),
      projects: library.reply(library.projectList())
    }
    // These begin before it too, and the main process answers them after it.
    const begin = () =>
      Object.entries(early).map(
        ([channel, reply]) => [channel, reply, beginRead(app.store, channel)] as const
      )
    const [answers, laterAnswers] = [begin(), begin()]
    await happen()
    await flush()
    const before = app.store.getSnapshot()
    expect(before.generation).toBeGreaterThan(generation)
    for (const [channel, reply, answer] of answers)
      expect([channel, await answer(reply)]).toEqual([channel, false])
    for (const [channel, { value }, answer] of laterAnswers)
      expect([channel, await answer(library.reply<unknown>(value))]).toEqual([channel, false])
    const { works: known, projects, notes } = app.store.getSnapshot()
    expect({ known, projects, notes }).toEqual({
      ...{ known: before.works, projects: before.projects, notes: before.notes }
    })
  })

  it('reads every known and wanted work again, and the projects', async () => {
    const [asked, listed] = [library.states.count, library.projects.count]
    await happen()
    await flush()
    const keys = library.states.calls.slice(asked).flatMap(({ args }) => args)
    expect(new Set(keys)).toEqual(new Set([PAPER, OTHER]))
    expect(library.projects.count).toBeGreaterThan(listed)
  })
})

it('R03: a list from before a change that was found again is refused', async () => {
  const answer = beginRead(app.store, 'list:queued')
  const old = await library.api.list(QUEUED)
  loseReceipt()
  app.mark('queued', true)
  await flush()
  expect(app.marks()!.queued).toBe(true)
  expect(await answer(old)).toBe(false)
  expect(await adopts(app.store, 'list:queued', await library.api.list(QUEUED))).toBe(true)
})

it('R06: an old state cannot make a work known after the check had no answer', async () => {
  const answer = beginRead(app.store, 'states')
  const old = states([PAPER])
  library.states.auto = refuse
  loseReceipt()
  app.mark('saved', true)
  await flush()
  expect(app.state()).toBeUndefined()
  expect(await answer(old)).toBe(false)
  expect(app.state()).toBeUndefined()
  // The others were not changed by it, so they stay known and usable.
  expect(app.state(OTHER)).toBeDefined()
})

it('R06: news that is older than a lost write does not let its old state in', async () => {
  // The other process writes, a page reads, and then the write is stored and its receipt lost.
  const answer = beginRead(app.store, 'states')
  library.changeOutside()
  const news = states([PAPER])
  library.states.auto = null
  loseReceipt()
  app.mark('saved', true)
  await flush()
  await answer(news)
  await flush()
  expect(app.store.getSnapshot().writing).toEqual(new Set([PAPER]))
  expect(app.texts()).toEqual([])
  for (let next = 1; next < library.states.count; next++) {
    const call = library.states.calls[next]!
    call.reply(states(call.args))
    await flush()
  }
  expect(app.marks()!.saved).toBe(true)
  expect(app.texts()).toEqual([libraryCopy.marks.saved.on])
})

it('R06: the first answer of all can already be newer than another one', async () => {
  library = new FakeLibrary()
  library.projects.auto = null
  library.states.auto = null
  app = setupLibrary(library)
  app.store.start()
  app.store.request([PAPER])
  await flush()
  const old = states([PAPER])
  library.changeOutside(() => library.put(PAPER, { marks: { saved: true } }))
  library.projects.last.reply(library.reply(library.projectList()))
  await flush()
  library.states.last.reply(old)
  await flush()
  expect(app.marks()).toBeUndefined()
  expect(library.states.count).toBe(2)
  library.states.last.reply(states([PAPER]))
  await flush()
  expect(app.marks()!.saved).toBe(true)
})

it('R06: of two deletions the newer one decides, also when its receipt comes first', async () => {
  const other = library.putProject('Other')
  library.put(PAPER, { projectIds: [other.id] })
  app.store.request([PAPER], true)
  await flush()
  library.change.auto = null
  const deleting = [project, other].map(({ id }) =>
    app.store.change({ kind: 'delete-project', projectId: id })
  )
  await flush()
  const [first, second] = library.change.calls.slice(-2)
  const firstReceipt = library.commit(first!.args)
  // This read still has the project that is deleted next.
  const answer = beginRead(app.store, 'states')
  const between = states([PAPER])
  library.states.auto = null
  second!.reply(library.commit(second!.args))
  await flush()
  first!.reply(firstReceipt)
  await Promise.all(deleting)
  expect(await answer(between)).toBe(false)
})

it('R07: an old number of notes does not make unknown notes an empty list', async () => {
  await app.store.readWork(PAPER)
  expect(app.store.getSnapshot().notes.get(PAPER)).toEqual([])
  library.states.auto = null
  library.changeOutside(() => library.putNotes(PAPER, ['external']))
  app.store.focused()
  await flush()
  library.work.auto = refuse
  await app.store.readWork(PAPER)
  // The state is still the old one, because its own read is on its way.
  expect(app.state()!.noteCount).toBe(0)
  expect(app.store.getSnapshot().notes.has(PAPER)).toBe(false)
  expect(storedNotes(app.store.getSnapshot(), PAPER)).toBeNull()
})

it('R06: the late receipt of a deletion does not let in what is older than another change', async () => {
  library.change.auto = null
  const deleting = app.store.change({ kind: 'delete-project', projectId: project.id })
  const deleted = library.commit(library.change.last.args)
  const answer = beginRead(app.store, 'list:saved')
  const old = library.reply({
    entries: [library.entryOf(PAPER)],
    ...{ total: 1, others: 0, next: null, wikiReadable: true }
  })
  library.changeOutside(() => library.put(PAPER, { marks: { saved: true } }))
  app.store.focused()
  await flush()
  library.change.last.reply(deleted)
  await deleting
  expect(await answer(old)).toBe(false)
  expect(app.marks()!.saved).toBe(true)
})

it('R06/R07: a late receipt from before a lost deletion does not bring the project back', async () => {
  // Another work joined the project before it was deleted, but that receipt comes last.
  library.change.auto = null
  app.store.setMember(workRef(OTHER), project, true)
  const joined = library.commit(library.change.last.args)
  const { auto } = library.projects
  library.projects.auto = refuse
  const deleting = app.store.change({ kind: 'delete-project', projectId: project.id })
  library.commit(library.change.last.args)
  library.change.last.fail()
  await expect(deleting).resolves.toBe('unknown')
  expect(app.store.getSnapshot()).toMatchObject({ projects: null, unread: true })

  library.change.calls[0]!.reply(joined)
  await flush()
  expect(app.store.getSnapshot()).toMatchObject({ projects: null, unread: true })

  library.projects.auto = auto
  app.store.retry()
  await flush()
  expect(app.store.getSnapshot()).toMatchObject({ projects: [], unread: false })
})

describe('R04: only what was adopted decides', () => {
  /** Every answer to the check is older than what a page read meanwhile. */
  const overtake = async () => {
    const { last } = library.work
    const old = library.recordReply(PAPER)
    await adopts(app.store, `work:${PAPER}`, library.recordReply(PAPER))
    last.reply(old)
    await flush()
  }

  it('a detail that is overtaken all the time is a failure after some reads', async () => {
    library.work.auto = null
    const reading = app.store.readWork(PAPER)
    for (let reads = 0; reads < MOST_READS; reads++) {
      expect(library.work.count).toBe(reads + 1)
      await overtake()
    }
    await expect(reading).resolves.toBe('failed')
    expect(library.work.count).toBe(MOST_READS)
  })

  it('an addition that only a refused detail has is not called stored', async () => {
    library.putNotes(PAPER, ['original'])
    await app.store.readWork(PAPER)
    library.work.auto = null
    loseReceipt()
    const adding = app.store.change({
      ...{ kind: 'add-note', key: PAPER, origin: { kind: 'work' } },
      ...{ noteId: uuid(1), text: 'new' }
    })
    await flush()
    const { last } = library.work
    const old = library.recordReply(PAPER)
    library.changeOutside(() => library.putNotes(PAPER, ['original']))
    await adopts(app.store, `work:${PAPER}`, library.recordReply(PAPER))
    last.reply(old)
    library.work.auto = (key) => library.recordReply(key)
    await expect(adding).resolves.toBe('unknown')
    expect(app.texts()).toEqual([])
  })
})

describe('R07: “retry” reads everything that had no answer', () => {
  const create = { kind: 'create-project', projectId: uuid(456), name: 'QA', first: null } as const

  it('the projects are unknown, not empty, until they were read', async () => {
    library.projects.auto = refuse
    loseReceipt()
    await expect(app.store.change(create)).resolves.toBe('unknown')
    await flush()
    expect(app.store.getSnapshot()).toMatchObject({
      status: { phase: 'ready' },
      projects: null,
      unread: true
    })
    app.store.retry()
    await flush()
    expect(app.store.getSnapshot()).toMatchObject({ projects: null, unread: true })
    library.projects.auto = () => library.reply(library.projectList())
    app.store.retry()
    await flush()
    const { projects, unread } = app.store.getSnapshot()
    expect(projects!.map(({ name }) => name)).toEqual(['Edge', 'QA'])
    expect(unread).toBe(false)
  })

  it('a deleted project does not stay after a refused undo without a state', async () => {
    await app.store.change(create)
    library.projectNames.clear()
    library.undo.auto = () =>
      library.reply({ result: 'refused', reason: 'stale', works: [], notes: null, projects: null })
    library.projects.auto = refuse
    await app.undo.run()
    expect(app.store.getSnapshot().projects).toBeNull()
    library.projects.auto = () => library.reply(library.projectList())
    app.store.retry()
    await flush()
    expect(app.store.getSnapshot()).toMatchObject({ projects: [], unread: false })
  })

  it('the notes of a work have no entry until they were read', async () => {
    library.putNotes(PAPER, ['original'])
    await app.store.readWork(PAPER)
    library.work.auto = refuse
    loseReceipt()
    await expect(
      app.store.change({
        ...{ kind: 'add-note', key: PAPER, origin: { kind: 'work' } },
        ...{ noteId: uuid(1), text: 'new' }
      })
    ).resolves.toBe('unknown')
    await flush()
    expect(app.store.getSnapshot().notes.has(PAPER)).toBe(false)
    expect(app.store.getSnapshot().unread).toBe(true)
    library.work.auto = (key) => library.recordReply(key)
    app.store.retry()
    await flush()
    const { notes, unread } = app.store.getSnapshot()
    expect(notes.get(PAPER)!.map(({ text }) => text)).toEqual(['original', 'new'])
    expect(unread).toBe(false)
  })

  it('one that answers does not hide another that does not', async () => {
    library.projects.auto = refuse
    library.states.auto = refuse
    loseReceipt()
    app.mark('saved', true)
    await flush()
    library.states.auto = states
    app.store.retry()
    await flush()
    expect(app.marks()!.saved).toBe(true)
    // The projects were not changed, so they stay; their repeated read is still missing.
    expect(app.store.getSnapshot().unread).toBe(true)
    library.projects.auto = () => library.reply(library.projectList())
    app.store.retry()
    await flush()
    expect(app.store.getSnapshot().unread).toBe(false)
  })
})

describe('R02: an addition that is not there', () => {
  const create = { kind: 'create-project', projectId: uuid(7), name: 'QA', first: null } as const

  it('is unknown, and its repetition says that it was stored and deleted later', async () => {
    library.change.auto = (change) => {
      library.commit(change)
      library.changeOutside(() => library.projectNames.delete(create.projectId))
      return refuse()
    }
    await expect(app.store.change(create)).resolves.toBe('unknown')
    expect(app.store.getSnapshot().projects!.map(({ name }) => name)).toEqual(['Edge'])
    // Nothing is sent again by itself.
    expect(library.change.count).toBe(1)
    works()
    await expect(app.store.change(create)).resolves.toMatchObject({ result: 'done' })
    expect(app.texts()).toEqual([libraryCopy.deletedLater])
    expect(library.projectNames.has(create.projectId)).toBe(false)
  })

  it('is stored once when it had never arrived', async () => {
    loseReceipt(false)
    await expect(app.store.change(create)).resolves.toBe('unknown')
    works()
    await expect(app.store.change(create)).resolves.toMatchObject({ result: 'done' })
    expect([...library.projectNames.values()]).toEqual(['Edge', 'QA'])
  })
})
