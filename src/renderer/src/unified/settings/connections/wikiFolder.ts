import type { WikiState } from '../../../../../shared/unifiedSettings'
import { Published, type Observable } from '../../app/observable'
import type { UnifiedServices } from '../../app/services'
import { isBlocked, type SettingState } from '../../app/settingWrites'
import { askForFolder } from '../reading/askForFolder'

export interface WikiFolderSnapshot {
  readonly phase: 'loading' | 'ready' | 'failed'
  /** The last state that was read. It stays while it is read again, and when that fails. */
  readonly state: WikiState | null
  /** Grows with every other folder. What was read from an earlier one is no result any more. */
  readonly round: number
  /** The user asked for a new check, and it has no answer yet. */
  readonly isChecking: boolean
}

/** The folder of the wiki. A write goes on while another page is shown. */
export interface WikiFolder extends Observable<WikiFolderSnapshot> {
  readonly read: () => void
  /** Only when nobody has asked for it yet. */
  readonly readOnce: () => void
  /** Checks the folder again, and with it what depends on it. */
  readonly recheck: () => Promise<void>
  readonly choose: () => Promise<void>
  /** Back to the default folder, or to no folder in the test package. */
  readonly restore: () => Promise<void>
}

export const WIKI_ITEM = 'folder'

function createWikiFolder(services: UnifiedServices): WikiFolder {
  const { api, unified, settingWrites, readerSettings, library, wikiStatus } = services
  const published = new Published<WikiFolderSnapshot>({
    ...{ phase: 'loading', state: null, round: 0, isChecking: false }
  })
  const change = (part: Partial<WikiFolderSnapshot>) =>
    published.publish({ ...published.getSnapshot(), ...part })

  /**
   * All that is known of a folder, from a write or from a read. The reports can use this folder,
   * every paper can have another place in it, and the lists can have other works. `chosen` is what
   * the user chose, when this can be the end of that write; the default folder is not inherited.
   */
  const take = (state: WikiState, isAsked: boolean, chosen: string | null = null) => {
    const { state: last, round } = published.getSnapshot()
    const isOther = last === null ? isAsked : placeOf(last) !== placeOf(state)
    change({ ...{ phase: 'ready', state, isChecking: false }, round: round + (isOther ? 1 : 0) })
    if (!isAsked && !isOther) return
    // A report page never goes on by itself with another source, except when the user chose it.
    if (chosen !== null) readerSettings.followWiki(chosen)
    else readerSettings.recheck()
    wikiStatus.refresh([...wikiStatus.getSnapshot().keys()])
    library.sourceChanged()
  }

  /** Only the newest read counts, and a finished write is newer than all reads before it. */
  let reads = 0
  const read = async (isAsked = false, chosen?: string | null): Promise<boolean> => {
    const mine = ++reads
    // The offer to read it again stays until there is an answer.
    if (published.getSnapshot().phase !== 'failed') change({ phase: 'loading' })
    const reply = await unified.getWiki()
    if (mine !== reads) return false
    if (reply.status === 'failed') change({ phase: 'failed', isChecking: false })
    else take(reply, isAsked, chosen)
    return reply.status !== 'failed'
  }

  const save = async (path: string | null) => {
    await settingWrites.run('wiki', {
      item: WIKI_ITEM,
      write: async () => {
        const reply = await unified.saveWikiPath(path)
        if (reply.status === 'not-saved' || reply.status === 'unknown') return reply
        reads += 1
        take(reply, true, path)
        return { status: 'saved' }
      },
      // The folder can be stored although the reply was lost.
      reread: () => read(true, path)
    })
  }

  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    read: () => {
      if (!isBlocked(settingWrites.of('wiki'))) void read()
    },
    readOnce: () => {
      if (reads === 0) void read()
    },
    recheck: async () => {
      if (isBlocked(settingWrites.of('wiki'))) return settingWrites.reread('wiki')
      change({ isChecking: true })
      settingWrites.clear('wiki')
      await read(true)
    },
    choose: async () => {
      const path = await askForFolder(settingWrites, 'wiki', WIKI_ITEM, () =>
        // An application without this dialog throws here, like one that cannot open it.
        api.chooseLlmWikiVaultFolder!()
      )
      if (path !== null) await save(path)
    },
    restore: () => save(null)
  }
}

const stores = new WeakMap<UnifiedServices, WikiFolder>()

/** One for each window, so that a result stays while another page is shown. */
export function wikiFolderOf(services: UnifiedServices): WikiFolder {
  const known = stores.get(services)
  if (known) return known
  const created = createWikiFolder(services)
  stores.set(services, created)
  return created
}

/** The folder that the user chose. Null: the default one, or none. */
function chosenPath(state: WikiState): string | null {
  if (state.status === 'unselected') return null
  return state.status === 'checked' ? state.diagnostics.customPath : state.path
}

/** Tells two folders apart, also when only one of them was checked. */
function placeOf(state: WikiState): string | null {
  const isFixed = state.status === 'checked' && state.diagnostics.envOverridePath !== null
  return isFixed ? state.diagnostics.resolvedPath : chosenPath(state)
}

/** The folder that the reports can inherit. The default one is not inherited. Undefined: unknown. */
export const inheritablePath = ({ state }: WikiFolderSnapshot): string | null | undefined =>
  state ? chosenPath(state) : undefined

/** Whether that path is what is stored now. An earlier one proves nothing. */
export function inheritablePhase(
  { phase, isChecking }: WikiFolderSnapshot,
  write: SettingState
): WikiFolderSnapshot['phase'] {
  if (write.phase === 'unread') return 'failed'
  return isChecking || isBlocked(write) ? 'loading' : phase
}
