import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import { canTakeFocus, focusPageTitle } from '../app/focus'
import type { ShellSnapshot } from '../app/navigator'
import { useAppServices, useObservable } from '../app/services'
import { isComposing } from '../components/keyboard'
import { searchCopy } from '../copy/search'
import { Icon } from '../icons/Icon'
import { openHit } from './openHit'
import { openSearch, useSearchField } from './openSearch'
import { usePointerGuard } from './pointerGuard'
import { createSearchController, rowId, type SearchChoice } from './searchController'
import { SearchList } from './SearchList'

/** The longest text that the local search accepts. */
const MAX_LENGTH = 200

/** Control-K deletes to the end of the line in a text field of macOS. */
const isShortcut = ({ key, metaKey, ctrlKey, shiftKey, altKey }: KeyboardEvent): boolean =>
  key.toLowerCase() === 'k' &&
  (metaKey || (ctrlKey && !navigator.userAgent.includes('Mac'))) &&
  !shiftKey &&
  !altKey

/** The page that the user sees, or the record in front of it. */
const placeOf = ({ page, projectId, record }: ShellSnapshot): string =>
  record ? `record ${record.id}` : page === 'project' ? `project ${projectId}` : page

/** The only search field: it opens one local record, or takes the question to the discover page. */
export function SearchBox() {
  const { library, navigate, modal, shell } = useAppServices()
  const [search] = useState(() => createSearchController(library))
  const { open, text, scope, phase, index, outdated, selected } = useObservable(search)
  const listId = useId()
  const areaRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  /** What had the focus before the search. It is still known after the return from a record. */
  const openerRef = useRef<Element | null>(null)

  const guard = usePointerGuard(open ? JSON.stringify([text.trim(), scope]) : null)
  /** A page without a new title of its own gets the focus that the search had. */
  const needsFocus = useRef(false)

  useEffect(() => search.start(), [search])
  // A menu command opens another page without a press or a movement of the focus.
  useEffect(() => {
    let place = placeOf(shell.getSnapshot())
    return shell.subscribe(() => {
      const last = place
      place = placeOf(shell.getSnapshot())
      if (place === last || !search.getSnapshot().open) return
      openerRef.current = null
      search.hide()
      const used = document.activeElement
      if (used instanceof HTMLElement && areaRef.current?.contains(used)) used.blur()
      needsFocus.current = true
    })
  }, [search, shell])
  useLayoutEffect(() => {
    if (!needsFocus.current) return
    needsFocus.current = false
    if (!canTakeFocus(document.activeElement)) focusPageTitle()
  })
  // A search on the record page belongs to that page; the way back leads to the one before it.
  useEffect(
    () =>
      shell.onOpenRecord(() => {
        const opener = openerRef.current
        const restore = search.keep()
        return () => {
          openerRef.current = opener
          restore()
        }
      }),
    [search, shell]
  )
  useSearchField({
    open: () => {
      if (modal.getSnapshot().open) return
      inputRef.current?.focus()
      inputRef.current?.select()
      search.show()
    },
    isOpen: () => open,
    resume: () => {
      if (open) inputRef.current?.focus()
      return open
    }
  })
  // A button “try again” can go away while it has the focus.
  useLayoutEffect(() => {
    if (open && document.activeElement === document.body) inputRef.current?.focus()
  }, [open, phase, outdated, index])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isComposing(event) || !isShortcut(event)) return
      event.preventDefault()
      openSearch()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  /** A new page takes the focus itself; but the chosen one can already be the current page. */
  const leaveTo = (open: () => void) => {
    openerRef.current = null
    inputRef.current?.blur()
    open()
    queueMicrotask(() => {
      if (!canTakeFocus(document.activeElement)) focusPageTitle()
    })
  }
  const openFound = ({ hit, group }: Extract<SearchChoice, { kind: 'hit' }>) => {
    if (hit.kind === 'project') {
      search.hide()
      leaveTo(() => openHit(navigate, hit, group))
      return
    }
    // The way back leads to the field with its text, scope and results, not to a button of the list.
    inputRef.current?.focus()
    search.hide()
    openHit(navigate, hit, group)
  }
  const openChosen = () => {
    const choice = search.chosen()
    if (choice?.kind === 'hit') openFound(choice)
    if (choice?.kind !== 'discover') return
    search.clear()
    leaveTo(() => navigate.openDiscover(choice.intent, true))
  }
  /** The pressed button goes away. */
  const fromField = (action: () => void) => () => {
    inputRef.current?.focus()
    action()
  }
  const leave = () => {
    const opener = openerRef.current
    openerRef.current = null
    search.clear()
    if (canTakeFocus(opener)) opener.focus({ preventScroll: true })
    else focusPageTitle()
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const { key } = event
    if (isComposing(event)) return
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    if (key === 'Escape') {
      event.preventDefault()
      leave()
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault()
      inputRef.current?.focus()
      const before = search.getSnapshot()
      search.move(key)
      const { selected } = search.getSnapshot()
      if (search.getSnapshot() !== before && selected !== null) guard.chose(rowId(listId, selected))
    } else if (key === 'Enter' && event.target === inputRef.current) {
      event.preventDefault()
      // A key that is held down belongs to the button that it was pressed on.
      if (!event.repeat) openChosen()
    }
  }
  const onFocus = (event: FocusEvent<HTMLInputElement>) => {
    const from = event.relatedTarget
    if (canTakeFocus(from) && !areaRef.current?.contains(from)) openerRef.current = from
    search.show()
  }
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    // The active element does not change when only the whole window loses the focus.
    if (document.activeElement === event.target) return
    if (!open || areaRef.current?.contains(event.relatedTarget)) return
    openerRef.current = null
    search.hide()
  }

  return (
    <div className="tr-search-area" ref={areaRef} onKeyDown={onKeyDown} onBlur={onBlur}>
      <div className="tr-search">
        <Icon name="search" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={searchCopy.search}
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={open && selected !== null ? rowId(listId, selected) : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={MAX_LENGTH}
          placeholder={searchCopy.placeholder}
          value={text}
          onChange={(event) => {
            search.show()
            search.setText(event.target.value, isComposing(event.nativeEvent as KeyboardEvent))
          }}
          onCompositionEnd={search.endComposition}
          onFocus={onFocus}
        />
        <span className="tr-search-hint" aria-hidden="true">
          {searchCopy.hint}
        </span>
      </div>
      {open && (
        <SearchList
          id={listId}
          search={search}
          guard={guard.list}
          onRetry={fromField(search.retry)}
          onRetryIndex={fromField(search.retryIndex)}
          onChoose={openChosen}
        />
      )}
    </div>
  )
}
