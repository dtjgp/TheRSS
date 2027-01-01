// @vitest-environment jsdom

import { fireEvent, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { componentCopy } from '../copy/common'
import { ContextMenu } from './ContextMenu'
import { Button } from './controls'
import { Dialog } from './Dialog'
import { Disclosure } from './Disclosure'
import type { MenuEntry } from './Menu'
import { Select } from './Select'
import { useContextMenu } from './useContextMenu'

describe('Dialog', () => {
  const open = (canClose?: () => boolean) => {
    const onClose = vi.fn()
    const behind = vi.fn()
    document.addEventListener('keydown', behind)
    render(
      <Dialog label="Preview" onClose={onClose} {...(canClose ? { canClose } : {})}>
        <input aria-label="Reason" />
        <button type="button" disabled>
          Unavailable
        </button>
        <button type="button">Confirm</button>
      </Dialog>
    )
    return { onClose, behind, user: userEvent.setup() }
  }
  const close = () => screen.getByRole('button', { name: componentCopy.closeDialog })
  const confirm = () => screen.getByRole('button', { name: 'Confirm' })

  it('names itself, starts at its title and keeps Tab inside', async () => {
    const { user } = open()
    const dialog = screen.getByRole('dialog', { name: 'Preview' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(within(dialog).getByRole('heading', { name: 'Preview' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(confirm()).toHaveFocus()
    await user.tab()
    expect(close()).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('textbox')).toHaveFocus()
    await user.tab()
    expect(confirm()).toHaveFocus()
  })

  it('closes with its button and Escape, which nothing behind it handles', async () => {
    const { user, onClose, behind } = open()
    await user.click(close())
    expect(onClose).toHaveBeenCalledOnce()
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape', isComposing: true })
    expect(onClose).toHaveBeenCalledOnce()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(2)
    for (const [event] of behind.mock.calls as [KeyboardEvent][])
      if (event.key === 'Escape' && !event.isComposing) expect(event.defaultPrevented).toBe(true)
  })

  it('stays open while it must not close', async () => {
    let locked = true
    const { user, onClose } = open(() => !locked)
    await user.keyboard('{Escape}')
    await user.click(close())
    expect(onClose).not.toHaveBeenCalled()
    locked = false
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()
  })
})

describe('ContextMenu', () => {
  const choose = vi.fn()
  function Row({ hint }: { readonly hint?: string }) {
    const menu = useContextMenu()
    const [opened, setOpened] = useState(0)
    const entries: readonly MenuEntry[] = [
      { id: 'open', label: 'Open', onSelect: () => choose('open') },
      { id: 'text', label: 'Text', disabled: true, hint: hint ?? 'Later', onSelect: vi.fn() },
      { id: 'copy', label: 'Copy', onSelect: () => choose('copy') }
    ]
    return (
      <div data-testid="row" onClick={() => setOpened(opened + 1)} {...menu.handlers}>
        <button type="button">Title {opened}</button>
        {menu.position && (
          <ContextMenu
            label="Actions"
            entries={entries}
            position={menu.position}
            onClose={menu.close}
          />
        )}
      </div>
    )
  }

  it('opens at the pointer and leaves the row behind it alone', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Row />)
    const title = screen.getByRole('button', { name: 'Title 0' })
    title.focus()
    expect(fireEvent.contextMenu(title, { clientX: 30, clientY: 40 })).toBe(false)
    const menu = screen.getByRole('menu', { name: 'Actions' })
    expect(menu).toHaveStyle({ left: '30px', top: '40px' })
    expect(screen.getByRole('menuitem', { name: 'Open' })).toHaveFocus()
    // An entry that is not available says why, and an open menu shows a change.
    expect(screen.getByRole('menuitem', { name: /^Text/u })).toHaveAccessibleDescription('Later')
    rerender(<Row hint="Searching" />)
    expect(screen.getByRole('menuitem', { name: /^Text/u })).toHaveTextContent('Searching')
    fireEvent.click(menu)
    await user.keyboard('{ArrowDown}{Enter}')
    expect(choose).toHaveBeenCalledExactlyOnceWith('copy')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('button', { name: 'Title 0' })).toHaveFocus()
  })

  it.each([{ key: 'F10', shiftKey: true }, { key: 'ContextMenu' }])(
    'opens from the keyboard with %j and closes with Escape',
    async (key) => {
      const user = userEvent.setup()
      render(<Row />)
      const title = screen.getByRole('button')
      title.focus()
      expect(fireEvent.keyDown(title, key)).toBe(false)
      expect(screen.getByRole('menu')).toBeVisible()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('menu')).toBeNull()
      expect(title).toHaveFocus()
      fireEvent.keyDown(title, { key: 'F10' })
      expect(screen.queryByRole('menu')).toBeNull()
    }
  )

  it('stays inside the window and closes on a press elsewhere or a scroll', async () => {
    const user = userEvent.setup()
    render(<Row />)
    const size = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: 240, height: 200 } as DOMRect)
    const title = screen.getByRole('button')
    fireEvent.contextMenu(title, { clientX: window.innerWidth - 10, clientY: innerHeight - 10 })
    size.mockRestore()
    expect(screen.getByRole('menu')).toHaveStyle({
      left: `${window.innerWidth - 244}px`,
      top: `${window.innerHeight - 204}px`
    })
    fireEvent.scroll(screen.getByTestId('row'))
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.contextMenu(title)
    await user.click(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('Select', () => {
  it('is a named native list of choices', async () => {
    const onChange = vi.fn()
    render(
      <Select
        label="Order"
        value="new"
        options={[
          { value: 'new', label: 'Newest' },
          { value: 'old', label: 'Oldest' },
          { value: 'none', label: 'None', disabled: true }
        ]}
        onChange={onChange}
      />
    )
    const select = screen.getByRole('combobox', { name: 'Order' })
    expect(select).toHaveValue('new')
    expect(screen.getByRole('option', { name: 'None' })).toBeDisabled()
    await userEvent.selectOptions(select, 'old')
    expect(onChange).toHaveBeenCalledExactlyOnceWith('old')
  })
})

describe('Disclosure', () => {
  it('starts closed and shows its content', async () => {
    const onToggle = vi.fn()
    const { container } = render(
      <Disclosure label="Details" onToggle={onToggle}>
        <Button onClick={vi.fn()}>Inside</Button>
      </Disclosure>
    )
    const details = container.querySelector('details')!
    expect(details.open).toBe(false)
    await userEvent.click(screen.getByText('Details'))
    expect(details.open).toBe(true)
    fireEvent(details, new Event('toggle'))
    expect(onToggle).toHaveBeenLastCalledWith(true)
  })
})
