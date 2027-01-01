// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { DashboardItem, TheRSSApi } from '../../../../../shared/api'
import type { LocalPaperLookup } from '../../../../../shared/discoverHistory'
import type { WorkVersion } from '../../../../../shared/library'
import type { AnalysisFreshness, LocalAgentStatus } from '../../../../../shared/models'
import { itemKey, type FakeLibrary } from '../../app/fakeLibrary.testSupport'
import { fakeApi, messageTextOf, renderWithServices } from '../../app/services.testSupport'
import { detailCopy } from '../../copy/detail'
import { FakeReader, flush, refuse } from '../../today/fakeReader.testSupport'
import { edition, paper, SCOPE, TICKET } from '../../today/today.testSupport'
import type { DetailSubject, ItemSubject } from '../subject'
import { FakeAnalyses, ITEM, keyOf, OTHER, TITLE, versionOf } from './analysis.testSupport'
import { AnalysisTab } from './AnalysisTab'

/** What the tab may say and do about one work: its own analyses, its own texts and its own state. */

const copy = detailCopy.analysis
const NUMBER = '2601.00001'
const KEY = keyOf(ITEM)
const item = (extra: object = {}): DetailSubject => ({
  kind: 'item',
  sessionId: 'session',
  checked: true,
  item: {
    ...{ id: ITEM, title: TITLE, source: 'arxiv', kind: 'paper', summary: 'An abstract.' },
    ...{ url: `https://arxiv.org/abs/${NUMBER}v2`, externalId: `${NUMBER}v2` },
    ...extra
  } as unknown as DashboardItem
})
const report: DetailSubject = {
  ...{ kind: 'report', ticket: { scope: SCOPE, epoch: 1 }, edition: edition() },
  ...{ paper: paper(NUMBER, { title: 'Report title' }), detail: null, reportTicket: TICKET }
}
const found = (sessionId: string | null): LocalPaperLookup => ({
  ...{ status: 'found', itemId: ITEM, externalId: `${NUMBER}v2`, title: TITLE },
  sessionId
})
const blank = versionOf(ITEM, { externalId: `${NUMBER}v2`, summary: null })

let fake: FakeAnalyses
beforeEach(() => {
  fake = new FakeAnalyses()
})

async function show(
  subject: DetailSubject,
  {
    analysisId,
    answers = {},
    prepare
  }: {
    readonly analysisId?: string
    readonly answers?: Partial<TheRSSApi>
    readonly prepare?: (library: FakeLibrary) => void
  } = {}
) {
  const reader = new FakeReader()
  const { library } = reader
  fake.feed(library)
  prepare?.(library)
  const api = fakeApi(reader, {
    getLocalAgentStatuses: () =>
      Promise.resolve([{ runner: 'claude', label: 'claude', available: true } as LocalAgentStatus]),
    ...fake.api,
    ...answers
  })
  const tab = (next: DetailSubject, id = analysisId) => (
    <AnalysisTab subject={next} {...(id ? { analysisId: id } : {})} />
  )
  const view = renderWithServices(tab(subject), api)
  await act(async () => {
    view.services.library.start()
    await flush()
    await flush()
  })
  return { ...view, library, tab, user: userEvent.setup() }
}
const start = () => screen.getByRole('button', { name: copy.start })
const canStart = () => start().getAttribute('aria-disabled') !== 'true'
const rows = () => within(screen.getByRole('list', { name: copy.history })).getAllByRole('listitem')

describe('the history of a work', () => {
  it('is there for a report paper of which no version can be analyzed', async () => {
    const old = fake.add()
    await show(report, {
      answers: { findLocalPaper: () => Promise.resolve(found(null)) },
      prepare: (library) => library.put(KEY, { versions: [blank] })
    })
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent(copy.day(old.createdAt))
  })

  it('is there for a work without any content of its own', async () => {
    fake.add()
    await show(
      { kind: 'work', key: KEY, entry: null },
      {
        prepare: (library) => library.put(KEY, { versions: [blank] })
      }
    )
    expect(rows()).toHaveLength(1)
  })
})

describe('R1: an analysis that is asked for by its number', () => {
  it.each([true, false])(
    'stays open and in place when the row is proven after it was shown (asked for: %s)',
    async (isAsked) => {
      const { id, content } = fake.add()
      const { user, rerender, tab } = await show(
        { kind: 'work', key: KEY, entry: null },
        isAsked ? { analysisId: id } : {}
      )
      const toggle = within(rows()[0]!).getAllByRole('button')[0]!
      if (!isAsked) await user.click(toggle)
      toggle.focus()
      const text = within(rows()[0]!).getByText(content)
      rerender(tab(item()))
      await act(flush)
      expect(text).toBeInTheDocument()
      expect(toggle).toHaveFocus()
      expect(rows()).toHaveLength(1)
    }
  )

  it('is not of the work only because it has the item of the page', async () => {
    const other = fake.add(ITEM, { content: 'Made from another paper' })
    fake.hidden.add(other.id)
    await show(item({}), {
      analysisId: other.id,
      prepare: (library) => library.put(KEY, { analysisCount: 1 })
    })
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent(copy.mismatch)
    expect(document.body).not.toHaveTextContent('Made from another paper')
  })

  it('is of the work when the work was analyzed here, also after its row became another paper', async () => {
    const { user, library, services, rerender, tab } = await show(item())
    await user.click(start())
    await act(flush)
    const made = fake.of(ITEM)[0]!
    expect(rows()).toHaveLength(1)
    // Now the row is of another paper, and the work has neither the version nor the analysis.
    fake.hidden.add(made.id)
    library.put(KEY, { versions: [], analyses: [] })
    library.changeOutside()
    rerender(tab({ kind: 'work', key: KEY, entry: null }, made.id))
    await act(async () => {
      services.library.focused()
      await flush()
      await flush()
    })
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent(made.content)
  })

  it('is not of the work when a stored row was analyzed that was another paper by then', async () => {
    fake.saved.add(ITEM)
    const stored = { ...item(), sessionId: null } as DetailSubject
    let removeRow = (): void => undefined
    fake.fromItem.auto = ([itemId]) => {
      // The row changes after the last look at it, in the main process.
      removeRow()
      fake.saved.clear()
      const made = fake.add(itemId, { content: 'Made from another paper' })
      fake.hidden.add(made.id)
      return made
    }
    const { user, rerender, tab } = await show(stored, {
      prepare: (library) => {
        library.put(KEY, { analysisCount: 0, versions: [versionOf(ITEM)] })
        removeRow = () => library.put(KEY, { versions: [] })
      }
    })
    await user.click(start())
    await act(flush)
    expect(fake.fromItem.count).toBe(1)
    rerender(tab(stored, fake.of(ITEM)[0]!.id))
    await act(flush)
    expect(rows()[0]).toHaveTextContent(copy.mismatch)
    expect(document.body).not.toHaveTextContent('Made from another paper')
  })

  it('is not judged before the work was read', async () => {
    const other = fake.add(ITEM, { content: 'Made from another paper' })
    await show(item(), {
      analysisId: other.id,
      prepare: (library) => (library.work.auto = null)
    })
    expect(document.body).not.toHaveTextContent('Made from another paper')
    expect(document.body).not.toHaveTextContent(copy.mismatch)
  })

  it('can be read without a name of the work, but nothing new is analyzed from its row', async () => {
    const old = fake.add(ITEM, { content: 'The old text' })
    const row: { id: string; externalId?: string } = { ...(item() as ItemSubject).item }
    delete row.externalId
    const unnamed = {
      ...{ kind: 'item', item: row, sessionId: null, workKey: null },
      opened: { itemId: ITEM, state: 'unknown' }
    }
    await show(unnamed as unknown as DetailSubject, { analysisId: old.id })
    expect(rows()[0]).toHaveTextContent('The old text')
    expect(canStart()).toBe(false)
    expect(document.body).toHaveTextContent('无法确认这条内容的编号，因此不能重新分析。')
  })
})

describe('an analysis that ends while another paper is open', () => {
  const OTHER_PAPER = item({ id: OTHER, externalId: '2601.00002v1', title: 'Other paper' })

  /** Starts it, opens the other paper, lets `meanwhile` happen and can end it without an answer. */
  async function leaveAndReturn(
    meanwhile: (library: FakeLibrary, made: string) => void,
    end: 'reply' | 'lost' = 'reply'
  ) {
    fake.fromSession.auto = null
    const view = await show(item(), {
      prepare: (library) => library.put(KEY, { versions: [versionOf(ITEM)] })
    })
    await view.user.click(start())
    await act(flush)
    view.rerender(view.tab(OTHER_PAPER))
    await act(flush)
    const made = fake.add(ITEM, { content: 'The new text' })
    meanwhile(view.library, made.id)
    await act(async () => {
      if (end === 'reply') fake.fromSession.last.reply(made)
      else fake.fromSession.last.fail()
      await flush()
      await flush()
    })
    // Nothing of it is on the page of the other paper.
    expect(document.body).not.toHaveTextContent('The new text')
    expect(screen.queryByRole('list', { name: copy.history })).toBeNull()
    return { ...view, made }
  }

  it('is shown by “view” when its row became another paper, and only it', async () => {
    const { rerender, tab, made } = await leaveAndReturn((library, id) => {
      fake.hidden.add(id)
      library.put(KEY, { versions: [], analyses: [] })
    })
    rerender(tab({ kind: 'work', key: KEY, entry: null }, made.id))
    await act(flush)
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent('The new text')
    expect(fake.fromSession.count).toBe(1)
  })

  it('is shown by “view” when the work cannot be read, and nothing is called empty', async () => {
    const { rerender, tab, made } = await leaveAndReturn((library) => {
      library.work.auto = refuse
    })
    rerender(tab(item(), made.id))
    await act(flush)
    expect(rows()[0]).toHaveTextContent('The new text')
    expect(document.body).toHaveTextContent(copy.historyFailed)
    expect(document.body).not.toHaveTextContent(copy.noHistory)
  })

  it('is in the history also when its answer was lost, and is not sent again', async () => {
    const { rerender, tab, services } = await leaveAndReturn(() => undefined, 'lost')
    expect(messageTextOf(services)).toBe(copy.failed)
    rerender(tab(item()))
    await act(flush)
    expect(rows()).toHaveLength(1)
    expect(fake.fromSession.count).toBe(1)
  })
})

describe('R2: a report paper that only a search has', () => {
  const findLocalPaper = () => Promise.resolve(found('session'))
  const sent = () => fake.fromSession.count + fake.fromItem.count

  it.each(['', ' \n '])('is not sent without an abstract (%j), only looked up', async (summary) => {
    fake.result.summary = summary
    const { user } = await show(report, { answers: { findLocalPaper } })
    await user.click(start())
    await act(flush)
    expect(sent()).toBe(0)
    expect(document.body).toHaveTextContent(copy.noSummary)
    expect(screen.getByRole('button', { name: detailCopy.info.get })).toBeVisible()
  })

  it('uses another version of the work that has an abstract', async () => {
    fake.result.summary = ''
    const other = versionOf(`arxiv:${NUMBER}v1`)
    const { user } = await show(report, {
      answers: { findLocalPaper },
      prepare: (library) => library.put(KEY, { versions: [other] })
    })
    await user.click(start())
    await act(flush)
    expect(fake.fromSession.count).toBe(0)
    expect(fake.fromItem.last.args).toEqual([other.itemId, 'claude'])
  })

  it('waits for the stored result, and starts when it has an abstract', async () => {
    const answer = fake.searched.auto
    fake.searched.auto = null
    const { user } = await show(report, { answers: { findLocalPaper } })
    expect(document.body).toHaveTextContent(copy.searching)
    expect(canStart()).toBe(false)
    await act(async () => {
      fake.searched.last.reply({
        ...{ kind: 'discover', itemId: ITEM },
        snapshot: { items: [fake.resultOf(ITEM)] }
      } as never)
      await flush()
    })
    // It is read once more right before the request.
    fake.searched.auto = answer
    await user.click(start())
    await act(flush)
    expect(fake.fromSession.last.args).toEqual(['session', ITEM, 'claude'])
  })

  it.each([
    ['cannot be read', refuse],
    ['is gone', () => null],
    ['has another number', () => ({ externalId: '2601.00777v1' })]
  ])('says that nobody knows when the stored result %s', async (_name, answer) => {
    const right = fake.searched.auto
    fake.searched.auto = (itemId) => {
      const reply = (answer as () => object | null)()
      if (!reply || reply instanceof Promise) return reply as never
      const items = [{ ...fake.resultOf(itemId), ...reply }]
      return { kind: 'discover', itemId, snapshot: { items } } as never
    }
    const { user } = await show(report, { answers: { findLocalPaper } })
    expect(document.body).toHaveTextContent(copy.searchFailed)
    expect(document.body).not.toHaveTextContent(copy.noSummary)
    expect(canStart()).toBe(false)
    fake.searched.auto = right
    await user.click(screen.getByRole('button', { name: copy.retry }))
    await act(flush)
    await act(flush)
    expect(canStart()).toBe(true)
    expect(sent()).toBe(0)
  })

  describe('B1: the saved text was removed after the page was read', () => {
    const removed = async (versions: readonly WorkVersion[]) => {
      const view = await show(item(), {
        prepare: (library) => library.put(KEY, { versions: [versionOf(ITEM), ...versions] })
      })
      expect(canStart()).toBe(true)
      const row = { ...(item({ summary: '  ' }) as ItemSubject).item }
      fake.record.auto = () => ({ kind: 'saved', item: row }) as never
      view.library.put(KEY, { versions: [blank, ...versions] })
      await view.user.click(start())
      await act(flush)
      // The page around this tab reads the row again and gives what it found.
      view.rerender(view.tab(item({ summary: '  ' })))
      await act(flush)
      expect(sent()).toBe(0)
      return view
    }

    it('sends nothing and offers to ask arXiv, without another press', async () => {
      await removed([])
      expect(document.body).toHaveTextContent(copy.noSummary)
      expect(screen.getByRole('button', { name: detailCopy.info.get })).toBeVisible()
    })

    it('sends nothing and leads to the version that has a text', async () => {
      await removed([versionOf(`arxiv:${NUMBER}v1`)])
      expect(document.body).toHaveTextContent(copy.noSummaryHere)
      expect(screen.getByRole('button', { name: '查看 v1' })).toBeVisible()
      expect(screen.queryByRole('button', { name: detailCopy.info.get })).toBeNull()
    })
  })
})

describe('B6: the history while the local record is looked up again', () => {
  const answerText = () =>
    act(async () => {
      const items = [fake.resultOf(ITEM)]
      fake.searched.last.reply({ kind: 'discover', itemId: ITEM, snapshot: { items } } as never)
      await flush()
      await flush()
    })
  const opened = async () => {
    const old = fake.add(`${ITEM}v1`, { content: 'Original text of v1' })
    const view = await show(report, {
      answers: { findLocalPaper: () => Promise.resolve(found('session')) }
    })
    const toggle = within(rows()[0]!).getAllByRole('button')[0]!
    await view.user.click(toggle)
    return { ...view, text: within(rows()[0]!).getByText(old.content), toggle }
  }

  it('keeps the opened line, its text and the focus', async () => {
    const { services, text, toggle } = await opened()
    fake.searched.auto = null
    await act(async () => {
      services.localPapers.invalidate()
      await flush()
      await flush()
    })
    expect(canStart()).toBe(false)
    expect(text).toBeInTheDocument()
    expect(toggle).toHaveFocus()
    await answerText()
    expect(canStart()).toBe(true)
    expect(text).toBeInTheDocument()
    expect(toggle).toHaveFocus()
  })

  it('is there before the first lookup has ended, and stays in place then', async () => {
    fake.add(`${ITEM}v1`)
    fake.searched.auto = null
    const { user } = await show(report, {
      answers: { findLocalPaper: () => Promise.resolve(found('session')) }
    })
    expect(canStart()).toBe(false)
    const toggle = within(rows()[0]!).getAllByRole('button')[0]!
    await user.click(toggle)
    await answerText()
    expect(canStart()).toBe(true)
    expect(toggle).toHaveFocus()
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
  })

  it('is closed again only for another work', async () => {
    fake.add(OTHER)
    const { rerender, tab } = await opened()
    rerender(tab(item({ id: OTHER, externalId: '2601.00002v1' })))
    await act(flush)
    expect(within(rows()[0]!).getAllByRole('button')[0]).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('R5: the mark of an analysis when its two sources answer in any order', () => {
  /** Another process changed the source, and the user comes back. */
  const change = async ({ library, services }: Awaited<ReturnType<typeof show>>) => {
    library.changeOutside()
    await act(async () => {
      services.library.focused()
      await flush()
      await flush()
    })
  }
  const answer = async (id: string, freshness: AnalysisFreshness, index: number) =>
    act(async () => {
      const artifact = fake.stored.get(id)!
      fake.read.calls[index]!.reply({ artifact, freshness, currentSourceHash: null })
      await flush()
      await flush()
    })

  it('keeps “stale” when an older check says “current” later', async () => {
    const { id } = fake.add()
    fake.read.auto = null
    const view = await show(item())
    fake.freshness.set(id, 'stale')
    await change(view)
    await answer(id, 'current', 0)
    expect(rows()[0]).toHaveTextContent(copy.marks.stale)
  })

  it('keeps “stale” of the check when the record was read before the change', async () => {
    const { id } = fake.add()
    fake.read.auto = null
    const view = await show(item(), { prepare: (library) => (library.work.auto = null) })
    const old = {
      artifact: fake.stored.get(id)!,
      ...{ freshness: 'current' as const, currentSourceHash: null }
    }
    view.library.put(KEY, { analyses: [old], versions: [versionOf(ITEM)] })
    const early = view.library.recordReply(KEY)
    await act(async () => {
      view.services.analysis.check([id], ITEM)
      await flush()
    })
    await act(async () => {
      for (const call of view.library.work.calls) call.reply(early)
      await flush()
      await flush()
    })
    fake.freshness.set(id, 'stale')
    fake.read.auto = (wanted) => ({
      artifact: fake.stored.get(wanted)!,
      ...{ freshness: 'stale' as const, currentSourceHash: null }
    })
    await answer(id, 'stale', 0)
    expect(rows()[0]).toHaveTextContent(copy.marks.stale)
  })
})

describe('R7: the library of a newer application', () => {
  const newer = (library: FakeLibrary) => library.fail('newer')
  /** The one record that the old interface has, with the row as it is now. */
  const alone = (number: string): Partial<TheRSSApi> => ({
    getLocalResearch: async (target) => {
      if (target.kind !== 'analysis') return null
      const artifact = fake.stored.get(target.analysisId)
      if (!artifact) return null
      const row = { ...(item() as ItemSubject).item, url: `https://arxiv.org/abs/${number}v2` }
      return {
        ...{ kind: 'analysis', item: row as DashboardItem },
        state: { artifact, freshness: 'current', currentSourceHash: null }
      }
    }
  })

  it('has no retry and no new analysis, and shows the old one that is proven', async () => {
    const old = fake.add()
    const { user } = await show(item(), { prepare: newer, answers: alone(NUMBER) })
    expect(screen.queryByRole('button', { name: copy.retry })).toBeNull()
    expect(canStart()).toBe(false)
    expect(document.body).toHaveTextContent(copy.libraryFailed)
    expect(document.body).toHaveTextContent('资料库没有准备好，因此只列出能核对的分析。')
    await user.click(within(rows()[0]!).getAllByRole('button')[0]!)
    expect(rows()[0]).toHaveTextContent(old.content)
  })

  it.each([
    ['its row is of another paper now', () => alone('2601.00777')],
    ['its row cannot be read', () => ({ getLocalResearch: () => Promise.reject(new Error()) })]
  ])('does not show the old one when %s', async (_name, answers) => {
    const old = fake.add()
    for (const analysisId of [undefined, old.id]) {
      const { unmount } = await show(item(), {
        ...(analysisId ? { analysisId } : {}),
        prepare: newer,
        answers: answers()
      })
      expect(document.body).not.toHaveTextContent(old.content)
      expect(document.body).toHaveTextContent(copy.historyFailed)
      expect(document.body).not.toHaveTextContent(copy.noHistory)
      if (analysisId) expect(rows()[0]).toHaveTextContent('暂时读不到这次分析。')
      expect(screen.queryByRole('button', { name: copy.retry })).toBeNull()
      unmount()
    }
  })

  it('shows the very one that was asked for, when that is proven', async () => {
    const wanted = fake.add()
    fake.add()
    await show(
      { kind: 'work', key: KEY, entry: null },
      { analysisId: wanted.id, prepare: newer, answers: alone(NUMBER) }
    )
    expect(rows().some((row) => row.textContent.includes(wanted.content))).toBe(true)
  })

  const stateOf = (freshness: AnalysisFreshness): Partial<TheRSSApi> => ({
    getLocalResearch: async (target) => {
      const reply = await alone(NUMBER).getLocalResearch!(target)
      return reply?.kind === 'analysis' ? { ...reply, state: { ...reply.state, freshness } } : reply
    }
  })

  it.each(['stale', 'source_missing', 'legacy_unavailable'] as const)(
    'B3: does not show one that is “%s”: its row can have been another paper',
    async (freshness) => {
      const old = fake.add(ITEM, { content: 'Text about the former paper' })
      fake.freshness.set(old.id, freshness)
      for (const analysisId of [undefined, old.id]) {
        const { unmount } = await show(item(), {
          ...(analysisId ? { analysisId } : {}),
          prepare: newer,
          answers: stateOf(freshness)
        })
        expect(document.body).not.toHaveTextContent(old.content)
        expect(document.body).not.toHaveTextContent(copy.marks[freshness])
        if (analysisId) expect(rows()[0]).toHaveTextContent('暂时读不到这次分析。')
        unmount()
      }
    }
  )

  it.each([
    ['stale', () => fake.freshness.set(fake.of(ITEM)[0]!.id, 'stale')],
    ['source_missing', () => fake.freshness.set(fake.of(ITEM)[0]!.id, 'source_missing')],
    ['no answer', () => (fake.read.auto = refuse)]
  ])('N6: does not show a proven one whose later check says “%s”', async (_name, prepare) => {
    const old = fake.add(ITEM, { content: 'Text about the former paper' })
    prepare()
    // The proof is read before the row changes, and the check of the text after it.
    const kept = fake.read.auto
    fake.read.auto = null
    await show(item(), { analysisId: old.id, prepare: newer, answers: stateOf('current') })
    expect(document.body).not.toHaveTextContent(old.content)
    await act(async () => {
      for (const call of fake.read.calls)
        if (kept === refuse) call.fail()
        else
          call.reply({
            artifact: old,
            freshness: fake.freshness.get(old.id)!,
            currentSourceHash: null
          })
      await flush()
    })
    expect(document.body).not.toHaveTextContent(old.content)
    expect(document.body).not.toHaveTextContent('可以重新分析')
    expect(rows()[0]).toHaveTextContent('暂时读不到这次分析。')
  })

  it('N6: hides one that was current when a later check finds it old', async () => {
    const old = fake.add(ITEM, { content: 'Text about the former paper' })
    const { services } = await show(item(), {
      ...{ analysisId: old.id, prepare: newer, answers: alone(NUMBER) }
    })
    expect(rows()[0]).toHaveTextContent(old.content)
    fake.freshness.set(old.id, 'stale')
    await act(() => services.analysis.recheck([old.id]))
    expect(document.body).not.toHaveTextContent(old.content)
    expect(rows()[0]).toHaveTextContent('暂时读不到这次分析。')
  })

  it('N6: hides an old one when the library goes, and shows it when it is back', async () => {
    const old = fake.add(ITEM, { content: 'Text about the former version' })
    fake.freshness.set(old.id, 'stale')
    const { library, services } = await show(item(), {
      analysisId: old.id,
      prepare: (next) =>
        next.put(KEY, {
          versions: [versionOf(ITEM)],
          analyses: [{ artifact: old, freshness: 'stale', currentSourceHash: null }]
        })
    })
    expect(rows()[0]).toHaveTextContent(old.content)
    expect(rows()[0]).toHaveTextContent(copy.marks.stale)
    const again = async (change: () => void) => {
      change()
      await act(async () => {
        await services.analysis.refresh(ITEM, KEY)
        await flush()
      })
    }
    const answer = library.work.auto
    await again(() => (library.work.auto = refuse))
    expect(document.body).not.toHaveTextContent(old.content)
    expect(rows()[0]).toHaveTextContent('暂时读不到这次分析。')
    await again(() => (library.work.auto = answer))
    expect(rows()[0]).toHaveTextContent(old.content)
  })

  it('B3: does not give the analysis of a work to the paper that has its row now', async () => {
    const { user, library, services, rerender, tab } = await show(item())
    await user.click(start())
    await act(flush)
    const made = fake.of(ITEM)[0]!
    expect(services.analysis.getSnapshot().owners.get(made.id)).toBe(KEY)
    // The row and with it the version are of the other paper now, and the page asks for its text.
    const next = { kind: 'item', sessionId: null, workKey: keyOf(OTHER) } as const
    library.put(keyOf(OTHER), { versions: [versionOf(ITEM)] })
    rerender(tab({ ...(item() as ItemSubject), ...next }, made.id))
    await act(flush)
    await act(flush)
    expect(document.body).not.toHaveTextContent(made.content)
  })

  it('B7: has no retry anywhere, also when the check of a proven one or the runner fails', async () => {
    const old = fake.add()
    fake.read.auto = refuse
    const failed = { getLocalAgentStatuses: refuse, getModelProvider: refuse }
    for (const more of [{}, failed]) {
      const { unmount } = await show(item(), {
        ...{ analysisId: old.id, prepare: newer },
        answers: { ...alone(NUMBER), ...more }
      })
      expect(rows()).toHaveLength(1)
      expect(screen.queryAllByRole('button', { name: copy.retry })).toHaveLength(0)
      unmount()
    }
  })

  it('B7: every other failure keeps its retry', async () => {
    const old = fake.add()
    fake.read.auto = refuse
    await show(item(), { analysisId: old.id })
    expect(screen.queryAllByRole('button', { name: copy.retry }).length).toBeGreaterThan(0)
  })

  it('can be tried again after every other failure', async () => {
    await show(item(), { prepare: (library) => library.fail('busy') })
    expect(screen.getByRole('button', { name: copy.retry })).toBeVisible()
  })
})

describe('R8: a dismissed work that is not a paper', () => {
  const ID = 'github:one/two'
  const code = item({
    ...{ id: ID, kind: 'repository', source: 'github', externalId: 'one/two' },
    url: 'https://github.com/one/two'
  })

  it.each([true, false])(
    'cannot be analyzed or saved before it is restored (saved: %s)',
    async (saved) => {
      const old = fake.add(ID)
      const { user } = await show(code, {
        prepare: (library) => library.put(itemKey(ID), { marks: { saved, dismissed: true } })
      })
      expect(canStart()).toBe(false)
      expect(document.body).toHaveTextContent('先恢复，再更改')
      expect(screen.queryByRole('button', { name: copy.save })).toBeNull()
      await user.click(start())
      expect(fake.fromItem.count + fake.fromSession.count).toBe(0)
      // What was analyzed before can still be read.
      await user.click(within(rows()[0]!).getAllByRole('button')[0]!)
      expect(rows()[0]).toHaveTextContent(old.content)
    }
  )

  it('does not change a dismissed paper, which can be analyzed', async () => {
    await show(item(), {
      prepare: (library) => library.put(KEY, { marks: { dismissed: true } })
    })
    expect(canStart()).toBe(true)
  })

  it('is not called unsaved while its marks are unknown', async () => {
    await show(code, {
      prepare: (library) => {
        library.states.auto = null
        library.work.auto = null
      }
    })
    expect(canStart()).toBe(false)
    expect(document.body).toHaveTextContent(copy.unchecked)
    expect(document.body).not.toHaveTextContent(copy.saveFirst)
  })
})
