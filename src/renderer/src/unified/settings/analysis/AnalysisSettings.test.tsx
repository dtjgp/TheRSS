// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TheRSSApi } from '../../../../../shared/api'
import type { DiscoverPersonalizationSettings } from '../../../../../shared/personalization'
import type { LocalAgentStatus, ModelProviderSummary } from '../../../../../shared/models'
import { fakeApi, renderWithServices } from '../../app/services.testSupport'
import { fakeUnified } from '../../app/unified.testSupport'
import { defaultRunnerCopy, interestsCopy } from '../../copy/analysisSettings'
import { settingsCopy, settingStateCopy, SETTINGS_TAB_NAMES } from '../../copy/settings'
import { PAGE_NAMES } from '../../copy/common'
import { FakeMethod, FakeReader, flush } from '../../today/fakeReader.testSupport'
import { renderApp } from '../../unifiedApp.testSupport'
import { AnalysisSettings } from './AnalysisSettings'

vi.mock('../../search/SearchBox', () => ({ SearchBox: () => <p>Search box</p> }))

const agents: readonly LocalAgentStatus[] = [
  { runner: 'claude', label: 'Claude Code', available: true },
  { runner: 'codex', label: 'Codex', available: false }
]
const provider: ModelProviderSummary = {
  ...{ id: 'default', name: 'Local', protocol: 'openai-compatible', model: 'small' },
  ...{ baseUrl: 'https://models.example.test/v1', hasCredential: true },
  updatedAt: '2026-12-30T01:00:00.000Z'
}

let unified: ReturnType<typeof fakeUnified>
let prompt: DiscoverPersonalizationSettings | null
let read: FakeMethod<void, DiscoverPersonalizationSettings | null>
let save: FakeMethod<string, DiscoverPersonalizationSettings>
beforeEach(() => {
  unified = fakeUnified()
  prompt = null
  read = new FakeMethod<void, DiscoverPersonalizationSettings | null>(() => prompt)
  save = new FakeMethod<string, DiscoverPersonalizationSettings>(
    (text) => (prompt = { prompt: text, updatedAt: '2026-12-30T01:00:00.000Z' })
  )
})
const answers = (given: Partial<TheRSSApi> = {}): Partial<TheRSSApi> => ({
  unified: unified.api,
  getLocalAgentStatuses: async () => agents,
  getDiscoverPersonalizationSettings: () => read.invoke(),
  saveDiscoverPersonalizationPrompt: save.invoke,
  ...given
})
async function show(given: Partial<TheRSSApi> = {}) {
  const view = renderWithServices(<AnalysisSettings />, fakeApi(undefined, answers(given)))
  void view.services.preferences.first()
  await act(flush)
  return { ...view, user: userEvent.setup() }
}
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: interestsCopy.name })
const saveButton = () => screen.getByRole('button', { name: interestsCopy.save })
const paste = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
  await user.clear(box())
  await user.click(box())
  await user.paste(text)
}

describe('the research background (B1)', () => {
  it('stores 4,000 characters and not one more', async () => {
    const { user } = await show()
    expect(screen.getByText(interestsCopy.text)).toBeVisible()
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
    await paste(user, 'a'.repeat(4_001))
    expect(screen.getByText('4,001 / 4,000 字符')).toBeVisible()
    expect(box()).toHaveAccessibleDescription(expect.stringContaining(interestsCopy.long(4_000)))
    expect(box()).toBeInvalid()
    await user.click(saveButton())
    expect(save.calls).toHaveLength(0)
    // The spaces around the text are not stored.
    await paste(user, ` ${'a'.repeat(4_000)}\n`)
    expect(screen.getByText('4,000 / 4,000 字符')).toBeVisible()
    await user.click(saveButton())
    expect(save.calls.map(({ args }) => args)).toEqual(['a'.repeat(4_000)])
    expect(await screen.findByText(settingStateCopy.saved)).toBeVisible()
    expect(box()).toHaveValue('a'.repeat(4_000))
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
    await user.type(box(), 'b')
    expect(screen.queryByText(settingStateCopy.saved)).toBeNull()
  })

  it('says why a control character cannot be stored', async () => {
    const { user } = await show()
    await paste(user, 'edge\u0000')
    expect(screen.getByText(interestsCopy.characters)).toBeVisible()
    await user.click(saveButton())
    expect(save.calls).toHaveLength(0)
  })

  it('clears it with an empty text', async () => {
    prompt = { prompt: 'edge inference', updatedAt: '2026-12-29T01:00:00.000Z' }
    const { user } = await show()
    expect(box()).toHaveValue('edge inference')
    await user.clear(box())
    await user.click(saveButton())
    expect(save.calls.map(({ args }) => args)).toEqual([''])
    expect(box()).toHaveValue('')
  })

  it('sends one press once, keeps the focus and takes no text meanwhile', async () => {
    const { user, services } = await show()
    save.auto = null
    await user.type(box(), 'pruning')
    expect(services.unsaved.answer().settings).toBe(true)
    await user.dblClick(saveButton())
    expect(saveButton()).toHaveFocus()
    await user.type(box(), 'x')
    expect(box()).toHaveValue('pruning')
    expect(save.calls).toHaveLength(1)
    save.last.reply({ prompt: 'pruning', updatedAt: '2026-12-30T01:00:00.000Z' })
    await act(flush)
    expect(services.unsaved.answer().settings).toBe(false)
  })

  it('shows what is stored after a lost answer, and keeps what was typed', async () => {
    prompt = { prompt: 'old text', updatedAt: '2026-12-29T01:00:00.000Z' }
    const { user, container } = await show()
    save.auto = () => Promise.reject(new Error('EACCES /Users/someone'))
    await paste(user, 'new text')
    await user.click(saveButton())
    expect(await screen.findByText(settingStateCopy.unknown)).toBeVisible()
    expect(box()).toHaveValue('new text')
    const stored = screen.getByRole('group', { name: interestsCopy.stored })
    expect(stored).toHaveTextContent('old text')
    expect(container).not.toHaveTextContent('EACCES')
    // This time it was stored, and only the answer was lost.
    save.auto = (text) => {
      prompt = { prompt: text, updatedAt: '2026-12-30T01:00:00.000Z' }
      return Promise.reject(new Error('lost'))
    }
    await user.click(saveButton())
    await act(flush)
    expect(box()).toHaveValue('new text')
    expect(screen.queryByRole('group', { name: interestsCopy.stored })).toBeNull()
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
  })

  it('says that nothing is stored', async () => {
    const { user } = await show()
    save.auto = () => Promise.reject(new Error('lost'))
    await user.type(box(), 'new')
    await user.click(saveButton())
    const stored = await screen.findByRole('group', { name: interestsCopy.stored })
    expect(stored).toHaveTextContent(interestsCopy.nothingStored)
  })

  it('reads again after a failure', async () => {
    const { auto } = read
    read.auto = () => Promise.reject(new Error('private'))
    const { user } = await show()
    expect(screen.getByText(interestsCopy.unreadable)).toBeVisible()
    read.auto = null
    await user.click(screen.getByRole('button', { name: interestsCopy.retry }))
    expect(screen.getByText(interestsCopy.loading)).toBeVisible()
    read.last.fail()
    await act(flush)
    read.auto = auto
    await user.click(screen.getByRole('button', { name: interestsCopy.retry }))
    await waitFor(() => expect(box()).toBeVisible())
  })

  it('keeps the text while another page is shown', async () => {
    const { user } = renderApp(new FakeReader(), answers())
    const open = async () => {
      await user.click(screen.getByRole('button', { name: PAGE_NAMES.settings }))
      await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.analysis }))
    }
    await open()
    await user.type(box(), 'not saved yet')
    await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.appearance }))
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.statistics }))
    await open()
    expect(box()).toHaveValue('not saved yet')
  })

  it('shows the answer to a save, and not a read that was sent before it', async () => {
    prompt = { prompt: 'old', updatedAt: '2026-12-29T01:00:00.000Z' }
    const { user, unmount, rerender } = await show()
    save.auto = null
    await paste(user, 'new')
    await user.click(saveButton())
    rerender(<p />)
    read.auto = null
    rerender(<AnalysisSettings />)
    save.last.reply({ prompt: 'new', updatedAt: '2026-12-30T01:00:00.000Z' })
    await act(flush)
    read.last.reply(prompt)
    await act(flush)
    expect(box()).toHaveValue('new')
    unmount()
  })
})

const runner = () =>
  screen.getByRole<HTMLSelectElement>('combobox', { name: defaultRunnerCopy.name })
const row = () => runner().closest<HTMLElement>('.tr-setting')!

describe('the default runner (B1)', () => {
  it('names four choices with what can be used, and saves one once', async () => {
    const { user, services } = await show({ getModelProvider: async () => provider })
    expect([...runner().options].map(({ text }) => text)).toEqual([
      '自动',
      '模型服务（可用）',
      '本机 Claude Code（可用）',
      '本机 Codex（不可用）'
    ])
    expect(runner()).toHaveValue('auto')
    expect(screen.getByText(defaultRunnerCopy.text)).toBeVisible()
    expect(screen.getByText(defaultRunnerCopy.autoText)).toBeVisible()
    await user.selectOptions(runner(), 'claude')
    expect(unified.save.calls.map(({ args }) => args)).toEqual([{ defaultRunner: 'claude' }])
    await waitFor(() => expect(runner()).toHaveValue('claude'))
    expect(services.runners.getSnapshot().current).toBe('claude')
    expect(services.analysis.getSnapshot().runner).toBe('claude')
  })

  it('keeps a chosen runner that cannot be used now', async () => {
    const { user, services } = await show()
    await user.selectOptions(runner(), 'codex')
    expect(await within(row()).findByText('本机 Codex现在不可用')).toBeVisible()
    services.runners.refresh()
    await act(flush)
    expect(runner()).toHaveValue('codex')
    expect(services.runners.getSnapshot().current).toBe('codex')
  })

  it('shows the stored runner when the new one was not saved', async () => {
    const { user } = await show()
    unified.save.auto = null
    await user.selectOptions(runner(), 'claude')
    expect(runner()).toHaveAttribute('aria-disabled', 'true')
    unified.save.last.reply({ status: 'not-saved' })
    expect(await within(row()).findByText(settingStateCopy.notSaved)).toBeVisible()
    expect(runner()).toHaveValue('auto')
  })

  it('asks again which ones can be used, and names no answer that it does not have', async () => {
    const statuses = new FakeMethod<void, readonly LocalAgentStatus[]>(null)
    const { user } = await show({ getLocalAgentStatuses: () => statuses.invoke() })
    expect(within(row()).getByText(defaultRunnerCopy.checking)).toBeVisible()
    expect([...runner().options].map(({ text }) => text)).toEqual([
      ...['自动', '模型服务', '本机 Claude Code', '本机 Codex']
    ])
    statuses.last.fail()
    await act(flush)
    expect(within(row()).getByText(defaultRunnerCopy.unchecked)).toBeVisible()
    statuses.auto = () => agents
    await user.click(within(row()).getByRole('button', { name: defaultRunnerCopy.retry }))
    await act(flush)
    expect(runner().options[2]!.text).toBe('本机 Claude Code（可用）')
  })

  it('reads the preferences again after a failure', async () => {
    const { auto } = unified.read
    unified.read.auto = () => Promise.reject(new Error('private'))
    const { user } = await show()
    expect(screen.getByText(settingsCopy.unreadable)).toBeVisible()
    unified.read.auto = auto
    await user.click(screen.getByRole('button', { name: settingsCopy.retry }))
    await waitFor(() => expect(runner()).toBeVisible())
  })
})
