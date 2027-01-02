import type { ReactNode } from 'react'
import { SETTINGS_TAB_NAMES, type SettingsTabId } from '../copy/settings'
import { AnalysisSettings } from './analysis/AnalysisSettings'
import { AppearanceSettings } from './appearance/AppearanceSettings'
import { ConnectionsSettings } from './connections/ConnectionsSettings'
import { ReadingSettings } from './reading/ReadingSettings'
import { SourcesSettings } from './sources/SourcesSettings'

const PAGES: Readonly<Record<SettingsTabId, () => ReactNode>> = {
  sources: SourcesSettings,
  reading: ReadingSettings,
  analysis: AnalysisSettings,
  connections: ConnectionsSettings,
  appearance: AppearanceSettings
}

/** In the order of the screen. A page exists only while its tab is shown. */
export const SETTINGS_TABS = (Object.keys(PAGES) as SettingsTabId[]).map((id) => ({
  id,
  /** In the language of the moment when it is read. */
  get name() {
    return SETTINGS_TAB_NAMES[id]
  },
  Component: PAGES[id]
}))
