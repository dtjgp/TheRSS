import { llmWikiArxivId, llmWikiArxivIdSchema } from '../../shared/llmWikiLibrary'
import {
  REPORT_READER_MAX_PAPERS,
  REPORT_READER_MAX_REFS,
  reportExecutedAtSchema
} from '../../shared/reportReader'
import { ClaimIndex } from './reportReaderClaims'
import { fileName, parseJsonEdition, sameIds } from './reportReaderEdition'
import {
  REPORT_READER_LIMITS,
  decodeText,
  normalizeText,
  rethrowControl,
  type ReportSession
} from './reportReaderFiles'
import {
  MAX_WEEKLY_CANDIDATES,
  ReportFormatError,
  ReportLimitError,
  aimsAtNotes,
  arxivIdsIn,
  count,
  coverage,
  dailyLineNotes,
  designatedNotes,
  disputedIn,
  frontmatterFields,
  isCalendarDate,
  isNoteLabel,
  isNoteLine,
  isOtherFile,
  labelText,
  linksIn,
  noteKey,
  noteRefOf,
  oneNote,
  parseDailyBlocks,
  plainText,
  reasonFrom,
  sortPapers,
  splitFrontmatter,
  wikiCells,
  type LinkContext,
  type NoteKey,
  type NoteRef,
  type ParsedEdition,
  type ParsedPaper
} from './reportReaderMarkdown'

/**
 * Weekly digests stored as a research log (`type: research-log`, `digest_kind: weekly`).
 *
 * The body names notes, not arXiv identities. A linked note becomes a paper only when the daily
 * editions of the log's own seven-day window (or the log's supplement table) tie exactly that note
 * to one arXiv ID. Everything else stays unresolved and makes the result partial; it is never
 * guessed from a title and never opened as a file. Daily editions are read only when enabled.
 */

export interface DailySource {
  readonly enabled: boolean
  /** Explicit Markdown reading: a damaged daily JSON export does not block its digest. */
  readonly preferMarkdown: boolean
  /** Lists the mapped daily folder inside the same session; null when it does not exist. */
  readonly list: () => Promise<{
    readonly folder: string
    readonly files: ReadonlyMap<string, { readonly json: boolean; readonly md: boolean }>
  } | null>
}

interface DailyEntry {
  readonly date: string
  readonly paper: ParsedPaper
  readonly notes: readonly NoteKey[]
  /** The entry names a note that cannot be used. */
  readonly rejected: boolean
  /** Notes named by a refused line: evidence against them, never for this entry. */
  readonly disputed?: readonly NoteKey[]
  /** Set when the entry names more notes than the limit. They are read again, never collected. */
  readonly excess?: () => Iterable<NoteKey>
}
/** What an unused daily record says about one paper's note. */
type HiddenEntry = Pick<DailyEntry, 'notes' | 'rejected' | 'disputed' | 'excess'> & {
  readonly paper: Pick<ParsedPaper, 'arxivId'>
}
/** What one daily edition says. `hidden` entries are not used, but their designations still count. */
interface DayEvidence {
  readonly entries: readonly DailyEntry[] | null
  readonly hidden: readonly HiddenEntry[]
}
interface SupplementRow {
  readonly arxivId: string
  readonly title: string
  readonly reason: string | null
  readonly related: readonly string[]
  /** `none` only when the note cell is blank; an unusable note is `rejected`. */
  readonly note: NoteKey | 'none' | 'rejected'
}
/**
 * What a refused row still says: the papers it may mean and the cells that name notes. It is only
 * ever evidence against a note.
 */
interface RefusedRow {
  readonly arxivIds: readonly string[]
  readonly cells: readonly string[]
}
interface Evidence {
  readonly entries: readonly DailyEntry[]
  readonly hidden: readonly HiddenEntry[]
  readonly unusable: number
  readonly folderFailed: boolean
}

const DAY_MS = 86_400_000
const WINDOW = /^(\d{4}-\d{2}-\d{2})--(\d{4}-\d{2}-\d{2})$/u
const ARXIV_HEADER = /^arxiv(?:[ \t]*(?:id|链接|编号))?$/iu
/** Headers that may hold a paper identity, a note or a reason; each may appear only once. */
const IDENTITY_COLUMN = /arxiv|(?:论文|paper).*(?:\bid\b|编号|链接|link|url)/iu
const NOTE_COLUMN =
  /笔记|(?<!foot|key)note(?!book|d\b|worth)|^L1(?:[ \t]*(?:链接|路径|文件|link|path|file))?$/iu
const REASON_COLUMN = /补录理由/u
/** In the second place of a supplement table, and only there, this header is its note column. */
const NOTE_ALIAS = '论文'
const REASON_HEADER = '补录理由'
/** One cell that is nothing but one link: `[label](url "title")`, `<url>` or a bare URL. */
const LINK_CELL =
  /^(?:\[([^[\]\n]*)\]\((?:<([^\s<>]+)>|([^\s()<>]+))(?:[ \t]+"[^"\n]*")?\)|<(https:[^\s<>]+)>|(https:[^\s<>[\]()"'`]+))$/u
const SHOWN_ID = /(?:\d{4,}\.\d{4,}|[a-z-]+(?:\.[a-z]{2})?\/\d{7,})(?:v\d+)?/giu

const reject = (message: string): never => {
  throw new ReportFormatError(message)
}

export function isResearchLog(content: string): boolean {
  const split = splitFrontmatter(content)
  return split !== null && frontmatterFields(split.metadata).get('type') === 'research-log'
}

/** Validate the complete header; every date, count and status must be recorded consistently. */
function parseHeader(metadata: string, date: string) {
  const fields = frontmatterFields(metadata)
  if (fields.get('digest_kind') !== 'weekly' || fields.get('source') !== 'arxiv')
    reject('The research log is not a weekly arXiv digest')
  if (fields.get('digest_date') !== date) reject('Digest date does not match its file')
  const [, start = '', end = ''] = WINDOW.exec(fields.get('review_window') ?? '') ?? []
  if (
    !isCalendarDate(start) ||
    end !== date ||
    Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`) !== 6 * DAY_MS
  )
    reject('The review window must be the seven days ending on the digest date')
  const declared = coverage(fields)
  if (declared.coverageStart && (declared.coverageStart !== start || declared.coverageEnd !== end))
    reject('Conflicting weekly coverage')
  const generated = fields.get('date') ?? ''
  if (!isCalendarDate(generated) || generated < date)
    reject('The research log needs a generation date on or after its digest date')
  const executedAt = fields.get('executed_at') ?? generated
  if (!reportExecutedAtSchema.safeParse(executedAt).success || executedAt.slice(0, 10) < date)
    reject('Unrecognized weekly execution time')
  const status = fields.get('run_status')
  if (status !== 'completed' && status !== 'partial') return reject('Unsupported run status')
  const inWindow = count(fields.get('selected_in_window'), 100_000)
  const total = count(fields.get('selected'), 100_000)
  if (inWindow !== null && total !== null && inWindow !== total) reject('Conflicting counts')
  const scanned = count(fields.get('scanned'), 10_000_000)
  return {
    status: status as 'completed' | 'partial',
    start,
    executedAt,
    selected: inWindow ?? total,
    scanned: fields.get('scanned_scope') ? null : scanned
  }
}

const keyId = ({ name, path }: NoteKey) => path ?? `\0${name}`
const refOf = ({ name, path }: NoteKey): NoteRef =>
  path ? { kind: 'path', path, designated: true } : { kind: 'name', name, designated: true }

/** The one note a reserved place names, or null when it names none, several or an unusable one. */
function singleNote(refs: readonly NoteRef[]): NoteKey | null {
  const keys = refs.map(noteKey)
  const usable = keys.flatMap((key) => key ?? [])
  return usable.length === keys.length ? oneNote(usable) : null
}

/** What the labelled lines of a daily entry say, one note or refusal at a time. */
function* labelledClaims(
  block: string,
  context: LinkContext
): Generator<{ readonly key: NoteKey | null; readonly disputed: boolean }> {
  for (const line of block.split('\n').filter(isNoteLine)) {
    const refs = dailyLineNotes(line, context)
    const key = singleNote(refs)
    if (refs.length) yield { key, disputed: false }
    // A line without exactly one usable note is refused as a whole, but it still disputes every
    // note it names. They are read from the line, as a refused record line has none among `refs`.
    if (refs.length && !key)
      for (const ref of designatedNotes(line, context)) {
        const named = noteKey(ref)
        if (named) yield { key: named, disputed: true }
      }
  }
}

function* labelledKeys(block: string, context: LinkContext): Generator<NoteKey> {
  for (const { key } of labelledClaims(block, context)) if (key) yield key
}

/**
 * Notes a daily entry explicitly labels as its own; any other link is only a mention. An entry
 * past the limit has no usable note, and `excess` still tells which notes it puts in dispute.
 */
function labelledNotes(
  block: string,
  context: LinkContext
): Pick<DailyEntry, 'notes' | 'rejected' | 'disputed' | 'excess'> {
  const notes = new Map<string, NoteKey>()
  const disputes = new Map<string, NoteKey>()
  let rejected = false
  for (const { key, disputed } of labelledClaims(block, context)) {
    if (key) (disputed ? disputes : notes).set(keyId(key), key)
    else rejected = true
    if (Math.max(notes.size, disputes.size) > REPORT_READER_MAX_REFS)
      return { notes: [], rejected: true, excess: () => labelledKeys(block, context) }
  }
  return { notes: [...notes.values()], rejected, disputed: [...disputes.values()] }
}

/**
 * One daily edition as identity evidence; `entries` is null when it cannot be used. The JSON
 * export decides which papers count, as in the daily reader, and a damaged export is never bypassed unless
 * Markdown was requested. A digest listing the same papers adds its labelled notes, so automatic
 * and explicit Markdown requests agree whenever both files are valid. Entries of a record that is
 * readable but not used (other papers, a repeated paper, an entry past the note limit, a damaged
 * export beside it) are `hidden`.
 */
async function readDay(
  session: ReportSession,
  folder: string,
  date: string,
  slot: { readonly json: boolean; readonly md: boolean },
  source: DailySource,
  notePrefixes: readonly string[]
): Promise<DayEvidence> {
  const context: LinkContext = { reportDir: folder, notePrefixes, editionDate: date }
  /** Papers an invalid digest repeats with differing notes; nothing else of it is used. */
  const disputed: HiddenEntry[] = []
  const attempt = async <T>(ext: 'json' | 'md', parse: (text: string) => T): Promise<T | null> => {
    if (!slot[ext]) return null
    try {
      const path = `${folder}/${fileName('daily', date, ext)}`
      const read = await session.readFile(path, REPORT_READER_LIMITS.reportBytes)
      return parse(decodeText(read.bytes))
    } catch (error) {
      rethrowControl(error)
      for (const arxivId of disputedIn(error))
        disputed.push({ paper: { arxivId }, notes: [], rejected: true })
      return null
    }
  }
  const json = await attempt('json', (text) =>
    parseJsonEdition('daily', text, date, folder, context).papers.map((paper): DailyEntry => ({
      date,
      paper,
      notes: paper.noteRefs.flatMap((ref) => noteKey(ref) ?? []),
      rejected: paper.noteRefs.some(({ kind }) => kind === 'rejected')
    }))
  )
  const digest = await attempt('md', (text) => {
    const { entries, duplicated } = parseDailyBlocks(normalizeText(text), date, context)
    const labelled: DailyEntry[] = entries.map(({ paper, block }) => ({
      date,
      paper,
      ...labelledNotes(block, context)
    }))
    return { labelled, refused: duplicated || labelled.some(({ excess }) => excess) }
  })
  const markdown = digest && !digest.refused ? digest.labelled : null
  const unused = digest?.refused ? digest.labelled : disputed
  if (slot.json && !json && !source.preferMarkdown)
    return { entries: null, hidden: digest?.labelled ?? disputed }
  const [base, other] =
    source.preferMarkdown && slot.md ? [markdown, json] : [json ?? markdown, markdown]
  if (!base) return { entries: null, hidden: [...(other ?? []), ...unused] }
  if (!other || base === other) return { entries: base, hidden: unused }
  const papers = (entries: readonly DailyEntry[]) => entries.map(({ paper }) => paper)
  if (!sameIds(papers(base), papers(other))) return { entries: base, hidden: other }
  const extra = new Map(other.map((entry) => [entry.paper.arxivId, entry]))
  const merged = base.map((entry) => {
    const { notes, rejected, disputed = [] } = extra.get(entry.paper.arxivId)!
    return {
      ...entry,
      notes: [...entry.notes, ...notes],
      rejected: entry.rejected || rejected,
      disputed: [...(entry.disputed ?? []), ...disputed]
    }
  })
  return { entries: merged, hidden: [] }
}

async function readEvidence(
  session: ReportSession,
  source: DailySource,
  start: string,
  context: LinkContext
): Promise<Evidence> {
  let listing: Awaited<ReturnType<DailySource['list']>>
  try {
    listing = await source.list()
  } catch (error) {
    rethrowControl(error)
    listing = null
  }
  if (!listing) return { entries: [], hidden: [], unusable: 0, folderFailed: true }
  const entries: DailyEntry[] = []
  const hidden: HiddenEntry[] = []
  let unusable = 0
  for (let offset = 0; offset < 7; offset += 1) {
    const day = Date.parse(`${start}T00:00:00Z`) + offset * DAY_MS
    const date = new Date(day).toISOString().slice(0, 10)
    const slot = listing.files.get(date)
    if (!slot) continue
    const read = await readDay(session, listing.folder, date, slot, source, context.notePrefixes)
    hidden.push(...read.hidden)
    if (read.entries) entries.push(...read.entries)
    else unusable += 1
  }
  return { entries, hidden, unusable, folderFailed: false }
}

interface SupplementTable {
  /** Every column that may identify a paper. */
  readonly identities: ReadonlySet<number>
  /** Every column that may name a note, also in a table that is not valid. */
  readonly notes: ReadonlySet<number>
  readonly reason: number
  readonly valid: boolean
  /** The note column is `论文`: every row must reach its reason cell and name its note. */
  readonly aliased: boolean
}

/**
 * A supplement table has an arXiv and a `补录理由` column. It can name papers only as
 * `arXiv | 笔记 | … 补录理由 …` or, with exactly that reason header, `arXiv | 论文 | … 补录理由 …`.
 * Other column orders or names, or a second identity, note or reason column, leave every row
 * unresolved.
 */
function supplementTable(table: readonly string[]): SupplementTable | null {
  if (table.length < 2 || !/^\|?[\s:|-]+\|?$/u.test(table[1]!.trim())) return null
  const header = wikiCells(table[0]!).map(labelText)
  const columns = (pattern: RegExp) =>
    header.flatMap((name, index) => (pattern.test(name) ? [index] : []))
  const identities = columns(IDENTITY_COLUMN)
  const aliased = header[1] === NOTE_ALIAS
  const notes = header.filter((name) => NOTE_COLUMN.test(name) || (aliased && name === NOTE_ALIAS))
  const reasons = columns(REASON_COLUMN)
  const reason = reasons[0] ?? -1
  if (reason < 0 || !header.some((name) => /arxiv/iu.test(name))) return null
  const unique = [identities, notes, reasons].every(({ length }) => length === 1)
  return {
    identities: new Set(identities),
    notes: new Set(
      header.flatMap((name, index) =>
        NOTE_COLUMN.test(name) || name === NOTE_ALIAS ? [index] : []
      )
    ),
    reason,
    valid:
      unique &&
      ARXIV_HEADER.test(header[0]!) &&
      (aliased ? header[reason] === REASON_HEADER : isNoteLabel(header[1] ?? '')) &&
      reason > 1,
    aliased
  }
}

/** The arXiv ID of a cell that is exactly one official link whose shown IDs agree with it. */
function cellIdentity(cell: string): string | null {
  const [, label = '', ...targets] = LINK_CELL.exec(cell) ?? []
  const url = targets.find(Boolean)
  const arxivId = url ? llmWikiArxivId({ source: 'arxiv', url }) : null
  const shown = label.match(SHOWN_ID) ?? []
  return shown.every((id) => llmWikiArxivIdSchema.safeParse(id).data === arxivId) ? arxivId : null
}

/** Every paper an unusable identity cell could mean. */
const mentionedIds = (cell: string): string[] => [
  ...arxivIdsIn(cell),
  ...(cell.match(SHOWN_ID) ?? []).flatMap((id) => llmWikiArxivIdSchema.safeParse(id).data ?? [])
]

/** One supplement row; null when it is incomplete or does not identify exactly one paper. */
function supplementRow(
  row: string,
  { reason, aliased }: SupplementTable,
  context: LinkContext
): SupplementRow | null {
  const values = wikiCells(row)
  const arxivId = cellIdentity(values[0]!)
  if (!arxivId || (aliased && values.length <= reason)) return null
  const noteCell = values[1] ?? ''
  const title = plainText(noteCell, 1_000).replace(/^[-—–\s]+$/u, '')
  const external = linksIn(noteCell).some((link) => noteRefOf(link, context) === null)
  const blank = !aliased && !title && !/[[\]]/u.test(noteCell)
  return {
    arxivId,
    title: title || arxivId,
    reason: reasonFrom(values[reason]),
    related: arxivIdsIn(row)
      .filter((id) => id !== arxivId)
      .slice(0, REPORT_READER_MAX_REFS),
    note: blank
      ? 'none'
      : ((external ? null : singleNote(designatedNotes(noteCell, context))) ?? 'rejected')
  }
}

/** The cells of a refused row that name notes. A row that ends early has no reliable column. */
const refusedCells = (
  values: readonly string[],
  { identities, notes, reason }: SupplementTable
): string[] =>
  values.filter((_, column) =>
    values.length > reason ? notes.has(column) : !identities.has(column)
  )

function* keysIn(cells: readonly string[], context: LinkContext): Generator<NoteKey> {
  for (const cell of cells)
    for (const ref of designatedNotes(cell, context)) {
      const key = noteKey(ref)
      if (key) yield key
    }
}

/** How many claims a refused row makes, counted no further than just past `limit`. */
function claimCount({ arxivIds, cells }: RefusedRow, limit: number, context: LinkContext): number {
  const keys = new Set<string>()
  if (arxivIds.length)
    for (const key of keysIn(cells, context)) {
      keys.add(keyId(key))
      if (arxivIds.length * keys.size > limit) break
    }
  return arxivIds.length * keys.size
}

/**
 * Everything the body says. Past a limit the week is `exceeded`: it cannot be shown, but every
 * row is still read, because a later one may refuse a note.
 */
function parseBody(body: string, context: LinkContext) {
  const rows: SupplementRow[] = []
  const refusedRows: RefusedRow[] = []
  let claimed = 0
  const prose: string[] = []
  const refused = new Set<string>()
  let unresolved = 0
  let table: string[] = []
  const flush = () => {
    const supplement = supplementTable(table)
    // One by one: a table may hold more lines than one call accepts as arguments.
    if (!supplement) for (const line of table) prose.push(line)
    else {
      for (const line of table.slice(2)) {
        const values = wikiCells(line)
        if (values.every((cell) => !cell)) continue
        const row = supplement.valid ? supplementRow(line, supplement, context) : null
        if (row) rows.push(row)
        if (row && row.note !== 'rejected') continue
        const ids = row
          ? [row.arxivId]
          : values.flatMap((cell, column) =>
              supplement.identities.has(column) ? mentionedIds(cell) : []
            )
        if (!row) ids.forEach((id) => refused.add(id))
        const refusal = { arxivIds: [...new Set(ids)], cells: refusedCells(values, supplement) }
        refusedRows.push(refusal)
        if (claimed <= MAX_WEEKLY_CANDIDATES)
          claimed += claimCount(refusal, MAX_WEEKLY_CANDIDATES - claimed, context)
        unresolved += 1
      }
    }
    table = []
  }
  for (const line of body.split('\n')) {
    if (line.trimStart().startsWith('|')) table.push(line)
    else {
      if (table.length) flush()
      prose.push(line)
    }
  }
  flush()
  const notes = new Map<string, NoteKey>()
  const outside = new Set<string>()
  for (const link of linksIn(prose.join('\n'))) {
    if (isOtherFile(link.target)) continue
    const climbs = link.wiki && link.target.split('/').includes('..')
    const ref = noteRefOf(link, context)
    if (!ref) continue
    const key = climbs ? null : noteKey(ref)
    if (key) notes.set(keyId(key), key)
    else if (climbs || aimsAtNotes(link, context)) outside.add(link.target)
  }
  const candidates = rows.length + notes.size + outside.size + unresolved
  return {
    rows,
    refusedRows,
    exceeded: Math.max(candidates, claimed) > MAX_WEEKLY_CANDIDATES,
    notes: [...notes.values()],
    refused,
    unresolved: unresolved + outside.size
  }
}

/** Every claim of the week, with the refusals after all others. */
function indexClaims(
  rows: readonly SupplementRow[],
  refusedRows: readonly RefusedRow[],
  entries: readonly HiddenEntry[],
  hidden: readonly HiddenEntry[],
  context: LinkContext
): ClaimIndex {
  const claims = new ClaimIndex()
  for (const { arxivId, note } of rows)
    if (typeof note === 'object') claims.add(note, arxivId, true)
  for (const [listed, usable] of [
    [entries, true],
    [hidden, false]
  ] as const)
    for (const { notes, disputed = [], paper } of listed) {
      for (const key of notes) claims.add(key, paper.arxivId, usable)
      for (const key of disputed) claims.add(key, paper.arxivId, false)
    }
  claims.refuse([
    ...refusedRows.map(({ arxivIds, cells }) => ({
      arxivIds,
      keys: () => keysIn(cells, context)
    })),
    ...hidden.flatMap(({ excess, paper }) =>
      excess ? [{ arxivIds: [paper.arxivId], keys: excess }] : []
    )
  ])
  return claims
}

/** Entries by paper, in their order. */
function byPaper<T extends HiddenEntry>(entries: readonly T[]): ReadonlyMap<string, readonly T[]> {
  const listed = new Map<string, T[]>()
  for (const entry of entries) {
    const known = listed.get(entry.paper.arxivId)
    if (known) known.push(entry)
    else listed.set(entry.paper.arxivId, [entry])
  }
  return listed
}

/** The value every entry records, or the fallback when entries are absent or disagree. */
function agreed<T>(values: readonly T[], fallback: T): T {
  return new Set(values).size === 1 ? values[0]! : fallback
}

function paperFrom(
  arxivId: string,
  entries: readonly DailyEntry[],
  noteRefs: readonly NoteRef[],
  row?: SupplementRow
): ParsedPaper {
  const papers = entries.map(({ paper }) => paper)
  const sourceDate = agreed<string | undefined>(
    entries.map(({ date }) => date),
    undefined
  )
  return {
    arxivId,
    title: papers.at(-1)?.title ?? row?.title ?? arxivId,
    priority: agreed(
      papers.map(({ priority }) => priority),
      'unclassified'
    ),
    score: agreed(
      papers.map(({ score }) => score),
      null
    ),
    reason:
      row?.reason ??
      agreed(
        papers.map(({ reason }) => reason),
        null
      ),
    ...(sourceDate ? { sourceDate } : {}),
    ...(row?.related.length ? { related: [...row.related] } : {}),
    ...(noteRefs.some(({ kind }) => kind === 'path') ? { hasNoteReference: true } : {}),
    noteRefs
  }
}

const plural = (amount: number, one: string, many: string) =>
  `${amount} ${amount === 1 ? one : many}`

function noticeFor(
  enabled: boolean,
  unresolved: number,
  disputed: number,
  evidence: Evidence | null
): string {
  const parts: string[] = []
  if (unresolved)
    parts.push(
      `${plural(unresolved, 'linked note or supplement row', 'linked notes or supplement rows')} could not be matched to exactly one paper.`
    )
  if (unresolved && !enabled) parts.push('Daily references are off.')
  if (disputed)
    parts.push(
      `${plural(disputed, 'paper has a disputed note', 'papers have disputed notes')} that cannot be used.`
    )
  if (evidence?.folderFailed) parts.push('The daily folder is missing or could not be read safely.')
  if (evidence?.unusable)
    parts.push(
      `${plural(evidence.unusable, 'daily edition', 'daily editions')} in the review window could not be used.`
    )
  return parts.join(' ')
}

/**
 * Read one research-log weekly. Throws a format error when its header is not supported, and a limit
 * error with everything the week says about notes when it holds too much to be shown.
 */
export async function readResearchLog(
  session: ReportSession,
  content: string,
  context: LinkContext,
  source: DailySource
): Promise<ParsedEdition> {
  const split = splitFrontmatter(content) ?? reject('Missing frontmatter')
  const header = parseHeader(split.metadata, context.editionDate)
  const parsed = parseBody(split.body, context)
  const { rows, refusedRows, notes, refused, unresolved: failed } = parsed
  const evidence =
    source.enabled && (rows.length || notes.length)
      ? await readEvidence(session, source, header.start, context)
      : null
  const entries = evidence?.entries ?? []
  const hidden = evidence?.hidden ?? []
  const usedFor = byPaper(entries)
  const saidOf = byPaper<HiddenEntry>([...entries, ...hidden])
  const claims = indexClaims(rows, refusedRows, entries, hidden, context)
  const contested: ParsedEdition['contested'] = (arxivId, path) => claims.contested(arxivId, path)
  let unresolved = failed
  /** `counted` marks a note that is refused and that `unresolved` already includes. */
  const found = new Map<string, { row?: SupplementRow; keys: NoteKey[]; counted: boolean }>()
  const slotFor = (arxivId: string, row?: SupplementRow) => {
    const slot = found.get(arxivId) ?? { ...(row ? { row } : {}), keys: [], counted: false }
    found.set(arxivId, slot)
    return slot
  }
  for (const row of rows) {
    const slot = slotFor(row.arxivId, row)
    if (row.note === 'rejected') slot.counted = true
    else if (row.note !== 'none') {
      slot.keys.push(row.note)
      if (claims.match(row.note)) continue
      slot.counted = true
      unresolved += 1
    }
  }
  for (const key of notes) {
    const arxivId = claims.match(key)
    if (arxivId) slotFor(arxivId).keys.push(key)
    else unresolved += 1
  }
  /** The paper's one note. Every place that names its note must agree, or none is used. */
  const refsFor = (arxivId: string, named: readonly NoteKey[] = []): NoteRef[] => {
    const daily = saidOf.get(arxivId) ?? []
    const keys = [...named, ...daily.flatMap((entry) => entry.notes)]
    const note = oneNote(keys)
    const refuse =
      refused.has(arxivId) ||
      daily.some(({ rejected }) => rejected) ||
      keys.some((key) => !claims.agreed(key)) ||
      (keys.length > 0 && !note)
    return refuse ? [{ kind: 'rejected' }] : note ? [refOf(note)] : []
  }
  const others = [...refused, ...saidOf.keys()]
  const unlisted = new Map(
    others.filter((arxivId) => !found.has(arxivId)).map((arxivId) => [arxivId, refsFor(arxivId)])
  )
  let disputed = 0
  const refsOf = new Map<string, NoteRef[]>()
  for (const [arxivId, { keys, counted }] of found) {
    const refs: NoteRef[] = counted ? [{ kind: 'rejected' }] : refsFor(arxivId, keys)
    if (!counted && refs.some(({ kind }) => kind === 'rejected')) disputed += 1
    refsOf.set(arxivId, refs)
  }
  if (parsed.exceeded || found.size > REPORT_READER_MAX_PAPERS)
    throw new ReportLimitError(
      'Too many weekly papers',
      new Map([...unlisted, ...refsOf]),
      contested
    )
  // Every daily that lists the paper counts, so a date is given only when exactly one does.
  const papers = [...found].map(([arxivId, { row }]) =>
    paperFrom(arxivId, usedFor.get(arxivId) ?? [], refsOf.get(arxivId)!, row)
  )
  const unidentified = papers.length === 0 && (header.selected ?? 0) > 0
  const incomplete =
    unresolved > 0 ||
    disputed > 0 ||
    unidentified ||
    evidence?.folderFailed === true ||
    (evidence?.unusable ?? 0) > 0
  const notice = [
    noticeFor(source.enabled, unresolved, disputed, evidence),
    unidentified ? 'The recorded selection could not be identified in this digest.' : ''
  ]
    .filter(Boolean)
    .join(' ')
  return {
    status:
      header.status === 'partial' || incomplete
        ? 'partial'
        : papers.length === 0
          ? 'no-results'
          : 'completed',
    selected: header.selected,
    scanned: header.scanned,
    coverageStart: header.start,
    coverageEnd: context.editionDate,
    executedAt: header.executedAt,
    papers: sortPapers(papers),
    contested,
    ...(unlisted.size ? { unlisted } : {}),
    ...(notice ? { notice } : {})
  }
}
