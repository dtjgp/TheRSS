import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'

/**
 * Two answers of macOS itself. The start of the application and the scripts in `scripts/` use the
 * same ones, so this file imports only Node.js. No variable of the environment changes an answer.
 */
const ask = (tool: string, args: readonly string[]): string =>
  execFileSync(tool, args, {
    encoding: 'utf8',
    env: {},
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 5000,
    killSignal: 'SIGKILL'
  }).replace(/\n$/u, '')

/** The identifier at the top of an `Info.plist`, as XML or binary. Null when it cannot be read. */
export function bundleIdentifier(informationPath: string): string | null {
  const key = ['-extract', 'CFBundleIdentifier', 'raw', '-expect', 'string']
  try {
    return ask('/usr/bin/plutil', [...key, '-o', '-', informationPath])
  } catch {
    return null
  }
}

/** The real path of the temporary folder that the system gives the current user. */
export const userTemporaryFolder = (): string =>
  realpathSync(ask('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR']))
