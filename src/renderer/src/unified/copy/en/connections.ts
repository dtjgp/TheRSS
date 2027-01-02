import type { LlmWikiDiagnosticCheck } from '../../../../../shared/llmWikiSettings'
import type { WikiDiagnostics } from '../../../../../shared/unifiedSettings'
import { FOLDER_VARIABLE } from '../constants'
import type { Words } from '../language'
import type * as zh from '../zh/connections'
import { localTime } from './wiki'

export const connectionsCopy = {
  obsidian: 'Open reports in Obsidian',
  obsidianText: 'This does not affect the notes of papers in the knowledge base.',

  wiki: 'Knowledge base folder',
  unread: 'Can’t load the knowledge base folder.',
  retry: 'Reload',
  states: {
    unselected: 'No knowledge base chosen',
    unchecked: 'Saved, not checked yet',
    ready: 'Available',
    incomplete: 'Incomplete',
    unavailable: 'Not available'
  },
  origins: {
    env: `From the environment variable ${FOLDER_VARIABLE}`,
    custom: 'From the folder you chose',
    default: 'From the default location'
  },
  defaultPlace: 'Default location',
  environment: `The folder comes from the environment variable ${FOLDER_VARIABLE}. To change it here, delete the variable and restart TheRSS.`,
  choose: 'Choose',
  restore: 'Use default location',
  clear: 'Clear choice',
  recheck: 'Check again',
  checking: 'Checking',
  checks: 'Results of the check',
  checkedAt: (time: string) => `Checked on ${localTime(time)}`,
  remedy: (text: string) => `What to do: ${text}`,

  mcp: 'Local tools (MCP)',
  mcpText:
    'Other tools on this Mac can read what TheRSS has saved through MCP. They can’t change it. This is only information, there is no switch.',
  mcpTools: 'Available tools:',
  mcpFacts: [
    'The answers contain no keys.',
    'list_today_items returns data of the old Today feature, not the new daily report.',
    'By default, the database of the installed TheRSS is read.',
    'See “Help” for how to set it up.'
  ]
} satisfies Words<typeof zh.connectionsCopy>

interface CheckText {
  readonly text: string
  readonly remedy: string | null
}

const RULES = 'AGENTS.md and _schema.md'
const FOLDERS = 'raw/paper_records and Literature/Paper_Notes'
const PASSED: Readonly<Record<string, string>> = {
  'vault-root': 'The knowledge base folder can be read.',
  'required-files': `The rule files are there: ${RULES}.`,
  'paper-directories': `The paper folders are there: ${FOLDERS}.`
}
const PROBLEMS: Readonly<Record<string, CheckText>> = {
  'vault-root': {
    text: 'The knowledge base folder is not available: it does not exist, can’t be read, is not a folder, or has a symbolic link in its path.',
    remedy: 'Choose the actual knowledge base folder and check its permissions.'
  },
  'required-files': {
    text: `Rule files are missing or can’t be read. Needed: ${RULES}.`,
    remedy:
      'Choose the knowledge base folder that has these two files. TheRSS does not create them.'
  },
  'paper-directories': {
    text: `Paper folders are missing or can’t be read. Needed: ${FOLDERS}.`,
    remedy:
      'Create the missing folders in the knowledge base, or choose one that has them. TheRSS does not create them.'
  },
  'env-override': {
    text: `The environment variable ${FOLDER_VARIABLE} is in use, so the saved folder has no effect now.`,
    remedy: 'To use the saved folder, delete the variable and restart TheRSS.'
  }
}
const UNKNOWN: CheckText = {
  text: 'One check did not pass, for an unknown reason.',
  remedy: 'Look at the folder, then check again.'
}

export function checkText(
  { id, status }: Pick<LlmWikiDiagnosticCheck, 'id' | 'status'>,
  origin: WikiDiagnostics['origin']
): CheckText {
  if (status === 'ok') return { text: PASSED[id] ?? 'One check passed.', remedy: null }
  if (id === 'vault-root' && origin === 'env')
    return {
      text: PROBLEMS[id]!.text,
      remedy: `Set the environment variable ${FOLDER_VARIABLE} to the actual knowledge base folder, or delete it, then restart TheRSS.`
    }
  return PROBLEMS[id] ?? UNKNOWN
}
