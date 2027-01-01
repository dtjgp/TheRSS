import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'

/**
 * How many entries of a strip fit beside the title before it. The strip is rendered with `most`
 * entries first and loses one at a time, before anything is painted, until it stays on the line.
 */
export function useFittingCount(
  stripRef: RefObject<HTMLElement | null>,
  content: string,
  most: number
): number {
  const [space, setSpace] = useState('')
  const key = `${content} ${space}`
  const [fit, setFit] = useState({ key, count: most })
  if (fit.key !== key) setFit({ key, count: most })

  useLayoutEffect(() => {
    const strip = stripRef.current
    const title = strip?.previousElementSibling
    if (!strip || !(title instanceof HTMLElement) || fit.count <= 1) return
    const wrapped = strip.offsetTop > title.offsetTop + title.offsetHeight / 2
    if (wrapped) setFit({ key: fit.key, count: fit.count - 1 })
  }, [stripRef, fit])

  // The line changes with the window and the reader, the title also when its font has loaded.
  useEffect(() => {
    const title = stripRef.current?.previousElementSibling
    const line = stripRef.current?.parentElement
    if (!(title instanceof HTMLElement) || !line) return
    const observer = new ResizeObserver(() => setSpace(`${line.clientWidth} ${title.offsetWidth}`))
    observer.observe(line)
    observer.observe(title)
    return () => observer.disconnect()
  }, [stripRef])

  return fit.count
}
