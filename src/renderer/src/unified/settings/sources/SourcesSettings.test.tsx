// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SourceHealthDetails } from '../../../../../shared/api'
import { DISCOVER_SOURCE_IDS } from '../../../../../shared/discover'
import { SOURCE_GROUPS } from '../../../../../shared/sourceGroups'
import { sourceCatalogEntry } from '../../../../../shared/sourceIdentity'
import type { UiEnvironment } from '../../../../../shared/unifiedSettings'
import { settingsCopy, settingStateCopy } from '../../copy/settings'
import { sourceName } from '../../copy/sourceNames'
import { sourcesCopy as copy } from '../../copy/sources'
import { libraryCopy } from '../../copy/common'
import { FakeReader, flush } from '../../today/fakeReader.testSupport'
import { contentOf, FakeSources, renderSettings, sourceItem } from './sources.testSupport'
import { sourceSettingsOf } from './sourceSettings'
import { SourcesSettings } from './SourcesSettings'

let sources: FakeSources
beforeEach(() => {
  sources = new FakeSources()
})

async function open(environment: Partial<UiEnvironment> = {}, reader = new FakeReader()) {
  const view = renderSettings(<SourcesSettings />, sources.answers, { reader, environment })
  await act(flush)
  return { ...view, user: userEvent.setup() }
}
const rows = () => screen.queryAllByRole('listitem').filter((row) => row.className === 'tr-source')
const names = () => rows().map((row) => row.querySelector('.tr-source-name')!.textContent)
const row = (name: string) =>
  rows().find((one) => one.querySelector('.tr-source-name')!.textContent === name)!
const toggle = (name: string) => within(row(name)).getByRole('switch')
const opener = (name: string) => row(name).querySelector<HTMLElement>('.tr-source-name')!
const refreshOf = (name: string) =>
  within(row(name)).getByRole('button', { name: `${copy.refresh} ${name}` })
const answer = (send: () => void) =>
  act(async () => {
    send()
    await flush()
  })

describe('the list of the sources (S1)', () => {
  it('has the 22 sources of the catalog in their five groups', async () => {
    sources.stored = { ...sources.stored, sources: ['arxiv', 'github', 'folo:611'] }
    await open()
    const groups = screen.getAllByRole('region')
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual([
      ...['论文与文献', '代码与模型', '研究机构', '技术与社区', '商业与政策']
    ])
    expect(names()).toEqual(SOURCE_GROUPS.flatMap((group) => group.sources).map(sourceName))
    expect(new Set(SOURCE_GROUPS.flatMap((group) => group.sources))).toEqual(
      new Set(DISCOVER_SOURCE_IDS)
    )
    expect(rows()).toHaveLength(22)
    expect(within(groups[0]!).getByText('已启用 2 / 4')).toBeVisible()
    expect(within(groups[1]!).getByText('已启用 1 / 2')).toBeVisible()
    expect(toggle('arXiv')).toHaveAttribute('aria-checked', 'true')
    expect(toggle('OpenAI')).toHaveAttribute('aria-checked', 'false')
    expect(toggle('OpenAI')).toHaveAccessibleName('OpenAI，新检索默认使用')
  })

  it('says the state in words, where it is from, and no English of a service', async () => {
    sources.checked('arxiv', 'healthy')
    sources.checked('folo:611', 'partial', 'discover', '3 invalid entries were ignored')
    sources.checked('folo:444', 'failed', 'source', 'fetch failed')
    sources.checked('folo:792', 'no_results')
    sources.checked('folo:302', 'no_results', 'source')
    sources.checked('folo:182', 'refreshing', 'source')
    const { container } = await open()
    const status = (name: string) => opener(name)
    expect(status('arXiv')).toHaveAccessibleDescription(
      /^正常 · 最近一次检索，\d+月\d+日 \d\d:\d\d$/u
    )
    expect(status('国家哲学社会科学文献中心')).toHaveAccessibleDescription(
      /^部分失败：3 条内容不完整，没有采用 · 最近一次检索，/u
    )
    expect(status('National Bureau of Economic Research')).toHaveAccessibleDescription(
      /^失败：连接不上来源 · 单独刷新，/u
    )
    expect(status('MDPI')).toHaveAccessibleDescription(/^最近一次检索没有匹配，/u)
    expect(status('北京智源人工智能研究院')).toHaveAccessibleDescription(/^这个来源没有内容，/u)
    expect(status('OpenAI')).toHaveAccessibleDescription('正在刷新')
    expect(status('GitHub')).toHaveAccessibleDescription('尚未检查')
    expect(container).not.toHaveTextContent(/fetch|entries/u)
  })

  it('shows what the catalog says and what is stored, without the network', async () => {
    sources.contents['folo:64'] = contentOf('folo:64', [
      sourceItem('folo:64', 1, { publishedAt: '2025-11-03T09:00:00.000Z' }),
      sourceItem('folo:64', 2, {
        ...{ publishedAt: '2025-11-04T23:00:00.000Z', updatedAt: '2025-11-04T23:00:00.000Z' }
      })
    ])
    const { user } = await open()
    await user.click(opener('Hugging Face'))
    const [first, second] = within(row('Hugging Face')).getAllByRole('listitem')
    expect(first).toHaveTextContent('Title folo:64 1')
    expect(first).toHaveTextContent('Summary 1')
    expect(first).toHaveTextContent(/更新于 (?:\d+年)?\d+月\d+日/u)
    expect(second).toHaveTextContent('发布于 2025年11月4日')
    expect(within(first!).getByRole('link')).toHaveAttribute('href', 'https://example.org/1')
    const entry = sourceCatalogEntry('folo:64')!
    expect(within(row('Hugging Face')).getByRole('link', { name: entry.url })).toHaveAttribute(
      ...(['href', entry.url] as const)
    )
    for (const text of [entry.role, entry.priority, `${entry.reason}（${entry.origin}）`])
      expect(within(row('Hugging Face')).getByText(text)).toBeVisible()
    expect(row('Hugging Face')).toHaveTextContent(
      '研究方向模型压缩与边缘智能、智能体与行为、研究基础设施'
    )
    expect(sources.refresh.count).toBe(0)
    await user.click(opener('Hugging Face'))
    expect(within(row('Hugging Face')).queryAllByRole('listitem')).toEqual([])
  })

  it('gives a month no day, and arXiv has its last day of submissions', async () => {
    sources.contents['folo:611'] = contentOf('folo:611', [
      sourceItem('folo:611', 1, {
        ...{ summary: '某期刊 2025年10月', publishedAt: '2025-10-01T00:00:00.000Z' }
      })
    ])
    const day = { publishedAt: '2025-12-05T12:00:00.000Z', updatedAt: '2025-12-09T12:00:00.000Z' }
    sources.contents.arxiv = contentOf('arxiv', [sourceItem('arxiv', 1, day)], {
      windowStart: '2025-12-05T00:00:00.000Z'
    })
    const { user } = await open()
    await user.click(opener('国家哲学社会科学文献中心'))
    expect(row('国家哲学社会科学文献中心')).toHaveTextContent('发布于 2025年10月 ')
    await user.click(opener('arXiv'))
    expect(row('arXiv')).toHaveTextContent('最近一个投稿日：2025年12月5日')
    expect(row('arXiv')).toHaveTextContent('投稿于 2025年12月5日')
    expect(row('arXiv')).not.toHaveTextContent(copy.recent)
  })

  it('tells 200 items, nothing stored, only older content and a failed read apart', async () => {
    const many = Array.from({ length: 200 }, (_, index) => sourceItem('folo:77', index))
    sources.contents['folo:77'] = contentOf('folo:77', many)
    sources.contents['folo:208'] = contentOf('folo:208', [], {
      lastIndexedAt: '2025-01-01T00:00:00.000Z'
    })
    const { user } = await open()
    await user.click(opener('科学网'))
    expect(within(row('科学网')).getAllByRole('listitem')).toHaveLength(200)
    expect(row('科学网')).toHaveTextContent(copy.limited)
    await user.click(opener('量子位'))
    expect(row('量子位')).toHaveTextContent(copy.nothingRecent)
    await user.click(opener('OpenAI'))
    expect(row('OpenAI')).toHaveTextContent('还没有保存的内容')
    expect(row('OpenAI')).not.toHaveTextContent(copy.limited)
    const { auto } = sources.content
    sources.content.auto = () => Promise.reject(new Error('SQLITE_IOERR /Users/someone'))
    await user.click(opener('CNBC'))
    expect(row('CNBC')).toHaveTextContent(copy.contentUnread)
    expect(row('CNBC')).not.toHaveTextContent('SQLITE')
    sources.content.auto = auto
    await user.click(within(row('CNBC')).getByRole('button', { name: copy.retry }))
    expect(row('CNBC')).toHaveTextContent('还没有保存的内容')
  })

  it('keeps the list when the defaults or the states cannot be read', async () => {
    const [defaults, health] = [sources.read.auto, sources.health.auto]
    sources.read.auto = null
    sources.health.auto = null
    const { user } = await open()
    expect(screen.getByText(settingsCopy.loading)).toBeVisible()
    await answer(() => {
      sources.read.last.fail()
      sources.health.last.fail()
    })
    expect(rows()).toHaveLength(22)
    expect(screen.queryAllByRole('switch')).toEqual([])
    expect(screen.getByText(new RegExp(`${copy.defaultsUnread}${copy.healthUnread}`))).toBeVisible()
    sources.read.auto = defaults
    sources.health.auto = health
    await user.click(screen.getByRole('button', { name: copy.retry }))
    await waitFor(() => expect(screen.getAllByRole('switch')).toHaveLength(22))
    expect(screen.queryByText(new RegExp(copy.healthUnread))).toBeNull()
  })
})

describe('the filters (S3)', () => {
  const find = () => screen.getByRole('searchbox', { name: copy.find })
  const group = () => screen.getByRole('combobox', { name: copy.group })

  it.each([
    ['Huggingface', ['Hugging Face']],
    ['hugging face', ['Hugging Face']],
    ['研究机构', ['北京智源人工智能研究院', 'OpenAI']],
    [' 工作论文 ', ['National Bureau of Economic Research']]
  ])('finds “%s” by its name, group or description', async (text, found) => {
    const { user } = await open()
    await user.type(find(), text)
    expect(names()).toEqual(found)
  })

  it('shows only what all three agree on, and clears them together', async () => {
    sources.checked('arxiv', 'failed', 'discover', 'fetch failed')
    sources.checked('folo:77', 'partial', 'source', '1 invalid entries were ignored')
    sources.checked('folo:208', 'healthy')
    const { user } = await open()
    await user.click(screen.getByRole('button', { name: copy.onlyProblems }))
    expect(names()).toEqual(['arXiv', '科学网'])
    await user.selectOptions(group(), 'technology')
    expect(names()).toEqual(['科学网'])
    await user.type(find(), '量子位')
    expect(names()).toEqual([])
    expect(screen.getByText('没有符合的信息源')).toBeVisible()
    await user.click(screen.getByRole('button', { name: copy.onlyProblems }))
    expect(names()).toEqual(['量子位'])
    // The number is about the whole group, also while a part of it is shown.
    expect(screen.getByText('已启用 11 / 11')).toBeVisible()
    await user.clear(find())
    expect(names()).toHaveLength(11)
    await user.type(find(), 'nothing like this')
    await user.click(screen.getByRole('button', { name: copy.clearFilters }))
    expect(rows()).toHaveLength(22)
    expect(find()).toHaveValue('')
    expect(find()).toHaveFocus()
    expect(group()).toHaveValue('all')
  })
})

describe('the refresh of one source (S3)', () => {
  const openRow = async (name: string, environment: Partial<UiEnvironment> = {}) => {
    const view = await open(environment)
    await view.user.click(opener(name))
    return view
  }

  it('gets one source at a time and shows what it found', async () => {
    const { user } = await openRow('科学网')
    await user.click(opener('OpenAI'))
    await user.click(refreshOf('科学网'))
    expect(sources.refresh.calls.map(({ args }) => args)).toEqual(['folo:77'])
    expect(opener('科学网')).toHaveAccessibleDescription('正在刷新')
    expect(row('OpenAI')).toHaveTextContent('正在刷新 科学网，请稍候')
    await user.click(refreshOf('OpenAI'))
    await user.click(refreshOf('科学网'))
    expect(sources.refresh.count).toBe(1)
    sources.checked('folo:77', 'healthy', 'source')
    await answer(() =>
      sources.refresh.last.reply(
        contentOf('folo:77', [sourceItem('folo:77', 5)], { status: 'fetched', returnedCount: 1 })
      )
    )
    expect(row('科学网')).toHaveTextContent('Title folo:77 5')
    expect(opener('科学网')).toHaveAccessibleDescription(/^正常 · 单独刷新，/u)
    expect(refreshOf('OpenAI')).not.toHaveAttribute('aria-disabled')
  })

  it('keeps the last content after a failure, and says so', async () => {
    sources.contents['folo:77'] = contentOf('folo:77', [sourceItem('folo:77', 1)])
    const { user, container } = await openRow('科学网')
    await user.click(refreshOf('科学网'))
    sources.checked('folo:77', 'failed', 'source', 'The operation was aborted due to timeout')
    await answer(() => sources.refresh.last.fail())
    expect(row('科学网')).toHaveTextContent('刷新失败，下面是上次的内容')
    expect(row('科学网')).toHaveTextContent('Title folo:77 1')
    expect(opener('科学网')).toHaveAccessibleDescription(/^失败：来源没有及时回复 · 单独刷新，/u)
    expect(container).not.toHaveTextContent(/SQLITE|aborted/u)
    // Nothing is below it.
    await user.click(opener('OpenAI'))
    await user.click(refreshOf('OpenAI'))
    await answer(() => sources.refresh.last.fail())
    expect(row('OpenAI')).toHaveTextContent('刷新失败还没有保存的内容')
  })

  it('tells a partial refresh and one without a result apart', async () => {
    const { user } = await openRow('科学网')
    await user.click(refreshOf('科学网'))
    sources.checked('folo:77', 'partial', 'source', '2 entries omitted. A reason')
    await answer(() =>
      sources.refresh.last.reply(
        contentOf('folo:77', [sourceItem('folo:77', 1)], { status: 'partial', rejectedCount: 2 })
      )
    )
    expect(row('科学网')).toHaveTextContent(copy.refreshPartial)
    expect(opener('科学网')).toHaveAccessibleDescription(/^部分失败：2 条内容不完整，没有采用/u)
    await user.click(opener('OpenAI'))
    await user.click(refreshOf('OpenAI'))
    sources.checked('folo:182', 'no_results', 'source')
    await answer(() =>
      sources.refresh.last.reply(contentOf('folo:182', [], { status: 'no_results' }))
    )
    expect(opener('OpenAI')).toHaveAccessibleDescription(/^这个来源没有内容，/u)
    expect(row('OpenAI')).toHaveTextContent('还没有保存的内容')
  })

  it('goes on while another page is shown, and the user finds its result', async () => {
    const { user, rerender } = await openRow('科学网')
    await user.click(refreshOf('科学网'))
    rerender(<p>another page</p>)
    await answer(() => sources.refresh.last.reply(contentOf('folo:77', [sourceItem('folo:77', 1)])))
    sources.contents['folo:77'] = contentOf('folo:77', [sourceItem('folo:77', 1)])
    rerender(<SourcesSettings />)
    await act(flush)
    await user.click(opener('科学网'))
    expect(row('科学网')).toHaveTextContent('Title folo:77 1')
    await user.click(refreshOf('科学网'))
    rerender(<p>another page</p>)
    await answer(() => sources.refresh.last.fail())
    rerender(<SourcesSettings />)
    await user.click(opener('科学网'))
    expect(row('科学网')).toHaveTextContent(copy.refreshFailed)
  })

  it('looks for the local items of the papers again', async () => {
    const { user, services } = await openRow('科学网')
    act(() => services.localPapers.request('2601.00001'))
    await act(flush)
    expect(services.localPapers.getSnapshot().size).toBe(1)
    await user.click(refreshOf('科学网'))
    await answer(() => sources.refresh.last.reply(contentOf('folo:77')))
    expect(services.localPapers.getSnapshot().size).toBe(0)
  })

  it.each([
    ['GitHub', {}, 'GitHub 需要关键词，请在“发现”中检索'],
    ['科学网', { mode: 'trial', canRefreshSources: false }, '试用中不提供'],
    ['科学网', { canRefreshSources: false }, copy.noRefresh.unavailable]
  ] as const)('is off for %s with %o', async (name, environment, reason) => {
    const { user } = await openRow(name, environment)
    expect(row(name)).toHaveTextContent(reason)
    expect(refreshOf(name)).toHaveAttribute('aria-disabled', 'true')
    await user.click(refreshOf(name))
    expect(sources.refresh.count).toBe(0)
  })

  it('is off while the library cannot be used', async () => {
    const reader = new FakeReader()
    reader.library.fail('newer')
    const { user } = await open({}, reader)
    await user.click(opener('科学网'))
    expect(row('科学网')).toHaveTextContent(libraryCopy.notReady)
    await user.click(refreshOf('科学网'))
    expect(sources.refresh.count).toBe(0)
  })
})

describe('the default sources (S2, S4)', () => {
  const chosen = (services: Awaited<ReturnType<typeof open>>['services']) =>
    services.discover.getSnapshot().sources

  it('changes only the default, and the next search of the user has it', async () => {
    const { user, services } = await open()
    act(() => void services.discover.start())
    await act(flush)
    await user.click(toggle('OpenAI'))
    expect(sources.save.calls.map(({ args }) => args)).toEqual([
      DISCOVER_SOURCE_IDS.filter((source) => source !== 'folo:182')
    ])
    expect(toggle('OpenAI')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText('已启用 1 / 2')).toBeVisible()
    expect(chosen(services).selected).toHaveLength(21)
    expect(chosen(services).defaults).toHaveLength(21)
    // Nothing else is written, refreshed or read.
    expect(sources.refresh.count + sources.content.count).toBe(0)
    expect(sources.health.count).toBe(1)
  })

  it('keeps what the user chose for this search', async () => {
    const { user, services } = await open()
    act(() => void services.discover.start())
    await act(flush)
    act(() => services.discover.toggleSource('github'))
    await user.click(toggle('OpenAI'))
    expect(chosen(services).selected).toEqual(
      DISCOVER_SOURCE_IDS.filter((source) => source !== 'github')
    )
    expect(chosen(services).defaults).not.toContain('folo:182')
  })

  it('stops all switches during a save, and two sources one after the other are both off', async () => {
    sources.save.auto = null
    const { user } = await open()
    await user.click(toggle('OpenAI'))
    expect(row('OpenAI')).toHaveTextContent(settingStateCopy.saving)
    expect(toggle('OpenAI')).toHaveAttribute('aria-checked', 'true')
    expect(toggle('OpenAI')).toHaveFocus()
    for (const one of screen.getAllByRole('switch'))
      expect(one).toHaveAttribute('aria-disabled', 'true')
    await user.click(toggle('CNBC'))
    expect(sources.save.count).toBe(1)
    await answer(() => sources.save.last.reply(sources.store(sources.save.last.args)))
    await user.click(toggle('CNBC'))
    await answer(() => sources.save.last.reply(sources.store(sources.save.last.args)))
    expect(toggle('OpenAI')).toHaveAttribute('aria-checked', 'false')
    expect(toggle('CNBC')).toHaveAttribute('aria-checked', 'false')
    expect(sources.stored.sources).toHaveLength(20)
  })

  it('does not turn the last source off', async () => {
    sources.stored = { ...sources.stored, sources: ['arxiv'] }
    const { user } = await open()
    await user.click(toggle('arXiv'))
    expect(row('arXiv')).toHaveTextContent('至少保留一个信息源')
    expect(toggle('arXiv')).toHaveAttribute('aria-checked', 'true')
    expect(sources.save.count).toBe(0)
    await user.click(toggle('GitHub'))
    expect(row('arXiv')).not.toHaveTextContent('至少保留一个信息源')
    await user.click(toggle('arXiv'))
    expect(sources.stored.sources).toEqual(['github'])
  })

  it('names saved sources that are gone until the next save', async () => {
    sources.stored = { ...sources.stored, unavailable: ['folo:1', 'folo:2'] }
    const { user } = await open()
    expect(screen.getByText('有 2 个保存的来源已不再提供')).toBeVisible()
    await user.click(toggle('CNBC'))
    expect(screen.queryByText(/已不再提供/u)).toBeNull()
  })

  it('ignores an older read that comes after a save', async () => {
    const { user, rerender } = await open()
    const old = sources.stored
    rerender(<p>another page</p>)
    sources.read.auto = null
    rerender(<SourcesSettings />)
    await user.click(toggle('OpenAI'))
    await answer(() => sources.read.last.reply(old))
    expect(toggle('OpenAI')).toHaveAttribute('aria-checked', 'false')
    expect(toggle('CNBC')).not.toHaveAttribute('aria-disabled')
  })

  it('shows the states of the newest read, also when an older one ends later', async () => {
    sources.checked('arxiv', 'failed', 'source', 'fetch failed')
    sources.health.auto = null
    const { rerender } = await open()
    const first = sources.health.last
    rerender(<p>another page</p>)
    rerender(<SourcesSettings />)
    const second = sources.health.last
    expect(second).not.toBe(first)
    const old = { ...sources.results } as SourceHealthDetails
    sources.checked('arxiv', 'healthy')
    await answer(() => second.reply({ ...sources.results } as SourceHealthDetails))
    expect(opener('arXiv')).toHaveAccessibleDescription(/^正常/u)
    await answer(() => first.reply(old))
    expect(opener('arXiv')).toHaveAccessibleDescription(/^正常/u)
  })

  it('reads again when it is not known whether it was saved', async () => {
    const { user, services } = await open()
    act(() => void services.discover.start())
    await act(flush)
    // The reply is lost after the main process stored it.
    sources.save.auto = (next) => {
      sources.store(next)
      throw new Error('SQLITE_IOERR /Users/someone')
    }
    await user.click(toggle('OpenAI'))
    expect(row('OpenAI')).toHaveTextContent(settingStateCopy.unknown)
    expect(toggle('OpenAI')).toHaveAttribute('aria-checked', 'false')
    expect(chosen(services).selected).toHaveLength(21)
    expect(sources.save.count).toBe(1)
  })

  it('stays off while the stored value cannot be read, until it was read', async () => {
    const { user, rerender } = await open()
    const read = sources.read.auto
    sources.save.auto = () => Promise.reject(new Error('lost'))
    sources.read.auto = () => Promise.reject(new Error('lost'))
    await user.click(toggle('OpenAI'))
    expect(row('OpenAI')).toHaveTextContent(settingStateCopy.unread)
    expect(toggle('CNBC')).toHaveAttribute('aria-disabled', 'true')
    rerender(<p>another page</p>)
    rerender(<SourcesSettings />)
    await act(flush)
    expect(toggle('CNBC')).toHaveAttribute('aria-disabled', 'true')
    sources.read.auto = read
    await user.click(screen.getAllByRole('button', { name: copy.retry })[0]!)
    await waitFor(() => expect(toggle('CNBC')).not.toHaveAttribute('aria-disabled'))
    expect(row('OpenAI')).toHaveTextContent(settingStateCopy.unknown)
  })
})

describe('only the sources with a problem, while one of them is refreshed (B2)', () => {
  async function begin() {
    sources.checked('arxiv', 'failed')
    sources.checked('folo:611', 'failed')
    sources.contents.arxiv = contentOf('arxiv', [sourceItem('arxiv', 1)])
    const view = await open()
    const chip = screen.getByRole('button', { name: copy.onlyProblems })
    await view.user.click(chip)
    await view.user.click(opener('arXiv'))
    const refresh = refreshOf('arXiv')
    refresh.focus()
    await view.user.keyboard('{Enter}')
    expect(sources.refresh.count).toBe(1)
    return { ...view, chip, refresh }
  }

  it('keeps the row by its last result, and says that it is refreshed', async () => {
    // Another read of the state meanwhile knows the running refresh, too.
    const { refresh, services } = await begin()
    sources.checked('arxiv', 'refreshing', 'source')
    await act(async () => {
      sourceSettingsOf(services).read()
      await flush()
    })
    expect(names()).toEqual(['arXiv', '国家哲学社会科学文献中心'])
    expect(opener('arXiv')).toHaveAccessibleDescription(copy.refreshing)
    expect(refresh).toHaveFocus()
  })

  it('stays open after a failure, with the reason and the last content', async () => {
    const { refresh } = await begin()
    await answer(() => sources.refresh.last.fail())
    expect(opener('arXiv')).toHaveAttribute('aria-expanded', 'true')
    expect(row('arXiv')).toHaveTextContent(copy.refreshFailed)
    expect(row('arXiv')).toHaveTextContent('Title arxiv 1')
    expect(refresh).toHaveFocus()
  })

  it('moves the focus to the filter when a success takes the row away', async () => {
    const { chip } = await begin()
    sources.checked('arxiv', 'healthy', 'source')
    await answer(() => sources.refresh.last.reply(contentOf('arxiv')))
    expect(names()).toEqual(['国家哲学社会科学文献中心'])
    expect(chip).toHaveFocus()
  })

  it('leaves the focus alone when it is somewhere else', async () => {
    const { user } = await begin()
    const field = screen.getByRole('searchbox', { name: copy.find })
    await user.click(field)
    sources.checked('arxiv', 'healthy', 'source')
    await answer(() => sources.refresh.last.reply(contentOf('arxiv')))
    expect(names()).toHaveLength(1)
    expect(field).toHaveFocus()
  })
})

it('says why all switches are off when the source of the write is not in the list (B3)', async () => {
  const { user } = await open()
  sources.save.auto = null
  await user.click(toggle('arXiv'))
  await answer(() => {
    sources.read.auto = () => Promise.reject(new Error('EIO'))
    sources.save.last.fail()
  })
  expect(screen.getAllByText(settingStateCopy.unread)).toHaveLength(1)
  await user.type(screen.getByRole('searchbox', { name: copy.find }), 'OpenAI')
  expect(names()).toEqual(['OpenAI'])
  expect(toggle('OpenAI')).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getAllByText(settingStateCopy.unread)).toHaveLength(1)
})
