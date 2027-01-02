// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppCommand } from '../../../../shared/ipc'
import type {
  SavedSourceUpdateRequest,
  SavedSourceUpdateResult,
  SavedSourceUpdateStatus
} from '../../../../shared/savedSourceUpdate'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { fakeApi, messageTextOf, renderWithServices } from '../app/services.testSupport'
import { useAppServices, useObservable } from '../app/services'
import { SurfaceContext } from '../app/surface'
import { useAppCommands } from '../commands/useAppCommands'
import { Dialog } from '../components/Dialog'
import { detailCopy } from '../copy/detail'
import { projectCopy } from '../copy/projects'
import { libraryCopy, listCopy, messageCopy, readerCopy, TAB_NAMES } from '../copy/common'
import { textOf } from '../copy/language'
import { ProjectNav } from '../projects/ProjectNav'
import { MessageBar } from '../shell/MessageBar'
import { FakeMethod, flush, FakeReader } from '../today/fakeReader.testSupport'
import { versionOf } from './analysis/analysis.testSupport'
import { MarkButtons } from './MarkButtons'
import { WorkPane } from './WorkPane'

/** N2 on the pages: what the user sees and can do while a saved paper is updated. */

const copy = detailCopy.update
const NUMBER = '2601.00001'
const KEY = arxivKey(NUMBER)
const OTHER = arxivKey('2601.00009')
const V1 = versionOf(`arxiv:${NUMBER}v1`, { title: 'Saved title', saved: true })
const FOUND = {
  ...{ itemId: V1.itemId, sessionId: 'session-2', title: 'Newer title' },
  retrievedAt: new Date(2026, 11, 19, 9).toISOString(),
  updatedAt: '2026-12-18T00:00:00.000Z',
  ...{ currentSourceHash: 'old', sourceHash: 'new' }
}
const other = { key: OTHER, label: 'Other', origin: { kind: 'work' } as const }
const PAUSED = '正在更新收藏，暂时不能保存其他改动。'

let reader: FakeReader
let apply: FakeMethod<SavedSourceUpdateRequest, SavedSourceUpdateResult>
let command: (name: AppCommand) => void

beforeEach(() => {
  reader = new FakeReader()
  reader.library.put(KEY, { marks: { saved: true, read: true }, versions: [V1] })
  reader.library.putNotes(KEY, ['A stored note'])
  reader.library.put(OTHER, {})
  reader.library.putProject('Edge')
  apply = new FakeMethod<SavedSourceUpdateRequest, SavedSourceUpdateResult>(null)
  Element.prototype.scrollIntoView = vi.fn()
})

function Frame({ isOpen = true }: { readonly isOpen?: boolean }) {
  const services = useAppServices()
  const { shell } = services
  const { dialog } = useObservable(shell)
  const [isAway, setIsAway] = useState(false)
  useAppCommands(services)
  return (
    <>
      <button onClick={() => setIsAway(!isAway)}>Other page</button>
      <SurfaceContext value={{ id: 'library', active: !isAway }}>
        {isOpen && <WorkPane workKey={KEY} entry={null} onClose={vi.fn()} />}
      </SurfaceContext>
      <section aria-label="Row">
        <MarkButtons work={other} place="row" />
      </section>
      <ProjectNav current={null} onOpen={vi.fn()} />
      {dialog && (
        <Dialog key={dialog.id} label={textOf(dialog.label)} onClose={shell.closeDialog}>
          {dialog.render(shell.closeDialog)}
        </Dialog>
      )}
      <MessageBar />
    </>
  )
}

const settle = () =>
  act(async () => {
    for (let step = 0; step < 4; step++) await flush()
  })
async function show() {
  const api = fakeApi(reader, {
    getSavedSourceUpdate: () => Promise.resolve(FOUND),
    applySavedSourceUpdate: apply.invoke,
    onAppCommand: (listener) => {
      command = listener
      return () => undefined
    }
  })
  const view = renderWithServices(<Frame />, api)
  act(() => view.services.library.start())
  await settle()
  return { ...view, user: userEvent.setup() }
}
type Shown = Awaited<ReturnType<typeof show>>
const pane = () => screen.getByRole('region', { name: readerCopy.paperRegion })
const row = () => within(screen.getByRole('region', { name: 'Row' }))
const button = (name: string) => within(pane()).getByRole('button', { name })
const entry = (name: string) => screen.getByRole('menuitem', { name: new RegExp(`^${name}`, 'u') })
const more = ({ user }: Shown) => user.click(button(readerCopy.more))
const openNotes = ({ user }: Shown) =>
  user.click(screen.getByRole('tab', { name: new RegExp(`^${TAB_NAMES.notes}`, 'u') }))
const field = () => screen.getByRole('textbox', { name: detailCopy.notes.field })
const isOff = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true'
const answer = async (status: SavedSourceUpdateStatus) => {
  await act(async () => {
    apply.last.reply({ status } as unknown as SavedSourceUpdateResult)
    await flush()
  })
  await settle()
}
async function begin(view: Shown) {
  await more(view)
  await view.user.click(entry(copy.entry))
  await view.user.click(screen.getByRole('button', { name: copy.confirm }))
  await settle()
  expect(apply.count).toBe(1)
}
const shownMarks = ({ services }: Shown) => services.library.getSnapshot().works

it('stops the buttons on every page without taking the focus, and sends no press', async () => {
  const view = await show()
  await begin(view)
  const works = shownMarks(view)
  const buttons = [
    ...[button(listCopy.unsave), button(listCopy.queue)],
    ...[listCopy.save, listCopy.queue, readerCopy.dismiss].map((name) =>
      row().getByRole('button', { name })
    )
  ]
  for (const one of buttons) {
    expect(isOff(one)).toBe(true)
    await view.user.click(one)
    expect(one).toHaveFocus()
    await view.user.keyboard('{Enter}')
  }
  expect(shownMarks(view)).toBe(works)
  await answer('conflict')
  await settle()
  expect(reader.library.changes()).toEqual([])
  for (const one of buttons) expect(isOff(one)).toBe(false)
  expect(buttons.at(-1)).toHaveFocus()
  await view.user.keyboard('{Enter}')
  await settle()
  expect(reader.library.marks(OTHER).dismissed).toBe(true)
})

it('stops the entries of the menus, and a press leaves the menu open', async () => {
  const view = await show()
  await begin(view)
  await more(view)
  for (const name of [listCopy.queue, readerCopy.markUnread, readerCopy.dismiss]) {
    expect(isOff(entry(name))).toBe(true)
    await view.user.click(entry(name))
  }
  await view.user.click(entry(readerCopy.joinProjectEntry))
  const project = screen.getByRole('menuitemcheckbox', { name: 'Edge' })
  expect(isOff(project)).toBe(true)
  await view.user.click(project)
  await settle()
  expect(reader.library.changes()).toEqual([])
  expect(project).toHaveAttribute('aria-checked', 'false')
  await answer('unchanged')
  await view.user.click(project)
  await settle()
  expect(reader.library.changes()).toHaveLength(1)
})

it('keeps the name of a new project, and saves it only when the user does it again', async () => {
  const view = await show()
  await begin(view)
  await view.user.click(screen.getAllByRole('button', { name: projectCopy.create })[0]!)
  await view.user.type(screen.getByRole('textbox', { name: projectCopy.name }), 'New{Enter}')
  const save = screen.getByRole('button', { name: projectCopy.save })
  expect(isOff(save)).toBe(true)
  await view.user.click(save)
  await answer('unchanged')
  expect(reader.library.changes()).toEqual([])
  expect(screen.getByRole('textbox', { name: projectCopy.name })).toHaveValue('New')
  await view.user.click(save)
  await settle()
  expect(reader.library.changes()).toMatchObject([{ kind: 'create-project', name: 'New' }])
})

it('lets the user type a note and go to another page, and saves the text once afterwards', async () => {
  const view = await show()
  await openNotes(view)
  await begin(view)
  await view.user.type(field(), 'My text')
  const save = button(detailCopy.notes.save)
  expect(isOff(save)).toBe(true)
  await view.user.click(save)
  expect(save).toHaveFocus()
  const remove = button(detailCopy.notes.remove)
  expect(isOff(remove)).toBe(true)
  await view.user.click(remove)
  await view.user.click(screen.getByText('Other page'))
  await view.user.click(screen.getByText('Other page'))
  await answer('conflict')
  expect(reader.library.changes()).toEqual([])
  expect(field()).toHaveValue('My text')
  await view.user.click(save)
  await settle()
  expect(reader.library.texts(KEY)).toEqual(['A stored note', 'My text'])
  expect(field()).toHaveValue('')
})

it('is silent for the menu commands, and takes nothing back', async () => {
  const view = await show()
  await view.user.click(row().getByRole('button', { name: listCopy.queue }))
  await settle()
  await begin(view)
  // The button of the message is off too, and the message waits for the user.
  const undo = screen.getByRole('button', { name: messageCopy.undo })
  expect(isOff(undo)).toBe(true)
  await view.user.click(undo)
  act(() => (document.activeElement as HTMLElement).blur())
  for (const name of ['undo', 'undo-triage', 'save-selected', 'dismiss-selected'] as const)
    act(() => command(name))
  await settle()
  expect(reader.library.undo.count).toBe(0)
  expect(reader.library.change.count).toBe(1)
  expect(messageTextOf(view.services)).toBe(libraryCopy.marks.queued.on)
  await answer('unchanged')
  await view.user.click(screen.getByRole('button', { name: messageCopy.undo }))
  await settle()
  expect(reader.library.marks(OTHER).queued).toBe(false)
})

it('says after one second why nothing can be saved, beside the last message', async () => {
  const view = await show()
  await view.user.click(row().getByRole('button', { name: listCopy.queue }))
  await settle()
  await begin(view)
  expect(document.body).not.toHaveTextContent(PAUSED)
  await act(() => new Promise((resolve) => setTimeout(resolve, 1050)))
  const [seen, voice, ...others] = screen.getAllByText(PAUSED)
  expect(others).toEqual([])
  expect(seen!.closest('[role=status]')).not.toBeNull()
  expect(voice!.closest('[aria-live=polite]')).not.toBeNull()
  expect(screen.getByText(libraryCopy.marks.queued.on)).toBeInTheDocument()
  await answer('unchanged')
  expect(document.body).not.toHaveTextContent(PAUSED)
  expect(screen.getByRole('button', { name: messageCopy.undo })).toBeEnabled()
})

describe('a paper that is opened', () => {
  const setRead = (value: boolean) => reader.library.put(KEY, { marks: { read: value } })
  const reads = () =>
    reader.library.changes().filter((change) => 'mark' in change && change.mark === 'read')

  /** The update belongs to a page that the user has left; the paper is opened while it runs. */
  async function openMeanwhile() {
    setRead(false)
    const view = await show()
    view.rerender(<Frame isOpen={false} />)
    await settle()
    reader.library.change.calls.splice(0)
    setRead(false)
    act(() => view.services.library.request([KEY], true))
    await settle()
    act(
      () =>
        void view.services.analysis.updates.write(
          { itemId: V1.itemId, workKey: KEY, line: KEY },
          FOUND
        )
    )
    view.rerender(<Frame />)
    await settle()
    expect(pane()).toHaveTextContent('Saved title')
    expect(reads()).toEqual([])
    return view
  }

  it('becomes read once after the pause when it is still shown', async () => {
    const view = await openMeanwhile()
    await answer('unchanged')
    expect(reads()).toMatchObject([{ key: KEY, value: true, by: 'opening' }])
    // The user can decide against it, and nothing decides again.
    act(() =>
      view.services.library.setMark(
        { key: KEY, label: 'P', origin: { kind: 'work' } },
        'read',
        false,
        'user'
      )
    )
    await settle()
    expect(reads()).toHaveLength(2)
    expect(reader.library.marks(KEY).read).toBe(false)
  })

  it.each([
    ['was closed', (view: Shown) => view.rerender(<Frame isOpen={false} />)],
    [
      'is on a page that the user left',
      (view: Shown) => view.user.click(screen.getByText('Other page'))
    ]
  ])('does not become read when it %s before the end', async (_name, leave) => {
    const view = await openMeanwhile()
    await leave(view)
    await answer('unchanged')
    expect(reads()).toEqual([])
  })
})
