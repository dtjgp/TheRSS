// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { workRef } from '../app/library.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { workListCopy } from '../copy/library'
import { projectCopy } from '../copy/projects'
import { OpenMenu } from '../components/menuContext'
import { WorkList, type WorkListSummary } from '../library/WorkList'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { ProjectMenu } from './ProjectMenu'
import { ProjectNav } from './ProjectNav'
import { ProjectPage } from './ProjectPage'

let reader: FakeReader
beforeEach(() => {
  reader = new FakeReader()
})
async function show(element: React.ReactElement) {
  const view = renderWithServices(element, fakeApi(reader))
  await act(async () => {
    view.services.library.start()
    await flush()
  })
  return { ...view, user: userEvent.setup() }
}

it('lists every project, marks the current one, and has the same in the narrow menu', async () => {
  const second = reader.library.putProject('PILOT')
  const first = reader.library.putProject('KV Cache')
  const onOpen = vi.fn()
  const { user } = await show(<ProjectNav current={second.id} onOpen={onOpen} />)
  const names = [first, second].map(({ name }) => screen.getByRole('button', { name }))
  expect(names[0]).not.toHaveAttribute('aria-current')
  expect(names[1]).toHaveAttribute('aria-current', 'page')
  await user.click(names[0]!)
  await user.click(screen.getByRole('button', { name: projectCopy.projects }))
  const menu = screen.getByRole('menu', { name: projectCopy.projects })
  const current = within(menu).getByRole('menuitem', { name: second.name })
  expect(menu.querySelectorAll('[aria-current]')).toHaveLength(1)
  expect(current).toHaveAttribute('aria-current', 'page')
  await user.click(current)
  expect(onOpen.mock.calls).toEqual([[first.id], [second.id]])
})

it('shows the works of one project under its name', async () => {
  const { id, name } = reader.library.putProject('KV Cache')
  reader.library.put(arxivKey('2612.00001'), {
    projectIds: [id],
    entry: { title: { text: 'Its work', from: 'item' } }
  })
  reader.library.put(arxivKey('2612.00002'), { marks: { queued: true } })
  await show(<ProjectPage projectId={id} />)
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(name)
  const list = screen.getByRole('list', { name: workListCopy.works })
  expect(within(list).getAllByRole('listitem')).toHaveLength(1)
})

it('says what an empty project is for', async () => {
  const { id } = reader.library.putProject('KV Cache')
  const { container } = await show(<ProjectPage projectId={id} />)
  expect(container).toHaveTextContent(projectCopy.empty.heading)
  expect(container).toHaveTextContent(projectCopy.empty.text)
})

it('leads to the library when the project does not exist any more', async () => {
  const { user, services } = await show(<ProjectPage projectId="gone" />)
  await user.click(screen.getByRole('button', { name: projectCopy.toLibrary }))
  expect(services.shell.getSnapshot().page).toBe('library')
})

describe('R07: projects that could not be read', () => {
  const failed = async (element: React.ReactElement) => {
    reader.library.putProject('KV Cache')
    reader.library.projects.auto = refuse
    return show(element)
  }

  it('are named as unknown in the navigation and its narrow menu', async () => {
    const { user, services } = await failed(<ProjectNav current={null} onOpen={vi.fn()} />)
    expect(screen.getByText(projectCopy.unknown)).toBeVisible()
    await user.click(screen.getByRole('button', { name: projectCopy.projects }))
    expect(screen.getByRole('menu')).toHaveTextContent(projectCopy.unknown)
    reader.library.projects.auto = () => reader.library.reply(reader.library.projectList())
    await act(async () => {
      services.library.retry()
      await flush()
    })
    expect(screen.queryByText(projectCopy.unknown)).toBeNull()
    expect(screen.getByRole('menu')).toHaveTextContent('KV Cache')
  })

  it('are not called “none” in the menu of a work', async () => {
    const { rerender, services } = await failed(<p />)
    rerender(
      <OpenMenu
        value={{ label: 'menu', className: '', listRef: { current: null }, onClose: vi.fn() }}
      >
        <ProjectMenu work={workRef()} />
      </OpenMenu>
    )
    expect(screen.getByRole('menu')).toHaveTextContent(projectCopy.unknown)
    expect(screen.getByRole('menu')).not.toHaveTextContent(projectCopy.none)
    reader.library.projects.auto = () => reader.library.reply(reader.library.projectList())
    await act(async () => {
      services.library.retry()
      await flush()
    })
    // Nobody asked for the marks of the work, so nothing says where it belongs.
    expect(screen.getByRole('menuitem', { name: 'KV Cache' })).not.toHaveAttribute('aria-checked')
    await act(async () => {
      services.library.request([workRef().key])
      await flush()
    })
    expect(screen.getByRole('menuitemcheckbox', { name: 'KV Cache' })).toHaveAttribute(
      'aria-checked',
      'false'
    )
  })
})

it('R08: a header can use the total of the same list', async () => {
  const { id } = reader.library.putProject('KV Cache')
  for (let index = 1; index <= 51; index++)
    reader.library.put(arxivKey(`2612.${String(index).padStart(5, '0')}`), { projectIds: [id] })
  const summaries: WorkListSummary[] = []
  await show(
    <WorkList
      view={{ projectId: id }}
      label="list"
      titleRef={{ current: null }}
      empty={projectCopy.empty}
      header={(summary) => {
        summaries.push(summary)
        return <h1>{summary.total ?? 'unknown'}</h1>
      }}
    />
  )
  expect(summaries[0]).toEqual({ total: null, kind: 'unknown' })
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('51')
  expect(screen.getAllByRole('listitem')).toHaveLength(50)
})
