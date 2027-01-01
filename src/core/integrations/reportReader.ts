import {
  REPORT_READER_MAX_DATES,
  reportReaderQuerySchema,
  reportReaderResultSchema,
  reportReaderTargetTokenSchema,
  type ReportNote,
  type ReportReaderQuery,
  type ReportReaderResult
} from '../../shared/reportReader'
import {
  companionBody,
  fileName,
  parseJsonEdition,
  PREFIX,
  withCompanion,
  withHiddenDigest
} from './reportReaderEdition'
import {
  REPORT_READER_LIMITS,
  contentHash,
  controlReason,
  decodeText,
  fileIdentity,
  loadNativeReportIo,
  normalizeText,
  ReportReadError,
  ReportSession,
  resolveFolder,
  rethrowControl,
  type ReportIo,
  type ResolvedFolder
} from './reportReaderFiles'
import {
  isCalendarDate,
  parseDailyBlocks,
  parseDailyMarkdown,
  parseWeeklyMarkdown,
  sortPapers,
  splitFrontmatter,
  type LinkContext,
  type ParsedEdition
} from './reportReaderMarkdown'
import { noteState, resolveNote, type NoteResolution } from './reportReaderNotes'
import { isResearchLog, readResearchLog } from './reportReaderResearchLog'
import { editionToken, noteToken } from './reportReaderTokens'

export { REPORT_READER_LIMITS }

/**
 * Read-only report reader over an approved root resolved by Electron main.
 * Daily and weekly editions, their dates, and one verified complete note per request.
 * It never writes, never follows symlinks, never falls back to another date or format, and reads
 * only through the descriptor-bound native binding. `isActive` is checked before every file
 * operation; a superseded request stops without further reads.
 */

type Kind = ReportReaderQuery['kind']
type Format = 'json-v1' | 'markdown'

const FOLDERS = {
  daily: ['Literatures/Digests/ArXiv_Daily', 'Literature/Digests/ArXiv_Daily'],
  weekly: ['Literatures/Digests/ArXiv_Weekly', 'Literature/Digests/ArXiv_Weekly'],
  notes: ['Literatures/Notes', 'Literature/Paper_Notes']
} as const

const DETAIL = {
  query: 'The reader request is not valid. Check the folder mappings.',
  root: 'The configured root is not an available, real (non-symlinked) folder.',
  binding: 'The protected local file reader is not available in this build.',
  superseded: 'The reader request was superseded before it finished.',
  changed: 'The report source kept changing while it was read. Try again.',
  rootChanged:
    'The configured root is no longer the folder that was confirmed. Confirm the source again in Settings.',
  folder: 'The report folder could not be read safely.',
  noFolder: 'The report folder does not exist under the configured root.',
  noEditions: 'No dated editions were found in the report folder.',
  noDate: 'There is no edition for the requested date. Older editions are not substituted.',
  unsafe: 'The edition could not be read safely (symlink, hard link, unreadable, or too large).',
  invalid: 'The edition does not match its supported format. It is not shown.',
  invalidJson:
    'The versioned JSON export is malformed or unsupported. Markdown is not used automatically; choose the Markdown format to read the digest instead.',
  notInEdition: 'The requested paper is not part of the selected edition.',
  noEdition: 'No readable edition contains the requested paper.'
} as const

const ALWAYS_ACTIVE = () => true

interface Listing {
  readonly folder: ResolvedFolder
  readonly files: Map<string, { json: boolean; md: boolean }>
}

/** A verified target inside the session, never sent to the renderer. */
interface Target {
  readonly token: string
  readonly path: string
  readonly sha256: string
}
interface Resolution {
  readonly result: ReportReaderResult
  readonly session: ReportSession | null
  readonly edition?: Target
  readonly note?: Target
  /** The confirmed root differs from the expected or first-confirmed identity. */
  readonly rootChanged?: true
}

class ReportFailure extends Error {
  constructor(
    readonly status: 'missing' | 'unavailable' | 'invalid',
    readonly detail: string
  ) {
    super(detail)
  }
}

async function listEditions(
  session: ReportSession,
  kind: Kind,
  configured?: string
): Promise<Listing | null> {
  let folder: ResolvedFolder | null
  let entries
  try {
    folder = await resolveFolder(session, configured, FOLDERS[kind])
    if (!folder) return null
    entries = await session.list(folder.path)
  } catch (error) {
    rethrowControl(error)
    throw new ReportFailure('unavailable', DETAIL.folder)
  }
  const files = new Map<string, { json: boolean; md: boolean }>()
  const pattern = new RegExp(`^${PREFIX[kind]}(\\d{4}-\\d{2}-\\d{2})\\.(json|md)$`, 'u')
  for (const entry of entries) {
    const match = pattern.exec(entry.name)
    if (!match || !isCalendarDate(match[1]!) || !['file', 'symlink'].includes(entry.type)) continue
    const slot = files.get(match[1]!) ?? { json: false, md: false }
    slot[match[2] as 'json' | 'md'] = true
    files.set(match[1]!, slot)
  }
  return { folder, files }
}

function notePrefixes(query: ReportReaderQuery): readonly string[] {
  return query.notesDir ? [query.notesDir] : FOLDERS.notes
}

async function noteFor(
  session: ReportSession,
  query: ReportReaderQuery,
  { papers, contested }: ParsedEdition
): Promise<NoteResolution | undefined> {
  const arxivId = query.arxivId
  if (!arxivId) return undefined
  if (query.linkNotes === false) return { note: noteState('disabled', arxivId) }
  const paper = papers.find((listed) => listed.arxivId === arxivId)
  if (!paper) return { note: noteState('unavailable', arxivId, DETAIL.notInEdition) }
  let folder: ResolvedFolder | null
  try {
    folder = await resolveFolder(session, query.notesDir, FOLDERS.notes)
  } catch (error) {
    rethrowControl(error)
    return { note: noteState('unavailable', arxivId) }
  }
  return resolveNote(session, folder, paper.noteRefs, arxivId, contested)
}

function emptyResult(
  kind: Kind,
  status: ReportFailure['status'],
  detail: string
): ReportReaderResult {
  return {
    kind,
    dates: [],
    date: null,
    status,
    format: null,
    scanned: null,
    selected: null,
    papers: [],
    body: '',
    detail
  }
}

function withNote(result: ReportReaderResult, query: ReportReaderQuery): ReportReaderResult {
  if (!query.arxivId) return finish(result)
  const note =
    query.linkNotes === false
      ? noteState('disabled', query.arxivId)
      : noteState('unavailable', query.arxivId, DETAIL.noEdition)
  return finish({ ...result, note })
}

/** Final schema gate: anything inconsistent is reported as invalid, never returned partially. */
function finish(result: ReportReaderResult): ReportReaderResult {
  const checked = reportReaderResultSchema.safeParse(result)
  if (checked.success) return checked.data
  return {
    ...emptyResult(result.kind, 'invalid', DETAIL.invalid),
    dates: result.dates,
    date: result.date,
    format: result.format,
    ...(result.layout ? { layout: result.layout } : {})
  }
}

/** Parse a Markdown digest. Only a research-log weekly may read more, through the same session. */
async function parseDigest(
  session: ReportSession,
  query: ReportReaderQuery,
  content: string,
  context: LinkContext
): Promise<ParsedEdition> {
  const date = context.editionDate
  if (query.kind === 'daily') return parseDailyMarkdown(content, date, context)
  if (!isResearchLog(content)) return parseWeeklyMarkdown(content, date, context)
  return readResearchLog(session, content, context, {
    enabled: query.includeDailyReferences === true,
    preferMarkdown: query.format === 'markdown',
    list: async () => {
      const listing = await listEditions(session, 'daily', query.dailyDir)
      return listing && { folder: listing.folder.path, files: listing.files }
    }
  })
}

/** One read attempt inside an open session. Control failures propagate to the retry loop. */
async function attemptRead(session: ReportSession, query: ReportReaderQuery): Promise<Resolution> {
  const { kind } = query
  const done = (result: ReportReaderResult): Resolution => ({
    result: withNote(result, query),
    session
  })
  const configured = kind === 'daily' ? query.dailyDir : query.weeklyDir
  let listing: Listing | null
  try {
    listing = await listEditions(session, kind, configured)
  } catch (error) {
    if (!(error instanceof ReportFailure)) throw error
    return done(emptyResult(kind, error.status, error.detail))
  }
  if (!listing) {
    return done({
      ...emptyResult(kind, 'missing', DETAIL.noFolder),
      date: query.date ?? null,
      ...(configured ? { layout: 'custom' as const } : {})
    })
  }
  const format = query.format ?? 'auto'
  const dates = [...listing.files.entries()]
    .filter(([, slot]) => (format === 'json' ? slot.json : format === 'markdown' ? slot.md : true))
    .map(([date]) => date)
    .sort()
    .reverse()
    .slice(0, REPORT_READER_MAX_DATES)
  const base = {
    ...emptyResult(kind, 'missing', DETAIL.noEditions),
    dates,
    layout: listing.folder.layout,
    ...(dates.length === 0 ? { emptyFolder: true as const } : {})
  }
  const date = query.date ?? dates[0]
  if (!date) return done(base)
  if (!dates.includes(date)) return done({ ...base, date, detail: DETAIL.noDate })
  const slot = listing.files.get(date)!
  const chosen: Format =
    format === 'json' || (format === 'auto' && slot.json) ? 'json-v1' : 'markdown'
  const folder = listing.folder.path
  const path = `${folder}/${fileName(kind, date, chosen === 'json-v1' ? 'json' : 'md')}`
  const context: LinkContext = {
    reportDir: folder,
    notePrefixes: notePrefixes(query),
    editionDate: date
  }
  const failed = (status: ReportFailure['status'], detail: string) =>
    done({ ...base, date, status, format: chosen, detail })
  let read
  try {
    read = await session.readFile(path, REPORT_READER_LIMITS.reportBytes)
  } catch (error) {
    rethrowControl(error)
    const reason = error instanceof ReportReadError ? error.reason : 'unsafe'
    return reason === 'missing'
      ? failed('missing', DETAIL.noDate)
      : failed('unavailable', DETAIL.unsafe)
  }
  let parsed: { edition: ParsedEdition; body: string }
  try {
    const text = decodeText(read.bytes)
    if (chosen === 'json-v1') {
      parsed = { edition: parseJsonEdition(kind, text, date, folder, context), body: '' }
    } else {
      const content = normalizeText(text)
      const edition = await parseDigest(session, query, content, context)
      parsed = { edition, body: splitFrontmatter(content)!.body }
    }
  } catch (error) {
    rethrowControl(error)
    return failed('invalid', chosen === 'json-v1' ? DETAIL.invalidJson : DETAIL.invalid)
  }
  let { edition } = parsed
  let body = parsed.body
  let detail = `Read the ${kind} edition for ${date} from its ${chosen === 'json-v1' ? 'versioned JSON export' : 'Markdown digest'}.`
  if (edition.notice) detail += ` ${edition.notice}`
  if (chosen === 'json-v1' && slot.md) {
    const mdPath = `${folder}/${fileName(kind, date, 'md')}`
    const companion = await companionBody(session, kind, mdPath, edition, async (content) =>
      // A digest that repeats a paper never matches, but its designations still count.
      kind === 'daily'
        ? parseDailyBlocks(content, date, context).edition
        : parseDigest(session, query, content, context)
    )
    if (companion?.matches) {
      const combined = withCompanion(edition, companion)
      edition = combined.edition
      body = companion.body
      detail = `Read the ${kind} edition for ${date} from its versioned JSON export with its same-date Markdown digest.`
      if (combined.notice) detail += ` ${combined.notice}`
    } else {
      detail += ' The same-date Markdown digest does not match the export and is not shown.'
      if (companion) {
        const kept = withHiddenDigest(edition, companion.digest)
        edition = kept.edition
        if (kept.notice) detail += ` ${kept.notice}`
      }
    }
  }
  const sha256 = contentHash(read.bytes)
  const edToken = editionToken({
    root: session.root,
    rootIdentity: session.rootIdentity,
    kind,
    date,
    format: chosen,
    path,
    identity: fileIdentity(read.stat),
    sha256
  })
  const resolved = await noteFor(session, query, edition)
  const noteTarget = resolved?.target
  const ntToken = noteTarget
    ? noteToken({
        editionToken: edToken,
        arxivId: query.arxivId!,
        path: noteTarget.path,
        identity: noteTarget.identity,
        sha256: noteTarget.sha256
      })
    : undefined
  const note: ReportNote | undefined = resolved?.note
  const result = finish({
    kind,
    dates,
    date,
    status: edition.status,
    format: chosen,
    scanned: edition.scanned,
    selected: edition.selected,
    papers: sortPapers([...edition.papers]).map(({ noteRefs: _refs, ...paper }) => paper),
    body,
    detail,
    layout: listing.folder.layout,
    ...(edition.coverageStart
      ? { coverageStart: edition.coverageStart, coverageEnd: edition.coverageEnd }
      : {}),
    ...(edition.executedAt ? { executedAt: edition.executedAt } : {}),
    editionToken: edToken,
    ...(ntToken ? { noteToken: ntToken } : {}),
    ...(note ? { note } : {})
  })
  return {
    result,
    session,
    ...(result.editionToken === edToken ? { edition: { token: edToken, path, sha256 } } : {}),
    ...(ntToken && result.noteToken === ntToken
      ? { note: { token: ntToken, path: noteTarget!.path, sha256: noteTarget!.sha256 } }
      : {})
  }
}

/**
 * Validate the query, then read with bounded retries when the source changes mid-read. The
 * returned session is still open (for handoff revalidation); callers must close it.
 *
 * The root object is pinned for the whole request: to `expectedRootIdentity` when main supplies
 * the identity it confirmed, otherwise to the first root confirmed by two walks. A later attempt
 * that reaches another root object stops before anything below that root is opened; it is not
 * retried as an ordinary change.
 */
async function resolveReport(
  io: ReportIo | null,
  root: string,
  candidate: ReportReaderQuery,
  isActive: () => boolean,
  expectedRootIdentity?: string
): Promise<Resolution> {
  const parsedQuery = reportReaderQuerySchema.safeParse(candidate)
  const requestedKind: Kind =
    (candidate as { kind?: unknown } | null)?.kind === 'weekly' ? 'weekly' : 'daily'
  if (!parsedQuery.success) {
    return { result: emptyResult(requestedKind, 'invalid', DETAIL.query), session: null }
  }
  const query = parsedQuery.data
  const fail = (detail: string): Resolution => ({
    result: withNote(emptyResult(query.kind, 'unavailable', detail), query),
    session: null
  })
  if (!io) return fail(DETAIL.binding)
  let pinned = expectedRootIdentity === undefined ? null : String(expectedRootIdentity)
  for (let attempt = 0; attempt < REPORT_READER_LIMITS.attempts; attempt += 1) {
    if (!isActive()) return fail(DETAIL.superseded)
    let session: ReportSession | null = null
    try {
      session = await ReportSession.open(io, root, isActive)
      if (!session) return fail(DETAIL.root)
      if (pinned !== null && session.rootIdentity !== pinned) {
        await session.close()
        return { ...fail(DETAIL.rootChanged), rootChanged: true }
      }
      pinned = session.rootIdentity
      const resolution = await attemptRead(session, query)
      await session.verify()
      return resolution
    } catch (error) {
      await session?.close()
      const reason = controlReason(error)
      if (reason === 'inactive') return fail(DETAIL.superseded)
      if (reason !== 'changed') return fail(DETAIL.folder)
    }
  }
  return fail(DETAIL.changed)
}

/** Test seam: the same reader over injected descriptor primitives. */
export async function readReportWith(
  io: ReportIo | null,
  root: string,
  query: ReportReaderQuery,
  isActive: () => boolean = ALWAYS_ACTIVE,
  expectedRootIdentity?: string
): Promise<ReportReaderResult> {
  const resolution = await resolveReport(io, root, query, isActive, expectedRootIdentity)
  await resolution.session?.close()
  return resolution.result
}

/**
 * Read one edition. `expectedRootIdentity` (trusted main only, never from the renderer) is the
 * `dev:ino` from {@link confirmReportRootIdentity}; another root fails closed with a result that
 * {@link isReportRootChanged} recognizes.
 */
export async function readReport(
  root: string,
  query: ReportReaderQuery,
  isActive: () => boolean = ALWAYS_ACTIVE,
  expectedRootIdentity?: string
): Promise<ReportReaderResult> {
  return readReportWith(loadNativeReportIo(), root, query, isActive, expectedRootIdentity)
}

/** The result of a read whose root is not the expected or first-confirmed object. */
export function isReportRootChanged(result: ReportReaderResult): boolean {
  return result.status === 'unavailable' && result.detail === DETAIL.rootChanged
}

/** Test seam for {@link confirmReportRootIdentity} over injected descriptor primitives. */
export async function confirmReportRootIdentityWith(
  io: ReportIo | null,
  root: string,
  isActive: () => boolean = ALWAYS_ACTIVE
): Promise<string | null> {
  if (!io || typeof isActive !== 'function' || !isActive()) return null
  let session: ReportSession | null = null
  let identity: string | null = null
  try {
    session = await ReportSession.open(io, root, isActive)
    identity = session?.rootIdentity ?? null
  } catch {
    // Unsafe, missing, changed or cancelled: no identity.
  } finally {
    await session?.close()
  }
  return identity !== null && isActive() ? identity : null
}

/**
 * Main process only. Open the approved root without following links, confirm it by a second
 * independent walk from `/`, and return its exact decimal `dev:ino`. Returns null for a missing or
 * unsafe root, no binding, a root that changed between the walks, or a cancelled request. Every
 * handle is closed. Never send the identity to the renderer, IPC results, MCP or logs.
 */
export async function confirmReportRootIdentity(
  root: string,
  isActive: () => boolean = ALWAYS_ACTIVE
): Promise<string | null> {
  return confirmReportRootIdentityWith(loadNativeReportIo(), root, isActive)
}

const TARGET_DETAIL = {
  invalid: 'The reader target request is not valid.',
  unavailable: 'The protected local file reader is not available in this build.',
  inactive: 'The reader request was superseded before the target was opened.',
  stale: 'The reader target changed or could not be verified. Reload the report.',
  rootChanged: DETAIL.rootChanged
} as const

/** Typed handoff refusal. Messages never contain paths, tokens or file content. */
export class ReportTargetError extends Error {
  constructor(readonly reason: keyof typeof TARGET_DETAIL) {
    super(TARGET_DETAIL[reason])
    this.name = 'ReportTargetError'
  }
}

/** Test seam for {@link openVerifiedReportTarget} over injected descriptor primitives. */
export async function openVerifiedReportTargetWith(
  io: ReportIo | null,
  root: string,
  candidate: ReportReaderQuery,
  expectedTarget: string,
  isActive: () => boolean,
  openTarget: (absolutePath: string) => Promise<void> | void,
  expectedRootIdentity?: string
): Promise<void> {
  const parsed = reportReaderQuerySchema.safeParse(candidate)
  const query = parsed.success ? parsed.data : null
  if (
    !query?.date ||
    (query.format !== 'json' && query.format !== 'markdown') ||
    !reportReaderTargetTokenSchema.safeParse(expectedTarget).success ||
    typeof isActive !== 'function' ||
    typeof openTarget !== 'function'
  )
    throw new ReportTargetError('invalid')
  if (!isActive()) throw new ReportTargetError('inactive')
  if (!io) throw new ReportTargetError('unavailable')
  const resolution = await resolveReport(io, root, query, isActive, expectedRootIdentity)
  try {
    if (!isActive()) throw new ReportTargetError('inactive')
    if (resolution.rootChanged) throw new ReportTargetError('rootChanged')
    const target = query.arxivId ? resolution.note : resolution.edition
    if (!target || !resolution.session || target.token !== expectedTarget)
      throw new ReportTargetError('stale')
    try {
      await resolution.session.revalidatePath(target.path, target.sha256)
    } catch (error) {
      throw new ReportTargetError(controlReason(error) === 'inactive' ? 'inactive' : 'stale')
    }
    if (!isActive()) throw new ReportTargetError('inactive')
    await openTarget(resolution.session.absolute(target.path))
  } finally {
    await resolution.session?.close()
  }
}

/**
 * Re-verify the exact target behind `expectedTarget` (the edition, or the verified linked note
 * when `query.arxivId` is present) and invoke the trusted `openTarget` callback once, only while
 * the request is active. Requires an exact date and a concrete format. Refuses incomplete, stale
 * or mismatched resolutions with a {@link ReportTargetError}. The adapter itself launches nothing.
 *
 * `expectedRootIdentity` (trusted main only) pins the root; another root throws `rootChanged`
 * before anything below it is opened. Without it the root is pinned from the first confirmation.
 *
 * Guarantees hold only up to the last observation: after the content check, a fresh walk resolves
 * the complete name chain to the same single-link file and no pinned directory changed. This is
 * not an atomic multi-file snapshot. The callback receives a path; whatever external handler it
 * invokes resolves that path again later, and a substitution after the last check cannot be
 * prevented or detected from here.
 */
export async function openVerifiedReportTarget(
  root: string,
  query: ReportReaderQuery,
  expectedTarget: string,
  isActive: () => boolean,
  openTarget: (absolutePath: string) => Promise<void> | void,
  expectedRootIdentity?: string
): Promise<void> {
  return openVerifiedReportTargetWith(
    loadNativeReportIo(),
    root,
    query,
    expectedTarget,
    isActive,
    openTarget,
    expectedRootIdentity
  )
}
