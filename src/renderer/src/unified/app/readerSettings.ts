import type { ReaderSettings } from '../../../../shared/readerState'
import type { ReaderConfigSnapshot } from '../../../../shared/readerWorkspace'
import { settingStateCopy } from '../copy/settings'
import { Published, type Observable } from './observable'
import type { IsChosen, SharedReaderSource, SourcePage } from './readerSource'
import type { SettingResult, SettingWrites } from './settingWrites'

export interface ReaderSettingsSnapshot {
  readonly phase: 'loading' | 'ready' | 'failed'
  /** The last configuration that was read. It stays when a new read fails. */
  readonly config: ReaderConfigSnapshot | null
}

/**
 * The settings of the reports, for the pages of the settings. They are read and saved by the same
 * source as the report pages, so these change together with it.
 */
export interface ReaderSettingsStore extends Observable<ReaderSettingsSnapshot> {
  /** While a page shows the settings. Call the returned function when it is closed. */
  readonly open: () => () => void
  /** Reads the settings and checks the folder again. */
  readonly recheck: () => void
  /** The user chose this folder for the wiki. Reports that are read from it go over to it. */
  readonly followWiki: (folder: string) => void
  /**
   * Changes only these fields of the newest settings. `item` is where the result is shown. `folder`
   * is the one that the user saw and chose for the reports; the one of the wiki has to be named.
   */
  readonly save: (
    item: string,
    changes: Partial<ReaderSettings>,
    folder?: string | null
  ) => Promise<void>
  /** Accepts a folder that was replaced by another one at the same path. */
  readonly confirm: (item: string, token: string) => Promise<void>
}

/** Another folder can have come in its place meanwhile, and nobody chose that one. */
const readsFrom =
  (folder: string): IsChosen =>
  ({ effectiveRoot }) =>
    effectiveRoot === folder

export function createReaderSettings(
  source: SharedReaderSource,
  writes: SettingWrites
): ReaderSettingsStore {
  const published = new Published<ReaderSettingsSnapshot>({ phase: 'loading', config: null })
  let snapshot = published.getSnapshot()
  let opened = 0
  let busy = 0
  let isJoined = false
  let waiting: ((isRead: boolean) => void)[] = []

  const page: SourcePage = {
    // It shows no report, so nothing has to be read again for it.
    attached: false,
    acceptsForAll: true,
    applyConfig: (config, _ticket, requested) => {
      snapshot = { phase: config ? 'ready' : 'failed', config: config ?? snapshot.config }
      if (!requested) return
      const answered = waiting
      waiting = []
      for (const answer of answered) answer(config !== null)
    },
    resume: () => undefined,
    refresh: () => published.replace(snapshot)
  }
  /** A write that was sent goes on when the page is closed, and its result is for all pages. */
  const settle = () => {
    const isUsed = opened + busy > 0
    if (isUsed === isJoined) return
    isJoined = isUsed
    if (isUsed) source.join(page)
    else source.leave(page)
  }
  const request = (isChosen?: IsChosen) => source.change(() => source.request(page, isChosen))
  const write = async (
    item: string,
    send: () => Promise<SettingResult>,
    isChosen?: IsChosen
  ): Promise<void> => {
    const reread = () =>
      new Promise<boolean>((resolve) => {
        waiting.push(resolve)
        request(isChosen)
      })
    busy += 1
    settle()
    await writes.run('reader', { item, write: send, reread })
    busy -= 1
    settle()
  }

  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    open: () => {
      opened += 1
      settle()
      // The folder can have changed since the report pages read it.
      if (snapshot.config) request()
      return () => {
        opened -= 1
        settle()
      }
    },
    recheck: () => request(),
    followWiki: (folder) => request(readsFrom(folder)),
    save: (item, changes, folder = changes.root) => {
      const save = async (): Promise<SettingResult> => {
        await source.save(changes, page)
        return { status: 'saved' }
      }
      // Without an answer, only what is stored says whether the choice has arrived.
      return write(item, save, folder ? readsFrom(folder) : undefined)
    },
    confirm: (item, token) =>
      write(item, async () =>
        (await source.confirm(token, page))
          ? { status: 'saved' }
          : { status: 'refused', text: () => settingStateCopy.folderNotConfirmed }
      )
  }
}
