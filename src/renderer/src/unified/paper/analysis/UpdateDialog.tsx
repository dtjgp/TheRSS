import { Button } from '../../components/controls'
import { useOnePress } from '../../components/onePress'
import { detailCopy } from '../../copy/detail'

const copy = detailCopy.update

/** Says what an update replaces. */
export function UpdateDialog({
  title,
  onConfirm,
  onClose
}: {
  readonly title: string
  readonly onConfirm: () => void
  readonly onClose: () => void
}) {
  const onePress = useOnePress()
  return (
    <div {...onePress}>
      <p>{title}</p>
      <p className="tr-secondary">{copy.explanation}</p>
      <div className="tr-update-actions">
        <Button onClick={onClose}>{copy.cancel}</Button>
        <Button primary onClick={onConfirm}>
          {copy.confirm}
        </Button>
      </div>
    </div>
  )
}
