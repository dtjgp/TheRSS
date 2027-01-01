import type { ChildProcess } from 'node:child_process'

export type TrialArguments =
  | { readonly command: 'run' | 'detach'; readonly keep: boolean; readonly build: boolean }
  | { readonly command: 'status' | 'stop' | 'guard'; readonly directory: string }

/** The content of `trial.json`. */
export interface TrialRecord {
  readonly version: 1
  readonly id: string
  readonly state: 'prepared' | 'running' | 'exited'
  readonly directory: string
  /** Of the folder when it was created; a replaced folder has another one. */
  readonly inode: string
  /** Device and inode of each folder when it was created. A trial of an earlier script has none. */
  readonly folderIdentities?: Readonly<Record<'profile' | 'vault' | 'stage', string>>
  /** The application records its folder for Chromium. A trial of an earlier script has no mark. */
  readonly sessionRecord?: true
  /** Why an ended trial could not be verified; it is never deleted then. */
  readonly problem?: string
  readonly log: string
  readonly keep: boolean
  readonly guardPid?: number
  /** Main process of the application and its complete command line. */
  readonly pid?: number
  readonly command?: readonly string[]
}

export interface Trial {
  readonly directory: string
  readonly id: string
  readonly log: string
  readonly keep: boolean
  readonly profile: string
  readonly vault: string
  readonly stage: string
}

export interface TrialWindow {
  readonly windowId: number
  readonly bounds: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
}

export interface SpawnOptions {
  readonly cwd: string
  readonly env: Record<string, string>
  readonly detached: boolean
  readonly stdio: readonly ('ignore' | number)[]
}
export type SpawnFunction = (
  command: string,
  args: readonly string[],
  options: SpawnOptions
) => ChildProcess

/** `temporary` replaces the system temporary directory in tests. */
export interface TrialOptions {
  readonly temporary?: string
}
/** `findHelpers` replaces the process list in tests; `timeout` is what is left of the time limit. */
export interface CleanupOptions extends TrialOptions {
  readonly findHelpers?: (profile: string, timeout: number) => Promise<readonly string[]>
}
type Environment = Record<string, string | undefined>

export function parseArguments(args: readonly string[]): TrialArguments
export function allowedEnvironment(source: Environment): Record<string, string>
/** Removes ELECTRON_OVERRIDE_DIST_PATH from `source` and from this process first. */
export function electronExecutable(source?: Environment): string
export function startProcess(
  role: 'build',
  trial: null,
  options?: { spawn?: SpawnFunction; source?: Environment; log?: 'ignore' | number }
): ChildProcess
export function startProcess(
  role: 'guard' | 'application',
  trial: Trial,
  options?: { spawn?: SpawnFunction; source?: Environment; log?: 'ignore' | number }
): ChildProcess
export function createTrial(options?: TrialOptions & { readonly keep?: boolean }): Promise<Trial>
export function fillTrial(trial: Trial, options?: TrialOptions): Promise<void>
/**
 * Waits for the processes of the trial, checks it again, moves it to a private place, and deletes
 * it there only when it is still the same folder. Otherwise the error names the new place.
 */
export function removeTrial(directory: string, id: string, options?: CleanupOptions): Promise<void>
export function inspectTrial(
  directory: string,
  options?: TrialOptions & {
    /** An earlier record; the trial and the process number must still be the same. */
    readonly expected?: TrialRecord
  }
): Promise<{
  readonly record: TrialRecord
  readonly process: 'not-started' | 'running' | 'exited'
}>
/** Deletes a trial whose application has certainly ended; otherwise says where it is. */
export function discardTrial(trial: Trial, options?: CleanupOptions): Promise<void>
export function detachTrial(
  options?: TrialOptions & {
    readonly keep?: boolean
    readonly source?: Environment
    readonly findWindow?: (pid: number) => Promise<TrialWindow | null>
    readonly timeout?: number
  }
): Promise<
  TrialWindow & {
    readonly state: 'window-visible'
    readonly pid: number
    readonly directory: string
    readonly log: string
  }
>
