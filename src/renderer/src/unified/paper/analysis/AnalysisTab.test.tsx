// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { DashboardItem, TheRSSApi } from '../../../../../shared/api'
import type { LocalPaperLookup } from '../../../../../shared/discoverHistory'
import type { LocalAgentStatus } from '../../../../../shared/models'
import { SIMULATED_PREFIX } from '../../../../../shared/unifiedSettings'
import { itemKey, type FakeLibrary } from '../../app/fakeLibrary.testSupport'
import { fakeApi, pressStar, renderWithServices } from '../../app/services.testSupport'
import { detailCopy } from '../../copy/detail'
import { itemCopy, runnerCopy } from '../../copy/common'
import { textOf } from '../../copy/language'
import { FakeReader, flush, refuse } from '../../today/fakeReader.testSupport'
import { edition, FIRST, paper, SCOPE, SECOND, TICKET } from '../../today/today.testSupport'
import { itemTarget, type DetailSubject, type ItemSubject } from '../subject'
import { clickNo, HOLDS, holdEnter } from '../notes/press.testSupport'
import { FakeAnalyses, ITEM, OTHER, TITLE } from './analysis.testSupport'
import { AnalysisTab } from './AnalysisTab'

const copy = detailCopy.analysis
const REPOSITORY = 'github:one/two'
const agent = (runner: 'claude' | 'codex', available = true) =>
  ({ runner, label: runner, available }) as LocalAgentStatus

const numberOf = (id: string) => (id === ITEM ? '2601.00001v2' : id.replace('arxiv:', ''))
const item = (id = ITEM, extra: object = {}): DetailSubject => ({
  kind: 'item',
  sessionId: 'session',
  checked: true,
  item: {
    ...{ id, title: TITLE, source: 'arxiv', kind: 'paper', summary: 'An abstract.' },
    ...{ url: `https://arxiv.org/abs/${numberOf(id)}`, externalId: numberOf(id) },
    ...extra
  } as unknown as DashboardItem
})
const repository = item(REPOSITORY, { kind: 'repository', source: 'github', url: 'https://x.org/' })
const reportPaper = (arxivId = FIRST): DetailSubject => ({
  ...{ kind: 'report', ticket: { scope: SCOPE, epoch: 1 }, edition: edition() },
  ...{ paper: paper(arxivId, { title: 'Report title' }), detail: null, reportTicket: TICKET }
})
const found: LocalPaperLookup = {
  ...{ status: 'found', itemId: ITEM, externalId: '2601.00001v2', title: TITLE },
  sessionId: 'session'
}

let fake: FakeAnalyses
beforeEach(() => {
  fake = new FakeAnalyses()
})

async function show(
  subject: DetailSubject,
  answers: Partial<TheRSSApi> = {},
  analysisId?: string,
  work?: FakeLibrary['work']['auto']
) {
  const reader = new FakeReader()
  fake.feed(reader.library)
  if (work) reader.library.work.auto = work
  const api = fakeApi(reader, {
    getLocalAgentStatuses: () => Promise.resolve([agent('claude'), agent('codex')]),
    ...fake.api,
    ...answers
  })
  const tab = (next: DetailSubject, id = analysisId) => (
    <AnalysisTab subject={next} {...(id ? { analysisId: id } : {})} />
  )
  const view = renderWithServices(tab(subject), api)
  await act(flush)
  return {
    ...view,
    library: reader.library,
    user: userEvent.setup(),
    message: () => view.services.shell.getSnapshot().message,
    showOther: async (next: DetailSubject, id?: string) => {
      view.rerender(tab(next, id))
      await act(flush)
    }
  }
}

const start = () => screen.getByRole('button', { name: copy.start })
const canStart = () => start().getAttribute('aria-disabled') !== 'true'
const history = () => screen.getByRole('list', { name: copy.history })
const rows = () => within(history()).getAllByRole('listitem')
const toggle = (index: number) => within(rows()[index]!).getAllByRole('button')[0]!

describe('a run', () => {
  it('names what is analyzed, what it costs and what happens', async () => {
    fake.fromSession.auto = null
    const { user, message } = await show(item())
    expect(screen.getByText(copy.content(true))).toBeVisible()
    expect(screen.getByText(copy.cost(true))).toBeVisible()
    expect(screen.getByText(copy.noHistory)).toBeVisible()
    expect(start()).toHaveAttribute('data-tab-focus')
    await user.click(start())
    await act(flush)
    expect(screen.getByText(copy.running)).toBeVisible()
    expect(canStart()).toBe(false)
    await user.click(start())
    await act(async () => {
      fake.fromSession.last.reply(fake.add())
      await flush()
    })
    expect(fake.fromSession.count).toBe(1)
    expect(screen.queryByText(copy.running)).toBeNull()
    expect(rows()).toHaveLength(1)
    expect(textOf(message()!.text)).toBe(copy.done(TITLE))
  })

  it('belongs to its item while another one is shown', async () => {
    fake.fromSession.auto = null
    const { user, showOther } = await show(item())
    await user.click(start())
    await showOther(item(OTHER))
    expect(screen.queryByText(copy.running)).toBeNull()
    expect(canStart()).toBe(true)
    await act(async () => {
      fake.fromSession.last.reply(fake.add())
      await flush()
    })
    expect(screen.queryByRole('list')).toBeNull()
    await showOther(item())
    expect(rows()).toHaveLength(1)
  })

  it('keeps the runner after a failure and waits for the user', async () => {
    fake.fromSession.auto = refuse
    const { user } = await show(item())
    await user.selectOptions(screen.getByRole('combobox', { name: copy.runner }), 'codex')
    await user.click(start())
    await act(flush)
    expect(screen.getByText(copy.failed)).toBeVisible()
    expect(fake.fromSession.count).toBe(1)
    expect(screen.getByRole('combobox')).toHaveValue('codex')
    await user.click(start())
    await act(flush)
    expect(fake.fromSession.calls.map(({ args }) => args[2])).toEqual(['codex', 'codex'])
  })
})

describe('one press', () => {
  describe.each(HOLDS)('with %s', (_name, hold) => {
    it.each([
      ['is done', () => fake.fromSession.last.reply(fake.add())],
      ['failed', () => fake.fromSession.last.fail()]
    ])('starts nothing when it began before the run %s', async (_end, end) => {
      fake.fromSession.auto = null
      const { user } = await show(item())
      await user.click(start())
      await act(flush)
      const press = await hold(user, start)
      press.goOn()
      await act(async () => {
        end()
        await flush()
      })
      expect(canStart()).toBe(true)
      press.goOn()
      await press.release()
      expect(fake.fromSession.count).toBe(1)
      expect(start()).toHaveFocus()
      await (await hold(user, start)).release()
      expect(fake.fromSession.count).toBe(2)
      expect(start()).toHaveFocus()
    })

    it('starts nothing when it began before the item was found', async () => {
      let answer: (match: LocalPaperLookup) => void = () => undefined
      const { user } = await show(reportPaper(), {
        findLocalPaper: () => new Promise((resolve) => (answer = resolve))
      })
      const press = await hold(user, start)
      await act(async () => {
        answer(found)
        await flush()
      })
      expect(canStart()).toBe(true)
      await press.release()
      expect(fake.fromSession.count).toBe(0)
    })
  })

  it('is one run for a double click and for a key that stays down, also when it fails', async () => {
    fake.fromSession.auto = refuse
    await show(item())
    for (const detail of [1, 2, 3]) await clickNo(detail, start())
    expect(screen.getByText(copy.failed)).toBeVisible()
    expect(fake.fromSession.count).toBe(1)
    await holdEnter(start)
    expect(fake.fromSession.count).toBe(2)
    // Assistive technology clicks without a press.
    await clickNo(0, start())
    expect(fake.fromSession.count).toBe(3)
  })
})

describe('the runner', () => {
  it('of a run is not changed for another paper, also not for the next try', async () => {
    fake.fromSession.auto = null
    const { user, showOther } = await show(item())
    const chosen = () => screen.getByRole('combobox', { name: copy.runner })
    await user.click(start())
    await act(flush)
    await showOther(item(OTHER))
    await user.selectOptions(chosen(), 'codex')
    await showOther(item())
    expect(chosen()).toHaveValue('claude')
    expect(chosen()).toBeDisabled()
    await act(async () => {
      fake.fromSession.last.fail()
      await flush()
    })
    await showOther(item(OTHER))
    expect(chosen()).toHaveValue('codex')
    await showOther(item())
    expect(chosen()).toHaveValue('claude')
    await user.click(start())
    await act(flush)
    expect(fake.fromSession.calls.map(({ args }) => args)).toEqual([
      ['session', ITEM, 'claude'],
      ['session', ITEM, 'claude']
    ])
  })

  it('that was chosen before the first run is not changed for another paper', async () => {
    const third = 'arxiv:2601.00003'
    const { user, showOther } = await show(item())
    const chosen = () => screen.getByRole('combobox', { name: copy.runner })
    await user.selectOptions(chosen(), 'codex')
    await showOther(item(OTHER))
    expect(chosen()).toHaveValue('claude')
    await user.selectOptions(chosen(), 'codex')
    await user.selectOptions(chosen(), 'claude')
    await showOther(item(third))
    expect(chosen()).toHaveValue('claude')
    for (const id of [ITEM, OTHER, third]) {
      await showOther(item(id))
      await user.click(start())
      await act(flush)
    }
    expect(fake.fromSession.calls.map(({ args }) => args)).toEqual([
      ['session', ITEM, 'codex'],
      ['session', OTHER, 'claude'],
      ['session', third, 'claude']
    ])
  })

  it('is explained and not replaced when the one of a failed run has gone', async () => {
    fake.fromSession.auto = refuse
    let works = true
    const { user, services } = await show(item(), {
      getLocalAgentStatuses: async () => [agent('claude', works), agent('codex')]
    })
    await user.click(start())
    await act(flush)
    works = false
    await act(async () => {
      services.runners.refresh()
      await flush()
    })
    expect(screen.getByRole('combobox')).toHaveValue('claude')
    expect(screen.getByText(copy.runnerUnavailable(runnerCopy.names.claude))).toBeVisible()
    await user.click(start())
    await act(flush)
    expect(fake.fromSession.count).toBe(1)
    await user.selectOptions(screen.getByRole('combobox'), 'codex')
    await user.click(start())
    await act(flush)
    expect(fake.fromSession.last.args).toEqual(['session', ITEM, 'codex'])
  })

  it('does not follow the page of the search after it was shown', async () => {
    const { user, services } = await show(item())
    act(() => services.runners.choose('codex'))
    expect(screen.getByRole('combobox')).toHaveValue('claude')
    await user.click(start())
    await act(flush)
    expect(fake.fromSession.last.args).toEqual(['session', ITEM, 'claude'])
  })

  it('says which service gets the text, without its address', async () => {
    const provider = {
      ...{ id: 'p', name: 'My service', model: 'model-9', protocol: 'openai-compatible' },
      ...{ baseUrl: 'https://private.example/v1', hasApiKey: true }
    }
    const { user } = await show(item(), {
      getModelProvider: () => Promise.resolve(provider as never)
    })
    expect(screen.getByRole('combobox')).toHaveValue('model-provider')
    expect(screen.getByText(runnerCopy.provider('My service', 'model-9'))).toBeVisible()
    expect(document.body).not.toHaveTextContent('private.example')
    await user.selectOptions(screen.getByRole('combobox'), 'claude')
    expect(screen.getByText(runnerCopy.agent)).toBeVisible()
  })

  it('starts with the one of the last search and does not change by itself', async () => {
    const latest = { runner: 'codex' }
    const { user } = await show(item(), {
      getLatestDiscover: () => Promise.resolve(latest as never),
      getLocalAgentStatuses: () => Promise.resolve([agent('claude'), agent('codex', false)])
    })
    expect(screen.getByRole('combobox')).toHaveValue('codex')
    expect(screen.getByText(copy.runnerUnavailable(runnerCopy.names.codex))).toBeVisible()
    expect(canStart()).toBe(false)
    expect(
      screen.getByRole('option', {
        name: copy.runnerOption(runnerCopy.names['model-provider'], runnerCopy.noProvider)
      })
    ).toBeDisabled()
    await user.click(start())
    expect(fake.record.count + fake.fromSession.count).toBe(0)
    await user.selectOptions(screen.getByRole('combobox'), 'claude')
    expect(canStart()).toBe(true)
  })

  it('can be missing altogether or unknown', async () => {
    const { unmount } = await show(item(), { getLocalAgentStatuses: () => Promise.resolve([]) })
    expect(screen.getByText(copy.noRunner)).toBeVisible()
    expect(canStart()).toBe(false)
    unmount()
    let works = false
    const { user } = await show(item(), {
      getLocalAgentStatuses: async () => (works ? [agent('claude')] : refuse())
    })
    expect(screen.getByText(copy.runnersFailed)).toBeVisible()
    expect(canStart()).toBe(false)
    works = true
    await user.click(screen.getByRole('button', { name: copy.retry }))
    await act(flush)
    expect(canStart()).toBe(true)
  })
})

describe('a report paper', () => {
  it('uses its local record and names it', async () => {
    const { user } = await show(reportPaper(), { findLocalPaper: () => Promise.resolve(found) })
    expect(screen.getByText(copy.localRecord('arXiv 2601.00001v2', TITLE))).toBeVisible()
    await user.click(start())
    await act(flush)
    expect(fake.fromSession.last.args).toEqual(['session', ITEM, 'claude'])
    expect(rows()).toHaveLength(1)
  })

  it.each([
    ['pending', () => new Promise<never>(() => undefined), copy.searching],
    ['ambiguous', () => Promise.resolve({ status: 'ambiguous' }), copy.ambiguous]
  ])('explains the state “%s”', async (_status, findLocalPaper, text) => {
    const { user } = await show(reportPaper(), { findLocalPaper } as Partial<TheRSSApi>)
    expect(screen.getByText(text)).toBeVisible()
    expect(canStart()).toBe(false)
    await user.click(start())
    expect(fake.fromItem.count + fake.fromSession.count).toBe(0)
  })

  it('has no choice of the runner until its item is known, and then shows the one of the item', async () => {
    let answer: (match: LocalPaperLookup) => void = () => undefined
    const { user, services } = await show(reportPaper(), {
      findLocalPaper: () => new Promise((resolve) => (answer = resolve))
    })
    const chosen = () => screen.getByRole('combobox', { name: copy.runner })
    const find = () =>
      act(async () => {
        answer(found)
        await flush()
      })
    act(() => services.analysis.choose('codex', ITEM))
    expect(chosen()).toBeDisabled()
    await find()
    expect(chosen()).toBeEnabled()
    expect(chosen()).toHaveValue('codex')
    await user.selectOptions(chosen(), 'claude')
    // The lookup is repeated after a stored change.
    await act(async () => {
      services.localPapers.invalidate()
      await flush()
    })
    expect(chosen()).toBeDisabled()
    await find()
    expect(chosen()).toBeEnabled()
    expect(chosen()).toHaveValue('claude')
    await user.click(start())
    await act(flush)
    expect(fake.fromSession.calls.map(({ args }) => args)).toEqual([['session', ITEM, 'claude']])
  })

  it('can search again after a failure, and follows the shown paper', async () => {
    let works = false
    const asked: string[] = []
    const { user, showOther } = await show(reportPaper(), {
      findLocalPaper: (arxivId) => {
        asked.push(arxivId)
        return works ? Promise.resolve(found) : Promise.reject(new Error('private'))
      }
    })
    expect(screen.getByText(copy.searchFailed)).toBeVisible()
    works = true
    await user.click(screen.getByRole('button', { name: copy.retry }))
    await act(flush)
    expect(canStart()).toBe(true)
    await showOther(reportPaper(SECOND))
    expect(asked).toEqual([FIRST, FIRST, SECOND])
  })
})

describe('other items', () => {
  it('must be saved first', async () => {
    const { user, library, showOther } = await show(repository)
    expect(screen.getByText(copy.content(false))).toBeVisible()
    expect(screen.getByText(copy.cost(false))).toBeVisible()
    expect(screen.getByText(copy.saveFirst)).toBeVisible()
    expect(canStart()).toBe(false)
    await user.click(screen.getByRole('button', { name: copy.save }))
    await act(flush)
    expect(library.marks(itemKey(REPOSITORY)).saved).toBe(true)
    fake.saved.add(REPOSITORY)
    expect(screen.queryByText(copy.saveFirst)).toBeNull()
    // The reader shows the saved row then.
    await showOther({ ...repository, sessionId: null } as DetailSubject)
    await user.click(start())
    await act(flush)
    expect(fake.fromItem.last.args).toEqual([REPOSITORY, 'claude'])
  })

  it('wait until their record is confirmed', async () => {
    const { showOther } = await show({ ...item(), checked: false } as DetailSubject)
    expect(screen.getByText(copy.unchecked)).toBeVisible()
    expect(canStart()).toBe(false)
    await showOther({ ...repository, checked: false } as DetailSubject)
    expect(screen.queryByRole('button', { name: copy.save })).toBeNull()
    await showOther(item())
    expect(canStart()).toBe(true)
  })

  it('cannot start while the library is not ready, but old analyses stay', async () => {
    fake.add(ITEM, { content: 'Old text' })
    const { library, services } = await show(item())
    library.fail('busy')
    act(() => services.library.request([itemKey('other')]))
    await act(flush)
    expect(screen.getByText(copy.libraryFailed)).toBeVisible()
    expect(canStart()).toBe(false)
    expect(toggle(0)).toBeEnabled()
  })
})

describe('the history', () => {
  it('shows each text with its own formulas and closed provenance', async () => {
    fake.add(ITEM, { content: 'First $a^2$' })
    const { artifact } = {
      artifact: fake.add(ITEM, { content: '## Second\n\n$$\n\\frac{b}{c}\n$$\n\nEnd' })
    }
    const { user } = await show(item())
    expect(toggle(0)).toHaveTextContent(
      copy.row(
        copy.paperName,
        itemCopy.noVersion,
        copy.day(artifact.createdAt),
        runnerCopy.names.claude
      )
    )
    await user.click(toggle(0))
    expect(toggle(0)).toHaveAttribute('aria-expanded', 'true')
    expect(rows()[0]!.querySelectorAll('math')).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent('End')
    expect(rows()[1]!.querySelector('math')).toBeNull()
    await user.click(toggle(1))
    expect(rows()[1]).toHaveTextContent('First')
    expect(rows()[1]!.querySelectorAll('math')).toHaveLength(1)
    const provenance = rows()[0]!.querySelector('details')!
    expect(provenance.open).toBe(false)
    expect(provenance).toHaveTextContent('synthetic-model')
    await user.click(toggle(0))
    expect(rows()[0]!.querySelector('.tr-reading')).toBeNull()
  })

  it.each(['stale', 'source_missing', 'legacy_unavailable'] as const)(
    'marks “%s” on the row, and explains it for the latest one',
    async (freshness) => {
      const old = fake.add()
      const latest = fake.add()
      fake.freshness.set(old.id, freshness)
      const { unmount, user } = await show(item())
      expect(rows()[1]).toHaveTextContent(copy.marks[freshness])
      expect(screen.queryByText(copy.explanations[freshness])).toBeNull()
      unmount()
      fake.freshness.set(latest.id, freshness)
      fake.freshness.delete(old.id)
      await show(item())
      expect(rows()[0]).toHaveTextContent(copy.marks[freshness])
      expect(rows()[1]).not.toHaveTextContent(copy.marks[freshness])
      expect(screen.getByText(copy.explanations[freshness])).toBeVisible()
      await user.click(toggle(0))
      expect(rows()[0]).toHaveTextContent(`Text of ${latest.id}`)
    }
  )

  it('can check a mark again', async () => {
    fake.add()
    fake.read.auto = refuse
    const { user } = await show(item())
    expect(rows()[0]).toHaveTextContent(copy.marks.failed)
    expect(screen.getByText(copy.explanations.failed)).toBeVisible()
    fake.read.auto = null
    await user.click(within(rows()[0]!).getByRole('button', { name: copy.retry }))
    expect(rows()[0]).toHaveTextContent(copy.marks.checking)
  })

  /** Each line has its own name, so a line that is missing, twice or misplaced is seen. */
  const addNamed = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      fake.add(ITEM, {
        providerId: 'provider-1',
        providerName: `Tool <${index + 1}>`,
        content: `Only text <${index + 1}>. ${'A long text. '.repeat(count > 100 ? 200 : 1)}`
      })
    )
  const shownNames = () =>
    rows().map((_, index) => /Tool <\d+>/u.exec(toggle(index).textContent)?.[0])
  /** The newest `shown` of `count` lines. */
  const newest = (count: number, shown: number) =>
    Array.from({ length: shown }, (_, index) => `Tool <${count - index}>`)

  it('shows and checks ten at a time, up to the oldest', async () => {
    addNamed(23)
    const { user } = await show(item())
    expect(shownNames()).toEqual(newest(23, 10))
    expect(fake.read.count).toBe(10)
    await user.click(screen.getByRole('button', { name: copy.more }))
    await act(flush)
    expect(shownNames()).toEqual(newest(23, 20))
    expect(fake.read.count).toBe(20)
    await user.click(screen.getByRole('button', { name: copy.more }))
    expect(shownNames()).toEqual(newest(23, 23))
    expect(screen.queryByRole('button', { name: copy.more })).toBeNull()
  })

  it('has all of a long history, and shows and checks only the lines that were asked for', async () => {
    const all = addNamed(1200)
    const { user, library, showOther } = await show(item())
    // One reply brings all of them, and a page has ten.
    expect(library.work.count).toBe(1)
    await user.click(toggle(0))
    expect(rows()[0]).toHaveTextContent('Only text <1200>.')
    expect(shownNames()).toEqual(newest(1200, 10))
    expect(fake.read.count).toBe(10)
    for (let page = 2; page <= 8; page++) {
      await user.click(screen.getByRole('button', { name: copy.more }))
      await act(flush)
      expect(shownNames()).toEqual(newest(1200, page * 10))
      expect(fake.read.count).toBe(page * 10)
    }
    expect(library.work.count).toBe(1)
    // Also the oldest one can be opened from another place.
    await showOther(item(OTHER))
    await showOther(item(), all[0]!.id)
    expect(shownNames()).toEqual([...newest(1200, 10), 'Tool <1>'])
    expect(rows()[10]).toHaveTextContent('Only text <1>.')
    // Many lines are found by their role here, which takes longer on a busy computer.
  }, 20_000)

  it('can be read again after a failure', async () => {
    fake.add()
    const { user, library } = await show(item(), {}, undefined, refuse)
    expect(screen.getByText(copy.historyFailed)).toBeVisible()
    expect(screen.queryByText(copy.noHistory)).toBeNull()
    fake.feed(library)
    await user.click(screen.getByRole('button', { name: copy.retry }))
    await act(flush)
    expect(rows()).toHaveLength(1)
  })
})

describe('the marks of the history', () => {
  const saveAgain = async (services: Awaited<ReturnType<typeof show>>['services']) =>
    act(async () => {
      const { itemId, workKey } = itemTarget(item() as ItemSubject)
      await pressStar(services, { itemId, workKey: workKey! })
      await flush()
    })

  it('follow a change for a given one that the history does not have', async () => {
    const wanted = fake.add()
    fake.add()
    fake.hidden.add(wanted.id)
    const { services } = await show(item(), {}, wanted.id)
    expect(rows()[0]).not.toHaveTextContent(copy.marks.stale)
    fake.freshness.set(wanted.id, 'stale')
    await saveAgain(services)
    expect(rows()[0]).toHaveTextContent(`Text of ${wanted.id}`)
    expect(rows()[0]).toHaveTextContent(copy.marks.stale)
  })

  it('follow a change for a given one behind the lines that are shown', async () => {
    const all = Array.from({ length: 52 }, () => fake.add())
    const wanted = all[1]!
    const { services } = await show(item(), {}, wanted.id)
    expect(rows()).toHaveLength(11)
    fake.freshness.set(wanted.id, 'stale')
    const before = fake.read.count
    await saveAgain(services)
    expect(rows()[10]).toHaveTextContent(copy.marks.stale)
    expect(fake.read.count).toBe(before + 11)
  })

  it('are read again only for the lines that are shown', async () => {
    const all = Array.from({ length: 23 }, () => fake.add())
    const { user, showOther } = await show(item())
    await user.click(screen.getByRole('button', { name: copy.more }))
    await user.click(screen.getByRole('button', { name: copy.more }))
    await act(flush)
    expect(fake.read.count).toBe(23)
    await showOther(item(OTHER))
    fake.freshness.set(all[0]!.id, 'stale')
    await showOther(item())
    expect(rows()).toHaveLength(10)
    expect(fake.read.count).toBe(33)
    await user.click(screen.getByRole('button', { name: copy.more }))
    await user.click(screen.getByRole('button', { name: copy.more }))
    await act(flush)
    expect(fake.read.count).toBe(46)
    expect(rows()[22]).toHaveTextContent(copy.marks.stale)
  })
})

describe('the evidence of an analysis', () => {
  it.each([
    ['llm-wiki-paper-l1-v1', copy.evidence.abstract],
    ['llm-wiki-paper-l1-v3', copy.evidence.abstract],
    ['llm-wiki-paper-l1-v3-en', copy.evidence.abstract],
    ['discovery-analysis-v2', copy.evidence.description],
    ['discovery-analysis-v2-en', copy.evidence.description],
    ['discovery-analysis-v1', '依据：只有论文摘要或来源提供的简介。'],
    ['something-else', copy.evidence.unknown]
  ])('made with %s is named beside its text', async (promptVersion, text) => {
    const artifact = fake.add(ITEM, { promptVersion })
    const { user, unmount } = await show(item())
    expect(screen.queryByText(text)).toBeNull()
    await user.click(toggle(0))
    expect(screen.getByText(text)).toBeVisible()
    unmount()
    await show({
      kind: 'analysis',
      state: { artifact, freshness: 'source_missing', currentSourceHash: null }
    })
    expect(screen.getByText(text)).toBeVisible()
    expect(screen.queryByRole('button', { name: copy.start })).toBeNull()
  })
})

describe('one given analysis', () => {
  it('of another item is not shown here, neither its text nor its mark', async () => {
    const foreign = fake.add(OTHER, { content: 'Foreign text' })
    fake.freshness.set(foreign.id, 'stale')
    const { showOther } = await show(item(), {}, foreign.id)
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent(copy.mismatch)
    expect(rows()[0]).not.toHaveTextContent(copy.paperName)
    expect(document.body).not.toHaveTextContent('Foreign text')
    expect(document.body).not.toHaveTextContent(copy.marks.stale)
    await showOther(item(OTHER), foreign.id)
    expect(screen.getByText('Foreign text')).toBeVisible()
    await showOther(item(), foreign.id)
    expect(document.body).not.toHaveTextContent('Foreign text')
  })

  it('without its item must be the wanted one', async () => {
    const artifact = fake.add(ITEM, { content: 'Foreign text' })
    const state = { artifact, freshness: 'source_missing', currentSourceHash: null } as const
    await show({ kind: 'analysis', state }, {}, 'analysis-9')
    expect(screen.getByText(copy.mismatch)).toBeVisible()
    expect(document.body).not.toHaveTextContent('Foreign text')
    expect(document.body).not.toHaveTextContent(copy.marks.source_missing)
  })

  it('opens when another one of the same item is asked for', async () => {
    const [first, second] = [fake.add(), fake.add()]
    const { showOther } = await show(item(), {}, first.id)
    expect(toggle(1)).toHaveAttribute('aria-expanded', 'true')
    await showOther(item(), second.id)
    expect(toggle(0)).toHaveAttribute('aria-expanded', 'true')
    expect(rows()[0]).toHaveTextContent(`Text of ${second.id}`)
    expect(toggle(1)).toHaveAttribute('aria-expanded', 'false')
  })

  it('is open in its place in the history', async () => {
    const wanted = fake.add()
    fake.add()
    await show(item(), {}, wanted.id)
    expect(toggle(1)).toHaveAttribute('aria-expanded', 'true')
    expect(rows()[1]).toHaveTextContent(`Text of ${wanted.id}`)
    expect(toggle(0)).toHaveAttribute('aria-expanded', 'false')
  })

  it('is on top when the history does not have it', async () => {
    const wanted = fake.add(ITEM, { content: 'The wanted one' })
    const latest = fake.add()
    fake.hidden.add(wanted.id)
    fake.freshness.set(wanted.id, 'legacy_unavailable')
    await show(item(), {}, wanted.id)
    expect(rows()).toHaveLength(2)
    expect(rows()[0]).toHaveTextContent('The wanted one')
    expect(rows()[0]).toHaveTextContent(copy.marks.legacy_unavailable)
    expect(rows()[1]).not.toHaveTextContent(`Text of ${latest.id}`)
  })

  it('can be gone', async () => {
    await show(item(), {}, 'analysis-9')
    expect(rows()[0]).toHaveTextContent(copy.gone)
  })

  it('is the only thing shown when its item is gone', async () => {
    const artifact = fake.add(ITEM, { content: 'Old text' })
    const { library } = await show({
      kind: 'analysis',
      state: { artifact, freshness: 'source_missing', currentSourceHash: null }
    })
    expect(screen.getByText('Old text')).toBeVisible()
    expect(screen.getByText(copy.marks.source_missing)).toBeVisible()
    expect(screen.getByText(copy.explanations.source_missing)).toBeVisible()
    expect(screen.queryByRole('button', { name: copy.start })).toBeNull()
    expect(fake.read.count + fake.latest.count).toBe(0)
    expect(library.work.count + library.search.count).toBe(0)
  })
})

it.each([
  ['llm-wiki-paper-l1-v3-en', copy.paperName],
  ['discovery-analysis-v2-en', copy.otherName]
])('names an English analysis made with %s like a Chinese one', async (promptVersion, name) => {
  fake.add(ITEM, { promptVersion })
  await show(item())
  await waitFor(() => expect(rows()).toHaveLength(1))
  expect(toggle(0)).toHaveTextContent(name)
})

it('names a model service and an older analysis by what was stored', async () => {
  fake.add(ITEM, {
    providerId: 'provider-1',
    providerName: 'My service',
    promptVersion: 'discovery-analysis-v2',
    createdAt: '2025-01-02T00:00:00.000Z'
  })
  fake.add(ITEM, { providerName: `${SIMULATED_PREFIX} Claude` })
  await show(item())
  await waitFor(() => expect(rows()).toHaveLength(2))
  expect(toggle(0)).toHaveTextContent(`${SIMULATED_PREFIX} Claude`)
  const old = fake.of(ITEM).at(-1)!
  expect(toggle(1)).toHaveTextContent(
    copy.row(copy.otherName, itemCopy.noVersion, copy.day(old.createdAt), 'My service')
  )
})
