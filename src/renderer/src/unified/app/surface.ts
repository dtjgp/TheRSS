import { createContext, useContext, useEffect, useLayoutEffect, useRef } from 'react'
import { isComposing } from '../components/keyboard'
import type { SurfaceId } from './navigator'
import { useAppServices, useObservable } from './services'

export interface SurfaceState {
  readonly id: SurfaceId | null
  readonly active: boolean
}

/** Several pages are in the document at the same time; each part knows which one it belongs to. */
export const SurfaceContext = createContext<SurfaceState>({ id: null, active: true })

export const useSurface = (): SurfaceState => useContext(SurfaceContext)

function useLatest<T>(value: T): { readonly current: T } {
  const latest = useRef(value)
  useLayoutEffect(() => {
    latest.current = value
  })
  return latest
}

/**
 * Escape on the active page: it ends focus reading first and then calls `onEscape`. Dialogs, menus
 * and editors mark the event as handled before.
 */
export function useEscape(onEscape: () => void): void {
  const { shell } = useAppServices()
  const { active } = useSurface()
  const latest = useLatest(onEscape)
  useEffect(() => {
    if (!active) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || isComposing(event)) return
      if (shell.modal.getSnapshot().open) return
      if (shell.getSnapshot().focusMode) shell.setFocusMode(false)
      else latest.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [active, shell, latest])
}

/** Runs when the user goes to another page. A page closes its reader here. */
export function usePageLeave(onLeave: () => void): void {
  const { shell } = useAppServices()
  const { id } = useSurface()
  const latest = useLatest(onLeave)
  useEffect(
    () => (id === null ? undefined : shell.onLeave(id, () => latest.current())),
    [id, shell, latest]
  )
}

/** Focus reading hides the navigation and the list. It ends when the user leaves the page. */
export function useFocusReading(): {
  readonly focusMode: boolean
  readonly onToggleFocus: () => void
} {
  const { shell } = useAppServices()
  const { focusMode } = useObservable(shell)
  return { focusMode, onToggleFocus: () => shell.setFocusMode(!focusMode) }
}
