import { LIBRARY_WORK_NOTES_MAX, type WorkVersion } from '../../../../../shared/library'
import { READER_NOTE_MAX_LENGTH } from '../../../../../shared/readerState'
import { clockTime } from '../clock'
import { grouped, plural, type Words } from '../language'
import type * as zh from '../zh/detail'
import { itemCopy, listCopy, readerCopy } from './common'
import { formatEnCoverage, formatEnFullDate, formatEnMonthDay } from './dates'
import { sourceName } from './sourceNames'

/** The texts of the tabs of a paper and of their menu entries. */

const retry = 'Try again'

const twoDigits = (value: number): string => String(value).padStart(2, '0')

/** The day of a time on the clock of this computer, or null for a text that is not a time. */
function localDate(time: Date): string | null {
  if (Number.isNaN(time.getTime())) return null
  return [time.getFullYear(), twoDigits(time.getMonth() + 1), twoDigits(time.getDate())].join('-')
}

/** Analyses are made on this computer, so their day is the local one, not that of the record. */
function localDay(value: string, now = new Date()): string {
  const time = new Date(value)
  const date = localDate(time)
  if (!date) return value
  return time.getFullYear() === now.getFullYear() ? formatEnMonthDay(date) : formatEnFullDate(date)
}

function localTime(value: string): string {
  const time = new Date(value)
  const date = localDate(time)
  if (!date) return value
  return `${formatEnFullDate(date)}, ${clockTime(time)}`
}

const alreadyFull = `There are already ${LIBRARY_WORK_NOTES_MAX} notes`
const moveFirst = 'Move it to the notes to restore first, then delete another note.'

export const detailCopy = {
  analysis: {
    paperName: 'Initial paper assessment',
    otherName: 'Initial relevance assessment',
    unnamed: 'Analysis',
    noSummary:
      'No abstract of this paper is saved, so it can’t be analyzed. You can look up this one ID on arXiv.',
    nothingToAnalyze: (isPaper: boolean) =>
      isPaper
        ? 'No abstract of this paper is saved, so it can’t be analyzed.'
        : 'No description of this item is saved, so it can’t be analyzed.',
    noSummaryHere: 'No abstract of this version is saved',
    showVersion: (name: string | null) => (name ? `View ${name}` : 'View another version'),
    evidence: {
      abstract: 'Based only on the abstract of the paper.',
      description: 'Based only on the description from the source.',
      either: 'Based only on the abstract or the description from the source.',
      unknown: 'Can’t verify what this is based on.'
    },
    content: (isPaper: boolean) =>
      isPaper
        ? 'Analysis: initial paper assessment (abstract only)'
        : 'Analysis: initial relevance assessment (description only)',
    runner: 'Analysis method',
    runnerOption: (name: string, reason: string) => `${name} (${reason})`,
    noRunnerYet: 'Loading the analysis methods',
    start: 'Start analysis',
    cost: (isPaper: boolean) =>
      `Sends the information about this ${isPaper ? 'paper' : 'item'} to the chosen tool, which may cost money.`,
    running:
      'Analyzing. You can leave this page; the result is saved when it’s done. It can’t be canceled now.',
    failed: 'The analysis did not finish. Try again.',
    done: (title: string) => `Analysis done: ${title}`,
    view: 'View',
    searching: 'Looking for a search record on this Mac',
    searchFailed: 'Can’t confirm right now whether this paper has a search record on this Mac.',
    ambiguous: 'Several records on this Mac match this paper, so it is not clear which one to use.',
    localRecord: (id: string, title: string) => `Uses the record on this Mac ${id}: ${title}`,
    unchecked: 'The record on this Mac is not confirmed yet, so you can’t analyze now.',
    checkingRecord: 'Checking the record on this Mac',
    notThisRecord: 'This record can’t be analyzed. You can use another version.',
    unnamedSource: 'The ID of this item can’t be confirmed, so it can’t be analyzed again.',
    libraryFailed: 'The library is not ready, so you can’t analyze now.',
    saveFirst: 'Save code, articles and similar items before you analyze them.',
    changed:
      'The analysis did not start because the content has changed. Check it, then start again.',
    notStarted: (isPaper: boolean) =>
      isPaper
        ? 'The analysis did not start because no abstract of this version is saved.'
        : 'The analysis did not start because no description of this item is saved.',
    save: listCopy.save,
    runnerUnavailable: (name: string) =>
      `${name} is not available now. Choose another one, or check it in “Settings”, “Analysis”.`,
    noRunner:
      'No analysis method is available. Set up a model service in “Settings”, “Analysis”, or install Codex or Claude Code on this Mac.',
    runnersFailed: 'Can’t load the analysis methods.',
    history: 'Analysis history',
    loadingHistory: 'Loading the analysis history',
    historyFailed: 'Can’t load the analysis history.',
    onlyProven: 'The library is not ready, so only analyses that can be verified are listed.',
    unread: 'Can’t load this analysis right now.',
    noHistory: 'No analyses yet.',
    onlyLatest: 'The ID of this item can’t be confirmed, so only the latest analysis is listed.',
    more: 'Show more',
    gone: 'This analysis no longer exists.',
    mismatch: 'The analysis that was found belongs to another item, so it is not shown.',
    loadingText: 'Loading this analysis',
    marks: {
      current: '',
      stale: 'Out of date',
      source_missing: 'Source missing',
      legacy_unavailable: 'Old format',
      checking: 'Checking',
      failed: 'Can’t check',
      gone: 'No longer exists',
      mismatch: 'Does not match'
    },
    explanations: {
      stale: 'The source has changed since this analysis. You can analyze it again.',
      source_missing: 'The source record of this analysis is no longer on this Mac.',
      legacy_unavailable:
        'This analysis uses an old format, so it is not known whether its source has changed.',
      failed: 'Can’t check whether the source of the latest analysis has changed.'
    },
    row: (name: string, version: string | null, date: string, runner: string) =>
      [name, version, date, runner].filter((part) => part !== null).join(' · '),
    provenance: itemCopy.provenance,
    provenanceNames: {
      runner: 'Made with',
      model: 'Model',
      promptVersion: 'Prompt version',
      sourceHash: 'Source checksum',
      createdAt: 'Time'
    },
    time: localTime,
    day: localDay,
    retry
  },
  info: {
    get: 'Get paper information',
    ask: 'You can look up this one ID on arXiv.',
    asking: 'Asking arXiv',
    done: 'Paper information received.',
    failures: {
      missing: 'arXiv returned no paper with this ID.',
      limited: 'arXiv refused the request for now. Try again later.',
      failed: 'Can’t get the information about this paper from arXiv. Try again later.'
    },
    kept: 'This paper already has a record on this Mac, but without an abstract. The record has not changed.',
    recorded: (version: Pick<WorkVersion, 'source' | 'obtainedAt' | 'about'>) =>
      `From ${sourceName(version.source)}${version.about ? '' : ` · ${itemCopy.obtained(version)}`}`,
    retry
  },
  update: {
    found: (time: string) => `There is a newer search result (${localDay(time)})`,
    entry: 'Update saved item from newer result',
    unchecked: 'Can’t check',
    title: 'Update saved item',
    explanation:
      'This replaces the title and the abstract of the saved item. Earlier analyses are kept and may show “Out of date”.',
    confirm: 'Update',
    cancel: 'Cancel',
    writing: 'Updating',
    done: (time: string) => `Updated to the search result of ${localDay(time)}`,
    conflict: 'Not updated. The content has changed.',
    unavailable: 'Not updated. This saved item is no longer available.',
    failed: 'Not updated. Try again.',
    unknown: 'Can’t confirm that the saved item was updated. Reload and check it.',
    reread: 'Reload',
    paused: 'Updating a saved item. Other changes can’t be saved right now.'
  },
  relations: {
    noWork: 'The ID of this item can’t be confirmed, so related items can’t be shown.',
    list: 'Related',
    kinds: {
      project: 'Project',
      paper: 'Paper',
      other: 'Item',
      daily: 'Daily report',
      weekly: 'Weekly report',
      'note-link': 'Link in note',
      tag: 'Tag'
    },
    detail: {
      dailyEdition: 'Selected in this report',
      weeklyEdition: 'Recommended in the weekly report',
      source: 'Source daily report',
      recorded: 'The record names the ID of this paper',
      sameProject: (name: string) => `Also in project ${name}`,
      project: 'In this project',
      noteProject: 'The note names this project',
      'note-link': 'The note has this link',
      tag: 'Tag in the note'
    },
    dismissed: (detail: string) => `${detail}, dismissed`,
    day: (date: string | null) => (date ? formatEnMonthDay(date) : 'Unknown date'),
    period: (start: string, end: string) => formatEnCoverage(start, end),
    open: readerCopy.open,
    openPaper: (title: string) => `Open ${title}`,
    openProject: (name: string) => `Open project ${name}`,
    openDaily: (day: string) => `Open ${day} daily report`,
    openSource: (name: string) => `Open ${name}, the original in the browser`,
    openOriginal: readerCopy.openOriginal,
    openAnyway: (name: string) => `Open original ${name}`,
    localFailed:
      'Can’t load the records on this Mac for some papers. Try again, or open the original.',
    partial:
      'The dismissed items were not fully loaded. There may be more items in the same project.',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    more: (hidden: number) =>
      plural(
        hidden,
        '1 more item in the list below',
        `${grouped(hidden)} more items in the list below`
      ),
    limit: (nodes: number) => `Shows up to ${plural(nodes, '1 item', `${grouped(nodes)} items`)}.`,
    boundary: 'These links come from the records on this Mac. They are not citations.',
    empty: {
      heading: 'Nothing related yet',
      text: 'Add the paper to a project to see the other papers of that project here.'
    },
    loadingState: 'Loading the reading records',
    stateFailed: 'Can’t load the reading records, so related projects are not shown.',
    loadingPaper: 'Loading the note of the paper',
    paperFailed: 'Can’t load this paper, so the links in its note are not shown.',
    retry
  },
  notes: {
    noWork: 'The ID of this item can’t be confirmed, so you can’t write notes.',
    field: 'Note',
    placeholder: 'Write a judgment, a question or something to verify',
    categories: 'Category',
    categoryNames: {
      method: 'Method',
      experiment: 'Experiment',
      comparison: 'Comparison',
      verify: 'To verify'
    },
    localOnly: 'Saved only on this Mac',
    save: 'Save',
    list: 'Saved notes',
    edit: 'Edit',
    remove: 'Delete',
    editField: 'Edit note',
    saveEdit: 'Save changes',
    saving: 'Saving. Keep the window open until it’s done.',
    cancel: 'Cancel',
    conflict: 'The original note has changed. Your changes are not saved yet.',
    saveAsNew: 'Save as new note',
    conflictFull: `The original note has changed. Your changes are not saved yet. ${alreadyFull}, so they can’t be saved as a new one. ${moveFirst}`,
    setAside: 'Move to notes to restore',
    restoreFull: `${alreadyFull}, so this one can’t be saved now. ${moveFirst}`,
    lost: 'Notes to restore',
    lostReasons: { undo: 'Note that was not restored', edit: 'Changes that were not saved' },
    restore: readerCopy.restore,
    discard: 'Discard',
    full: `Up to ${grouped(LIBRARY_WORK_NOTES_MAX)} notes per paper`,
    tooLong: (length: number) =>
      `${plural(length, '1 character', `${grouped(length)} characters`)}, the limit is ${grouped(READER_NOTE_MAX_LENGTH)}`,
    refused: (line: number) =>
      `Line ${line} has a character that can’t be saved, such as a page break. Delete it or type the line again.`,
    misread: (saved: string, name: string) =>
      `The text starts with “[${saved}] ”, so after saving it is shown in the category “${name}”.`,
    saveAsCategory: (name: string) => `Save in the category “${name}”`,
    loading: 'Loading the reading records',
    failed: 'Can’t load the reading records, so you can’t save now.',
    retry
  },
  reading: {
    openFirst: 'Open this paper first',
    otherRecord:
      'This record no longer exists or can’t be read, so you can’t analyze or update the saved item.',
    plainText: 'View plain text',
    dialog: 'Plain text',
    copy: 'Copy',
    copied: 'Copied',
    notCopied: 'Not copied. Try again.',
    formats: {
      auto: 'Report format: automatic',
      json: 'Report format: JSON',
      markdown: 'Report format: Markdown'
    }
  },
  plainText: {
    score: (score: number) => `Score ${score} / 10`,
    edition: (isWeekly: boolean, date: string | null) =>
      `${isWeekly ? 'Weekly report' : 'Daily report'}, ${formatEnFullDate(date)}`,
    coverage: (start: string, end: string) =>
      `Covers ${formatEnCoverage(start, end, { year: true })}`,
    source: (date: string) => `From the ${formatEnFullDate(date)} daily report`,
    reason: 'Why it was selected',
    noReason: 'This report gives no reason.',
    note: 'Full note',
    projects: 'Projects',
    noProjects: 'Not in a project yet.',
    ownNotes: 'Notes',
    noOwnNotes: 'No notes yet.',
    unknownState: 'Can’t load the reading records.'
  }
} satisfies Words<typeof zh.detailCopy>
