import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { preparePrivateFolder } from './privateFolder'

/** The one check of the folder of the backups. M5_CONTRACT.md, section 8. */
const hooks = vi.hoisted(() => ({ beforeOpen: null as (() => void) | null }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const openSync: typeof fs.openSync = (...args) => {
    hooks.beforeOpen?.()
    return fs.openSync(...args)
  }
  return { ...fs, default: { ...fs, openSync }, openSync }
})

let root: string
let folder: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'therss-private-'))
  folder = join(root, 'backups')
})
afterEach(() => {
  hooks.beforeOpen = null
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})
const modeOf = (path: string) => statSync(path).mode & 0o777
const make = (mode: number, path = folder) => {
  mkdirSync(path)
  chmodSync(path, mode)
}

describe('the private folder', () => {
  it('is made for the user only', () => {
    preparePrivateFolder(folder).check()
    expect(modeOf(folder)).toBe(0o700)
  })

  it.each([0o755, 0o777, 0o750, 0o701])('is closed for others when it was %o', (mode) => {
    make(mode)
    writeFileSync(join(folder, 'earlier'), 'Earlier')
    chmodSync(join(folder, 'earlier'), 0o644)
    preparePrivateFolder(folder).check()
    expect(modeOf(folder)).toBe(0o700)
    expect(readFileSync(join(folder, 'earlier'), 'utf8')).toBe('Earlier')
    expect(modeOf(join(folder, 'earlier'))).toBe(0o644)
  })

  it.each([0o500, 0o600, 0o300, 0o055, 0o000])(
    'gets no right back that its owner does not have: %o',
    (mode) => {
      make(mode)
      expect(() => preparePrivateFolder(folder)).toThrow('private folder')
      const found = modeOf(folder)
      // So that the folder can be removed.
      chmodSync(folder, 0o700)
      expect(found).toBe(mode)
    }
  )

  it.each([0o1700, 0o1755, 0o2755])('is refused with a special right: %o (R6)', (mode) => {
    make(mode)
    const full = () => statSync(folder).mode & 0o7777
    expect(full()).toBe(mode)
    expect(() => preparePrivateFolder(folder)).toThrow('private folder')
    expect(full()).toBe(mode)
  })

  it('is refused later when it got a special right (R6)', () => {
    const prepared = preparePrivateFolder(folder)
    chmodSync(folder, 0o1700)
    expect(() => prepared.check()).toThrow('private folder')
  })

  it('is neither a link nor a file, and their targets stay', () => {
    const other = join(root, 'other')
    make(0o755, other)
    symlinkSync(other, folder)
    expect(() => preparePrivateFolder(folder)).toThrow('private folder')
    expect(modeOf(other)).toBe(0o755)
    rmSync(folder)
    writeFileSync(folder, 'A file')
    expect(() => preparePrivateFolder(folder)).toThrow('private folder')
    expect(readFileSync(folder, 'utf8')).toBe('A file')
  })

  it('is not the one of another user', () => {
    make(0o755)
    vi.spyOn(process, 'getuid').mockReturnValue(process.getuid!() + 1)
    expect(() => preparePrivateFolder(folder)).toThrow('private folder')
    expect(modeOf(folder)).toBe(0o755)
  })

  it.each([
    ['a link', (other: string) => symlinkSync(other, folder)],
    ['another folder', (other: string) => renameSync(other, folder)]
  ])('is refused when %s takes its place during the check', (_name, replace) => {
    make(0o755)
    const other = join(root, 'other')
    make(0o755, other)
    const { ino } = statSync(other)
    hooks.beforeOpen = () => {
      hooks.beforeOpen = null
      renameSync(folder, join(root, 'moved'))
      replace(other)
    }
    expect(() => preparePrivateFolder(folder)).toThrow()
    expect(statSync(folder).ino).toBe(ino)
    expect([modeOf(folder), modeOf(join(root, 'moved'))]).toEqual([0o755, 0o755])
  })

  it('notices later that it was replaced or opened again', () => {
    const prepared = preparePrivateFolder(folder)
    chmodSync(folder, 0o755)
    expect(() => prepared.check()).toThrow('private folder')
    chmodSync(folder, 0o700)
    prepared.check()
    renameSync(folder, join(root, 'moved'))
    expect(() => prepared.check()).toThrow('private folder')
    make(0o700)
    expect(() => prepared.check()).toThrow('private folder')
    expect(readdirSync(folder)).toEqual([])
  })
})
