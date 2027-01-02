import { describe, expect, it } from 'vitest'
import type { LibraryChange, WorkMark } from '../../../../shared/library'
import { libraryCopy } from '../copy/common'
import { uuid } from './fakeLibrary.testSupport'
import type { StoreChange } from './library'
import {
  KEYS,
  randomOf,
  RandomLibrary,
  refOf,
  settle,
  type Trouble
} from './randomLibrary.testSupport'

/**
 * Two works, their marks and the projects in a random order of choices, undos, reads of lists,
 * searches and details, changes of another process and of the source, and answers. Every press tells
 * `RandomUser` what the user means by what is on screen; it decides what the page may send and say.
 * The seeds never change.
 */

const STEPS = 120
const MARKS: readonly WorkMark[] = ['saved', 'queued', 'read', 'dismissed']
const NAMES = ['Edge', 'Wireless', 'Pruning']
/** The projects of the test itself; those of the user come after them. */
const FIRST_PROJECT = uuid(700_001)

/**
 * The single numbers were found with a version that had one fault, which the others do not show.
 * 12480 was a false alarm of the model itself.
 */
const WORLDS: readonly (readonly [string, Trouble, readonly number[]])[] = [
  [
    'only late answers',
    { lost: 0, busy: 0, unread: 0 },
    [...seeds(1, 12), 71, 151, 1059, 1162, 1626]
  ],
  [
    'some lost and refused calls',
    { lost: 0.12, busy: 0.12, unread: 0.12 },
    [...seeds(101, 24), 5102, 2463, 2484, 2667, 2821]
  ],
  [
    'mostly lost calls',
    { lost: 0.4, busy: 0.1, unread: 0.4 },
    [...seeds(201, 12), 7044, 3115, 3206, 3555, 12480]
  ]
]
function seeds(first: number, count: number): readonly number[] {
  return Array.from({ length: count }, (_, index) => first + index)
}

async function play(seed: number, trouble: Trouble): Promise<RandomLibrary> {
  const random = randomOf(seed)
  const world = new RandomLibrary(random, trouble)
  const { app, model } = world
  const { library } = app
  let lastId = 800_000

  /** What another process can do now without a refusal. */
  const outsideChange = (): LibraryChange => {
    const key = random.pick(KEYS)
    const { marks, projects } = model.work(key)
    const mark = random.pick(marks.dismissed ? (['read', 'dismissed'] as const) : MARKS)
    const { origin } = refOf(key)
    const [projectId] = model.names.keys()
    if (projectId && random.chance(0.2)) return { kind: 'delete-project', projectId }
    if (projectId && !marks.dismissed && random.chance(0.3)) {
      const value = !projects.includes(projectId)
      return { kind: 'member', key, origin, projectId, value }
    }
    return { kind: 'mark', key, origin, mark, value: !marks[mark], by: 'user' }
  }
  const page = async () => {
    const view = random.pick(['saved', 'queued', 'dismissed'] as const)
    const request = { view, type: 'all', wiki: 'all', cursor: null } as const
    if (random.chance(0.3)) await library.read('search:edge', (api) => api.search('edge', 'all'))
    else await library.read(`list:${view}`, (api) => api.list(request))
  }
  const { user } = world
  const { refused } = libraryCopy
  const choose = () => {
    const key = random.pick(KEYS)
    const work = refOf(key)
    const { works, projects } = library.getSnapshot()
    const state = works.get(key)
    const { origin } = work
    if (projects && projects.length > 0 && random.chance(0.3)) {
      const project = random.pick(projects)
      const value = !state?.projectIds.includes(project.id)
      const press = () => library.setMember(work, project, value)
      if (!state) return press()
      if (state.marks.dismissed) return user.pressInVain([refused.dismissed], press)
      user.press({ kind: 'member', key, origin, projectId: project.id, value })
      return press()
    }
    const mark = random.pick(MARKS)
    const value = !state?.marks[mark]
    const press = () => library.setMark(work, mark, value, 'user')
    // The controls of an unknown work do nothing.
    if (!state) return press()
    if (state.marks.dismissed && (mark === 'saved' || mark === 'queued'))
      return user.pressInVain([refused.dismissed], press)
    user.press({ kind: 'mark', key, origin, mark, value, by: 'user' })
    press()
  }
  const open = () => {
    const key = random.pick(KEYS)
    const work = refOf(key)
    const { origin } = work
    if (user.isUnclear(key)) return
    const isUnread = library.getSnapshot().works.get(key)?.marks.read === false
    // Opening a paper never decides against a choice that is on its way.
    if (isUnread && !user.isDeciding(key, 'read'))
      user.press({ kind: 'mark', key, origin, mark: 'read', value: true, by: 'opening' })
    library.setMark(work, 'read', true, 'opening')
  }
  /** New projects of which nobody knows whether they are stored. The dialog keeps their number. */
  const unknown: Extract<LibraryChange, { kind: 'create-project' }>[] = []
  const send = (change: StoreChange) => {
    void world.change(change).then((result) => {
      if (result === 'unknown' && change.kind === 'create-project') unknown.push(change)
    })
  }
  const manage = () => {
    const projects = library.getSnapshot().projects ?? []
    const name = `${random.pick(NAMES)} ${random.pick(['1', '2'])}`
    // The dialog is still open, and the user confirms it once more.
    if (unknown.length > 0 && random.chance(0.8)) return send(unknown.pop()!)
    if (projects.length === 0 || random.chance(0.4)) {
      const { key, origin } = refOf(random.pick(KEYS))
      const first = random.chance(0.5) ? { key, origin } : null
      return send({ kind: 'create-project', projectId: uuid(++lastId), name, first })
    }
    const { id: projectId } = random.pick(projects)
    const kind = random.pick(['rename-project', 'delete-project'] as const)
    send(kind === 'rename-project' ? { kind, projectId, name } : { kind, projectId })
  }
  const ACTIONS: readonly (() => unknown)[] = [
    ...[choose, choose, choose, choose],
    ...[() => world.undo(), () => world.undo(), () => world.undo()],
    ...[page, manage, open],
    () => library.request([random.pick(KEYS)], true),
    () => void library.readWork(random.pick(KEYS)),
    () => world.outside(outsideChange()),
    () => library.focused(),
    () => library.retry(),
    () => world.changeSource(),
    () => world.togglePage(random.pick(KEYS))
  ]

  world.addProject(FIRST_PROJECT, 'First')
  library.start()
  library.request(KEYS)
  await settle()
  for (let step = 0; step < STEPS; step++) {
    if (random.chance(0.55)) await world.answer()
    else {
      // The time while an undo is on its way is short, so more happens in it.
      const isUndoing = world.isUndoing && random.chance(0.5)
      void random.pick(isUndoing ? [choose, () => world.undo()] : ACTIONS)()
      await settle()
    }
    world.check()
  }
  await world.finish()
  world.checkEnd()
  return world
}

describe.each(WORLDS)('with %s', (_name, trouble, all) => {
  it.each(all)(
    `seed ${'%i'}: ${STEPS} steps end in the state of the main process`,
    async (seed) => {
      const world = await play(seed, trouble)
      // The last change that is still offered goes back, and nothing else.
      world.undo()
      await world.finish()
      world.checkEnd()
    }
  )
})

it('reaches the cases that it is for', async () => {
  let [changes, undos] = [0, 0]
  const reached = new Set<string>()
  for (const seed of [...seeds(101, 24), ...seeds(201, 12)]) {
    const { library, user } = await play(seed, WORLDS[seed < 200 ? 1 : 2]![1])
    changes += library.change.count
    undos += library.undo.count
    for (const name of user.reached) reached.add(name)
  }
  expect(changes).toBeGreaterThan(200)
  expect(undos).toBeGreaterThan(10)
  expect([...reached].sort()).toEqual([
    'a change of the source',
    'a choice that waits while its work becomes unknown',
    'a newer press that was stored first',
    'a project with its first paper',
    'a read from before an event with a number from after it',
    'a receipt that is older than what is known',
    'a search',
    'an addition that is sent again',
    'an undo that is sent again',
    'notes that nobody sees'
  ])
})
