import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UNIFIED_CHANNELS } from '../shared/ipc'
import { DEFAULT_UI_PREFERENCES, type UiEnvironment } from '../shared/unifiedSettings'
import { registerUnifiedHandlers } from './unifiedHandlers'

type Event = { readonly window: string | null }
type Listener = (event: Event, ...args: unknown[]) => unknown
const PRIVATE = 'private-key-value'
const main: Event = { window: 'main' }

function start() {
  const handles = new Map<string, Listener>()
  const events = new Map<string, Listener>()
  const provider = {
    saveProvider: vi.fn(async () => ({ status: 'not-saved' as const })),
    testProvider: vi.fn(async () => ({ status: 'failed' as const })),
    clearProviderKey: vi.fn(async () => ({ status: 'not-saved' as const }))
  }
  const environment: UiEnvironment = {
    ...{ preferences: DEFAULT_UI_PREFERENCES, locale: 'zh-CN', mode: 'normal' },
    ...{ canWriteWiki: true, canRefreshSources: false }
  }
  const saved = { status: 'saved' as const, preferences: DEFAULT_UI_PREFERENCES }
  const services = {
    environment: vi.fn(async () => environment),
    savePreference: vi.fn(async () => saved),
    getStatistics: vi.fn(async () => ({ status: 'failed' as const })),
    wiki: {
      state: vi.fn(async () => ({ status: 'unselected' as const })),
      select: vi.fn(async () => ({ status: 'unselected' as const }))
    },
    answerLeave: vi.fn()
  }
  const open = { value: true }
  registerUnifiedHandlers<Event, string>(
    {
      handle: (channel, listener) => handles.set(channel, listener),
      on: (channel, listener) => events.set(channel, listener)
    },
    {
      ...services,
      windowOf: (event) => event.window,
      isOpen: () => open.value,
      provider: () => provider
    }
  )
  const call = (method: keyof typeof UNIFIED_CHANNELS, event: Event, ...args: unknown[]) =>
    handles.get(UNIFIED_CHANNELS[method])!(event, ...args)
  return {
    ...services,
    saved,
    provider,
    open,
    call,
    events,
    handles,
    environmentReply: environment
  }
}
let app: ReturnType<typeof start>
beforeEach(() => (app = start()))

/** Each method with a good argument list, its service and the two answers without a result. */
const methods = [
  ['savePreference', [{ theme: 'dark' }], () => app.savePreference, 'not-saved', 'unknown'],
  ['getStatistics', [{ days: 7 }], () => app.getStatistics, 'failed', 'failed'],
  ['saveProvider', [{ any: 'input' }], () => app.provider.saveProvider, 'not-saved', 'unknown'],
  ['testProvider', [], () => app.provider.testProvider, 'failed', 'failed'],
  ['clearProviderKey', [], () => app.provider.clearProviderKey, 'not-saved', 'unknown'],
  ['getWiki', [], () => app.wiki.state, 'failed', 'failed'],
  ['saveWikiPath', ['/a/./b'], () => app.wiki.select, 'not-saved', 'unknown']
] as const

describe('the channels of the unified interface', () => {
  it('are all registered', () => {
    const { leave, answerLeave, ...calls } = UNIFIED_CHANNELS
    expect([...app.handles.keys()].sort()).toEqual(Object.values(calls).sort())
    expect([...app.events.keys()]).toEqual([answerLeave])
    expect(app.handles.has(leave)).toBe(false)
  })

  it('answer what the services answered', async () => {
    expect(await app.call('getEnvironment', main)).toEqual(app.environmentReply)
    expect(await app.call('savePreference', main, { theme: 'dark' })).toEqual(app.saved)
    expect(app.savePreference).toHaveBeenCalledWith({ theme: 'dark' })
    expect(await app.call('saveWikiPath', main, '/a/./b')).toEqual({ status: 'unselected' })
    expect(app.wiki.select).toHaveBeenCalledWith('/a/b')
  })

  describe.each(methods)('%s', (method, args, service, refused, broken) => {
    it('refuses another sender, a window that was left and one argument too many', async () => {
      expect(await app.call(method, { window: null }, ...args)).toEqual({ status: refused })
      expect(await app.call(method, main, ...args, 'extra')).toEqual({ status: refused })
      app.open.value = false
      expect(await app.call(method, main, ...args)).toEqual({ status: refused })
      expect(service()).not.toHaveBeenCalled()
      app.open.value = true
      await app.call(method, main, ...args)
      expect(service()).toHaveBeenCalledOnce()
    })

    it('never throws and never passes on an error or an unknown reply', async () => {
      const mock = service() as ReturnType<typeof vi.fn>
      mock.mockRejectedValueOnce(new Error(PRIVATE))
      expect(await app.call(method, main, ...args)).toEqual({ status: broken })
      mock.mockImplementationOnce(() => {
        throw new Error(PRIVATE)
      })
      expect(await app.call(method, main, ...args)).toEqual({ status: broken })
      mock.mockResolvedValueOnce({ status: refused, apiKey: PRIVATE })
      expect(await app.call(method, main, ...args)).toEqual({ status: broken })
    })
  })

  it.each([
    ['savePreference', { zoom: 1 }],
    ['savePreference', { language: 'fr' }],
    ['savePreference', undefined],
    ['getStatistics', { days: 8 }],
    ['saveWikiPath', 'relative'],
    ['saveWikiPath', undefined]
  ] as const)('%s refuses a wrong argument', async (method, argument) => {
    const { status } = (await app.call(method, main, argument)) as { status: string }
    expect(['not-saved', 'failed']).toContain(status)
    for (const spy of [app.savePreference, app.getStatistics, app.wiki.select])
      expect(spy).not.toHaveBeenCalled()
  })

  it('gives the environment to the page only, without the reason of an error', async () => {
    await expect(app.call('getEnvironment', { window: null })).rejects.toThrow('refused')
    app.environment.mockResolvedValueOnce({ ...app.environmentReply, locale: PRIVATE + '!' })
    await expect(app.call('getEnvironment', main)).rejects.toThrow(/^The request was refused$/u)
    app.environment.mockRejectedValueOnce(new Error(PRIVATE))
    await expect(app.call('getEnvironment', main)).rejects.toThrow(/^The request was refused$/u)
  })

  it('refuses a wrong request for the environment at once, without a look at it (R1-01)', async () => {
    // A write that never ends holds the environment back, but not the refusal.
    app.environment.mockReturnValue(new Promise(() => undefined))
    await expect(app.call('getEnvironment', { window: null })).rejects.toThrow('refused')
    await expect(app.call('getEnvironment', main, 'extra')).rejects.toThrow('refused')
    expect(app.environment).not.toHaveBeenCalled()
  })

  it('passes a checked answer about leaving on, and drops every other one', () => {
    const send = app.events.get(UNIFIED_CHANNELS.answerLeave)!
    const answer = { requestId: '1', notes: true, settings: false, saving: false }
    send({ window: null }, answer)
    send(main, { ...answer, text: PRIVATE })
    expect(app.answerLeave).not.toHaveBeenCalled()
    send(main, answer)
    expect(app.answerLeave).toHaveBeenCalledExactlyOnceWith('main', answer)
  })
})
