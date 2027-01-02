import { z } from 'zod'
import { llmWikiArxivIdSchema } from './llmWikiLibrary'

/**
 * Read-only report reader contract (daily/weekly editions and complete paper notes).
 * Electron main resolves the approved root; renderer code only receives this projection.
 * Bodies are literal Markdown text from the user's files: callers must render them as text or
 * through the restricted reader surface, never as trusted HTML.
 */

export const REPORT_READER_MAX_DATES = 1_000
export const REPORT_READER_MAX_PAPERS = 200
export const REPORT_READER_MAX_BODY_CHARS = 1_048_576
export const REPORT_READER_MAX_REFS = 50
const MAX_DIR_LENGTH = 256
const MAX_DIR_SEGMENTS = 8
const MAX_SEGMENT_LENGTH = 128

/** A user-configured folder mapping relative to the approved root; never absolute or hidden. */
export function isSafeReportRelativeDir(value: string): boolean {
  if (value.length === 0 || value.length > MAX_DIR_LENGTH) return false
  if ([...value].some((character) => character.charCodeAt(0) <= 31 || character === '\u007f'))
    return false
  if (/[\\:]/u.test(value) || value.startsWith('~')) return false
  const segments = value.split('/')
  return (
    segments.length <= MAX_DIR_SEGMENTS &&
    segments.every(
      (segment) =>
        segment.length > 0 &&
        segment.length <= MAX_SEGMENT_LENGTH &&
        !segment.startsWith('.') &&
        segment.trim() === segment
    )
  )
}

export const reportRelativeDirSchema = z
  .string()
  .max(MAX_DIR_LENGTH)
  .refine(isSafeReportRelativeDir, 'Expected a safe folder relative to the configured root')

const isoDateSchema = z.iso.date()
const prioritySchema = z.enum(['direct', 'adjacent', 'weak', 'unclassified'])
const scoreSchema = z.number().int().min(0).max(10).nullable()
const labelSchema = z.string().trim().min(1).max(200)

/**
 * Execution time as recorded by the automation; never a file modification time. Clock times run to
 * 23:59:59 and offsets from -12:00 to +14:00.
 */
const EXECUTED_AT =
  /^\d{4}-\d{2}-\d{2}(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:0\d|1[01]):?[0-5]\d|[+-]12:?00|\+12:?[0-5]\d|\+13:?[0-5]\d|\+14:?00| [A-Za-z_]+\/[A-Za-z_]+)?)?$/u
export const reportExecutedAtSchema = z
  .string()
  .max(48)
  .refine((value) => EXECUTED_AT.test(value) && isoDateSchema.safeParse(value.slice(0, 10)).success)

export const reportReaderQuerySchema = z
  .object({
    kind: z.enum(['daily', 'weekly']),
    date: isoDateSchema.optional(),
    arxivId: llmWikiArxivIdSchema.optional(),
    format: z.enum(['auto', 'json', 'markdown']).optional(),
    dailyDir: reportRelativeDirSchema.optional(),
    weeklyDir: reportRelativeDirSchema.optional(),
    notesDir: reportRelativeDirSchema.optional(),
    linkNotes: z.boolean().optional(),
    /**
     * Internal, set by Electron main only and off when absent: a research-log weekly may read the
     * daily editions of its own seven-day window to identify the notes it links.
     */
    includeDailyReferences: z.boolean().optional()
  })
  .strict()

export const reportPaperSchema = z
  .object({
    arxivId: llmWikiArxivIdSchema,
    title: z.string().min(1).max(1_000),
    priority: prioritySchema,
    reason: z.string().min(1).max(2_000).nullable(),
    score: scoreSchema,
    /** The associated daily edition's date; it may be established by a single unambiguous match. */
    sourceDate: isoDateSchema.optional(),
    /** Other arXiv papers explicitly linked from this entry. */
    related: z.array(llmWikiArxivIdSchema).max(REPORT_READER_MAX_REFS).optional(),
    /** The edition names a note path inside the notes folder (not proof that the note exists). */
    hasNoteReference: z.boolean().optional()
  })
  .strict()

export const reportNoteSchema = z
  .object({
    status: z.enum(['available', 'missing', 'ambiguous', 'unavailable', 'disabled', 'mismatch']),
    arxivId: llmWikiArxivIdSchema,
    body: z.string().max(REPORT_READER_MAX_BODY_CHARS),
    level: z.enum(['L1', 'L2']).nullable(),
    title: z.string().min(1).max(1_000).optional(),
    tags: z.array(labelSchema).max(REPORT_READER_MAX_REFS).optional(),
    projects: z.array(labelSchema).max(REPORT_READER_MAX_REFS).optional(),
    related: z.array(llmWikiArxivIdSchema).max(REPORT_READER_MAX_REFS).optional(),
    /** Wiki-link target names in the note, without folders or headings. */
    links: z
      .array(labelSchema)
      .max(REPORT_READER_MAX_REFS * 2)
      .optional(),
    detail: z.string().max(500).optional()
  })
  .strict()
  .refine(
    (note) =>
      note.status === 'available' ||
      (note.body === '' &&
        note.level === null &&
        [note.title, note.tags, note.projects, note.related, note.links].every(
          (value) => value === undefined
        )),
    'Only an available note may carry note content'
  )

/**
 * An opaque handle for one verified handoff target (64 lowercase hex characters). It carries no
 * path; Electron main resolves it again against the live source before any external open.
 */
export const reportReaderTargetTokenSchema = z.string().regex(/^[0-9a-f]{64}$/u)

const FAILED = new Set(['missing', 'unavailable', 'invalid'])

export const reportReaderResultSchema = z
  .object({
    kind: z.enum(['daily', 'weekly']),
    dates: z.array(isoDateSchema).max(REPORT_READER_MAX_DATES),
    date: isoDateSchema.nullable(),
    status: z.enum([
      'completed',
      'partial',
      'no-source',
      'no-results',
      'missing',
      'unavailable',
      'invalid'
    ]),
    format: z.enum(['json-v1', 'markdown']).nullable(),
    scanned: z.number().int().min(0).max(10_000_000).nullable(),
    selected: z.number().int().min(0).max(100_000).nullable(),
    papers: z.array(reportPaperSchema).max(REPORT_READER_MAX_PAPERS),
    body: z.string().max(REPORT_READER_MAX_BODY_CHARS),
    detail: z.string().max(500),
    coverageStart: isoDateSchema.optional(),
    coverageEnd: isoDateSchema.optional(),
    executedAt: reportExecutedAtSchema.optional(),
    /** Which folder mapping produced the result: current, legacy default, or user configured. */
    layout: z.enum(['current', 'legacy', 'custom']).optional(),
    /** Present only when the report folder was found and listed, and has no edition. */
    emptyFolder: z.literal(true).optional(),
    note: reportNoteSchema.optional(),
    /** Present only when the edition file itself was read and verified. */
    editionToken: reportReaderTargetTokenSchema.optional(),
    /** Present only for an available, identity-verified note of this edition. */
    noteToken: reportReaderTargetTokenSchema.optional()
  })
  .strict()
  .superRefine((result, context) => {
    const fail = (message: string) => context.addIssue({ code: 'custom', message })
    const sorted = [...result.dates].sort().reverse()
    if (new Set(result.dates).size !== result.dates.length || sorted.join() !== result.dates.join())
      fail('Dates must be unique and newest first')
    if (result.emptyFolder && result.dates.length > 0) fail('An empty folder has no dates')
    if (new Set(result.papers.map(({ arxivId }) => arxivId)).size !== result.papers.length)
      fail('Papers must not repeat an arXiv identity')
    if ((result.coverageStart === undefined) !== (result.coverageEnd === undefined))
      fail('Coverage needs both bounds')
    if (result.coverageStart && result.coverageEnd && result.coverageStart > result.coverageEnd)
      fail('Coverage start must not follow its end')
    if (FAILED.has(result.status)) {
      if (
        result.papers.length ||
        result.body ||
        result.selected !== null ||
        result.scanned !== null
      )
        fail('A failed read carries no edition content')
    } else {
      if (result.date === null || result.format === null || !result.dates.includes(result.date))
        fail('A read edition needs its listed date and format')
      if ((result.status === 'no-results' || result.status === 'no-source') && result.papers.length)
        fail('An empty edition carries no papers')
      if (
        result.kind === 'daily' &&
        result.selected !== null &&
        result.selected !== result.papers.length
      )
        fail('A daily edition must match its selected count')
    }
    if (
      result.note?.status === 'available' &&
      !result.papers.some(({ arxivId }) => arxivId === result.note?.arxivId)
    )
      fail('An available note must belong to a paper in the edition')
    if (result.editionToken && FAILED.has(result.status))
      fail('A failed read has no verified edition target')
    if (
      result.noteToken &&
      (!result.editionToken ||
        result.note?.status !== 'available' ||
        result.noteToken === result.editionToken)
    )
      fail('A note target needs an available note of a verified edition')
  })

export type ReportReaderQuery = z.infer<typeof reportReaderQuerySchema>
export type ReportReaderResult = z.infer<typeof reportReaderResultSchema>
export type ReportPaper = z.infer<typeof reportPaperSchema>
export type ReportNote = z.infer<typeof reportNoteSchema>
export type ReportReaderStatus = ReportReaderResult['status']

const weeklyExportPaperSchema = z
  .object({
    arxivId: llmWikiArxivIdSchema,
    title: z.string().trim().min(1).max(1_000),
    priority: prioritySchema,
    score: scoreSchema,
    reason: z.string().trim().min(1).max(2_000).nullable(),
    sourceDate: isoDateSchema.nullable(),
    notePath: z.string().max(512).nullable().optional()
  })
  .strict()

/**
 * TheRSS-side versioned weekly export. Any other shape or version is rejected, never guessed.
 */
export const reportWeeklyExportV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal('weekly'),
    source: z.literal('arxiv'),
    date: isoDateSchema,
    coverageStart: isoDateSchema,
    coverageEnd: isoDateSchema,
    executedAt: reportExecutedAtSchema.nullable().optional(),
    runStatus: z.enum(['completed', 'partial', 'no-source']),
    selected: z.number().int().min(0).max(100_000).nullable(),
    scanned: z.number().int().min(0).max(10_000_000).nullable(),
    papers: z.array(weeklyExportPaperSchema).max(REPORT_READER_MAX_PAPERS)
  })
  .strict()
  .refine(
    ({ coverageStart, coverageEnd, papers, runStatus }) =>
      coverageStart <= coverageEnd &&
      new Set(papers.map(({ arxivId }) => arxivId)).size === papers.length &&
      (runStatus !== 'no-source' || papers.length === 0),
    'The weekly export must have ordered coverage, unique papers, and a consistent status'
  )

export type ReportWeeklyExportV1 = z.infer<typeof reportWeeklyExportV1Schema>
