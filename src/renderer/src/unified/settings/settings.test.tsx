// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import type { SettingResult } from '../app/settingWrites'
import { fakeUnified } from '../app/unified.testSupport'
import { clockTime, setClock } from '../copy/clock'
import { helpCopy } from '../copy/help'
import {
  appearanceCopy,
  settingsCopy,
  settingStateCopy,
  SETTINGS_TAB_NAMES
} from '../copy/settings'
import { PAGE_NAMES, shellCopy } from '../copy/common'
import { FakeMethod, FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { config } from '../today/today.testSupport'
import { renderApp } from '../unifiedApp.testSupport'
import { SettingStatus } from './SettingRow'
import { SettingsPage } from './SettingsPage'

vi.mock('../search/SearchBox', () => ({ SearchBox: () => <p>Search box</p> }))

let unified: ReturnType<typeof fakeUnified>
beforeEach(() => (unified = fakeUnified()))
afterEach(() => setClock('zh-CN'))
const open = async (given = unified) => {
  const app = renderApp(new FakeReader(), { unified: given.api })
  await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.settings }))
  return app
}
const tab = (name: string) => screen.getByRole('tab', { name })
const theme = () => screen.getByRole<HTMLSelectElement>('combobox', { name: appearanceCopy.theme })
const openAppearance = async (given = unified) => {
  const app = await open(given)
  await app.user.click(tab(SETTINGS_TAB_NAMES.appearance))
  return app
}

describe('the frame of the settings (A2)', () => {
  it('opens every page, by a press and by the arrow keys', async () => {
    const { user } = await open()
    const names = screen.getAllByRole('tab').map((element) => element.textContent)
    expect(names).toEqual(['信息源', '阅读资料', '分析', '连接', '外观'])
    for (const name of names) {
      await user.click(tab(name))
      expect(tab(name)).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByRole('tabpanel', { name })).not.toBeEmptyDOMElement()
    }
    await user.keyboard('{ArrowRight}')
    expect(tab('信息源')).toHaveFocus()
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('信息源')
  })

  it('keeps the tab while another page is shown, and the menu opens it again', async () => {
    const { user, command } = await open()
    await user.click(tab('连接'))
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.statistics }))
    act(() => command('open-settings'))
    expect(tab('连接')).toHaveAttribute('aria-selected', 'true')
    await user.click(tab('信息源'))
    expect(tab('信息源')).toHaveAttribute('aria-selected', 'true')
  })

  it('has the same help as the menu (H1)', async () => {
    const { user, command } = await open()
    const button = screen.getByRole('button', { name: settingsCopy.help })
    await user.click(button)
    expect(screen.getByRole('dialog', { name: helpCopy.title })).toBeVisible()
    await user.keyboard('{Escape}')
    expect(button).toHaveFocus()
    act(() => command('open-help'))
    expect(screen.getByRole('dialog', { name: helpCopy.title })).toBeVisible()
  })
})

describe('the appearance (A2)', () => {
  it('saves a theme once, keeps the focus and shows what was stored', async () => {
    const { user } = await openAppearance()
    expect(theme().value).toBe('system')
    expect([...theme().options].map(({ text }) => text)).toEqual(['跟随系统', '浅色', '深色'])
    expect(screen.getByText(appearanceCopy.zoomText)).toBeVisible()
    unified.save.auto = null
    await user.selectOptions(theme(), 'dark')
    expect(screen.getByText(settingStateCopy.saving)).toBeVisible()
    expect(theme()).toHaveAttribute('aria-disabled', 'true')
    expect(theme()).toHaveFocus()
    await user.selectOptions(theme(), 'light')
    expect(unified.save.calls.map(({ args }) => args)).toEqual([{ theme: 'dark' }])
    const preferences = { theme: 'dark', zoom: 1, defaultRunner: 'auto', language: 'zh' } as const
    unified.save.last.reply({ status: 'saved', preferences })
    await waitFor(() => expect(theme().value).toBe('dark'))
    expect(theme()).not.toHaveAttribute('aria-disabled')
    expect(screen.queryByText(settingStateCopy.saving)).toBeNull()
  })

  it('shows the stored theme and the reason when it was not saved', async () => {
    const { user, container } = await openAppearance()
    unified.save.auto = () => ({ status: 'not-saved' })
    await user.selectOptions(theme(), 'dark')
    expect(await screen.findByText(settingStateCopy.notSaved)).toBeVisible()
    expect(theme().value).toBe('system')
    unified.save.auto = () => Promise.reject(new Error('EACCES /Users/someone'))
    await user.selectOptions(theme(), 'dark')
    expect(await screen.findByText(settingStateCopy.unknown)).toBeVisible()
    expect(container).not.toHaveTextContent('EACCES')
  })

  it('shows the result of a save that ended behind another page', async () => {
    const { user } = await openAppearance()
    unified.save.auto = null
    await user.selectOptions(theme(), 'dark')
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.statistics }))
    unified.save.last.reply({ status: 'not-saved' })
    await act(flush)
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.settings }))
    expect(screen.getByText(settingStateCopy.notSaved)).toBeVisible()
  })

  it('offers to read the preferences again', async () => {
    const { auto } = unified.read
    unified.read.auto = () => Promise.reject(new Error('private'))
    const { user } = await openAppearance()
    expect(await screen.findByText(settingsCopy.unreadable)).toBeVisible()
    unified.read.auto = auto
    await user.click(screen.getByRole('button', { name: settingsCopy.retry }))
    await waitFor(() => expect(theme()).toBeVisible())
  })
})

describe('the status under a setting', () => {
  it('has a text for every end, beside its own item only', async () => {
    const { services } = renderWithServices(
      <>
        <SettingStatus group="wiki" item="path" showsSaved />
        <SettingStatus group="wiki" item="other" showsSaved />
        <SettingStatus group="sources" item="path" showsSaved />
      </>,
      fakeApi()
    )
    const user = userEvent.setup()
    const write = new FakeMethod<void, SettingResult>(null)
    const reread = new FakeMethod<void, boolean>(null)
    const run = () =>
      act(async () => {
        void services.settingWrites.run('wiki', {
          ...{ item: 'path', write: () => write.invoke(), reread: () => reread.invoke() }
        })
        await flush()
      })
    const texts = () => screen.getAllByRole('status').map(({ textContent }) => textContent)
    const answer = (send: () => void) =>
      act(async () => {
        send()
        await flush()
      })
    await run()
    expect(texts()).toEqual([settingStateCopy.saving, '', ''])
    await answer(() => write.last.reply({ status: 'saved' }))
    expect(texts()).toEqual([settingStateCopy.saved, '', ''])
    await run()
    await answer(() => write.last.reply({ status: 'refused', text: () => 'a reason' }))
    expect(texts()).toEqual(['a reason', '', ''])
    await run()
    await answer(() => write.last.fail())
    expect(texts()).toEqual([settingStateCopy.rereading, '', ''])
    await answer(() => reread.last.reply(false))
    const [first] = screen.getAllByRole('status')
    await user.click(within(first!).getByRole('button', { name: settingStateCopy.reread }))
    await answer(() => reread.last.reply(true))
    expect(texts()).toEqual([settingStateCopy.unknown, '', ''])
  })
})

describe('a setting whose group is off because of another page (B3)', () => {
  type Tab = keyof typeof SETTINGS_TAB_NAMES
  async function show() {
    const reader = new FakeReader()
    const view = renderWithServices(
      <SettingsPage />,
      fakeApi(reader, { unified: unified.api, chooseReaderFolder: () => reader.choose.invoke() })
    )
    const go = (to: Tab) =>
      act(async () => {
        view.services.shell.openSettings(to)
        await flush()
      })
    void view.services.preferences.first()
    await go('reading')
    const run = (send: () => Promise<unknown>) =>
      act(async () => {
        await send()
        await flush()
      })
    return { ...view, reader, go, run, user: userEvent.setup() }
  }
  const texts = (text: string) => screen.queryAllByText(text)

  it.each([
    ['connections', 'daily', 'obsidian', '用 Obsidian 打开'],
    ['reading', 'obsidian', 'daily', '日报']
  ] as const)(
    'says on “%s” once why it is off, and reads it again there',
    async (tabName, item, own, _name) => {
      const { reader, services, go, run, user } = await show()
      reader.save.auto = () => {
        reader.config.auto = refuse
        return refuse()
      }
      await run(() => services.readerSettings.save(item, { [item]: false }))
      expect(services.settingWrites.of('reader').phase).toBe('unread')
      reader.config.auto = () => config()
      await go(tabName)
      expect(texts(settingStateCopy.unread)).toHaveLength(1)
      const status = texts(settingStateCopy.unread)[0]!
      await user.click(within(status).getByRole('button', { name: settingStateCopy.reread }))
      await act(flush)
      // The end belongs to the setting that was changed.
      expect(services.settingWrites.of('reader')).toEqual({ phase: 'unknown', item })
      expect(texts(settingStateCopy.unknown)).toHaveLength(0)
      for (const control of screen.getAllByRole('switch'))
        expect(control).not.toHaveAttribute('aria-disabled')
      expect(own).not.toBe(item)
    }
  )

  it.each([
    ['analysis', { theme: 'dark' }, 'theme'],
    ['appearance', { defaultRunner: 'claude' }, 'defaultRunner']
  ] as const)('says it on “%s” for the preferences, too', async (tabName, change, item) => {
    const { services, go, run } = await show()
    const { auto } = unified.read
    unified.save.auto = () => {
      unified.read.auto = refuse
      return refuse()
    }
    await run(() => services.preferences.save(change))
    expect(services.settingWrites.of('preferences')).toEqual({ phase: 'unread', item })
    unified.read.auto = auto
    await go(tabName)
    expect(texts(settingStateCopy.unread)).toHaveLength(1)
    await run(() => services.settingWrites.reread('preferences'))
    expect(texts(settingStateCopy.unread)).toHaveLength(0)
    expect(texts(settingStateCopy.unknown)).toHaveLength(0)
  })

  it('says it while the save has no answer, and nothing about its end', async () => {
    const { reader, services, go } = await show()
    reader.save.auto = null
    void services.readerSettings.save('daily', { daily: false })
    await go('connections')
    expect(texts(settingStateCopy.saving)).toHaveLength(1)
    await act(async () => {
      reader.save.last.reply(config())
      await flush()
    })
    expect(texts(settingStateCopy.saving)).toHaveLength(0)
    services.settingWrites.clear('reader')
    await act(async () => {
      await services.settingWrites.run('reader', {
        ...{ item: 'folders', reread: async () => true },
        write: async () => ({ status: 'refused', text: () => 'a reason' })
      })
    })
    expect(texts('a reason')).toHaveLength(0)
  })
})

describe('the environment', () => {
  it('names the test package, and only that one', async () => {
    const { unmount } = await open(fakeUnified({ mode: 'test-package' }))
    expect(await screen.findByText(shellCopy.testPackage)).toBeVisible()
    unmount()
    await open()
    await act(flush)
    expect(screen.queryByText(shellCopy.testPackage)).toBeNull()
  })

  it('sets the clock of the pages', async () => {
    await open(fakeUnified({ locale: 'en-US' }))
    await act(flush)
    expect(clockTime(new Date(2026, 11, 20, 15, 0))).toBe('下午3:00')
  })

  it('has the default runner for searches and analyses, also after it changed', async () => {
    const { services } = renderWithServices(<p />, fakeApi(undefined, { unified: unified.api }))
    services.runners.refresh()
    await flush()
    services.analysis.suggest('codex')
    await services.preferences.save({ defaultRunner: 'claude' })
    expect(services.runners.getSnapshot().current).toBe('claude')
    expect(services.analysis.getSnapshot().runner).toBe('claude')
    await services.preferences.save({ theme: 'dark' })
    services.runners.choose('codex')
    await services.preferences.save({ theme: 'light' })
    expect(services.runners.getSnapshot().current).toBe('codex')
    await services.preferences.save({ defaultRunner: 'auto' })
    expect(services.analysis.getSnapshot().runner).toBeNull()
  })
})
