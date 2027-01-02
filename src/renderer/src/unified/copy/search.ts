import * as en from './en/search'
import { live } from './language'
import * as zh from './zh/search'

export const { searchCopy, searchDay, resultCopy, recordCopy, commandCopy, localDay } = live(zh, en)
