// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type {
  LlmWikiBatchStatusRequest,
  LlmWikiBatchStatusResponse
} from '../../../../../shared/llmWikiLibrary'
import type { LlmWikiFolderChoice } from '../../../../../shared/llmWikiSettings'
import type {
  Failed,
  NotSaved,
  UiEnvironment,
  Unknown,
  WikiDiagnostics,
  WikiState
} from '../../../../../shared/unifiedSettings'
import { fakeApi, renderWithServices } from '../../app/services.testSupport'
import { fakeUnified } from '../../app/unified.testSupport'
import { connectionsCopy as copy, MCP_TOOLS } from '../../copy/connections'
import { settingStateCopy, SETTINGS_TAB_NAMES } from '../../copy/settings'
import { PAGE_NAMES } from '../../copy/common'
import { FakeMethod, FakeReader, flush } from '../../today/fakeReader.testSupport'
import {
  config,
  edition,
  FIRST,
  OTHER_SCOPE,
  report,
  SCOPE,
  settings
} from '../../today/today.testSupport'
import { renderApp } from '../../unifiedApp.testSupport'
import { wikiStatus as recorded } from '../../wiki/wiki.testSupport'
import { ConnectionsSettings } from './ConnectionsSettings'

const OLD = '/synthetic/old'
const NEW = '/synthetic/new'
const DEFAULT = '/synthetic/default'

function diagnostics(change: Partial<WikiDiagnostics> = {}): WikiDiagnostics {
  const ok = (id: string) => ({
    ...{ id, label: 'English label', status: 'ok' as const },
    ...{ detail: 'English detail', remediation: null }
  })
  return {
    ...{ resolvedPath: OLD, origin: 'custom', customPath: OLD, defaultPath: DEFAULT },
    ...{ envOverridePath: null, status: 'ready', checkedAt: '2026-12-30T08:00:00.000Z' },
    checks: [ok('vault-root'), ok('required-files'), ok('paper-directories')],
    ...change
  }
}
const checked = (change: Partial<WikiDiagnostics> = {}): WikiState => ({
  ...{ status: 'checked', diagnostics: diagnostics(change) }
})
const problem = (id: string, status: 'warning' | 'error' = 'error') => ({
  ...{ id, label: 'English label', status, detail: 'English detail', remediation: 'English' }
})

let reader: FakeReader
/** The stored folder; null is the default one. */
let stored: string | null
let getWiki: FakeMethod<void, WikiState | Failed>
let saveWiki: FakeMethod<string | null, WikiState | NotSaved | Unknown>
let chooseWiki: FakeMethod<void, LlmWikiFolderChoice>
const current = () =>
  stored === null
    ? checked({ resolvedPath: DEFAULT, origin: 'default', customPath: null })
    : checked({ resolvedPath: stored, customPath: stored })
beforeEach(() => {
  stored = OLD
  reader = new FakeReader()
  getWiki = new FakeMethod<void, WikiState | Failed>(current)
  saveWiki = new FakeMethod<string | null, WikiState | NotSaved | Unknown>((path) => {
    stored = path
    return current()
  })
  chooseWiki = new FakeMethod<void, LlmWikiFolderChoice>(() => ({ canceled: false, path: NEW }))
})

async function open(environment: Partial<UiEnvironment> = {}) {
  const unified = fakeUnified(environment, {
    ...{ getWiki: () => getWiki.invoke(), saveWikiPath: saveWiki.invoke }
  })
  const app = renderApp(reader, {
    unified: unified.api,
    chooseLlmWikiVaultFolder: () => chooseWiki.invoke()
  })
  await act(flush)
  await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.settings }))
  await app.user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.connections }))
  await act(flush)
  return app
}
const row = (name: string) =>
  screen.getByRole('heading', { level: 2, name }).closest<HTMLElement>('.tr-setting')!
const wiki = () => row(copy.wiki)
const button = (name: string) => screen.getByRole('button', { name })

describe('the folder of the wiki (N1)', () => {
  it.each([
    ['ready', checked(), `${OLD}可用 · 来自自己选择的文件夹 · 检查于 12月30日`],
    [
      'incomplete',
      checked({
        ...{ status: 'incomplete', origin: 'default', customPath: null, resolvedPath: DEFAULT },
        checks: [problem('required-files'), problem('paper-directories')]
      }),
      `${DEFAULT}不完整 · 来自默认位置`
    ],
    [
      'unavailable',
      checked({ status: 'unavailable', checks: [problem('vault-root')] }),
      '不可用 · 来自自己选择的文件夹'
    ],
    ['unselected', { status: 'unselected' }, '还没有选择知识库'],
    ['unchecked', { status: 'unchecked', path: OLD }, `${OLD}已保存，还没有检查`]
  ] as const)('says “%s” in Chinese, with what can be done', async (_name, state, text) => {
    getWiki.auto = () => state
    await open()
    expect(wiki()).toHaveTextContent(text)
    expect(wiki()).not.toHaveTextContent('English')
    const problems = state.status === 'checked' ? state.diagnostics.checks : []
    const failed = problems.filter(({ status }) => status !== 'ok').length
    expect(within(wiki()).queryAllByText(/^处理办法：/u)).toHaveLength(failed)
  })

  it('gives the environment the priority, and says why the choice is off', async () => {
    getWiki.auto = () =>
      checked({
        ...{ resolvedPath: '/synthetic/env', envOverridePath: '/synthetic/env', origin: 'env' },
        checks: [problem('env-override', 'warning')]
      })
    await open()
    expect(wiki()).toHaveTextContent('/synthetic/env可用 · 来自环境变量 THERSS_LLM_WIKI_PATH')
    expect(wiki()).toHaveTextContent('删除这个变量并重新启动 TheRSS 后，才能在这里更改。')
    expect(button(copy.choose)).toBeDisabled()
    expect(button(copy.restore)).toBeDisabled()
    expect(button(copy.recheck)).toBeEnabled()
  })

  it('takes a chosen folder and goes back to the default one', async () => {
    const { user } = await open()
    await user.click(button(copy.choose))
    expect(wiki()).toHaveTextContent(`${NEW}可用`)
    await user.click(button(copy.restore))
    expect(saveWiki.calls.map(({ args }) => args)).toEqual([NEW, null])
    expect(wiki()).toHaveTextContent(`${DEFAULT}可用 · 来自默认位置`)
    expect(button(copy.restore)).toBeDisabled()
    chooseWiki.auto = () => ({ canceled: true, path: null })
    await user.click(button(copy.choose))
    chooseWiki.auto = () => Promise.reject(new Error('no window'))
    await user.click(button(copy.choose))
    expect(wiki()).toHaveTextContent(settingStateCopy.notSaved)
    expect(saveWiki.count).toBe(2)
  })

  it('tells a failed check, a refused write and a lost reply apart', async () => {
    const { user } = await open()
    saveWiki.auto = (path) => {
      stored = path
      return { status: 'unchecked', path }
    }
    await user.click(button(copy.choose))
    expect(wiki()).toHaveTextContent(`${NEW}已保存，还没有检查`)
    expect(wiki()).not.toHaveTextContent('不能确认')
    await user.click(button(copy.recheck))
    expect(wiki()).toHaveTextContent(`${NEW}可用`)

    saveWiki.auto = () => ({ status: 'not-saved' })
    await user.click(button(copy.restore))
    expect(wiki()).toHaveTextContent(settingStateCopy.notSaved)
    expect(wiki()).toHaveTextContent(NEW)

    // The folder was stored, but the reply was lost.
    saveWiki.auto = (path) => {
      stored = path
      return Promise.reject(new Error('EPIPE /Users/someone'))
    }
    await user.click(button(copy.restore))
    expect(wiki()).toHaveTextContent('不能确认是否已保存。')
    expect(wiki()).toHaveTextContent(`${DEFAULT}可用`)
    expect(wiki()).not.toHaveTextContent('EPIPE')
  })

  it('stays off when the stored folder cannot be read either', async () => {
    const { user } = await open()
    saveWiki.auto = () => ({ status: 'unknown' })
    getWiki.auto = () => ({ status: 'failed' })
    await user.click(button(copy.choose))
    expect(wiki()).toHaveTextContent(settingStateCopy.unread)
    await user.click(button(copy.restore))
    expect(saveWiki.count).toBe(1)
    getWiki.auto = current
    await user.click(within(wiki()).getAllByRole('button', { name: copy.retry })[0]!)
    expect(wiki()).toHaveTextContent(settingStateCopy.unknown)
    await user.click(button(copy.restore))
    expect(saveWiki.count).toBe(2)
  })

  it('ignores an older read that comes after a save', async () => {
    getWiki.auto = null
    const { user } = await open()
    await act(async () => {
      getWiki.last.reply(current())
      await flush()
    })
    const old = current()
    await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.appearance }))
    await user.click(screen.getByRole('tab', { name: SETTINGS_TAB_NAMES.connections }))
    await user.click(button(copy.choose))
    await act(async () => {
      getWiki.last.reply(old)
      await flush()
    })
    expect(wiki()).toHaveTextContent(NEW)
  })

  it('has “clear the choice” in the test package, which has no default folder', async () => {
    getWiki.auto = () => (stored === null ? { status: 'unselected' } : current())
    saveWiki.auto = (path) => {
      stored = path
      return path === null ? { status: 'unselected' } : current()
    }
    const { user } = await open({ mode: 'test-package', canWriteWiki: false })
    expect(screen.queryByRole('button', { name: copy.restore })).toBeNull()
    await user.click(button('清除选择'))
    expect(wiki()).toHaveTextContent('还没有选择知识库')
    expect(button('清除选择')).toBeDisabled()
  })
})

describe('what depends on the folder of the wiki (N1)', () => {
  it('scans the places of all known papers again after a save', async () => {
    const unified = fakeUnified(
      {},
      { getWiki: () => getWiki.invoke(), saveWikiPath: saveWiki.invoke }
    )
    const statuses = new FakeMethod<LlmWikiBatchStatusRequest, LlmWikiBatchStatusResponse>(
      ({ arxivIds }) => ({
        checkedAt: '2026-12-30T08:00:00.000Z',
        statuses: Object.fromEntries(arxivIds.map((id) => [id, recorded({ arxivId: id })]))
      })
    )
    const { services } = renderWithServices(
      <ConnectionsSettings />,
      fakeApi(reader, {
        unified: unified.api,
        chooseLlmWikiVaultFolder: () => chooseWiki.invoke(),
        getLlmWikiStatuses: statuses.invoke
      })
    )
    await act(async () => {
      services.wikiStatus.request([FIRST])
      await flush()
    })
    const user = userEvent.setup()
    await user.click(button(copy.choose))
    expect(statuses.calls.map(({ args }) => args)).toEqual([
      { arxivIds: [FIRST] },
      { arxivIds: [FIRST], refresh: true }
    ])
    // A lost reply says nothing about what was stored, so the papers are scanned again, too.
    saveWiki.auto = () => ({ status: 'unknown' })
    await user.click(button(copy.restore))
    expect(statuses.count).toBe(3)
  })

  it('reads the reports again, and today follows', async () => {
    const scope = () => (stored === OLD ? SCOPE : OTHER_SCOPE)
    reader.config.auto = () =>
      config({
        ...{ settings: settings({ root: null }), origin: 'wiki-custom', effectiveRoot: stored },
        sourceScope: scope()
      })
    reader.report.auto = ({ kind }) => report(edition({ kind }), { sourceScope: scope() })
    const { user } = await open()
    const [configs, reports] = [reader.config.count, reader.report.count]
    await user.click(button(copy.choose))
    await act(flush)
    expect(reader.config.count).toBeGreaterThan(configs)
    expect(reader.report.count).toBeGreaterThan(reports)
    await user.click(screen.getByRole('button', { name: /^今日/u }))
    expect(screen.getByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') })).toBeVisible()
  })
})

describe('the reports after the reply to a new folder was lost', () => {
  const OTHER = '/synthetic/another'
  it.each([
    ['go over to the chosen folder', NEW, 'edition'],
    ['stay stopped when it is another folder by now', OTHER, 'failed']
  ] as const)('%s', async (_name, later, phase) => {
    reader.config.auto = () =>
      config({
        ...{ settings: settings({ root: null }), origin: 'wiki-custom', effectiveRoot: stored },
        sourceScope: stored === OLD ? SCOPE : OTHER_SCOPE
      })
    reader.report.auto = ({ kind }) =>
      report(edition({ kind }), { sourceScope: stored === OLD ? SCOPE : OTHER_SCOPE })
    const { user } = await open()
    // Both pages have read their reports before.
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.weekly }))
    await act(flush)
    await user.click(screen.getByRole('button', { name: PAGE_NAMES.settings }))
    saveWiki.auto = (path) => {
      stored = path
      // The wiki has the chosen folder when it is read again, and then somebody changes it.
      getWiki.auto = () => {
        const answer = current()
        stored = later
        return answer
      }
      return { status: 'unknown' }
    }
    await user.click(button(copy.choose))
    await act(flush)
    expect(wiki()).toHaveTextContent(settingStateCopy.unknown)
    for (const name of [/^今日/u, /^周报/u]) {
      await user.click(screen.getByRole('button', { name }))
      expect(
        screen.queryAllByRole('button', { name: new RegExp(`^Paper ${FIRST}`, 'u') })
      ).toHaveLength(phase === 'edition' ? 1 : 0)
      expect(screen.queryAllByRole('heading', { name: /来源已改变$/u })).toHaveLength(
        phase === 'edition' ? 0 : 1
      )
    }
    expect(saveWiki.count).toBe(1)
  })
})

describe('Obsidian and the other tools (N1)', () => {
  it('switches only the jump from the reports', async () => {
    const { user } = await open()
    const flip = () => screen.getByRole('switch', { name: copy.obsidian })
    expect(row(copy.obsidian)).toHaveTextContent('已收录论文的笔记不受这个开关影响')
    expect(flip()).toHaveAttribute('aria-checked', 'false')
    await user.click(flip())
    expect(reader.save.calls.map(({ args }) => args)).toEqual([settings({ obsidian: true })])
    expect(flip()).toHaveAttribute('aria-checked', 'true')
    reader.save.auto = () => Promise.reject(new Error('EIO'))
    await user.click(flip())
    expect(row(copy.obsidian)).toHaveTextContent(settingStateCopy.unknown)
  })

  it('explains the query of other tools, without a switch', async () => {
    await open()
    const tools = within(row(copy.mcp)).getAllByRole('listitem')
    expect(tools.map(({ textContent }) => textContent)).toEqual(MCP_TOOLS)
    for (const text of copy.mcpFacts) expect(row(copy.mcp)).toHaveTextContent(text)
    expect(within(row(copy.mcp)).queryByRole('switch')).toBeNull()
  })

  it('offers to read the switch again', async () => {
    reader.config.auto = () => Promise.reject(new Error('EIO'))
    const { user } = await open()
    expect(screen.queryByRole('switch', { name: copy.obsidian })).toBeNull()
    reader.config.auto = () => config()
    await user.click(within(row(copy.obsidian)).getByRole('button', { name: copy.retry }))
    expect(screen.getByRole('switch', { name: copy.obsidian })).toBeVisible()
  })
})
