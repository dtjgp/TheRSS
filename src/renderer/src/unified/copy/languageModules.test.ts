import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { setLanguage } from './language'

/** LA5: both languages have the same texts, and the module that joins them leaves none out. */

const COPY = join(process.cwd(), 'src/renderer/src/unified/copy')
const namesIn = (folder: string): readonly string[] =>
  readdirSync(join(COPY, folder)).filter((name) => /^[^.]+\.ts$/u.test(name))
const load = (path: string) => import(join(COPY, path)) as Promise<Record<string, unknown>>
/** The dates of the English files, which Chinese takes from `src/shared/readerDisplay.ts`. */
const ONLY_ENGLISH = ['dates.ts']

/** The structure without the words: names, kinds and the length of lists. */
function shapeOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shapeOf)
  if (typeof value !== 'object' || value === null) {
    // A text can be missing in both languages, but then it is not a text in one of them only.
    return value === null ? 'nothing' : typeof value
  }
  return Object.fromEntries(
    Object.entries(value)
      .map(([name, part]) => [name, shapeOf(part)] as const)
      .sort(([one], [other]) => (one < other ? -1 : 1))
  )
}

/** Every object and function of a module by its path. Lists belong to one language. */
function partsOf(value: unknown, path = ''): readonly (readonly [string, unknown])[] {
  if (typeof value === 'function') return [[path, value]]
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return []
  const inside = Object.entries(value).flatMap(([name, part]) => partsOf(part, `${path}.${name}`))
  return path ? [[path, value], ...inside] : inside
}

afterAll(() => setLanguage('zh'))

it('the same files exist in both languages', () => {
  const chinese = namesIn('zh')
  expect(chinese.length).toBeGreaterThan(15)
  expect(namesIn('en').filter((name) => !ONLY_ENGLISH.includes(name))).toEqual(chinese)
  expect(namesIn('')).toEqual(expect.arrayContaining([...chinese]))
})

describe.each(namesIn('zh'))('%s', (name) => {
  it('has the same names, kinds and lengths in both languages', async () => {
    const [zh, en, joined] = await Promise.all([load(`zh/${name}`), load(`en/${name}`), load(name)])
    expect(shapeOf({ ...en })).toEqual(shapeOf({ ...zh }))
    expect(Object.keys(joined)).toEqual(expect.arrayContaining(Object.keys(zh)))
  })

  it('keeps its objects and functions when the language changes', async () => {
    const joined = await load(name)
    setLanguage('zh')
    const before = partsOf({ ...joined })
    setLanguage('en')
    const after = partsOf({ ...joined })
    expect(after.map(([path]) => path)).toEqual(before.map(([path]) => path))
    after.forEach(([path, part], index) => expect(part, path).toBe(before[index]![1]))
  })
})
