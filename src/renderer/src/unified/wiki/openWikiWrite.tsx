import type { UnifiedServices } from '../app/services'
import type { ItemTarget } from '../app/triage'
import { wikiCopy } from '../copy/wiki'
import { WikiDialog } from './WikiDialog'
import type { WikiWriteKind } from './wikiWrites'

/** Shows the dialog of one write. The object is fixed now, whatever the reader shows later. */
export function openWikiWrite(
  { wikiWrites, modal, openDialog }: Pick<UnifiedServices, 'wikiWrites' | 'modal' | 'openDialog'>,
  kind: WikiWriteKind,
  target: ItemTarget
): void {
  // `openDialog` would do nothing now, so nothing may be prepared either.
  if (modal.getSnapshot().locked) return
  const write = wikiWrites.begin(kind, target)
  openDialog({
    label: () => wikiCopy.title[kind],
    render: (close) => <WikiDialog write={write} onClose={close} />,
    canClose: write.canClose,
    onClose: write.close
  })
  write.start()
}
