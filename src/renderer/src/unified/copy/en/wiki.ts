import { localDateKey } from '../../../../../shared/date'
import type { WikiMatch } from '../../app/wikiStatus'
import type { WikiReceipt, WikiWriteKind } from '../../wiki/wikiWrites'
import { clockTime } from '../clock'
import { grouped, plural, type Words } from '../language'
import type * as zh from '../zh/wiki'
import { messageCopy, wikiStatusCopy } from './common'
import { formatEnMonthDay } from './dates'

/** The texts of the knowledge base dialogs and of sharing. */
export const wikiCopy = {
  // The entries of the menus.
  openInObsidian: 'Open in Obsidian',
  share: 'Share…',
  promote: 'Add to knowledge base…',
  capture: 'Capture to Inbox…',
  openPaperFirst: 'Open this paper first',
  obsidianOff: 'Opening in Obsidian is off. Turn it on in “Settings”, “Integrations”.',
  noWrites: 'The test package does not write to the knowledge base',
  nothingToOpen: 'There is no note or report file to open',
  notChecked: 'The record on this Mac is not confirmed yet',
  localPaper: {
    none: 'No search record on this Mac',
    pending: 'Looking for the record',
    ambiguous: 'Can’t tell which record on this Mac it is',
    failed: 'Can’t confirm the record on this Mac'
  },
  obsidianFailed: 'Obsidian did not open. Try again.',
  shareFailed: 'The share menu did not open. Try again.',

  // The dialog.
  title: {
    promotion: 'Add to knowledge base',
    inbox: 'Capture to Inbox'
  },
  reading: 'Loading the last result',
  lastResult: 'Last result',
  lastFailed: 'Can’t load the last result. Check the knowledge base before you write again.',
  checkFirst: 'The last result is not confirmed. Check the knowledge base before you write.',
  cost: 'Preparing the preview downloads the full text and runs Codex on this Mac, which may cost money. This step does not write to the knowledge base.',
  ending: 'Ending the last preparation',
  preparing: 'Preparing the preview',
  prepare: 'Prepare preview',
  prepareNew: 'Prepare new preview',
  prepareAgain: 'Prepare preview again',
  retry: 'Try again',
  notPrepared: 'The preview is not ready',
  reasons: {
    busy: messageCopy.undoBusy,
    unknown: messageCopy.recordUnknown,
    failed: 'Nothing was written to the knowledge base. Try again.',
    changed:
      'The record of this item on this Mac has changed. Nothing was written to the knowledge base. Close this, open it again and check the item before you prepare a preview.'
  },
  previewHeading: 'What will be written to the knowledge base',
  blockedHeading: 'Can’t write now',
  expired: 'The preview has expired and can’t be written.',
  cancel: 'Cancel',
  close: 'Close',
  confirm: { promotion: 'Add to knowledge base…', inbox: 'Capture to Inbox…' },
  writing: 'Confirm in the system dialog. You can’t close this until the write is done.',
  canceled: 'Canceled. Nothing was written to the knowledge base.',

  // The preview.
  destination: 'Destination',
  destinations: {
    promotion: 'Knowledge base',
    inbox: 'Inbox of the knowledge base'
  },
  level: 'Level',
  rationale: 'Reason for the choice',
  pdf: 'PDF',
  pdfSize: (pages: number, bytes: number) =>
    `${plural(pages, '1 page', `${grouped(pages)} pages`)}, ${fileSize(bytes)}`,
  source: 'Source',
  kind: 'Type',
  address: 'Address',
  intendedPaths: 'Paths to create or change',
  evidence: 'Evidence',
  expiresAt: 'Expires',
  technical: 'Technical details',
  sourceHash: 'Source checksum',
  contractHash: 'Rules checksum',
  pdfHash: 'PDF checksum',
  previewId: 'Preview ID',

  // The result.
  noAnswer:
    'There was no reply, so it is not known whether files were written. Check the knowledge base first.',
  rechecking: 'Checking again',
  recheckUnchanged: 'Still no reply. You can also close this and open it again.',
  previewPaths: 'Paths in the preview',
  createdPaths: 'Created',
  updatedPaths: 'Changed',
  noPaths:
    'The receipt lists no files, so it is not known what was written. Check the knowledge base first.',
  audit: 'Audit record',
  why: 'Reason',
  receiptId: 'Receipt ID',
  completedAt: 'Completed',
  status: 'In the knowledge base'
} satisfies Words<typeof zh.wikiCopy>

export const itemKindNames = {
  paper: 'Paper',
  repository: 'Repository',
  article: 'Article',
  model: 'Model',
  dataset: 'Dataset',
  post: 'Post'
} satisfies Words<typeof zh.itemKindNames>

function fileSize(bytes: number): string {
  if (bytes < 1_000) return plural(bytes, '1 byte', `${grouped(bytes)} bytes`)
  const [value, unit] = bytes < 1_000_000 ? [bytes / 1_000, 'KB'] : [bytes / 1_000_000, 'MB']
  return `${grouped(Number(value.toFixed(1)))} ${unit}`
}

/** In the time zone of this computer, because the user compares it with the clock. */
export function localTime(time: string): string {
  const date = new Date(time)
  return `${formatEnMonthDay(localDateKey(date))}, ${clockTime(date)}`
}

/** Only `completed` is a success; every status that is not known here is not one. */
export function receiptHeading(status: WikiReceipt['status'], kind: WikiWriteKind): string {
  if (status === 'completed')
    return kind === 'inbox' ? 'Captured to Inbox' : 'Added to the knowledge base'
  if (status === 'partial') return 'Only partly written'
  return status === 'skipped' ? wikiCopy.canceled : 'Not completed'
}

/** The fixed sentences of the main process in plainer words. Another sentence stays as it is. */
const EVIDENCE: Readonly<Record<string, string>> = {
  'The note is based on a locally verified full-text PDF. Author-reported results are not reproduced results.':
    'The note is based on a full-text PDF that was checked on this Mac. The results that the authors report were not reproduced.',
  'Inbox capture writes retrieved discovery metadata and summary only (unprocessed Inbox entry, not verified claims or code review).':
    'Only the information and summary from the search are written, as an unprocessed Inbox entry. The content was not checked, and no code was reviewed.'
}
export const evidenceText = (sentence: string): string => EVIDENCE[sentence] ?? sentence

export function wikiMatchText(match: WikiMatch | undefined, problem: string): string {
  if (match === undefined || match === 'pending') return wikiStatusCopy.checkingDetail
  return match === 'failed' || match.status === 'unavailable'
    ? problem
    : wikiStatusCopy.detail(match)
}

export function wikiRowText(match: WikiMatch | undefined, problem: string): string {
  if (match === undefined) return ''
  if (match === 'pending') return wikiStatusCopy.checking
  return match === 'failed' || match.status === 'unavailable' ? problem : wikiStatusCopy.list(match)
}
