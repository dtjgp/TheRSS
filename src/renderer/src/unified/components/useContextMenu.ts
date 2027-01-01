import { useCallback, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useSurface } from '../app/surface'

export interface MenuPosition {
  readonly x: number
  readonly y: number
}

/**
 * Opens a menu for the element that gets `handlers`: with the right button, with Shift+F10 or with
 * the menu key. Show `ContextMenu` inside that element while `position` is set, so that the menu
 * goes away together with its object. It also closes when its page is left.
 */
export function useContextMenu() {
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const { active } = useSurface()
  if (!active && position) setPosition(null)
  const close = useCallback(() => setPosition(null), [])
  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    setPosition({ x: event.clientX, y: event.clientY })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
    event.preventDefault()
    const box = (event.target as Element).getBoundingClientRect()
    setPosition({ x: box.left, y: box.bottom })
  }
  return { position, close, handlers: { onContextMenu, onKeyDown } }
}
