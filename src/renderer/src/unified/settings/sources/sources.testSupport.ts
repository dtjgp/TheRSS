import type {
  SourceContentItem,
  SourceContentSnapshot,
  SourceHealthDetail,
  SourceHealthDetails,
  TheRSSApi
} from '../../../../../shared/api'
import { DISCOVER_SOURCE_IDS, type DiscoverSource } from '../../../../../shared/discover'
import type { DiscoverSourcePreference } from '../../../../../shared/discoverSourcePreference'
import type { DiscoverySource } from '../../../../../shared/discovery'
import type { UiEnvironment } from '../../../../../shared/unifiedSettings'
import { fakeApi, renderWithServices } from '../../app/services.testSupport'
import { fakeUnified } from '../../app/unified.testSupport'
import { FakeMethod, FakeReader } from '../../today/fakeReader.testSupport'
import type { ReactElement } from 'react'

export const NOW = new Date()
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString()

export function sourceItem(
  source: DiscoverySource,
  number: number,
  change: Partial<SourceContentItem> = {}
): SourceContentItem {
  return {
    ...{ id: `${source}:${number}`, source, title: `Title ${source} ${number}` },
    ...{ summary: `Summary ${number}`, url: `https://example.org/${number}` },
    ...{ publishedAt: daysAgo(2), updatedAt: daysAgo(2), score: 1, reasons: [] },
    triageState: 'new',
    ...change
  }
}

export function contentOf(
  source: DiscoverySource,
  items: readonly SourceContentItem[] = [],
  change: Partial<SourceContentSnapshot> = {}
): SourceContentSnapshot {
  return {
    ...{ source, status: 'cached' as const, windowDays: source === 'arxiv' ? 1 : 30 },
    ...{ windowStart: daysAgo(source === 'arxiv' ? 2 : 30), windowEnd: NOW.toISOString() },
    ...{ lastIndexedAt: items.length ? daysAgo(1) : null, returnedCount: 0, rejectedCount: 0 },
    items,
    ...change
  } as SourceContentSnapshot
}

/** The sources as the main process keeps them. Every method can be held back or refused. */
export class FakeSources {
  stored: DiscoverSourcePreference = {
    ...{ sources: DISCOVER_SOURCE_IDS, unavailable: [], origin: 'all-sources' },
    updatedAt: daysAgo(1)
  }
  results: Partial<Record<DiscoverySource, SourceHealthDetail>> = {}
  contents: Partial<Record<DiscoverySource, SourceContentSnapshot>> = {}

  readonly read = new FakeMethod<void, DiscoverSourcePreference>(() => this.stored)
  readonly save = new FakeMethod<readonly DiscoverSource[], DiscoverSourcePreference>((sources) =>
    this.store(sources)
  )
  readonly health = new FakeMethod<void, SourceHealthDetails>(
    () => ({ ...this.results }) as SourceHealthDetails
  )
  readonly content = new FakeMethod<DiscoverySource, SourceContentSnapshot>(
    (source) => this.contents[source] ?? contentOf(source)
  )
  readonly refresh = new FakeMethod<DiscoverySource, SourceContentSnapshot>(null)

  readonly answers: Partial<TheRSSApi> = {
    getDiscoverSourcePreference: () => this.read.invoke(),
    saveDiscoverSourcePreference: this.save.invoke,
    getSourceHealth: () => this.health.invoke(),
    getSourceContent: this.content.invoke,
    refreshSourceContent: this.refresh.invoke
  }

  store(sources: readonly DiscoverSource[]): DiscoverSourcePreference {
    this.stored = { sources, unavailable: [], origin: 'user', updatedAt: NOW.toISOString() }
    return this.stored
  }

  checked(
    source: DiscoverySource,
    status: SourceHealthDetail['status'],
    context: 'discover' | 'source' = 'discover',
    errorMessage: string | null = null
  ): void {
    this.results[source] = { status, context, errorMessage, observedAt: daysAgo(0) }
  }
}

export function renderSettings(
  element: ReactElement,
  answers: Partial<TheRSSApi> = {},
  {
    reader = new FakeReader(),
    environment = {}
  }: { readonly reader?: FakeReader; readonly environment?: Partial<UiEnvironment> } = {}
) {
  const unified = fakeUnified({ canRefreshSources: true, ...environment }, answers.unified)
  const view = renderWithServices(element, fakeApi(reader, { ...answers, unified: unified.api }))
  view.services.library.start()
  void view.services.preferences.first()
  return { ...view, unified, reader }
}
