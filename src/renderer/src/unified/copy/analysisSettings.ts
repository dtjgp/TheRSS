import * as en from './en/analysisSettings'
import { live } from './language'
import * as zh from './zh/analysisSettings'

export const { interestsCopy, defaultRunnerCopy, providerCopy } = live(zh, en)
