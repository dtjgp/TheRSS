// @vitest-environment jsdom

import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it, vi } from 'vitest'

/**
 * LA9: no module takes a text out of the copy modules while it is loaded, because that text would
 * stay in the language of the start. This loads every module and watches the texts.
 */

const seen = vi.hoisted(() => ({ reads: [] as { stack: string; text: string }[] }))
vi.mock('./language', async (load) => {
  const language = await load<typeof import('./language')>()
  type Parts = Record<string, unknown>
  const watched = (value: unknown, name: string): unknown => {
    const note = () => void seen.reads.push({ stack: new Error().stack ?? '', text: name })
    if (typeof value === 'function')
      return (...args: unknown[]) => {
        note()
        return (value as (...args: unknown[]) => unknown)(...args)
      }
    const result = {}
    for (const [key, part] of Object.entries(value as Parts)) {
      const path = name ? `${name}.${key}` : key
      const isText = typeof part === 'string' || Array.isArray(part) || part === null
      Object.defineProperty(result, key, {
        enumerable: true,
        ...(isText
          ? {
              get: () => {
                note()
                return part
              }
            }
          : {
              value:
                typeof part === 'object' || typeof part === 'function' ? watched(part, path) : part
            })
      })
    }
    return result
  }
  return { ...language, live: (zh: object) => watched(zh, '') }
})

const UNIFIED = join(process.cwd(), 'src/renderer/src/unified')

it('no module keeps a text from the time when it was loaded', async () => {
  const files = readdirSync(UNIFIED, { recursive: true, encoding: 'utf8' }).filter(
    (name) =>
      /\.tsx?$/u.test(name) &&
      !/\.(?:test|testSupport)\.tsx?$/u.test(name) &&
      !/^copy\/(?:zh|en)\//u.test(name) &&
      name !== 'main.tsx'
  )
  expect(files.length).toBeGreaterThan(100)
  for (const name of files) await import(/* @vite-ignore */ join(UNIFIED, name))
  const places = seen.reads.map(({ stack, text }) => {
    const [, place = 'unknown'] =
      stack
        .split('\n')
        .map((line) => /(\/[^():]*\/unified\/[^():]+):\d+/u.exec(line))
        .find((match) => match && !match[1]!.endsWith('/copy/moduleReads.test.ts')) ?? []
    return `${relative(UNIFIED, place)} ${text}`
  })
  expect(places).toEqual([])
}, 60_000)
