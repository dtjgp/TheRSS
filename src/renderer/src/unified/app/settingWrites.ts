import type { NotSaved, Unknown } from '../../../../shared/unifiedSettings'
import type { LiveText } from '../copy/language'
import { Published, type Observable } from './observable'

/** One stored object each. Two writes of the same object never run at the same time. */
export type SettingGroup = 'preferences' | 'sources' | 'provider' | 'wiki' | 'reader' | 'interests'

export type SettingResult =
  | { readonly status: 'saved' }
  /** The main process refused before it wrote. `text` says why. */
  | { readonly status: 'refused'; readonly text: LiveText }
  | NotSaved
  | Unknown

/** `item` is the control or the form that the text belongs to. */
export type SettingState =
  | { readonly phase: 'idle'; readonly item: null }
  | { readonly phase: 'saving'; readonly item: string; readonly isLong: boolean }
  | { readonly phase: 'saved' | 'not-saved'; readonly item: string }
  | { readonly phase: 'refused'; readonly item: string; readonly text: LiveText }
  /** Nobody knows whether it is stored: what is stored is read, was read, or cannot be read. */
  | { readonly phase: 'rereading' | 'unknown' | 'unread'; readonly item: string }

export interface SettingWrite {
  readonly item: string
  /** Sends one request and shows what the main process returned. An error counts as unknown. */
  readonly write: () => Promise<SettingResult>
  /** Reads what is stored now and shows it. False when it cannot be read. */
  readonly reread: () => Promise<boolean>
}

/** The writes of all settings. They go on and keep their result while another page is shown. */
export interface SettingWrites extends Observable<ReadonlyMap<SettingGroup, SettingState>> {
  readonly of: (group: SettingGroup) => SettingState
  /** Null when nothing was sent, because the group is blocked. It never repeats a write. */
  readonly run: (group: SettingGroup, write: SettingWrite) => Promise<SettingResult | null>
  /** For the button that is shown when the stored value could not be read either. */
  readonly reread: (group: SettingGroup) => Promise<void>
  /** Takes the text away, for example when the user edits the form again. */
  readonly clear: (group: SettingGroup) => void
  /** A request has no answer yet. */
  readonly isWriting: () => boolean
}

const LONG_MS = 10_000
const IDLE: SettingState = { phase: 'idle', item: null }

/** The whole group is off: a reply is missing, or nobody knows what is stored. */
export const isBlocked = ({ phase }: SettingState): boolean =>
  phase === 'saving' || phase === 'rereading' || phase === 'unread'

export function createSettingWrites(): SettingWrites {
  const published = new Published<ReadonlyMap<SettingGroup, SettingState>>(new Map())
  const rereads = new Map<SettingGroup, () => Promise<boolean>>()
  const of = (group: SettingGroup) => published.getSnapshot().get(group) ?? IDLE
  const put = (group: SettingGroup, state: SettingState) =>
    published.publish(new Map(published.getSnapshot()).set(group, state))

  const readAgain = async (group: SettingGroup, item: string): Promise<void> => {
    put(group, { phase: 'rereading', item })
    const isRead =
      (await rereads
        .get(group)?.()
        .catch(() => false)) ?? false
    put(group, { phase: isRead ? 'unknown' : 'unread', item })
  }

  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    of,
    run: async (group, { item, write, reread }) => {
      if (isBlocked(of(group))) return null
      rereads.set(group, reread)
      put(group, { phase: 'saving', item, isLong: false })
      const timer = setTimeout(() => put(group, { phase: 'saving', item, isLong: true }), LONG_MS)
      const result = await write()
        .catch((): SettingResult => ({ status: 'unknown' }))
        .finally(() => clearTimeout(timer))
      if (result.status === 'unknown') await readAgain(group, item)
      else if (result.status === 'refused')
        put(group, { phase: 'refused', item, text: result.text })
      else put(group, { phase: result.status, item })
      return result
    },
    reread: async (group) => {
      const { phase, item } = of(group)
      if (phase === 'unread') await readAgain(group, item)
    },
    clear: (group) => {
      if (!isBlocked(of(group))) put(group, IDLE)
    },
    isWriting: () => [...published.getSnapshot().values()].some(({ phase }) => phase === 'saving')
  }
}
