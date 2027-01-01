import { useLayoutEffect } from 'react'
import type { WorkKey } from '../../../../shared/library'
import { useObservable, useServices } from '../app/services'
import { useSurface } from '../app/surface'

/** Says for the whole page that the work could not be read, until it was read or is closed. */
export function useFailedReading(key: WorkKey | null, hasFailed: boolean): void {
  const { failedReadings } = useServices()
  const { id } = useSurface()
  // Before the next paint, so that no button of the work can still be pressed.
  useLayoutEffect(
    () => (key !== null && hasFailed ? failedReadings.add(id, key) : undefined),
    [failedReadings, id, key, hasFailed]
  )
}

/** This page has the work open and could not read it, so nothing of it can be changed here. */
export function useIsUnreadable(key: WorkKey | undefined): boolean {
  const { failedReadings } = useServices()
  const { id } = useSurface()
  useObservable(failedReadings)
  return key !== undefined && failedReadings.has(id, key)
}
