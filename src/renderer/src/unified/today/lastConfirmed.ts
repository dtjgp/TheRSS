import { workKeyOf, type WorkKey } from '../../../../shared/library'
import type { LibrarySnapshot } from '../app/library'

/** What a list needs to leave out dismissed works. Nothing can be written from it. */
export type ShownWorks = ReadonlyMap<WorkKey, { readonly marks: { readonly dismissed: boolean } }>

type Item = Parameters<typeof workKeyOf>[0]

/**
 * Which works of one list are dismissed, as the library has confirmed it last. A mark that cannot be
 * read again becomes unknown in the library, and nothing may be written then; but the same list must
 * not bring a dismissed work back or lose its numbers because of that. This is only for the screen,
 * and only for the works of one `scope`: another edition or search begins with nothing.
 */
export class LastConfirmed {
  private scope: string | null = null
  private readonly dismissed = new Map<WorkKey, boolean>()
  /** A write or an undo of these was on its way, and nobody knows yet how it ended. */
  private readonly written = new Set<WorkKey>()

  /** The works of the library, and those of this list that are unknown now but were known before. */
  follow(
    { works, writing }: Pick<LibrarySnapshot, 'works' | 'writing'>,
    scope: string | null,
    items: readonly Item[]
  ): ShownWorks {
    if (scope !== this.scope) {
      this.scope = scope
      this.dismissed.clear()
      this.written.clear()
    }
    const last: (readonly [WorkKey, { readonly marks: { readonly dismissed: boolean } }])[] = []
    for (const key of items.flatMap((item) => workKeyOf(item) ?? [])) {
      const state = works.get(key)
      if (writing.has(key)) this.written.add(key)
      else if (state) {
        this.dismissed.set(key, state.marks.dismissed)
        this.written.delete(key)
      } else if (this.written.delete(key)) {
        // It can have been stored or not. So the work is listed, and it is in no number.
        this.dismissed.delete(key)
      }
      const dismissed = this.dismissed.get(key)
      if (!state && dismissed !== undefined) last.push([key, { marks: { dismissed } }])
    }
    return last.length === 0 ? works : new Map([...works, ...last])
  }
}
