import type { LeaveAnswer } from '../../../../shared/unifiedSettings'

export type UnsavedKind = Exclude<keyof LeaveAnswer, 'requestId'>

/** Who has something that is lost when the window closes. Only true or false, never the content. */
export interface Unsaved {
  /** `isTrue` is called at the moment of the question. The returned function takes it out. */
  readonly register: (kind: UnsavedKind, isTrue: () => boolean) => () => void
  readonly answer: () => Omit<LeaveAnswer, 'requestId'>
}

/** Step M4-4 stops the editing and sends the answer. */
export function createUnsaved(): Unsaved {
  const checks = new Set<{ readonly kind: UnsavedKind; readonly isTrue: () => boolean }>()
  const has = (kind: UnsavedKind) =>
    [...checks].some((check) => check.kind === kind && check.isTrue())
  return {
    register: (kind, isTrue) => {
      const check = { kind, isTrue }
      checks.add(check)
      return () => void checks.delete(check)
    },
    answer: () => ({ notes: has('notes'), settings: has('settings'), saving: has('saving') })
  }
}
