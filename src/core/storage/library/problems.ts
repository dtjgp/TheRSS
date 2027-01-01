import type { LibraryProblem, OldDataFault } from '../../../shared/library'
import { LibraryDataError } from './oldRows'

/** Why the library is not ready. It carries a category and a count, and never the first error. */
export class LibraryFailure extends Error {
  constructor(
    readonly problem: LibraryProblem,
    readonly fault: OldDataFault | null = null
  ) {
    super(`The library is not ready: ${problem}`)
    this.name = 'LibraryFailure'
  }
}

export function isBusy(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^SQLITE_(?:BUSY|LOCKED)/u.test(code)
}

export function failureOf(error: unknown): LibraryFailure {
  if (error instanceof LibraryFailure) return error
  if (error instanceof LibraryDataError) return new LibraryFailure('old-data', error.fault)
  return new LibraryFailure(isBusy(error) ? 'busy' : 'other')
}
