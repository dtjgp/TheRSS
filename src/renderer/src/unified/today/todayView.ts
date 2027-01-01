import type { ReaderSettings } from '../../../../shared/readerState'
import type { ReaderConfigSnapshot, ReaderReportEnvelope } from '../../../../shared/readerWorkspace'
import type { ReportReaderResult } from '../../../../shared/reportReader'
import type {
  EditionFailure,
  EditionView,
  ReportFormat,
  ReportKind,
  SetupReason,
  SetupView
} from './types'

const DIRECTORIES = {
  daily: {
    current: 'Literatures/Digests/ArXiv_Daily',
    legacy: 'Literature/Digests/ArXiv_Daily'
  },
  weekly: {
    current: 'Literatures/Digests/ArXiv_Weekly',
    legacy: 'Literature/Digests/ArXiv_Weekly'
  }
} as const

/** The first-use page for a configuration, or null when its reports of this kind may be read. */
export function setupViewFor(
  config: ReaderConfigSnapshot | null,
  kind: ReportKind = 'daily'
): SetupView | null {
  const view = (reason: SetupReason, path: string | null, canChoose: boolean): SetupView => ({
    phase: 'setup',
    reason,
    path,
    canChoose
  })
  if (!config) return view('config-error', null, false)
  const { settings, status, envOverridePath, effectiveRoot } = config
  const canChoose = envOverridePath === null
  if (!settings.enabled || status === 'disabled' || status === 'unconfigured') {
    return view(canChoose ? 'unconfigured' : 'environment', envOverridePath, canChoose)
  }
  if (config.rootConfirmationToken) return view('replaced', effectiveRoot, canChoose)
  if (status !== 'ready' || config.sourceScope === null) {
    return view('unavailable', effectiveRoot, canChoose)
  }
  return settings[kind] ? null : view(`${kind}-off`, null, false)
}

export function isSameSource(
  config: ReaderConfigSnapshot | null,
  scope: string | null,
  kind: ReportKind = 'daily'
): boolean {
  return config !== null && setupViewFor(config, kind) === null && config.sourceScope === scope
}

/** What decides about the text of a report and its papers. */
const TEXT_SETTINGS = {
  daily: ['format', 'dailyDir', 'notesDir', 'linkNotes'],
  weekly: ['format', 'weeklyDir', 'notesDir', 'linkNotes', 'dailyDir']
} as const satisfies Record<ReportKind, readonly (keyof ReaderSettings)[]>

/**
 * What new settings do to the shown report. `gone`: the shown text may not be there any more.
 * `more`: the shown text is still right, but a new read can add to it.
 */
export function changeOfText(
  before: ReaderSettings | undefined,
  after: ReaderSettings,
  kind: ReportKind
): 'none' | 'more' | 'gone' {
  if (TEXT_SETTINGS[kind].some((name) => before?.[name] !== after[name])) return 'gone'
  // The weekly service takes notes and source dates from the daily reports, when they are on.
  if (kind === 'daily' || before?.daily === after.daily) return 'none'
  return after.daily ? 'more' : 'gone'
}

/** The reply belongs to another source, or says that the reader or this kind of report is off. */
export function sourceMoved(reply: ReaderReportEnvelope, scope: string | null): boolean {
  return reply.sourceScope !== scope || !reply.readerEnabled || !reply.moduleEnabled
}

function searchedDirectories(
  result: ReportReaderResult,
  settings: ReaderSettings
): readonly string[] {
  const { kind, layout } = result
  const { current, legacy } = DIRECTORIES[kind]
  if (layout === 'custom') {
    const custom = kind === 'daily' ? settings.dailyDir : settings.weeklyDir
    return custom === null ? [] : [custom]
  }
  if (layout === 'current') return [current]
  if (layout === 'legacy') return [legacy]
  return [current, legacy]
}

export interface EditionReply {
  readonly kind?: ReportKind
  /** Null when the request failed or the reply had no usable result. */
  readonly result: ReportReaderResult | null
  /** The requested date; null for the newest edition. */
  readonly date: string | null
  readonly dates: readonly string[]
  readonly settings: ReaderSettings
  /** The format chosen for this edition only; null uses the setting. */
  readonly format?: ReportFormat | null
}

/** Service details and raw errors never leave this function; only the code does. */
export function editionViewFor({
  kind = 'daily',
  result,
  date,
  dates,
  settings,
  format = null
}: EditionReply): EditionView {
  const failed = (code: EditionFailure, known = dates, shown = date): EditionView => ({
    phase: 'failed',
    code,
    date: shown,
    dates: known,
    format: format ?? settings.format,
    directories: result && code !== 'request-failed' ? searchedDirectories(result, settings) : []
  })
  if (!result || result.kind !== kind) return failed('request-failed')
  const { status } = result
  // The dates in a reply are those of its format, but the other editions follow the setting.
  const listed = format === null ? result.dates : dates
  if (status === 'missing' || status === 'unavailable' || status === 'invalid') {
    if (status === 'missing' && result.dates.length === 0) {
      // The reply names the date that was asked for, so this edition is missing, not only the newest.
      return failed(format === null && result.date !== null ? 'missing' : 'empty', listed)
    }
    // A folder that could not be listed returns no dates; the known ones must stay selectable.
    return failed(status, listed.length ? listed : dates, date ?? result.date)
  }
  if (date !== null && result.date !== date) return failed('request-failed')
  return { phase: 'edition', result, dates: listed }
}
