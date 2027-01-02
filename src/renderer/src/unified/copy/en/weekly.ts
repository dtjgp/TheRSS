import type { ReaderSettings } from '../../../../../shared/readerState'
import type { ReportReaderResult } from '../../../../../shared/reportReader'
import type { EditionFailure } from '../../today/types'
import type { StateMessage } from '../common'
import { grouped, plural, type Words } from '../language'
import type { WeeklyPeriod } from '../weekly'
import type * as zh from '../zh/weekly'
import { PAGE_NAMES, priorityLabel } from './common'
import { formatEnCoverage } from './dates'
import { dismissedCopy } from './today'

/** The texts of the weekly page. */
export const weeklyCopy = {
  steps: 'Switch between reports',
  previous: 'Previous report',
  next: 'Next report',
  loading: 'Loading the weekly report',
  partial: 'Parts of this weekly report could not be read or matched.',
  showReason: 'Show reason',
  groups: {
    direct: priorityLabel('direct'),
    adjacent: priorityLabel('adjacent'),
    weak: priorityLabel('weak'),
    unclassified: priorityLabel('unclassified')
  }
} satisfies Words<typeof zh.weeklyCopy>

/** The year appears only for a year before the newest edition, and always across New Year. */
const periodName = (start: string, end: string, newest: string | undefined): string =>
  formatEnCoverage(start, end, {
    year: newest !== undefined && newest.slice(0, 4) !== end.slice(0, 4)
  })

export function weeklyTitle(
  { date, coverageStart, coverageEnd }: WeeklyPeriod,
  newest: string | undefined
): string {
  if (coverageStart && coverageEnd) return periodName(coverageStart, coverageEnd, newest)
  return date ? `Weekly report, ${periodName(date, date, newest)}` : PAGE_NAMES.weekly
}

export function weeklyReportTitle(period: WeeklyPeriod, newest: string | undefined): string {
  const { date, coverageStart: start = date, coverageEnd: end = date } = period
  return `Full weekly report${start && end ? `, ${periodName(start, end, newest)}` : ''}`
}

/** An unknown number is left out, and 0 is named only for a week that really has none. */
export function weeklySummary({
  status,
  selected,
  papers
}: Pick<ReportReaderResult, 'status' | 'selected' | 'papers'>): string {
  const found = papers.length
  const recommended = (count: number) => plural(count, '1 paper', `${grouped(count)} papers`)
  if (found === 0) {
    if (selected) return `The report recommends ${recommended(selected)}, but none was identified`
    return selected === 0 && status === 'no-results' ? `${recommended(0)} recommended` : ''
  }
  const isWhole = selected === null || selected === found
  const count = `${recommended(isWhole ? found : selected)} recommended${isWhole ? '' : `, ${grouped(found)} identified`}`
  const traced = papers.filter(({ sourceDate }) => sourceDate).length
  if (traced === 0) return count
  if (isWhole && traced === found)
    return `${count}, ${plural(found, 'with a daily report reference', 'all with daily report references')}`
  return `${count}, ${plural(traced, '1 with a daily report reference', `${grouped(traced)} with daily report references`)}`
}

export function weeklyEmpty({
  status,
  selected
}: Pick<ReportReaderResult, 'status' | 'selected'>): StateMessage {
  if (status === 'no-source')
    return {
      heading: 'No sources were retrieved for this report',
      text: 'This does not mean that there are no relevant papers.'
    }
  if (status === 'no-results' && selected === 0)
    return { heading: 'No papers were recommended this week' }
  return { heading: 'No papers were identified' }
}

export function weeklyDismissed({
  status,
  selected,
  papers
}: Pick<ReportReaderResult, 'status' | 'selected' | 'papers'>): StateMessage {
  const isWhole = status !== 'partial' && (selected === null || selected <= papers.length)
  return isWhole ? dismissedCopy.edition : dismissedCopy.identified
}

/** `chosen` is true for a format of this edition only; the settings are then not the reason. */
function notFound(
  format: ReaderSettings['format'],
  directories: readonly string[],
  chosen: boolean
): StateMessage {
  const places = directories.length > 0 ? `Looked in: ${directories.join(', ')}` : ''
  if (format === 'auto')
    return { heading: 'No weekly reports found', ...(places ? { text: places } : {}) }
  const name = format === 'json' ? 'JSON' : 'Markdown'
  const reason = chosen
    ? `Only ${name} is read for this report now, but the folder may have it in another format.`
    : `The settings read only ${name}, but the folder may have weekly reports in another format. You can change this in “Settings”, “Reading”.`
  return {
    heading: `No weekly reports in ${name} format`,
    text: [reason, places].filter(Boolean).join(' ')
  }
}

export function weeklyFailure(
  code: EditionFailure,
  format: ReaderSettings['format'],
  directories: readonly string[],
  chosen = false
): StateMessage {
  switch (code) {
    case 'missing':
    case 'empty':
      return notFound(format, directories, chosen)
    case 'unavailable':
      return { heading: 'Can’t read this weekly report' }
    case 'invalid':
      return {
        heading: 'Can’t read the file',
        text: 'The file exists, but it is incomplete or in the wrong format. The original file has not changed.'
      }
    case 'interrupted':
      return { heading: 'The source of the weekly reports has changed' }
    case 'request-failed':
      return { heading: 'Can’t load the report' }
  }
}
