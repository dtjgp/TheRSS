import type { ReaderSourceOrigin } from '../../../../../shared/readerWorkspace'
import { FOLDER_VARIABLE } from '../constants'
import type { Words } from '../language'
import type * as zh from '../zh/reading'

export const readingSettingsCopy = {
  folder: 'Report folder',
  noFolder: 'No folder chosen',
  states: {
    ready: 'Available',
    unavailable: 'Not available. The folder may be moved, renamed or disconnected.',
    replaced: 'Another folder is in its place now. It is read only after you confirm it.',
    disabled: 'Not in use',
    unconfigured: 'No folder chosen'
  },
  origin: (origin: ReaderSourceOrigin) => ORIGINS[origin],
  environment: `The folder comes from the environment variable ${FOLDER_VARIABLE}. Changing the folder here has no effect now.`,
  choose: 'Choose',
  change: 'Change',
  recheck: 'Check again',
  confirm: 'Use the current folder',
  stop: 'Stop using',
  resume: 'Use again',
  failed: 'Can’t load the reading settings.',
  retry: 'Reload',

  stopTitle: 'Stop using the report folder?',
  stopText:
    'Saved items, notes and projects are not deleted, and the report folder does not change.',
  stopLater: 'You can use it again here later.',
  cancel: 'Cancel',

  inherit: 'Use the knowledge base folder',
  inherited: 'The knowledge base folder of “Integrations” is in use.',
  inheritText:
    'Clears the folder that was chosen here and uses the knowledge base folder of “Integrations”.',
  noWiki: 'No knowledge base chosen',
  wikiLoading: 'Loading the knowledge base folder',
  wikiUnread: 'Can’t load the knowledge base folder.',
  inheritNow: 'Use knowledge base folder',

  switches: {
    daily: { name: 'Daily report', text: 'Shows the daily reports in “Today”.' },
    weekly: { name: 'Weekly report', text: 'Shows the weekly reports in “Weekly”.' },
    linkNotes: {
      name: 'Linked notes',
      text: 'When this is off, papers do not show their full note.'
    }
  },

  format: 'Report format',
  formatText: 'Applies to all reports.',
  formats: {
    auto: 'Automatic',
    json: 'JSON only',
    markdown: 'Markdown only'
  },

  advanced: 'Advanced: subfolders',
  foldersText: 'Relative paths inside the report folder. Empty means automatic.',
  folders: {
    dailyDir: 'Daily report subfolder',
    weeklyDir: 'Weekly report subfolder',
    notesDir: 'Notes subfolder'
  },
  automatic: 'Automatic',
  stored: (path: string | null) => `Saved now: ${path ?? 'automatic'}`,
  invalidFolder: 'Enter relative paths inside the report folder',
  save: 'Save'
} satisfies Words<typeof zh.readingSettingsCopy>

const ORIGINS: Readonly<Record<ReaderSourceOrigin, string | null>> = {
  env: `From the environment variable ${FOLDER_VARIABLE}`,
  'reader-custom': 'From the folder chosen here',
  'wiki-custom': 'From the knowledge base folder',
  disabled: null,
  unconfigured: null
}
