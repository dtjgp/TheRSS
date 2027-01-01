import { createContext, useContext } from 'react'
import { useServices } from '../app/services'
import type { TodayController } from '../today/types'
import type { DetailSubject } from './subject'

/** Set around the reader of a daily paper that is not on a report page. */
export const ReportPageContext = createContext<TodayController | null>(null)

/** What reads the open paper of a report: the reader around it, else the page of its reports. */
export function useReportPage(subject: DetailSubject): TodayController {
  const { today, weekly } = useServices()
  const own = useContext(ReportPageContext)
  return own ?? (subject.kind === 'report' && subject.edition.kind === 'weekly' ? weekly : today)
}
