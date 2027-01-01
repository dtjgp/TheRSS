import { useEffect } from 'react'
import type { WorkKey } from '../../../../shared/library'
import { useObservable, useServices } from '../app/services'
import type { WorkDetail } from '../app/workRecords'

const UNREAD: WorkDetail = { phase: 'loading', record: null, hasFailed: false }

/** Keeps the versions, notes and analyses of a work up to date while it is on screen. */
export function useWorkRecord(key: WorkKey | null): WorkDetail {
  const { records } = useServices()
  const known = useObservable(records)
  useEffect(() => (key ? records.follow(key) : undefined), [records, key])
  return (key && known.get(key)) || UNREAD
}
