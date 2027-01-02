import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type MouseEvent,
  type WheelEvent
} from 'react'

type Point = Readonly<{ x: number; y: number }>

const buttonOf = (target: EventTarget | null): Element | null =>
  target instanceof Element ? target.closest('button') : null
const buttonAt = ({ x, y }: Point) => buttonOf(document.elementFromPoint?.(x, y) ?? null)
/**
 * What a press does: the text in `data-action`. The same button can do something else later, and
 * another button the same. A button without the text only does its own.
 */
const actionOf = (button: Element | null): string | Element | null =>
  button?.closest<HTMLElement>('[data-action]')?.dataset.action ?? button

export interface PointerGuard {
  /** For the element with all rows and buttons that can change their place. */
  readonly list: {
    readonly onClickCapture: (event: MouseEvent) => void
    readonly onWheelCapture: (event: WheelEvent) => void
    readonly onScrollCapture: () => void
  }
  /** The keys have selected the row with this element identifier. Call it before the render. */
  readonly chose: (id: string) => void
}

/**
 * The list changes without the user, so something else can come below a mouse that does not move. A
 * press does only what the user has pointed at: by a movement, by scrolling the list, or by
 * selecting the row below the mouse with the keys. That is over with the question: with other words,
 * another scope, or a closed list, for which it is null. A press of the keyboard is not concerned.
 */
export function usePointerGuard(question: string | null): PointerGuard {
  const point = useRef<Point | null>(null)
  const aimed = useRef<string | Element | null>(null)
  /** The next scrolling comes from the user, and not from a new selection or new rows. */
  const isScrolling = useRef(false)
  const chosen = useRef<string | null>(null)
  const last = useRef(question)

  useEffect(() => {
    const onMove = ({ target, clientX: x, clientY: y }: PointerEvent) => {
      point.current = { x, y }
      aimed.current = actionOf(buttonOf(target))
    }
    document.addEventListener('pointermove', onMove, true)
    return () => document.removeEventListener('pointermove', onMove, true)
  }, [])
  // The rows have brought the selected one into view before this.
  useLayoutEffect(() => {
    isScrolling.current = false
    if (last.current !== question) aimed.current = null
    last.current = question
    const id = chosen.current
    chosen.current = null
    const button = id !== null && point.current ? buttonAt(point.current) : null
    if (button?.id === id) aimed.current = actionOf(button)
  })

  return useMemo(
    () => ({
      list: {
        onClickCapture: (event) => {
          // The keyboard and assistive tools press without a mouse, and then nothing is counted.
          if (event.detail === 0) return
          const action = actionOf(buttonOf(event.target))
          if (action === null || action === aimed.current) return
          event.preventDefault()
          event.stopPropagation()
        },
        onWheelCapture: ({ clientX: x, clientY: y }) => {
          point.current = { x, y }
          isScrolling.current = true
        },
        onScrollCapture: () => {
          if (isScrolling.current && point.current)
            aimed.current = actionOf(buttonAt(point.current))
        }
      },
      chose: (id) => {
        chosen.current = id
      }
    }),
    []
  )
}
