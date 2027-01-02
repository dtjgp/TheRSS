import { randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  DEFAULT_UI_PREFERENCES,
  NOT_SAVED,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  uiPreferencesSchema,
  zoomStep,
  type SavePreferenceResult,
  type UiPreferences
} from '../shared/unifiedSettings'

/**
 * Theme, zoom, default runner and language of the unified interface. They have their own file,
 * because the old interface drops a settings file that has a field it does not know. Contracts:
 * M4_CONTRACT.md, section 11, and M5_CONTRACT.md, section 1.
 */

export const UI_PREFERENCES_FILE = 'unified-ui.json'
const MAX_BYTES = 4 * 1_024
const VERSION = 1

const { language } = uiPreferencesSchema.unwrap().shape
/** A file of an earlier version has no language. Only this field gives way alone. */
const fileSchema = uiPreferencesSchema.unwrap().extend({
  version: z.literal(VERSION),
  language: language.catch(DEFAULT_UI_PREFERENCES.language)
})

/** A missing, damaged, too large or newer file gives the defaults. The next save replaces it. */
function readFile(path: string): UiPreferences {
  let descriptor: number | null = null
  try {
    // Not waiting on a named pipe, and not following a link.
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants
    descriptor = openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    if (!fstatSync(descriptor).isFile()) return DEFAULT_UI_PREFERENCES
    const buffer = Buffer.alloc(MAX_BYTES + 1)
    let size = 0
    for (;;) {
      const read = readSync(descriptor, buffer, size, buffer.length - size, null)
      size += read
      if (read === 0 || size === buffer.length) break
    }
    if (size > MAX_BYTES) return DEFAULT_UI_PREFERENCES
    const { theme, zoom, defaultRunner, language } = fileSchema.parse(
      JSON.parse(buffer.toString('utf8', 0, size))
    )
    return { theme, zoom, defaultRunner, language }
  } catch {
    return DEFAULT_UI_PREFERENCES
  } finally {
    if (descriptor !== null) closeSync(descriptor)
  }
}

export interface UiPreferenceStore {
  /** The last value that was read or saved. */
  current(): UiPreferences
  /** One write at a time. Each one changes only its own fields of the last saved value. */
  save(change: Partial<UiPreferences>): Promise<SavePreferenceResult>
  /** When every accepted write has ended. */
  settled(): Promise<void>
}

/**
 * Reads the file once, before the first window exists. `beforeWrite` throws when the folder of the
 * application data is no longer the one of the start.
 */
export function createUiPreferences(folder: string, beforeWrite: () => void): UiPreferenceStore {
  const path = join(folder, UI_PREFERENCES_FILE)
  let current = readFile(path)
  let queue: Promise<unknown> = Promise.resolve()

  async function write(change: Partial<UiPreferences>): Promise<SavePreferenceResult> {
    const next = uiPreferencesSchema.safeParse({ ...current, ...change })
    if (!next.success) return NOT_SAVED
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      beforeWrite()
      const file = await open(temporary, 'wx', 0o600)
      try {
        await file.writeFile(`${JSON.stringify({ version: VERSION, ...next.data })}\n`, 'utf8')
        await file.sync()
      } finally {
        await file.close()
      }
      beforeWrite()
      await rename(temporary, path)
      current = next.data
      return { status: 'saved', preferences: current }
    } catch {
      // A failed rename leaves the old file as it was.
      await rm(temporary, { force: true }).catch(() => undefined)
      return NOT_SAVED
    }
  }

  return {
    current: () => current,
    save: (change) => {
      const result = queue.then(() => write(change))
      queue = result
      return result
    },
    settled: async () => void (await queue)
  }
}

export type ZoomAction = 'in' | 'out' | 'reset'

/** The next step of the menu, which stays the same at the end. `reset` is the actual size. */
export function nextZoom(zoom: number, action: ZoomAction): number {
  if (action === 'reset') return DEFAULT_UI_PREFERENCES.zoom
  const next = zoomStep(zoom + (action === 'in' ? ZOOM_STEP : -ZOOM_STEP))
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next))
}
