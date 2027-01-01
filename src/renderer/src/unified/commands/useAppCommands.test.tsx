// @vitest-environment jsdom

import { act, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardItem } from '../../../../shared/api'
import type { AppCommand } from '../../../../shared/ipc'
import type { LocalResearchRecord, LocalResearchTarget } from '../../../../shared/localResearch'
import type { LeaveMessage } from '../../../../shared/unifiedSettings'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import type { AppServices } from '../app/services'
import { fakeUnified } from '../app/unified.testSupport'
import { commandCopy, searchCopy } from '../copy/search'
import { listCopy, libraryCopy, messageCopy, readerCopy, TAB_NAMES } from '../copy/common'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { FIRST, SECOND } from '../today/today.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

const seen = vi.hoisted(() => ({ services: null as unknown }))
vi.mock('./useAppCommands', async (original) => {
  const real = await original<typeof import('./useAppCommands')>()
  return {
    useAppCommands: (services: AppServices) => {
      seen.services = services
      real.useAppCommands(services)
    }
  }
})

const ITEM: DashboardItem = {
  id: 'arxiv:2612.24109',
  source: 'arxiv',
  kind: 'paper',
  title: 'A saved paper',
  summary: 'Its abstract',
  url: 'https://arxiv.org/abs/2612.24109v2',
  publishedAt: '2026-12-18T00:00:00.000Z',
  score: 1,
  triageState: 'saved',
  reasons: []
}

const ITEM_KEY = arxivKey('2612.24109')
/** The same item in the search that found it, which knows its number and so its work. */
const IN_SEARCH: LocalResearchTarget = { kind: 'discover', sessionId: 'session', itemId: ITEM.id }
const FOUND = {
  kind: 'discover',
  itemId: ITEM.id,
  snapshot: {
    ...{ id: 'session', intent: 'edge', createdAt: ITEM.publishedAt },
    items: [{ ...ITEM, externalId: '2612.24109v2' }]
  }
} as unknown as LocalResearchRecord

/** The papers of today, and one item in the database behind the record page. */
function setup() {
  const reader = new FakeReader()
  const { library } = reader
  library.put(ITEM_KEY, { marks: { saved: true } })
  const analyzeItem = vi.fn()
  const app = renderApp(reader, {
    analyzeItem,
    getLocalResearch: (target) =>
      Promise.resolve(
        target.kind === 'discover'
          ? FOUND
          : library.marks(ITEM_KEY).saved
            ? { kind: 'saved', item: ITEM }
            : null
      )
  })
  const services = () => seen.services as AppServices
  const send = async (name: AppCommand) => {
    await act(async () => {
      app.command(name)
      await flush()
    })
  }
  const row = (id: string) => screen.findByRole('button', { name: new RegExp(`^Paper ${id}`, 'u') })
  const openItem = async () => {
    act(() => services().navigate.openRecord(IN_SEARCH))
    await screen.findByRole('heading', { level: 1, name: ITEM.title })
    await screen.findByRole('button', { name: listCopy.unsave })
  }
  return { ...app, library, services, analyzeItem, send, row, openItem }
}
type Setup = ReturnType<typeof setup>
/** What the user changed; opening a paper marks it as read, too. */
const writes = ({ library }: Setup) =>
  library
    .changes()
    .flatMap((change) =>
      change.kind === 'mark' && change.by === 'user'
        ? [[change.key, change.mark, change.value] as const]
        : []
    )
const undone = ({ library }: Setup) => library.undo.count
const PAPER_COMMANDS = ['save-selected', 'dismiss-selected', 'analyze-selected'] as const

let f: Setup
beforeEach(async () => {
  document.execCommand = vi.fn(() => true)
  f = setup()
  await f.row(FIRST)
  await act(flush)
})

describe('paper commands', () => {
  it('ask for a selection when there is none', async () => {
    for (const name of PAPER_COMMANDS) {
      act(() => f.services().shell.closeMessage())
      await f.send(name)
      expect(screen.getByText(commandCopy.selectFirst)).toBeVisible()
    }
    expect(f.library.change.count).toBe(0)
  })

  it('save the row with the focus, keep the focus there, and undo it only once', async () => {
    const row = await f.row(SECOND)
    act(() => row.focus())
    await f.send('save-selected')
    expect(writes(f)).toEqual([[arxivKey(SECOND), 'saved', true]])
    expect(row).toHaveFocus()
    await f.send('undo-triage')
    expect(f.reader.marks(SECOND).saved).toBe(false)
    expect(row).toHaveFocus()
    await f.send('undo')
    await f.send('undo-triage')
    expect([writes(f).length, undone(f)]).toEqual([1, 1])
  })

  it('act on the open paper and not on the row with the focus', async () => {
    await f.user.click(await f.row(FIRST))
    const other = await f.row(SECOND)
    act(() => other.focus())
    await f.send('save-selected')
    expect(writes(f)).toEqual([[arxivKey(FIRST), 'saved', true]])
  })

  it('W4-ok, W4-undo: dismiss a saved item and bring it back with its star', async () => {
    await f.openItem()
    await f.send('dismiss-selected')
    expect(writes(f)).toEqual([[ITEM_KEY, 'dismissed', true]])
    expect(f.library.marks(ITEM_KEY)).toMatchObject({ dismissed: true, saved: true })
    await f.send('undo')
    expect(f.library.marks(ITEM_KEY)).toMatchObject({ dismissed: false, saved: true })
    await f.send('undo')
    expect([writes(f).length, undone(f)]).toEqual([1, 1])
  })

  it('dismiss the row with the focus, and then act on the row that got the focus', async () => {
    act(() => screen.getAllByRole('button', { name: listCopy.save })[0]!.focus())
    await f.send('dismiss-selected')
    expect(f.reader.marks(FIRST)).toMatchObject({ dismissed: true, saved: false })
    expect(await f.row(SECOND)).toHaveFocus()
    await f.send('save-selected')
    expect(writes(f)).toEqual([
      [arxivKey(FIRST), 'dismissed', true],
      [arxivKey(SECOND), 'saved', true]
    ])
  })

  it('dismiss an open paper, whose star then cannot change until it is restored', async () => {
    await f.openItem()
    await f.send('dismiss-selected')
    await f.send('save-selected')
    expect(screen.getByText(libraryCopy.refused.dismissed)).toBeVisible()
    await f.send('dismiss-selected')
    expect(f.library.marks(ITEM_KEY)).toMatchObject({ dismissed: false, saved: true })
    expect(writes(f)).toHaveLength(2)
  })

  it.each([
    ['stale', libraryCopy.undoStale, false],
    ['lost', libraryCopy.undoFailed, true]
  ])('undo: names an undo that is %s', async (why, text, canRepeat) => {
    const row = await f.row(SECOND)
    act(() => row.focus())
    await f.send('save-selected')
    if (why === 'stale') f.library.changeOutside()
    else f.library.undo.auto = refuse
    await f.send('undo')
    expect(screen.getByText(text)).toBeVisible()
    expect(screen.queryAllByRole('button', { name: messageCopy.undo })).toHaveLength(
      canRepeat ? 1 : 0
    )
    f.library.undo.auto = (id) => f.library.takeBack(id)
    await f.send('undo')
    expect(f.reader.marks(SECOND).saved).toBe(!canRepeat)
  })

  it('open the tab “analysis” without starting one', async () => {
    const row = await f.row(FIRST)
    act(() => row.focus())
    await f.send('analyze-selected')
    expect(await screen.findByRole('region', { name: readerCopy.paperRegion })).toBeVisible()
    const analysis = await screen.findByRole('tab', { name: TAB_NAMES.analysis })
    expect(analysis).toHaveAttribute('aria-selected', 'true')
    await f.user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    await f.send('analyze-selected')
    expect(analysis).toHaveAttribute('aria-selected', 'true')
    expect(f.analyzeItem).not.toHaveBeenCalled()
  })

  it('say that the state is not known instead of doing nothing', async () => {
    f.unmount()
    const reader = new FakeReader()
    reader.library.states.auto = null
    const app = renderApp(reader)
    const row = await screen.findByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') })
    act(() => row.focus())
    act(() => app.command('save-selected'))
    expect(screen.getByText(messageCopy.recordUnknown)).toBeVisible()
  })
})

it('waits for the check of the saved record before it changes an item', async () => {
  f.unmount()
  const reader = new FakeReader()
  let reads = 0
  // The page of the record has its answer; the check of the saved record stays open.
  const app = renderApp(reader, {
    getLocalResearch: () => (reads++ === 0 ? Promise.resolve(FOUND) : new Promise(() => undefined))
  })
  act(() => (seen.services as AppServices).navigate.openRecord(IN_SEARCH))
  await screen.findByRole('heading', { level: 1, name: ITEM.title })
  for (const name of ['save-selected', 'dismiss-selected'] as const) {
    act(() => (seen.services as AppServices).shell.closeMessage())
    act(() => app.command(name))
    expect(screen.getByText(messageCopy.recordUnknown)).toBeVisible()
  }
  expect(reader.library.change.count).toBe(0)
})

describe('text fields', () => {
  const field = () => screen.getByRole<HTMLInputElement>('combobox', { name: searchCopy.search })

  it('ignore the paper commands', async () => {
    await f.user.click(await f.row(FIRST))
    await act(flush)
    const before = f.library.change.count
    act(() => field().focus())
    for (const name of [...PAPER_COMMANDS, 'undo-triage'] as const) await f.send(name)
    expect(f.library.change.count).toBe(before)
    expect(screen.queryByText(commandCopy.selectFirst)).toBeNull()
    expect(screen.getByRole('tab', { name: TAB_NAMES.reading })).toHaveAttribute(
      'aria-selected',
      'true'
    )
  })

  it.each([
    ['an input', () => field()],
    ['a text area', () => document.body.appendChild(document.createElement('textarea'))]
  ])('leave the last action alone in %s, where the menu undoes the text', async (_name, find) => {
    const row = await f.row(SECOND)
    act(() => row.focus())
    await f.send('save-selected')
    const element = find()
    act(() => element.focus())
    await f.send('undo')
    expect(undone(f)).toBe(0)
    act(() => row.focus())
    await f.send('undo')
    expect(document.execCommand).not.toHaveBeenCalled()
    expect(undone(f)).toBe(1)
    if (element.tagName === 'TEXTAREA') element.remove()
  })

  it('protect the paper behind the search also from its buttons, which undo nothing', async () => {
    await f.openItem()
    await f.user.keyboard('{Meta>}k{/Meta}KV')
    await f.user.tab()
    expect(screen.getByRole('button', { name: searchCopy.scopes.all })).toHaveFocus()
    for (const name of [...PAPER_COMMANDS, 'undo-triage'] as const) await f.send(name)
    expect([writes(f).length, undone(f)]).toEqual([0, 0])
    expect(screen.getByRole('tab', { name: TAB_NAMES.reading })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await f.send('undo')
    await f.send('undo')
    expect(document.execCommand).not.toHaveBeenCalled()
    expect(field()).toHaveValue('KV')
    expect(screen.getByRole('button', { name: searchCopy.scopes.all })).toHaveFocus()
    expect([writes(f).length, undone(f)]).toEqual([0, 0])
  })

  /** A control that goes away while it has the focus gives it to the page. */
  const loseFocus = () =>
    act(() => {
      const button = document.activeElement!
      const place = button.nextSibling
      const parent = button.parentElement!
      button.remove()
      parent.insertBefore(button, place)
    })

  it('get the focus back when the list of the search is open and nothing has it', async () => {
    await f.openItem()
    await f.user.keyboard('{Meta>}k{/Meta}KV')
    field().setSelectionRange(1, 1)
    for (const name of [...PAPER_COMMANDS, 'undo-triage'] as const) {
      await f.user.tab()
      loseFocus()
      expect(document.body).toHaveFocus()
      expect(screen.getByRole('listbox')).toBeInTheDocument()
      await f.send(name)
      expect(field()).toHaveFocus()
      expect([field().selectionStart, field().selectionEnd]).toEqual([1, 1])
    }
    expect([writes(f).length, undone(f)]).toEqual([0, 0])
    expect(document.execCommand).not.toHaveBeenCalled()
    // With the list closed the commands mean the open paper again.
    await f.user.keyboard('{Escape}')
    act(() => (document.activeElement as HTMLElement).blur())
    await f.send('dismiss-selected')
    expect([writes(f).length, undone(f)]).toEqual([1, 0])
  })

  it('keep their text when the undo of the text arrives after the command', async () => {
    await f.openItem()
    await f.send('dismiss-selected')
    await f.user.keyboard('{Meta>}k{/Meta}KV')
    await f.user.tab()
    loseFocus()
    await f.send('undo')
    // The command moves the focus into no field, so the text undo finds none that it may change.
    expect(document.body).toHaveFocus()
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    const textUndo = new InputEvent('beforeinput', {
      inputType: 'historyUndo',
      bubbles: true,
      cancelable: true
    })
    expect(field().dispatchEvent(textUndo)).toBe(false)
    expect(field()).toHaveValue('KV')
    expect([writes(f).length, undone(f)]).toEqual([1, 0])
    await f.send('save-selected')
    expect(field()).toHaveFocus()
    expect([writes(f).length, undone(f)]).toEqual([1, 0])
  })

  it.each(['checkbox', 'button', 'radio'])('do not include an input of type %s', async (type) => {
    const row = await f.row(SECOND)
    act(() => row.focus())
    await f.send('save-selected')
    const control = document.createElement('input')
    control.type = type
    document.body.append(control)
    act(() => control.focus())
    await f.send('undo')
    expect(document.execCommand).not.toHaveBeenCalled()
    expect(undone(f)).toBe(1)
    control.remove()
  })
})

it('does nothing with papers or the last action while a dialog is open', async () => {
  const row = await f.row(SECOND)
  act(() => row.focus())
  await f.send('save-selected')
  await f.openItem()
  act(() => f.services().openDialog({ label: () => 'Preview', render: () => <textarea /> }))
  for (const name of [...PAPER_COMMANDS, 'undo', 'undo-triage'] as const) await f.send(name)
  expect([writes(f).length, undone(f)]).toEqual([1, 0])
  expect(document.execCommand).not.toHaveBeenCalled()
  // The menu undoes the text of the dialog; the page adds nothing.
  act(() => screen.getByRole('dialog').querySelector('textarea')!.focus())
  await f.send('undo')
  expect(document.execCommand).not.toHaveBeenCalled()
  expect([writes(f).length, undone(f)]).toEqual([1, 0])
  act(() => f.services().shell.closeDialog())
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('Q1: starts nothing with the shortcuts of the page while the window may close', async () => {
  f.unmount()
  const unified = fakeUnified()
  let leave: (message: LeaveMessage) => void = () => undefined
  const answerLeave = vi.fn()
  const app = renderApp(new FakeReader(), {
    unified: { ...unified.api, answerLeave, onLeave: (next) => ((leave = next), () => undefined) }
  })
  await screen.findByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') })
  await app.user.keyboard('{Meta>}k{/Meta}KV')
  const field = screen.getByRole<HTMLInputElement>('combobox', { name: searchCopy.search })
  expect(field).toHaveFocus()
  const requestId = crypto.randomUUID()
  act(() => leave({ kind: 'ask', requestId }))
  expect(answerLeave).toHaveBeenCalledExactlyOnceWith({
    ...{ requestId, notes: false, settings: false, saving: false }
  })
  await app.user.keyboard('{Escape}{Enter}more{Meta>}k{/Meta}')
  expect(field).toHaveValue('KV')
  act(() => field.blur())
  act(() => leave({ kind: 'resume', requestId }))
  // The list of the search is still open, too.
  expect(field).toHaveFocus()
  expect(field).toHaveValue('KV')
  expect(screen.getByRole('listbox')).toBeInTheDocument()
  await app.user.keyboard('{Escape}')
  expect(screen.queryByRole('listbox')).toBeNull()
})
