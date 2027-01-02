import { grouped, plural } from '../language'
import {
  countOf,
  problemText,
  reasonText,
  type ProblemWords,
  type ReasonWords
} from '../reasonPatterns'

const counted = (count: number, one: string, other: string): string =>
  `${grouped(count)} ${plural(count, one, other)}`
/**
 * The text of a count, or null when it is not certain: no region writes a whole number so, or it is
 * too large to be kept exactly. The stored text is shown then, and no other number.
 */
function withCount(written: string, text: (count: number) => string | null): string | null {
  const count = countOf(written)
  return count === null ? null : text(count)
}
const conditions = (total: number): string =>
  counted(total, 'search condition', 'search conditions')
const covers = (start: string, matched: string, total: string): string | null =>
  withCount(matched, (part) =>
    withCount(total, (whole) => `${start} ${grouped(part)} of ${conditions(whole)}`)
  )
const popularity = (written: string, one: string, other: string): string | null =>
  withCount(written, (count) => counted(count, one, other))

const REASONS: ReasonWords = {
  title: (term) => `Title contains “${term}”`,
  summary: (term) => `Summary contains “${term}”`,
  category: (category) => `arXiv category ${category}`,
  topic: (topic) => `GitHub topic ${topic}`,
  language: (language) => `Main language ${language}`,
  coversAll: (written) =>
    withCount(written, (total) => `Covers ${plural(total, 'the', 'all')} ${conditions(total)}`),
  covers: (matched, total) => covers('Covers', matched, total),
  partial: (matched, total) => covers('Partial match: covers', matched, total),
  today: (kind) => `${kind} within 24 hours before the search`,
  daysAgo: (kind, written) =>
    withCount(written, (days) => `${kind} ${counted(days, 'day', 'days')} before the search`),
  stars: (count) => popularity(count, 'GitHub star', 'GitHub stars'),
  downloads: (count) => popularity(count, 'download', 'downloads'),
  likes: (count) => popularity(count, 'like', 'likes'),
  excluded: (term) => `Contains the excluded term: ${term}`
}

/** The text of one reason. A sentence that is not known is returned unchanged. */
export const matchReasonText = (reason: string): string => reasonText(reason, REASONS)
export const matchReasonsText = (reasons: readonly string[]): string =>
  reasons.map(matchReasonText).join(' · ')

const PROBLEMS: ProblemWords = {
  allRejected: (written) =>
    withCount(written, (count) =>
      plural(
        count,
        'The only item was incomplete and was not used',
        `All ${grouped(count)} items were incomplete and were not used`
      )
    ),
  omitted: (written) =>
    withCount(written, (count) =>
      counted(count, 'incomplete item was not used', 'incomplete items were not used')
    ),
  unchanged: (count) =>
    Number.isSafeInteger(count)
      ? counted(count, 'record on this Mac was not updated', 'records on this Mac were not updated')
      : null,
  join: (parts) => parts.join('; '),
  tooMany: 'Too many requests. The source limits access for now',
  refused: 'The source refused access',
  gone: 'The address of the source no longer works',
  down: 'The service of the source is not available right now',
  noReply: 'The source gave no usable reply',
  late: 'The source did not reply in time',
  moved: 'The source moved to another address, so it was not read',
  tooLarge: 'The content is too large, so it was not read',
  offline: 'Can’t connect to the source',
  badContent: 'The content of the source has the wrong format',
  badToken: 'The token for the source has the wrong format, so nothing was requested',
  unknown: 'Unknown reason'
}

/** Why a source failed or did so in part. */
export const sourceProblemText = (written: string | null): string =>
  problemText(written, PROBLEMS, true)
