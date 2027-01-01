/** What one read of the open folder has seen. */
export interface Seen {
  /** Reads are numbered by their start, which is not always the order in which they see the disk. */
  readonly order: number
  readonly config: string
  /** The days of the folder, or null when it was not there. */
  readonly days: readonly string[] | null
  readonly date: string | null
  /** The rows of this day, or null when the file could not be read. */
  readonly rows: readonly string[] | null
  /** The read had no answer, or an error. A named day says nothing about the others then. */
  readonly isError?: true
  /** The folder could not be listed. Then the lists from before are not used any more. */
  readonly isUnlisted?: true
}
interface Answer {
  readonly seen: Seen
  /** Another process has read the file and written its rows. */
  readonly isElsewhere: boolean
  /** The last read that had started when this one answered. */
  readonly latest: number
  /** The settings were changed while it ran, so nobody uses it. */
  isDropped: boolean
}
const rowOf = (date: string | null, id: string, title: string): string => `${date} ${id} ${title}`

/** Mulberry32. The same seed gives the same operations on every computer. */
export function generator(seed: number) {
  let state = seed
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
  return {
    chance: (part: number): boolean => next() < part,
    pick: <T>(values: readonly T[]): T => values[Math.floor(next() * values.length)] as T
  }
}

/**
 * What a user can know from the answers of the disk, whether or not the database took them. It
 * says of one shown paper if the newest answer about its day has it. It uses no code of the index.
 */
export class AnsweredReads {
  readonly reads: Seen[] = []
  #started = 0
  readonly #answers: Answer[] = []
  #settled = 0

  /** `limit`: a list of this length proves nothing about the days that it does not name. */
  constructor(private readonly limit: () => number) {}

  /** The number of a read that starts now. */
  start(): number {
    return (this.#started += 1)
  }

  /** Another process has written these rows. */
  answerElsewhere(seen: Omit<Seen, 'order'>): void {
    const latest = this.#started
    this.#answers.push({
      seen: { ...seen, order: latest },
      isElsewhere: true,
      latest,
      isDropped: false
    })
  }

  /** A read has answered. The program sees it in one of the next turns. */
  answer(seen: Seen, isStillWanted: () => boolean): void {
    const answer: Answer = { seen, isElsewhere: false, latest: this.#started, isDropped: false }
    const count = this.#answers.push(answer)
    setImmediate(() => {
      answer.isDropped = !isStillWanted()
      this.#settled = Math.max(this.#settled, count)
    })
  }

  /**
   * What the index has of a listed day after all answers. Undefined when nobody has read the file
   * that is there now, or has answered only for other settings.
   */
  last(config: string, date: string): Seen | undefined {
    let last: Seen | undefined
    let list = 0
    let newest = 0
    let floor = 0
    for (const { seen, isElsewhere, latest, isDropped } of this.#answers) {
      if (isDropped || seen.config !== config) continue
      if (isElsewhere) {
        // The rows of the other process are taken as they are. Its errors make this one read again.
        if (seen.date === date && seen.rows) last = seen
        continue
      }
      if (seen.order > list && !seen.isError) {
        list = seen.order
        const isWhole = seen.days !== null && seen.days.length < this.limit()
        if (isWhole && !seen.days.includes(date)) {
          floor = latest
          last = undefined
        }
      }
      if (seen.date !== date || seen.order <= Math.max(newest, floor)) continue
      newest = seen.order
      last = seen
    }
    return last
  }

  /** The newest day had an error, and nobody has read the newest day since. */
  isInDoubt(config: string): boolean {
    let isInDoubt = false
    const own = this.#answers.filter(
      ({ seen, isElsewhere, isDropped }) => !isElsewhere && !isDropped && seen.config === config
    )
    for (const { seen } of own.sort((one, other) => one.seen.order - other.seen.order))
      if (seen.date === null && seen.isError) isInDoubt = true
      else if (seen.days && seen.date === (seen.days[0] ?? null)) isInDoubt = false
    return isInDoubt
  }

  /** The last read could not list the folder, and nobody has listed it since. */
  isUnlisted(config: string): boolean {
    let last: Seen | undefined
    for (const { seen, isElsewhere, isDropped } of this.#answers) {
      if (isElsewhere || isDropped || seen.config !== config) continue
      if (seen.isError && !seen.isUnlisted) continue
      if (seen.order > (last?.order ?? 0)) last = seen
    }
    return last?.isUnlisted === true
  }

  /** The last answers can still be on their way to the program. */
  allows(config: string, date: string, id: string, title: string): boolean {
    for (let count = this.#settled; count <= this.#answers.length; count += 1)
      if (this.#allowsAfter(count, config, date, rowOf(date, id, title))) return true
    return false
  }

  #allowsAfter(count: number, config: string, date: string, row: string): boolean {
    let list: Seen | undefined
    let newest: Seen | undefined
    /** Reads up to this one can have seen the file that was deleted since. */
    let floor = 0
    /** The last read of the newest day that had an error. */
    let doubt = 0
    for (const { seen, isElsewhere, latest, isDropped } of this.#answers.slice(0, count)) {
      if (isElsewhere || isDropped || seen.config !== config) continue
      if (seen.isError && seen.date === null) doubt = Math.max(doubt, seen.order)
      if (
        seen.order > (list?.order ?? 0) &&
        !(seen.isError && seen.date !== null && !seen.isUnlisted)
      ) {
        list = seen
        const isWhole = seen.days !== null && seen.days.length < this.limit()
        if (isWhole && !seen.days.includes(date)) floor = Math.max(floor, latest)
      }
      if (seen.date === date && seen.order > (newest?.order ?? 0)) newest = seen
    }
    if (!list?.days || !newest) return false
    // Nobody knows which file had the error, so the newest one must be read again.
    if (list.days[0] === date && newest.order < doubt) return false
    return newest.order > floor && newest.rows?.includes(row) === true
  }
}

/** The papers that a complete search must show: each with its newest day that can be read. */
export function expectedHits(
  days: ReadonlyMap<string, ReadonlyMap<string, string> | null>,
  works: ReadonlySet<string>,
  limit: number
): { date: string; id: string; title: string }[] {
  const found = new Map<string, { date: string; id: string; title: string }>()
  for (const date of [...days.keys()].sort().reverse().slice(0, limit))
    for (const [id, title] of days.get(date) ?? [])
      if (!works.has(id) && !found.has(id)) found.set(id, { date, id, title })
  return [...found.values()].sort((one, other) => (one.id < other.id ? -1 : 1))
}
