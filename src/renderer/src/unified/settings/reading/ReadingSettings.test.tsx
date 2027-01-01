// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { TheRSSApi } from '../../../../../shared/api'
import type { ReaderSettings } from '../../../../../shared/readerState'
import type { ReaderConfigSnapshot } from '../../../../../shared/readerWorkspace'
import type { Failed, WikiState } from '../../../../../shared/unifiedSettings'
import { fakeUnified } from '../../app/unified.testSupport'
import { connectionsCopy } from '../../copy/connections'
import { readingSettingsCopy as copy } from '../../copy/reading'
import { settingStateCopy, SETTINGS_TAB_NAMES } from '../../copy/settings'
import { PAGE_NAMES } from '../../copy/common'
import { FakeMethod, FakeReader, flush } from '../../today/fakeReader.testSupport'
import {
  config,
  edition,
  FIRST,
  OTHER_SCOPE,
  replacedConfig,
  report,
  SCOPE,
  settings,
  tokenFor
} from '../../today/today.testSupport'
import { renderApp } from '../../unifiedApp.testSupport'

const OWN = '/synthetic/vault'
const WIKI = '/synthetic/wiki'

/** The main process: it keeps the settings and says which folder they lead to. */
let reader: FakeReader
let main: { settings: ReaderSettings; wiki: string | null; env: string | null }
const answer = (): ReaderConfigSnapshot => {
  const { settings: stored, wiki, env } = main
  const root = env ?? stored.root ?? wiki
  const origin = !stored.enabled
    ? 'disabled'
    : env !== null
      ? 'env'
      : stored.root !== null
        ? 'reader-custom'
        : wiki !== null
          ? 'wiki-custom'
          : 'unconfigured'
  const isReady = stored.enabled && root !== null
  return config({
    ...{ settings: stored, origin, envOverridePath: env },
    ...{ effectiveRoot: stored.enabled ? root : null },
    status: isReady ? 'ready' : stored.enabled ? 'unconfigured' : 'disabled',
    sourceScope: isReady ? (root === OWN ? SCOPE : OTHER_SCOPE) : null
  })
}
beforeEach(() => {
  main = { settings: settings({ root: OWN }), wiki: WIKI, env: null }
  reader = new FakeReader()
  reader.config.auto = answer
  reader.save.auto = (next) => {
    main.settings = next
    return answer()
  }
  reader.report.auto = ({ kind }) =>
    report(edition({ kind }), { sourceScope: answer().sourceScope, obsidianEnabled: true })
})

const wikiState = (): WikiState => ({ status: 'unchecked', path: main.wiki })

async function open(answers: Partial<TheRSSApi> = {}) {
  const unified = fakeUnified({}, { getWiki: async () => wikiState() })
  const app = renderApp(reader, { unified: unified.api, ...answers })
  await act(flush)
  await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.settings }))
  await app.user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.reading }))
  await act(flush)
  return app
}
const row = (name: string) =>
  screen.getByRole('heading', { level: 2, name }).closest<HTMLElement>('.tr-setting')!
const button = (name: string) => screen.getByRole('button', { name })
const folder = () => row(copy.folder)
const flip = (name: string) => screen.getByRole('switch', { name })
const field = (name: keyof typeof copy.folders) =>
  screen.getByRole<HTMLInputElement>('textbox', { name: new RegExp(copy.folders[name], 'u') })
const saved = () => reader.save.calls.map(({ args }) => args)

/** The three ways in which a save does not simply end. */
const lose = (isStored: boolean) => {
  reader.save.auto = (next) => {
    if (isStored) main.settings = next
    throw new Error('EIO /Users/someone/private')
  }
}

describe('the report folder (R1)', () => {
  it('says which folder is used, where it is from and whether it works', async () => {
    await open()
    expect(folder()).toHaveTextContent(`${OWN}可用 · 来自单独选择的文件夹`)
    expect(folder()).not.toHaveTextContent('English')
  })

  it('takes a chosen folder, and does nothing after a canceled dialog', async () => {
    const { user } = await open()
    await user.click(button(copy.change))
    expect(saved()).toEqual([])
    reader.choose.auto = () => ({ canceled: false, path: '/synthetic/other' })
    await user.click(button(copy.change))
    expect(saved()).toEqual([settings({ root: '/synthetic/other', enabled: true })])
    expect(folder()).toHaveTextContent('/synthetic/other')
    reader.choose.auto = () => Promise.reject(new Error('no window'))
    await user.click(button(copy.change))
    expect(folder()).toHaveTextContent(settingStateCopy.notSaved)
    expect(saved()).toHaveLength(1)
  })

  it('opens one dialog for two presses', async () => {
    reader.choose.auto = null
    const { user } = await open()
    await user.click(button(copy.change))
    await user.click(button(copy.change))
    expect(reader.choose.count).toBe(1)
  })

  it('offers only a choice while nothing was chosen', async () => {
    main = { settings: settings({ root: null, enabled: false }), wiki: null, env: null }
    await open()
    expect(folder()).toHaveTextContent('还没有选择文件夹')
    expect(within(folder()).getAllByRole('button')).toEqual([button(copy.choose)])
  })

  it('stops after a question, keeps the path, and starts again with the same folder', async () => {
    const { user } = await open()
    await user.click(button(copy.stop))
    const dialog = screen.getByRole('dialog', { name: copy.stopTitle })
    expect(dialog).toHaveTextContent('收藏、摘记和项目不会删除，报告文件夹不会改变')
    await user.click(within(dialog).getByRole('button', { name: copy.cancel }))
    expect(saved()).toEqual([])
    await user.click(button(copy.stop))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: copy.stop }))
    expect(main.settings).toEqual(settings({ root: OWN, enabled: false }))
    expect(folder()).toHaveTextContent(`${OWN}没有使用`)
    // The library is not touched.
    expect(reader.library.changes()).toEqual([])
    await user.click(button(copy.resume))
    expect(main.settings).toEqual(settings({ root: OWN, enabled: true }))
    expect(folder()).toHaveTextContent('可用')
  })

  it('names the environment, which has the priority over every choice', async () => {
    main.env = '/synthetic/env'
    const { user } = await open()
    expect(folder()).toHaveTextContent('/synthetic/env可用正在使用环境变量 THERSS_LLM_WIKI_PATH')
    expect(within(folder()).getAllByText(/THERSS_LLM_WIKI_PATH/u)).toHaveLength(1)
    expect(folder()).toHaveTextContent('在这里更改文件夹，现在没有效果。')
    reader.choose.auto = () => ({ canceled: false, path: '/synthetic/other' })
    await user.click(button(copy.change))
    expect(folder()).toHaveTextContent('/synthetic/env')
    expect(main.settings.root).toBe('/synthetic/other')
  })

  it('asks before another folder at the same path is read', async () => {
    reader.config.auto = replacedConfig
    const { user } = await open()
    expect(folder()).toHaveTextContent('同一位置现在是另一个文件夹')
    reader.confirm.auto = replacedConfig
    await user.click(button(copy.confirm))
    expect(reader.confirm.last.args).toBe(tokenFor('c'))
    expect(folder()).toHaveTextContent(settingStateCopy.folderNotConfirmed)
    reader.confirm.auto = () => config({ rootConfirmationAccepted: true })
    reader.config.auto = answer
    await user.click(button(copy.recheck))
    expect(folder()).toHaveTextContent('可用')
    expect(screen.queryByRole('button', { name: copy.confirm })).toBeNull()
  })

  it('goes over to the folder of the wiki', async () => {
    const { user } = await open()
    await user.click(button(copy.inheritNow))
    expect(main.settings).toEqual(settings({ root: null }))
    expect(folder()).toHaveTextContent(`${WIKI}可用 · 来自知识库文件夹`)
    expect(row(copy.inherit)).toHaveTextContent(copy.inherited)
  })

  it('has no folder of a wiki to go over to', async () => {
    main.wiki = null
    await open()
    expect(row(copy.inherit)).toHaveTextContent('还没有选择知识库')
    expect(button(copy.inheritNow)).toBeDisabled()
  })

  describe('goes over to the folder of the wiki only when it is known now (B5)', () => {
    let getWiki: FakeMethod<void, WikiState | Failed>
    const openWith = async (state: () => WikiState | Failed) => {
      getWiki = new FakeMethod<void, WikiState | Failed>(state)
      const unified = fakeUnified(
        { mode: 'test-package' },
        { getWiki: () => getWiki.invoke(), saveWikiPath: async () => ({ status: 'unknown' }) }
      )
      return open({
        unified: unified.api,
        chooseLlmWikiVaultFolder: async () => ({ canceled: false, path: '/synthetic/new' })
      })
    }
    const checked = (customPath: string | null): WikiState => ({
      status: 'checked',
      diagnostics: {
        ...{ resolvedPath: customPath ?? '/synthetic/default', customPath, checks: [] },
        ...{ origin: customPath ? 'custom' : 'default', defaultPath: '/synthetic/default' },
        ...{ envOverridePath: null, status: 'ready', checkedAt: '2026-12-30T08:00:00.000Z' }
      }
    })
    const expectOff = async (user: UserEvent, text: string) => {
      expect(row(copy.inherit)).toHaveTextContent(text)
      expect(button(copy.inheritNow)).toBeDisabled()
      await user.click(button(copy.inheritNow))
      expect(saved()).toEqual([])
    }

    it.each([
      ['no folder is chosen', (): WikiState => ({ status: 'unselected' }), copy.noWiki],
      ['the default one is used', () => checked(null), copy.noWiki],
      ['it cannot be read', (): Failed => ({ status: 'failed' }), copy.wikiUnread]
    ])('is off when %s', async (_name, state, text) => {
      const { user } = await openWith(state)
      await expectOff(user, text)
    })

    it('is off until the wiki was read, and offers to read it again', async () => {
      const { user } = await openWith(() => ({ status: 'failed' }))
      getWiki.auto = null
      await user.click(within(row(copy.inherit)).getByRole('button', { name: copy.retry }))
      await expectOff(user, copy.wikiLoading)
      await act(async () => {
        getWiki.last.reply(checked(WIKI))
        await flush()
      })
      await user.click(button(copy.inheritNow))
      expect(saved()).toEqual([settings({ root: null })])
    })

    it('is off when an earlier path cannot be read again', async () => {
      const { user } = await openWith(() => checked(WIKI))
      expect(button(copy.inheritNow)).toBeEnabled()
      await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.appearance }))
      getWiki.auto = null
      await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.reading }))
      await expectOff(user, copy.wikiLoading)
      await act(async () => {
        getWiki.last.reply({ status: 'failed' })
        await flush()
      })
      await expectOff(user, copy.wikiUnread)
    })

    it('is off while nobody knows which folder was stored', async () => {
      const { user } = await openWith(() => checked(WIKI))
      await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.connections }))
      getWiki.auto = () => ({ status: 'failed' })
      await user.click(screen.getByRole('button', { name: connectionsCopy.choose }))
      await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.reading }))
      await expectOff(user, copy.wikiUnread)
      getWiki.auto = () => checked('/synthetic/new')
      await user.click(within(row(copy.inherit)).getByRole('button', { name: copy.retry }))
      expect(button(copy.inheritNow)).toBeEnabled()
    })
  })

  it('keeps the page when the settings cannot be read', async () => {
    reader.config.auto = null
    const { user } = await open()
    await act(async () => {
      for (const call of reader.config.calls) call.fail()
      await flush()
    })
    expect(screen.getByText(new RegExp(copy.failed, 'u'))).toBeVisible()
    reader.config.auto = answer
    await user.click(button(copy.retry))
    expect(folder()).toHaveTextContent(OWN)
    reader.config.auto = () => Promise.reject(new Error('EIO /Users/someone'))
    await user.click(button(copy.recheck))
    expect(screen.getByText(new RegExp(copy.failed, 'u'))).toBeVisible()
    expect(folder()).toHaveTextContent(OWN)
  })
})

describe('the other settings (R1)', () => {
  const items = [
    ['daily', () => flip(copy.switches.daily.name), { daily: false }],
    ['weekly', () => flip(copy.switches.weekly.name), { weekly: false }],
    ['linkNotes', () => flip(copy.switches.linkNotes.name), { linkNotes: false }]
  ] as const

  it.each(items)('saves %s, and shows what is stored after a lost reply', async (_key, get, to) => {
    const { user } = await open()
    await user.click(get())
    expect(saved()).toEqual([settings({ root: OWN, ...to })])
    expect(get()).toHaveAttribute('aria-checked', 'false')
    lose(true)
    await user.click(get())
    expect(get()).toHaveAttribute('aria-checked', 'true')
    expect(get().closest('.tr-setting')).toHaveTextContent(settingStateCopy.unknown)
    lose(false)
    await user.click(get())
    expect(get()).toHaveAttribute('aria-checked', 'true')
    expect(saved()).toHaveLength(3)
  })

  it('saves the format for all reports', async () => {
    const { user } = await open()
    const select = () => screen.getByRole<HTMLSelectElement>('combobox', { name: copy.format })
    expect(row(copy.format)).toHaveTextContent('对所有报告生效')
    expect([...select().options].map(({ text }) => text)).toEqual([
      ...['自动', '只用 JSON', '只用 Markdown']
    ])
    await user.selectOptions(select(), 'json')
    expect(main.settings.format).toBe('json')
    lose(false)
    await user.selectOptions(select(), 'markdown')
    expect(select().value).toBe('json')
    expect(row(copy.format)).toHaveTextContent(settingStateCopy.unknown)
  })

  it('stops the whole group during a save', async () => {
    reader.save.auto = null
    const { user } = await open()
    await user.click(flip(copy.switches.daily.name))
    expect(row(copy.switches.daily.name)).toHaveTextContent(settingStateCopy.saving)
    await user.click(flip(copy.switches.weekly.name))
    await user.click(button(copy.stop))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(reader.save.count).toBe(1)
  })

  it('changes the page of today at the same time', async () => {
    const { user } = await open()
    await user.click(flip(copy.switches.daily.name))
    await user.click(screen.getByRole('button', { name: /^今日/u }))
    expect(screen.getByRole('heading', { name: '日报已关闭' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.settings }))
    await user.click(flip(copy.switches.daily.name))
    reader.choose.auto = () => ({ canceled: false, path: '/synthetic/other' })
    await user.click(button(copy.change))
    await user.click(screen.getByRole('button', { name: /^今日/u }))
    await act(flush)
    expect(screen.getByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') })).toBeVisible()
    expect(reader.report.last.args.kind).toBe('daily')
  })
})

describe('the folders inside the report folder (R1)', () => {
  const openForm = async () => {
    const app = await open()
    await app.user.click(button(copy.advanced))
    return app
  }

  it('is closed at first, saves three paths with one button and says so', async () => {
    main.settings = settings({ root: OWN, notesDir: 'Notes' })
    const { user } = await open()
    expect(button(copy.advanced)).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(copy.foldersText)).toBeNull()
    await user.click(button(copy.advanced))
    expect(button(copy.advanced)).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(copy.foldersText)).toBeVisible()
    expect(field('notesDir')).toHaveValue('Notes')
    await user.type(field('dailyDir'), ' Reports/My Daily ')
    await user.clear(field('notesDir'))
    expect(row(copy.advanced)).toHaveTextContent('已保存的是：Notes')
    await user.click(button(copy.save))
    expect(saved()).toEqual([settings({ root: OWN, dailyDir: 'Reports/My Daily', notesDir: null })])
    expect(row(copy.advanced)).toHaveTextContent(settingStateCopy.saved)
    expect(field('dailyDir')).toHaveValue('Reports/My Daily')
    expect(row(copy.advanced)).not.toHaveTextContent('已保存的是')
  })

  it.each(['/absolute', '../outside', 'a//b', '~/x'])('refuses “%s” by itself', async (path) => {
    const { user } = await openForm()
    await user.type(field('weeklyDir'), path)
    await user.click(button(copy.save))
    expect(row(copy.advanced)).toHaveTextContent('请填写报告文件夹内的相对路径')
    expect(saved()).toEqual([])
    expect(field('weeklyDir')).toHaveValue(path)
    await user.type(field('weeklyDir'), 'x')
    expect(row(copy.advanced)).not.toHaveTextContent('请填写报告文件夹内的相对路径')
  })

  it('keeps the text while another tab is shown, and after a save with no answer', async () => {
    const { user } = await openForm()
    await user.type(field('dailyDir'), 'Daily')
    await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.appearance }))
    await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.reading }))
    expect(field('dailyDir')).toHaveValue('Daily')
    expect(field('dailyDir')).toBeVisible()
    lose(false)
    await user.click(button(copy.save))
    expect(row(copy.advanced)).toHaveTextContent(settingStateCopy.unknown)
    expect(field('dailyDir')).toHaveValue('Daily')
    expect(row(copy.advanced)).toHaveTextContent('已保存的是：自动')
    lose(true)
    await user.click(button(copy.save))
    expect(row(copy.advanced)).not.toHaveTextContent('已保存的是')
    expect(field('dailyDir')).toHaveValue('Daily')
    expect(saved()).toHaveLength(2)
  })
})
