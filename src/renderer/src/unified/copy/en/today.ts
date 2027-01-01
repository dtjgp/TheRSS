import { grouped, type Words } from '../language'
import type * as zh from '../zh/today'

const text = 'You can restore them in “Dismissed” in the library.'

/** What the report pages say about dismissed papers. */
export const dismissedCopy = {
  edition: { heading: 'All papers of this report are dismissed', text },
  identified: { heading: 'All identified papers are dismissed', text },
  openPaper: 'This paper is dismissed.'
} satisfies Words<typeof zh.dismissedCopy>

export const withDismissed = (summary: string, count: number): string =>
  [summary, count > 0 ? `${grouped(count)} dismissed` : ''].filter(Boolean).join(', ')
