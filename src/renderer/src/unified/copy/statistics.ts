import * as en from './en/statistics'
import { live } from './language'
import * as zh from './zh/statistics'

export const {
  countText,
  statisticsCopy,
  rangeText,
  allTimeText,
  dayText,
  sourceText,
  legacyCounts,
  meanings
} = live(zh, en)
