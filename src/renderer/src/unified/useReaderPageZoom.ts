import { useLayoutEffect, type RefObject } from 'react'

/** How long after a resize the window width may still be the previous one. */
const SETTLE_MS = 1000

/**
 * Publishes the page zoom as `--rr-page-zoom` so the layout can keep clear of the system window
 * buttons, which keep their size when the page zooms. `outerWidth` is in window points and
 * `innerWidth` in zoomed CSS pixels; the Web window has no side borders, so their ratio is the zoom.
 *
 * The two widths do not update together: `resize` can fire while `outerWidth` still holds the old
 * size, and no event follows when it catches up. So each resize is measured again on every frame
 * for a short while. The ratio, unlike `devicePixelRatio`, does not depend on the display's scale.
 */
export function useReaderPageZoom(rootRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    let frame: number | null = null
    let deadline: number | null = null
    const publish = () => {
      const style = rootRef.current?.style
      const { innerWidth, outerWidth } = window
      const zoom = innerWidth > 0 && outerWidth > 0 ? outerWidth / innerWidth : 1
      const value = zoom.toFixed(4)
      if (style && style.getPropertyValue('--rr-page-zoom') !== value)
        style.setProperty('--rr-page-zoom', value)
    }
    const settle = (now: number) => {
      publish()
      deadline ??= now + SETTLE_MS
      frame = now < deadline ? window.requestAnimationFrame(settle) : null
    }
    const onResize = () => {
      publish()
      deadline = null
      frame ??= window.requestAnimationFrame(settle)
    }
    onResize()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [rootRef])
}
