import type { TheRSSApi } from '../../../../shared/api'
import type { ReaderSettings } from '../../../../shared/readerState'
import type { ReaderReportEnvelope, ReaderReportRequest } from '../../../../shared/readerWorkspace'
import type { ReportNote, ReportPaper, ReportReaderResult } from '../../../../shared/reportReader'
import type { Observable } from '../app/observable'
import type { SharedReaderSource, SourceTicket } from '../app/readerSource'
import type { LibraryStore } from '../app/library'

/** `failed` when the library is not ready, or when nobody answered for one of the papers. */
export interface ReadingState {
  readonly phase: 'loading' | 'ready' | 'failed'
}

/** The marks of the papers of the shown and of the newest edition, by their identifier. */
export interface PaperMarks {
  readonly saved: ReadonlySet<string>
  readonly read: ReadonlySet<string>
  /** These papers are in no list and no number, but the report still has them. */
  readonly dismissed: ReadonlySet<string>
}

export type ReportKind = ReaderReportRequest['kind']
export type ReportFormat = ReaderSettings['format']

/** The interfaces that a report page needs. It calls only the folder choice and the reports. */
export type TodayApi = Pick<
  TheRSSApi,
  | 'getReaderConfig'
  | 'saveReaderSettings'
  | 'chooseReaderFolder'
  | 'confirmReaderRoot'
  | 'readReaderReport'
>

export interface TodayControllerDeps {
  readonly kind: ReportKind
  readonly api: TodayApi
  readonly source: SharedReaderSource
  readonly library: LibraryStore
  /** Whether the user sees the page. A paper on a hidden page does not become read. */
  readonly shown?: Observable<boolean>
  /** Nothing can be written meanwhile. */
  readonly pause?: Observable<{ readonly isOn: boolean }>
  /** The paper to open first, in place of the newest edition. */
  readonly target?: { readonly date: string; readonly arxivId: string }
}

export type SetupReason =
  | 'unconfigured'
  | 'environment'
  | 'unavailable'
  | 'replaced'
  | 'daily-off'
  | 'weekly-off'
  | 'config-error'

export type EditionFailure =
  'invalid' | 'missing' | 'empty' | 'unavailable' | 'interrupted' | 'request-failed'

export type TodayView =
  | { readonly phase: 'starting' }
  | {
      readonly phase: 'setup'
      readonly reason: SetupReason
      readonly path: string | null
      /** The page offers its choose-folder button only when this is true. */
      readonly canChoose: boolean
    }
  | { readonly phase: 'loading'; readonly date: string | null; readonly dates: readonly string[] }
  | {
      readonly phase: 'edition'
      readonly result: ReportReaderResult
      readonly dates: readonly string[]
    }
  | {
      readonly phase: 'failed'
      readonly code: EditionFailure
      readonly date: string | null
      readonly dates: readonly string[]
      /** The format in use: the choice for this edition, else the setting, else `auto`. */
      readonly format: ReportFormat
      /** Relative folders that the service searched; empty when no reply names them. */
      readonly directories: readonly string[]
    }

export type SetupView = Extract<TodayView, { phase: 'setup' }>
export type EditionView = Extract<TodayView, { phase: 'edition' | 'failed' }>

export type PaperView =
  | { readonly phase: 'closed' }
  | { readonly phase: 'loading'; readonly paper: ReportPaper }
  | { readonly phase: 'open'; readonly paper: ReportPaper; readonly note: ReportNote | null }
  | { readonly phase: 'changed'; readonly paper: ReportPaper }
  | { readonly phase: 'failed'; readonly paper: ReportPaper }

export interface TodayNotice {
  /** Grows with every notice, so a repeated message can be announced again. */
  readonly id: number
  readonly kind: 'paper-gone'
}

export interface TodaySnapshot {
  readonly view: TodayView
  readonly paper: PaperView
  readonly reading: ReadingState
  readonly marks: PaperMarks
  readonly notice: TodayNotice | null
  /** Unread papers of the newest edition read so far; null when that is unknown. */
  readonly latestUnread: number | null
  /**
   * Every paper of the shown edition had marks, so its numbers can be told; also when the marks
   * cannot be read again and `reading` has failed.
   */
  readonly areMarksKnown: boolean
  /** The source of the shown content; null on every page that may not read or write. */
  readonly ticket: SourceTicket | null
  /** Proves to the main process which edition the user sees; null while it issued none. */
  readonly reportTicket: string | null
  /**
   * The complete checked reply of the open paper; null in every other phase. Its switch for Obsidian
   * also follows the settings that were read after it.
   */
  readonly detail: ReaderReportEnvelope | null
  /** The shown edition is read again in the background, so its links may be out of date. */
  readonly refreshing: boolean
  /** The format chosen for this edition only; null uses the setting. */
  readonly format: ReportFormat | null
}

export type SetupOutcome = 'done' | 'cancelled' | 'failed'

export interface TodayController {
  readonly subscribe: (listener: () => void) => () => void
  /** Returns the same reference until something changes; `marks` changes only with its content. */
  readonly getSnapshot: () => TodaySnapshot
  /** Starts a new round. After `dispose`, nothing from an earlier round can affect it. */
  readonly start: () => void
  readonly dispose: () => void
  /** Repeats whatever failed: the configuration, the same date, or the open paper. */
  readonly retry: () => void
  readonly selectDate: (date: string) => void
  /**
   * Opens an edition, and one of its papers, from another place. Null means the newest edition. A
   * page that cannot read yet keeps the target until it can, but only for the source of this call.
   */
  readonly openEdition: (date: string | null, arxivId?: string) => void
  /** Gives up what `openEdition` has not finished; the edition and format from before return. */
  readonly cancelOpenEdition: () => void
  /** Reads the shown edition in another format, without changing the settings. */
  readonly setFormat: (format: ReportFormat | null) => void
  /** Reads the same date again and reopens the paper that was open, if it is still listed. */
  readonly reloadEdition: () => void
  readonly openPaper: (arxivId: string) => void
  /**
   * The paper whose text the tab “reading” shows; null when it shows none. An open paper becomes
   * read only then.
   */
  readonly setReading: (arxivId: string | null) => void
  /** Also gives up what `openEdition` has not finished. */
  readonly closePaper: () => void
  /**
   * The main process refused this ticket, so the shown edition is read again in the background.
   * Nothing happens when the page has another ticket by now.
   */
  readonly renewTicket: (ticket: string) => void
  /** Setup actions: a repeated call joins the running one. `failed` means nothing was saved. */
  readonly chooseFolder: () => Promise<SetupOutcome>
  readonly acceptEnvironmentFolder: () => Promise<SetupOutcome>
  readonly confirmFolder: () => Promise<SetupOutcome>
  /** Turns on the reports of this page. */
  readonly enableModule: () => Promise<SetupOutcome>
  readonly dismissNotice: () => void
}
