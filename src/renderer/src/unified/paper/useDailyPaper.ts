import { useEffect, useMemo } from 'react'
import { workKeyOf } from '../../../../shared/library'
import { useObservable, useServices } from '../app/services'
import { useSurface } from '../app/surface'
import type { TodayController, TodaySnapshot } from '../today/types'

export interface DailyPaper {
  /** `failed`: the edition or its paper cannot be read, or the paper is not in it any more. */
  readonly phase: 'loading' | 'open' | 'changed' | 'failed'
  readonly controller: TodayController
  readonly snapshot: TodaySnapshot
}

const NOTHING = { subscribe: () => () => undefined, getSnapshot: () => null }

function phaseOf({ view, paper }: TodaySnapshot): DailyPaper['phase'] {
  if (view.phase === 'starting' || view.phase === 'loading') return 'loading'
  // It can stay open when its edition cannot be read again.
  if (paper.phase === 'open') return 'open'
  if (view.phase !== 'edition' || paper.phase === 'closed') return 'failed'
  return paper.phase
}

/**
 * The content that a daily report has for a paper, read like on the page of today. Null without an
 * edition. Another `attempt` reads everything again.
 */
export function useDailyPaper(
  date: string | null,
  arxivId: string | null,
  attempt: number
): DailyPaper | null {
  const { readDailyPaper, navigate } = useServices()
  const { id } = useSurface()
  const controller = useMemo(() => {
    if (date === null || arxivId === null) return null
    // Another paper of the same edition is another work, and this reader shows one work.
    const openPaper = (other: string) => {
      const key = workKeyOf({ arxivId: other })
      if (key) navigate.openWork(key)
    }
    return { ...readDailyPaper({ date, arxivId }, id), openPaper, attempt }
  }, [readDailyPaper, navigate, date, arxivId, id, attempt])
  useEffect(() => {
    controller?.start()
    return controller?.dispose
  }, [controller])
  const snapshot = useObservable<TodaySnapshot | null>(controller ?? NOTHING)
  return controller && snapshot && { phase: phaseOf(snapshot), controller, snapshot }
}
