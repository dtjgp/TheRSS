/**
 * The daily reports are read one after the other, so that the order of the starts, of what each
 * read sees on the disk and of the answers is always the same. A read ends when its files are
 * closed and its answer is used. Contract: M3_CONTRACT.md, section 9.8.
 */
/**
 * A page waits for at most one read of the background, and the background for all pages. A write
 * has to check its report. It waits as a page does.
 */
export type ReadFor = 'page' | 'write' | 'background'

export interface QueuedRead<Answer, Result> {
  /** Starts only when no other read is in progress. */
  readonly read: () => Promise<Answer>
  /** Uses the answer in the turn in which it comes, before the next read starts. */
  readonly finish: (answer: Answer) => Result
}
export interface ReportReadQueue {
  run<Answer, Result>(who: ReadFor, work: QueuedRead<Answer, Result>): Promise<Result>
  /** The program ends. Reads that have not started are refused, but not those of a write. */
  stop(): void
}

/** A disk that does not answer must not stop all other reads. A late answer is not used. */
const READ_LIMIT_MS = 15_000

export class ReportReadTimeout extends Error {
  constructor() {
    super('The report could not be read in time. Try again.')
    this.name = 'ReportReadTimeout'
  }
}

export class ReportReadsStopped extends Error {
  constructor() {
    super('The report was not read, because TheRSS is closing.')
    this.name = 'ReportReadsStopped'
  }
}

interface Waiting {
  readonly who: ReadFor
  readonly start: () => void
  readonly refuse: (error: Error) => void
}

export class OneReadAtATime implements ReportReadQueue {
  #isBusy = false
  #isStopped = false
  #waiting: readonly Waiting[] = []

  constructor(private readonly limit = READ_LIMIT_MS) {}

  async run<Answer, Result>(
    who: ReadFor,
    { read, finish }: QueuedRead<Answer, Result>
  ): Promise<Result> {
    if (this.#isStopped && who !== 'write') throw new ReportReadsStopped()
    if (this.#isBusy)
      await new Promise<void>((start, refuse) => {
        this.#waiting = [...this.#waiting, { who, start, refuse }]
      })
    this.#isBusy = true
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ReportReadTimeout()), this.limit)
      })
      return finish(await Promise.race([read(), timeout]))
    } finally {
      clearTimeout(timer)
      const next = this.#waiting.find(({ who }) => who !== 'background') ?? this.#waiting[0]
      this.#waiting = this.#waiting.filter((one) => one !== next)
      // The next one takes over directly, so that nobody else can come between.
      if (next) next.start()
      else this.#isBusy = false
    }
  }

  stop(): void {
    this.#isStopped = true
    const refused = this.#waiting.filter(({ who }) => who !== 'write')
    this.#waiting = this.#waiting.filter(({ who }) => who === 'write')
    for (const { refuse } of refused) refuse(new ReportReadsStopped())
  }
}
