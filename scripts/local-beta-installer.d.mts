export interface LocalBetaInstallReceipt {
  schemaVersion: 1
  status: 'completed'
  applicationVersion: string
  completedAt: string
  targetApp: string
  previousApp: string | null
  /** Of the application that was replaced. The lock has it too, before anything moves. */
  previousBundleSha256: string | null
  databasePath: string
  databaseBackup: string | null
  databasePreserved: boolean
  sourceAsarSha256: string
  installedAsarSha256: string
  sourceBundleSha256: string
  installedBundleSha256: string
  receiptPath: string
}

export interface LocalBetaInstallOptions {
  applicationsDirectory: string
  applicationVersion: string
  copyApp?: (source: string, destination: string) => void | Promise<void>
  /** Fills the empty and private file of the backup. */
  copyDatabase?: (databasePath: string, backupPath: string) => void | Promise<void>
  databasePath: string
  /** Of the one package that may be installed. */
  expectedFingerprint?: string
  force?: boolean
  isAppRunning?: (applicationPath: string) => boolean
  processId: number
  renameApp?: (from: string, to: string) => Promise<void>
  sourceApp: string
  timestamp: string
}

export function installLocalBeta(options: LocalBetaInstallOptions): Promise<LocalBetaInstallReceipt>

export function bundleFingerprint(applicationPath: string): Promise<string>

/** Throws for everything except `--force` and one `--expect=<fingerprint>`. */
export function installerArguments(given: readonly string[]): {
  force: boolean
  expectedFingerprint?: string
}
