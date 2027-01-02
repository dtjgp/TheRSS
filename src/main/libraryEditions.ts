import type { ReportPlace } from '../core/storage/library/changes'
import { requireWanted, type StillWanted } from '../core/stillWanted'
import type { WorkOrigin } from '../shared/library'
import type { ReaderReportEnvelope, ReaderReportRequest } from '../shared/readerWorkspace'
import type { ReaderService } from './readerService'
import { OneReadAtATime, type ReportReadQueue } from './reportReadQueue'

/**
 * Issues a ticket with every report edition and verifies it before a write of the library. The
 * page cannot name a title or a source itself. Contract: M3_CONTRACT.md, section 9.8.
 */
const EDITIONS_MAX = 50
type ReportOrigin = Extract<WorkOrigin, { kind: 'report' }>
type Kind = ReaderReportRequest['kind']

interface Edition {
  readonly scope: string
  readonly kind: Kind
  readonly date: string
  readonly papers: ReadonlyMap<string, { readonly title: string }>
}
export interface EditionRead {
  readonly envelope: ReaderReportEnvelope
  readonly ticket: string | null
  readonly edition: Edition | null
}
export interface VerifiedPlace extends ReportPlace {
  readonly generation: number
}

interface ReadTask {
  readonly generation: number
  readonly stillWanted: StillWanted | undefined
}

/** The page may have asked for one format, and the token depends on the file that was read. */
const FORMATS = [undefined, 'json', 'markdown'] as const

export class LibraryEditions {
  /** The reports with tickets, for the pages. */
  readonly reader: ReaderService
  /** Counts the changes of the report settings, of this process and of another one. */
  #generation = 0
  #config: string
  /** The source that is open now. Undefined until the reader answered in this generation. */
  #scope: string | null | undefined
  /** The index in the background follows every change, also one of another process. */
  onChange?: () => void
  /** The editions that the index has read. The search shows them, and a page never opened them. */
  findKnown?: (date: string, ticket: string) => Edition | undefined
  /** The last editions that a page received, the newest last. */
  readonly #editions = new Map<string, Edition>()

  constructor(
    private readonly service: ReaderService,
    /** The stored settings that decide which reports are open. */
    private readonly config: () => string,
    /** Every read of a daily report, of a page, a search, a write or the index, waits here. */
    readonly queue: ReportReadQueue = new OneReadAtATime()
  ) {
    this.#config = config()
    const follow = async <T extends { readonly sourceScope: string | null }>(
      answer: Promise<T>,
      stillWanted: StillWanted | undefined
    ): Promise<T> => {
      const generation = this.#generation
      const value = await answer
      requireWanted(stillWanted)
      this.sync()
      if (generation === this.#generation) this.#scope = value.sourceScope
      return value
    }
    this.reader = {
      ...service,
      getConfig: (stillWanted) => follow(service.getConfig(stillWanted), stillWanted),
      getState: (scope, stillWanted) => follow(service.getState(scope, stillWanted), stillWanted),
      readReport: async (request, stillWanted) =>
        this.publish(await this.#read(request, { stillWanted }))
    }
  }

  get generation(): number {
    return this.#generation
  }

  /** False after any change of the settings. Under the write lock nothing can change them. */
  isCurrent(generation: number): boolean {
    return generation === this.#generation && this.config() === this.#config
  }

  /** Another process shows no commit, so the stored settings are compared before each use. */
  sync(): void {
    if (this.config() !== this.#config) this.invalidate()
  }

  /** Runs in the turn of the commit, before any other request can start. */
  invalidate(): void {
    this.#generation += 1
    this.#config = this.config()
    this.#scope = undefined
    this.#editions.clear()
    this.onChange?.()
  }

  /** For a page that waits in the queue. Nothing is known of the report before `publish`. */
  async readForPage(
    request: ReaderReportRequest,
    generation: number,
    stillWanted?: StillWanted
  ): Promise<EditionRead | null> {
    return this.#read(request, { generation, stillWanted })
  }

  /** The page receives this report now, and can write from it. */
  publish({ envelope, ticket, edition }: EditionRead): ReaderReportEnvelope {
    if (!ticket || !edition) return envelope
    this.#scope = edition.scope
    this.#editions.delete(ticket)
    this.#editions.set(ticket, edition)
    if (this.#editions.size > EDITIONS_MAX)
      this.#editions.delete(this.#editions.keys().next().value as string)
    return { ...envelope, ticket }
  }

  /**
   * For an index in the background: it must not push out the editions of the pages. Null, without
   * a read, when the settings of the given generation are gone.
   */
  async readInBackground(
    request: ReaderReportRequest,
    generation = this.#generation,
    stillWanted?: StillWanted
  ): Promise<ReaderReportEnvelope | null> {
    return (await this.#read(request, { generation, stillWanted }))?.envelope ?? null
  }

  /** Asks the reader once in each generation. Read `openScope` in the turn of the write. */
  async findScope(stillWanted?: StillWanted): Promise<void> {
    this.sync()
    if (this.#scope === undefined) await this.reader.getConfig(stillWanted).catch(() => undefined)
  }
  get openScope(): string | null {
    return this.#scope ?? null
  }

  /** Null for anything that differs from what the main process itself reads now. */
  async verify(origin: ReportOrigin, stillWanted?: StillWanted): Promise<VerifiedPlace | null> {
    this.sync()
    const generation = this.#generation
    if (origin.ticket.split('.')[0] !== String(generation)) return null
    const edition =
      this.#editions.get(origin.ticket) ??
      this.findKnown?.(origin.date, origin.ticket) ??
      (await this.#readAgain(origin, generation, stillWanted))
    requireWanted(stillWanted)
    this.sync()
    const title = edition?.papers.get(origin.arxivId)?.title
    if (
      !edition ||
      title === undefined ||
      generation !== this.#generation ||
      edition.kind !== origin.report ||
      edition.date !== origin.date
    )
      return null
    const { report, date, arxivId } = origin
    return { scope: edition.scope, arxivId, title, report, date, generation }
  }

  async #readAgain(
    { report, date, ticket }: ReportOrigin,
    generation: number,
    stillWanted: StillWanted | undefined
  ): Promise<Edition | null> {
    for (const format of FORMATS) {
      try {
        const request = { kind: report, date, ...(format ? { format } : {}) }
        const again = {
          read: () => this.#read(request, { generation, stillWanted }),
          finish: (read: EditionRead | null) => read
        }
        const read = await (report === 'daily' ? this.queue.run('write', again) : again.read())
        if (!read) return null
        if (read.ticket === ticket) return read.edition
      } catch {
        // Another format can still be readable.
      }
    }
    return null
  }

  /** Null, without a read, when the given generation is gone. */
  async #read(request: unknown, task: Omit<ReadTask, 'generation'>): Promise<EditionRead>
  async #read(request: unknown, task: ReadTask): Promise<EditionRead | null>
  async #read(
    request: unknown,
    { generation: expected, stillWanted }: Partial<ReadTask>
  ): Promise<EditionRead | null> {
    // It can have waited in the queue.
    requireWanted(stillWanted)
    this.sync()
    const generation = this.#generation
    if (expected !== undefined && expected !== generation) return null
    const envelope = await this.service.readReport(request, stillWanted)
    requireWanted(stillWanted)
    this.sync()
    const { result, sourceScope } = envelope
    if (
      generation !== this.#generation ||
      !result?.editionToken ||
      result.date === null ||
      sourceScope === null
    )
      return { envelope, ticket: null, edition: null }
    return {
      envelope,
      ticket: `${generation}.${result.editionToken}`,
      edition: {
        scope: sourceScope,
        kind: result.kind,
        date: result.date,
        papers: new Map(result.papers.map(({ arxivId, title }) => [arxivId, { title }]))
      }
    }
  }
}
