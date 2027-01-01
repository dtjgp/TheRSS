// @vitest-environment jsdom

import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Project } from '../../../../../shared/library'
import { arxivKey } from '../../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../../app/services.testSupport'
import { FakeReader, flush, refuse } from '../../today/fakeReader.testSupport'
import { FIRST, SECOND } from '../../today/today.testSupport'
import { useProjectWorks } from './useProjectWorks'

let reader: FakeReader
let one: Project
let two: Project

/** Gives the hook a new array for each render, as its signature allows. */
function Page({ ids }: { readonly ids: readonly string[] }) {
  const { phase, retry } = useProjectWorks([...ids])
  return <button onClick={retry}>{phase}</button>
}
async function show(ids: readonly string[]) {
  const view = renderWithServices(<Page ids={[]} />, fakeApi(reader))
  await act(async () => {
    view.services.library.start()
    await flush()
  })
  view.rerender(<Page ids={ids} />)
  await act(flush)
  return {
    works: () => view.services.library.getSnapshot().works,
    services: view.services,
    change: async (next: readonly string[]) => {
      view.rerender(<Page ids={next} />)
      await act(flush)
    }
  }
}
const shown = () => screen.getByRole('button').textContent
const list = () => reader.library.list
const asked = () => list().calls.map(({ args: { view } }) => view)

beforeEach(() => {
  reader = new FakeReader()
  one = reader.library.putProject('One')
  two = reader.library.putProject('Two')
  reader.library.put(arxivKey(FIRST), { projectIds: [one.id] })
  reader.library.put(arxivKey(SECOND), { projectIds: [two.id] })
})

describe('R2-08: the numbers of the projects decide', () => {
  it('an equal array reads nothing again, however often the page is rendered', async () => {
    const { change } = await show([one.id])
    expect(shown()).toBe('ready')
    const { count } = list()
    for (let times = 0; times < 5; times++) await change([one.id])
    expect(list().count).toBe(count)
  })

  it('what an earlier project says too late is not used', async () => {
    list().auto = null
    const { change, works } = await show([one.id])
    const early = list().last
    await change([two.id])
    expect(asked().at(-1)).toEqual({ projectId: two.id })
    const late = list().last
    await act(async () => {
      late.reply(await listReply(two))
      early.reply(await listReply(one))
      await flush()
    })
    expect(shown()).toBe('ready')
    expect([...works().keys()]).toEqual([arxivKey(SECOND)])
  })

  it('an early answer of the project before does not make the present one ready', async () => {
    list().auto = null
    const { change, works } = await show([one.id])
    const early = list().last
    await change([two.id])
    await act(async () => {
      early.reply(await listReply(one))
      await flush()
    })
    expect(shown()).toBe('loading')
    expect(works().size).toBe(0)
  })

  it('one press on “retry” is one more read, and the earlier attempt does not count', async () => {
    list().auto = refuse
    await show([one.id])
    expect(shown()).toBe('failed')
    const { count } = list()
    list().auto = null
    fireEvent.click(screen.getByRole('button'))
    expect(shown()).toBe('loading')
    expect(list().count).toBe(count + 1)
    await act(async () => {
      list().last.reply(await listReply(one))
      await flush()
    })
    expect(shown()).toBe('ready')
    expect(list().count).toBe(count + 1)
  })

  it('without a project nothing is read', async () => {
    await show([])
    expect(shown()).toBe('ready')
    expect(list().count).toBe(0)
  })
})

/** What the library answers to the list of this project now. */
function listReply({ id }: Project) {
  const { library } = reader
  const entries = [...library.works.keys()]
    .map(library.entryOf)
    .filter(({ state }) => state.projectIds.includes(id))
  return Promise.resolve(
    library.reply({ entries, total: entries.length, others: 0, next: null, wikiReadable: true })
  )
}
