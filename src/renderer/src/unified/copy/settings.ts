import * as en from './en/settings'
import { live } from './language'
import * as zh from './zh/settings'

export type SettingsTabId = 'sources' | 'reading' | 'analysis' | 'connections' | 'appearance'

export const { SETTINGS_TAB_NAMES, settingsCopy, settingStateCopy, appearanceCopy } = live(zh, en)
