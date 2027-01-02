import type { NoteKey } from './reportReaderMarkdown'

/** Which paper each note of a week belongs to, by everything the week says. No filesystem access. */

/** All claims on one note taken together: the one arXiv ID they name, or null when they differ. */
interface Verdict {
  arxivId: string | null
  /** Some claim can identify the note; hidden claims and refusals can only dispute it. */
  usable: boolean
}

/** Refused text: the papers it may mean and the notes it names, read again on every use. */
export interface Refusal {
  readonly arxivIds: readonly string[]
  readonly keys: () => Iterable<NoteKey>
}

/**
 * Claims by note name; a note is identified only when every relevant claim names one arXiv ID.
 * Only the verdict of each note is kept, so repeated or many-sided claims take no more room.
 * Refusals are kept as text: they matter only to a note that something else names or finds.
 */
export class ClaimIndex {
  /** Verdicts by path, with the bare name under null, beside the verdict on the name as a whole. */
  private readonly byName = new Map<string, { all: Verdict; paths: Map<string | null, Verdict> }>()
  private refusals: readonly Refusal[] = []

  add({ name, path }: NoteKey, arxivId: string, usable: boolean): void {
    const named = this.byName.get(name)
    if (!named) {
      const paths = new Map([[path, { arxivId, usable }]])
      this.byName.set(name, { all: { arxivId, usable }, paths })
      return
    }
    const verdict = named.paths.get(path)
    if (!verdict) named.paths.set(path, { arxivId, usable })
    for (const known of verdict ? [named.all, verdict] : [named.all]) {
      if (known.arxivId !== arxivId) known.arxivId = null
      known.usable ||= usable
    }
  }

  /** Record every refusal, once and after all claims: only names claimed by then are indexed. */
  refuse(refusals: readonly Refusal[]): void {
    this.refusals = refusals
    for (const { arxivIds, keys } of refusals)
      if (arxivIds.length)
        for (const key of keys())
          if (this.byName.has(key.name))
            for (const arxivId of arxivIds.slice(0, 2)) this.add(key, arxivId, false)
  }

  /** What is said about this note, when everything that may mean it names one arXiv ID. */
  private verdict({ name, path }: NoteKey): Verdict | null {
    const named = this.byName.get(name)
    // A bare name may mean any note of that name, so it brings every claim on the name with it.
    const vague = path === null || named?.paths.has(null)
    const relevant = vague ? named?.all : named?.paths.get(path)
    return relevant?.arxivId ? relevant : null
  }

  agreed(key: NoteKey): boolean {
    return this.verdict(key) !== null
  }

  /** The arXiv ID that undisputed, usable claims give this note. */
  match(key: NoteKey): string | null {
    const verdict = this.verdict(key)
    return verdict?.usable ? verdict.arxivId : null
  }

  /**
   * Whether anything gives the note at `path` to another paper than `arxivId`. For a note the week
   * may never have named: its name is then looked up in the refusals, which are not indexed.
   */
  contested(arxivId: string, path: string): boolean {
    const name = path.split('/').at(-1)!.replace(/\.md$/u, '')
    const named = this.byName.get(name)
    if (named) {
      const relevant = named.paths.has(null) ? named.all : named.paths.get(path)
      return relevant !== undefined && relevant.arxivId !== arxivId
    }
    for (const { arxivIds, keys } of this.refusals)
      if (arxivIds.some((id) => id !== arxivId))
        for (const key of keys())
          if (key.name === name && (key.path === null || key.path === path)) return true
    return false
  }
}
