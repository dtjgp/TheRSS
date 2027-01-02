import type { WorkKey } from '../../../../../shared/library'
import { useObservable, useServices } from '../../app/services'
import { FormulaText } from '../../components/FormulaText'
import { detailCopy } from '../../copy/detail'
import { itemCopy } from '../../copy/common'
import { useWorkRecord } from '../useWorkRecord'
import { describedVersion } from './versions'

/**
 * The text that the paper has on this computer after arXiv was asked, until it is analyzed. It says
 * what the record itself says of its source and its time, and nothing about the question.
 */
export function FetchedInfo({ workKey }: { readonly workKey: WorkKey }) {
  const isAsked = useObservable(useServices().analysis.infos).get(workKey) === 'done'
  const { record } = useWorkRecord(workKey)
  const version = isAsked ? describedVersion(record) : null
  if (!version || record?.analyses.some(({ artifact }) => artifact.itemId === version.itemId))
    return null
  return (
    <section className="tr-reading tr-paper-info" aria-label={itemCopy.record}>
      <h2 className="reader-md-h2">{version.title}</h2>
      {version.authors.length > 0 && (
        <p className="tr-secondary">{itemCopy.authors(version.authors)}</p>
      )}
      <FormulaText text={version.summary!} />
      <p className="tr-secondary">{detailCopy.info.recorded(version)}</p>
    </section>
  )
}
