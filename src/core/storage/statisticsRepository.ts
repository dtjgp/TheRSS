import type Database from 'better-sqlite3'
import { localDateKey } from '../../shared/date'
import { SOURCE_GROUPS } from '../../shared/sourceGroups'
import type {
  Statistics,
  StatisticsDay,
  StatisticsQuery,
  StatisticsTotals
} from '../../shared/unifiedSettings'

interface SessionRow {
  readonly id: string
  readonly created_at: string
  readonly results: number
}
interface AnalysisRow {
  readonly created_at: string
  /** Null for an item that is not a paper. */
  readonly paper: string | null
}
interface LegacyRow {
  readonly completed_at: string
  readonly results: number
}
type Counts = { -readonly [K in keyof Omit<StatisticsDay, 'date'>]: number }

const FIXED_ORDER: readonly string[] = SOURCE_GROUPS.flatMap(({ sources }) => sources)
/** A source that is not known any more comes after all others. */
const placeOf = (source: string): number => {
  const place = FIXED_ORDER.indexOf(source)
  return place < 0 ? FIXED_ORDER.length : place
}

const dateOf = (time: string): string => localDateKey(new Date(time))
const none = (): Counts => ({ searches: 0, results: 0, analyses: 0, legacyToday: 0 })
const totalsOf = ({ searches, results, analyses }: Counts): StatisticsTotals => ({
  ...{ searches, results, analyses }
})

/**
 * The numbers of the statistics page, all from one state of the database. The days are those of this
 * computer. Contract: M4_CONTRACT.md, section 1, which says what each number is.
 */
export function readStatistics(
  database: Database.Database,
  now: Date,
  days: StatisticsQuery['days']
): Statistics {
  // The calendar finds the days, because one of them can have 23 or 25 hours.
  const byDate = new Map(
    Array.from({ length: days }, (_, index): [string, Counts] => [
      localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1 + index)),
      none()
    ])
  )
  const [inRange, allTime] = [none(), none()]
  /** Returns whether the time is in the range. */
  const count = (date: string, field: keyof Counts, amount: number): boolean => {
    allTime[field] += amount
    const day = byDate.get(date)
    if (!day) return false
    day[field] += amount
    inRange[field] += amount
    return true
  }
  const papers = new Set<string>()
  const bySource = new Map<string, number>()
  let firstDate: string | null = null
  let lastDate = ''

  database.transaction(() => {
    const sourcesOf = database.prepare(
      'SELECT source, count(*) AS results FROM discover_result WHERE session_id = ? GROUP BY source'
    )
    const sessions = database
      .prepare(
        `SELECT s.id, s.created_at,
                (SELECT count(*) FROM discover_result r WHERE r.session_id = s.id) AS results
         FROM discover_session s`
      )
      .all() as SessionRow[]
    for (const { id, created_at, results } of sessions) {
      const date = dateOf(created_at)
      count(date, 'results', results)
      if (!count(date, 'searches', 1)) continue
      for (const row of sourcesOf.all(id) as { source: string; results: number }[])
        bySource.set(row.source, (bySource.get(row.source) ?? 0) + row.results)
    }

    const analyses = database
      .prepare(
        `SELECT a.created_at, CASE d.item_kind WHEN 'paper' THEN d.id END AS paper
         FROM analysis_artifact a JOIN discovery_item d ON d.id = a.item_id`
      )
      .all() as AnalysisRow[]
    for (const { created_at, paper } of analyses) {
      count(dateOf(created_at), 'analyses', 1)
      if (paper !== null) papers.add(paper)
    }

    const legacy = database
      .prepare('SELECT completed_at, result_count AS results FROM source_search_event')
      .all() as LegacyRow[]
    for (const { completed_at, results } of legacy) {
      const date = dateOf(completed_at)
      count(date, 'legacyToday', results)
      if (firstDate === null || date < firstDate) firstDate = date
      if (date > lastDate) lastDate = date
    }
  })()

  return {
    generatedAt: now.toISOString(),
    days: [...byDate].map(([date, counts]) => ({ date, ...counts })),
    inRange: totalsOf(inRange),
    allTime: { ...totalsOf(allTime), analyzedPapers: papers.size },
    sources: [...bySource]
      .map(([source, results]) => ({ source, results }))
      .sort(
        (one, other) =>
          other.results - one.results ||
          placeOf(one.source) - placeOf(other.source) ||
          (one.source < other.source ? -1 : 1)
      ),
    legacyToday:
      firstDate === null
        ? null
        : { ...{ inRange: inRange.legacyToday, allTime: allTime.legacyToday }, firstDate, lastDate }
  }
}
