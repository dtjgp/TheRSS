import { useEffect, useState } from 'react'
import type { DashboardItem } from '../../../../shared/api'
import type { WorkKey } from '../../../../shared/library'
import { useObservable, useServices } from '../app/services'

export type ItemRecord =
  | { readonly phase: 'checking' }
  | { readonly phase: 'failed' }
  /** `item` is null when nothing is saved under this identifier. */
  | { readonly phase: 'known'; readonly item: DashboardItem | null }

interface Answer {
  readonly itemId: string
  readonly record: ItemRecord
  /** What the application knew about the item then; anything else makes the answer old. */
  readonly basis: string
  readonly old: boolean
  /** The attempt to read this known record again that had no answer. */
  readonly failed: string | null
}

const nothingKnown = (itemId: string): Answer => ({
  itemId,
  record: { phase: 'checking' },
  basis: '',
  old: false,
  failed: null
})

/**
 * Reads the saved record of an item, which decides what its reader shows. It is read again when the
 * item was saved or removed anywhere, and when its stored content may have changed, also by another
 * process. Until the new answer the old record stays on screen, also when there is none, but `checked`
 * is false and nothing may be done with it.
 */
export function useItemRecord(
  itemId: string,
  workKey: WorkKey | null
): {
  readonly record: ItemRecord
  readonly checked: boolean
  /** The record on screen could not be read again after something had changed. */
  readonly doubtful: boolean
  readonly retry: () => void
} {
  const { api, library, triage } = useServices()
  const { works, writing, generation } = useObservable(library)
  const { changes } = useObservable(triage)
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState(() => nothingKnown(itemId))
  const answer = state.itemId === itemId ? state : nothingKnown(itemId)
  const { record } = answer
  // A mark is shown before it is stored, so the record is read when the write has ended.
  const marks = workKey && !writing.has(workKey) ? works.get(workKey)?.marks : undefined
  const [seen, setSeen] = useState({ workKey, marks, version: 0 })
  if (seen.workKey !== workKey) setSeen({ workKey, marks, version: 0 })
  else if (marks && marks !== seen.marks) {
    const isNew =
      seen.marks !== undefined &&
      (marks.saved !== seen.marks.saved || marks.dismissed !== seen.marks.dismissed)
    setSeen({ workKey, marks, version: seen.version + (isNew ? 1 : 0) })
  }
  const basis = `${seen.version} ${changes.get(itemId) ?? 0} ${generation}`
  const isOld = answer.old || answer.basis !== basis
  // An old answer stays old, also when the item gets its former state back before the next one.
  if (record.phase === 'known' && isOld && !answer.old) setState({ ...answer, old: true })
  const mine = `${attempt} ${basis}`
  useEffect(() => {
    let wanted = true
    const show = (next: ItemRecord) => {
      if (!wanted) return
      setState((last) =>
        next.phase === 'failed' && last.itemId === itemId && last.record.phase === 'known'
          ? { ...last, old: true, failed: mine }
          : { itemId, record: next, basis, old: false, failed: null }
      )
    }
    api.getLocalResearch({ kind: 'saved', itemId }).then(
      (reply) => show({ phase: 'known', item: reply?.kind === 'saved' ? reply.item : null }),
      () => show({ phase: 'failed' })
    )
    return () => {
      wanted = false
    }
  }, [api, itemId, basis, mine])
  return {
    record,
    checked: record.phase === 'known' && !isOld,
    doubtful: answer.failed === mine,
    retry: () => {
      if (record.phase !== 'known') setState(nothingKnown(itemId))
      setAttempt(attempt + 1)
    }
  }
}
