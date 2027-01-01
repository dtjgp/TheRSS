/**
 * The English sentences that the ranking code and the services store
 * (`src/core/ranking/rankDiscoveryItem.ts`). Here they are only recognised; the words that the
 * interface shows for them are in `zh/reasons.ts` and `en/reasons.ts`.
 */

/** The texts for one reason, from the parts as they are stored. Null shows the stored sentence. */
export interface ReasonWords {
  readonly title: (term: string) => string
  readonly summary: (term: string) => string
  readonly category: (category: string) => string
  readonly topic: (topic: string) => string
  readonly language: (language: string) => string
  readonly coversAll: (total: string) => string | null
  readonly covers: (matched: string, total: string) => string | null
  readonly partial: (matched: string, total: string) => string | null
  readonly today: (kind: 'Published' | 'Updated') => string
  readonly daysAgo: (kind: 'Published' | 'Updated', days: string) => string | null
  readonly stars: (count: string) => string | null
  readonly downloads: (count: string) => string | null
  readonly likes: (count: string) => string | null
  readonly excluded: (term: string) => string
}

/**
 * A whole number as the search wrote it for its region: without groups, in groups of three with one
 * and the same separator, or in the Indian groups. Anything else may not be a count.
 */
const SEPARATOR = String.raw`[,.'’\u00a0\u202f\u066c\u060c\u2e41 ]`
const COUNT = String.raw`(\p{Nd}+|\p{Nd}{1,3}(${SEPARATOR})\p{Nd}{3}(?:\2\p{Nd}{3})*|\p{Nd}{1,2}(?:,\p{Nd}{2})+,\p{Nd}{3})`

/** The value of a decimal digit of any script. Unicode keeps the ten of each script together. */
function digitOf(char: string): { readonly zero: number; readonly value: number } {
  const code = char.codePointAt(0)!
  let first = code
  while (/\p{Nd}/u.test(String.fromCodePoint(first - 1))) first -= 1
  const value = (code - first) % 10
  return { zero: code - value, value }
}

/** The whole number of a text that fits `COUNT`, or null when no region writes a number so. */
export function countOf(written: string): number | null {
  const digits = [...written.replaceAll(new RegExp(SEPARATOR, 'gu'), '')].map(digitOf)
  const [first] = digits
  if (!first || (first.value === 0 && digits.length > 1)) return null
  if (digits.some(({ zero }) => zero !== first.zero)) return null
  const count = Number(digits.map(({ value }) => value).join(''))
  return Number.isSafeInteger(count) ? count : null
}

const SENTENCES: readonly (readonly [RegExp, keyof ReasonWords])[] = [
  [/^Title matches “(.+)”$/su, 'title'],
  [/^Summary matches “(.+)”$/su, 'summary'],
  [/^arXiv category (.+)$/su, 'category'],
  [/^GitHub topic (.+)$/su, 'topic'],
  [/^Primary language (.+)$/su, 'language'],
  [/^Covers all (\d+) intent constraints$/u, 'coversAll'],
  [/^Covers (\d+) of (\d+) intent constraints$/u, 'covers'],
  [/^Partial match: (\d+) of (\d+) intent constraints$/u, 'partial'],
  // The stored days are the time that had passed at the search, so 0 days can include midnight.
  [/^(Published|Updated) today$/u, 'today'],
  [/^(Published|Updated) (\d+) days? ago$/u, 'daysAgo'],
  [new RegExp(`^${COUNT} GitHub stars$`, 'u'), 'stars'],
  [new RegExp(`^${COUNT} downloads$`, 'u'), 'downloads'],
  [new RegExp(`^${COUNT} likes$`, 'u'), 'likes'],
  [/^Excluded keyword: (.+)$/su, 'excluded']
]

/** A sentence that is not known is returned unchanged. */
export function reasonText(reason: string, words: ReasonWords): string {
  for (const [pattern, name] of SENTENCES) {
    const match = pattern.exec(reason)
    // The groups of each pattern are the parameters of its text.
    if (match)
      return (words[name] as (...parts: string[]) => string | null)(...match.slice(1)) ?? reason
  }
  return reason
}

/** The texts for the problem of a source. Null is a count that cannot be shown: `unknown` instead. */
export interface ProblemWords {
  readonly allRejected: (count: string) => string | null
  readonly omitted: (count: string) => string | null
  /** The sum of all sentences about stored items. */
  readonly unchanged: (count: number) => string | null
  readonly join: (parts: readonly string[]) => string
  readonly tooMany: string
  readonly refused: string
  readonly gone: string
  readonly down: string
  readonly noReply: string
  readonly late: string
  readonly moved: string
  readonly tooLarge: string
  readonly offline: string
  readonly badContent: string
  /** The token of the user for the source cannot be sent. */
  readonly badToken: string
  readonly unknown: string
}
type Failure = {
  [Name in keyof ProblemWords]: ProblemWords[Name] extends string ? Name : never
}[keyof ProblemWords]

const FAILURES: readonly (readonly [RegExp, Failure])[] = [
  // The whole fixed message of `bearerHeader`, so that no answer of a source can look like it.
  [
    /^The (?:GitHub|Hugging Face) credential has a space, a line break or a control character in it\. Nothing was requested\.$/u,
    'badToken'
  ],
  [/\b(?:status|HTTP) 429\b/u, 'tooMany'],
  [/\b(?:status|HTTP) (?:401|403)\b/u, 'refused'],
  [/\b(?:status|HTTP) (?:404|410)\b/u, 'gone'],
  [/\b(?:status|HTTP) 5\d\d\b/u, 'down'],
  [/\bfailed with status\b|error feed|did not return a successful/u, 'noReply'],
  [/tim(?:eout|ed out)/iu, 'late'],
  [/redirect|outside the fixed/u, 'moved'],
  [/exceeds/u, 'tooLarge'],
  [/fetch failed|network|request failed|ENOTFOUND|ECONN/iu, 'offline'],
  [
    /\bJSON\b|invalid|unsupported|unexpected|incomplete|truncated|empty response|\bhas no\b|\bno \S+ container|missing a title|not a (?:valid|publication)|credential-free/iu,
    'badContent'
  ]
]

/** Each sentence with a count, and the same with a whole number of its own up to its end. */
const COUNTED: readonly (readonly [sentence: RegExp, whole: RegExp])[] = [
  [/source entries were rejected/gu, /^All (\d+) source entries were rejected/gu],
  [
    /entries omitted|invalid entries were ignored/gu,
    /^(\d+) (?:entries omitted|invalid entries were ignored)/gu
  ],
  [
    /Stored items left unchanged/gu,
    /Stored items left unchanged[^:.;!?。；！？\r\n\u0085\u2028\u2029]*: (\d+)(?=[.;]\s|[.;]?$)/gu
  ]
]

function hasOnlyWholeCounts(text: string): boolean {
  return COUNTED.every(([sentence, whole]) => {
    const counts = [...text.matchAll(whole)].filter(([, count]) => countOf(count!) !== null)
    return counts.length === [...text.matchAll(sentence)].length
  })
}

/** With `needsWholeCounts` one count that cannot be read leaves the whole problem unknown. */
export function problemText(
  written: string | null,
  words: ProblemWords,
  needsWholeCounts = false
): string {
  const text = written ?? ''
  if (needsWholeCounts && !hasOnlyWholeCounts(text)) return words.unknown
  const all = /^All (\d+) source entries were rejected/u.exec(text)
  if (all) return words.allRejected(all[1]!) ?? words.unknown
  const omitted = /^(\d+) (?:entries omitted|invalid entries were ignored)/u.exec(text)
  const unchanged = [...text.matchAll(/Stored items left unchanged[^:]*: (\d+)/gu)]
  const parts = [
    ...(omitted ? [words.omitted(omitted[1]!)] : []),
    ...(unchanged.length
      ? [words.unchanged(unchanged.reduce((sum, [, count]) => sum + Number(count), 0))]
      : [])
  ]
  const known = parts.filter((part) => part !== null)
  if (parts.length) return known.length === parts.length ? words.join(known) : words.unknown
  return words[FAILURES.find(([pattern]) => pattern.test(text))?.[1] ?? 'unknown']
}
