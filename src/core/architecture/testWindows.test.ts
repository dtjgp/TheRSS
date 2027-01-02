import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  isBuildServer,
  mayShowWindows,
  quietExecutable,
  refusedVariables
} from '../../../scripts/test-windows.mjs'

/** R5: only paths and variables are compared here. No process is started. */

describe('which variables let a test show its windows', () => {
  it.each([undefined, '', 'false', '0', 'no', 'FALSE', 'null', ' '])('not CI=%j', (CI) => {
    expect(isBuildServer({ CI })).toBe(false)
    expect(mayShowWindows({ CI })).toBe(false)
  })
  it.each(['true', 'TRUE', '1'])('CI=%j of a build server', (CI) => {
    expect(mayShowWindows({ CI })).toBe(true)
  })
  it('only the exact word that the user has agreed to', () => {
    expect(mayShowWindows({ THERSS_TEST_WINDOWS: 'visible' })).toBe(true)
    expect(mayShowWindows({ THERSS_TEST_WINDOWS: '1' })).toBe(false)
  })
})

describe('which variables stop a quiet run', () => {
  it('another Electron, also an empty folder, and a packaged application', () => {
    expect(refusedVariables({ ELECTRON_OVERRIDE_DIST_PATH: '/somewhere/dist' })).toMatch(
      /ELECTRON_OVERRIDE_DIST_PATH/u
    )
    expect(refusedVariables({ THERSS_E2E_EXECUTABLE: '/A.app/Contents/MacOS/A' })).toMatch(
      /THERSS_E2E_EXECUTABLE/u
    )
    expect(refusedVariables({ CI: 'false' })).toBeNull()
  })
  it('not the trial script, which removes the variable itself', () => {
    const script = resolve('scripts/trial-unified-ui.mjs')
    const env = { ELECTRON_OVERRIDE_DIST_PATH: '/somewhere/dist' }
    expect(refusedVariables(env, script)).toBeNull()
    expect(refusedVariables({ ...env, THERSS_E2E_EXECUTABLE: '/a' }, script)).not.toBeNull()
  })
})

describe('which program a quiet run starts', () => {
  const NAME = 'Electron.app/Contents/MacOS/Electron'
  let root: string
  let known: { electron: string; quiet: string }
  const put = (path: string) => {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, '')
    return file
  }
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'therss-windows-')))
    known = { electron: put(`dist/${NAME}`), quiet: put(`quiet/${NAME}`) }
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('the copy for the Electron of the repository, also through a link', () => {
    const link = join(root, 'link')
    symlinkSync(known.electron, link)
    for (const file of [known.electron, link, known.quiet])
      expect(quietExecutable(file, known)).toBe(known.quiet)
  })
  it('every other program unchanged', () => {
    for (const file of ['git', '/usr/bin/plutil', process.execPath])
      expect(quietExecutable(file, known)).toBe(file)
  })
  it.each([
    ['another folder of Electron', `fake/${NAME}`],
    ['a packaged application', 'release/TheRSS.app/Contents/MacOS/TheRSS'],
    ['Electron without a bundle', 'plain/electron']
  ])('refuses %s, also when it does not exist', (_name, path) => {
    expect(() => quietExecutable(join(root, path), known)).toThrow(/THERSS_TEST_WINDOWS=visible/u)
    expect(() => quietExecutable(put(path), known)).toThrow(/THERSS_TEST_WINDOWS=visible/u)
  })
})
