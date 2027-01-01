import { DEFAULT_READER_SETTINGS, type ReaderSettings } from '../../../../shared/readerState'
import type { ReaderConfigSnapshot, ReaderReportEnvelope } from '../../../../shared/readerWorkspace'
import type { ReportNote, ReportPaper, ReportReaderResult } from '../../../../shared/reportReader'

export const SCOPE = 'src_one'
export const OTHER_SCOPE = 'src_two'
export const DATES = ['2026-12-20', '2026-12-19', '2026-12-18'] as const
export const FIRST = '2601.00001'
export const SECOND = '2601.00002'
export const tokenFor = (letter: string): string => letter.repeat(64)
/** Proves to the main process which edition the user sees. */
export const TICKET = `1.${tokenFor('d')}`

export function paper(arxivId: string, extra: Partial<ReportPaper> = {}): ReportPaper {
  return {
    arxivId,
    title: `Paper ${arxivId}`,
    priority: 'direct',
    reason: 'Synthetic reason',
    score: 8,
    ...extra
  }
}

export function edition(extra: Partial<ReportReaderResult> = {}): ReportReaderResult {
  const papers = extra.papers ?? [paper(FIRST), paper(SECOND, { priority: 'adjacent' })]
  return {
    kind: 'daily',
    dates: [...DATES],
    date: DATES[0],
    status: 'completed',
    format: 'json-v1',
    scanned: 18,
    selected: papers.length,
    body: '',
    detail: 'English service detail',
    layout: 'current',
    editionToken: tokenFor('a'),
    ...extra,
    papers
  }
}

/** Leaves an optional field out; the strict types do not accept an explicit undefined. */
export function without(
  result: ReportReaderResult,
  key: 'editionToken' | 'layout'
): ReportReaderResult {
  const copy = { ...result }
  delete copy[key]
  // Without a layout there is no folder, so nobody could see that it is empty.
  if (key === 'layout') delete copy.emptyFolder
  return copy
}

export function failedEdition(
  status: 'missing' | 'unavailable' | 'invalid',
  extra: Partial<ReportReaderResult> = {}
): ReportReaderResult {
  const empty = edition({ status, papers: [], scanned: null, selected: null, format: null })
  const result = { ...without(empty, 'editionToken'), ...extra }
  // The reader found the folder, and no edition is in it.
  const isEmpty = status === 'missing' && result.dates.length === 0 && result.layout !== undefined
  return { ...result, ...(isEmpty ? { emptyFolder: true as const } : {}) }
}

export function note(arxivId: string, extra: Partial<ReportNote> = {}): ReportNote {
  return { status: 'available', arxivId, body: '# Note', level: 'L1', ...extra }
}

export function settings(extra: Partial<ReaderSettings> = {}): ReaderSettings {
  return { ...DEFAULT_READER_SETTINGS, enabled: true, root: '/synthetic/vault', ...extra }
}

export function config(extra: Partial<ReaderConfigSnapshot> = {}): ReaderConfigSnapshot {
  return {
    settings: settings(),
    effectiveRoot: '/synthetic/vault',
    origin: 'reader-custom',
    envOverridePath: null,
    status: 'ready',
    detail: 'English service detail',
    sourceScope: SCOPE,
    ...extra
  }
}

export const replacedConfig = (): ReaderConfigSnapshot =>
  config({ status: 'unavailable', sourceScope: null, rootConfirmationToken: tokenFor('c') })

export function report(
  result: ReportReaderResult | null,
  extra: Partial<ReaderReportEnvelope> = {}
): ReaderReportEnvelope {
  return {
    sourceScope: SCOPE,
    readerEnabled: true,
    moduleEnabled: true,
    obsidianEnabled: false,
    result,
    detail: 'English service detail',
    // Only an edition that was read has one.
    ...(result?.editionToken && result.date !== null ? { ticket: TICKET } : {}),
    ...extra
  }
}
