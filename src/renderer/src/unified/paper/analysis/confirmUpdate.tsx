import type { SavedSourceUpdateCandidate } from '../../../../../shared/savedSourceUpdate'
import type { UnifiedServices } from '../../app/services'
import { detailCopy } from '../../copy/detail'
import { messageCopy } from '../../copy/common'
import type { UpdateTarget } from './savedUpdates'
import { UpdateDialog } from './UpdateDialog'

/**
 * The saved text cannot come back, so the user confirms first. The object is fixed now, and
 * `isPresent` is asked once more by the confirmation: the page must still show this very record.
 */
export function confirmUpdate(
  { analysis, openDialog, notify }: Pick<UnifiedServices, 'analysis' | 'openDialog' | 'notify'>,
  target: UpdateTarget,
  candidate: SavedSourceUpdateCandidate,
  isPresent: () => boolean
): void {
  openDialog({
    label: () => detailCopy.update.title,
    render: (close) => (
      <UpdateDialog
        title={candidate.title}
        onClose={close}
        onConfirm={() => {
          close()
          if (isPresent()) void analysis.updates.write(target, candidate)
          else notify({ text: () => messageCopy.recordUnknown })
        }}
      />
    )
  })
}
