// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TheRSSApi } from '../../../../shared/api'
import { DISCOVER_SOURCE_IDS } from '../../../../shared/discover'
import type { ModelProviderSummary } from '../../../../shared/models'
import type {
  ClearProviderKeyResult,
  SaveProviderResult,
  TestProviderResult,
  UnifiedApi,
  WikiState
} from '../../../../shared/unifiedSettings'
import { fakeUnified } from '../app/unified.testSupport'
import { providerCopy } from '../copy/analysisSettings'
import { messageCopy, PAGE_NAMES } from '../copy/common'
import { connectionsCopy } from '../copy/connections'
import { currentLanguage, setLanguage } from '../copy/language'
import { readingSettingsCopy } from '../copy/reading'
import { roundTrip, toEnglish } from '../copy/roundTrip.testSupport'
import { SETTINGS_TAB_NAMES } from '../copy/settings'
import { sourcesCopy } from '../copy/sources'
import { FakeMethod, FakeReader, flush } from '../today/fakeReader.testSupport'
import { config, settings } from '../today/today.testSupport'
import { renderApp } from '../unifiedApp.testSupport'
import { contentOf, FakeSources, sourceItem } from './sources/sources.testSupport'

/** LA6 and LA8 for the settings: every state changes its language while it is on screen. */
beforeEach(() => setLanguage('zh'))
afterEach(() => setLanguage('zh'))

type Tab = keyof typeof SETTINGS_TAB_NAMES
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const press = async (user: UserEvent, name: string | RegExp) => {
  await user.click(button(name))
  await act(flush)
}
async function open(
  tab: Tab,
  answers: Partial<TheRSSApi> = {},
  unified: Partial<UnifiedApi> = {},
  reader = new FakeReader()
) {
  const app = renderApp(reader, {
    unified: fakeUnified({ canRefreshSources: true }, unified).api,
    ...answers
  })
  await act(flush)
  await app.user.click(button(PAGE_NAMES.settings))
  await app.user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES[tab] }))
  await act(flush)
  return app
}

describe('the sources', () => {
  let sources: FakeSources
  beforeEach(() => {
    sources = new FakeSources()
  })
  const openers = () => [...document.querySelectorAll<HTMLElement>('.tr-source-name')]
  const shown = () =>
    [...document.querySelectorAll<HTMLElement>('[data-source]')].map((row) => row.dataset.source)
  const find = async (user: UserEvent, text: string) => {
    const field = screen.getByRole('searchbox')
    await user.clear(field)
    if (text) await user.type(field, text)
    return shown()
  }

  it('change in every row that is open, with all states', async () => {
    sources.stored = { ...sources.stored, unavailable: ['folo:1', 'folo:2'] as never }
    sources.checked('arxiv', 'healthy')
    sources.checked('github', 'failed', 'source', 'fetch failed')
    sources.checked('folo:611', 'partial', 'discover', '3 invalid entries were ignored')
    sources.checked('folo:64', 'no_results')
    for (const source of DISCOVER_SOURCE_IDS)
      sources.contents[source] = contentOf(source, [
        sourceItem(source, 1),
        sourceItem(source, 2, { publishedAt: '2025-11-04T00:00:00.000Z' })
      ])
    const { user } = await open('sources', sources.answers)
    for (const opener of openers()) await user.click(opener)
    await act(flush)
    roundTrip(() => {
      expect(screen.getAllByText(sourcesCopy.description)).toHaveLength(22)
      expect(screen.getByText('Preprints and paper discovery')).toBeVisible()
      expect(screen.getByRole('option', { name: 'Papers and literature' })).toBeInTheDocument()
      expect(screen.getByText('2 saved sources are no longer available')).toBeVisible()
    })
  }, 20_000)

  it('are found by the description that is shown, and by their names', async () => {
    const { user } = await open('sources', sources.answers)
    expect(await find(user, '工作论文')).toEqual(['folo:444'])
    expect(await find(user, 'Working papers')).toEqual([])
    await find(user, '')
    toEnglish()
    expect(await find(user, 'working papers')).toEqual(['folo:444'])
    expect(await find(user, 'Preprints')).toEqual(['arxiv'])
    expect(await find(user, 'telecom')).toEqual(['folo:523'])
    expect(await find(user, 'business and policy')).toEqual(['folo:84', 'folo:253', 'folo:177'])
    // The description in the other language is not on screen, but the source has both names.
    expect(await find(user, '工作论文')).toEqual([])
    expect(await find(user, '量子位')).toEqual(['folo:208'])
    expect(await find(user, 'QbitAI')).toEqual(['folo:208'])
  })

  it('keep what was typed, and the refusal of the last one', async () => {
    sources.store(['arxiv'])
    const { user } = await open('sources', sources.answers)
    expect(await find(user, 'arxiv')).toEqual(['arxiv'])
    await user.click(screen.getByRole('switch'))
    await act(flush)
    expect(screen.getByText('至少保留一个信息源')).toBeVisible()
    roundTrip(() => {
      expect(screen.getByText('Keep at least one source')).toBeVisible()
      expect(screen.getByRole('searchbox')).toHaveValue('arxiv')
    })
  })
})

describe('the reading page', () => {
  const reader = () => {
    const made = new FakeReader()
    made.config.auto = () => config({ settings: settings({ root: '/synthetic/vault' }) })
    return made
  }

  it('changes the refusal of a folder, and the choice of the format', async () => {
    const { user } = await open('reading', {}, {}, reader())
    await press(user, readingSettingsCopy.advanced)
    await user.type(screen.getAllByRole('textbox')[0]!, '../outside')
    await press(user, readingSettingsCopy.save)
    expect(screen.getByText(readingSettingsCopy.invalidFolder)).toBeVisible()
    roundTrip(() => {
      expect(screen.getByText('Enter relative paths inside the report folder')).toBeVisible()
      expect(screen.getByRole('option', { name: 'Markdown only' })).toBeInTheDocument()
      expect(screen.getAllByRole('textbox')[0]).toHaveValue('../outside')
    })
  })

  it('changes the question before the folder is no longer used', async () => {
    const { user } = await open('reading', {}, {}, reader())
    await press(user, readingSettingsCopy.stop)
    roundTrip(() =>
      expect(screen.getByRole('dialog', { name: 'Stop using the report folder?' })).toBeVisible()
    )
  })
})

describe('the analysis page', () => {
  const NOW = '2026-12-30T01:00:00.000Z'
  const stored: ModelProviderSummary = {
    ...{ id: 'default', name: 'Local', protocol: 'openai-compatible', model: 'small' },
    ...{ baseUrl: 'https://models.example.test/v1', hasCredential: true, updatedAt: NOW }
  }
  const answers: Partial<TheRSSApi> = {
    getModelProvider: async () => stored,
    getDiscoverPersonalizationSettings: async () => null
  }

  it('says in both languages that the stored key cannot be read (SW10)', async () => {
    const reply: TestProviderResult = { status: 'refused', reason: 'key-unreadable' }
    const { user } = await open('analysis', answers, { testProvider: async () => reply })
    await press(user, providerCopy.test)
    expect(
      screen.getByText('读不到已保存的密钥。请在系统询问时允许，或在设置中重新输入。')
    ).toBeVisible()
    expect(screen.queryByText(providerCopy.noProvider)).toBeNull()
    // Step M5-0b writes the English of this text once, for all three places.
    roundTrip(() => expect(screen.getByText(messageCopy.keyUnreadable)).toBeVisible())
  })

  it('shows a refusal that comes after the change in the new language', async () => {
    const save = new FakeMethod<unknown, SaveProviderResult>(null)
    const { user } = await open('analysis', answers, { saveProvider: save.invoke })
    await user.type(screen.getByRole('textbox', { name: providerCopy.fields.name }), ' 2')
    await press(user, providerCopy.save)
    toEnglish()
    save.last.reply({ status: 'refused', reason: 'no-encryption', fields: [] })
    await act(flush)
    const text = 'Not saved. This Mac can’t encrypt the key now.'
    expect(screen.getByText(text)).toBeVisible()
    act(() => setLanguage('zh'))
    expect(screen.getByText('没有保存。这台 Mac 现在不能加密密钥。')).toBeVisible()
    roundTrip(() => expect(screen.getByText(text)).toBeVisible())
  })

  it('changes the question before the key is cleared, and what came of it', async () => {
    const clear = new FakeMethod<void, ClearProviderKeyResult>(() => ({ status: 'not-saved' }))
    const { user } = await open('analysis', answers, { clearProviderKey: () => clear.invoke() })
    await press(user, providerCopy.clear)
    roundTrip(() =>
      expect(screen.getByRole('dialog', { name: 'Clear the saved key?' })).toBeVisible()
    )
    await press(user, providerCopy.clearNow)
    expect(screen.getByText('没有清除，请重试。')).toBeVisible()
    roundTrip(() => expect(screen.getByText('Not cleared. Try again.')).toBeVisible())
  })
})

describe('the integrations', () => {
  it('change all results of a check', async () => {
    const check = (id: string, status: 'ok' | 'warning' | 'error') => ({
      ...{ id, label: 'Label', status, detail: 'Detail', remediation: null }
    })
    const state: WikiState = {
      status: 'checked',
      diagnostics: {
        ...{ resolvedPath: '/synthetic/env', origin: 'env', customPath: '/synthetic/own' },
        ...{ defaultPath: '/synthetic/default', envOverridePath: '/synthetic/env' },
        ...{ status: 'incomplete', checkedAt: '2026-12-30T08:00:00.000Z' },
        checks: [
          ...[check('vault-root', 'error'), check('required-files', 'ok')],
          ...[check('paper-directories', 'error'), check('env-override', 'warning')],
          check('new', 'error')
        ]
      }
    }
    await open('connections', {}, { getWiki: async () => state })
    const facts = () => connectionsCopy.mcpFacts.length
    expect(facts()).toBe(4)
    roundTrip(() => {
      expect(currentLanguage()).toBe('en')
      const list = screen.getByRole('list', { name: 'Results of the check' })
      expect(within(list).getAllByRole('listitem')).toHaveLength(5)
      expect(within(list).getAllByText(/^What to do: /u)).toHaveLength(4)
    })
  })
})
