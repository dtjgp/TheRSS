export interface SyntheticReportOptions {
  /** Add the 2026-12-17 edition with 30 papers and one complete note. Default: false. */
  readonly longEdition?: boolean
  /** Add 2026-12-16 (partial), 2026-12-15 (no papers) and 2026-12-14 (no source). Default: false. */
  readonly runStates?: boolean
  /** Add the weekly edition of 2026-12-26 with three papers, and one note. Default: false. */
  readonly weeklyHistory?: boolean
}

/** Write synthetic editions and notes below an existing folder. Rejects when one already exists. */
export function writeSyntheticReports(root: string, options?: SyntheticReportOptions): Promise<void>

/** Create two synthetic source folders. The caller removes `baseDir`. */
export function createSyntheticReaderSources(options?: SyntheticReportOptions): Promise<{
  readonly baseDir: string
  readonly rootA: string
  readonly rootB: string
}>
