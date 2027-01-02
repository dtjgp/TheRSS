import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import Database from 'better-sqlite3'
import type { ChangeResult, LibraryChange, WorkKey, WorkOrigin } from '../../src/shared/library'

/** What the library stored, from the database file, and its writes past the page that is shown. */

/** Reads the database file of a profile. */
export function readDatabase<T>(profile: string, read: (database: Database.Database) => T): T {
  const database = new Database(join(profile, 'therss.sqlite'), { readonly: true })
  try {
    return read(database)
  } finally {
    database.close()
  }
}

export const arxivKey = (arxivId: string): WorkKey => `arxiv:${arxivId}` as WorkKey

/** The notes of a work in the library, the oldest first. */
export const libraryNotes = (
  profile: string,
  key: WorkKey
): readonly { readonly id: string; readonly text: string }[] =>
  readDatabase(profile, (database) =>
    database
      .prepare('SELECT id, body AS text FROM library_note WHERE work_key = ? ORDER BY position, id')
      .all(key)
  ) as { id: string; text: string }[]

/** The notes of a paper at its old place, which the old interfaces show. */
export const oldNotes = (profile: string, arxivId: string): readonly string[] =>
  readDatabase(profile, (database) => {
    const notes = database
      .prepare('SELECT notes_json FROM reader_paper_state WHERE arxiv_id = ?')
      .pluck()
      .get(arxivId) as string | undefined
    return notes === undefined ? [] : (JSON.parse(notes) as string[])
  })

/** The marks of a work in the library: true for each one that is set. */
export const libraryMarks = (
  profile: string,
  key: WorkKey
): Readonly<Record<'saved' | 'queued' | 'read' | 'dismissed', boolean>> =>
  readDatabase(profile, (database) => {
    const row = database
      .prepare(
        `SELECT saved_at AS saved, to_read_at AS queued, read_at AS read, dismissed_at AS dismissed
         FROM library_work WHERE work_key = ?`
      )
      .get(key) as Readonly<Record<string, string | null>> | undefined
    const isSet = (mark: string) => (row?.[mark] ?? null) !== null
    return {
      saved: isSet('saved'),
      queued: isSet('queued'),
      read: isSet('read'),
      dismissed: isSet('dismissed')
    }
  })

/** One write with the interface of every page. It must be stored. */
export async function changeLibrary(
  page: Page,
  change: LibraryChange
): Promise<Extract<ChangeResult, { result: 'done' }>> {
  const { value } = await page.evaluate((sent) => window.therss!.library!.change(sent), change)
  if (value?.result !== 'done') throw new Error(`Not stored: ${JSON.stringify(value)}`)
  return value
}

/** Saves a paper from its search, as the star of the page does. It must not be saved yet. */
export const saveResult = (page: Page, sessionId: string, itemId: string) =>
  changeLibrary(page, {
    ...{ kind: 'mark', mark: 'saved', by: 'user', value: true },
    key: itemId.replace(/v\d+$/u, '') as WorkKey,
    origin: { kind: 'session', sessionId, itemId }
  })

/** The newest edition as the place of a write. */
export const reportOrigin = (
  page: Page,
  arxivId: string,
  report: 'daily' | 'weekly' = 'daily'
): Promise<WorkOrigin> =>
  page.evaluate(
    async ([id, kind]) => {
      const { result, ticket } = await window.therss!.readReaderReport!({ kind })
      if (!ticket || !result?.date) throw new Error('No edition was read')
      return { kind: 'report', ticket, arxivId: id, report: kind, date: result.date } as const
    },
    [arxivId, report] as const
  )

export async function addNotes(
  page: Page,
  arxivId: string,
  texts: readonly string[],
  origin?: WorkOrigin
): Promise<void> {
  const place = origin ?? (await reportOrigin(page, arxivId))
  for (const text of texts)
    await changeLibrary(page, {
      kind: 'add-note',
      key: arxivKey(arxivId),
      origin: place,
      noteId: randomUUID(),
      text
    })
}

/** Writes another text to the note that has this one now. */
export async function rewriteNote(
  page: Page,
  profile: string,
  arxivId: string,
  expected: string,
  text: string
): Promise<void> {
  const key = arxivKey(arxivId)
  const noteId = libraryNotes(profile, key).find((note) => note.text === expected)!.id
  await changeLibrary(page, { kind: 'edit-note', key, noteId, expected, text })
}
