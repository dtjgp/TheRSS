import * as en from './en/common'
import { live } from './language'
import * as zh from './zh/common'

/**
 * The texts that several pages share. Every text of the interface is in `zh/` and in `en/`; the
 * modules here only join the two, so a component has no words of its own.
 */

export type PageId = 'today' | 'weekly' | 'discover' | 'library' | 'statistics' | 'settings'
export type PaperTabId = 'reading' | 'relations' | 'notes' | 'analysis'
export interface StateMessage {
  readonly heading: string
  readonly text?: string
}

export const {
  PAGE_NAMES,
  shellCopy,
  componentCopy,
  listCopy,
  filterLabel,
  editionTitle,
  dayLabel,
  fullDate,
  scanSummary,
  priorityLabel,
  paperNumber,
  shortDate,
  emptyEditionCopy,
  failureCopy,
  setupMessages,
  setupCopy,
  messageCopy,
  libraryCopy,
  libraryProblem,
  runnerCopy,
  noticeCopy,
  readStateLabel,
  TAB_NAMES,
  tabName,
  readerCopy,
  localDay,
  itemCopy,
  itemOrigin,
  itemDate,
  itemProvenance,
  wikiStatusCopy,
  readingCopy
} = live(zh, en)
