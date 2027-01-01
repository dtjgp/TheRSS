// @vitest-environment jsdom

import { act, fireEvent, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { shellCopy } from '../copy/common'
import { currentLanguage, setLanguage } from '../copy/language'
import { useLanguage } from '../copy/useLanguage'
import { holdEnter } from '../paper/notes/press.testSupport'
import { useState } from 'react'
import { IconButton } from './controls'
import { MenuButton, MenuEntries } from './Menu'
import { ContextMenu } from './ContextMenu'
import { useCloseMenu } from './menuContext'
import { useContextMenu } from './useContextMenu'
import { Snackbar } from './Snackbar'

afterEach(() => vi.useRealTimers())

describe('Snackbar', () => {
  it('closes after five seconds', () => {
    vi.useFakeTimers()
    const onClose = vi.fn()
    render(<Snackbar text="Saved" onClose={onClose} />)
    act(() => vi.advanceTimersByTime(4999))
    expect(onClose).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('stays while the pointer or the focus is on it', () => {
    vi.useFakeTimers()
    const onClose = vi.fn()
    render(<Snackbar text="Saved" onClose={onClose} />)
    const box = screen.getByText('Saved').parentElement!
    const button = screen.getByRole('button', { name: shellCopy.closeMessage })
    fireEvent.pointerEnter(box)
    act(() => button.focus())
    fireEvent.pointerLeave(box)
    act(() => vi.advanceTimersByTime(20_000))
    expect(onClose).not.toHaveBeenCalled()
    act(() => button.blur())
    act(() => vi.advanceTimersByTime(5000))
    expect(onClose).toHaveBeenCalledOnce()
    fireEvent.click(button)
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

describe('MenuButton', () => {
  const setup = () => {
    const choose = vi.fn()
    render(
      <>
        <MenuButton
          label="Actions"
          entries={[
            { id: 'a', label: 'First', onSelect: () => choose('a') },
            { id: 'b', label: 'Second', disabled: true, onSelect: () => choose('b') },
            { id: 'c', label: 'Third', onSelect: () => choose('c') }
          ]}
          trigger={({ expanded, toggle }) => (
            <IconButton
              icon="more_vert"
              label="Open"
              expanded={expanded}
              opensMenu
              onClick={toggle}
            />
          )}
        />
        <button type="button">Elsewhere</button>
      </>
    )
    return {
      choose,
      user: userEvent.setup(),
      trigger: screen.getByRole('button', { name: 'Open' })
    }
  }

  it('moves over the enabled entries and chooses with Enter', async () => {
    const { choose, user, trigger } = setup()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('menuitem', { name: 'First' })).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'Third' })).toHaveFocus()
    await user.keyboard('{ArrowDown}{End}x{Enter}')
    expect(choose).toHaveBeenCalledExactlyOnceWith('c')
    expect(trigger).toHaveFocus()
  })

  it('scrolls itself to the focused entry when the window gets smaller', async () => {
    const { user, trigger } = setup()
    await user.click(trigger)
    const menu = screen.getByRole('menu')
    const place = (element: Element, top: number, bottom: number) =>
      vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ top, bottom } as DOMRect)
    place(menu, 100, 200)
    const entry = screen.getByRole('menuitem', { name: 'First' })
    for (const [top, bottom, scrolled] of [
      [120, 160, 50],
      [230, 270, 124],
      [60, 100, 6]
    ] as const) {
      menu.scrollTop = 50
      place(entry, top, bottom)
      fireEvent(window, new Event('resize'))
      expect(menu.scrollTop).toBe(scrolled)
    }
    menu.scrollTop = 50
    act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus())
    fireEvent(window, new Event('resize'))
    expect(menu.scrollTop).toBe(50)
  })

  it('ignores Escape during text composition, and closes on Tab or a press elsewhere', async () => {
    const { user, trigger } = setup()
    await user.click(trigger)
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'First' }), {
      key: 'Escape',
      isComposing: true
    })
    expect(screen.getByRole('menu')).toBeVisible()
    await user.keyboard('{Tab}')
    expect(screen.queryByRole('menu')).toBeNull()
    await user.click(trigger)
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus()
  })
})

describe('the content of a menu', () => {
  /** An entry that shows another list in the place of the first one. */
  function Swapping() {
    const [second, setSecond] = useState(false)
    const close = useCloseMenu()
    if (!second)
      return (
        <MenuEntries
          entries={[
            { id: 'more', label: 'Projects', keepOpen: true, onSelect: () => setSecond(true) }
          ]}
        />
      )
    return (
      <MenuEntries
        caption="Join"
        entries={[
          { id: 'one', label: 'One', checked: false, multiple: true, onSelect: () => undefined },
          { id: 'two', label: 'Two', checked: true, multiple: true, onSelect: () => undefined }
        ]}
      >
        <input aria-label="Name" />
        <button type="button" onClick={() => close(true)}>
          Done
        </button>
      </MenuEntries>
    )
  }
  const trigger = (state: { readonly expanded: boolean; readonly toggle: () => void }) => (
    <IconButton icon="folder" label="Open" expanded={state.expanded} onClick={state.toggle} />
  )

  it('is replaced in the same place, with a title and entries that are chosen on their own', async () => {
    const user = userEvent.setup()
    render(
      <MenuButton label="Actions" trigger={trigger}>
        <Swapping />
      </MenuButton>
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await user.keyboard('{Enter}')
    expect(screen.getByRole('menu', { name: 'Join' })).toHaveTextContent('Join')
    // Several can be checked, so the first one gets the focus and not a checked one.
    expect(screen.getByRole('menuitemcheckbox', { name: 'One' })).toHaveFocus()
    expect(screen.getByRole('menuitemcheckbox', { name: 'Two' })).toBeChecked()
    const field = screen.getByRole('textbox', { name: 'Name' })
    await user.type(field, 'ab{Home}{ArrowDown}c')
    expect(field).toHaveFocus()
    expect(field).toHaveValue('cab')
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus()
  })

  it('stays the same menu when its title gets other words, and finds its place again (R1-03)', async () => {
    const user = userEvent.setup()
    function Translated() {
      return (
        <MenuEntries
          caption={currentLanguage() === 'en' ? 'Join a project' : '加入项目'}
          entries={[]}
        >
          <input aria-label="Name" />
        </MenuEntries>
      )
    }
    function Page() {
      useLanguage()
      return (
        <MenuButton label="Actions" align="window" trigger={trigger}>
          <Translated />
        </MenuButton>
      )
    }
    render(<Page />)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' })
    await user.type(field, 'Edge')
    field.setSelectionRange(1, 3)
    const menu = screen.getByRole('menu')
    const measure = vi.spyOn(menu, 'getBoundingClientRect')
    for (const [language, name] of [
      ['en', 'Join a project'],
      ['zh', '加入项目']
    ] as const) {
      measure.mockClear()
      act(() => setLanguage(language))
      expect(screen.getByRole('menu', { name })).toBe(menu)
      expect(field).toHaveFocus()
      expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(['Edge', 1, 3])
      expect(measure).toHaveBeenCalled()
    }
  })

  it('closes with Escape, but not when a field in it has used the key', async () => {
    const user = userEvent.setup()
    render(
      <MenuButton label="Actions" trigger={trigger}>
        <MenuEntries entries={[]}>
          <input
            aria-label="Name"
            onKeyDown={(event) => {
              if (event.currentTarget.value) event.preventDefault()
            }}
          />
        </MenuEntries>
      </MenuButton>
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))
    const field = screen.getByRole('textbox', { name: 'Name' })
    fireEvent.change(field, { target: { value: 'a' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.getByRole('menu')).toBeVisible()
    fireEvent.change(field, { target: { value: '' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('has nothing to show or to close outside of a menu', async () => {
    const { container } = render(<Swapping />)
    expect(container).toBeEmptyDOMElement()
    function Close() {
      const close = useCloseMenu()
      return <button onClick={() => close(true)}>Close</button>
    }
    render(<Close />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('takes no choice from the press that opened it, however long the key stays down', async () => {
    const [choose, other] = [vi.fn(), vi.fn()]
    const entries = [
      { id: 'next', label: 'Next', keepOpen: true, onSelect: other },
      { id: 'last', label: 'Last', onSelect: choose }
    ]
    render(<MenuButton label="Actions" entries={entries} trigger={trigger} />)
    await holdEnter(() => screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('menuitem', { name: 'Next' })).toHaveFocus()
    expect(other).not.toHaveBeenCalled()

    // One press of its own is one choice, and the button that gets the focus back stays closed.
    await holdEnter(() => screen.getByRole('menuitem', { name: 'Next' }))
    expect(other).toHaveBeenCalledOnce()
    await holdEnter(() => screen.getByRole('menuitem', { name: 'Last' }))
    expect(choose).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('takes no choice from a space bar that stays down', async () => {
    const choose = vi.fn()
    const entries = [{ id: 'first', label: 'First', onSelect: choose }]
    render(<MenuButton label="Actions" entries={entries} trigger={trigger} />)
    const button = screen.getByRole('button', { name: 'Open' })
    act(() => button.focus())
    fireEvent.keyDown(button, { key: ' ' })
    // The menu can open while the key is down, for example by a click.
    fireEvent.click(button)
    const entry = screen.getByRole('menuitem', { name: 'First' })
    expect(entry).toHaveFocus()
    expect(fireEvent.keyDown(entry, { key: ' ', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(entry, { key: ' ' })).toBe(true)
  })

  it('leaves a key that stays down to a field', async () => {
    render(
      <MenuButton label="Actions" trigger={trigger}>
        <Swapping />
      </MenuButton>
    )
    await holdEnter(() => screen.getByRole('button', { name: 'Open' }), 0)
    await holdEnter(() => screen.getByRole('menuitem'), 0)
    const field = screen.getByRole('textbox', { name: 'Name' })
    expect(fireEvent.keyDown(field, { key: ' ', repeat: true })).toBe(true)
  })

  it('stays inside the window when the area around its button is small', async () => {
    const user = userEvent.setup()
    const box = (value: Partial<DOMRect>) => value as DOMRect
    const measure = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        return this.matches('[role=menu]')
          ? box({ width: 200, height: 300 })
          : box({ left: 12, bottom: window.innerHeight - 10 })
      })
    render(<MenuButton label="Actions" align="window" entries={[]} trigger={trigger} />)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    const { left, top } = screen.getByRole('menu').style
    expect([left, top]).toEqual(['12px', `${window.innerHeight - 304}px`])
    measure.mockRestore()
  })
})

describe('ContextMenu', () => {
  function Row({ onSelect, onOpen }: { onSelect: () => void; onOpen: () => void }) {
    const { position, close, handlers } = useContextMenu()
    const entries = [{ id: 'dismiss', label: 'Dismiss', onSelect }]
    return (
      <div {...handlers}>
        <button onClick={onOpen}>Row</button>
        {position && (
          <ContextMenu label="Row menu" entries={entries} position={position} onClose={close} />
        )}
      </div>
    )
  }

  it('takes one choice from one press, however long the key stays down', async () => {
    const onSelect = vi.fn()
    render(<Row onSelect={onSelect} onOpen={vi.fn()} />)
    const row = screen.getByRole('button', { name: 'Row' })
    act(() => row.focus())
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true })
    const entry = screen.getByRole('menuitem', { name: 'Dismiss' })
    expect(entry).toHaveFocus()
    expect(fireEvent.keyDown(entry, { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(entry, { key: ' ', repeat: true })).toBe(false)
    expect(onSelect).not.toHaveBeenCalled()
    await holdEnter(() => entry, 0)
    expect(onSelect).toHaveBeenCalledOnce()
    expect(row).toHaveFocus()
  })
})

it('IconButton: says why it cannot be used, and keeps its name', () => {
  render(<IconButton icon="star" label="Save" disabled hint="Restore first" onClick={vi.fn()} />)
  const button = screen.getByRole('button', { name: 'Save' })
  expect(button).toBeDisabled()
  expect(button).toHaveAccessibleDescription('Restore first')
})
