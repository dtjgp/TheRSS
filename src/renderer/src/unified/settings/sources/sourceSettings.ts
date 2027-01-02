import type { SourceContentSnapshot, SourceHealthDetail } from '../../../../../shared/api'
import type { DiscoverSource } from '../../../../../shared/discover'
import {
  orderedDiscoverSources,
  type DiscoverSourcePreference
} from '../../../../../shared/discoverSourcePreference'
import type { DiscoverySource } from '../../../../../shared/discovery'
import { Published, type Observable } from '../../app/observable'
import type { UnifiedServices } from '../../app/services'
import { isBlocked } from '../../app/settingWrites'
import { sourcesCopy } from '../../copy/sources'

type HealthDetails = Readonly<Partial<Record<DiscoverySource, SourceHealthDetail>>>

/** The last value stays when a new read fails; `phase` is about the newest read. */
interface Read<T> {
  readonly phase: 'loading' | 'ready' | 'failed'
  readonly value: T | null
}
export type RefreshPhase = 'running' | 'failed' | 'partial' | 'done'

export interface SourceSettingsSnapshot {
  readonly defaults: Read<DiscoverSourcePreference>
  readonly health: Read<HealthDetails>
  /** The last result of each source, also while it is refreshed. */
  readonly settled: HealthDetails
  readonly contents: ReadonlyMap<DiscoverySource, Read<SourceContentSnapshot>>
  /** What the last refresh of each source came to. */
  readonly refreshes: ReadonlyMap<DiscoverySource, RefreshPhase>
}

/** What the sources page shows. A write and a refresh go on while another page is shown. */
export interface SourceSettings extends Observable<SourceSettingsSnapshot> {
  /** Reads the defaults and the states. It does not use the network. */
  readonly read: () => void
  /** After a failure. Also ends the pause that a lost reply left. */
  readonly retry: () => void
  /** Changes one source of the default for new searches. */
  readonly choose: (source: DiscoverSource, isUsed: boolean) => Promise<void>
  /** Reads what is stored of one source. It does not use the network. */
  readonly readContent: (source: DiscoverySource) => void
  /** Uses the network for this source only. Nothing is sent while another refresh runs. */
  readonly refresh: (source: DiscoverySource) => Promise<void>
}

const NOT_READ = { phase: 'loading', value: null } as const

function createSourceSettings(services: UnifiedServices): SourceSettings {
  const { api, settingWrites, discover, localPapers } = services
  const published = new Published<SourceSettingsSnapshot>({
    ...{ defaults: NOT_READ, health: NOT_READ, settled: {} },
    ...{ contents: new Map(), refreshes: new Map() }
  })
  const now = published.getSnapshot
  const change = (part: Partial<SourceSettingsSnapshot>) => published.publish({ ...now(), ...part })
  const settle = (next: HealthDetails): HealthDetails =>
    Object.fromEntries(
      (Object.entries(next) as [DiscoverySource, SourceHealthDetail][]).map(([source, detail]) => [
        source,
        detail.status === 'refreshing' ? now().settled[source] : detail
      ])
    )
  const failed = <T>(last: Read<T>): Read<T> => ({ phase: 'failed', value: last.value })

  /** Only the newest read counts, and a finished write is newer than all reads before it. */
  let defaultReads = 0
  let healthReads = 0
  const contentReads = new Map<DiscoverySource, number>()

  /** A read that is no longer the newest changes nothing. */
  const readDefaults = async (): Promise<boolean> => {
    const mine = ++defaultReads
    const value = await call(() => api.getDiscoverSourcePreference())
    if (mine !== defaultReads) return false
    change({ defaults: value ? { phase: 'ready', value } : failed(now().defaults) })
    return value !== null
  }
  const readHealth = async () => {
    const mine = ++healthReads
    const health = await call(() => api.getSourceHealth())
    if (mine !== healthReads) return
    if (!health) change({ health: failed(now().health) })
    else change({ health: { phase: 'ready', value: health }, settled: settle(health) })
  }
  const setContent = (source: DiscoverySource, content: Read<SourceContentSnapshot>) =>
    change({ contents: new Map(now().contents).set(source, content) })
  const readContent = async (source: DiscoverySource) => {
    const mine = (contentReads.get(source) ?? 0) + 1
    contentReads.set(source, mine)
    const last = now().contents.get(source) ?? NOT_READ
    if (!last.value) setContent(source, NOT_READ)
    const value = await call(() => api.getSourceContent(source))
    if (mine !== contentReads.get(source)) return
    setContent(source, value ? { phase: 'ready', value } : failed(last))
  }

  const show = (value: DiscoverSourcePreference) => {
    defaultReads += 1
    change({ defaults: { phase: 'ready', value } })
    discover.defaultsSaved(value.sources)
  }

  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    read: () => {
      // The end of a write has the newest defaults, and an unread one is read by its own button.
      if (!isBlocked(settingWrites.of('sources'))) void readDefaults()
      void readHealth()
    },
    retry: () => {
      if (isBlocked(settingWrites.of('sources'))) void settingWrites.reread('sources')
      else void readDefaults()
      void readHealth()
    },
    choose: async (source, isUsed) => {
      const { value } = now().defaults
      if (!value) return
      const others = value.sources.filter((id) => id !== source)
      const next = orderedDiscoverSources(isUsed ? [...others, source] : others)
      await settingWrites.run('sources', {
        item: source,
        write: async () => {
          if (next.length === 0) return { status: 'refused', text: () => sourcesCopy.atLeastOne }
          show(await api.saveDiscoverSourcePreference(next))
          return { status: 'saved' }
        },
        reread: async () => {
          if (!(await readDefaults())) return false
          // The write can be stored although its reply was lost.
          discover.defaultsSaved(now().defaults.value!.sources)
          return true
        }
      })
    },
    readContent: (source) => void readContent(source),
    refresh: async (source) => {
      if ([...now().refreshes.values()].includes('running')) return
      const put = (phase: RefreshPhase) =>
        change({ refreshes: new Map(now().refreshes).set(source, phase) })
      put('running')
      const value = await call(() => api.refreshSourceContent(source))
      if (value) {
        // What was read before the refresh is older than this reply.
        contentReads.set(source, (contentReads.get(source) ?? 0) + 1)
        setContent(source, { phase: 'ready', value })
      }
      // A failure can also be a lost reply, so the lookups are repeated in both cases.
      localPapers.invalidate()
      await readHealth()
      put(value ? (value.status === 'partial' ? 'partial' : 'done') : 'failed')
    }
  }
}

/** Null for every failure. The interfaces of the application can also throw at once. */
async function call<T>(send: () => Promise<T>): Promise<T | null> {
  try {
    return await send()
  } catch {
    return null
  }
}

const stores = new WeakMap<UnifiedServices, SourceSettings>()

/** One for each window, so that a result stays while another page is shown. */
export function sourceSettingsOf(services: UnifiedServices): SourceSettings {
  const known = stores.get(services)
  if (known) return known
  const created = createSourceSettings(services)
  stores.set(services, created)
  return created
}
