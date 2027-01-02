// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PaperInfoResult, WorkVersion } from '../../../../shared/library'
import type { LocalAgentStatus } from '../../../../shared/models'
import { arxivKey, itemKey } from '../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { detailCopy } from '../copy/detail'
import { itemCopy, readerCopy } from '../copy/common'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { FakeAnalyses, keyOf, versionOf } from './analysis/analysis.testSupport'
import { holdEnter } from './notes/press.testSupport'
import { WorkPane, type WorkPaneProps } from './WorkPane'

const copy = detailCopy.info
const analysis = detailCopy.analysis
const NUMBER = '2602.09002'
const KEY = arxivKey(NUMBER)
const FETCHED = versionOf(`arxiv:${NUMBER}v1`, { title: 'Looked-up title', authors: ['B. Author'] })
const LONG_AGO = '2026-12-01T00:00:00.000Z'
const NEW_ANALYSIS = keyOf(FETCHED.itemId)

let reader: FakeReader
let fake: FakeAnalyses
afterEach(() => void vi.useRealTimers())
beforeEach(() => {
  // The main process and the page have one clock, and it says when the version was stored.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(FETCHED.obtainedAt) })
  reader = new FakeReader()
  fake = new FakeAnalyses()
  Element.prototype.scrollIntoView = vi.fn()
  // Saved in the old Reader, which kept only the number.
  reader.library.put(KEY, { marks: { saved: true }, projectIds: [] })
  reader.library.info.auto = null
})

/** The main process stores the version before it answers. */
const store = (versions: readonly WorkVersion[] = [FETCHED]) =>
  reader.library.put(KEY, {
    versions: [...versions],
    entry: { title: { text: versions[0]!.title, from: 'item' } }
  })
async function show(props: Partial<WorkPaneProps> = {}) {
  const api = fakeApi(reader, {
    ...fake.api,
    getLocalAgentStatuses: () =>
      Promise.resolve([{ runner: 'claude', label: 'claude', available: true } as LocalAgentStatus])
  })
  const view = renderWithServices(
    <WorkPane workKey={KEY} entry={null} onClose={vi.fn()} {...props} />,
    api
  )
  await act(flush)
  return { ...view, user: userEvent.setup() }
}
const info = () => reader.library.info
const title = () => screen.getByRole('heading', { level: 1 })
const button = (name: string) => screen.getByRole('button', { name })
const pane = () => screen.getByRole('region', { name: readerCopy.paperRegion })
const panel = () => screen.getByRole('tabpanel')
async function answer(value: PaperInfoResult) {
  await act(async () => {
    info().last.reply(reader.library.reply(value))
    await flush()
    await flush()
  })
}

describe('W13: a paper without an abstract', () => {
  it('W13-ok: arXiv is asked after a click only, once, and the title and the text stay', async () => {
    const { user, services } = await show()
    expect(title()).toHaveTextContent(itemCopy.unknownTitle)
    expect(info().count).toBe(0)
    await user.click(button(copy.get))
    expect(info().calls.map(({ args }) => args)).toEqual([KEY])
    expect(pane()).toHaveTextContent(copy.asking)
    expect(button(copy.get)).toHaveAttribute('aria-disabled', 'true')
    await user.click(button(copy.get))
    expect(info().count).toBe(1)
    store()
    await answer('done')
    expect(title()).toHaveTextContent('Looked-up title')
    expect(pane()).toHaveTextContent('B. Author')
    expect(pane()).toHaveTextContent(FETCHED.summary!)
    expect(pane()).toHaveTextContent('取得于 12月28日 14:05')
    // Nobody marked it, except that it was opened, and the lists are read again.
    expect(
      reader.library.changes().filter((change) => 'by' in change && change.by === 'user')
    ).toEqual([])
    expect(services.library.getSnapshot().relist).toBeGreaterThan(0)
    expect(services.shell.getSnapshot().message).toBeNull()
  })

  it('W13-ok: in the tab “analysis” only the start names the reason, and nothing starts by itself', async () => {
    const { user } = await show({ initialTab: 'analysis' })
    expect(pane()).not.toHaveTextContent(analysis.noSummary)
    await user.click(button(analysis.start))
    expect(pane()).toHaveTextContent(
      '这篇论文没有保存摘要，不能分析。可以向 arXiv 查询这一个编号。'
    )
    expect(info().count).toBe(0)
    await user.click(button(copy.get))
    store()
    await answer('done')
    expect(panel()).toHaveTextContent('Looked-up title')
    expect(panel()).toHaveTextContent('B. Author')
    expect(panel()).toHaveTextContent(FETCHED.summary!)
    expect(panel()).toHaveTextContent('来自 arXiv，取得于 12月28日 14:05')
    expect(button(analysis.start)).toHaveAttribute('aria-disabled', 'false')
    expect(fake.fromItem.count + fake.fromSession.count).toBe(0)
    // The first analysis takes the place of what arXiv said.
    reader.library.put(KEY, { versions: [FETCHED] })
    fake.feed(reader.library)
    await user.click(button(analysis.start))
    await act(flush)
    expect(fake.fromItem.last.args).toEqual([FETCHED.itemId, 'claude'])
    expect(NEW_ANALYSIS).toBe(KEY)
    expect(panel()).not.toHaveTextContent('来自 arXiv')
    expect(panel()).toHaveTextContent('论文初步评估 · v1 · ')
  })

  it.each([
    ['missing', 'arXiv 没有返回这个编号的论文。'],
    ['limited', 'arXiv 暂时拒绝了请求。请稍后再试。'],
    ['failed', '没有从 arXiv 取得这篇论文的信息。可以稍后重试。']
  ] as const)(
    'W13-fail: “%s” has its reason and is asked again only by the user',
    async (result, text) => {
      const { user } = await show()
      await user.click(button(copy.get))
      await answer(result)
      expect(pane()).toHaveTextContent(text)
      expect(title()).toHaveTextContent(itemCopy.unknownTitle)
      expect(info().count).toBe(1)
      await user.click(button(copy.retry))
      expect(info().count).toBe(2)
      expect(pane()).not.toHaveTextContent(text)
      store()
      await answer('done')
      expect(title()).toHaveTextContent('Looked-up title')
    }
  )

  it('W13-fail: “kept” says that the record did not change and leads to the original', async () => {
    store([{ ...FETCHED, summary: null }])
    const { user } = await show({ initialTab: 'analysis' })
    await user.click(button(analysis.start))
    await user.click(button(copy.get))
    await answer('kept')
    expect(panel()).toHaveTextContent('本机已有这篇论文的记录，但没有保存摘要。原记录没有改变。')
    expect(panel().querySelector('a')).toHaveAttribute('href', `https://arxiv.org/abs/${NUMBER}`)
    expect(screen.queryByRole('button', { name: copy.retry })).toBeNull()
  })

  it('W13-lost: without a receipt the library decides, and nothing is sent again', async () => {
    const { user } = await show()
    await user.click(button(copy.get))
    store()
    await act(async () => {
      info().last.fail()
      await flush()
      await flush()
    })
    expect(title()).toHaveTextContent('Looked-up title')
    expect(info().count).toBe(1)
  })

  it('W13-lost: nothing came, so the user can try again', async () => {
    const { user } = await show()
    await user.click(button(copy.get))
    await act(async () => {
      info().last.fail()
      await flush()
    })
    expect(pane()).toHaveTextContent(copy.failures.failed)
    expect(button(copy.retry)).toBeEnabled()
    expect(info().count).toBe(1)
  })

  it('W13-lost: the reason stays true when another process wrote meanwhile', async () => {
    const { user } = await show()
    await user.click(button(copy.get))
    reader.library.changeOutside()
    await answer('missing')
    expect(pane()).toHaveTextContent(copy.failures.missing)
  })

  describe('B8: what is shown is the record of this computer, with its own source and time', () => {
    const LATER = versionOf(`arxiv:${NUMBER}v3`, {
      ...{ title: 'From another search', summary: 'Later summary' },
      obtainedAt: new Date(2026, 11, 29, 9, 30).toISOString()
    })
    const ask = async () => {
      const view = await show({ initialTab: 'analysis' })
      await view.user.click(button(analysis.start))
      await view.user.click(button(copy.get))
      return view
    }
    const shown = () => screen.getByRole('region', { name: '本机记录' })
    const expectNoClaim = () => expect(screen.queryByRole('region', { name: copy.done })).toBeNull()

    it('W13-ok: a version that another search stored meanwhile keeps the time of that search', async () => {
      const kept = versionOf(`arxiv:${NUMBER}v2`, { summary: null, obtainedAt: LONG_AGO })
      store([kept])
      await ask()
      // The main process says “done” because the work has a text now, not because it stored one.
      store([LATER, kept])
      await answer('done')
      expectNoClaim()
      expect(shown()).toHaveTextContent('From another search')
      expect(shown()).toHaveTextContent('来自 arXiv，取得于 12月29日 09:30')
    })

    it('W13-ok: an older record keeps its older time', async () => {
      const obtainedAt = new Date(2026, 11, 1, 8, 5).toISOString()
      await ask()
      store([{ ...LATER, obtainedAt }])
      await answer('done')
      expect(shown()).toHaveTextContent('来自 arXiv，取得于 12月1日 08:05')
    })

    it('W13-ok: an estimated time is not written', async () => {
      await ask()
      store([{ ...LATER, about: true }])
      await answer('done')
      expect(shown()).toHaveTextContent('Later summary')
      expect(shown()).toHaveTextContent('来自 arXiv')
      expect(panel()).not.toHaveTextContent('取得于')
      expect(shown()).not.toHaveTextContent('12月29日')
    })

    it('W13-ok: another source keeps its own name', async () => {
      await ask()
      store([{ ...LATER, source: 'folo:64' }])
      await answer('done')
      expect(shown()).toHaveTextContent('来自 Hugging Face，取得于 12月29日 09:30')
      expect(shown()).not.toHaveTextContent('arXiv')
    })

    it('W13-ok: is there also when an earlier version was analyzed before', async () => {
      const old = versionOf(`arxiv:${NUMBER}v0`, { summary: null, obtainedAt: LONG_AGO })
      store([old])
      fake.add(old.itemId)
      fake.feed(reader.library)
      await ask()
      store([FETCHED, old])
      await answer('done')
      expect(shown()).toHaveTextContent(FETCHED.summary!)
    })

    it('W13-lost: a lost answer shows the same record and asks nobody again', async () => {
      await ask()
      store([LATER])
      await act(async () => {
        info().last.fail()
        await flush()
        await flush()
      })
      expectNoClaim()
      expect(shown()).toHaveTextContent('来自 arXiv，取得于 12月29日 09:30')
      expect(info().count).toBe(1)
    })
  })

  it('W13-again: a key that stays down asks once and never starts an analysis', async () => {
    await show({ initialTab: 'analysis' })
    await holdEnter(() => button(analysis.start))
    expect(info().count).toBe(0)
    await holdEnter(() => button(copy.get))
    expect(info().count).toBe(1)
    store()
    await answer('done')
    // The button has gone, and the focus is on no other one.
    expect(panel()).toHaveFocus()
    await holdEnter(() => document.activeElement as HTMLElement)
    expect(fake.fromItem.count + fake.fromSession.count).toBe(0)
  })

  it('W13-away: the answer is there when the user comes back, and nothing takes the focus', async () => {
    const { user, rerender, services } = await show()
    await user.click(button(copy.get))
    rerender(<button>Elsewhere</button>)
    act(() => button('Elsewhere').focus())
    await answer('limited')
    expect(button('Elsewhere')).toHaveFocus()
    expect(services.shell.getSnapshot().message).toBeNull()
    rerender(<WorkPane workKey={KEY} entry={null} onClose={vi.fn()} />)
    await act(flush)
    expect(pane()).toHaveTextContent(copy.failures.limited)
    expect(info().count).toBe(1)
  })
})

describe('a work that arXiv cannot be asked about', () => {
  it('has no button, only the reason after the start', async () => {
    const { user } = await show({
      workKey: itemKey('github:owner/name'),
      initialTab: 'analysis'
    })
    await user.click(button(analysis.start))
    expect(panel()).toHaveTextContent(analysis.nothingToAnalyze(false))
    expect(screen.queryByRole('button', { name: copy.get })).toBeNull()
  })
})

describe('L2: a version without an abstract while another one has it', () => {
  const V1 = versionOf(`arxiv:${NUMBER}v1`, { title: 'First', saved: true })
  const V2 = versionOf(`arxiv:${NUMBER}v2`, { title: 'Second', summary: '  ' })

  it('cannot be analyzed, asks nobody and leads to the other version', async () => {
    store([V2, V1])
    const { user, services } = await show({ initialTab: 'analysis' })
    expect(panel()).toHaveTextContent('这个版本没有保存摘要')
    expect(button(analysis.start)).toHaveAttribute('aria-disabled', 'true')
    expect(screen.queryByRole('button', { name: copy.get })).toBeNull()
    await user.click(button('查看 v1'))
    expect(services.shell.getSnapshot().record?.target).toEqual({
      kind: 'work',
      key: KEY,
      tab: 'analysis',
      itemId: V1.itemId
    })
    expect(info().count).toBe(0)
  })

  it('has the analyses of all versions, each with its version', async () => {
    store([{ ...V2, summary: 'Newer abstract' }, V1])
    const old = fake.add(V1.itemId)
    fake.add(V2.itemId)
    fake.freshness.set(old.id, 'stale')
    fake.feed(reader.library)
    await show({ initialTab: 'analysis' })
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('论文初步评估 · v2 · '),
      expect.stringContaining('论文初步评估 · v1 · ')
    ])
    // The notice above is about the shown version, whose own analysis is up to date.
    expect(rows[1]).toHaveTextContent(analysis.marks.stale)
    expect(panel()).not.toHaveTextContent(analysis.explanations.stale)
  })
})
