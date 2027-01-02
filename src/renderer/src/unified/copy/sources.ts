import * as en from './en/sources'
import { live } from './language'
import * as zh from './zh/sources'

export interface SourceStatusText {
  readonly text: string
  readonly isProblem: boolean
}

export const { sourcesCopy, sourceRole, sourceBasis, sourceStatus, contentDate } = live(zh, en)
