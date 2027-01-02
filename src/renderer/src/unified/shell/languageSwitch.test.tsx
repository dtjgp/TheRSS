// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LONG_PAUSE_MS } from '../app/failedReadings'
import type { AppServices } from '../app/services'
import type { UndoAction } from '../app/undo'
import { shellCopy } from '../copy/common'
import { detailCopy } from '../copy/detail'
import { currentLanguage, setLanguage } from '../copy/language'
import { flush } from '../today/fakeReader.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

/** The real commands. This only keeps the services that the frame gives to them. */
const seen = vi.hoisted(() => ({ services: null as unknown }))
vi.mock('../commands/useAppCommands', async (load) => {
  const { useAppCommands } = await load<typeof import('../commands/useAppCommands')>()
  return {
    useAppCommands: (services: AppServices) => {
      seen.services = services
      useAppCommands(services)
    }
  }
})
vi.mock('../search/SearchBox', () => ({ SearchBox: () => <p>Search</p> }))
const services = () => seen.services as AppServices

afterEach(() => setLanguage('zh'))

/** The words of 0b and 0c are not there yet, so a test brings its own. */
const words = (zh: string, en: string) => () => (currentLanguage() === 'en' ? en : zh)
const SAVED = words('已收藏', 'Saved it')
const TAKEN_BACK = words('已撤销收藏', 'Took it back')
const change = (language: 'zh' | 'en') => act(() => setLanguage(language))

/** A change with its message, as the library makes them. */
async function saved() {
  const app = renderApp()
  await act(flush)
  const run = vi.fn<UndoAction['run']>(async () => 'done')
  const action: UndoAction = {
    ...{ owner: 'library', id: 'change-1', done: TAKEN_BACK },
    ...{ isValid: () => true, run }
  }
  act(() => {
    services().undo.set(action)
    services().notify({ text: SAVED, action: 'undo' })
  })
  return { ...app, run, action }
}
/** The regions that are read aloud. They are always there, and nothing in them is seen. */
const voices = () => [
  ...document.querySelectorAll<HTMLElement>('.tr-messages [aria-live="polite"]')
]
const spoken = () => voices().flatMap(({ textContent }) => textContent || [])
/** What a person sees of the messages. */
const shown = () =>
  [...document.querySelectorAll('.tr-messages [role="status"]')]
    .map(({ textContent }) => textContent)
    .join(' ')
/**
 * Everything that the regions get from now on, since the last question. A change of a text or of an
 * attribute in them counts, too, because it can be read again.
 */
function listen(): () => readonly string[] {
  expect(voices()).toHaveLength(2)
  const observer = new MutationObserver(() => undefined)
  for (const voice of voices())
    observer.observe(voice, {
      ...{ attributes: true, characterData: true, childList: true, subtree: true }
    })
  return () =>
    observer
      .takeRecords()
      .flatMap(({ type, addedNodes }) =>
        type === 'childList' ? [...addedNodes].map(({ textContent }) => textContent ?? '') : type
      )
}

describe('a change of the language while a message is shown (LA8)', () => {
  it('changes its words, but not the message and its undo', async () => {
    const { user, run, action } = await saved()
    const { message } = services().shell.getSnapshot()
    const node = screen.getByText('已收藏')
    const undo = screen.getByRole('button', { name: '撤销' })
    change('en')
    expect(node).toHaveTextContent('Saved it')
    expect(services().shell.getSnapshot().message).toBe(message)
    expect(services().undo.current()).toBe(action)
    expect(undo).toBeEnabled()
    await user.click(undo)
    await act(flush)
    expect(run).toHaveBeenCalledOnce()
    await user.click(undo).catch(() => undefined)
    expect(run).toHaveBeenCalledOnce()
  })

  it('is read aloud once, and its new words are only shown, in both directions (R1-04)', async () => {
    renderApp()
    await act(flush)
    const heard = listen()
    act(() => void services().notify({ text: SAVED }))
    expect(heard()).toEqual(['已收藏 关闭'])
    change('en')
    expect(shown()).toContain('Saved it')
    change('zh')
    expect(shown()).toContain('已收藏')
    expect(heard()).toEqual([])
    expect(spoken()).toEqual(['已收藏 关闭'])
  })

  it('leaves the next message its own voice, also directly after the change (R1-04)', async () => {
    await saved()
    const heard = listen()
    change('en')
    act(() => void services().notify({ text: TAKEN_BACK }))
    expect(heard()).toEqual([`Took it back ${shellCopy.closeMessage}`])
    // The same words are another message.
    act(() => void services().notify({ text: TAKEN_BACK }))
    expect(heard()).toEqual([`Took it back ${shellCopy.closeMessage}`])
    act(() => services().shell.closeMessage())
    expect([heard(), spoken()]).toEqual([[], []])
  })

  it('reads every long pause once (R1-04)', async () => {
    renderApp()
    await act(flush)
    const heard = listen()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      for (let round = 0; round < 2; round += 1) {
        let end = () => {}
        act(() => {
          end = services().failedReadings.beginPause()
          vi.advanceTimersByTime(LONG_PAUSE_MS)
        })
        expect(shown()).toContain(detailCopy.update.paused)
        expect(heard()).toEqual([detailCopy.update.paused])
        change('en')
        change('zh')
        act(() => end())
        expect([heard(), spoken()]).toEqual([[], []])
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('undoes once with ⌘Z after the message was closed, and answers in the new words', async () => {
    const { run, action, command } = await saved()
    act(() => services().shell.closeMessage())
    change('en')
    expect(services().undo.current()).toBe(action)
    expect(services().undo.current()?.id).toBe('change-1')
    await act(async () => {
      command('undo')
      await flush()
    })
    expect(screen.getByText('Took it back')).toBeVisible()
    await act(async () => {
      command('undo')
      await flush()
    })
    expect(run).toHaveBeenCalledOnce()
    change('zh')
    expect(screen.getByText('已撤销收藏')).toBeVisible()
  })

  it('changes the button of a message and the name of an open dialog', async () => {
    renderApp()
    await act(flush)
    const run = vi.fn()
    act(() => {
      services().notify({
        text: SAVED,
        action: { label: words('查看', 'Show'), run }
      })
      services().openDialog({ label: words('写入', 'Write'), render: () => <p>Two files</p> })
    })
    const dialog = screen.getByRole('dialog', { name: '写入' })
    change('en')
    expect(screen.getByRole('dialog', { name: 'Write' })).toBe(dialog)
    expect(screen.getByRole('button', { name: 'Show' })).toBeVisible()
  })

  it('says a refused setting in the language of the moment', async () => {
    renderApp()
    await act(flush)
    const { settingWrites } = services()
    await settingWrites.run('wiki', {
      item: 'path',
      write: async () => ({ status: 'refused', text: words('不能使用', 'Cannot be used') }),
      reread: async () => true
    })
    const state = settingWrites.of('wiki')
    if (state.phase !== 'refused') throw new Error(state.phase)
    change('en')
    expect(typeof state.text === 'function' && state.text()).toBe('Cannot be used')
  })
})
