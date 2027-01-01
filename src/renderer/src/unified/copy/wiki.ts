import * as en from './en/wiki'
import { live } from './language'
import * as zh from './zh/wiki'

export const {
  wikiCopy,
  itemKindNames,
  localTime,
  receiptHeading,
  evidenceText,
  wikiMatchText,
  wikiRowText
} = live(zh, en)
