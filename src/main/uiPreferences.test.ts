import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_UI_PREFERENCES, type UiPreferences } from '../shared/unifiedSettings'
import { UI_PREFERENCES_FILE, createUiPreferences, nextZoom } from './uiPreferences'

let folder: string
let file: string
const allowed = () => undefined
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'therss-preferences-'))
  file = join(folder, UI_PREFERENCES_FILE)
})
afterEach(() => {
  chmodSync(folder, 0o700)
  rmSync(folder, { recursive: true, force: true })
})

const stored: UiPreferences = { theme: 'dark', zoom: 1.3, defaultRunner: 'codex', language: 'en' }
const read = (): unknown => JSON.parse(readFileSync(file, 'utf8'))

describe('the preference file at the start (A2)', () => {
  it('gives what the last run saved', async () => {
    const first = createUiPreferences(folder, allowed)
    await first.save(stored)
    expect(createUiPreferences(folder, allowed).current()).toEqual(stored)
    expect(read()).toEqual({ version: 1, ...stored })
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readdirSync(folder)).toEqual([UI_PREFERENCES_FILE])
  })

  it('has the defaults without a file, and does not create one', () => {
    expect(createUiPreferences(folder, allowed).current()).toEqual(DEFAULT_UI_PREFERENCES)
    expect(existsSync(file)).toBe(false)
  })

  it.each([
    ['damaged', '{"version":1,'],
    ['empty', ''],
    ['too large', JSON.stringify({ version: 1, ...stored }) + ' '.repeat(4_096)],
    ['of an unknown version', JSON.stringify({ version: 2, ...stored })],
    ['without a version', JSON.stringify(stored)],
    ['with an unknown field', JSON.stringify({ version: 1, ...stored, other: 1 })],
    ['with a wrong value', JSON.stringify({ version: 1, ...stored, zoom: 3 })],
    ['not an object', '[]']
  ])('has the defaults with a file that is %s, and the next save replaces it', async (_, text) => {
    writeFileSync(file, text)
    const preferences = createUiPreferences(folder, allowed)
    expect(preferences.current()).toEqual(DEFAULT_UI_PREFERENCES)
    expect(readFileSync(file, 'utf8')).toBe(text)
    expect((await preferences.save({ theme: 'light' })).status).toBe('saved')
    expect(read()).toEqual({ version: 1, ...DEFAULT_UI_PREFERENCES, theme: 'light' })
  })

  it.each([
    ['is missing', undefined],
    ['is not known', 'fr'],
    ['is a number', 7],
    ['is empty', null]
  ])('is Chinese when the language %s, and keeps everything else (LA2)', async (_, language) => {
    writeFileSync(file, JSON.stringify({ version: 1, ...stored, language }))
    const preferences = createUiPreferences(folder, allowed)
    expect(preferences.current()).toEqual({ ...stored, language: 'zh' })
    await preferences.save({ theme: 'light' })
    expect(read()).toEqual({ version: 1, ...stored, theme: 'light', language: 'zh' })
  })

  it('accepts a file of exactly 4 KB', () => {
    writeFileSync(file, JSON.stringify({ version: 1, ...stored }).padEnd(4_096))
    expect(createUiPreferences(folder, allowed).current()).toEqual(stored)
  })

  it('follows no link and reads no folder', () => {
    const other = join(folder, 'other.json')
    writeFileSync(other, JSON.stringify({ version: 1, ...stored }))
    symlinkSync(other, file)
    expect(createUiPreferences(folder, allowed).current()).toEqual(DEFAULT_UI_PREFERENCES)
    rmSync(file)
    mkdirSync(file)
    expect(createUiPreferences(folder, allowed).current()).toEqual(DEFAULT_UI_PREFERENCES)
  })
})

describe('saving', () => {
  it('keeps the other fields, also when two saves run together', async () => {
    const preferences = createUiPreferences(folder, allowed)
    const results = await Promise.all([
      preferences.save({ theme: 'dark' }),
      preferences.save({ defaultRunner: 'claude' }),
      preferences.save({ language: 'en' }),
      preferences.save({ zoom: 1.2 })
    ])
    const last = { theme: 'dark', zoom: 1.2, defaultRunner: 'claude', language: 'en' }
    expect(results.at(-1)).toEqual({ status: 'saved', preferences: last })
    expect(preferences.current()).toEqual(last)
    expect(read()).toEqual({ version: 1, ...last })
  })

  it('reports a save that failed, keeps the old value, and works again afterwards', async () => {
    const preferences = createUiPreferences(folder, allowed)
    await preferences.save(stored)
    chmodSync(folder, 0o500)
    expect(await preferences.save({ theme: 'light' })).toEqual({ status: 'not-saved' })
    expect(preferences.current()).toEqual(stored)
    chmodSync(folder, 0o700)
    expect(read()).toEqual({ version: 1, ...stored })
    expect((await preferences.save({ theme: 'light' })).status).toBe('saved')
  })

  it('leaves no temporary file when the last step fails', async () => {
    const preferences = createUiPreferences(folder, allowed)
    mkdirSync(join(file, 'inside'), { recursive: true })
    expect(await preferences.save({ theme: 'light' })).toEqual({ status: 'not-saved' })
    expect(readdirSync(folder)).toEqual([UI_PREFERENCES_FILE])
  })

  it('writes nothing into a folder that was replaced', async () => {
    const beforeWrite = vi.fn(() => {
      throw new Error('replaced')
    })
    const preferences = createUiPreferences(folder, beforeWrite)
    expect(await preferences.save({ theme: 'dark' })).toEqual({ status: 'not-saved' })
    expect(beforeWrite).toHaveBeenCalled()
    expect(readdirSync(folder)).toEqual([])
  })

  it('refuses a value outside the range', async () => {
    const preferences = createUiPreferences(folder, allowed)
    expect(await preferences.save({ language: 'fr' as 'en' })).toEqual({ status: 'not-saved' })
    expect(await preferences.save({ zoom: 2 })).toEqual({ status: 'not-saved' })
    expect(existsSync(file)).toBe(false)
  })

  it('tells when every accepted write has ended', async () => {
    const preferences = createUiPreferences(folder, allowed)
    void preferences.save({ theme: 'dark' })
    void preferences.save({ zoom: 0.8 })
    await preferences.settled()
    expect(read()).toMatchObject({ theme: 'dark', zoom: 0.8 })
  })
})

describe('the zoom of the menu', () => {
  it('has exact steps of 10% from 80% to 150%', () => {
    const steps = [1]
    while (nextZoom(steps.at(-1)!, 'in') !== steps.at(-1)) steps.push(nextZoom(steps.at(-1)!, 'in'))
    expect(steps).toEqual([1, 1.1, 1.2, 1.3, 1.4, 1.5])
    expect(nextZoom(1, 'out')).toBe(0.9)
    expect(nextZoom(0.9, 'out')).toBe(0.8)
    expect(nextZoom(0.8, 'out')).toBe(0.8)
    expect(nextZoom(1.4, 'reset')).toBe(1)
  })
})
