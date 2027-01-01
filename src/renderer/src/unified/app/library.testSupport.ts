import type { Reply, WorkMark } from '../../../../shared/library'
import { arxivKey, FakeLibrary, itemKey } from './fakeLibrary.testSupport'
import {
  createLibraryStore,
  type LibraryStore,
  type SharedLibraryStore,
  type WorkRef
} from './library'
import { textOf } from '../copy/language'
import { createMessenger, type AppMessage } from './messages'
import { createUndoSlot } from './undo'

export const PAPER = arxivKey('2612.24109')
export const OTHER = arxivKey('2612.24110')
export const REPO = itemKey('github:owner/name')

export const workRef = (key = PAPER): WorkRef => ({
  key,
  origin: { kind: 'work' },
  label: `Title of ${key}`
})

/**
 * A page begins a read now. The returned function gives it an answer and tells whether it was
 * adopted.
 */
export function beginRead(store: LibraryStore, channel: string) {
  let answer = (_reply: Reply<unknown>): void => undefined
  const reading = store.read(
    channel,
    () => new Promise<Reply<unknown>>((resolve) => (answer = resolve))
  )
  return async (reply: Reply<unknown>): Promise<boolean> => {
    answer(reply)
    return typeof (await reading) === 'object'
  }
}
/** The same for a read that begins and ends now. */
export const adopts = (
  store: LibraryStore,
  channel: string,
  reply: Reply<unknown>
): Promise<boolean> => beginRead(store, channel)(reply)

/** The store with the undo slot of the application, but without pages. */
export function setupLibrary(library = new FakeLibrary()) {
  const undo = createUndoSlot()
  const messages: (Omit<AppMessage, 'text'> & { readonly text: string })[] = []
  const messenger = createMessenger((message) =>
    // The words that the bar shows now.
    messages.push({ ...message, text: textOf(message.text) })
  )
  const store: SharedLibraryStore = createLibraryStore({ api: library.api, undo, ...messenger })
  const state = (key = PAPER) => store.getSnapshot().works.get(key)
  return {
    library,
    store,
    undo,
    messages,
    messenger,
    state,
    marks: (key = PAPER) => state(key)?.marks,
    texts: () => messages.map(({ text }) => text),
    /** What the user does; an opened work is the other case. */
    mark: (mark: WorkMark, value: boolean, key = PAPER) =>
      store.setMark(workRef(key), mark, value, 'user')
  }
}
export type LibrarySetup = ReturnType<typeof setupLibrary>
