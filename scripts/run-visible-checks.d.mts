export interface VisibleCheck {
  name: string
  /** Before an installation. A failure ends the run. */
  required: boolean
  /** For Node. */
  args: string[]
}
type Variables = Readonly<Record<string, string | undefined>>
/** Throws when the system does not name its temporary folder. */
export function checkEnvironment(
  variables: Variables,
  askTemporary?: () => string
): {
  variables: Record<string, string>
  removed: string[]
}
export function visibleChecks(given: { bundle: string; expected: string }): VisibleCheck[]
export function runCheck(
  check: { args: readonly string[]; signal?: AbortSignal },
  variables: Variables
): Promise<number>
export function withLock<T>(lock: string, run: () => Promise<T>): Promise<T>
export function runVisibleChecks(given: {
  lock: string
  bundle: string
  expected: string
  checks: readonly VisibleCheck[]
  report: (line: string) => void
  run: (check: VisibleCheck) => Promise<number>
  signal: AbortSignal
}): Promise<number>
