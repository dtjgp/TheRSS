import { useEffect, useState } from 'react'
import { useObservable, useServices } from '../../app/services'
import { useSurface } from '../../app/surface'

export type ReadPhase = 'loading' | 'ready' | 'failed'

/**
 * Reads something of the library for `what`, again after every change elsewhere, when the user comes
 * back to the page, and by `retry`.
 * `call` is asked for the present `what` only, and an earlier answer changes nothing. An empty
 * `what` reads nothing.
 */
export function useRead<T>(
  what: string,
  call: (isWanted: () => boolean) => Promise<T>
): {
  readonly phase: ReadPhase
  /** The newest answer for this `what`, also while it is read again. */
  readonly value: T | null
  readonly retry: () => void
} {
  const { relist, status } = useObservable(useServices().library)
  const [attempt, setAttempt] = useState(0)
  const { active } = useSurface()
  const [visit, setVisit] = useState({ active, count: 0 })
  if (visit.active !== active) setVisit({ active, count: visit.count + (active ? 1 : 0) })
  const wanted = `${attempt} ${visit.count} ${relist} ${status?.phase} ${what}`
  const [answer, setAnswer] = useState<{
    readonly wanted: string
    readonly what: string
    readonly phase: ReadPhase
    readonly value: T | null
  }>()
  useEffect(() => {
    if (what === '') return
    let isWanted = true
    call(() => isWanted).then(
      (value) => isWanted && setAnswer({ wanted, what, phase: 'ready', value }),
      () =>
        isWanted &&
        setAnswer((last) => ({
          wanted,
          what,
          phase: 'failed',
          value: last?.what === what ? last.value : null
        }))
    )
    return () => {
      isWanted = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `what` names everything that `call` uses
  }, [wanted, what])
  return {
    phase: what === '' ? 'ready' : answer?.wanted === wanted ? answer.phase : 'loading',
    value: answer?.what === what ? answer.value : null,
    retry: () => setAttempt(attempt + 1)
  }
}
