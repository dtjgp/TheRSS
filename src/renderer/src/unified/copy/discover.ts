import * as en from './en/discover'
import { live } from './language'
import * as zh from './zh/discover'

export const {
  discoverCopy,
  KIND_FILTERS,
  TIME_FILTERS,
  SORT_ORDERS,
  WIKI_FILTERS,
  blockMessage,
  unfinishedSource,
  sourceOutcome,
  localTime,
  detailsCopy
} = live(zh, en)
