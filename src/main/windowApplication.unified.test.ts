import { inspect } from 'node:util'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { SeparateRefreshUnsupportedError } from '../core/discovery/discoveryService'
import {
  cleanupRoots,
  dailyFile,
  dailyJson,
  jsonPaper,
  makeRoot,
  put
} from '../core/integrations/reportReader.fixtures'
import { fetchArxivPaper } from '../core/sources/arxiv/arxivClient'
import { Lab, work } from '../core/storage/library/lab.testSupport'
import { NoLongerWantedError } from '../core/stillWanted'
import type { TheRSSApi } from '../shared/api'
import { DEFAULT_READER_SETTINGS } from '../shared/readerState'
import { createConfirmedWrites } from './confirmedWrites'
import { LibraryService } from './libraryService'
import { NotInTrialError } from './notInTrial'
import { createReaderWiring } from './readerWiring'
import {
  WindowApplication,
  type ApplicationServices,
  type UnifiedServices,
  type WindowContext
} from './windowApplication'

/** What the window application does only with the services of the unified interface. */

const PREVIEW = 'a0000000-0000-4000-8000-000000000001'
afterAll(cleanupRoots)

function gate<T>() {
  let end!: (value: T) => void
  let start!: () => void
  const started = new Promise<void>((done) => (start = done))
  const answer = new Promise<T>((done) => (end = done))
  return { started, end, wait: () => (start(), answer) }
}

function harness(unified: Partial<UnifiedServices> = {}) {
  const window = { isOpen: true }
  const writer = () => ({
    preview: vi.fn(async () => 'preview'),
    confirm: vi.fn(async () => 'receipt'),
    cancel: vi.fn(async () => 'canceled'),
    disposeOwner: vi.fn(async () => undefined)
  })
  const summary = { id: 'default', name: 'Service' }
  const provider = { getSummary: vi.fn(() => summary) }
  const refreshSource = vi.fn(async () => 'protected refresh')
  const promotion = writer()
  const inboxCapture = writer()
  const confirmedWrites = createConfirmedWrites()
  const confirm = vi.fn(async () => true)
  const services = {
    ...{ provider, promotion, inboxCapture },
    library: { withOldWrite: async (write: () => unknown) => write() },
    unified: {
      canWriteWiki: true,
      refreshSource,
      summaryForPage: () => 'shown summary',
      confirmedWrites,
      ...unified
    }
  } as unknown as ApplicationServices
  const context = {
    ownerId: 'window-1',
    isAvailable: () => true,
    stillWanted: () => window.isOpen,
    language: () => 'zh',
    confirmPromotion: confirm
  } as unknown as WindowContext
  const api = new WindowApplication(services, context).api as Required<TheRSSApi>
  const spies = { provider, refreshSource, promotion, inboxCapture }
  return { ...spies, api, window, confirm, confirmedWrites }
}

describe('the key of the service', () => {
  it('is not in the summary: the page gets only what it may see', async () => {
    expect(await harness().api.getModelProvider()).toBe('shown summary')
  })
})

describe('the refresh of one source', () => {
  it('goes only to the protected refresh', async () => {
    const { api, refreshSource, window } = harness()
    expect(await api.refreshSourceContent('arxiv')).toBe('protected refresh')
    const [source, , stillWanted] = refreshSource.mock.calls[0] as unknown as [
      string,
      unknown,
      () => boolean
    ]
    expect([source, stillWanted()]).toEqual(['arxiv', true])
    window.isOpen = false
    expect(stillWanted()).toBe(false)
  })

  const KEY = ['synthetic', 'key', '7f3a91'].join('-')
  const unsupported = Object.assign(new SeparateRefreshUnsupportedError(), {
    message: KEY,
    cause: KEY
  })
  it.each([
    ['the trial', new NotInTrialError(), new NotInTrialError(), new NotInTrialError()],
    [
      'a source that has none',
      unsupported,
      new SeparateRefreshUnsupportedError(),
      new NoLongerWantedError()
    ],
    [
      'a failure with the same words',
      new Error(new SeparateRefreshUnsupportedError().message),
      new Error('The source could not be refreshed'),
      new NoLongerWantedError()
    ]
  ])('refuses for %s with fixed words, also after the window', async (_, error, open, left) => {
    for (const [isOpen, expected] of [
      [true, open],
      [false, left]
    ] as const) {
      const { api, window } = harness({
        refreshSource: async () => {
          window.isOpen = isOpen
          throw error
        }
      })
      const refusal = await api.refreshSourceContent('github').catch((reason: unknown) => reason)
      expect(refusal).toEqual(expected)
      expect(refusal).toBeInstanceOf(expected.constructor)
      expect(inspect(refusal, { showHidden: true })).not.toContain(KEY)
    }
  })
})

describe('an application that does not write into the wiki (P9)', () => {
  it('refuses each preview, confirmation and cancellation before any service', async () => {
    const { api, promotion, inboxCapture, confirm } = harness({ canWriteWiki: false })
    for (const call of [
      () => api.previewLlmWikiPromotion('item'),
      () => api.confirmLlmWikiPromotion(PREVIEW),
      () => api.cancelLlmWikiPromotion(PREVIEW),
      () => api.previewLlmWikiInboxCapture('item'),
      () => api.confirmLlmWikiInboxCapture(PREVIEW),
      () => api.cancelLlmWikiInboxCapture(PREVIEW)
    ])
      await expect(call()).rejects.toThrow('does not write into the wiki')
    expect(confirm).not.toHaveBeenCalled()
    for (const spy of [...Object.values(promotion), ...Object.values(inboxCapture)])
      expect(spy).not.toHaveBeenCalled()
  })
})

describe.each([
  ['a promotion', 'promotion', 'confirmLlmWikiPromotion'],
  ['an Inbox capture', 'inboxCapture', 'confirmLlmWikiInboxCapture']
] as const)('the confirmation of %s', (_, name, method) => {
  it('writes nothing and no receipt when the window was left behind the dialog', async () => {
    for (const answer of [true, false]) {
      const app = harness()
      const dialog = gate<boolean>()
      app.confirm.mockImplementation(dialog.wait)
      const result = app.api[method](PREVIEW)
      await dialog.started
      app.window.isOpen = false
      dialog.end(answer)
      await expect(result).rejects.toMatchObject({ name: 'NoLongerWantedError' })
      expect(app[name].confirm).not.toHaveBeenCalled()
      expect(app[name].cancel).not.toHaveBeenCalled()
      expect(app[name].disposeOwner).toHaveBeenCalledExactlyOnceWith('window-1')
    }
  })

  it('is registered before the write starts and goes on after the window was left', async () => {
    const app = harness()
    const write = gate<string>()
    const settled = vi.fn()
    app[name].confirm.mockImplementation(() => {
      void app.confirmedWrites.settled().then(settled)
      return write.wait()
    })
    const result = app.api[method](PREVIEW)
    await write.started
    app.window.isOpen = false
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(settled).not.toHaveBeenCalled()
    write.end('receipt')
    expect(await result).toBe('receipt')
    await vi.waitFor(() => expect(settled).toHaveBeenCalledOnce())
  })

  it('still cancels the preview when the user refuses', async () => {
    const app = harness()
    app.confirm.mockResolvedValue(false)
    expect(await app.api[method](PREVIEW)).toBe('canceled')
    expect(app[name].confirm).not.toHaveBeenCalled()
  })
})

describe('a write into the library of a window that was left', () => {
  const P = '2612.00001'

  async function start() {
    const lab = new Lab()
    const root = await makeRoot()
    await put(root, dailyFile('2026-12-30', 'json'), dailyJson('2026-12-30', [jsonPaper(P)]))
    lab.repository.saveReaderSettings({ ...DEFAULT_READER_SETTINGS, enabled: true, root })
    const wiring = createReaderWiring({
      repository: lab.repository,
      getEnvPath: () => undefined,
      openExternal: () => undefined,
      diagnoseWiki: vi.fn(),
      withTickets: true
    })
    const fetchPaper = vi.fn<typeof fetchArxivPaper>(async () => ({ status: 'failed' }))
    const service = new LibraryService({
      ...{ database: lab.database, userData: lab.userData, repository: lab.repository },
      editions: wiring.editions!,
      recordedIds: async () => null,
      check: vi.fn(),
      fetchPaper
    })
    await service.call('open', [false])
    const window = { isOpen: true }
    return { lab, wiring, service, fetchPaper, window, stillWanted: () => window.isOpen }
  }

  it('stores no change that waited for its report', async () => {
    const { wiring, service, window, stillWanted } = await start()
    const { ticket } = await wiring.reader.readReport({ kind: 'daily', date: '2026-12-30' })
    const change = {
      ...{ kind: 'mark', key: work(P), mark: 'saved', by: 'user', value: true },
      origin: { kind: 'report', ticket, arxivId: P, report: 'daily', date: '2026-12-30' }
    }
    const scope = gate<void>()
    const findScope = vi.spyOn(wiring.editions!, 'findScope').mockImplementation(async () => {
      await scope.wait()
      return null as never
    })
    const result = service.call('change', [change], stillWanted)
    await scope.started
    window.isOpen = false
    scope.end()
    await expect(result).rejects.toThrow('could not answer')
    findScope.mockRestore()
    expect((await service.call('states', [[work(P)]])).value).toMatchObject([
      { marks: { saved: false } }
    ])
  })

  it('stores the information of a paper only while one of its windows is open', async () => {
    const { service, fetchPaper, window, stillWanted, lab } = await start()
    const found = {
      status: 'found' as const,
      item: {
        ...({ id: `arxiv:${P}v1`, source: 'arxiv', kind: 'paper', externalId: `${P}v1` } as const),
        ...{ title: 'Title', summary: 'Summary', url: `https://arxiv.org/abs/${P}v1` },
        ...{ publishedAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z' },
        ...{ authors: [], categories: [], topics: [], language: null, stars: null, metrics: {} }
      }
    }
    const items = () => lab.rows('SELECT id FROM discovery_item')
    const first = gate<typeof found>()
    fetchPaper.mockImplementation(first.wait)
    const alone = service.call('fetchPaperInfo', [work(P)], stillWanted)
    await first.started
    window.isOpen = false
    first.end(found)
    await expect(alone).rejects.toThrow('could not answer')
    expect(items()).toEqual([])

    window.isOpen = true
    const second = gate<typeof found>()
    fetchPaper.mockImplementation(second.wait)
    const old = service.call('fetchPaperInfo', [work(P)], stillWanted)
    await second.started
    const next = service.call('fetchPaperInfo', [work(P)], () => true)
    window.isOpen = false
    second.end(found)
    await expect(old).rejects.toThrow('could not answer')
    expect((await next).value).toBe('done')
    expect(items()).toHaveLength(1)
  })

  it('leaves the takeover of an old write to the next read', async () => {
    const { service, window, stillWanted } = await start()
    const takeOver = vi.spyOn(service, 'takeOver')
    await service.withOldWrite(async () => {
      window.isOpen = false
    }, stillWanted)
    expect(takeOver).not.toHaveBeenCalled()
    window.isOpen = true
    await service.withOldWrite(async () => undefined, stillWanted)
    await service.withOldWrite(async () => undefined)
    expect(takeOver).toHaveBeenCalledTimes(2)
  })

  it('stores no reading state', async () => {
    const { lab, wiring, window, stillWanted } = await start()
    const { sourceScope } = await wiring.reader.getConfig()
    const update = vi.spyOn(lab.repository, 'updateReaderState')
    const change = { arxivId: P, bookmarked: true }
    const result = wiring.reader.updateState({ expectedScope: sourceScope, change }, stillWanted)
    window.isOpen = false
    await expect(result).rejects.toThrow()
    expect(update).not.toHaveBeenCalled()
  })
})
