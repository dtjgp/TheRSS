import type { Words } from '../language'
import type * as zh from '../zh/settings'

/** The frame of the settings and the appearance page. The other pages have files of their own. */

export const SETTINGS_TAB_NAMES = {
  sources: 'Sources',
  reading: 'Reading',
  analysis: 'Analysis',
  connections: 'Integrations',
  appearance: 'Appearance'
} satisfies Words<typeof zh.SETTINGS_TAB_NAMES>

export const settingsCopy = {
  tabs: 'Settings pages',
  help: 'Help',
  loading: 'Loading the settings',
  unreadable: 'Can’t load the settings.',
  retry: 'Reload'
} satisfies Words<typeof zh.settingsCopy>

export const settingStateCopy = {
  saving: 'Saving',
  waiting: 'Still waiting',
  saved: 'Saved',
  notSaved: 'Not saved. Try again.',
  unknown: 'Can’t confirm that this was saved. You see the settings that are saved now.',
  rereading: 'Can’t confirm that this was saved. Reloading.',
  unread: 'Not confirmed yet. The saved settings cannot be read now.',
  reread: 'Reload',
  folderNotConfirmed: 'Not confirmed. The folder may have changed again. Check it again.'
} satisfies Words<typeof zh.settingStateCopy>

export const appearanceCopy = {
  theme: 'Theme',
  themeText: 'Takes effect as soon as it is saved.',
  themes: {
    system: 'Same as the system',
    light: 'Light',
    dark: 'Dark'
  },
  language: 'Language',
  languageText: 'Takes effect as soon as it is saved, without a restart.',
  zoom: 'Zoom',
  zoomText: 'Change the zoom in the menu “View”. It is kept after a restart.'
} satisfies Words<typeof zh.appearanceCopy>
