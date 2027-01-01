import { beforeEach, describe, expect, it } from 'vitest'
import type { Project } from '../../../../shared/library'
import { libraryCopy } from '../copy/common'
import { flush, refuse } from '../today/fakeMethod.testSupport'
import { FakeLibrary } from './fakeLibrary.testSupport'
import { setupLibrary, type LibrarySetup } from './library.testSupport'

/** W9 in the store: what is compared before the request goes out, and what each end is called. */

let library: FakeLibrary
let project: Project
let other: Project
let app: LibrarySetup

const names = () => [...library.projectNames.values()]
const kinds = () => library.changes().map(({ kind }) => kind)
const rename = (name: string) =>
  app.store.change({ kind: 'rename-project', projectId: project.id, name })
const remove = (asked = project) => app.store.deleteProject(asked)
const reads = () => {
  library.projects.auto = () => library.reply(library.projectList())
}
const outside = (name: string) =>
  library.changeOutside(() =>
    library.commit({ kind: 'rename-project', projectId: project.id, name })
  )

beforeEach(async () => {
  library = new FakeLibrary()
  project = library.putProject('Edge')
  other = library.putProject('Other')
  app = setupLibrary(library)
  app.store.start()
  await flush()
})

describe('a deletion of a project', () => {
  it('is sent once while the name is the same, and has its undo', async () => {
    await expect(remove()).resolves.toMatchObject({ result: 'done' })
    expect(kinds()).toEqual(['delete-project'])
    expect(app.messages).toEqual([{ text: libraryCopy.projectDeleted('Edge'), action: 'undo' }])
    await app.undo.run()
    expect(names().sort()).toEqual(['Edge', 'Other'])
  })

  it('is not sent after another name that was waiting before it', async () => {
    library.change.auto = null
    const naming = rename('New')
    const removing = remove()
    library.finishChange()
    await naming
    await expect(removing).resolves.toBe('renamed')
    expect(kinds()).toEqual(['rename-project'])
    // Nothing failed, and the undo of the other name is still good.
    expect(app.texts()).toEqual([libraryCopy.projectRenamed('New')])
    await expect(app.undo.run()).resolves.toBe('done')
    expect(names()).toContain('Edge')
  })

  it('lets a name that was waiting behind it go on', async () => {
    outside('New')
    const removing = remove()
    const naming = rename('Newer')
    await expect(removing).resolves.toBe('renamed')
    await expect(naming).resolves.toMatchObject({ result: 'done' })
    expect(kinds()).toEqual(['rename-project'])
    expect(names()).toContain('Newer')
  })

  it.each(['done', 'lost'])('waits for an undo of the name that is %s', async (end) => {
    await rename('New')
    library.undo.auto = null
    const undoing = app.undo.run()
    const request = library.undo.last
    const receipt = library.takeBack(request.args)
    const removing = remove({ ...project, name: 'New' })
    await flush()
    expect(kinds()).toEqual(['rename-project'])
    library.undo.auto = refuse
    if (end === 'done') request.reply(receipt)
    else request.fail()
    await undoing
    await expect(removing).resolves.toBe('renamed')
    expect(kinds()).toEqual(['rename-project'])
    await expect(remove()).resolves.toMatchObject({ result: 'done' })
  })

  it('hears of another process before it is sent', async () => {
    outside('New')
    await expect(remove()).resolves.toBe('renamed')
    expect(library.change.count).toBe(0)
    expect(app.messages).toEqual([])
    expect(app.store.getSnapshot().projects?.map(({ name }) => name)).toContain('New')
  })

  it('finds another name that no reply has told of', async () => {
    library.commit({ kind: 'rename-project', projectId: project.id, name: 'New' })
    await expect(remove()).resolves.toBe('renamed')
    expect(library.change.count).toBe(0)
  })

  it('reads the projects again when the first reply is too old', async () => {
    library.projects.auto = null
    const removing = remove()
    await flush()
    const old = library.projects.last
    const reply = library.reply(library.projectList())
    library.projects.auto = () => library.reply(library.projectList())
    // This one is newer and has the name that was confirmed, but the next one has not.
    await app.store.read('projects', (api) => api.projects())
    library.commit({ kind: 'rename-project', projectId: project.id, name: 'New' })
    old.reply(reply)
    await expect(removing).resolves.toBe('renamed')
    expect(library.change.count).toBe(0)
  })

  it('is not sent because of a read for another one that takes its place', async () => {
    library.projects.auto = null
    const both = [remove(), remove(other)]
    await flush()
    for (const call of library.projects.calls.slice(-2)) call.fail()
    await expect(Promise.all(both)).resolves.toEqual(['unverified', 'unverified'])
    expect(library.change.count).toBe(0)
  })

  it('of one that is gone is missing without a request', async () => {
    library.changeOutside(() => library.projectNames.delete(project.id))
    await expect(remove()).resolves.toMatchObject({ result: 'refused', reason: 'missing' })
    expect(library.change.count).toBe(0)
  })

  it.each([
    ['status', () => library.fail()],
    ['projects', () => (library.projects.auto = refuse)]
  ])('is not sent when the %s cannot be read, and can be repeated', async (_name, breaks) => {
    library.changeOutside()
    const ready = library.status
    breaks()
    await expect(remove()).resolves.toBe('unverified')
    expect(library.change.count).toBe(0)
    expect(app.messages).toEqual([])
    library.status = ready
    reads()
    await expect(remove()).resolves.toMatchObject({ result: 'done' })
    expect(names()).toEqual(['Other'])
  })

  it('is not sent when the one before it stays unknown', async () => {
    library.change.auto = refuse
    library.projects.auto = refuse
    const naming = rename('New')
    const removing = remove()
    await expect(naming).resolves.toBe('unknown')
    await expect(removing).resolves.toBe('unverified')
    expect(kinds()).toEqual(['rename-project'])
  })

  it('that fails or gets lost after it was sent keeps the old results', async () => {
    library.change.auto = () => library.reply({ result: 'failed', problem: 'busy' })
    await expect(remove()).resolves.toMatchObject({ result: 'failed', problem: 'busy' })
    library.change.auto = (change) => {
      library.commit(change)
      library.projects.auto = refuse
      return refuse()
    }
    await expect(remove()).resolves.toBe('unknown')
    await expect(remove()).resolves.toBe('unverified')
    reads()
    await expect(remove()).resolves.toMatchObject({ result: 'refused', reason: 'missing' })
    expect(library.change.count).toBe(2)
  })

  it('does not hold back another project', async () => {
    library.change.auto = null
    void rename('New')
    const removing = remove(other)
    await flush()
    expect(kinds()).toEqual(['rename-project', 'delete-project'])
    library.finishChange()
    await expect(removing).resolves.toMatchObject({ result: 'done' })
  })
})

it('no other write reads anything first', async () => {
  library.change.auto = null
  const counts = () => [library.open.count, library.projects.count]
  const before = counts()
  void app.store.change({ kind: 'delete-project', projectId: project.id })
  void app.store.change({ kind: 'rename-project', projectId: other.id, name: 'New' })
  await flush()
  expect(kinds()).toEqual(['delete-project', 'rename-project'])
  expect(counts()).toEqual(before)
})

describe('a creation that is sent again after its project got another name', () => {
  const create = { kind: 'create-project', projectId: '', name: 'One', first: null } as const
  let change: Omit<typeof create, 'projectId'> & { projectId: string }
  beforeEach(async () => {
    change = { ...create, projectId: crypto.randomUUID() }
    library.commit(change)
    library.changeOutside(() =>
      library.commit({ kind: 'rename-project', projectId: change.projectId, name: 'Renamed' })
    )
    app.store.focused()
    await flush()
  })

  it('is not told, and the project keeps that name', async () => {
    await expect(app.store.change(change)).resolves.toMatchObject({ result: 'done' })
    expect(app.messages).toEqual([])
    expect(names()).toContain('Renamed')
  })

  it('takes neither the message nor the undo of a newer creation that ends last', async () => {
    library.change.auto = null
    const old = app.store.change(change)
    const newer = app.store.change({ ...change, projectId: crypto.randomUUID(), name: 'Two' })
    library.finishChange(0)
    await old
    library.finishChange(1)
    await newer
    expect(app.messages).toEqual([{ text: libraryCopy.projectCreated('Two'), action: 'undo' }])
    await expect(app.undo.run()).resolves.toBe('done')
    expect(names()).not.toContain('Two')
  })

  it('says nothing after a newer creation has ended', async () => {
    library.change.auto = null
    const old = app.store.change(change)
    const newer = app.store.change({ ...change, projectId: crypto.randomUUID() })
    const [first, second] = [0, 1].map((at) => library.change.calls[at]!)
    // The receipt of the newer one is lost, so it has the same text and no undo.
    library.commit(second!.args)
    second!.fail()
    await newer
    first!.reply(library.commit(first!.args))
    await old
    expect(app.messages).toEqual([{ text: libraryCopy.projectCreated('One') }])
  })
})
