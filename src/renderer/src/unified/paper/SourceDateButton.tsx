import { useServices } from '../app/services'
import { LinkButton } from '../components/controls'
import { readerCopy } from '../copy/common'

/** Opens the daily edition that a weekly paper comes from, at this paper. */
export function SourceDateButton({
  date,
  arxivId,
  disabled
}: {
  readonly date: string
  readonly arxivId: string
  /** While the weekly is read again, the date may be out of date. */
  readonly disabled: boolean
}) {
  const { navigate } = useServices()
  return (
    <LinkButton disabled={disabled} onClick={() => navigate.openSourceDaily(date, arxivId)}>
      {readerCopy.fromDaily(date)}
    </LinkButton>
  )
}
