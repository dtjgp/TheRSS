import type Database from 'better-sqlite3'
import { readStatistics } from '../core/storage/statisticsRepository'
import { FAILED, type UnifiedApi } from '../shared/unifiedSettings'

/** The numbers of the statistics page. An error is not passed on: it can have a path in it. */
export function createStatisticsHandler(
  database: Database.Database,
  now: () => Date
): UnifiedApi['getStatistics'] {
  return async ({ days }) => {
    try {
      return { status: 'ready', statistics: readStatistics(database, now(), days) }
    } catch {
      return FAILED
    }
  }
}
