/**
 * False for ever after its window was left. A task that waited asks it before it uses the database
 * again, because the application can close the database without waiting for this task. The old
 * interfaces give none, and nothing changes for them. Contract: M4_CONTRACT.md, section 10.
 */
export type StillWanted = () => boolean

export class NoLongerWantedError extends Error {
  constructor() {
    super('The window of this task was closed. Nothing was saved.')
    this.name = 'NoLongerWantedError'
  }
}

export const isWanted = (stillWanted: StillWanted | undefined): boolean => stillWanted?.() ?? true

export function requireWanted(stillWanted: StillWanted | undefined): void {
  if (!isWanted(stillWanted)) throw new NoLongerWantedError()
}
