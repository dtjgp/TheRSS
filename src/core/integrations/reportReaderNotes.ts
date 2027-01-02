import { llmWikiArxivIdSchema } from '../../shared/llmWikiLibrary'
import { REPORT_READER_MAX_REFS, type ReportNote } from '../../shared/reportReader'
import {
  REPORT_READER_LIMITS,
  contentHash,
  controlReason,
  decodeText,
  normalizeText,
  ReportReadError,
  rethrowControl,
  type ReportSession,
  type ResolvedFolder
} from './reportReaderFiles'
import {
  arxivIdsIn,
  frontmatterFields,
  frontmatterList,
  plainText,
  splitFrontmatter,
  wikiNames,
  type NoteRef,
  type ParsedEdition
} from './reportReaderMarkdown'

/**
 * Resolve one paper's complete note from an explicit edition reference or a unique `arxiv_id`.
 * Identity is checked on the opened note itself; titles and file names are never identity.
 * Uniqueness needs a complete scan: any note whose header cannot be read completely, any link or
 * unsupported entry, and any folder beyond the depth limit makes the scan incomplete, and an
 * incomplete scan never yields an available note.
 */

interface ScannedNote {
  readonly path: string
  readonly name: string
  readonly arxivId: string | null
}
interface NoteScan {
  readonly notes: readonly ScannedNote[]
  readonly incomplete: boolean
}
/** The verified note file behind an available note, for target tokens. Never sent to the UI. */
export interface NoteTarget {
  readonly path: string
  readonly identity: string
  readonly sha256: string
}
export interface NoteResolution {
  readonly note: ReportNote
  readonly target?: NoteTarget
}

const DETAIL = {
  disabled: 'Note linking is turned off for this reader.',
  missing: 'No note with this arXiv ID was found in the notes folder.',
  ambiguous: 'More than one note claims this arXiv ID. TheRSS does not pick one.',
  mismatch: 'The referenced note does not record this arXiv ID.',
  unavailable: 'The note could not be read safely. Check the notes folder.',
  incomplete:
    'Some notes could not be checked completely, so the note cannot be identified uniquely.',
  outside:
    'The edition names a note that is outside the notes folder, disputed, or not usable. Another note is not substituted.',
  available: 'Read the complete note; its arXiv ID matches the selected paper.'
} as const

const SCAN_BATCH = 16

export function noteState(
  status: Exclude<ReportNote['status'], 'available'>,
  arxivId: string,
  detail: string = DETAIL[status]
): ReportNote {
  return { status, arxivId, body: '', level: null, detail }
}

function noteId(metadata: string): string | null {
  const raw = frontmatterFields(metadata).get('arxiv_id')
  const parsed = llmWikiArxivIdSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/**
 * Identity claimed by a note header. `unknown` means the header could not be established
 * completely (too long, unterminated while claiming an ID, malformed, or undecodable).
 */
export function headerIdentity(bytes: Uint8Array, truncated: boolean): string | null | 'unknown' {
  let text: string
  try {
    text = normalizeText(decodeText(bytes, truncated))
  } catch {
    return 'unknown'
  }
  const split = splitFrontmatter(text, truncated)
  if (!split) {
    if (!/^\uFEFF?---\n/u.test(text)) return null
    return truncated || /^arxiv_id[ \t]*:/mu.test(text) ? 'unknown' : null
  }
  try {
    const claimed = frontmatterFields(split.metadata).get('arxiv_id')
    const arxivId = noteId(split.metadata)
    return claimed && !arxivId ? 'unknown' : arxivId
  } catch {
    return 'unknown'
  }
}

async function scanNotes(session: ReportSession, folder: ResolvedFolder): Promise<NoteScan> {
  const files: string[] = []
  let incomplete = false
  let visited = 0
  const visit = async (directory: string, depth: number): Promise<void> => {
    for (const entry of await session.list(directory)) {
      if (++visited > REPORT_READER_LIMITS.dirEntries) throw new ReportReadError('oversize')
      if (entry.name.startsWith('.')) continue
      const path = `${directory}/${entry.name}`
      if (entry.type === 'directory') {
        if (depth >= REPORT_READER_LIMITS.noteDepth) incomplete = true
        else await visit(path, depth + 1)
      } else if (entry.type === 'symlink') {
        // A link may lead to notes; it is never followed, so the scan cannot be complete.
        incomplete = true
      } else if (entry.name.endsWith('.md')) {
        if (entry.type === 'file') files.push(path)
        else incomplete = true
      }
    }
  }
  await visit(folder.path, 1)
  const notes: ScannedNote[] = []
  for (let offset = 0; offset < files.length; offset += SCAN_BATCH) {
    // Settle the whole batch so no read is still running when a control failure is rethrown.
    const batch = await Promise.allSettled(
      files.slice(offset, offset + SCAN_BATCH).map(async (path) => {
        const head = await session.readFile(path, REPORT_READER_LIMITS.headerBytes, 'prefix')
        return { path, identity: headerIdentity(head.bytes, head.truncated) }
      })
    )
    for (const settled of batch) {
      if (settled.status === 'rejected') rethrowControl(settled.reason)
    }
    for (const [index, settled] of batch.entries()) {
      const path = files[offset + index]!
      const name = path.split('/').at(-1)!.replace(/\.md$/u, '')
      const identity = settled.status === 'fulfilled' ? settled.value.identity : 'unknown'
      if (identity === 'unknown') incomplete = true
      notes.push({ path, name, arxivId: identity === 'unknown' ? null : identity })
    }
  }
  return { notes, incomplete }
}

function levelOf(metadata: string, path: string): 'L1' | 'L2' | null {
  const declared = /^l([12])$/iu.exec(frontmatterFields(metadata).get('level') ?? '')?.[1]
  if (declared) return `L${declared}` as 'L1' | 'L2'
  if (path.includes('/L1_Deep_Read/')) return 'L1'
  if (path.includes('/L2_Structured/')) return 'L2'
  return null
}

/** Open the complete note and verify its own identity before returning any content. */
async function openNote(
  session: ReportSession,
  path: string,
  arxivId: string
): Promise<NoteResolution> {
  let content: string
  let target: NoteTarget
  try {
    const read = await session.readFile(path, REPORT_READER_LIMITS.noteBytes)
    content = normalizeText(decodeText(read.bytes))
    target = {
      path,
      identity: `${read.stat.dev}:${read.stat.ino}`,
      sha256: contentHash(read.bytes)
    }
  } catch (error) {
    rethrowControl(error)
    const reason = error instanceof ReportReadError ? error.reason : 'unsafe'
    return { note: noteState(reason === 'missing' ? 'missing' : 'unavailable', arxivId) }
  }
  let split: ReturnType<typeof splitFrontmatter>
  let actual: string | null
  try {
    split = splitFrontmatter(content)
    actual = split ? noteId(split.metadata) : null
  } catch {
    return { note: noteState('mismatch', arxivId) }
  }
  if (!split || actual !== arxivId) return { note: noteState('mismatch', arxivId) }
  const { metadata, body } = split
  const fields = frontmatterFields(metadata)
  const title =
    plainText(fields.get('title') ?? '', 1_000) ||
    plainText(/^#[ \t]+(.+)$/mu.exec(body)?.[1] ?? '', 1_000)
  const tags = frontmatterList(metadata, 'tags')
  const projects = frontmatterList(metadata, 'projects')
  const related = arxivIdsIn(body)
    .filter((id) => id !== arxivId)
    .slice(0, REPORT_READER_MAX_REFS)
  const links = wikiNames(body)
  return {
    note: {
      status: 'available',
      arxivId,
      body,
      level: levelOf(metadata, path),
      ...(title ? { title } : {}),
      ...(tags.length ? { tags } : {}),
      ...(projects.length ? { projects } : {}),
      ...(related.length ? { related } : {}),
      ...(links.length ? { links } : {}),
      detail: DETAIL.available
    },
    target
  }
}

/**
 * Explicit edition references win; a scan by `arxiv_id` is used only when none exists. A named
 * note that is rejected or missing is reported and never replaced by another note. Either
 * way the target must be one of the scanned notes, the scan must be complete, no other scanned
 * note may claim the same ID, and the edition must not give the target to another paper. That is
 * asked before the target is opened.
 */
export async function resolveNote(
  session: ReportSession,
  folder: ResolvedFolder | null,
  refs: readonly NoteRef[],
  arxivId: string,
  contested?: ParsedEdition['contested']
): Promise<NoteResolution> {
  const state = (status: Exclude<ReportNote['status'], 'available'>, detail?: string) => ({
    note: noteState(status, arxivId, detail)
  })
  if (refs.some(({ kind }) => kind === 'rejected')) return state('unavailable', DETAIL.outside)
  if (!folder) return state('missing')
  let scan: NoteScan
  try {
    scan = await scanNotes(session, folder)
  } catch (error) {
    if (controlReason(error)) throw error
    return state('unavailable')
  }
  if (scan.incomplete) return state('unavailable', DETAIL.incomplete)
  const scanned = new Set(scan.notes.map(({ path }) => path))
  const explicit = new Set<string>()
  for (const ref of refs) {
    if (ref.kind === 'path') {
      if (!ref.path.startsWith(`${folder.path}/`)) return state('unavailable', DETAIL.outside)
      if (!scanned.has(ref.path)) return state('missing')
      explicit.add(ref.path)
    } else if (ref.kind === 'name') {
      const named = scan.notes.filter(({ name }) => name === ref.name)
      if (named.length > 1) return state('ambiguous')
      if (named[0]) explicit.add(named[0].path)
      else if (ref.designated) return state('missing')
    }
  }
  if (explicit.size > 1) return state('ambiguous')
  const claimed = scan.notes.filter((note) => note.arxivId === arxivId)
  const [target] = explicit.size ? [...explicit] : claimed.map(({ path }) => path)
  if (!explicit.size && claimed.length > 1) return state('ambiguous')
  if (!target) return state('missing')
  if (contested?.(arxivId, target)) return state('unavailable', DETAIL.outside)
  const resolution = await openNote(session, target, arxivId)
  if (resolution.note.status === 'available' && claimed.some(({ path }) => path !== target))
    return state('ambiguous')
  return resolution
}
