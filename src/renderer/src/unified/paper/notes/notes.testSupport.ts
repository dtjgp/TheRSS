import type { NoteChange, WorkRef } from '../../app/library'
import { LIBRARY_WORK_NOTES_MAX } from '../../../../../shared/library'
import { READER_NOTE_CATEGORIES } from '../../../../../shared/readerDisplay'
import { arxivKey, type FakeLibrary } from '../../app/fakeLibrary.testSupport'
import { fakeApi, messageTextOf } from '../../app/services.testSupport'
import { createServices, type AppServices } from '../../app/services'
import { FakeReader, flush, refuse } from '../../today/fakeReader.testSupport'
import { config, FIRST, SECOND } from '../../today/today.testSupport'

/** The notes of the application without its pages. `resetNotes` belongs into `beforeEach`. */

export const [METHOD, EXPERIMENT] = READER_NOTE_CATEGORIES
export const TWINS = ['same', 'same']
export const FULL = Array.from({ length: LIBRARY_WORK_NOTES_MAX }, (_, index) => `note ${index}`)

let reader: FakeReader
export let library: FakeLibrary
export let app: AppServices
export const work = (arxivId = FIRST): WorkRef => ({
  key: arxivKey(arxivId),
  origin: { kind: 'work' },
  label: `Title of ${arxivId}`
})
export const entry = (at = work()) => app.notes.of(at.key)
export const stored = (arxivId = FIRST) => library.texts(arxivKey(arxivId))
export const noteAt = (index: number, arxivId = FIRST) =>
  library.works.get(arxivKey(arxivId))!.notes[index]!
/** Another process writes; this one hears of it only with its next reply. */
export const store = (notes: readonly string[], arxivId = FIRST) =>
  library.changeOutside(() => library.putNotes(arxivKey(arxivId), notes))
export const rewrite = (index: number, text: string) =>
  library.changeOutside(() => {
    const { key } = work()
    const { notes } = library.works.get(key)!
    library.put(key, { notes: notes.map((note, at) => (at === index ? { ...note, text } : note)) })
  })
export const message = () => messageTextOf(app)
export const noteWrites = () =>
  library.changes().filter((change): change is NoteChange => change.kind.endsWith('note'))
export const begin = (index: number, at = work()) =>
  app.notes.beginEdit(at, library.works.get(at.key)?.notes[index]?.id ?? 'none')
export const remove = (index: number) => app.notes.remove(work(), noteAt(index))
/** Every write is answered again. */
export const works = () => {
  library.change.auto = (change) => library.commit(change)
}

/** Reads the work and its notes, like the open tab. */
export async function read(arxivId = FIRST): Promise<void> {
  app.library.request([arxivKey(arxivId)], true)
  app.records.read(arxivKey(arxivId))
  await flush()
}
export async function open(notes: readonly string[] = []): Promise<void> {
  library.putNotes(work().key, notes)
  await read()
  await read(SECOND)
}
/** The reader finds another folder; the user accepts it and works there. */
export async function useSource(scope: string): Promise<void> {
  reader.config.auto = () => config({ sourceScope: scope })
  app.today.dispose()
  app.today.start()
  await flush()
}

export function resetNotes(): void {
  reader = new FakeReader()
  library = reader.library
  app = createServices(fakeApi(reader))
}
/** The write is certainly not stored. */
export const failWrites = () => {
  library.change.auto = () => library.reply({ result: 'failed', problem: 'storage' } as const)
}
/** The first request is stored, but nobody hears of it; the repeated one has an answer. */
export const loseReceipt = () => {
  library.change.auto = (change) => {
    library.commit(change)
    works()
    return refuse()
  }
}
