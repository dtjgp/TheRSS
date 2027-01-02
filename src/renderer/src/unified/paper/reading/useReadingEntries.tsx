import { workKeyOf } from '../../../../../shared/library'
import { readerPapers } from '../../app/readerPapers'
import { useObservable, useServices } from '../../app/services'
import type { MenuEntry } from '../../components/Menu'
import { detailCopy } from '../../copy/detail'
import { storedNotes } from '../notes/notes'
import { useReportPage } from '../reportPage'
import type { DetailSubject } from '../subject'
import { PlainTextView } from './PlainTextView'
import { plainText } from './plainText'

const copy = detailCopy.reading
const NONE: readonly MenuEntry[] = []
const FORMATS = ['auto', 'json', 'markdown'] as const

/** Reading entries of a report paper; they need the complete reply that an open paper has. */
export function useReadingEntries(subject: DetailSubject): readonly MenuEntry[] {
  const { source, library, openDialog } = useServices()
  const page = useReportPage(subject)
  const { format } = useObservable(page)
  const { config } = useObservable(source)
  const known = useObservable(library)
  if (subject.kind !== 'report') return NONE

  const { paper, detail } = subject
  const result = detail?.result
  const waiting = result ? {} : { disabled: true, hint: copy.openFirst }
  const current = format ?? config?.settings.format ?? 'auto'
  return [
    {
      id: 'plain-text',
      icon: 'article',
      label: copy.plainText,
      ...waiting,
      onSelect: () => {
        if (!result) return
        const key = workKeyOf(paper)
        const stored = readerPapers(known).find(({ arxivId }) => key === `arxiv:${arxivId}`)
        const isKnown = key !== null && storedNotes(known, key) !== null && known.projects !== null
        const shown = { result, paper, state: isKnown ? stored : null }
        openDialog({
          label: () => copy.dialog,
          render: () => <PlainTextView text={plainText(shown)} />
        })
      }
    },
    ...FORMATS.map((entry) => ({
      id: `format-${entry}`,
      label: copy.formats[entry],
      checked: entry === current,
      ...waiting,
      onSelect: () => {
        if (entry !== current) page.setFormat(entry)
      }
    }))
  ]
}
