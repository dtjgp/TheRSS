import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** What the menu commands do with the open paper, or with the row that has the focus. */
export type Selection = Readonly<Record<'toggleSave' | 'dismiss' | 'analyze', (() => void) | null>>

type Registered = () => Selection | null

const open = new Set<Registered>()
const rows = new Set<Registered>()

function useRegistered(list: Set<Registered>, find: Registered): void {
  const latest = useRef(find)
  useLayoutEffect(() => {
    latest.current = find
  })
  useEffect(() => {
    const registered = () => latest.current()
    list.add(registered)
    return () => {
      list.delete(registered)
    }
  }, [list])
}

/** Registers the open paper of a page. Only the active page may answer. */
export function useSelection(selection: Selection | null, active: boolean): void {
  useRegistered(open, () => (active ? selection : null))
}

/** Registers a row of a list. It counts while the focus is in it and no paper is open. */
export function useRowSelection(selection: Selection, rowRef: RefObject<HTMLElement | null>): void {
  useRegistered(rows, () => (rowRef.current?.contains(document.activeElement) ? selection : null))
}

export function currentSelection(): Selection | null {
  for (const list of [open, rows])
    for (const find of list) {
      const selection = find()
      if (selection) return selection
    }
  return null
}
