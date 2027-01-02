import { z } from 'zod'
import type { DiscoveryItem, DiscoveryItemKind, DiscoverySource } from './discovery'
import { llmWikiArxivIdSchema } from './llmWikiLibrary'
import type { AnalysisArtifactState } from './models'
import { READER_NOTE_MAX_LENGTH, READER_PROJECT_MAX_LENGTH } from './readerState'
import type { ReportPaper } from './reportReader'

/** The library of the unified interface. ADR 0015 and M3_CONTRACT.md sections 9 and 10 own it. */
export const LIBRARY_PAGE_SIZE = 50
export const LIBRARY_STATES_MAX = 200
export const LIBRARY_WORK_NOTES_MAX = 200
export const LIBRARY_WORK_PROJECTS_MAX = 100
/** Input above the stored limits is a `limit` refusal up to this length, and invalid beyond it. */
export const LIBRARY_TEXT_INPUT_MAX = 100_000

const ITEM_ID_MAX_LENGTH = 300
const HUGGING_FACE_PAPERS: DiscoverySource = 'folo:64'

/** Opaque in the renderer: `arxiv:<ID without version>` or `item:<item ID>`. */
export type WorkKey = string & { readonly __work: unique symbol }
/** A report paper, or an item of any source. Falls back to `item:` when the ID does not qualify. */
export type WorkIdentity =
  { readonly arxivId: string } | Pick<DiscoveryItem, 'id' | 'source' | 'kind' | 'externalId'>

/**
 * The identifier without its version and subject class, or null when arXiv never issued one of
 * this form. New identifiers start in 2007-04 and have five digits from 2015-01.
 */
export function arxivWorkId(candidate: string): string | null {
  const id = candidate.replace(/v[1-9]\d*$/u, '')
  const current = /^(\d{2})(\d{2})\.(\d{4,5})$/u.exec(id)
  if (current) {
    const [, year, month, number] = current as unknown as [string, string, string, string]
    const issued = Number(year + month)
    const isIssued =
      Number(month) >= 1 &&
      Number(month) <= 12 &&
      issued >= 704 &&
      Number(number) > 0 &&
      number.length === (issued >= 1501 ? 5 : 4)
    return isIssued ? id : null
  }
  const old = /^([a-z]+(?:-[a-z]+)*)(?:\.[a-z-]{2,})?\/(\d{2})(\d{2})(\d{3})$/iu.exec(id)
  if (!old) return null
  const [, archive, year, month, number] = old as unknown as [
    string,
    string,
    string,
    string,
    string
  ]
  const issued = (Number(year) >= 91 ? 190_000 : 200_000) + Number(year + month)
  const isIssued =
    Number(month) >= 1 &&
    Number(month) <= 12 &&
    issued >= 199_107 &&
    issued <= 200_703 &&
    Number(number) > 0
  return isIssued ? `${archive.toLowerCase()}/${year}${month}${number}` : null
}

/** Only arXiv itself and Hugging Face papers name an arXiv paper; equal text elsewhere does not. */
export function workKeyOf(from: WorkIdentity): WorkKey | null {
  if ('arxivId' in from) {
    const arxivId = arxivWorkId(from.arxivId)
    return arxivId ? (`arxiv:${arxivId}` as WorkKey) : null
  }
  if (from.id.length < 1 || from.id.length > ITEM_ID_MAX_LENGTH) return null
  if (from.source === 'arxiv' || (from.source === HUGGING_FACE_PAPERS && from.kind === 'paper')) {
    const arxivId = arxivWorkId(from.externalId)
    if (arxivId) return `arxiv:${arxivId}` as WorkKey
  }
  return `item:${from.id}` as WorkKey
}

export type OldDataCategory =
  | 'reader-json'
  | 'reader-values'
  | 'reader-scope'
  | 'reader-time'
  | 'reader-limit'
  | 'item-time'
  | 'item-id'
/** Only for `old-data`: one of seven categories, and no text of the user. */
export interface OldDataFault {
  readonly category: OldDataCategory
  readonly count: number
}
export type LibraryProblem = 'busy' | 'backup' | 'old-data' | 'counts' | 'newer' | 'other'
export type LibraryStatus =
  /** `outside` counts takeovers and writes of another process. `skipped` counts bad old rows. */
  | { readonly phase: 'ready'; readonly outside: number; readonly skipped: number }
  | {
      readonly phase: 'failed'
      readonly problem: LibraryProblem
      readonly fault: OldDataFault | null
    }
/** `seq` is taken in the same synchronous step as the read. `value` is null while not ready. */
export interface Reply<T> {
  readonly seq: number
  readonly status: LibraryStatus
  readonly value: T | null
}

export const WORK_MARKS = ['saved', 'queued', 'read', 'dismissed'] as const
export type WorkMark = (typeof WORK_MARKS)[number]
export interface WorkState {
  readonly key: WorkKey
  readonly marks: Readonly<Record<WorkMark, boolean>>
  readonly projectIds: readonly string[]
  readonly noteCount: number
  readonly analysisCount: number
  /** The library has the work or a version of it, also without a mark. A report alone is not enough. */
  readonly isStored: boolean
}

export interface ReportEdition {
  readonly report: 'daily' | 'weekly'
  readonly date: string
}
/** Where the user acted. The main process reads the content itself. */
export type WorkOrigin =
  | { readonly kind: 'work' }
  | { readonly kind: 'item'; readonly itemId: string }
  | { readonly kind: 'session'; readonly sessionId: string; readonly itemId: string }
  | ({
      readonly kind: 'report'
      readonly ticket: string
      readonly arxivId: string
    } & ReportEdition)

export interface LibraryListRequest {
  readonly view: 'queued' | 'saved' | 'analyzed' | 'dismissed' | { readonly projectId: string }
  readonly type: 'all' | 'paper' | 'code' | 'article'
  readonly wiki: 'all' | 'recorded' | 'other'
  readonly cursor: string | null
}
export interface LibraryEntry {
  readonly state: WorkState
  readonly arxivId: string | null
  readonly itemKind: DiscoveryItemKind
  /** Null when no source has one. The page then shows the identifier. */
  readonly title: { readonly text: string; readonly from: 'item' | ReportEdition } | null
  readonly reason: string | null
  readonly priority: ReportPaper['priority'] | null
  readonly source: DiscoverySource | null
  readonly date: string | null
}
export interface LibraryPage {
  readonly entries: readonly LibraryEntry[]
  readonly total: number
  /** How many of `total` are no papers, also on the pages that are not shown. */
  readonly others: number
  readonly next: string | null
  /** False when the wiki cannot be read; a wiki filter then has no result. */
  readonly wikiReadable: boolean
}

export interface WorkVersion {
  readonly itemId: string
  readonly source: DiscoverySource
  readonly externalId: string
  readonly title: string
  readonly authors: readonly string[]
  readonly summary: string | null
  readonly url: string
  readonly publishedAt: string
  readonly obtainedAt: string
  /** True when only the old `last_seen_at` is known. */
  readonly about: boolean
  readonly saved: boolean
}
export interface WorkNote {
  readonly id: string
  readonly text: string
  readonly createdAt: string | null
  readonly updatedAt: string | null
}
export interface WorkRecord {
  readonly entry: LibraryEntry
  /** The display item first. */
  readonly versions: readonly WorkVersion[]
  readonly editions: readonly string[]
  readonly notes: readonly WorkNote[]
  readonly analyses: readonly AnalysisArtifactState[]
}
/** `count` does not include dismissed works. */
export interface Project {
  readonly id: string
  readonly name: string
  readonly count: number
}

export interface OnWork {
  readonly key: WorkKey
  readonly origin: WorkOrigin
}
/** `noteId` and a new `projectId` are UUIDs of the page. A repeated request uses the same one. */
export type LibraryChange =
  | (OnWork & {
      readonly kind: 'mark'
      readonly mark: WorkMark
      readonly value: boolean
      readonly by: 'user' | 'opening'
    })
  | (OnWork & { readonly kind: 'member'; readonly projectId: string; readonly value: boolean })
  | {
      readonly kind: 'create-project'
      readonly projectId: string
      readonly name: string
      readonly first: OnWork | null
    }
  | { readonly kind: 'rename-project'; readonly projectId: string; readonly name: string }
  | { readonly kind: 'delete-project'; readonly projectId: string }
  | (OnWork & { readonly kind: 'add-note'; readonly noteId: string; readonly text: string })
  | {
      readonly kind: 'edit-note'
      readonly key: WorkKey
      readonly noteId: string
      readonly expected: string
      readonly text: string
    }
  | {
      readonly kind: 'delete-note'
      readonly key: WorkKey
      readonly noteId: string
      readonly expected: string
    }

export type ChangeRefusal =
  'conflict' | 'stale' | 'unchanged' | 'limit' | 'duplicate' | 'missing' | 'dismissed'
/** The state of the works that the change names, read in the same transaction. */
export interface ChangeAfter {
  readonly works: readonly WorkState[]
  readonly projects: readonly Project[] | null
  readonly notes: readonly WorkNote[] | null
}
export type ChangeResult =
  /** `changeId` is null for a change without undo, and for a repeated request. */
  | (ChangeAfter & { readonly result: 'done'; readonly changeId: string | null })
  | (ChangeAfter & { readonly result: 'refused'; readonly reason: ChangeRefusal })
  /** Certainly not stored. A rejected call means that the result is unknown. */
  | { readonly result: 'failed'; readonly problem: 'busy' | 'storage' }

export type PaperInfoResult = 'done' | 'kept' | 'missing' | 'limited' | 'failed'

export const SEARCH_SCOPES = ['daily', 'saved', 'results', 'notes', 'projects', 'analyses'] as const
export type SearchScope = (typeof SEARCH_SCOPES)[number]
export type SearchGroup = SearchScope | 'other'
/** `date` is that of the report or of the search. */
export interface SearchPlace {
  readonly group: SearchGroup
  readonly date: string | null
  readonly weekly: boolean
}
export type SearchHit =
  /** `found` has every place that matched, also those of a later group. */
  | {
      readonly kind: 'work'
      readonly entry: LibraryEntry
      readonly origin: WorkOrigin
      readonly found: readonly SearchPlace[]
    }
  | {
      readonly kind: 'note'
      readonly entry: LibraryEntry
      readonly noteId: string
      readonly excerpt: string
    }
  | { readonly kind: 'project'; readonly project: Project }
  | {
      readonly kind: 'analysis'
      readonly entry: LibraryEntry | null
      readonly analysisId: string
    }
export interface LibrarySearch {
  readonly groups: readonly {
    readonly group: SearchGroup
    readonly hits: readonly SearchHit[]
    readonly more: boolean
  }[]
  readonly index: {
    readonly state: 'none' | 'running' | 'done' | 'failed'
    readonly done: number
    readonly total: number
  }
}

export interface LibraryApi {
  /**
   * Every method opens the library first. This one also takes over old edits. `retry` repeats a
   * failed start.
   */
  open(retry: boolean): Promise<Reply<null>>
  /** At most 200 keys. An unknown work returns the default state. */
  states(keys: readonly WorkKey[]): Promise<Reply<readonly WorkState[]>>
  list(request: LibraryListRequest): Promise<Reply<LibraryPage | 'expired'>>
  /** Null when ready and the work does not exist. */
  work(key: WorkKey): Promise<Reply<WorkRecord>>
  projects(): Promise<Reply<readonly Project[]>>
  search(query: string, scope: SearchScope | 'all'): Promise<Reply<LibrarySearch>>
  retryIndex(): Promise<Reply<null>>
  change(change: LibraryChange): Promise<Reply<ChangeResult>>
  undo(changeId: string): Promise<Reply<ChangeResult>>
  fetchPaperInfo(key: WorkKey): Promise<Reply<PaperInfoResult>>
}

// ---------- Requests at the IPC boundary. Every object is strict.

const identifierSchema = z
  .string()
  .min(1)
  .max(ITEM_ID_MAX_LENGTH)
  .refine((value) => !/\p{Cc}/u.test(value), 'Invalid record identifier')
const uuidSchema = z.uuid()

function isWorkKey(value: string): boolean {
  if (value.startsWith('arxiv:')) return arxivWorkId(value.slice(6)) === value.slice(6)
  return value.startsWith('item:') && identifierSchema.safeParse(value.slice(5)).success
}
export const workKeySchema: z.ZodType<WorkKey> = z.custom<WorkKey>(
  (value) => typeof value === 'string' && isWorkKey(value),
  'Invalid work key'
)

/** The generation of the report settings and the token of the edition. Opaque in the renderer. */
export const reportTicketSchema = z
  .string()
  .max(90)
  .regex(/^\d{1,15}\.[0-9a-f]{64}$/u)

export const workOriginSchema: z.ZodType<WorkOrigin> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('work') }).strict(),
  z.object({ kind: z.literal('item'), itemId: identifierSchema }).strict(),
  z
    .object({ kind: z.literal('session'), sessionId: identifierSchema, itemId: identifierSchema })
    .strict(),
  z
    .object({
      kind: z.literal('report'),
      ticket: reportTicketSchema,
      arxivId: llmWikiArxivIdSchema,
      report: z.enum(['daily', 'weekly']),
      date: z.iso.date()
    })
    .strict()
])

/** Trimmed as the old Reader does. The store decides about the length and the same name. */
const projectNameSchema = z
  .string()
  .max(LIBRARY_TEXT_INPUT_MAX)
  .refine((name) => !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(name), 'Project names must be plain text')
  .trim()
  .min(1)
export const isLibraryProjectName = (name: string): boolean =>
  name.length <= READER_PROJECT_MAX_LENGTH

/** The old Reader counts before it changes line ends, so a longer text must stay too long. */
const noteTextSchema = z
  .string()
  .max(LIBRARY_TEXT_INPUT_MAX)
  .refine((text) => !/[^\P{Cc}\n\t\r]|\p{Cs}/u.test(text), 'Notes must be plain text')
  .refine((text) => text.trim().length > 0, 'Notes cannot be blank')
  .transform((text) =>
    text.length > READER_NOTE_MAX_LENGTH ? text : text.replace(/\r\n?/gu, '\n')
  )
export const isLibraryNoteText = (text: string): boolean => text.length <= READER_NOTE_MAX_LENGTH

const onWork = { key: workKeySchema, origin: workOriginSchema }
const expectedNoteSchema = z.string().min(1).max(READER_NOTE_MAX_LENGTH)
export const libraryChangeSchema: z.ZodType<LibraryChange> = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('mark'),
      ...onWork,
      mark: z.enum(WORK_MARKS),
      value: z.boolean(),
      by: z.enum(['user', 'opening'])
    })
    .strict()
    .refine(
      ({ by, mark, value }) => by === 'user' || (mark === 'read' && value),
      'Opening a work can only mark it as read'
    ),
  z
    .object({ kind: z.literal('member'), ...onWork, projectId: uuidSchema, value: z.boolean() })
    .strict(),
  z
    .object({
      kind: z.literal('create-project'),
      projectId: uuidSchema,
      name: projectNameSchema,
      first: z.object(onWork).strict().nullable()
    })
    .strict(),
  z
    .object({ kind: z.literal('rename-project'), projectId: uuidSchema, name: projectNameSchema })
    .strict(),
  z.object({ kind: z.literal('delete-project'), projectId: uuidSchema }).strict(),
  z
    .object({ kind: z.literal('add-note'), ...onWork, noteId: uuidSchema, text: noteTextSchema })
    .strict(),
  z
    .object({
      kind: z.literal('edit-note'),
      key: workKeySchema,
      noteId: uuidSchema,
      expected: expectedNoteSchema,
      text: noteTextSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal('delete-note'),
      key: workKeySchema,
      noteId: uuidSchema,
      expected: expectedNoteSchema
    })
    .strict()
])

export const libraryListRequestSchema: z.ZodType<LibraryListRequest> = z
  .object({
    view: z.union([
      z.enum(['queued', 'saved', 'analyzed', 'dismissed']),
      z.object({ projectId: uuidSchema }).strict()
    ]),
    type: z.enum(['all', 'paper', 'code', 'article']),
    wiki: z.enum(['all', 'recorded', 'other']),
    cursor: z.string().min(1).max(2_000).nullable()
  })
  .strict()

/** The complete argument list of each method, so that an extra argument is refused too. */
export const libraryArguments = {
  open: z.tuple([z.boolean()]),
  states: z.tuple([z.array(workKeySchema).max(LIBRARY_STATES_MAX)]),
  list: z.tuple([libraryListRequestSchema]),
  work: z.tuple([workKeySchema]),
  projects: z.tuple([]),
  search: z.tuple([z.string().max(500), z.enum([...SEARCH_SCOPES, 'all'])]),
  retryIndex: z.tuple([]),
  change: z.tuple([libraryChangeSchema]),
  undo: z.tuple([uuidSchema]),
  fetchPaperInfo: z.tuple([workKeySchema])
} as const satisfies Record<keyof LibraryApi, z.ZodType>
