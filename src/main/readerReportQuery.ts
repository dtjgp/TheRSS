import type { ReaderSettings } from '../shared/readerState'
import type { ReportReaderQuery } from '../shared/reportReader'

/** Main alone decides this: a weekly edition may consult dailies only while both are turned on. */
export function allowsDailyReferences(settings: ReaderSettings, kind: 'daily' | 'weekly'): boolean {
  return kind === 'weekly' && settings.enabled && settings.weekly && settings.daily
}

export function buildReportQuery(
  settings: ReaderSettings,
  request: {
    readonly kind: 'daily' | 'weekly'
    readonly date?: string | undefined
    readonly arxivId?: string | undefined
    readonly format?: 'auto' | 'json' | 'markdown' | undefined
  }
): ReportReaderQuery {
  return {
    kind: request.kind,
    ...(request.date ? { date: request.date } : {}),
    ...(request.arxivId ? { arxivId: request.arxivId } : {}),
    format: request.format ?? settings.format,
    ...(settings.dailyDir !== null ? { dailyDir: settings.dailyDir } : {}),
    ...(settings.weeklyDir !== null ? { weeklyDir: settings.weeklyDir } : {}),
    ...(settings.notesDir !== null ? { notesDir: settings.notesDir } : {}),
    linkNotes: settings.linkNotes,
    ...(allowsDailyReferences(settings, request.kind) ? { includeDailyReferences: true } : {})
  }
}
