import { constants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  llmWikiArxivIdSchema,
  llmWikiBatchStatusRequestSchema,
  llmWikiBatchStatusResponseSchema,
  llmWikiLibraryStatusSchema,
  type LlmWikiBatchStatusRequest,
  type LlmWikiBatchStatusResponse,
  type LlmWikiLibraryStatus
} from '../../shared/llmWikiLibrary'
import { isSafeLlmWikiRelativePath } from '../../shared/llmWikiPromotion'
import { assertSafePathChain, assertSafeVaultRoot, vaultRootResolver } from './llmWikiVaultPaths'
import { requireWanted, type StillWanted } from '../stillWanted'

const MAX_FILES = 5_000
const HEADER_BYTES = 16_384
const NOTE_PREFIX = /^Literature\/Paper_Notes\/(?:L1_Deep_Read|L2_Structured)\/.+\.md$/u
type Entry = { id: string; path: string; fields: Record<string, string | null>; note: boolean }
type Scan = {
  configuredRoot: string
  generation: number
  root: string
  entries: Entry[]
  checkedAt: string
  incomplete: boolean
  recorded?: Promise<Recorded>
}
/** The recorded papers, and how each linked note was when its status was found. */
type Recorded = {
  readonly ids: ReadonlySet<string>
  readonly papers: ReadonlyMap<string, { readonly stamp: string; readonly isRecorded: boolean }>
}

function scalar(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed || trimmed === 'null' || trimmed === '~') return null
  if (trimmed.length > 512) throw new Error('Oversized metadata')
  if (trimmed.startsWith('"')) return JSON.parse(trimmed) as string
  if (trimmed.startsWith("'") && trimmed.endsWith("'"))
    return trimmed.slice(1, -1).replaceAll("''", "'")
  return trimmed
}

async function header(root: string, path: string): Promise<Record<string, string | null>> {
  await assertSafePathChain(root, path, 'file')
  const file = await open(join(root, path), constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    if (!(await file.stat()).isFile()) throw new Error('Not a file')
    const bytes = Buffer.alloc(HEADER_BYTES)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    const text = bytes.subarray(0, bytesRead).toString('utf8').replaceAll('\r\n', '\n')
    const match = /^---\n([\s\S]*?)\n---(?:\n|$)/u.exec(text)
    if (!match) throw new Error('Missing bounded frontmatter')
    const fields: Record<string, string | null> = {}
    for (const line of match[1]!.split('\n')) {
      const entry = /^(arxiv_id|paper_note|level|status):[ \t]*(.*)$/u.exec(line)
      if (!entry) continue
      if (entry[1]! in fields) throw new Error('Duplicate metadata field')
      fields[entry[1]!] = scalar(entry[2]!)
    }
    return fields
  } finally {
    await file.close()
  }
}

function linkedNote(value: string): string {
  const path =
    value.startsWith('[[') && value.endsWith(']]') ? value.slice(2, -2).split('|')[0]! : value
  const withExtension = path.endsWith('.md') ? path : `${path}.md`
  if (!isSafeLlmWikiRelativePath(withExtension) || !NOTE_PREFIX.test(withExtension))
    throw new Error('Unsafe linked note')
  return withExtension
}

const UNAVAILABLE_REASON =
  'llm-wiki paper metadata is unavailable or unsafe. Recheck the local vault.'

function emptyStatus(arxivId: string, checkedAt: string): LlmWikiLibraryStatus {
  return {
    arxivId,
    status: 'unavailable',
    checkedAt,
    recordPath: null,
    notePath: null,
    level: null,
    readStatus: null,
    reason: UNAVAILABLE_REASON
  }
}

/** Resolve one arXiv ID against an existing scan; per-paper failures stay isolated. */
async function resolveStatus(scan: Scan, arxivId: string): Promise<LlmWikiLibraryStatus> {
  const base: LlmWikiLibraryStatus = { ...emptyStatus(arxivId, scan.checkedAt), reason: null }
  try {
    const matching = scan.entries.filter((entry) => entry.id === arxivId)
    const records = matching.filter((entry) => !entry.note)
    const notes = matching.filter((entry) => entry.note)
    if (records.length > 1 || notes.length > 1)
      return {
        ...base,
        status: 'ambiguous',
        reason: 'Multiple llm-wiki records match this arXiv ID.'
      }
    const record = records[0]
    const explicit = record?.fields.paper_note
    const notePath = explicit ? linkedNote(explicit) : (notes[0]?.path ?? null)
    if (!record && !notePath)
      return {
        ...base,
        status: scan.incomplete ? 'unavailable' : 'not-found',
        reason: scan.incomplete
          ? 'Some paper metadata could not be checked. Recheck the local vault.'
          : null
      }
    base.recordPath = record?.path ?? null
    base.notePath = notePath
    if (notePath) {
      let fields: Record<string, string | null>
      try {
        fields = await header(scan.root, notePath)
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
          return {
            ...base,
            status: 'note-missing',
            reason: 'The linked paper note is missing. TheRSS has not changed it.'
          }
        throw error
      }
      const noteId = fields.arxiv_id ? llmWikiArxivIdSchema.parse(fields.arxiv_id) : null
      if (noteId && noteId !== arxivId) throw new Error('Conflicting note identity')
      base.level = notePath.includes('/L1_Deep_Read/') ? 'L1' : 'L2'
      base.readStatus = ['unread', 'reading', 'read'].includes(fields.status ?? '')
        ? (fields.status as LlmWikiLibraryStatus['readStatus'])
        : null
    }
    return llmWikiLibraryStatusSchema.parse({ ...base, status: 'recorded' })
  } catch {
    return emptyStatus(arxivId, scan.checkedAt)
  }
}

/** The linked note that decides the status of a paper, when there is exactly one. */
function noteOf(entries: readonly Entry[]): string | null {
  try {
    const linked = entries.find((entry) => !entry.note)?.fields.paper_note
    return linked ? linkedNote(linked) : (entries.find((entry) => entry.note)?.path ?? null)
  } catch {
    return null
  }
}

/** Changes when the note, or a folder on the way to it, is changed, moved or replaced. */
async function stampOf(
  root: string,
  path: string,
  folders: Map<string, Promise<string>>
): Promise<string> {
  const identity = async (relative: string): Promise<string> => {
    const stat = await lstat(join(root, relative), { bigint: true }).catch(() => null)
    if (!stat) return 'missing'
    const file = stat.isFile() ? `:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}` : ''
    return `${stat.dev}:${stat.ino}:${stat.mode}${file}`
  }
  const parts = [identity(path)]
  for (let folder = dirname(path); folder !== '.'; folder = dirname(folder)) {
    const known = folders.get(folder) ?? identity(folder)
    folders.set(folder, known)
    parts.push(known)
  }
  return (await Promise.all(parts)).join(' ')
}

/**
 * The identifiers with the status `recorded`, each resolved like a single one. A single status
 * reads the linked note each time. Here only a note that changed is read again, so that both agree
 * also while the scan is kept. The same set comes back when nothing changed.
 */
async function resolveRecorded(scan: Scan, known: Recorded | null): Promise<Recorded> {
  const byId = new Map<string, Entry[]>()
  for (const entry of scan.entries) byId.set(entry.id, [...(byId.get(entry.id) ?? []), entry])
  const folders = new Map<string, Promise<string>>()
  const papers = new Map<string, { stamp: string; isRecorded: boolean }>()
  const all = [...byId]
  for (let offset = 0; offset < all.length; offset += 64)
    await Promise.all(
      all.slice(offset, offset + 64).map(async ([id, entries]) => {
        const note = noteOf(entries)
        // Before the note is read, so that a change during the read is seen the next time.
        const stamp = note ? await stampOf(scan.root, note, folders) : ''
        const before = known?.papers.get(id)
        const isRecorded =
          before?.stamp === stamp
            ? before.isRecorded
            : (await resolveStatus({ ...scan, entries }, id)).status === 'recorded'
        papers.set(id, { stamp, isRecorded })
      })
    )
  const ids = [...papers].filter(([, { isRecorded }]) => isRecorded).map(([id]) => id)
  const isSame = known?.ids.size === ids.length && ids.every((id) => known.ids.has(id))
  return { ids: isSame ? known.ids : new Set(ids), papers }
}

/** Read-only, bounded metadata cache. It neither indexes note bodies nor owns durable vault state. */
export class LlmWikiLibrary {
  private readonly resolveRoot: () => string
  private readonly now: () => Date
  private cached: Scan | undefined
  private pending:
    { configuredRoot: string; generation: number; promise: Promise<Scan> } | undefined
  private generation = 0
  constructor(
    private readonly options: {
      vaultRoot?: string
      resolveVaultRoot?: () => string
      openExternal: (url: string) => Promise<void>
      now?: () => Date
    }
  ) {
    this.resolveRoot = vaultRootResolver(options)
    this.now = options.now ?? (() => new Date())
  }
  /** Resolve up to LLM_WIKI_BATCH_MAX_IDS papers from at most one vault scan. */
  async statusBatch(candidate: LlmWikiBatchStatusRequest): Promise<LlmWikiBatchStatusResponse> {
    const request = llmWikiBatchStatusRequestSchema.parse(candidate)
    let scan: Scan | undefined
    try {
      scan = await this.scan(request.refresh ?? false)
    } catch {
      scan = undefined
    }
    const checkedAt = scan?.checkedAt ?? this.now().toISOString()
    const statuses: Record<string, LlmWikiLibraryStatus> = {}
    for (const arxivId of request.arxivIds)
      statuses[arxivId] = scan
        ? await resolveStatus(scan, arxivId)
        : emptyStatus(arxivId, checkedAt)
    return llmWikiBatchStatusResponseSchema.parse({ checkedAt, statuses })
  }
  /**
   * Every recorded paper of the selected vault as it is now. Null when it cannot be read. The scan
   * of a vault that is no longer selected says nothing, also when it failed. Then the present one is
   * read, but only once. A caller whose window was left ends at its next wait, before it looks for
   * the selection again. The scan goes on for the other callers.
   */
  async recordedIds(stillWanted?: StillWanted): Promise<ReadonlySet<string> | null> {
    for (let reads = 0; reads < 2; reads += 1) {
      const { generation } = this
      const found = await this.readRecorded(stillWanted).catch(() => null)
      requireWanted(stillWanted)
      if (found ? this.isCurrent(found.scan) : generation === this.generation)
        return found && found.ids
    }
    return null
  }
  private async readRecorded(
    stillWanted: StillWanted | undefined
  ): Promise<{ scan: Scan; ids: ReadonlySet<string> }> {
    const scan = await this.scan(false)
    requireWanted(stillWanted)
    const known = scan.recorded
    scan.recorded = (known ?? Promise.resolve(null)).then((found) => resolveRecorded(scan, found))
    return { scan, ids: (await scan.recorded).ids }
  }
  private isCurrent({ generation, configuredRoot }: Scan): boolean {
    try {
      return generation === this.generation && this.resolveRoot() === configuredRoot
    } catch {
      return false
    }
  }
  /** Drop observed vault state, including a scan that is still running. */
  clearCache(): void {
    this.cached = undefined
    this.pending = undefined
    this.generation += 1
  }
  async open(candidate: string): Promise<{ opened: true }> {
    const arxivId = llmWikiArxivIdSchema.parse(candidate)
    let scan: Scan
    try {
      scan = await this.scan(true)
    } catch {
      throw new Error(UNAVAILABLE_REASON)
    }
    const status = await resolveStatus(scan, arxivId)
    if (status.status !== 'recorded')
      throw new Error(status.reason ?? `The llm-wiki record is ${status.status}.`)
    const path = status.notePath ?? status.recordPath
    if (!path) throw new Error('No llm-wiki paper note or record is available.')
    if (scan.generation !== this.generation || this.resolveRoot() !== scan.configuredRoot)
      throw new Error('The llm-wiki vault changed. Try opening the note again.')
    await assertSafePathChain(scan.root, path, 'file')
    if (scan.generation !== this.generation || this.resolveRoot() !== scan.configuredRoot)
      throw new Error('The llm-wiki vault changed. Try opening the note again.')
    const url = new URL('obsidian://open')
    // The exact validated absolute path disambiguates two vaults with the same name.
    url.searchParams.set('path', join(scan.root, path))
    try {
      await this.options.openExternal(url.toString())
    } catch {
      throw new Error('Obsidian could not be opened. Check that it is installed.')
    }
    return { opened: true }
  }
  private async scan(refresh: boolean): Promise<Scan> {
    const configuredRoot = this.resolveRoot()
    if (
      (this.cached && this.cached.configuredRoot !== configuredRoot) ||
      (this.pending && this.pending.configuredRoot !== configuredRoot)
    )
      this.clearCache()
    if (
      !refresh &&
      this.cached &&
      this.now().getTime() - Date.parse(this.cached.checkedAt) < 30_000
    )
      return this.cached
    if (!this.pending) {
      const generation = this.generation
      const promise = this.readScan(configuredRoot, generation)
      const pending = { configuredRoot, generation, promise }
      this.pending = pending
      void promise
        .finally(() => {
          if (this.pending === pending) this.pending = undefined
        })
        .catch(() => undefined)
    }
    const active = this.pending
    const scan = await active.promise
    if (active.generation === this.generation && scan.configuredRoot === configuredRoot)
      this.cached = scan
    return scan
  }
  private async readScan(configuredRoot: string, generation: number): Promise<Scan> {
    const root = await assertSafeVaultRoot(configuredRoot)
    for (const path of ['AGENTS.md', '_schema.md']) await assertSafePathChain(root, path, 'file')
    const paths: { path: string; note: boolean }[] = []
    let incomplete = false
    let visited = 0
    const visit = async (directory: string, note: boolean): Promise<void> => {
      await assertSafePathChain(root, directory, 'directory')
      for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
        if (++visited > MAX_FILES) throw new Error('Vault metadata count limit')
        const path = `${directory}/${entry.name}`
        if (entry.isSymbolicLink()) {
          incomplete = true
          continue
        }
        if (entry.isDirectory()) await visit(path, note)
        else if (entry.isFile() && entry.name.endsWith('.md') && (!note || NOTE_PREFIX.test(path)))
          paths.push({ path, note })
      }
    }
    await visit('raw/paper_records', false)
    await visit('Literature/Paper_Notes', true)
    const entries: Entry[] = []
    for (let offset = 0; offset < paths.length; offset += 16) {
      await Promise.all(
        paths.slice(offset, offset + 16).map(async ({ path, note }) => {
          try {
            const fields = await header(root, path)
            const id = llmWikiArxivIdSchema.safeParse(fields.arxiv_id)
            if (id.success) entries.push({ id: id.data, path, fields, note })
            else if (fields.arxiv_id) incomplete = true
          } catch {
            incomplete = true
          }
        })
      )
    }
    return {
      configuredRoot,
      generation,
      root,
      entries,
      checkedAt: this.now().toISOString(),
      incomplete
    }
  }
}
