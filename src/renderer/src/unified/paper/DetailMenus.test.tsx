// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import type { LibraryEntry } from '../../../../shared/library'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { projectCopy } from '../copy/projects'
import { libraryCopy, listCopy, readerCopy } from '../copy/common'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { useDetailActions } from './detailActions'
import { MoreMenu, ProjectButton, RowMenu } from './DetailMenus'
import type { WorkSubject } from './subject'
import { WorkInfo } from './WorkInfo'

vi.mock('../wiki/useWikiEntries', () => ({ useWikiEntries: () => [] }))

const KEY = arxivKey('2612.24109')
let reader: FakeReader

function Parts({ entry = null }: { readonly entry?: LibraryEntry | null }) {
  const subject: WorkSubject = { kind: 'work', key: KEY, entry }
  const actions = useDetailActions(subject)
  return (
    <>
      <h1 tabIndex={-1} ref={titleRef}>
        Title
      </h1>
      <WorkInfo actions={actions} titleRef={titleRef} />
      <ProjectButton actions={actions} />
      <MoreMenu subject={subject} actions={actions} update={null} />
      <RowMenu
        subject={subject}
        actions={actions}
        position={{ x: 1, y: 1 }}
        onOpen={() => undefined}
        onClose={() => undefined}
      />
    </>
  )
}
const titleRef = { current: null as HTMLHeadingElement | null }

async function show() {
  const view = renderWithServices(<Parts />, fakeApi(reader))
  await act(async () => {
    view.services.library.start()
    await flush()
  })
  return { ...view, user: userEvent.setup() }
}
const button = (name: string) => screen.getByRole('button', { name })
const rowMenu = () => screen.getByRole('menu', { name: readerCopy.rowMenu })
const texts = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((entry) => entry.textContent)

beforeEach(() => {
  reader = new FakeReader()
})

it('offers the queue and the projects of every work in both menus', async () => {
  const { user } = await show()
  const shared = [
    listCopy.queue,
    readerCopy.joinProjectEntry,
    readerCopy.markRead,
    readerCopy.copyNumber,
    readerCopy.dismiss
  ]
  expect(texts(rowMenu())).toEqual([
    readerCopy.open,
    listCopy.save,
    readerCopy.openOriginal,
    ...shared
  ])
  await user.click(button(readerCopy.more))
  const menu = screen.getByRole('menu', { name: readerCopy.more })
  expect(texts(menu)).toEqual(shared)
  await user.click(within(menu).getByRole('menuitem', { name: listCopy.queue }))
  await act(flush)
  expect(reader.library.marks(KEY).queued).toBe(true)
  expect(texts(rowMenu())).toContain(listCopy.unqueue)
})

it('waits for “restore” before anything else of a dismissed work changes', async () => {
  reader.library.put(KEY, { marks: { saved: true, dismissed: true } })
  const { user } = await show()
  const entry = (name: string) => within(rowMenu()).getByRole('menuitem', { name })
  for (const name of [listCopy.unsave, listCopy.queue, readerCopy.joinProjectEntry]) {
    const found = entry(`${name}${readerCopy.restoreFirst}`)
    expect(found).toBeDisabled()
    expect(found).toHaveAccessibleDescription(readerCopy.restoreFirst)
  }
  expect(entry(readerCopy.markRead)).toBeEnabled()
  expect(entry(readerCopy.restore)).toBeEnabled()
  expect(button(readerCopy.joinProject)).toBeDisabled()
  expect(button(readerCopy.joinProject)).toHaveAccessibleDescription(readerCopy.restoreFirst)

  await user.click(button(readerCopy.restore))
  await act(flush)
  expect(reader.library.marks(KEY)).toMatchObject({ saved: true, dismissed: false })
  expect(screen.queryByText(readerCopy.dismissed)).toBeNull()
  // The button went away with what it ended.
  expect(screen.getByRole('heading')).toHaveFocus()
  expect(button(readerCopy.joinProject)).toBeEnabled()
})

it('lists the projects in the place of the menu, and checks those of the work', async () => {
  const [one, two] = [reader.library.putProject('KV Cache'), reader.library.putProject('PILOT')]
  reader.library.put(KEY, { projectIds: [two.id] })
  const { user, services } = await show()
  await user.click(within(rowMenu()).getByRole('menuitem', { name: readerCopy.joinProjectEntry }))
  await user.click(button(readerCopy.joinProject))
  const menus = screen.getAllByRole('menu', { name: readerCopy.joinProject })
  expect(menus).toHaveLength(2)
  for (const menu of menus) {
    const entries = within(menu).getAllByRole('menuitemcheckbox')
    expect(entries.map((entry) => entry.textContent)).toEqual([one.name, two.name])
    expect(entries.map((entry) => entry.getAttribute('aria-checked'))).toEqual(['false', 'true'])
  }
  await user.keyboard('{Escape}')
  // The information line opens the page of a project.
  await user.click(button(two.name))
  expect(services.shell.getSnapshot()).toMatchObject({ page: 'project', projectId: two.id })
})

it('says why there is no project to choose', async () => {
  const { user, services } = await show()
  await user.click(button(readerCopy.joinProject))
  expect(screen.getByText(projectCopy.none)).toBeVisible()
  reader.library.fail()
  await act(async () => {
    services.library.focused()
    await flush()
  })
  expect(screen.getByText(libraryCopy.notReady)).toBeVisible()
})
