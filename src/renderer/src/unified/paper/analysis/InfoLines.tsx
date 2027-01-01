import { LinkButton } from '../../components/controls'
import { detailCopy } from '../../copy/detail'

/** In the information line of a reader: a newer result, and the end of an action of the user. */
export function InfoLines({
  found,
  text,
  onReread = null
}: {
  /** When a newer result was found. */
  readonly found: string | null
  readonly text: string | null
  /** For an end that nobody knows. */
  readonly onReread?: (() => void) | null
}) {
  return (
    <>
      {found !== null && <span>{detailCopy.update.found(found)}</span>}
      {text !== null && (
        <span className="tr-info-text" role="status">
          {text}
        </span>
      )}
      {onReread && <LinkButton onClick={onReread}>{detailCopy.update.reread}</LinkButton>}
    </>
  )
}
