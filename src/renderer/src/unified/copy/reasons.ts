import * as en from './en/reasons'
import { live } from './language'
import * as zh from './zh/reasons'

export const { matchReasonText, matchReasonsText, sourceProblemText } = live(zh, en)
