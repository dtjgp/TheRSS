import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { lstat, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/**
 * A synthetic llm-wiki for the isolated trial and the desktop tests. It has the files that the real
 * promotion and Inbox adapters check before they write. Every rule, page and template is invented.
 */

/** The adapters compare this file with a trusted checksum. The trial never starts it. */
const LEASE_SCRIPT = `"""Synthetic lease script. TheRSS checks its checksum; the trial never runs it."""
raise SystemExit("synthetic lease script")
`

export const SYNTHETIC_LEASE_SCRIPT_SHA256 = createHash('sha256').update(LEASE_SCRIPT).digest('hex')

const page = (type, title) =>
  `---\ntype: ${type}\ndate: 2026-01-01\nupdated: 2026-01-01\ntags:\n  - type/${type}\nrelated: []\n---\n# ${title}\n`

const SCOPES = {
  schema_version: 1,
  terminal_statuses: ['completed', 'partial', 'blocked', 'no-change', 'no-source', 'skipped'],
  automations: {
    'therss-paper-promotion': {
      source: 'TheRSS synthetic trial',
      lock_scopes: [
        'Automation_Conversations',
        'Literature/Paper_Notes',
        'Topics',
        'raw/papers',
        'raw/paper_records',
        'index.md',
        'log.md'
      ]
    },
    'therss-inbox-capture': {
      source: 'TheRSS synthetic trial',
      lock_scopes: ['Automation_Conversations', 'Inbox', 'log.md']
    }
  }
}

const FILES = {
  'AGENTS.md': '# Synthetic vault rules\n',
  '_schema.md': '# Synthetic schema\n',
  'System/SOPs/ArXiv_Paper_Record_Pipeline.md': '# Synthetic arXiv pipeline\n',
  'System/Reference/Operations/Vault_Write_Governance.md': '# Synthetic write governance\n',
  'System/Scripts/automation_runtime.py': LEASE_SCRIPT,
  'System/Configs/Automation_Runtime_Scopes.json': `${JSON.stringify(SCOPES, null, 2)}\n`,
  'Templates/Paper_Note_L1.md': '---\nlevel: L1\n---\n# L1 template\n',
  'Templates/Paper_Note_L2.md': '---\nlevel: L2\n---\n# L2 template\n',
  'Literature/Paper_Notes/Paper_Notes_Index.md': '# Paper notes\n',
  'Topics/Edge_AI.md': page('topic', 'Edge AI'),
  'Topics/Methods/Structured_Pruning.md': page('method', 'Structured Pruning'),
  'index.md': '# Synthetic vault index\n',
  'log.md': '# Log\n'
}

const FOLDERS = [
  'Automation_Conversations',
  'Inbox',
  'raw/papers',
  'raw/paper_records',
  'Literature/Paper_Notes/L1_Deep_Read/Model_Compression',
  'Literature/Paper_Notes/L2_Structured/Model_Compression'
]

async function exists(path) {
  return lstat(path).then(
    (stat) => stat,
    (error) => {
      if (error.code === 'ENOENT') return null
      throw error
    }
  )
}

/** Creates one real folder below `root`, level by level. A link in the way is an error. */
async function folder(root, relPath) {
  let current = root
  for (const part of relPath.split('/')) {
    current = join(current, part)
    const stat = await exists(current)
    if (!stat) await mkdir(current)
    else if (!stat.isDirectory()) throw new Error(`Not a real folder: ${relPath}`)
  }
}

export async function writeSyntheticWikiVault(root) {
  // All targets are checked first, so a refused vault is not half written.
  for (const relPath of Object.keys(FILES))
    if (await exists(join(root, relPath)))
      throw new Error(`Synthetic vault file already exists: ${relPath}`)
  for (const relPath of FOLDERS) await folder(root, relPath)
  for (const [relPath, content] of Object.entries(FILES)) {
    if (relPath.includes('/')) await folder(root, dirname(relPath))
    await writeFile(join(root, relPath), Buffer.from(content), { flag: 'wx' })
  }
}
