import { useMemo } from 'react'
import { workKeyOf } from '../../../../shared/library'
import type { ReportPaper } from '../../../../shared/reportReader'
import { useObservable, useServices } from '../app/services'
import type { ReportKind, TodayController, TodaySnapshot } from './types'

export interface Reports {
  readonly snapshot: TodaySnapshot
  readonly controller: TodayController
  /** Papers with saved notes; empty while that is unknown. */
  readonly annotated: ReadonlySet<string>
}

const NO_PAPERS: readonly ReportPaper[] = []

/** The daily or the weekly reports. The page frame starts and ends their controller. */
export function useReports(kind: ReportKind): Reports {
  const services = useServices()
  const controller = kind === 'weekly' ? services.weekly : services.today
  const snapshot = useObservable(controller)
  const { works } = useObservable(services.library)
  const { view } = snapshot
  const papers = view.phase === 'edition' ? view.result.papers : NO_PAPERS
  const annotated = useMemo(
    () =>
      new Set(
        papers.flatMap(({ arxivId }) => {
          const key = workKeyOf({ arxivId })
          return key && works.get(key)?.noteCount ? [arxivId] : []
        })
      ),
    [papers, works]
  )
  return { snapshot, controller, annotated }
}
