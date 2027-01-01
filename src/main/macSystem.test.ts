import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bundleIdentifier, userTemporaryFolder } from './macSystem'

// macOS only: these ask the real commands of macOS. Other tests replace them.
describe.runIf(process.platform === 'darwin')('the answers of macOS', () => {
  let folder: string
  let file: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'therss-system-'))
    file = join(folder, 'Info.plist')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(folder, { recursive: true, force: true })
  })
  const write = (content: string, format: string) => {
    writeFileSync(file, `<plist version="1.0"><dict>${content}</dict></plist>`)
    execFileSync('/usr/bin/plutil', ['-convert', format, file])
  }
  const key = '<key>CFBundleIdentifier</key>'

  it.each(['xml1', 'binary1'])('reads the identifier of the bundle from %s', (format) => {
    write(
      `<key>Other</key><dict>${key}<string>inner</string></dict>${key}<string>a.b</string>`,
      format
    )
    expect(bundleIdentifier(file)).toBe('a.b')
    write(`<key>Other</key><dict>${key}<string>inner</string></dict>`, format)
    expect(bundleIdentifier(file)).toBeNull()
    write(`${key}<integer>1</integer>`, format)
    expect(bundleIdentifier(file)).toBeNull()
  })

  it('has no identifier for a file that is absent or no property list', () => {
    expect(bundleIdentifier(file)).toBeNull()
    writeFileSync(file, 'text')
    expect(bundleIdentifier(file)).toBeNull()
  })

  it('knows the temporary folder of the user without the variables', () => {
    const root = userTemporaryFolder()
    vi.stubEnv('TMPDIR', homedir())
    vi.stubEnv('MAC_CHROMIUM_TMPDIR', homedir())
    expect(userTemporaryFolder()).toBe(root)
    expect(root).toBe(realpathSync(root))
    expect(root).toMatch(/^\/private\/var\/folders\/.+\/T$/u)
  })
})
