// @vitest-environment jsdom

import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeUnified } from '../../app/unified.testSupport'
import { defaultRunnerCopy } from '../../copy/analysisSettings'
import { PAGE_NAMES } from '../../copy/common'
import { setLanguage } from '../../copy/language'
import { SETTINGS_TAB_NAMES } from '../../copy/settings'
import { FakeReader, flush } from '../../today/fakeReader.testSupport'
import { renderApp } from '../../unifiedApp.testSupport'

vi.mock('../../search/SearchBox', () => ({ SearchBox: () => <p>Search box</p> }))

let unified: ReturnType<typeof fakeUnified>
beforeEach(() => (unified = fakeUnified()))
afterEach(() => setLanguage('zh'))

const english = { theme: 'system', zoom: 1, defaultRunner: 'auto', language: 'en' } as const
const control = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name })
const texts = () =>
  [...document.querySelectorAll('.tr-setting-status')]
    .map(({ textContent }) => textContent)
    .filter((text) => text !== '')
const open = async () => {
  const app = renderApp(new FakeReader(), { unified: unified.api })
  await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.settings }))
  await app.user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.appearance }))
  return app
}

describe('the choice of the language (LA1, LA3)', () => {
  it('names each language in itself, below the theme', async () => {
    await open()
    const options = [...control('语言').options]
    expect(options.map(({ text, value, lang }) => [text, value, lang])).toEqual([
      ['中文', 'zh', 'zh-CN'],
      ['English', 'en', 'en']
    ])
    expect(control('语言').value).toBe('zh')
    expect([...document.querySelectorAll('.tr-setting h2')].map((h) => h.textContent)).toEqual([
      ...['主题', '语言', '缩放']
    ])
  })

  it('changes the page after the save, with the same control and its focus', async () => {
    const { user } = await open()
    const before = control('语言')
    unified.save.auto = null
    await user.selectOptions(before, 'en')
    expect(unified.save.calls.map(({ args }) => args)).toEqual([{ language: 'en' }])
    expect([before.value, document.documentElement.lang]).toEqual(['zh', 'zh-CN'])
    expect(texts()).toEqual(['正在保存'])
    unified.save.last.reply({ status: 'saved', preferences: english })
    await waitFor(() => expect(control('Language')).toBe(before))
    expect(before).toHaveFocus()
    expect([before.value, document.documentElement.lang]).toEqual(['en', 'en'])
    expect(control('Theme').options[0]).toHaveTextContent('Same as the system')
    expect([...before.options].map(({ text }) => text)).toEqual(['中文', 'English'])
    expect(texts()).toEqual([])
    // And back.
    unified.save.auto = () => ({ status: 'saved', preferences: { ...english, language: 'zh' } })
    await user.selectOptions(before, 'zh')
    await waitFor(() => expect(control('语言')).toBe(before))
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('stays and says why when nothing was saved', async () => {
    const { user } = await open()
    unified.save.auto = () => ({ status: 'not-saved' })
    await user.selectOptions(control('语言'), 'en')
    await waitFor(() => expect(texts()).toEqual(['没有保存，请重试。']))
    expect([control('语言').value, document.documentElement.lang]).toEqual(['zh', 'zh-CN'])
  })

  it('shows the stored one after a lost reply', async () => {
    const { user } = await open()
    unified.save.auto = null
    await user.selectOptions(control('语言'), 'en')
    unified.change({ preferences: english })
    unified.save.last.fail()
    await waitFor(() => expect(control('Language').value).toBe('en'))
    expect(texts()).toEqual([
      'Can’t confirm that this was saved. You see the settings that are saved now.'
    ])
  })

  it('is not confirmed and off when it cannot be read either, until it is read', async () => {
    const { user } = await open()
    const { auto } = unified.read
    unified.save.auto = null
    unified.read.auto = () => Promise.reject(new Error('private'))
    await user.selectOptions(control('语言'), 'en')
    unified.change({ preferences: english })
    unified.save.last.fail()
    // One place says it, although two controls are off.
    await waitFor(() => expect(texts()).toEqual(['还没有确认。现在读不到已保存的设置。 重新读取']))
    for (const name of ['主题', '语言'])
      expect(control(name)).toHaveAttribute('aria-disabled', 'true')
    await user.selectOptions(control('主题'), 'dark')
    expect(unified.save.count).toBe(1)
    unified.read.auto = auto
    await user.click(screen.getByRole('button', { name: '重新读取' }))
    await waitFor(() => expect(control('Language').value).toBe('en'))
    expect(control('Theme')).not.toHaveAttribute('aria-disabled')
    expect(document.documentElement.lang).toBe('en')
  })

  it('speaks beside the theme for the default runner, which is on another page', async () => {
    const { user } = await open()
    unified.save.auto = null
    await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.analysis }))
    const runner = await screen.findByRole('combobox', { name: defaultRunnerCopy.name })
    await user.selectOptions(runner, 'codex')
    await act(flush)
    await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.appearance }))
    expect(texts()).toEqual(['正在保存'])
  })
})
