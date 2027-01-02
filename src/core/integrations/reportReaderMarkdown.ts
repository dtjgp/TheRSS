import { posix } from 'node:path'
import { isSafeLlmWikiRelativePath } from '../../shared/llmWikiPromotion'
import {
  REPORT_READER_MAX_PAPERS,
  REPORT_READER_MAX_REFS,
  reportExecutedAtSchema,
  type ReportPaper
} from '../../shared/reportReader'
import { arxivIdsIn, hasBrokenLink, linksIn, plainText, type Link } from './reportReaderLinks'

export { arxivIdsIn, linksIn, plainText, wikiNames } from './reportReaderLinks'

/** Pure Markdown/frontmatter helpers for report editions and notes. No filesystem access. */

/**
 * One note reference of a report entry. `designated` marks a reference in a place reserved for the
 * entry's own note (a labelled line, a note column, or a matched link): it must resolve. An
 * undesignated name is only a mention. `rejected` records a named but unusable note, so that it is
 * never mistaken for an entry without a note.
 */
export type NoteRef =
  | { readonly kind: 'path'; readonly path: string; readonly designated?: true }
  | { readonly kind: 'name'; readonly name: string; readonly designated?: true }
  | { readonly kind: 'rejected' }
export type ParsedPaper = ReportPaper & { readonly noteRefs: readonly NoteRef[] }
export type EditionStatus = 'completed' | 'partial' | 'no-source' | 'no-results'
export interface ParsedEdition {
  readonly status: EditionStatus
  readonly selected: number | null
  readonly scanned: number | null
  readonly coverageStart?: string
  readonly coverageEnd?: string
  readonly executedAt?: string
  readonly papers: ParsedPaper[]
  /** What could not be established while reading the edition, for the result detail. */
  readonly notice?: string
  /** Notes designated for papers the edition does not list, so that an export cannot lose them. */
  readonly unlisted?: ReadonlyMap<string, readonly NoteRef[]>
  /**
   * Whether the edition gives the note at `path` to another paper. Asked once the note of
   * `arxivId` is found, since the edition may name it only in refused text. Never identifies one.
   */
  readonly contested?: ((arxivId: string, path: string) => boolean) | undefined
}
/** Where the edition lives and which folders may hold notes, for resolving relative links. */
export interface LinkContext {
  readonly reportDir: string
  readonly notePrefixes: readonly string[]
  /** The edition's own date; a cited daily source may not be newer. */
  readonly editionDate: string
}

/** One note as a report names it: its file name and, when the link has one, its full path. */
export interface NoteKey {
  readonly name: string
  readonly path: string | null
}

export class ReportFormatError extends Error {
  constructor(
    message: string,
    /** Papers the refused text lists more than once with differing notes. Only ever a refusal. */
    readonly disputed: readonly string[] = []
  ) {
    super(message)
  }
}

/** An edition past a reader limit. It is never used, but what it says about notes still counts. */
export class ReportLimitError extends ReportFormatError {
  constructor(
    message: string,
    /** Everything the edition designates or refuses, by paper. Never sent to the renderer. */
    readonly refs: ReadonlyMap<string, readonly NoteRef[]>,
    readonly contested?: ParsedEdition['contested']
  ) {
    super(message)
  }
}

export const disputedIn = (error: unknown): readonly string[] =>
  error instanceof ReportFormatError ? error.disputed : []

const reject = (message: string): never => {
  throw new ReportFormatError(message)
}

const PRIORITY_ORDER = { direct: 0, adjacent: 1, weak: 2, unclassified: 3 } as const
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u
const MAX_SCORED_HEADING = 1_200
/** Upper bound on raw weekly paper candidates before de-duplication. */
export const MAX_WEEKLY_CANDIDATES = REPORT_READER_MAX_PAPERS * 10

export function isCalendarDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/**
 * Split a leading `---` frontmatter block. For a truncated prefix the closing fence must be
 * followed by a newline, because the end of the prefix is not the end of the file.
 */
export function splitFrontmatter(
  content: string,
  truncated = false
): { metadata: string; body: string } | null {
  const match = /^\uFEFF?---\n([\s\S]*?)\n---(?:\n|$)/u.exec(content)
  if (!match || (truncated && !match[0].endsWith('\n'))) return null
  return { metadata: match[1]!, body: content.slice(match[0].length) }
}

function unquote(raw: string): string {
  const quoted = /^(?:'((?:[^']|'')*)'|"((?:[^"\\]|\\.)*)")$/u.exec(raw)
  if (!quoted) return raw
  return quoted[1] !== undefined
    ? quoted[1].replaceAll("''", "'")
    : quoted[2]!.replace(/\\(.)/gu, '$1')
}

/** Top-level scalar frontmatter fields. Duplicate keys make the whole header untrustworthy. */
export function frontmatterFields(metadata: string): Map<string, string | null> {
  const fields = new Map<string, string | null>()
  for (const line of metadata.split('\n')) {
    const entry = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*)|[ \t]*)$/u.exec(line)
    if (!entry) continue
    if (fields.has(entry[1]!)) reject('Duplicate frontmatter field')
    // A ` #` or tab-`#` starts a YAML comment; found with one linear search, not a backtracking regex.
    const raw = entry[2] ?? ''
    const comment = raw.search(/[ \t]#/u)
    const value = (comment < 0 ? raw : raw.slice(0, comment)).trim()
    fields.set(entry[1]!, value && value !== 'null' && value !== '~' ? unquote(value) : null)
  }
  return fields
}

/** A bounded inline (`[a, b]`) or block (`- a`) string list. */
export function frontmatterList(metadata: string, key: string): string[] {
  const lines = metadata.split('\n')
  const index = lines.findIndex((line) => line.startsWith(`${key}:`))
  if (index < 0) return []
  const inline = lines[index]!.slice(key.length + 1).trim()
  const raw = inline.startsWith('[') ? inline.replace(/^\[|\]$/gu, '').split(',') : [inline]
  if (!inline) {
    for (const line of lines.slice(index + 1)) {
      const item = /^[ \t]*-[ \t]+(.*)$/u.exec(line)?.[1]
      if (item === undefined) break
      raw.push(item)
    }
  }
  const values = raw
    .map((value) => unquote(value.trim()).replace(/^#/u, '').trim().slice(0, 200).trim())
    .filter(Boolean)
  return [...new Set(values)].slice(0, REPORT_READER_MAX_REFS)
}

function underPrefix(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => path.startsWith(`${prefix}/`))
}

/** Normalize an explicit note path; anything outside the note folders is not a note reference. */
export function notePathRef(candidate: string, prefixes: readonly string[]): NoteRef {
  const withExtension = candidate.endsWith('.md') ? candidate : `${candidate}.md`
  if (!isSafeLlmWikiRelativePath(withExtension) || !underPrefix(withExtension, prefixes))
    return { kind: 'rejected' }
  return { kind: 'path', path: withExtension }
}

function decodeLinkTarget(target: string): string | null {
  try {
    return decodeURIComponent(target)
  } catch {
    return null
  }
}

const NOTE_LABEL =
  /^(?:L1(?:[ \t]+(?:paper[ \t]+)?note|[ \t]*笔记)?|(?:paper[ \t]+)?note|(?:论文|阅读)?笔记)$/iu
const MAX_LABEL = 40
const NOTES_FOLDER = /(?:^|\/)(?:Paper_)?Notes\//u
const DIGEST_TARGET = /(?:^|\/)ArXiv_(?:Daily|Weekly)_[^/]*$/u
const ATTACHMENT = /\.(?:png|jpe?g|gif|svg|webp|avif|bmp|pdf|canvas|base|mp4|mov|mp3)$/iu
const WEB_LINK = /^(?:https?|mailto):/iu

/** Links to digests and attachments never name a paper note. */
export const isOtherFile = (target: string) => DIGEST_TARGET.test(target) || ATTACHMENT.test(target)

/** A label as a reader sees it: no markup or invisible characters, compatible forms unified. */
export function labelText(text: string): string {
  return plainText(text, 1_000)
    .normalize('NFKC')
    .replace(/[\p{Cf}*`~]/gu, '')
    .replace(/[\s_]+/gu, ' ')
    .trim()
}

export function isNoteLabel(text: string): boolean {
  return NOTE_LABEL.test(labelText(text))
}

/** Whether this is a `- L1: …`, `**Note**: …` or `| Paper note | … |` line. */
export function isNoteLine(line: string): boolean {
  const text = line.trimStart()
  const table = text.startsWith('|')
  const rest = table ? text.slice(1) : text.replace(/^[-*+][ \t]+/u, '')
  const end = table ? rest.indexOf('|') : rest.search(/[:：]/u)
  return end >= 0 && end <= MAX_LABEL && isNoteLabel(rest.slice(0, end))
}

/** A local link aimed at a notes folder, whether or not it stays inside the mapped one. */
export function aimsAtNotes({ target, wiki }: Link, context: LinkContext): boolean {
  const decoded = wiki ? target : (decodeLinkTarget(target) ?? target)
  return NOTES_FOLDER.test(decoded) || underPrefix(decoded, context.notePrefixes)
}

/**
 * What one link says about a note: a bare wiki name, a path inside the note folders, `rejected`
 * for any other or malformed local target, or null for an external or undecodable one.
 */
export function noteRefOf({ target, wiki, malformed }: Link, context: LinkContext): NoteRef | null {
  if (/^[A-Za-z][\w+.-]*:/u.test(target)) return null
  if (malformed) return { kind: 'rejected' }
  const decoded = wiki ? target : decodeLinkTarget(target)
  if (decoded === null) return null
  if (wiki && !decoded.includes('/')) return { kind: 'name', name: decoded.replace(/\.md$/u, '') }
  const joined = wiki ? posix.normalize(decoded) : posix.join(context.reportDir, decoded)
  return notePathRef(joined, context.notePrefixes)
}

/** Notes mentioned in free text. Other local links are not notes and are ignored. */
function mentionedNotes(text: string, context: LinkContext): NoteRef[] {
  return linksIn(text).flatMap((link) => {
    const ref = noteRefOf(link, context)
    return ref && (ref.kind !== 'rejected' || aimsAtNotes(link, context)) ? [ref] : []
  })
}

/**
 * Notes named in a place reserved for them. Every local link there must be a usable note; one that
 * is not, or any broken link beside usable ones, is `rejected`. Web links are remarks, not notes.
 */
export function designatedNotes(text: string, context: LinkContext): NoteRef[] {
  const refs = linksIn(text)
    .filter(
      ({ target, malformed }) => !WEB_LINK.test(target) && (malformed || !isOtherFile(target))
    )
    .map((link): NoteRef => {
      const ref = noteRefOf(link, context)
      return !ref || ref.kind === 'rejected' ? { kind: 'rejected' } : { ...ref, designated: true }
    })
  return hasBrokenLink(text) ? [...refs, { kind: 'rejected' }] : refs
}

export function noteKey(ref: NoteRef): NoteKey | null {
  if (ref.kind === 'rejected') return null
  if (ref.kind === 'name') return { name: ref.name, path: null }
  return { name: ref.path.split('/').at(-1)!.replace(/\.md$/u, ''), path: ref.path }
}

/** The one note all keys mean, or null when there is none or they differ. */
export function oneNote(keys: readonly NoteKey[]): NoteKey | null {
  const paths = new Set(keys.flatMap(({ path }) => path ?? []))
  if (paths.size > 1 || new Set(keys.map(({ name }) => name)).size !== 1) return null
  return { name: keys[0]!.name, path: [...paths][0] ?? null }
}

function noteRefsIn(text: string, context: LinkContext): NoteRef[] {
  return text
    .split('\n')
    .flatMap((line) =>
      isNoteLine(line) ? designatedNotes(line, context) : mentionedNotes(line, context)
    )
}

/**
 * The text of one ` · Record: [[raw/papers/records/Name]]` field. Its name is one plain path
 * segment: no folder, traversal, alias, anchor or invisible character.
 */
const RECORD_FIELD =
  /^[ \t]+Record[:：][ \t]*\[\[raw\/papers\/records\/(?![ .])(?![^\]]{0,240}%[0-9A-Fa-f]{2})(?:[^\s[\]|#^\\/<>\p{C}]| ){1,240}(?<! )\]\][ \t]*$/u
const RECORD_LABEL = /^[^\p{L}\p{N}]*record ?:/iu
const RECORD_FOLDER = /(?:^|\/)raw\/papers\/records(?:\/|$)/iu
/** A note field's value that is exactly one link and nothing else. */
const ONE_LINK = /^(?:\*\*[ \t]*)?(?:\[\[[^[\]]+\]\]|\[[^[\]]*\]\([^()]*\))$/u
/** One complete link, whose text is never a separator, or one `·` between fields. */
const LINK_OR_SEPARATOR = /\[\[[^[\]]*\]\]|\[[^[\]]*\]\([^()]*\)|·/gu

/** The `·` separated fields of a line; a `·` inside a complete link is part of that link. */
function lineFields(line: string): string[] {
  const fields: string[] = []
  let start = 0
  for (const { 0: text, index } of line.matchAll(LINK_OR_SEPARATOR)) {
    if (text !== '·') continue
    fields.push(line.slice(start, index))
    start = index + 1
  }
  return [...fields, line.slice(start)]
}

/** Any link syntax but a complete web link, including attachments, images and broken links. */
const linksLocally = (text: string): boolean =>
  linksIn(text).some(({ target, malformed }) => malformed || !WEB_LINK.test(target)) ||
  hasBrokenLink(text) ||
  text.includes('![')

const namesRecord = ({ target, wiki }: Link): boolean =>
  RECORD_FOLDER.test(wiki ? target : (decodeLinkTarget(target) ?? target))

/**
 * Notes a daily note line designates. A line that names a record is accepted only when its first
 * field is exactly one usable note, the exact record field follows directly, and nothing later is
 * a record or links locally. The record is then only text and is never opened. Without a record
 * link, a plain `Record: …` remark is harmless while no later field links locally. Any other
 * record line is refused as a whole: no other field can stand in for the note.
 */
export function dailyLineNotes(line: string, context: LinkContext): NoteRef[] {
  const [first = '', ...later] = lineFields(line)
  const labelled = later.filter((field) => RECORD_LABEL.test(labelText(field)))
  const linked = linksIn(line).some(namesRecord)
  if (!linked && (labelled.length === 0 || !later.some(linksLocally)))
    return designatedNotes(line, context)
  const [record = '', ...rest] = later
  const [note, ...others] = designatedNotes(first, context)
  const exact =
    /[ \t]$/u.test(first) &&
    ONE_LINK.test(first.slice(first.search(/[:：]/u) + 1).trim()) &&
    RECORD_FIELD.test(record) &&
    (rest.length === 0 || /[ \t]$/u.test(record)) &&
    labelled.length === 1 &&
    !rest.some(linksLocally)
  return exact && note && others.length === 0 ? [note] : [{ kind: 'rejected' }]
}

/**
 * Notes of one daily entry. When it designates a note, its ordinary mentions name other papers'
 * notes and do not compete; every designation and every refusal is kept.
 */
function dailyNoteRefs(text: string, context: LinkContext): NoteRef[] {
  const refs = text
    .split('\n')
    .flatMap((line) =>
      isNoteLine(line) ? dailyLineNotes(line, context) : mentionedNotes(line, context)
    )
  const own = refs.filter((ref) => ref.kind === 'rejected' || ref.designated)
  return own.some(({ kind }) => kind !== 'rejected') ? own : refs
}

/** What a second record of the same paper adds to the references of the first one. */
const addedNoteRefs = (first: readonly NoteRef[], second: readonly NoteRef[]) =>
  first.length === 0
    ? second
    : second.filter((ref) => ref.kind === 'rejected' || ref.designated === true)

/**
 * Combine what two records of the same paper say about its note. The first record's references
 * win over mere mentions, but a designated or rejected reference of either one is always kept.
 */
export const mergeNoteRefs = (first: readonly NoteRef[], second: readonly NoteRef[]): NoteRef[] => [
  ...first,
  ...addedNoteRefs(first, second)
]

/** The single cited daily edition, never one dated after the edition that cites it. */
function sourceDateIn(text: string, context: LinkContext, extraCell = ''): string | undefined {
  const dates = new Set<string>()
  for (const { target } of linksIn(text)) {
    const date = /ArXiv_Daily_(\d{4}-\d{2}-\d{2})(?:\.md)?$/u.exec(target)?.[1]
    if (date && isCalendarDate(date)) dates.add(date)
  }
  const bare = /^\s*(\d{4}-\d{2}-\d{2})\s*$/u.exec(plainText(extraCell, 40))?.[1]
  if (dates.size === 0 && bare && isCalendarDate(bare)) dates.add(bare)
  const [only] = dates
  return dates.size === 1 && only! <= context.editionDate ? only : undefined
}

function priorityFrom(value: string | undefined): ReportPaper['priority'] {
  const text = (value ?? '').toLowerCase()
  if (/\bdirect\b|直接/u.test(text)) return 'direct'
  if (/\badjacent\b|相邻/u.test(text)) return 'adjacent'
  if (/\bweak\b|弱/u.test(text)) return 'weak'
  return 'unclassified'
}

function scoreFrom(value: string): number | null {
  const score = /^(\d{1,2})\s*\/\s*10$/u.exec(value.trim())?.[1]
  if (score === undefined) return null
  if (Number(score) > 10) reject('Paper score is out of range')
  return Number(score)
}

export function reasonFrom(value: string | undefined): string | null {
  const text = plainText(value ?? '', 2_000)
  return /^[-—–\s]*$/u.test(text) ? null : text
}

function paperFrom(
  arxivId: string,
  text: string,
  context: LinkContext,
  fields: {
    title: string
    priority: string
    score: string
    reason?: string
    source?: string
    note?: string
  },
  refsIn = noteRefsIn
): ParsedPaper {
  const related = arxivIdsIn(text)
    .filter((id) => id !== arxivId)
    .slice(0, REPORT_READER_MAX_REFS)
  const noteRefs = mergeNoteRefs(refsIn(text, context), designatedNotes(fields.note ?? '', context))
  const sourceDate = sourceDateIn(text, context, fields.source)
  return {
    arxivId,
    title: plainText(fields.title, 1_000) || arxivId,
    priority: priorityFrom(fields.priority),
    score: scoreFrom(fields.score),
    reason: reasonFrom(fields.reason),
    ...(sourceDate ? { sourceDate } : {}),
    ...(related.length ? { related } : {}),
    ...(noteRefs.some(({ kind }) => kind === 'path') ? { hasNoteReference: true } : {}),
    noteRefs
  }
}

function singleId(ids: string[]): string | null {
  if (ids.length > 1) reject('Paper identity is ambiguous')
  return ids[0] ?? null
}

/** A `###` block identity: the arXiv row, else the heading, else the only arXiv link. */
function blockId(block: string): string | null {
  const [headingLine, ...rest] = block.split('\n')
  const rows = rest.filter((line) => /^\|\s*arXiv\b[^|]*\|/iu.test(line))
  const arxivId = rows.length
    ? singleId(arxivIdsIn(rows.join('\n')))
    : (singleId(arxivIdsIn(headingLine!)) ?? singleId(arxivIdsIn(block)))
  if (rows.length && !arxivId) reject('Paper identity row has no official arXiv link')
  return arxivId
}

function blockPaper(block: string, context: LinkContext, refsIn = noteRefsIn): ParsedPaper | null {
  const arxivId = blockId(block)
  if (!arxivId) return null
  const heading = block
    .split('\n')[0]!
    .replace(/^\d+\.[ \t]+/u, '')
    .trim()
  // The score pattern backtracks over whitespace runs; an over-long heading stays a literal title.
  const scored =
    heading.length > MAX_SCORED_HEADING
      ? null
      : /^(.*?)\s+[—–-]\s+(\d{1,2}\/10)(?:[\s,·]+(\w+))?(?:\s+\([^)]*\))?\s*$/u.exec(heading)
  // A digest can name the project that the paper helps, as in "Example angle:".
  const reason =
    /^-[ \t]+(?:[\p{L}\p{N}_-]{1,60} angle|Reason|Why|理由|推荐理由|入选依据)[ \t]*[:：][ \t]*([^\n]+)/imu.exec(
      block
    )?.[1]
  const fields = {
    title: scored?.[1] ?? heading,
    score: scored?.[2] ?? '',
    priority: scored?.[3] ?? '',
    ...(reason ? { reason } : {})
  }
  return paperFrom(arxivId, block, context, fields, refsIn)
}

export function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\||\|$/gu, '')
    .split(/(?<!\\)\|/u)
    .map((cell) => cell.replaceAll('\\|', '|').trim())
}

/** Cells of one row, keeping `[[note|alias]]` in one cell even when its pipe is not escaped. */
export const wikiCells = (row: string): string[] =>
  cells(row.replace(/\[\[[^[\]\n]*\]\]/gu, (link) => link.replace(/\\?\|/gu, '\\|')))

const COLUMNS = {
  title: /paper|title|论文|标题/iu,
  priority: /relevance|priority|相关|优先/iu,
  score: /score|评分|分数/iu,
  reason: /why|reason|angle|理由|依据/iu,
  source: /from|source|date|来源|日期|日报/iu
} as const

/** Papers listed as rows of a Markdown table with a header. */
function tablePapers(table: string[], context: LinkContext): ParsedPaper[] {
  if (table.length < 3 || !/^\|?[\s:|-]+\|?$/u.test(table[1]!.trim())) return []
  const header = cells(table[0]!)
  const column = (key: keyof typeof COLUMNS) => header.findIndex((name) => COLUMNS[key].test(name))
  const index = {
    title: column('title'),
    priority: column('priority'),
    score: column('score'),
    reason: column('reason'),
    source: column('source')
  }
  // A repeated note column is read too, so that differing designations are never overlooked.
  const noteColumns = wikiCells(table[0]!).flatMap((name, at) => (isNoteLabel(name) ? [at] : []))
  const papers: ParsedPaper[] = []
  for (const row of table.slice(2)) {
    const values = cells(row)
    const linked = wikiCells(row)
    const ids = arxivIdsIn(row)
    if (ids.length === 0) continue
    const titleIds = index.title >= 0 ? arxivIdsIn(values[index.title] ?? '') : []
    const arxivId = ids.length === 1 ? ids[0]! : singleId(titleIds)
    if (!arxivId) reject('Table row identity is ambiguous')
    const at = (key: keyof typeof index) => (index[key] >= 0 ? (values[index[key]] ?? '') : '')
    papers.push(
      paperFrom(arxivId!, row, context, {
        title: at('title'),
        priority: at('priority'),
        score: at('score'),
        reason: at('reason'),
        source: at('source'),
        note: noteColumns.map((at) => linked[at] ?? '').join('\n')
      })
    )
  }
  return papers
}

export function sortPapers(papers: ParsedPaper[]): ParsedPaper[] {
  return papers.sort(
    (left, right) => PRIORITY_ORDER[left.priority] - PRIORITY_ORDER[right.priority]
  )
}

export function count(value: string | null | undefined, maximum: number): number | null {
  if (value === null || value === undefined) return null
  if (!/^\d{1,8}$/u.test(value) || Number(value) > maximum) reject('Invalid edition count')
  return Number(value)
}

function runStatus(value: string | null | undefined): Exclude<EditionStatus, 'no-results'> | null {
  if (value === null || value === undefined) return null
  if (value === 'completed' || value === 'partial' || value === 'no-source') return value
  return reject('Unsupported run status')
}

function header(content: string, date: string) {
  const split = splitFrontmatter(content) ?? reject('Missing frontmatter')
  const fields = frontmatterFields(split.metadata)
  const recorded = fields.get('date')
  if (recorded !== undefined && recorded !== date) reject('Edition date does not match its file')
  const scanned = count(fields.get('scanned'), 10_000_000)
  return {
    fields,
    body: split.body,
    scanned: fields.get('scanned_scope') ? null : scanned,
    status: runStatus(fields.get('run_status'))
  }
}

export interface DailyBlock {
  readonly paper: ParsedPaper
  /** The literal `Selected papers` entry the paper was read from. */
  readonly block: string
}

/** The legacy and current Daily ArXiv Scan Markdown contract. */
export function parseDailyMarkdown(
  content: string,
  date: string,
  context: LinkContext
): ParsedEdition {
  const { edition, duplicated } = parseDailyBlocks(content, date, context)
  if (duplicated) reject('Duplicate arXiv identity')
  return edition
}

const paperBlocks = (section: string) => section.split(/^###[ \t]+/mu).slice(1)

/** Papers that several entries list while designating differing or unusable notes. */
function disputedPapers(blocks: readonly string[], context: LinkContext): string[] {
  const entries = new Map<string, NoteRef[][]>()
  for (const block of blocks) {
    try {
      const arxivId = blockId(block)
      if (!arxivId) continue
      const refs = dailyNoteRefs(block, context)
      const known = entries.get(arxivId)
      if (known) known.push(refs)
      else entries.set(arxivId, [refs])
    } catch (error) {
      if (!(error instanceof ReportFormatError)) throw error
    }
  }
  return [...entries].flatMap(([arxivId, listed]) => {
    const refs = listed.flat().filter((ref) => ref.kind === 'rejected' || ref.designated)
    const keys = refs.flatMap((ref) => noteKey(ref) ?? [])
    const agree = refs.length === 0 || (keys.length === refs.length && oneNote(keys) !== null)
    return listed.length > 1 && !agree ? [arxivId] : []
  })
}

/**
 * The same daily contract, keeping each paper with its own entry text. A `duplicated` digest lists
 * one paper twice: it is not a usable edition, but its designations must not be forgotten.
 * A digest of the right date and source that fails another check is refused as a whole; the error
 * then names the papers it repeats with differing notes.
 */
export function parseDailyBlocks(
  content: string,
  date: string,
  context: LinkContext
): { edition: ParsedEdition; entries: DailyBlock[]; duplicated: boolean } {
  const { fields, body, scanned, status } = header(content, date)
  if (fields.get('type') !== 'feed' || fields.get('source') !== 'arxiv' || !fields.get('date'))
    reject('Daily edition does not match its expected source and date')
  const sections = body
    .split(/^##[ \t]+/mu)
    .filter((section) => /^Selected papers[ \t]*\n/iu.test(section))
  try {
    return dailyEntries(fields, sections, scanned, status, context)
  } catch (error) {
    if (!(error instanceof ReportFormatError)) throw error
    const disputed = disputedPapers(sections.flatMap(paperBlocks), context)
    throw new ReportFormatError(error.message, disputed)
  }
}

function dailyEntries(
  fields: Map<string, string | null>,
  sections: readonly string[],
  scanned: number | null,
  status: EditionStatus | null,
  context: LinkContext
): { edition: ParsedEdition; entries: DailyBlock[]; duplicated: boolean } {
  if (status === null) reject('Daily edition has no run status')
  const selected = count(fields.get('selected'), 100)
  const blocks = sections[0] === undefined ? [] : paperBlocks(sections[0])
  if (
    sections.length > 1 ||
    selected !== blocks.length ||
    (status === 'no-source' && selected !== 0)
  )
    reject('Daily edition does not match its selected count')
  const entries = blocks.map((block) => ({
    block,
    paper: blockPaper(block, context, dailyNoteRefs) ?? reject('Paper without identity')
  }))
  const papers = entries.map(({ paper }) => paper)
  const duplicated = new Set(papers.map(({ arxivId }) => arxivId)).size !== papers.length
  const edition: ParsedEdition = {
    status: status === 'completed' && selected === 0 ? 'no-results' : status!,
    selected,
    scanned,
    papers: sortPapers(papers)
  }
  return { edition, entries, duplicated }
}

export function coverage(fields: Map<string, string | null>): {
  coverageStart?: string
  coverageEnd?: string
} {
  const pick = (...keys: string[]) =>
    keys.map((key) => fields.get(key)).find((value) => value) ?? null
  let start = pick('coverage_start', 'week_start', 'period_start')
  let end = pick('coverage_end', 'week_end', 'period_end')
  const combined = fields.get('coverage')
  if (combined && !start && !end) {
    const match = /^(\d{4}-\d{2}-\d{2})\s*(?:\.\.|to|–|—|-|\/|~)\s*(\d{4}-\d{2}-\d{2})$/u.exec(
      combined
    )
    if (!match) reject('Unrecognized weekly coverage')
    ;[start, end] = [match![1]!, match![2]!]
  }
  if (!start && !end) return {}
  if (!start || !end || !isCalendarDate(start) || !isCalendarDate(end) || start > end)
    reject('Weekly coverage needs two ordered calendar dates')
  return { coverageStart: start!, coverageEnd: end! }
}

/**
 * Weekly Markdown: frontmatter metadata plus `###` paper blocks and Markdown table rows.
 * The file must identify itself as a weekly report: a recorded matching `date`, no other `type`
 * than `weekly`, an arXiv `source` when one is given, and either `type: weekly` or a coverage
 * period. Unrelated notes in the weekly folder are rejected instead of read as an empty week.
 */
export function parseWeeklyMarkdown(
  content: string,
  date: string,
  context: LinkContext
): ParsedEdition {
  const { fields, body, scanned, status } = header(content, date)
  const source = fields.get('source')
  const type = fields.get('type')
  if (source !== undefined && source !== 'arxiv') reject('Weekly edition has an unexpected source')
  if (!fields.get('date')) reject('Weekly edition has no recorded date')
  if (type !== undefined && type !== 'weekly') reject('The file is not a weekly report')
  const period = coverage(fields)
  if (type !== 'weekly' && !period.coverageStart)
    reject('The file is not marked as a weekly report')
  const executed = fields.get('executed_at') ?? fields.get('run_at') ?? fields.get('generated_at')
  if (executed && !reportExecutedAtSchema.safeParse(executed).success)
    reject('Unrecognized weekly execution time')
  const unique = new Map<string, ParsedPaper>()
  const refs = new Map<string, NoteRef[]>()
  let candidates = 0
  const add = (papers: readonly ParsedPaper[]) => {
    candidates += papers.length
    for (const paper of papers) {
      // The first entry describes the paper; a later one can still name its note.
      if (!unique.has(paper.arxivId)) unique.set(paper.arxivId, paper)
      const known = refs.get(paper.arxivId)
      // Merged in place: copying the list for every repeated entry would take quadratic time.
      if (known) for (const ref of addedNoteRefs(known, paper.noteRefs)) known.push(ref)
      else refs.set(paper.arxivId, [...paper.noteRefs])
    }
  }
  for (const segment of body.split(/^(?=#{1,3}[ \t])/mu)) {
    const paper = segment.startsWith('### ') ? blockPaper(segment.slice(4), context) : null
    if (paper) {
      add([paper])
      continue
    }
    let table: string[] = []
    for (const line of [...segment.split('\n'), '']) {
      if (line.trim().startsWith('|')) table.push(line)
      else if (table.length) {
        add(tablePapers(table, context))
        table = []
      }
    }
  }
  // Counted only here, so that no entry after the limit loses what it says about its note.
  if (candidates > MAX_WEEKLY_CANDIDATES || unique.size > REPORT_READER_MAX_PAPERS)
    throw new ReportLimitError('Too many weekly papers', refs)
  if (status === 'no-source' && unique.size) reject('A no-source week cannot list papers')
  const derived = status ?? 'completed'
  return {
    status: derived === 'completed' && unique.size === 0 ? 'no-results' : derived,
    selected: count(fields.get('selected'), 100_000),
    scanned,
    ...period,
    ...(executed ? { executedAt: executed } : {}),
    papers: sortPapers(
      [...unique].map(([arxivId, paper]) => ({ ...paper, noteRefs: refs.get(arxivId)! }))
    )
  }
}
