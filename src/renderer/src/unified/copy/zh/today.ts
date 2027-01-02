import type { StateMessage } from '../common'

/** What the report pages say about dismissed papers. */
export const dismissedCopy = {
  edition: {
    heading: '这一期的论文都已忽略',
    text: '可在资料库的“已忽略”中恢复。'
  } satisfies StateMessage,
  /** The report has more papers, but nobody knows which ones, so they cannot be restored. */
  identified: {
    heading: '已识别的论文都已忽略',
    text: '可在资料库的“已忽略”中恢复。'
  } satisfies StateMessage,
  /** The open paper is not in the list beside it. */
  openPaper: '这篇论文已忽略。'
}

/** The numbers of the report are its facts and do not change, so this one follows them. */
export const withDismissed = (summary: string, count: number): string =>
  [summary, count > 0 ? `已忽略 ${count} 篇` : ''].filter(Boolean).join('，')
