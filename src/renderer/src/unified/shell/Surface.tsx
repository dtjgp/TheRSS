import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react'
import type { SurfaceId } from '../app/navigator'
import type { SourceTicket } from '../app/readerSource'
import { useAppServices } from '../app/services'
import { SurfaceContext } from '../app/surface'

interface Kept {
  readonly ticket: SourceTicket | null
  readonly positions: readonly (readonly [Element, number])[]
}

const scrollTo = (element: Element, top: number): void => {
  element.scrollTop = top
}

/**
 * A hidden element loses its scroll position, so it is read before and set after. This is the first
 * child of its page: an effect of the page itself runs later and can choose another position.
 */
function ScrollKeeper({
  id,
  active,
  pageRef
}: {
  readonly id: SurfaceId
  readonly active: boolean
  readonly pageRef: RefObject<HTMLDivElement | null>
}) {
  const { shell, source } = useAppServices()
  const kept = useRef<Kept | null>(null)
  useEffect(
    () =>
      shell.onHide(id, () => {
        const elements = [...(pageRef.current?.querySelectorAll('.tr-scroll, textarea') ?? [])]
        kept.current = {
          ticket: source.getSnapshot().ticket,
          positions: elements.map((element) => [element, element.scrollTop] as const)
        }
      }),
    [id, pageRef, shell, source]
  )
  useLayoutEffect(() => {
    if (!active || !kept.current) return
    const { ticket, positions } = kept.current
    kept.current = null
    // The reports of another source start at the top.
    const isReport = id === 'today' || id === 'weekly'
    const isOther = isReport && ticket !== null && !source.isCurrent(ticket)
    for (const [element, top] of positions) scrollTo(element, isOther ? 0 : top)
  }, [active, id, source])
  return null
}

/** One page. It stays in the document while another one is shown, and nothing can reach it then. */
export function Surface({
  id,
  active,
  children
}: {
  readonly id: SurfaceId
  readonly active: boolean
  readonly children: ReactNode
}) {
  const pageRef = useRef<HTMLDivElement>(null)
  const surface = useMemo(() => ({ id, active }), [id, active])
  return (
    <SurfaceContext value={surface}>
      <div className="tr-surface" ref={pageRef} hidden={!active} inert={!active}>
        <ScrollKeeper id={id} active={active} pageRef={pageRef} />
        {children}
      </div>
    </SurfaceContext>
  )
}
