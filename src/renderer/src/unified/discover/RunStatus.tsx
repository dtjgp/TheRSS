import { discoverCopy } from '../copy/discover'
import type { DiscoverRun } from './types'

/** Sources are counted only after a whole group has answered; a plan has no measured progress. */
export function RunStatus({ run }: { readonly run: DiscoverRun }) {
  const total = run.sources.length
  const isPlanning = run.phase === 'planning'
  const text = isPlanning ? discoverCopy.planning : discoverCopy.searching(run.completed, total)
  return (
    <div className="tr-loading">
      <div
        className={isPlanning ? 'tr-progress' : 'tr-run-progress'}
        role="progressbar"
        aria-label={discoverCopy.progress}
        {...(isPlanning
          ? {}
          : { 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': run.completed })}
      >
        {!isPlanning && <span style={{ width: `${(run.completed / total) * 100}%` }} />}
      </div>
      <p role="status">{text}</p>
    </div>
  )
}
