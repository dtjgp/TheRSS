import type { ChildProcess } from 'node:child_process'
import type { Electron } from '@playwright/test'

interface Application {
  process(): ChildProcess
  close(): Promise<void>
}
interface CommandResult {
  status: number | null
  stdout: string
  stderr: string
}
export interface TimeLimit {
  left(step?: number): number
  within<T>(label: string, run: (time: number) => Promise<T>): Promise<T>
}
type Variables = Readonly<Record<string, string | undefined>>
export function withPlaywright<T>(
  run: (given: {
    electron: Electron
    temporary: string
    environment: Record<string, string>
  }) => Promise<T>
): Promise<T>
export function cleanEnvironment(variables: Variables, temporary: string): Record<string, string>
export function timeLimit(total: number): TimeLimit
/** The process may still run, so its folder must stay. */
export class StillRunning extends Error {}
/** Null, or the problem when the process had to be stopped. It has ended in both cases. */
export function closeApplication(application: Application, closeTime?: number): Promise<unknown>
/** Rejects with the problem of the closing. The folder stays only when the process may still run. */
export function closeAndRemove(
  application: Application,
  folder: string,
  closeTime?: number
): Promise<void>
/** Rejects with `problem`, or with StillRunning when the closing did. */
export function closeAfterFailure(problem: unknown, close: () => Promise<void>): Promise<never>
export function withWindow<A extends Application, T>(
  limit: TimeLimit,
  launch: (timeout: number) => Promise<A>,
  run: (application: A) => Promise<T>,
  closeTime?: number
): Promise<T>
export function withFolder<T>(
  parent: string,
  prefix: string,
  run: (folder: string) => Promise<T>
): Promise<T>
export function runCommand(
  limit: TimeLimit,
  tool: string,
  args: readonly string[],
  variables?: Variables
): CommandResult
export function hasKeychainEntry(
  name: string,
  run: (tool: string, args: readonly string[]) => CommandResult
): boolean
