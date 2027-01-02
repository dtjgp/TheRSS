import * as en from './en/reading'
import { live } from './language'
import * as zh from './zh/reading'

export { FOLDER_VARIABLE } from './constants'

export const { readingSettingsCopy } = live(zh, en)
