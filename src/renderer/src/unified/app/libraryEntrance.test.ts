import { beforeEach, describe, expect, it } from 'vitest'
import type { Project, WorkKey } from '../../../../shared/library'
import { libraryCopy } from '../copy/common'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { arxivKey, FakeLibrary } from './fakeLibrary.testSupport'
import {
  adopts,
  beginRead,
  OTHER,
  PAPER,
  setupLibrary,
  workRef,
  type LibrarySetup
} from './library.testSupport'

/** Every reply enters at one place. All of it is used, or nothing of it. */

const NEW = arxivKey('2612.77777')
const CHANNELS = ['states', 'list:all', 'search:edge', 'projects', `work:${NEW}`] as const
type Channel = (typeof CHANNELS)[number]

let library: FakeLibrary
let project: Project
let app: LibrarySetup
const snapshot = () => app.store.getSnapshot()
const states = (keys: readonly WorkKey[]) => library.reply(keys.map(library.stateOf))
const answerAll = () => {
  library.states.auto = states
  library.work.auto = (key) => library.recordReply(key)
  library.projects.auto = () => library.reply(library.projectList())
}

/** What the library says of the new work now, in the form of this channel. */
function replyOf(channel: Channel) {
  const entry = library.entryOf(NEW)
  if (channel === 'states') return library.reply<unknown>([library.stateOf(NEW)])
  if (channel === 'list:all')
    return library.reply<unknown>({
      entries: [entry],
      total: 1,
      others: 0,
      next: null,
      wikiReadable: true
    })
  if (channel === 'search:edge')
    return library.reply<unknown>({ groups: [{ hits: [{ kind: 'work', entry }] }] })
  return channel === 'projects'
    ? library.reply<unknown>(library.projectList())
    : library.recordReply(NEW)
}
const emptyOf = (channel: 'list:all' | 'search:edge') =>
  library.reply<unknown>(
    channel === 'list:all'
      ? { entries: [], total: 0, others: 0, next: null, wikiReadable: true }
      : { groups: [] }
  )

beforeEach(async () => {
  library = new FakeLibrary()
  project = library.putProject('Edge')
  library.putNotes(PAPER, ['original'])
  app = setupLibrary(library)
  app.store.start()
  app.store.request([PAPER, OTHER])
  await flush()
})

describe('R2-01: a refused reply leaves no trace', () => {
  it('a detail is refused when only its state is too old, and its notes are not used', async () => {
    const detail = library.recordReply(PAPER)
    app.store.request([PAPER], true)
    await flush()
    const before = snapshot()
    expect(await adopts(app.store, `work:${PAPER}`, detail)).toBe(false)
    expect(snapshot()).toBe(before)
    expect(before.notes.has(PAPER)).toBe(false)
  })

  it('a detail is refused when only its notes are too old, and its state is not used', async () => {
    const detail = library.recordReply(PAPER)
    await app.store.change({
      ...{ kind: 'delete-note', key: PAPER, expected: 'original' },
      noteId: library.works.get(PAPER)!.notes[0]!.id
    })
    const before = snapshot()
    expect(await adopts(app.store, `work:${PAPER}`, detail)).toBe(false)
    expect(snapshot()).toBe(before)
    expect(before.notes.get(PAPER)).toEqual([])
  })

  it.each(['list:all', 'search:edge'] as const)(
    'older rows of %s bring no work and do not end a missing read',
    async (channel) => {
      library.states.auto = refuse
      app.store.request([NEW])
      await flush()
      library.put(NEW, { marks: { saved: true } })
      const old = replyOf(channel)
      expect(await adopts(app.store, channel, emptyOf(channel))).toBe(true)
      const before = snapshot()
      expect(before.unread).toBe(true)
      expect(await adopts(app.store, channel, old)).toBe(false)
      expect(snapshot()).toBe(before)
      expect(before.works.has(NEW)).toBe(false)
    }
  )

  it.each(['list:all', 'search:edge'] as const)(
    'rows of %s from before a stored change of another work bring no work',
    async (channel) => {
      library.put(NEW, { marks: { queued: true } })
      const old = replyOf(channel)
      app.mark('saved', true)
      await flush()
      expect(await adopts(app.store, channel, old)).toBe(false)
      expect(app.state(NEW)).toBeUndefined()
    }
  )

  it('states that name different works do not refuse each other', async () => {
    const old = states([NEW])
    expect(await adopts(app.store, 'states', states([OTHER]))).toBe(true)
    expect(await adopts(app.store, 'states', old)).toBe(true)
    expect(app.state(NEW)).toEqual(library.stateOf(NEW))
  })

  it('one state that is too old refuses all that came with it', async () => {
    const old = states([OTHER, NEW])
    expect(await adopts(app.store, 'states', states([OTHER]))).toBe(true)
    expect(await adopts(app.store, 'states', old)).toBe(false)
    expect(app.state(NEW)).toBeUndefined()
  })

  it('projects from before one was created are refused, and the page is told so', async () => {
    const old = library.reply(library.projectList())
    await app.store.change({ kind: 'create-project', projectId: 'new', name: 'New', first: null })
    const { projects } = snapshot()
    expect(await adopts(app.store, 'projects', old)).toBe(false)
    expect(snapshot().projects).toBe(projects)
  })

  it('what nobody waits for any more is not used, but its signal is heard', async () => {
    library.put(NEW, { marks: { saved: true } })
    let isWanted = true
    const reading = app.store.read(
      'list:all',
      () => Promise.resolve(replyOf('list:all')),
      () => isWanted
    )
    isWanted = false
    await expect(reading).resolves.toBe('refused')
    expect(app.state(NEW)).toBeUndefined()

    const { generation } = snapshot()
    library.changeOutside()
    const late = replyOf('list:all')
    await app.store.read(
      'list:all',
      () => Promise.resolve(late),
      () => false
    )
    expect(snapshot().generation).toBe(generation + 1)
    expect(app.state(NEW)).toBeUndefined()
  })
})

describe('S03: a read that was refused is made again', () => {
  // The numbers stand here by themselves: whatever the limit is, these must succeed.
  it.each([1, 2])('a detail succeeds after %i answers that were too old', async (count) => {
    library.work.auto = null
    const reading = app.store.readWork(PAPER)
    for (let old = 0; old < count; old++) {
      const { last } = library.work
      const detail = library.recordReply(PAPER)
      await adopts(app.store, 'states', states([PAPER]))
      last.reply(detail)
      await flush()
      expect(library.work.count).toBe(old + 2)
    }
    library.work.last.reply(library.recordReply(PAPER))
    await expect(reading).resolves.toMatchObject({ notes: [{ text: 'original' }] })
    expect(snapshot().unread).toBe(false)
    expect(app.store.getSnapshot().notes.get(PAPER)).toHaveLength(1)
  })

  it('states are asked for again, but only those that nobody has read since', async () => {
    const third = arxivKey('2612.88888')
    library.states.auto = null
    app.store.request([NEW, third])
    await flush()
    const early = library.states.last
    const old = states(early.args)
    expect(await adopts(app.store, 'states', states([third]))).toBe(true)
    early.reply(old)
    await flush()
    expect(app.state(NEW)).toBeUndefined()
    expect(library.states.last.args).toEqual([NEW])
    library.states.last.reply(states([NEW]))
    await flush()
    expect(app.state(NEW)).toBeDefined()
    expect(snapshot().unread).toBe(false)
  })
})

describe('R2-03: the begin of a call decides, not the number of its reply', () => {
  it.each(CHANNELS)('%s that began before the source changed is refused', async (channel) => {
    const answer = beginRead(app.store, channel)
    app.store.sourceChanged()
    await flush()
    library.put(NEW, { marks: { saved: true } })
    const before = snapshot()
    // The main process numbers it now, so its number is higher than all that is known.
    expect(await answer(replyOf(channel))).toBe(false)
    expect(snapshot()).toBe(before)
  })

  it('also the very first read, when the library has not answered yet', async () => {
    library = new FakeLibrary()
    app = setupLibrary(library)
    library.states.auto = null
    app.store.request([PAPER])
    await flush()
    const first = library.states.last
    expect(snapshot().status).toBeNull()
    app.store.sourceChanged()
    await flush()
    expect(snapshot().generation).toBe(1)
    library.putNotes(PAPER, ['original'])
    first.reply(states([PAPER]))
    await flush()
    expect(app.state()).toBeUndefined()
    library.states.last.reply(states([PAPER]))
    await flush()
    expect(library.states.count).toBeGreaterThan(1)
    expect(app.state()!.noteCount).toBe(1)
  })

  it('an old call cannot say that the library has failed', async () => {
    const answer = beginRead(app.store, 'projects')
    const { status } = library
    library.fail()
    const failed = library.reply(null)
    library.status = status
    app.store.sourceChanged()
    await flush()
    expect(await answer(failed)).toBe(false)
    expect(snapshot().status!.phase).toBe('ready')
  })

  it('the reply that is the first to tell of another process is read again itself', async () => {
    const { generation } = snapshot()
    library.changeOutside(() => library.putNotes(PAPER, ['outside']))
    const news = library.recordReply(PAPER)
    expect(await adopts(app.store, `work:${PAPER}`, news)).toBe(false)
    expect(snapshot().generation).toBe(generation + 1)
    const reading = app.store.readWork(PAPER)
    await flush()
    await expect(reading).resolves.toMatchObject({ notes: [{ text: 'outside' }] })
    expect(app.state()).toEqual(library.stateOf(PAPER))
  })
})

describe('R2-04: notes that can have changed are not kept', () => {
  beforeEach(async () => {
    await app.store.readWork(PAPER)
    expect(snapshot().notes.get(PAPER)).toHaveLength(1)
  })
  const replaceOutside = async () => {
    library.changeOutside(() => library.putNotes(PAPER, ['outside']))
    app.store.focused()
    await flush()
  }

  it('without a page they are dropped, although their number is the same', async () => {
    await replaceOutside()
    expect(app.state()!.noteCount).toBe(1)
    expect(snapshot().notes.has(PAPER)).toBe(false)
    expect(snapshot().unverified.size).toBe(0)
  })

  it('on a page they stay, but nothing may be concluded from them', async () => {
    const release = app.store.keepNotes(PAPER)
    await replaceOutside()
    expect(snapshot().notes.get(PAPER)).toMatchObject([{ text: 'original' }])
    expect(snapshot().unverified).toEqual(new Set([PAPER]))
    release()
    expect(snapshot().notes.has(PAPER)).toBe(false)
    expect(snapshot().unverified.size).toBe(0)
  })

  it('a complete detail makes them certain again', async () => {
    const release = app.store.keepNotes(PAPER)
    await replaceOutside()
    await app.store.readWork(PAPER)
    expect(snapshot().notes.get(PAPER)).toMatchObject([{ text: 'outside' }])
    expect(snapshot().unverified.size).toBe(0)
    release()
    expect(snapshot().notes.get(PAPER)).toMatchObject([{ text: 'outside' }])
  })
})

describe('R2-05: what could not be read', () => {
  it('a detail stays missing until a whole detail was read', async () => {
    library.work.auto = refuse
    await expect(app.store.readWork(OTHER)).resolves.toBe('failed')
    expect(snapshot().unread).toBe(true)
    // The state says that there are no notes, but it is no detail.
    app.store.request([OTHER], true)
    await flush()
    expect(app.state(OTHER)!.noteCount).toBe(0)
    expect(snapshot().unread).toBe(true)
    answerAll()
    app.store.retry()
    await flush()
    expect(library.work.last.args).toBe(OTHER)
    expect(snapshot().unread).toBe(false)
  })

  it('a failure of an older attempt does not count after a newer one has it', async () => {
    library.work.auto = null
    const first = app.store.readWork(PAPER)
    const early = library.work.last
    answerAll()
    await expect(app.store.readWork(PAPER)).resolves.toMatchObject({ notes: [{}] })
    early.fail()
    await expect(first).resolves.toBe('failed')
    expect(snapshot().unread).toBe(false)
  })

  it('“retry” does not wait for a request that nobody needs any more', async () => {
    library.states.auto = null
    app.store.request([OTHER], true)
    await flush()
    const held = library.states.last
    library.changeOutside()
    library.states.auto = refuse
    app.store.focused()
    await flush()
    expect(snapshot().unread).toBe(true)
    app.store.retry()
    await flush()
    expect(snapshot().unread).toBe(true)
    answerAll()
    app.store.retry()
    await flush()
    expect(snapshot().unread).toBe(false)
    expect(app.state()).toEqual(library.stateOf(PAPER))
    held.fail()
    await flush()
    expect(snapshot().unread).toBe(false)
  })

  it('“retry” reads the projects too, and only what is missing', async () => {
    library.changeOutside(() => library.projectNames.set(project.id, 'Cloud'))
    library.projects.auto = refuse
    app.store.focused()
    await flush()
    expect(snapshot()).toMatchObject({ projects: null, unread: true })
    answerAll()
    const { count } = library.states
    app.store.retry()
    await flush()
    expect(snapshot()).toMatchObject({ projects: [{ name: 'Cloud' }], unread: false })
    expect(library.states.count).toBe(count)
  })
})

describe('N2: nobody waits for an attempt whose place was taken', () => {
  /** “Retry” reads the notes of this work, and that answer does not come. */
  const holdRetry = async () => {
    library.work.auto = refuse
    await app.store.readWork(PAPER)
    library.work.auto = null
    app.store.retry()
    await flush()
    return library.work.last
  }
  const readByPage = async () => {
    library.work.auto = (key) => library.recordReply(key)
    await expect(app.store.readWork(PAPER)).resolves.toMatchObject({ notes: [{}] })
  }

  it.each([
    [
      'the projects',
      async () => {
        library.projects.auto = refuse
        app.store.start()
        await flush()
      }
    ],
    [
      'another detail',
      async () => {
        library.work.auto = refuse
        await app.store.readWork(OTHER)
      }
    ]
  ])('“retry” is there again for %s after a page has read the first work', async (_, fail) => {
    const held = await holdRetry()
    expect(snapshot().unread).toBe(false)
    await readByPage()
    await fail()
    expect(snapshot().unread).toBe(true)
    answerAll()
    const { count } = library.open
    app.store.retry()
    await flush()
    expect(library.open.count).toBe(count + 1)
    expect(snapshot().unread).toBe(false)
    held.fail()
    await flush()
    expect(snapshot().unread).toBe(false)
  })

  it('the newest attempt decides, also when the page of it is closed', async () => {
    const held = await holdRetry()
    let isWanted = true
    const reading = app.store.readWork(PAPER, () => isWanted)
    const { last } = library.work
    // The one that took its place is still on its way.
    expect(snapshot().unread).toBe(false)
    isWanted = false
    last.fail()
    await expect(reading).resolves.toBe('failed')
    await flush()
    // Nobody has read the notes, so they are still missing and can be asked for again.
    expect(snapshot().unread).toBe(true)
    answerAll()
    app.store.retry()
    await flush()
    expect(snapshot().unread).toBe(false)
    held.fail()
    await flush()
    expect(snapshot().unread).toBe(false)
  })

  it('the states that “retry” reads can be read by a page too', async () => {
    library.states.auto = refuse
    app.store.request([NEW])
    await flush()
    library.states.auto = null
    app.store.retry()
    await flush()
    const held = library.states.last
    expect(await adopts(app.store, 'list:all', replyOf('list:all'))).toBe(true)
    library.projects.auto = refuse
    app.store.start()
    await flush()
    expect(snapshot().unread).toBe(true)
    held.fail()
  })

  it('a repeated start goes on after its own answer has changed everything', async () => {
    library.work.auto = refuse
    await app.store.readWork(PAPER)
    library.work.auto = null
    const { status } = library
    library.fail()
    app.store.focused()
    await flush()
    library.status = status
    app.store.retry()
    await flush()
    expect(snapshot()).toMatchObject({ status: { phase: 'ready' }, unread: false })
    const { count } = library.open
    app.store.retry()
    await flush()
    // One is still running, and it reads the notes that were missing before.
    expect(library.open.count).toBe(count)
    library.work.last.reply(library.recordReply(PAPER))
    await flush()
    expect(snapshot().unread).toBe(false)
    expect(snapshot().notes.get(PAPER)).toHaveLength(1)
  })

  it('a repeated start ends when the source changes before its answer', async () => {
    const { status } = library
    library.fail()
    app.store.start()
    await flush()
    library.open.auto = null
    app.store.retry()
    await flush()
    const held = library.open.last
    app.store.sourceChanged()
    await flush()
    expect(snapshot().status!.phase).toBe('failed')
    library.status = status
    library.open.auto = () => library.reply(null)
    app.store.retry()
    await flush()
    expect(library.open.count).toBe(2)
    expect(snapshot()).toMatchObject({ status: { phase: 'ready' }, unread: false })
    expect(app.state()).toEqual(library.stateOf(PAPER))
    const before = snapshot()
    held.fail()
    await flush()
    expect(snapshot()).toBe(before)
  })

  it('a check that fails says nothing of what somebody else is still reading', async () => {
    library.change.auto = null
    app.store.setMember(workRef(PAPER), project, true)
    library.states.auto = null
    library.projects.auto = null
    app.store.sourceChanged()
    await flush()
    // The receipt is too old, so the work and the projects are looked at again.
    library.change.last.reply(library.commit(library.change.last.args))
    await flush()
    library.projects.last.reply(library.reply(library.projectList()))
    await flush()
    app.store.sourceChanged()
    await flush()
    const { count } = library.projects
    const { id: projectId } = project
    const renaming = app.store.change({ kind: 'rename-project', projectId, name: 'Cloud' })
    await flush()
    expect(library.projects.count).toBe(count + 1)
    library.states.last.fail()
    await flush()
    library.change.auto = (change) => library.commit(change)
    answerAll()
    library.projects.last.reply(library.reply(library.projectList()))
    await expect(renaming).resolves.toMatchObject({ result: 'done' })
    expect(snapshot().projects).toMatchObject([{ name: 'Cloud' }])
  })

  it('a choice goes out as soon as a page has read its work', async () => {
    library.states.auto = null
    app.store.sourceChanged()
    await flush()
    app.mark('saved', true)
    await flush()
    const held = library.states.last
    expect(library.change.count).toBe(0)
    await readByPage()
    await flush()
    expect(library.changes()).toMatchObject([{ mark: 'saved', value: true }])
    held.fail()
    await flush()
    expect(library.change.count).toBe(1)
    expect(app.texts()).toEqual([libraryCopy.marks.saved.on])
  })
})
