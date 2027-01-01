import { llmWikiDailyExportV1Schema } from '../../shared/llmWikiDaily'
import { reportWeeklyExportV1Schema, type ReportReaderQuery } from '../../shared/reportReader'
import {
  REPORT_READER_LIMITS,
  decodeText,
  normalizeText,
  rethrowControl,
  type ReportSession
} from './reportReaderFiles'
import {
  ReportLimitError,
  disputedIn,
  mergeNoteRefs,
  notePathRef,
  plainText,
  splitFrontmatter,
  type LinkContext,
  type NoteRef,
  type ParsedEdition,
  type ParsedPaper
} from './reportReaderMarkdown'

/** Versioned JSON exports and their optional same-date Markdown companion. No path leaves here. */

type Kind = ReportReaderQuery['kind']

export const PREFIX = { daily: 'ArXiv_Daily_', weekly: 'ArXiv_Weekly_' } as const

export function fileName(kind: Kind, date: string, ext: 'json' | 'md'): string {
  return `${PREFIX[kind]}${date}.${ext}`
}

function jsonNoteRefs(notePath: string | null | undefined, context: LinkContext) {
  return typeof notePath === 'string' ? [notePathRef(notePath, context.notePrefixes)] : []
}

function jsonPaper(
  paper: {
    arxivId: string
    title: string
    priority: ParsedPaper['priority']
    score: number | null
    reason: string | null
    notePath?: string | null | undefined
  },
  context: LinkContext,
  sourceDate?: string | null
): ParsedPaper {
  const noteRefs = jsonNoteRefs(paper.notePath, context)
  return {
    arxivId: paper.arxivId,
    title: plainText(paper.title, 1_000) || paper.arxivId,
    priority: paper.priority,
    score: paper.score,
    reason: paper.reason ? plainText(paper.reason, 2_000) || null : null,
    ...(sourceDate ? { sourceDate } : {}),
    ...(noteRefs.length ? { hasNoteReference: true } : {}),
    noteRefs
  }
}

/**
 * Parse the original JSON text exactly as stored: no line-ending or control-character
 * normalization happens first, so a raw control character inside a string stays invalid JSON.
 */
export function parseJsonEdition(
  kind: Kind,
  content: string,
  date: string,
  folder: string,
  context: LinkContext
): ParsedEdition {
  const raw: unknown = JSON.parse(content)
  if (kind === 'daily') {
    const parsed = llmWikiDailyExportV1Schema.parse(raw)
    if (parsed.date !== date) throw new Error('Export date mismatch')
    if (parsed.digestPath && parsed.digestPath !== `${folder}/${fileName(kind, date, 'md')}`)
      throw new Error('Export digest path mismatch')
    return {
      status:
        parsed.runStatus === 'completed' && parsed.selected === 0 ? 'no-results' : parsed.runStatus,
      selected: parsed.selected,
      scanned: parsed.scannedScope ? null : parsed.scanned,
      papers: parsed.papers.map((paper) => jsonPaper(paper, context))
    }
  }
  const parsed = reportWeeklyExportV1Schema.parse(raw)
  if (parsed.date !== date) throw new Error('Export date mismatch')
  if (parsed.papers.some(({ sourceDate }) => sourceDate && sourceDate > date))
    throw new Error('A weekly paper cites a daily edition after the week')
  return {
    status:
      parsed.runStatus === 'completed' && parsed.papers.length === 0
        ? 'no-results'
        : parsed.runStatus,
    selected: parsed.selected,
    scanned: parsed.scanned,
    coverageStart: parsed.coverageStart,
    coverageEnd: parsed.coverageEnd,
    ...(parsed.executedAt ? { executedAt: parsed.executedAt } : {}),
    papers: parsed.papers.map((paper) => jsonPaper(paper, context, paper.sourceDate))
  }
}

/** Whether both list the same papers, each of them once. */
export function sameIds(left: readonly ParsedPaper[], right: readonly ParsedPaper[]): boolean {
  const ids = new Set(left.map(({ arxivId }) => arxivId))
  const others = new Set(right.map(({ arxivId }) => arxivId))
  return (
    ids.size === left.length &&
    others.size === right.length &&
    ids.size === others.size &&
    right.every(({ arxivId }) => ids.has(arxivId))
  )
}

export interface Companion {
  /** Empty unless the digest matches the export. */
  readonly body: string
  readonly digest: ParsedEdition
  readonly matches: boolean
}

/** All a digest says about each paper's note; repeated entries of a paper add up. */
function digestRefs(digest: ParsedEdition): Map<string, NoteRef[]> {
  const refs = new Map<string, NoteRef[]>()
  const listed = digest.papers.map(({ arxivId, noteRefs }) => [arxivId, noteRefs] as const)
  for (const [arxivId, named] of [...listed, ...(digest.unlisted ?? [])])
    refs.set(arxivId, [...(refs.get(arxivId) ?? []), ...named])
  return refs
}

/**
 * Keep the note designations of a digest that does not match its export. The digest is not shown
 * and adds no papers, but a note it designates otherwise, or cannot name, is still in dispute.
 */
export function withHiddenDigest(
  edition: ParsedEdition,
  digest: ParsedEdition
): { edition: ParsedEdition; notice: string } {
  const refs = digestRefs(digest)
  let refused = false
  const papers = edition.papers.map((paper) => {
    const kept = (refs.get(paper.arxivId) ?? []).filter(
      (ref) => ref.kind === 'rejected' || ref.designated
    )
    refused ||= kept.some(({ kind }) => kind === 'rejected')
    return { ...paper, noteRefs: [...paper.noteRefs, ...kept] }
  })
  const complete = edition.status === 'completed' || edition.status === 'no-results'
  return {
    edition: {
      ...edition,
      status: refused && complete ? 'partial' : edition.status,
      papers,
      contested: digest.contested
    },
    notice: digest.notice ?? (refused ? 'It names a note that cannot be used.' : '')
  }
}

/**
 * Add a matching digest to its export. The export stays authoritative for papers and counts, but
 * the digest's note references, partial status and gaps are kept, never hidden by the export.
 */
export function withCompanion(
  edition: ParsedEdition,
  { digest }: Companion
): { edition: ParsedEdition; notice: string } {
  const refs = digestRefs(digest)
  const gap = digest.status === 'partial'
  const complete = edition.status === 'completed' || edition.status === 'no-results'
  return {
    edition: {
      ...edition,
      status: gap && complete ? 'partial' : edition.status,
      papers: edition.papers.map((paper) => ({
        ...paper,
        noteRefs: mergeNoteRefs(paper.noteRefs, refs.get(paper.arxivId) ?? [])
      })),
      contested: digest.contested
    },
    notice: digest.notice ?? (gap ? 'The Markdown digest records a partial run.' : '')
  }
}

/**
 * The same-date Markdown digest beside a JSON export, shown only when it is a valid report of
 * the same kind (source, recorded date and role are checked by the parser) and lists exactly the
 * export's papers. Weekly coverage, when the digest records one, must equal the export's.
 * Returns null when the digest is absent or unreadable. A digest of this day that repeats a paper
 * with differing notes keeps those refusals, and one past a reader limit keeps all it says about
 * notes; neither is shown. `parse` is the caller's Markdown parser for this kind.
 */
export async function companionBody(
  session: ReportSession,
  kind: Kind,
  path: string,
  edition: ParsedEdition,
  parse: (content: string) => Promise<ParsedEdition>
): Promise<Companion | null> {
  try {
    const read = await session.readFile(path, REPORT_READER_LIMITS.reportBytes)
    const content = normalizeText(decodeText(read.bytes))
    const digest = await parse(content)
    if (!sameIds(edition.papers, digest.papers)) return { body: '', digest, matches: false }
    if (
      kind === 'weekly' &&
      digest.coverageStart &&
      (digest.coverageStart !== edition.coverageStart || digest.coverageEnd !== edition.coverageEnd)
    )
      return { body: '', digest, matches: false }
    return { body: splitFrontmatter(content)!.body, digest, matches: true }
  } catch (error) {
    rethrowControl(error)
    const disputed = disputedIn(error).map((id) => [id, [{ kind: 'rejected' as const }]] as const)
    const limit = error instanceof ReportLimitError ? error : null
    if (!limit && !disputed.length) return null
    const unlisted = limit?.refs ?? new Map(disputed)
    const contested = limit?.contested
    const digest = { status: 'partial' as const, selected: null, scanned: null, papers: [] }
    return { body: '', digest: { ...digest, unlisted, contested }, matches: false }
  }
}
