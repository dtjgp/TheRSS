import { useEffect, useRef } from 'react'

export interface SearchField {
  /** Focus, select the text, open the list. */
  readonly open: () => void
  /** True while the list is shown. */
  readonly isOpen: () => boolean
  /** While the list is open, focus the field and keep its text and selection. False when closed. */
  readonly resume: () => boolean
}

const fields = new Set<SearchField>()

/** The one function behind Command-K and the menu command. */
export function openSearch(): void {
  for (const field of fields) field.open()
}

/** For a control of the list that went away with the focus. True when a search goes on. */
export const resumeSearch = (): boolean => [...fields].some((field) => field.resume())

export const isSearchOpen = (): boolean => [...fields].some((field) => field.isOpen())

/** Registers the search field of the top bar. */
export function useSearchField(field: SearchField): void {
  const latest = useRef(field)
  useEffect(() => {
    latest.current = field
  })
  useEffect(() => {
    const registered: SearchField = {
      open: () => latest.current.open(),
      isOpen: () => latest.current.isOpen(),
      resume: () => latest.current.resume()
    }
    fields.add(registered)
    return () => {
      fields.delete(registered)
    }
  }, [])
}
