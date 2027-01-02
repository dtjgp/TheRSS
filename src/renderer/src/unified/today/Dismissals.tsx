import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import type { WorkKey } from '../../../../shared/library'
import type { ReportPaper } from '../../../../shared/reportReader'
import { ServicesContext, useAppServices, type AppServices } from '../app/services'
import { LinkButton, Notice } from '../components/controls'
import { dismissedCopy } from '../copy/today'
import { readerCopy } from '../copy/common'
import { offOf, useReportActions } from '../paper/detailActions'
import type { ReportSubject } from '../paper/subject'

/**
 * Tells a list page that the user dismissed a work on it: with a row, a menu, the reader or a menu
 * command. `onDismiss` runs when the choice is on screen and before the rows are drawn again. The
 * state alone cannot tell this: it also changes when restoring was taken back or not stored, and
 * then the reader must stay.
 */
export function Dismissals({
  onDismiss,
  children
}: {
  readonly onDismiss: (key: WorkKey) => void
  readonly children: ReactNode
}) {
  const services = useAppServices()
  const latest = useRef(onDismiss)
  useLayoutEffect(() => {
    latest.current = onDismiss
  })
  const watched = useMemo<AppServices>(() => {
    const { library } = services
    const isDismissed = (key: WorkKey) =>
      library.getSnapshot().works.get(key)?.marks.dismissed === true
    return {
      ...services,
      library: {
        ...library,
        setMark: (work, mark, value, by) => {
          const before = isDismissed(work.key)
          library.setMark(work, mark, value, by)
          if (mark === 'dismissed' && !before && isDismissed(work.key)) latest.current(work.key)
        }
      }
    }
  }, [services])
  return <ServicesContext value={watched}>{children}</ServicesContext>
}

/** The open paper is dismissed, so it is in no row: a source date can still open it. */
export function OpenDismissed({
  subject,
  paper,
  onRestore
}: {
  readonly subject: ReportSubject | null
  readonly paper: ReportPaper
  /** Runs before this button disappears. */
  readonly onRestore: () => void
}) {
  const { dismissed } = useReportActions(subject, paper)
  if (dismissed?.value !== true) return null
  return (
    <Notice>
      {dismissedCopy.openPaper}
      <LinkButton
        {...offOf(dismissed)}
        onClick={() => {
          onRestore()
          dismissed.set(false)
        }}
      >
        {readerCopy.restore}
      </LinkButton>
    </Notice>
  )
}
