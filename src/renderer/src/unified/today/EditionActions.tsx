import { Button } from '../components/controls'
import { listCopy } from '../copy/common'
import type { TodayController, TodaySnapshot } from './types'

/**
 * The actions of a page without papers, for the daily and the weekly reports: read again, and
 * leave the format that was chosen for this edition. Without a paper there is no format menu, so
 * this is the only way back to the setting.
 */
export function EditionActions({
  snapshot,
  controller,
  reload = false
}: {
  readonly snapshot: Pick<TodaySnapshot, 'format'>
  readonly controller: Pick<TodayController, 'reloadEdition' | 'setFormat'>
  /** Offers to read the edition again, after a failure. */
  readonly reload?: boolean
}) {
  const chosen = snapshot.format !== null
  if (!reload && !chosen) return null
  return (
    <div className="tr-state-actions">
      {reload && <Button onClick={controller.reloadEdition}>{listCopy.reload}</Button>}
      {chosen && <Button onClick={() => controller.setFormat(null)}>{listCopy.resetFormat}</Button>}
    </div>
  )
}
