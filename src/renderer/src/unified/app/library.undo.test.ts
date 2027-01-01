import { beforeEach, describe, expect, it } from 'vitest'
import type { LibraryChange } from '../../../../shared/library'
import { libraryCopy } from '../copy/common'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { FakeLibrary, uuid } from './fakeLibrary.testSupport'
import type { StoreChange } from './library'
import { OTHER, PAPER, setupLibrary, workRef, type LibrarySetup } from './library.testSupport'

let library: FakeLibrary
let app: LibrarySetup
const commit = (change: LibraryChange) => library.commit(change)

beforeEach(async () => {
  library = new FakeLibrary()
  app = setupLibrary(library)
  app.store.request([PAPER, OTHER])
  await flush()
})

describe('the one undo', () => {
  it('belongs to the change that was stored last, whatever order the receipts have', async () => {
    library.change.auto = null
    app.mark('saved', true)
    app.mark('queued', true, OTHER)
    const [first, last] = library.change.calls
    const replies = [commit(first!.args), commit(last!.args)] as const
    last!.reply(replies[1])
    await flush()
    first!.reply(replies[0])
    await flush()
    expect(app.marks()!.saved).toBe(true)
    // The late receipt has no button, so it does not cover the message that has one.
    expect(app.messages).toEqual([{ text: libraryCopy.marks.queued.on, action: 'undo' }])
    await expect(app.undo.run()).resolves.toBe('done')
    expect(library.marks(OTHER).queued).toBe(false)
    expect(library.marks(PAPER).saved).toBe(true)
  })

  it('N4: is gone, and the newer message stays, when an earlier choice is stored after it', async () => {
    const project = library.putProject('Edge')
    app.store.start()
    await flush()
    library.change.auto = null
    // Slow receipts alone: the choices of one work wait for each other, a project does not wait.
    app.mark('queued', true)
    app.store.setMember(workRef(), project, true)
    void app.store.change({ kind: 'rename-project', projectId: project.id, name: 'New' })
    await flush()
    expect(library.changes().map(({ kind }) => kind)).toEqual(['mark', 'rename-project'])
    library.finishChange(0)
    await flush()
    library.finishChange(1)
    await flush()
    library.finishChange(2)
    await flush()
    expect(library.changes().map(({ kind }) => kind)).toEqual(['mark', 'rename-project', 'member'])
    // The main process can only take back the choice, but the message is about the rename, which the
    // user pressed last. So nothing is offered, and nothing is taken back that nobody sees.
    expect(app.texts().at(-1)).toBe(libraryCopy.projectRenamed('New'))
    expect(app.undo.getSnapshot().available).toBe(false)
    await expect(app.undo.run()).resolves.toBe('none')
    expect(library.stateOf(PAPER)).toMatchObject({
      ...{ projectIds: [project.id], marks: { queued: true } }
    })
    expect(library.projectNames.get(project.id)).toBe('New')
  })

  it('is withdrawn when another process changed something', async () => {
    app.mark('saved', true)
    await flush()
    expect(app.undo.getSnapshot().available).toBe(true)
    library.changeOutside()
    app.store.request([OTHER], true)
    await flush()
    expect(app.undo.getSnapshot().available).toBe(false)
  })

  it('is not offered by a receipt from before a change of another process', async () => {
    library.change.auto = null
    app.mark('saved', true)
    const reply = commit(library.change.last.args)
    library.changeOutside()
    app.store.request([OTHER], true)
    await flush()
    library.change.last.reply(reply)
    await flush()
    expect(app.marks()!.saved).toBe(true)
    expect(app.undo.getSnapshot().available).toBe(false)
    expect(app.messages).toEqual([{ text: libraryCopy.marks.saved.on }])
  })

  it('is gone after a later change that was stored without a receipt', async () => {
    app.mark('saved', true)
    await flush()
    library.change.auto = (change) => {
      commit(change)
      return refuse()
    }
    app.mark('queued', true)
    await flush()
    expect(app.undo.getSnapshot().available).toBe(false)
  })

  it('stays when the later change was certainly not stored', async () => {
    app.mark('saved', true)
    await flush()
    library.change.auto = () => library.reply({ result: 'failed', problem: 'storage' })
    app.mark('queued', true)
    await flush()
    await expect(app.undo.run()).resolves.toBe('done')
    expect(library.marks(PAPER).saved).toBe(false)
  })

  it('is gone after any lost receipt, also when nothing was stored', async () => {
    app.mark('saved', true)
    await flush()
    library.change.auto = refuse
    app.mark('queued', true)
    await flush()
    await expect(app.undo.run()).resolves.toBe('none')
    expect(library.undo.count).toBe(0)
    expect(library.marks(PAPER)).toMatchObject({ saved: true, queued: false })
  })

  it('can be tried again when no reply came at all', async () => {
    app.mark('saved', true)
    await flush()
    library.undo.auto = refuse
    await expect(app.undo.run()).resolves.toBe('retry')
    library.undo.auto = (id) => library.takeBack(id)
    await expect(app.undo.run()).resolves.toBe('done')
    expect(app.marks()!.saved).toBe(false)
  })
})

describe('a refused undo whose reply names no work', () => {
  /** Another change made it impossible, and the reply does not say which state is right now. */
  const refuseBare = () => {
    library.undo.auto = () =>
      library.reply({
        ...{ result: 'refused', reason: 'stale' },
        ...{ works: [], projects: null, notes: null }
      })
  }

  it('reads the work of a mark again before it answers', async () => {
    app.mark('saved', true)
    await flush()
    library.put(PAPER, { marks: { saved: false, queued: true } })
    refuseBare()
    await expect(app.undo.run()).resolves.toBe('stale')
    expect(app.marks()).toMatchObject({ saved: false, queued: true })
    expect(app.undo.getSnapshot().available).toBe(false)
    expect(library.undo.count).toBe(1)
  })

  it('reads the notes of a deletion again', async () => {
    library.putNotes(PAPER, ['a', 'b'])
    const [first] = library.works.get(PAPER)!.notes
    const deletion = { kind: 'delete-note', key: PAPER, noteId: first!.id, expected: 'a' } as const
    await app.store.change(deletion)
    library.putNotes(PAPER, ['c'])
    refuseBare()
    await expect(app.undo.run()).resolves.toBe('stale')
    const notes = app.store.getSnapshot().notes.get(PAPER)
    expect(notes?.map(({ text }) => text)).toEqual(['c'])
  })

  it('reads the projects and every known work again', async () => {
    const project = library.putProject('Edge')
    await app.store.change({ kind: 'rename-project', projectId: project.id, name: 'Cloud' })
    library.projectNames.set(project.id, 'Fog')
    library.put(OTHER, { projectIds: [project.id] })
    refuseBare()
    await expect(app.undo.run()).resolves.toBe('stale')
    await flush()
    expect(app.store.getSnapshot().projects).toMatchObject([{ name: 'Fog' }])
    expect(app.state(OTHER)!.projectIds).toEqual([project.id])
  })

  it('says that something is unknown when the second read has no answer', async () => {
    app.mark('saved', true)
    await flush()
    refuseBare()
    library.states.auto = refuse
    await expect(app.undo.run()).resolves.toBe('stale')
    expect(app.store.getSnapshot().unread).toBe(true)
    expect(app.state()).toBeUndefined()
  })
})

describe('a project', () => {
  const change = (next: StoreChange) => app.store.change(next)
  const create = (name = 'Edge', id = uuid(1)): StoreChange => ({
    ...{ kind: 'create-project', projectId: id, name, first: null }
  })
  const names = () => app.store.getSnapshot().projects?.map(({ name }) => name)

  it('is created with a paper in one write, and the undo removes both', async () => {
    const first = { key: PAPER, origin: { kind: 'work' } } as const
    await expect(
      change({ ...create(), kind: 'create-project', name: 'Edge', projectId: uuid(1), first })
    ).resolves.toMatchObject({ result: 'done' })
    expect(names()).toEqual(['Edge'])
    expect(app.state()!.projectIds).toEqual([uuid(1)])
    expect(app.messages).toEqual([{ text: libraryCopy.projectCreated('Edge'), action: 'undo' }])
    await app.undo.run()
    expect(names()).toEqual([])
    expect(app.state()!.projectIds).toEqual([])
  })

  it('returns refusals and failures to the caller and says nothing itself', async () => {
    await change(create())
    app.messages.length = 0
    await expect(change(create('edge', uuid(2)))).resolves.toMatchObject({
      ...{ result: 'refused', reason: 'duplicate' }
    })
    library.change.auto = () => library.reply({ result: 'failed', problem: 'busy' })
    await expect(change(create('Other', uuid(3)))).resolves.toMatchObject({ result: 'failed' })
    expect(app.messages).toEqual([])
  })

  it('takes its members with it, and the undo brings them back', async () => {
    await change(create())
    library.put(PAPER, { projectIds: [uuid(1)] })
    app.store.request([PAPER], true)
    await flush()
    await change({ kind: 'delete-project', projectId: uuid(1) })
    await flush()
    expect(names()).toEqual([])
    expect(app.state()!.projectIds).toEqual([])
    await app.undo.run()
    await flush()
    expect(names()).toEqual(['Edge'])
    expect(app.state()!.projectIds).toEqual([uuid(1)])
  })

  it('W7-lost: is found again, but has no undo', async () => {
    library.change.auto = (next) => {
      commit(next)
      return refuse()
    }
    await expect(change(create())).resolves.toMatchObject({ result: 'done', changeId: null })
    expect(names()).toEqual(['Edge'])
    expect(app.undo.getSnapshot().available).toBe(false)
  })

  it('W7-lost: is unknown when it is not there, and when nobody answers', async () => {
    library.change.auto = refuse
    await expect(change(create())).resolves.toBe('unknown')
    // The projects themselves were read.
    expect(app.store.getSnapshot()).toMatchObject({ unread: false, projects: [] })
    library.projects.auto = refuse
    await expect(change(create())).resolves.toBe('unknown')
    expect(app.store.getSnapshot().unread).toBe(true)
  })

  it.each(['another work', 'a new name'] as const)(
    'W7-again: a repeated request does not take the undo of %s',
    async (later) => {
      library.change.auto = null
      library.projects.auto = refuse
      const lost = change(create())
      commit(library.change.last.args)
      library.change.last.fail()
      await expect(lost).resolves.toBe('unknown')
      library.change.auto = commit
      library.projects.auto = () => library.reply(library.projectList())
      if (later === 'another work') app.mark('saved', true, OTHER)
      else void change({ kind: 'rename-project', projectId: uuid(1), name: 'Cloud' })
      await flush()
      const wanted = app.undo.current()
      const { length } = app.messages
      await expect(change(create())).resolves.toMatchObject({ result: 'done', changeId: null })
      expect(app.undo.current()).toBe(wanted)
      expect(app.messages).toHaveLength(length)
      expect(names()).toEqual([later === 'a new name' ? 'Cloud' : 'Edge'])
      await expect(app.undo.run()).resolves.toBe('done')
      expect(library.marks(OTHER).saved).toBe(false)
      expect(names()).toEqual(['Edge'])
    }
  )
})
