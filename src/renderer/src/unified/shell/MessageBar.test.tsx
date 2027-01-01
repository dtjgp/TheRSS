// @vitest-environment jsdom

import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import type { AppServices } from '../app/services'
import { libraryCopy, listCopy, messageCopy, PAGE_NAMES } from '../copy/common'
import { flush } from '../today/fakeReader.testSupport'
import { FIRST } from '../today/today.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

/** The frame gives its services to the commands, and a test plays the part of the other steps. */
const seen = vi.hoisted(() => ({ services: null as unknown }))
vi.mock('../commands/useAppCommands', () => ({
  useAppCommands: (services: unknown) => {
    seen.services = services
  }
}))
vi.mock('../search/SearchBox', () => ({ SearchBox: () => <p>Search</p> }))
const services = () => seen.services as AppServices

beforeEach(() => {
  seen.services = null
})

const row = (id: string) => screen.findByRole('button', { name: new RegExp(`^Paper ${id}`, 'u') })
const button = (name: string) => screen.getByRole('button', { name })

describe('a message while a dialog is open', () => {
  it.each([true, false])('can be read but not used, when the dialog can close: %s', async (can) => {
    const { user } = renderApp()
    await row(FIRST)
    await act(flush)
    await user.click(screen.getAllByRole('button', { name: listCopy.save })[0]!)
    const undo = await screen.findByRole('button', { name: messageCopy.undo })
    let canClose = can
    act(() =>
      services().openDialog({
        label: () => 'Writing',
        canClose: () => canClose,
        render: () => <p>Two files</p>
      })
    )
    const dialog = screen.getByRole('dialog')
    const title = within(dialog).getByRole('heading')
    expect(undo).toBeDisabled()
    const status = screen.getByText(libraryCopy.marks.saved.on).closest('[role="status"]')
    expect(status!.closest('[inert], [hidden], [aria-hidden="true"]')).toBeNull()
    // A press on the backdrop leaves the focus where it was.
    await user.click(dialog.parentElement!)
    expect(title).toHaveFocus()
    // A press on plain text stays in the dialog.
    await user.click(within(dialog).getByText('Two files'))
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
    for (const shift of [true, true, false]) {
      await user.tab({ shift })
      expect(dialog).toContainElement(document.activeElement as HTMLElement)
    }
    canClose = true
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(undo).toBeEnabled()
    await user.click(undo)
    await act(flush)
    expect(screen.getAllByRole('button', { name: listCopy.save })).toHaveLength(2)
  })

  it('stays until the user can use it, unless its action has ended', async () => {
    renderApp()
    await row(FIRST)
    await act(flush)
    const { notify, openDialog, undo, shell, library } = services()
    vi.useFakeTimers()
    try {
      await act(async () => {
        const work = { key: arxivKey(FIRST), origin: { kind: 'work' }, label: FIRST } as const
        library.setMark(work, 'saved', true, 'user')
        await vi.advanceTimersByTimeAsync(0)
      })
      act(() => openDialog({ label: () => 'Writing', render: () => null }))
      act(() => void vi.advanceTimersByTime(20_000))
      expect(button(messageCopy.undo)).toBeDisabled()
      act(() => void shell.closeDialog())
      expect(button(messageCopy.undo)).toBeEnabled()
      act(() => openDialog({ label: () => 'Writing', render: () => null }))
      act(() => undo.expire('library'))
      act(() => void shell.closeDialog())
      expect(screen.queryByRole('button', { name: messageCopy.undo })).toBeNull()
      act(() => void vi.advanceTimersByTime(6_000))
      expect(shell.getSnapshot().message).toBeNull()
      // A message without an action does not wait for the dialog.
      act(() => openDialog({ label: () => 'Writing', render: () => null }))
      act(() => notify({ text: () => 'Done' }))
      act(() => void vi.advanceTimersByTime(6_000))
      expect(shell.getSnapshot().message).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the focus after “undo”', () => {
  const save = async () => {
    const { user } = renderApp()
    await row(FIRST)
    await act(flush)
    await user.click(screen.getAllByRole('button', { name: listCopy.save })[0]!)
    return { user, undo: await screen.findByRole('button', { name: messageCopy.undo }) }
  }
  const title = () => screen.getByRole('heading', { level: 1 })

  it.each(['the mouse', 'the keyboard'])('goes to the title of the page: %s', async (by) => {
    const { user, undo } = await save()
    if (by === 'the mouse') await user.click(undo)
    else {
      act(() => undo.focus())
      await user.keyboard('{Enter}')
    }
    await act(flush)
    expect(screen.queryByRole('button', { name: messageCopy.undo })).toBeNull()
    expect(title()).toHaveFocus()
  })

  it('stays where the user has put it meanwhile, and does not move with the command', async () => {
    const { undo } = await save()
    const other = button(PAGE_NAMES.weekly)
    act(() => undo.focus())
    fireEvent.click(undo)
    act(() => other.focus())
    await act(flush)
    expect(other).toHaveFocus()

    fireEvent.click(screen.getAllByRole('button', { name: listCopy.save })[0]!)
    await screen.findByRole('button', { name: messageCopy.undo })
    await act(async () => void (await services().undo.run()))
    expect(other).toHaveFocus()
  })
})
