import { useCallback, useEffect, useRef, useState } from 'react'
import type { Statistics, StatisticsQuery } from '../../../../shared/unifiedSettings'
import { useServices } from '../app/services'

export type StatisticsRange = StatisticsQuery['days']
interface State {
  /** The chosen range. While it is read, the numbers are still those of the last one. */
  readonly days: StatisticsRange
  readonly phase: 'loading' | 'ready' | 'failed'
  /** Null until the first read succeeded. */
  readonly statistics: Statistics | null
}
const FIRST: State = { days: 7, phase: 'loading', statistics: null }

/** Reads when the page opens and when another range is chosen, one range at a time. */
export function useStatistics() {
  const { unified } = useServices()
  const [state, setState] = useState(FIRST)
  /** Only the reply to the last request counts, and none after the page has gone. */
  const request = useRef(0)

  const load = useCallback(
    async (days: StatisticsRange, last: StatisticsRange) => {
      const mine = ++request.current
      const reply = await unified.getStatistics({ days })
      if (mine !== request.current) return
      setState(({ statistics }) =>
        reply.status === 'ready'
          ? { days, phase: 'ready', statistics: reply.statistics }
          : { days: last, phase: 'failed', statistics }
      )
    },
    [unified]
  )
  useEffect(() => {
    void load(FIRST.days, FIRST.days)
    return () => void (request.current += 1)
  }, [load])

  const choose = (days: StatisticsRange) => {
    if (state.phase === 'loading') return
    setState({ ...state, days, phase: 'loading' })
    void load(days, state.days)
  }
  return { ...state, choose }
}
