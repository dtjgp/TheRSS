import { useEffect, useMemo, useRef } from 'react'
import { useIsPaused, useObservable, useServices } from '../app/services'
import { itemKind, subjectWork, type ItemSubject } from '../paper/subject'

/**
 * A paper becomes read once each time it is opened here, so the user can mark it as unread again.
 * It waits until the marks are known, the library takes writes, and the tab “reading” shows the content, which `readingId`
 * says. The discover page and the page of one record share it.
 */
export function useOpenedPaper(
  open: Pick<ItemSubject, 'item' | 'sessionId' | 'workKey'> | null,
  readingId: string | null,
  active: boolean
): void {
  const { library } = useServices()
  const { status, works } = useObservable(library)
  const isPaused = useIsPaused()
  const opening = useRef<{ readonly id: string | null; readonly isTried: boolean }>({
    id: null,
    isTried: false
  })
  const openId = open?.item.id ?? null
  const work = useMemo(
    () =>
      open && itemKind(open.item) === 'paper'
        ? subjectWork({
            ...{ kind: 'item', item: open.item, sessionId: open.sessionId },
            workKey: open.workKey ?? null
          })
        : null,
    [open]
  )
  const canSet = !isPaused && work !== null && status?.phase === 'ready' && works.has(work.key)
  const isReading = openId !== null && readingId === openId
  useEffect(() => {
    // Every other result ends the opening, also one that cannot become read.
    if (opening.current.id !== openId) opening.current = { id: openId, isTried: false }
    if (!active || !isReading || !work || !canSet || opening.current.isTried) return
    opening.current = { id: openId, isTried: true }
    library.setMark(work, 'read', true, 'opening')
  }, [active, isReading, openId, work, canSet, library])
}
