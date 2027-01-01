import type { DiscoveryItemKind, DiscoverySource } from '../../../../../shared/discovery'
import {
  LIBRARY_WORK_NOTES_MAX,
  LIBRARY_WORK_PROJECTS_MAX,
  type LibraryStatus,
  type OldDataFault,
  type ReportEdition,
  type WorkVersion
} from '../../../../../shared/library'
import type { LlmWikiLibraryStatus } from '../../../../../shared/llmWikiLibrary'
import {
  READER_NOTE_MAX_LENGTH,
  READER_PROJECT_MAX_LENGTH,
  type ReaderSettings
} from '../../../../../shared/readerState'
import type {
  ReportNote,
  ReportPaper,
  ReportReaderResult
} from '../../../../../shared/reportReader'
import { hasPublicationMonthOnly } from '../../../../../shared/sourceDate'
import type { PaperReadingCopy } from '../../../reading/readingCopy'
import type { PaperFilter } from '../../today/paperList'
import type { EditionFailure } from '../../today/types'
import { clockTime } from '../clock'
import type { PaperTabId, StateMessage } from '../common'
import { grouped, plural, type Words } from '../language'
import type * as zh from '../zh/common'
import { formatEnFullDate, formatEnMonth, formatEnMonthDay, formatEnTimestamp } from './dates'
import { sourceName } from './sourceNames'

/** The English texts that several pages share. */

export const PAGE_NAMES = {
  today: 'Today',
  weekly: 'Weekly',
  discover: 'Discover',
  library: 'Library',
  statistics: 'Statistics',
  settings: 'Settings'
} satisfies Words<typeof zh.PAGE_NAMES>

export const shellCopy = {
  brand: 'TheRSS',
  navigation: 'Main navigation',
  toggleNavigation: 'Show or hide navigation',
  projects: 'Projects',
  todayWithUnread: (count: number) =>
    `${PAGE_NAMES.today}, ${grouped(count)} unread in the latest report`,
  unreadCount: grouped,
  closeMessage: 'Close',
  back: 'Back',
  backToWeekly: 'Back to Weekly',
  trial:
    'Trial: papers, searches, analyses and the knowledge base are simulated. Nothing uses the network.',
  testPackage: 'Test version: uses its own data and does not affect the installed TheRSS.'
} satisfies Words<typeof zh.shellCopy>

export const componentCopy = {
  closeDialog: 'Close dialog'
} satisfies Words<typeof zh.componentCopy>

const reload = 'Reload'
const retry = 'Try again'

export const listCopy = {
  region: 'Paper list',
  papers: 'Papers',
  chooseDate: 'Choose a date',
  moreDates: 'More dates',
  filters: 'Filters',
  loading: 'Loading the daily report',
  fullReport: 'View full report',
  reload,
  resetFormat: 'Use automatic format',
  retry,
  partial: 'This scan did not finish. Some results may be missing.',
  stateFailed: 'Can’t load what you saved and read',
  hasNotes: 'Has notes',
  save: 'Save',
  unsave: 'Remove from saved',
  queue: 'Add to Read later',
  unqueue: 'Remove from Read later',
  noMatch: 'No papers match the filter',
  showAll: 'Show all'
} satisfies Words<typeof zh.listCopy>

const PRIORITY_LABELS: Readonly<Record<ReportPaper['priority'], string>> = {
  direct: 'Direct',
  adjacent: 'Adjacent',
  weak: 'Weak',
  unclassified: 'Unclassified'
}

const FILTER_NAMES: Readonly<Record<PaperFilter, string>> = {
  all: 'All',
  direct: PRIORITY_LABELS.direct,
  adjacent: PRIORITY_LABELS.adjacent,
  unread: 'Unread'
}

export const filterLabel = (filter: PaperFilter, count: number | null): string =>
  count === null ? FILTER_NAMES[filter] : `${FILTER_NAMES[filter]} ${grouped(count)}`

export function editionTitle(date: string | null, newest: string | undefined): string {
  if (!date) return PAGE_NAMES.today
  const sameYear = !newest || newest.slice(0, 4) === date.slice(0, 4)
  return sameYear ? formatEnMonthDay(date) : formatEnFullDate(date)
}

export const dayLabel = (date: string, active: string): string =>
  date.slice(0, 7) === active.slice(0, 7) ? String(Number(date.slice(8))) : formatEnMonthDay(date)

export const fullDate = (date: string): string => formatEnFullDate(date)

const paperCount = (count: number): string => plural(count, '1 paper', `${grouped(count)} papers`)

/** An unknown number is left out and never written as 0. */
export function scanSummary({
  scanned,
  selected
}: Pick<ReportReaderResult, 'scanned' | 'selected'>): string {
  if (scanned === null) return selected === null ? '' : `${paperCount(selected)} selected`
  return `${paperCount(scanned)} scanned${selected === null ? '' : `, ${grouped(selected)} selected`}`
}

export const priorityLabel = (priority: ReportPaper['priority']): string =>
  PRIORITY_LABELS[priority]

export const paperNumber = (arxivId: string): string => `arXiv ${arxivId}`

export const shortDate = (date: string): string => formatEnMonthDay(date)

const otherPapers = 'This does not mean that there are no relevant papers.'

export const emptyEditionCopy = {
  'no-results': {
    heading: 'No papers were selected on this day',
    text: 'The scan finished, but no paper met the criteria.'
  },
  'no-source': { heading: 'No paper announcements were retrieved for this day', text: otherPapers }
} satisfies Words<typeof zh.emptyEditionCopy>

const requestedFormat = (format: 'json' | 'markdown'): string =>
  format === 'json' ? 'JSON' : 'Markdown'

function emptyFolderCopy(
  format: ReaderSettings['format'],
  directories: readonly string[]
): StateMessage {
  if (format === 'auto') {
    return {
      heading: 'No daily reports found',
      ...(directories.length > 0 ? { text: `Looked in: ${directories.join(', ')}` } : {})
    }
  }
  const name = requestedFormat(format)
  return {
    heading: `No daily reports in ${name} format`,
    text: `The settings read only ${name}, but the folder may have daily reports in another format. You can change this in “Settings”, “Reading”.`
  }
}

export function failureCopy(
  code: EditionFailure,
  format: ReaderSettings['format'],
  directories: readonly string[],
  chosen = false
): StateMessage {
  if (chosen && format !== 'auto' && (code === 'empty' || code === 'missing')) {
    const { heading } = failureCopy(code, format, directories)
    const name = requestedFormat(format)
    return {
      heading,
      text: `Only ${name} is read for this report now, but the folder may have it in another format.`
    }
  }
  switch (code) {
    case 'invalid':
      return {
        heading: 'Can’t read the file',
        text: 'The file exists, but it is incomplete or in the wrong format. The original file has not changed.'
      }
    case 'missing':
      return { heading: 'This daily report was not found' }
    case 'empty':
      return emptyFolderCopy(format, directories)
    case 'unavailable':
      return { heading: 'Can’t read this daily report right now' }
    case 'interrupted':
      return { heading: 'The source of the daily reports has changed' }
    case 'request-failed':
      return { heading: 'Can’t load the report' }
  }
}

const chooseFolder = {
  heading: 'Choose a report folder',
  text: 'TheRSS only reads the folder you choose and does not change its files. No reports are read before you choose.'
}

export const setupMessages = {
  unconfigured: chooseFolder,
  environment: chooseFolder,
  unavailable: {
    heading: 'The report folder is not available',
    text: 'The folder may be moved, renamed or disconnected. What you saved and read is not deleted.'
  },
  replaced: {
    heading: 'The report folder was replaced',
    text: 'Another folder is in its place now. It is read only after you confirm it.'
  },
  'daily-off': { heading: 'The daily report is off' },
  'weekly-off': { heading: 'The weekly report is off' },
  'config-error': { heading: 'Can’t load the reading settings' }
} satisfies Words<typeof zh.setupMessages>

export const setupCopy = {
  starting: 'Loading the reading settings',
  choose: 'Choose folder',
  chooseOther: 'Choose another folder',
  useEnvironment: 'Use this folder',
  confirm: 'Use the current folder',
  recheck: 'Check again',
  enableDaily: 'Turn on daily report',
  enableWeekly: 'Turn on weekly report',
  retry,
  notSaved: 'Not saved. Try again.'
} satisfies Words<typeof zh.setupCopy>

export const messageCopy = {
  undo: 'Undo',
  notSaved: 'Not saved. Try again.',
  recordUnknown: 'Can’t confirm the record on this Mac. Try again.',
  undoExpired: 'The source has changed, so this can’t be undone.',
  undone: (done: string) => `Undone: ${done}`,
  undoBusy: 'This item is still being processed. Wait a moment.',
  keyUnreadable:
    'Can’t read the saved key. Allow access when the system asks, or enter the key again in the settings.'
} satisfies Words<typeof zh.messageCopy>

export const libraryCopy = {
  marks: {
    saved: { on: 'Saved', off: 'Removed from saved' },
    queued: { on: 'Added to Read later', off: 'Removed from Read later' },
    read: { on: 'Marked as read', off: 'Marked as unread' },
    dismissed: { on: 'Dismissed. You can restore it in the library.', off: 'Restored' }
  },
  unknownMarks: {
    saved: 'Not known whether it is saved',
    queued: 'Not known whether it is in Read later',
    read: 'Not known whether it is read',
    dismissed: 'Not known whether it is dismissed'
  },
  unknownWork: 'Not matched to the library yet, so it can’t be changed',
  member: (project: string, joined: boolean) =>
    joined ? `Added to ${project}` : `Removed from ${project}`,
  projectCreated: (name: string) => `Project ${name} created`,
  projectRenamed: (name: string) => `Project renamed to ${name}`,
  projectDeleted: (name: string) => `Project ${name} deleted. Its papers were kept.`,
  noteSaved: 'Saved',
  noteRemoved: 'Note deleted',
  undoable: {
    dismissed: 'Dismissed',
    noteEdited: 'Note edited',
    projectDeleted: (name: string) => `Project ${name} deleted`
  },
  notReady: 'The library is not ready',
  opening: 'Preparing the library',
  unread: 'Can’t load the library',
  untouched: 'Your original data has not changed.',
  retry,
  skipped: (count: number) =>
    plural(
      count,
      '1 old record could not be read and was left out.',
      `${grouped(count)} old records could not be read and were left out.`
    ),
  paused: 'You can’t save papers, change marks or write notes right now.',
  notSaved: 'Not saved. Try again.',
  unknown: 'Can’t confirm that this was saved. Reload to check.',
  unknownAddition: 'Can’t confirm that this was saved. Saving again does not create a duplicate.',
  deletedLater: 'Saved, but deleted afterward.',
  changedLater: 'Saved, but changed again afterward.',
  undoStale: 'Not undone. There are newer changes.',
  undoFailed: 'Not undone. Try again.',
  undoLost: 'Not undone.',
  refused: {
    dismissed: 'This paper is dismissed. Restore it before you change it.',
    duplicate: 'A project with this name already exists',
    conflict: 'Not saved. The content has changed.',
    missingProject: 'The project no longer exists.',
    missingReport: 'Not saved. This report has changed or can’t be read.',
    missingWork: 'Not saved. This record no longer exists or can’t be read.',
    missingNoteWork:
      'Not saved. Your text is kept. Reload and check the record. If the ID belongs to another paper now, the note still can’t be saved.',
    noteLimit: `Up to ${LIBRARY_WORK_NOTES_MAX} notes per paper.`,
    noteLength: `Up to ${grouped(READER_NOTE_MAX_LENGTH)} characters per note`,
    projectLimit: `A paper can be in up to ${LIBRARY_WORK_PROJECTS_MAX} projects`,
    nameLimit: `Project names can have up to ${READER_PROJECT_MAX_LENGTH} characters`
  }
} satisfies Words<typeof zh.libraryCopy>

const OLD_DATA_NAMES: Readonly<Record<OldDataFault['category'], string>> = {
  'reader-json': 'format of the reading records',
  'reader-values': 'projects, notes or IDs in the reading records',
  'reader-scope': 'identity of the report folder',
  'reader-time': 'times in the reading records',
  'reader-limit': 'number of records of one report folder',
  'item-time': 'times when items were saved or dismissed',
  'item-id': 'item IDs'
}

const notPrepared = 'The library could not be prepared.'

export function libraryProblem({
  problem,
  fault
}: Extract<LibraryStatus, { phase: 'failed' }>): string {
  switch (problem) {
    case 'busy':
      return 'Another TheRSS is using the database. Close it, or try again later.'
    case 'backup':
      return 'The backup did not finish, so the library was not prepared. Check the disk space.'
    case 'old-data':
      return fault
        ? `Can’t read ${plural(fault.count, '1 value', `${grouped(fault.count)} values`)} in the old records: ${OLD_DATA_NAMES[fault.category]}.`
        : notPrepared
    case 'counts':
      return 'The numbers did not match the original data, so everything was rolled back.'
    case 'newer':
      return 'The library was created by a newer version of TheRSS. This version can’t open it.'
    case 'other':
      return notPrepared
  }
}

export const runnerCopy = {
  names: { 'model-provider': 'Model service', codex: 'Local Codex', claude: 'Local Claude Code' },
  provider: (name: string, model: string) => `Uses your service: ${name}, ${model}`,
  agent: 'Runs on this Mac. The content goes to the service that the tool uses.',
  noProvider: 'No model service set up',
  noAgent: 'Not installed on this Mac'
} satisfies Words<typeof zh.runnerCopy>

export const noticeCopy = {
  'paper-gone': 'This paper is no longer in this report'
} satisfies Words<typeof zh.noticeCopy>

export const readStateLabel = (read: boolean | null): string =>
  read === null ? '' : `, ${read ? 'read' : 'unread'}`

export const TAB_NAMES = {
  reading: 'Reading',
  relations: 'Related',
  notes: 'Notes',
  analysis: 'Analysis'
} satisfies Words<typeof zh.TAB_NAMES>

export const tabName = (tab: PaperTabId, noteCount: number | null): string =>
  tab === 'notes' && noteCount ? `${TAB_NAMES.notes} ${grouped(noteCount)}` : TAB_NAMES[tab]

export const readerCopy = {
  paperRegion: 'Paper details',
  reportRegion: 'Full report',
  tabs: 'Paper content',
  close: 'Close',
  previous: 'Previous paper',
  next: 'Next paper',
  open: 'Open',
  openOriginal: 'Open original',
  rowMenu: 'Paper actions',
  dismiss: 'Not interested',
  restore: 'Restore',
  dismissed: 'Dismissed',
  restoreFirst: 'Restore it before you change it',
  joinProject: 'Add to project',
  joinProjectEntry: 'Add to project…',
  fromDaily: (date: string) => `From the ${formatEnMonthDay(date)} daily report`,
  focus: 'Focus mode',
  leaveFocus: 'Exit focus mode',
  more: 'More',
  markRead: 'Mark as read',
  markUnread: 'Mark as unread',
  copyNumber: 'Copy paper ID',
  numberCopied: 'Paper ID copied',
  numberNotCopied: 'Not copied. Try again.',
  contents: 'Contents',
  loadingPaper: 'Loading the paper',
  changedHeading: 'This daily report was updated',
  weeklyChangedHeading: 'This weekly report was updated',
  paperFailed: 'Can’t load this paper',
  outdated:
    'This report could not be loaded again, so you can’t change marks or save new notes right now.',
  reload,
  retry,
  reportTitle: (date: string) => `Full report, ${formatEnMonthDay(date)}`,
  noReportBody: 'This report has no full text. The paper list comes from the structured data file.'
} satisfies Words<typeof zh.readerCopy>

const two = (value: number): string => String(value).padStart(2, '0')

/** Searches, analyses and saved versions are made on this computer, so their day is the local one. */
export function localDay(time: string, now = new Date()): string {
  const date = new Date(time)
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
  return date.getFullYear() === now.getFullYear() ? formatEnMonthDay(day) : formatEnFullDate(day)
}

const localTime = (time: string): string => `${localDay(time)}, ${clockTime(new Date(time))}`

export const itemCopy = {
  abstractOnly: 'This is the abstract from the source, not the full text.',
  summaryOnly: 'This is the description from the source.',
  noSummary: 'The source gives no text.',
  reasons: 'Why it matches',
  provenance: 'Source details',
  savedVersion: 'You see the version in your saved items',
  unknownTitle: 'Untitled',
  dailyOutdated: 'This daily report could not be loaded again. You see the earlier content.',
  dailyFailed: 'Can’t read the daily report. You see the abstract saved on this Mac.',
  dailyFailedAlone: 'Can’t load the daily report',
  recordFailed: 'Can’t load the record',
  record: 'Record on this Mac',
  noContent: 'No abstract of this paper is saved on this Mac.',
  noItemContent: 'No content of this item is saved on this Mac.',
  titleFrom: ({ report, date }: ReportEdition) =>
    `Title from the ${formatEnMonthDay(date)} ${report === 'daily' ? 'daily' : 'weekly'} report`,
  obtained: ({ obtainedAt, about }: Pick<WorkVersion, 'obtainedAt' | 'about'>) =>
    about ? `Retrieved around ${localDay(obtainedAt)}` : `Retrieved ${localTime(obtainedAt)}`,
  daily: 'Daily report',
  noVersion: 'No version given',
  shownVersion: (name: string) => `${/^v/u.test(name) ? 'Version ' : ''}${name}, also available:`,
  authors: (names: readonly string[]) => names.join(', '),
  recordUnknown:
    'Can’t confirm the record on this Mac, so you can’t save or analyze this right now.',
  mayHaveChanged: 'The content may have changed',
  retry
} satisfies Words<typeof zh.itemCopy>

/** They follow the name of a source, so they are no beginning of a line. */
const KIND_NAMES: Readonly<Record<DiscoveryItemKind, string>> = {
  paper: 'paper',
  repository: 'repository',
  article: 'article',
  model: 'model',
  dataset: 'dataset',
  post: 'post'
}

export const itemOrigin = (
  item: { readonly source: DiscoverySource },
  kind: DiscoveryItemKind,
  arxivId: string | null
): string => (arxivId ? paperNumber(arxivId) : `${sourceName(item.source)} ${KIND_NAMES[kind]}`)

type DatedItem = Parameters<typeof hasPublicationMonthOnly>[0]

/** Items carry a time; the reader names the day that the source wrote. */
const dayOf = (time: string): string => time.slice(0, 10)

export function itemDate(item: DatedItem, now = new Date()): string {
  const day = dayOf(item.publishedAt)
  if (hasPublicationMonthOnly(item)) return formatEnMonth(day)
  return day.startsWith(`${now.getFullYear()}-`) ? formatEnMonthDay(day) : formatEnFullDate(day)
}

export function itemProvenance(
  item: DatedItem & {
    readonly source: DiscoverySource
    readonly url: string
    readonly updatedAt?: string
  },
  externalId: string | null
): readonly { readonly name: string; readonly value: string }[] {
  return [
    ['Source', sourceName(item.source)],
    ['ID', externalId],
    ['Address', item.url],
    [
      'Published',
      hasPublicationMonthOnly(item)
        ? `${formatEnMonth(dayOf(item.publishedAt))}, the source gives only the month`
        : formatEnFullDate(dayOf(item.publishedAt))
    ],
    ['Updated', item.updatedAt ? formatEnFullDate(dayOf(item.updatedAt)) : null]
  ].flatMap(([name, value]) => (name && value ? [{ name, value }] : []))
}

const WIKI_UNAVAILABLE = 'Can’t read the knowledge base'

export const wikiStatusCopy = {
  checking: 'Checking',
  checkingDetail: 'Checking the knowledge base',
  unavailable: WIKI_UNAVAILABLE,
  unselected: 'No knowledge base chosen',
  recheck: 'Check again',
  list: ({ status, notePath }: LlmWikiLibraryStatus): string =>
    ({
      recorded: notePath ? 'In knowledge base' : 'In knowledge base, no note',
      'note-missing': 'Note missing',
      ambiguous: 'Duplicate records',
      'not-found': '',
      unavailable: WIKI_UNAVAILABLE
    })[status],
  detail: ({ status, notePath }: LlmWikiLibraryStatus): string =>
    ({
      recorded: notePath
        ? 'In the knowledge base'
        : 'In the knowledge base, but only as a record without a note',
      'note-missing': 'The knowledge base has a record, but its note file no longer exists',
      ambiguous: 'Several records in the knowledge base match this paper',
      'not-found': 'Not in the knowledge base',
      unavailable: WIKI_UNAVAILABLE
    })[status]
} satisfies Words<typeof zh.wikiStatusCopy>

const missingNote = 'This paper has no note on this Mac yet.'
const uncertainNote = 'A note was found, but it may not belong to this paper, so it is not shown.'

const NOTE_MESSAGES: Readonly<Record<Exclude<ReportNote['status'], 'available'>, string>> = {
  missing: missingNote,
  mismatch: uncertainNote,
  ambiguous: uncertainNote,
  unavailable: 'Can’t read the note right now.',
  disabled: 'Linked notes are off.'
}

const formatName = (format: ReportReaderResult['format']): string | null =>
  format === 'json-v1' ? 'JSON' : format === 'markdown' ? 'Markdown' : null

export const readingCopy: PaperReadingCopy = {
  summary: 'At a glance',
  noSummary: 'This report has no summary of the paper.',
  noteRegion: 'Full note',
  missingNote: (note) => ({
    message: !note || note.status === 'available' ? missingNote : NOTE_MESSAGES[note.status]
  }),
  provenance: 'Source details',
  provenanceCells: ({ result, paper, note }) =>
    [
      ['arXiv ID', paper.arxivId],
      [
        result.kind === 'weekly' ? 'Date of the weekly report' : 'Date of the daily report',
        result.date ? formatEnFullDate(result.date) : null
      ],
      ['File format', formatName(result.format)],
      ['Score', paper.score === null ? null : `${paper.score} / 10`],
      ['Time of the scan', result.executedAt ? formatEnTimestamp(result.executedAt) : null],
      ['Level of the note', note?.status === 'available' ? note.level : null]
    ].flatMap(([name, value]) => (name && value ? [{ name, value }] : [])),
  markdown: {
    documentLimit: 'The document is too long',
    documentLimitDetail: (maxLines) =>
      `The document has more than ${plural(maxLines, '1 line', `${maxLines} lines`)}. The full original text is shown below.`,
    tableLiteral: 'The table is shown as original text',
    tableRagged: 'The rows have different numbers of columns. All of their content is shown below.',
    tableTooLarge: (maxCells) =>
      `The table has more than ${plural(maxCells, '1 cell', `${maxCells} cells`)}. All of its content is shown below.`
  }
}
