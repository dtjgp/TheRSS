import { readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'

/**
 * The quality checks also run on Linux, which has neither the tools of macOS nor its folders. There
 * the tests use these answers. On macOS they use the real ones.
 */
export async function macSystemOr(original: () => Promise<object>): Promise<object> {
  if (process.platform === 'darwin') return original()
  return {
    bundleIdentifier: (path: string) => {
      try {
        const text = readFileSync(path, 'utf8')
        return /<key>CFBundleIdentifier<\/key>\s*<string>([^<]*)</u.exec(text)?.[1] ?? null
      } catch {
        return null
      }
    },
    userTemporaryFolder: () => realpathSync(tmpdir())
  }
}
