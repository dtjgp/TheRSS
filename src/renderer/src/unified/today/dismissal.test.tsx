// @vitest-environment jsdom

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ReportReaderResult } from '../../../../shared/reportReader'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { dismissedCopy } from '../copy/today'
import { weeklyCopy } from '../copy/weekly'
import { libraryCopy, listCopy, messageCopy, PAGE_NAMES, readerCopy } from '../copy/common'
import { renderApp } from '../unifiedApp.testSupport'
import { FakeReader, flush, refuse } from './fakeReader.testSupport'
import { pressNo, pressOn } from './press.testSupport'
import { edition, note, paper, report } from './today.testSupport'

const IDS = ['2601.00001', '2601.00002', '2601.00003'] as const
const [ONE, TWO, THREE] = IDS

/** Both report pages list the same three papers. */
function threePapers(extra: Partial<ReportReaderResult> = {}): FakeReader {
  const reader = new FakeReader()
  reader.report.auto = ({ kind, date, arxivId }) =>
    report(
      edition({
        kind,
        papers: IDS.map((id) => paper(id)),
        ...extra,
        ...(date ? { date } : {}),
        ...(arxivId ? { note: note(arxivId) } : {})
      })
    )
  return reader
}

const list = () => within(screen.getByRole('region', { name: listCopy.region }))
const title = () => list().getByRole('heading', { level: 1 })
const row = (id: string) => list().getByRole('button', { name: new RegExp(`^Paper ${id}`, 'u') })
const item = (id: string) => within(row(id).closest('li')!)
const dismissButton = (id: string) => item(id).getByRole('button', { name: readerCopy.dismiss })
const rowNames = () =>
  list()
    .queryAllByRole('listitem')
    .map((one) => one.querySelector('[data-paper]')?.getAttribute('data-paper'))
const filter = (name: string) => list().getByRole('button', { name: new RegExp(`^${name}`, 'u') })
const reader = () => screen.queryByRole('region', { name: readerCopy.paperRegion })
const inReader = () => within(reader()!)
const undoButton = () => screen.getByRole('button', { name: messageCopy.undo })
const settled = () => act(flush)
const today = () => screen.getByRole('button', { name: /^今日/u })

async function openPage(
  page: 'today' | 'weekly',
  synthetic = threePapers()
): Promise<ReturnType<typeof renderApp>> {
  const app = renderApp(synthetic)
  await settled()
  if (page === 'weekly') {
    await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.weekly }))
    await settled()
  }
  return app
}

/** The whole application, so the messages and the undo are the real ones. */
describe.each(['today', 'weekly'] as const)('dismissing on the page %s', (page) => {
  it('hides the row, moves to the next one, and undo brings it back to its place', async () => {
    const { user, reader: synthetic } = await openPage(page)
    await user.click(dismissButton(TWO))
    expect(rowNames()).toEqual([ONE, THREE])
    expect(row(THREE)).toHaveFocus()
    expect(await screen.findByText(libraryCopy.marks.dismissed.on)).toBeVisible()
    expect(row(THREE)).toHaveFocus()
    act(() => row(ONE).focus())
    fireEvent.click(undoButton())
    await settled()
    expect(rowNames()).toEqual(IDS)
    expect(row(ONE)).toHaveFocus()
    expect(reader()).toBeNull()
    expect(synthetic.marks(TWO).dismissed).toBe(false)
  })

  it('moves to the row before after the last one, and to the title when none is left', async () => {
    const { user } = await openPage(page)
    await user.click(dismissButton(THREE))
    expect(row(TWO)).toHaveFocus()
    await user.click(dismissButton(TWO))
    expect(row(ONE)).toHaveFocus()
    await user.click(dismissButton(ONE))
    expect(title()).toHaveFocus()
    expect(list().getByRole('heading', { name: dismissedCopy.edition.heading })).toBeVisible()
    expect(list().getByText(dismissedCopy.edition.text!)).toBeVisible()
    expect(list().queryByText(listCopy.noMatch)).toBeNull()
    expect(list().getByRole('button', { name: listCopy.fullReport })).toBeVisible()
    expect(list().getByText(/，已忽略 3 篇$/u)).toBeVisible()
  })

  it.each(['the menu “more”', 'the command', 'the context menu of its row'])(
    'closes the reader of the paper when it is dismissed with %s',
    async (way) => {
      const { user, command } = await openPage(page)
      await user.click(row(TWO))
      await settled()
      if (way === 'the command') act(() => command('dismiss-selected'))
      else {
        if (way === 'the menu “more”')
          await user.click(inReader().getByRole('button', { name: readerCopy.more }))
        else await user.pointer({ keys: '[MouseRight]', target: row(TWO) })
        await user.click(screen.getByRole('menuitem', { name: readerCopy.dismiss }))
      }
      await settled()
      expect(reader()).toBeNull()
      expect(rowNames()).toEqual([ONE, THREE])
      expect(row(THREE)).toHaveFocus()
      await user.click(undoButton())
      await settled()
      expect(rowNames()).toEqual(IDS)
      expect(reader()).toBeNull()
    }
  )

  it('moves to the title when the reader closes and no row is left', async () => {
    const synthetic = threePapers({ papers: [paper(ONE)] })
    const { user } = await openPage(page, synthetic)
    await user.click(row(ONE))
    await settled()
    await user.click(inReader().getByRole('button', { name: readerCopy.more }))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.dismiss }))
    await settled()
    expect(reader()).toBeNull()
    expect(title()).toHaveFocus()
  })

  it('leaves the reader of another paper open', async () => {
    const { user } = await openPage(page)
    await user.click(row(ONE))
    await settled()
    await user.pointer({ keys: '[MouseRight]', target: row(TWO) })
    await user.click(screen.getByRole('menuitem', { name: readerCopy.dismiss }))
    await settled()
    expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent(ONE)
    expect(rowNames()).toEqual([ONE, THREE])
    expect(row(THREE)).toHaveFocus()
    // The steps in the reader follow the rows that are left.
    await user.click(inReader().getByRole('button', { name: readerCopy.next }))
    await settled()
    expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent(THREE)
  })

  it('brings the row back when nothing was stored, and does not open the reader', async () => {
    const { user, reader: synthetic } = await openPage(page)
    await user.click(row(TWO))
    await settled()
    synthetic.library.change.auto = null
    await user.click(inReader().getByRole('button', { name: readerCopy.more }))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.dismiss }))
    expect(rowNames()).toEqual([ONE, THREE])
    act(() => title().focus())
    synthetic.library.change.last.reply({
      ...synthetic.library.reply(null),
      value: { result: 'failed', problem: 'busy' }
    })
    await settled()
    expect(rowNames()).toEqual(IDS)
    expect(screen.getByText(libraryCopy.notSaved)).toBeVisible()
    expect(reader()).toBeNull()
    expect(title()).toHaveFocus()
  })

  it('has all buttons in a row, and they change the same work everywhere', async () => {
    const { user, reader: synthetic } = await openPage(page)
    await user.click(item(ONE).getByRole('button', { name: listCopy.save }))
    await user.click(item(ONE).getByRole('button', { name: listCopy.queue }))
    await settled()
    expect(synthetic.marks(ONE)).toMatchObject({ saved: true, queued: true, read: false })
    expect(reader()).toBeNull()
    const other = page === 'today' ? PAGE_NAMES.weekly : PAGE_NAMES.today
    await user.click(screen.getByRole('button', { name: new RegExp(`^${other}`, 'u') }))
    await settled()
    expect(item(ONE).getByRole('button', { name: listCopy.unsave })).toBeVisible()
    await user.click(item(ONE).getByRole('button', { name: listCopy.unqueue }))
    await user.click(dismissButton(ONE))
    await settled()
    const first = page === 'today' ? PAGE_NAMES.today : PAGE_NAMES.weekly
    await user.click(screen.getByRole('button', { name: new RegExp(`^${first}`, 'u') }))
    await settled()
    expect(rowNames()).toEqual([TWO, THREE])
    expect(synthetic.marks(ONE)).toEqual({
      saved: true,
      queued: false,
      read: false,
      dismissed: true
    })
  })

  it('shows every paper while the library cannot be read', async () => {
    const synthetic = threePapers()
    synthetic.mark({ [ONE]: { dismissed: true } })
    synthetic.library.states.auto = refuse
    await openPage(page, synthetic)
    expect(rowNames()).toEqual(IDS)
    expect(list().queryByText(/已忽略/u)).toBeNull()
  })

  it('moves on when another process dismissed the row that has the focus', async () => {
    const synthetic = threePapers()
    const { user } = await openPage(page, synthetic)
    await user.click(row(TWO))
    await settled()
    synthetic.library.changeOutside(() => synthetic.mark({ [TWO]: { dismissed: true } }))
    await user.click(inReader().getByRole('button', { name: listCopy.save }))
    await settled()
    // Nobody dismissed it here, so the reader stays and tells what has happened.
    expect(rowNames()).toEqual([ONE, THREE])
    expect(inReader().getByRole('button', { name: readerCopy.restore })).toBeVisible()
    await user.keyboard('{Escape}')
    expect(reader()).toBeNull()
    expect(title()).toHaveFocus()
    act(() => row(ONE).focus())
    act(() => synthetic.library.changeOutside(() => synthetic.mark({ [ONE]: { dismissed: true } })))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await flush()
    })
    await waitFor(() => expect(rowNames()).toEqual([THREE]))
    expect(row(THREE)).toHaveFocus()
  })
})

describe.each(['today', 'weekly'] as const)('another format on the page %s', (page) => {
  it('can be left when all its papers are dismissed', async () => {
    const synthetic = threePapers()
    const auto = synthetic.report.auto!
    synthetic.report.auto = (request) =>
      request.format === 'markdown'
        ? report(edition({ kind: request.kind, format: 'markdown', papers: [paper(TWO)] }))
        : auto(request)
    synthetic.mark({ [TWO]: { dismissed: true } })
    const { user } = await openPage(page, synthetic)
    expect(rowNames()).toEqual([ONE, THREE])
    await user.click(row(ONE))
    await settled()
    await user.click(inReader().getByRole('button', { name: readerCopy.more }))
    await user.click(screen.getByRole('menuitemradio', { name: /Markdown/u }))
    await settled()
    expect(reader()).toBeNull()
    expect(rowNames()).toEqual([])
    expect(list().getByRole('heading', { name: dismissedCopy.edition.heading })).toBeVisible()
    await user.click(list().getByRole('button', { name: listCopy.resetFormat }))
    await settled()
    expect(rowNames()).toEqual([ONE, THREE])
    expect(synthetic.marks(TWO).dismissed).toBe(true)
    expect(synthetic.save.count).toBe(0)
    expect(title()).toHaveFocus()
  })

  it('is not offered when nobody chose one', async () => {
    const synthetic = threePapers({ papers: [paper(ONE)] })
    synthetic.mark({ [ONE]: { dismissed: true } })
    await openPage(page, synthetic)
    expect(list().getByRole('heading', { name: dismissedCopy.edition.heading })).toBeVisible()
    expect(list().queryByRole('button', { name: listCopy.resetFormat })).toBeNull()
  })
})

describe('a weekly report whose papers are all dismissed', () => {
  const PAIR = [paper(ONE), paper(TWO)]
  const identified = dismissedCopy.identified.heading
  const heading = (name: string) => list().queryByRole('heading', { name })
  const open = async (extra: Partial<ReportReaderResult>) => {
    const synthetic = threePapers({ papers: PAIR, ...extra })
    synthetic.mark({ [ONE]: { dismissed: true }, [TWO]: { dismissed: true } })
    await openPage('weekly', synthetic)
    expect(rowNames()).toEqual([])
    expect(list().getByText(dismissedCopy.identified.text!)).toBeVisible()
  }

  it.each<[string, Partial<ReportReaderResult>, string]>([
    [
      'is partial and records more',
      { status: 'partial', selected: 3 },
      '报告记录推荐精读 3 篇，识别出 2 篇，已忽略 2 篇'
    ],
    ['only records more', { selected: 3 }, '报告记录推荐精读 3 篇，识别出 2 篇，已忽略 2 篇'],
    [
      'is partial and records no number',
      { status: 'partial', selected: null },
      '推荐精读 2 篇，已忽略 2 篇'
    ]
  ])('speaks only of the identified ones when it %s', async (_name, extra, summary) => {
    await open(extra)
    expect(heading(identified)).toBeVisible()
    expect(heading(dismissedCopy.edition.heading)).toBeNull()
    expect(list().getByText(summary)).toBeVisible()
    const isPartial = extra.status === 'partial'
    expect(list().queryByText(weeklyCopy.partial, { exact: false }) !== null).toBe(isPartial)
    const reason = list().queryByRole('button', { name: weeklyCopy.showReason })
    expect(reason !== null).toBe(isPartial)
  })

  it.each([
    ['as many', 2],
    ['no number', null],
    ['fewer', 1]
  ])('speaks of all papers when it is complete and records %s', async (_name, selected) => {
    await open({ selected })
    expect(heading(dismissedCopy.edition.heading)).toBeVisible()
    expect(heading(identified)).toBeNull()
  })
})

describe('the numbers of today', () => {
  it('leave out dismissed papers, but the scan keeps its facts', async () => {
    const synthetic = threePapers({
      papers: [paper(ONE), paper(TWO, { priority: 'adjacent' }), paper(THREE)]
    })
    synthetic.mark({ [ONE]: { dismissed: true } })
    const { user } = await openPage('today', synthetic)
    expect(rowNames()).toEqual([TWO, THREE])
    expect(list().getByText('扫描 18 篇，入选 3 篇，已忽略 1 篇')).toBeVisible()
    expect(filter('全部')).toHaveTextContent('全部 2')
    expect(filter('直接相关')).toHaveTextContent('直接相关 1')
    expect(filter('未读')).toHaveTextContent('未读 2')
    expect(today()).toHaveTextContent('2')
    await user.click(dismissButton(THREE))
    await settled()
    expect(today()).toHaveTextContent('1')
    // A filter without papers is not the same as an edition without them.
    await user.click(filter('直接相关'))
    expect(list().getByText(listCopy.noMatch)).toBeVisible()
    expect(list().queryByText(dismissedCopy.edition.heading)).toBeNull()
  })

  it('moves to the next unread row when a paper of the unread list is dismissed', async () => {
    const { user } = await openPage('today')
    await user.click(filter('未读'))
    await user.click(row(ONE))
    await settled()
    await user.click(row(TWO))
    await settled()
    // Both are read now, and only the open reader keeps them in the list.
    await user.click(inReader().getByRole('button', { name: readerCopy.more }))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.dismiss }))
    await settled()
    expect(rowNames()).toEqual([THREE])
    expect(row(THREE)).toHaveFocus()
  })
})

describe('numbers that the marks can change', () => {
  /** Answers every read of marks that still waits. */
  const answer = async ({ library }: FakeReader) => {
    library.states.auto = (keys) => library.reply(keys.map(library.stateOf))
    for (const call of library.states.calls)
      call.reply(library.reply(call.args.map(library.stateOf)))
    await settled()
  }
  const chips = () =>
    within(list().getByRole('group', { name: listCopy.filters }))
      .getAllByRole('button')
      .map((chip) => chip.textContent)
  const NO_NUMBERS = ['全部', '直接相关', '相邻', '未读']
  const NUMBERS = ['全部 2', '直接相关 2', '相邻 0', '未读 2']
  const oneDismissed = () => {
    const synthetic = threePapers()
    synthetic.mark({ [ONE]: { dismissed: true } })
    return synthetic
  }

  it('are left out of today until the marks were read once', async () => {
    const synthetic = oneDismissed()
    synthetic.library.states.auto = null
    await openPage('today', synthetic)
    expect(rowNames()).toEqual(IDS)
    expect(chips()).toEqual(NO_NUMBERS)
    expect(list().getByText('扫描 18 篇，入选 3 篇')).toBeVisible()
    expect(today()).not.toHaveTextContent(/\d/u)
    await answer(synthetic)
    expect(rowNames()).toEqual([TWO, THREE])
    expect(chips()).toEqual(NUMBERS)
    expect(list().getByText('扫描 18 篇，入选 3 篇，已忽略 1 篇')).toBeVisible()
  })

  it('are left out after a failed first read, with the usual notice and its retry', async () => {
    const synthetic = oneDismissed()
    synthetic.library.states.auto = refuse
    const { user } = await openPage('today', synthetic)
    expect(rowNames()).toEqual(IDS)
    expect(chips()).toEqual(NO_NUMBERS)
    expect(list().getByText(listCopy.stateFailed, { exact: false })).toBeVisible()
    synthetic.library.states.auto = (keys) =>
      synthetic.library.reply(keys.map(synthetic.library.stateOf))
    await user.click(list().getByRole('button', { name: listCopy.retry }))
    await settled()
    expect(chips()).toEqual(NUMBERS)
  })

  it.each(['today', 'weekly'] as const)(
    'stay on the page %s while the marks are read again',
    async (page) => {
      const synthetic = oneDismissed()
      await openPage(page, synthetic)
      const { states } = synthetic.library
      const reads = states.count
      states.auto = null
      synthetic.library.changeOutside(() => synthetic.mark({ [ONE]: { dismissed: false } }))
      await act(async () => {
        window.dispatchEvent(new Event('focus'))
        await flush()
      })
      expect(states.count).toBeGreaterThan(reads)
      expect(rowNames()).toEqual([TWO, THREE])
      expect(list().getByText(/，已忽略 1 篇$/u)).toBeVisible()
      if (page === 'today') expect(chips()).toEqual(NUMBERS)
      await answer(synthetic)
      expect(rowNames()).toEqual(IDS)
      expect(list().queryByText(/已忽略/u)).toBeNull()
    }
  )

  it('are left out of the weekly summary while only some papers are known', async () => {
    const synthetic = oneDismissed()
    const { library } = synthetic
    const unknown = arxivKey(TWO)
    library.states.auto = (keys) =>
      library.reply(keys.filter((key) => key !== unknown).map(library.stateOf))
    await openPage('weekly', synthetic)
    expect(rowNames()).toEqual([TWO, THREE])
    expect(list().getByText('推荐精读 3 篇')).toBeVisible()
    expect(list().queryByText(/已忽略/u)).toBeNull()
  })
})

describe('a source date that names a dismissed paper', () => {
  const open = async () => {
    const synthetic = threePapers({
      papers: IDS.map((id) => paper(id, { sourceDate: '2026-12-19' }))
    })
    const app = await openPage('weekly', synthetic)
    await app.user.click(row(ONE))
    await settled()
    // Dismissed elsewhere while its weekly reader is open.
    synthetic.library.changeOutside(() => synthetic.mark({ [ONE]: { dismissed: true } }))
    await app.user.click(
      inReader().getByRole('button', { name: readerCopy.fromDaily('2026-12-19') })
    )
    await settled()
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await flush()
    })
    return { ...app, synthetic }
  }

  it('opens the daily edition as usual, says so, and can restore it', async () => {
    const { user, synthetic } = await open()
    expect(title()).toHaveTextContent('12月19日')
    expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent(ONE)
    await waitFor(() => expect(rowNames()).toEqual([TWO, THREE]))
    expect(list().getByText(new RegExp(dismissedCopy.openPaper, 'u'))).toBeVisible()
    expect(inReader().getByRole('button', { name: readerCopy.previous })).toBeDisabled()
    await user.click(list().getByRole('button', { name: readerCopy.restore }))
    await settled()
    expect(rowNames()).toEqual(IDS)
    expect(list().queryByText(new RegExp(dismissedCopy.openPaper, 'u'))).toBeNull()
    expect(reader()).not.toBeNull()
    expect(title()).toHaveFocus()
    // Taking the restoring back is no new dismissal, so the reader stays.
    await user.click(undoButton())
    await settled()
    expect(synthetic.marks(ONE).dismissed).toBe(true)
    expect(rowNames()).toEqual([TWO, THREE])
    expect(reader()).not.toBeNull()
  })

  it('keeps the reader when restoring was not stored', async () => {
    const { user, synthetic } = await open()
    await waitFor(() => expect(rowNames()).toEqual([TWO, THREE]))
    synthetic.library.change.auto = (_change) => ({
      ...synthetic.library.reply(null),
      value: { result: 'failed', problem: 'busy' }
    })
    await user.click(inReader().getByRole('button', { name: readerCopy.restore }))
    await settled()
    expect(rowNames()).toEqual([TWO, THREE])
    expect(reader()).not.toBeNull()
    expect(screen.getByText(libraryCopy.notSaved)).toBeVisible()
  })
})

describe('one press', () => {
  /** The first click makes its button disappear, and the second one meets the star of a row. */
  const doubleClick = async (first: HTMLElement, second: () => HTMLElement) => {
    pressNo(1, first)
    await settled()
    expect(first).not.toBeInTheDocument()
    // Even a third click still belongs to the first one.
    await pressOn(second, settled)
  }
  const star = (id: string) => item(id).getByRole('button', { name: listCopy.save })
  const clock = (id: string) => item(id).getByRole('button', { name: listCopy.queue })
  const NONE = { saved: false, queued: false }
  const ofUser = ({ library }: FakeReader) =>
    library.changes().filter((change) => change.kind !== 'mark' || change.by === 'user')

  describe.each(['today', 'weekly'] as const)('and its second click on the page %s', (page) => {
    it.each([
      ['star', star],
      ['clock', clock]
    ])('changes no %s after the context menu dismissed a paper', async (_name, mark) => {
      const { user, reader: synthetic } = await openPage(page)
      await user.pointer({ keys: '[MouseRight]', target: row(ONE) })
      await doubleClick(screen.getByRole('menuitem', { name: readerCopy.dismiss }), () => mark(TWO))
      expect(synthetic.marks(ONE)).toMatchObject({ ...NONE, dismissed: true })
      expect(synthetic.marks(TWO)).toMatchObject({ ...NONE, dismissed: false })
      expect(ofUser(synthetic)).toHaveLength(1)
      // The next press is a new one, and it can switch as fast as the user wants.
      fireEvent.click(mark(TWO), { detail: 1 })
      expect(ofUser(synthetic)).toHaveLength(2)
    })

    it('changes no star after the reader dismissed its paper', async () => {
      const { user, reader: synthetic } = await openPage(page)
      await user.click(row(ONE))
      await settled()
      await user.click(inReader().getByRole('button', { name: readerCopy.more }))
      await doubleClick(screen.getByRole('menuitem', { name: readerCopy.dismiss }), () => star(TWO))
      expect(reader()).toBeNull()
      expect(ofUser(synthetic)).toHaveLength(1)
    })

    it('changes no star after the button for undo is gone', async () => {
      const { user, reader: synthetic } = await openPage(page)
      await user.click(dismissButton(ONE))
      await settled()
      await doubleClick(undoButton(), () => star(ONE))
      expect(synthetic.marks(ONE)).toMatchObject({ ...NONE, dismissed: false })
      expect(ofUser(synthetic)).toHaveLength(1)
    })

    it('changes no star after a paper was restored above the list', async () => {
      const { user, reader: synthetic } = await openPage(page)
      await user.click(row(ONE))
      await settled()
      synthetic.library.changeOutside(() => synthetic.mark({ [ONE]: { dismissed: true } }))
      await act(async () => {
        window.dispatchEvent(new Event('focus'))
        await flush()
      })
      await doubleClick(list().getByRole('button', { name: readerCopy.restore }), () => star(ONE))
      expect(synthetic.marks(ONE)).toMatchObject({ ...NONE, dismissed: false })
      expect(ofUser(synthetic)).toHaveLength(1)
    })
  })

  it('changes no star after the filter was removed', async () => {
    const { user, reader: synthetic } = await openPage('today')
    await user.click(filter('相邻'))
    await doubleClick(list().getByRole('button', { name: listCopy.showAll }), () => star(TWO))
    expect(ofUser(synthetic)).toEqual([])
  })

  it.each(['today', 'weekly'] as const)(
    'leaves the focus on the next title of the page %s, and Enter opens that one',
    async (page) => {
      const { user, reader: synthetic } = await openPage(page)
      pressNo(1, dismissButton(ONE))
      expect(row(TWO)).toHaveFocus()
      await pressOn(() => dismissButton(TWO), settled)
      expect(row(TWO)).toHaveFocus()
      await user.keyboard('{Enter}')
      await settled()
      expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent(TWO)
      expect(ofUser(synthetic)).toHaveLength(1)
      // Escape leads back to the row, also right after such a press.
      await user.keyboard('{Escape}')
      expect(row(TWO)).toHaveFocus()
    }
  )

  it.each(['today', 'weekly'] as const)(
    'leaves the command to the row with the focus on the page %s',
    async (page) => {
      const { user, reader: synthetic, command } = await openPage(page)
      await user.pointer({ keys: '[MouseRight]', target: row(ONE) })
      pressNo(1, screen.getByRole('menuitem', { name: readerCopy.dismiss }))
      expect(row(TWO)).toHaveFocus()
      await pressOn(() => star(THREE), settled)
      act(() => command('save-selected'))
      await settled()
      expect(synthetic.marks(TWO).saved).toBe(true)
      expect(synthetic.marks(THREE).saved).toBe(false)
    }
  )

  it('keeps the title when the rest of the clicks meets an empty place', async () => {
    await openPage('today', threePapers({ papers: [paper(ONE)] }))
    pressNo(1, dismissButton(ONE))
    expect(title()).toHaveFocus()
    await pressOn(
      () => list().getByRole('heading', { name: dismissedCopy.edition.heading }),
      settled
    )
    expect(title()).toHaveFocus()
  })

  it.each(['today', 'weekly'] as const)('dismisses once on the page %s', async (page) => {
    const { reader: synthetic } = await openPage(page)
    const button = dismissButton(ONE)
    act(() => button.focus())
    fireEvent.keyDown(button, { key: 'Enter' })
    fireEvent.click(button)
    expect(row(TWO)).toHaveFocus()
    // The key is still down, and the next row must not open.
    expect(fireEvent.keyDown(row(TWO), { key: 'Enter', repeat: true })).toBe(false)
    fireEvent.click(dismissButton(TWO), { detail: 2 })
    fireEvent.click(row(TWO).closest('li')!, { detail: 2 })
    fireEvent.click(row(TWO), { detail: 2 })
    await settled()
    expect(rowNames()).toEqual([TWO, THREE])
    expect(reader()).toBeNull()
    expect(synthetic.library.marks(arxivKey(TWO)).dismissed).toBe(false)
  })
})
