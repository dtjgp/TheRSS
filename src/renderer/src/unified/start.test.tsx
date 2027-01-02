// @vitest-environment jsdom

import { act, fireEvent, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LeaveAnswer, LeaveMessage, UiLanguage } from '../../../shared/unifiedSettings'
import { DEFAULT_UI_PREFERENCES } from '../../../shared/unifiedSettings'
import { fakeApi } from './app/services.testSupport'
import type { AppServices } from './app/services'
import { fakeUnified } from './app/unified.testSupport'
import { currentLanguage, setLanguage } from './copy/language'
import { PAGE_NAMES } from './copy/common'
import { FakeReader, flush, refuse } from './today/fakeReader.testSupport'
import { ANSWER_LIMIT_MS, start } from './start'
import { UnifiedApp } from './UnifiedApp'

/** The first frame of a page whose address names another language than the one that is saved. */

let page: HTMLElement
let root: Root
let stop = () => {}
let unified: ReturnType<typeof fakeUnified>
let services: AppServices | null
/** The followers of the questions of the main process. There may only ever be one. */
let followers: ((message: LeaveMessage) => void)[]
let subscriptions: number
const answerLeave = vi.fn<(answer: LeaveAnswer) => void>()
/** The language of the document when the page got its first content. */
let first: string | null

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  first = null
  services = null
  followers = []
  subscriptions = 0
  answerLeave.mockReset()
  const append = page.appendChild.bind(page)
  page.appendChild = (node) => {
    first ??= document.documentElement.lang
    return append(node)
  }
})
afterEach(() => {
  act(() => root.unmount())
  stop()
  page.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  setLanguage('zh')
})

function open(address: string, saved: UiLanguage) {
  history.replaceState(null, '', `/unified.html${address}`)
  unified = fakeUnified(
    { preferences: { ...DEFAULT_UI_PREFERENCES, language: saved } },
    {
      answerLeave,
      onLeave: (listener) => {
        subscriptions += 1
        followers.push(listener)
        return () => void (followers = followers.filter((one) => one !== listener))
      }
    }
  )
  const api = fakeApi(new FakeReader(), { unified: unified.api })
  // As `main.tsx` does it.
  const draw: Parameters<typeof start>[1] = (given) => {
    services = given
    root.render(
      <StrictMode>
        <UnifiedApp api={api} services={given} />
      </StrictMode>
    )
  }
  /** For a start that waits: no `act` may be open while the test itself goes on. */
  const beginWaiting = async () => void (stop = await start(api, draw))
  return { begin: () => act(beginWaiting), beginWaiting }
}
/** The first read has its answer at last. */
const answerFirst = (language: UiLanguage) =>
  unified.read.last.reply({
    ...{ preferences: { ...DEFAULT_UI_PREFERENCES, language }, locale: 'zh-CN' },
    ...{ mode: 'normal', canWriteWiki: true, canRefreshSources: false }
  })
const navigation = () => screen.queryByRole('button', { name: PAGE_NAMES.settings })

describe('the first frame (LA1, LA3; R1-02)', () => {
  it.each([
    ['?lang=zh', 'en', 'en', '?lang=en'],
    ['?lang=en', 'zh', 'zh-CN', '?lang=zh'],
    ['?trial=1&lang=zh', 'en', 'en', '?trial=1&lang=en'],
    ['?trial=1&lang=en', 'zh', 'zh-CN', '?trial=1&lang=zh']
  ] as const)('of %s has the saved language: %s', async (address, saved, name, later) => {
    const { begin } = open(address, saved)
    await begin()
    await act(flush)
    expect([first, currentLanguage(), location.search]).toEqual([name, saved, later])
    expect(unified.read.count).toBe(1)
  })

  it('shows nothing before the answer', async () => {
    const { beginWaiting } = open('?lang=zh', 'en')
    unified.read.auto = null
    const starting = beginWaiting()
    await act(flush)
    expect(page).toBeEmptyDOMElement()
    await act(async () => {
      answerFirst('en')
      await starting
    })
    expect(first).toBe('en')
    expect(navigation()).not.toBeNull()
  })

  it('has the language of the address when the saved one cannot be read', async () => {
    const { begin } = open('?lang=en', 'zh')
    unified.read.auto = refuse
    await begin()
    await act(flush)
    expect([first, currentLanguage(), location.search]).toEqual(['en', 'en', '?lang=en'])
    expect(navigation()).not.toBeNull()
    expect(unified.read.count).toBe(1)
  })

  it('does not wait for ever, and still takes a late answer', async () => {
    const { beginWaiting } = open('?lang=zh', 'en')
    unified.read.auto = null
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const starting = beginWaiting()
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1)
    expect(page).toBeEmptyDOMElement()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
      await starting
    })
    vi.useRealTimers()
    expect([first, currentLanguage()]).toEqual(['zh-CN', 'zh'])
    await act(async () => {
      answerFirst('en')
      await flush()
    })
    expect([currentLanguage(), location.search, unified.read.count]).toEqual(['en', '?lang=en', 1])
  })

  it('appears with the saved language when its address cannot be changed (R2-02)', async () => {
    const { begin } = open('?lang=zh', 'en')
    const replace = vi.spyOn(history, 'replaceState').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    try {
      await begin()
      await act(flush)
      expect(replace).toHaveBeenCalled()
      expect([first, currentLanguage(), location.search]).toEqual(['en', 'en', '?lang=zh'])
      expect(navigation()).not.toBeNull()
      expect(services!.preferences.getSnapshot()).toMatchObject({
        ...{ phase: 'ready', environment: { preferences: { language: 'en' } } }
      })
    } finally {
      replace.mockRestore()
    }
  })
})

/**
 * The page cannot tell closing from quitting: the main process asks the same question. What it then
 * does is in `src/main/leaving.test.ts`, and both together are in `unified-language-switch.spec.ts`.
 */
describe('leaving before the first frame (R2-01)', () => {
  const NOTHING = { notes: false, settings: false, saving: false }
  const pass = (time: number) => act(() => vi.advanceTimersByTimeAsync(time))
  const tell = (kind: LeaveMessage['kind'], requestId = 'first') =>
    act(() => followers.forEach((follower) => follower({ kind, requestId })))
  const isFrozen = () => document.body.hasAttribute('inert')
  const isSettingsPage = () =>
    screen.queryByRole('heading', { level: 1, name: PAGE_NAMES.settings }) !== null

  /** The page after `time`, while the first read has no answer yet. */
  async function waiting(time: number) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const { beginWaiting } = open('?lang=zh', 'en')
    unified.read.auto = null
    const starting = beginWaiting()
    await pass(time)
    return { starting }
  }

  it('answers at once that nothing is unsaved, and the late page cannot be used', async () => {
    const { starting } = await waiting(ANSWER_LIMIT_MS - 200)
    expect(page).toBeEmptyDOMElement()
    tell('ask')
    expect(answerLeave.mock.calls).toEqual([[{ requestId: 'first', ...NOTHING }]])
    await pass(200)
    await starting
    expect(navigation()).not.toBeNull()
    expect(isFrozen()).toBe(true)
    fireEvent.click(navigation()!)
    await pass(0)
    expect(isSettingsPage()).toBe(false)
    // The answer of the first read comes at last and changes the words only.
    await act(async () => answerFirst('en'))
    await pass(5_000)
    expect([currentLanguage(), isFrozen()]).toEqual(['en', true])
    expect([subscriptions, followers.length, answerLeave.mock.calls.length]).toEqual([1, 1, 1])
  })

  it('goes on when the main process gives the window back, also before the first frame', async () => {
    const { starting } = await waiting(ANSWER_LIMIT_MS - 200)
    tell('ask')
    tell('resume')
    await pass(200)
    await starting
    expect(isFrozen()).toBe(false)
    fireEvent.click(navigation()!)
    await pass(0)
    expect(isSettingsPage()).toBe(true)
  })

  it('leaves a page free that nobody closes, and has one answer for a later question', async () => {
    const { starting } = await waiting(ANSWER_LIMIT_MS)
    await starting
    await act(async () => answerFirst('en'))
    expect([currentLanguage(), isFrozen()]).toEqual(['en', false])
    fireEvent.click(navigation()!)
    await pass(0)
    expect(isSettingsPage()).toBe(true)
    services!.unsaved.register('settings', () => true)
    tell('ask', 'second')
    expect(isFrozen()).toBe(true)
    expect(answerLeave.mock.calls).toEqual([[{ requestId: 'second', ...NOTHING, settings: true }]])
    tell('resume', 'second')
    expect(isFrozen()).toBe(false)
    expect([subscriptions, followers.length]).toEqual([1, 1])
    stop()
    expect(followers).toEqual([])
  })
})
