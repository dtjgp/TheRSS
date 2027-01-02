import type { ReportReaderResult } from '../../../../shared/reportReader'
import * as en from './en/weekly'
import { live } from './language'
import * as zh from './zh/weekly'

export type WeeklyPeriod = Pick<ReportReaderResult, 'date' | 'coverageStart' | 'coverageEnd'>

export const {
  weeklyCopy,
  weeklyTitle,
  weeklyReportTitle,
  weeklySummary,
  weeklyEmpty,
  weeklyDismissed,
  weeklyFailure
} = live(zh, en)
