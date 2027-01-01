/**
 * The English dates of the contract: `Dec 30`, `Dec 30, 2026` and `Dec 24–30, 2026`. They have the
 * parameters of the Chinese ones in `src/shared/readerDisplay.ts`, and like those they show a text
 * that is no date as it is.
 */

const MONTHS = [
  ...['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
  ...['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
]

interface Day {
  readonly year: number
  readonly month: string
  readonly day: number
}

function dayOf(isoDate: string): Day | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate)
  const month = MONTHS[Number(match?.[2]) - 1]
  return match && month ? { year: Number(match[1]), month, day: Number(match[3]) } : null
}

export function formatEnMonth(isoDate: string | null | undefined): string {
  if (!isoDate) return 'No date'
  const day = dayOf(isoDate)
  return day ? `${day.month} ${day.year}` : isoDate
}

export function formatEnMonthDay(isoDate: string | null | undefined): string {
  if (!isoDate) return '—'
  const day = dayOf(isoDate)
  return day ? `${day.month} ${day.day}` : isoDate
}

export function formatEnFullDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—'
  const day = dayOf(isoDate)
  return day ? `${day.month} ${day.day}, ${day.year}` : isoDate
}

/** A covered period. Both ends carry their year when the period crosses New Year. */
export function formatEnCoverage(
  start: string,
  end: string,
  options: { readonly year?: boolean } = {}
): string {
  const [first, last] = [dayOf(start), dayOf(end)]
  const isOneYear = first?.year === last?.year
  const whole = !isOneYear && first && last ? formatEnFullDate : formatEnMonthDay
  const lastText = options.year || whole === formatEnFullDate ? formatEnFullDate(end) : whole(end)
  if (start === end) return lastText
  if (isOneYear && first && last && first.month === last.month)
    return `${first.month} ${first.day}–${last.day}${options.year ? `, ${last.year}` : ''}`
  return `${whole(start)} – ${lastText}`
}

/** Shows an ISO timestamp as recorded. The zone stays visible and is never converted. */
export function formatEnTimestamp(value: string): string {
  const match =
    /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/u.exec(value)
  if (!match) return value
  const zone = match[3] ? ` UTC${match[3] === 'Z' ? '' : match[3]}` : ''
  return `${formatEnFullDate(match[1])}, ${match[2]}${zone}`
}
