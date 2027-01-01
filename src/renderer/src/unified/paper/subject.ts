import type { DashboardItem } from '../../../../shared/api'
import type { DiscoveryItemKind } from '../../../../shared/discovery'
import type { DiscoverResultItem } from '../../../../shared/discover'
import { localPaperIdSchema } from '../../../../shared/discoverHistory'
import {
  workKeyOf,
  type LibraryEntry,
  type WorkKey,
  type WorkOrigin
} from '../../../../shared/library'
import { llmWikiArxivId } from '../../../../shared/llmWikiLibrary'
import type { AnalysisArtifactState } from '../../../../shared/models'
import type { ReaderReportEnvelope } from '../../../../shared/readerWorkspace'
import type { ReportPaper, ReportReaderResult } from '../../../../shared/reportReader'
import type { WorkRef } from '../app/library'
import type { SourceTicket } from '../app/readerSource'
import type { ItemTarget } from '../app/triage'
import { itemCopy } from '../copy/common'
import type { TodaySnapshot } from '../today/types'

export type ResearchItem = DiscoverResultItem | DashboardItem

/** Whether the content of the opened record is of its work: `unknown` when nobody can say it now. */
export type OpenedState = 'checking' | 'own' | 'other' | 'unknown'

/** The record that a page was opened for. No other version of the work takes its place. */
export interface Opened {
  readonly itemId: string
  readonly state: OpenedState
}

/** For a reader that shows one thing and writes to another place; see `subjectWork`. */
interface Written {
  readonly origin?: WorkOrigin
}

/** What a reader or a menu is about. */
export type DetailSubject = Written &
  (
    | {
        readonly kind: 'report'
        readonly ticket: SourceTicket
        readonly edition: ReportReaderResult
        readonly paper: ReportPaper
        /** What a write from this edition needs; null while the main process issued none. */
        readonly reportTicket: string | null
        /** The complete checked reply for this paper; null while it is not open. */
        readonly detail: ReaderReportEnvelope | null
        /** The edition could not be read again. The paper stays, and its ticket is void. */
        readonly isOutdated?: boolean
      }
    | {
        readonly kind: 'item'
        /** The saved record when the item is saved, else what the search found. */
        readonly item: ResearchItem
        readonly sessionId: string | null
        /** False until the saved record was read; analysis, promotion and capture then wait. */
        readonly checked?: boolean
        /** It is false only because the record is read once more, which usually takes a moment. */
        readonly isReadAgain?: boolean
        /** From the main process, when it named the work. A saved record cannot tell it itself. */
        readonly workKey?: WorkKey | null
        /** Only of a page that was opened for one record. */
        readonly opened?: Opened
      }
    | {
        /** A work of which no daily report and no local item has a content. */
        readonly kind: 'work'
        readonly key: WorkKey
        /** Null when nothing is stored for the work. */
        readonly entry: LibraryEntry | null
        /** The record that this work stands for until its content is proven. */
        readonly opened?: Opened
      }
    | { readonly kind: 'analysis'; readonly state: AnalysisArtifactState }
  )

export type ReportSubject = Extract<DetailSubject, { kind: 'report' }>
export type ItemSubject = Extract<DetailSubject, { kind: 'item' }>
export type WorkSubject = Extract<DetailSubject, { kind: 'work' }>

/**
 * Null while no edition is shown, for example when the page reads it again. A paper that stays open
 * without it has the edition of its own reply.
 */
export function reportSubject(
  { view, ticket, reportTicket, paper: open, detail }: TodaySnapshot,
  paper: ReportPaper
): ReportSubject | null {
  const isOpen = open.phase === 'open' && open.paper.arxivId === paper.arxivId
  const own = isOpen ? detail : null
  const isOutdated = view.phase === 'failed'
  const edition = view.phase === 'edition' ? view.result : isOutdated && own?.result
  if (!edition || !ticket) return null
  return { kind: 'report', ticket, edition, paper, reportTicket, detail: own, isOutdated }
}

/** Old saved items have no kind. */
export function itemKind({ kind, source }: ResearchItem): DiscoveryItemKind {
  return kind ?? (source === 'arxiv' ? 'paper' : source === 'github' ? 'repository' : 'article')
}

/** The arXiv identifier with its version, from the record itself and never from a title. */
export function itemExternalId(item: ResearchItem): string | null {
  if (llmWikiArxivId(item) === null) return null
  const candidates = [
    'externalId' in item ? item.externalId : null,
    new URL(item.url).pathname.split('/')[2]
  ]
  for (const candidate of candidates) {
    const parsed = localPaperIdSchema.safeParse(candidate)
    if (parsed.success) return parsed.data
  }
  return null
}

/** A paper of a report as a work of the library; null for a number that arXiv never issued. */
export function reportWork(
  { arxivId, title }: ReportPaper,
  { kind, date }: ReportReaderResult,
  ticket: string | null
): WorkRef | null {
  const key = workKeyOf({ arxivId })
  if (!key) return null
  const origin =
    ticket !== null && date !== null
      ? ({ kind: 'report', ticket, arxivId, report: kind, date } as const)
      : ({ kind: 'work' } as const)
  return { key, origin, label: title }
}

/**
 * The key that the main process uses too. A saved record has no number of its own, so only the main
 * process can name its work, and a guess could be another one.
 */
export function itemWorkKey(item: ResearchItem): WorkKey | null {
  if (!('externalId' in item)) return null
  const { id, source, externalId } = item
  return workKeyOf({ id, source, kind: itemKind(item), externalId })
}

const ARXIV = 'arxiv:'

/** The number in the key of a paper; null for every other work. */
export const workArxivId = (key: WorkKey): string | null =>
  key.startsWith(ARXIV) ? key.slice(ARXIV.length) : null

/** The title that some source has, else a text that says that it is unknown. */
export const workTitle = (entry: Pick<LibraryEntry, 'title'> | null): string =>
  entry?.title?.text ?? itemCopy.unknownTitle

/** A row of the library as a work. The main process finds its content itself. */
export const entryWork = (entry: LibraryEntry): WorkRef => ({
  key: entry.state.key,
  origin: { kind: 'work' },
  label: workTitle(entry)
})

/**
 * The work of an object, and the place of every write from it: the toolbar, the menus, the commands,
 * the notes and the automatic “read” all ask here. The origin of the subject comes first, else the
 * shown content is the place. Null when the work is not known, so that nothing can be changed.
 */
export function subjectWork(subject: DetailSubject): WorkRef | null {
  const work = shownWork(subject)
  return work && subject.origin ? { ...work, origin: subject.origin } : work
}

/**
 * The shown edition could not be read again, and the next write of this reader needs its ticket. Then
 * nothing is written until it was read: every mark, every menu of projects and every new note asks
 * here. A write to a stored work or to an item needs no edition.
 */
export const isTicketVoid = (subject: DetailSubject): boolean =>
  subject.kind === 'report' &&
  subject.isOutdated === true &&
  (!subject.origin || subject.origin.kind === 'report')

function shownWork(subject: DetailSubject): WorkRef | null {
  if (subject.kind === 'analysis') return null
  if (subject.kind === 'report')
    return reportWork(subject.paper, subject.edition, subject.reportTicket)
  if (subject.kind === 'work') {
    const { key, entry } = subject
    return { key, origin: { kind: 'work' }, label: workTitle(entry) }
  }
  const { item, sessionId, workKey } = subject
  const key = workKey ?? itemWorkKey(item)
  // The search of a saved item can be gone, and its record is enough.
  const origin =
    sessionId !== null && 'externalId' in item
      ? ({ kind: 'session', sessionId, itemId: item.id } as const)
      : ({ kind: 'item', itemId: item.id } as const)
  return key && { key, origin, label: item.title }
}

export const itemTarget = ({ item, sessionId, workKey }: ItemSubject): ItemTarget => ({
  itemId: item.id,
  itemKind: itemKind(item),
  title: item.title,
  externalId: itemExternalId(item),
  sessionId,
  workKey: workKey ?? itemWorkKey(item)
})
