// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { weeklyCopy } from '../copy/weekly'
import { listCopy, PAGE_NAMES, readerCopy } from '../copy/common'
import { renderApp } from '../unifiedApp.testSupport'
import { FakeReader, flush, refuse } from './fakeReader.testSupport'
import { edition, paper, report } from './today.testSupport'

/**
 * Another process has written, and the marks cannot be read again. The list and its numbers stay as
 * they were confirmed last, but nothing can be written from them.
 */

const IDS = ['2601.00001', '2601.00002', '2601.00003'] as const
const [ONE, TWO, THREE] = IDS

type Page = 'today' | 'weekly'
const PAGES = ['today', 'weekly'] as const

const list = () => within(screen.getByRole('region', { name: listCopy.region }))
const row = (id: string) => list().getByRole('button', { name: new RegExp(`^Paper ${id}`, 'u') })
const item = (id: string) => within(row(id).closest('li')!)
const rowNames = () =>
  list()
    .queryAllByRole('listitem')
    .map((one) => one.querySelector('[data-paper]')?.getAttribute('data-paper'))
const chip = (name: string) => list().getByRole('button', { name: new RegExp(`^${name}`, 'u') })
const chips = () =>
  within(list().getByRole('group', { name: listCopy.filters }))
    .getAllByRole('button')
    .map((one) => one.textContent)
const today = () => screen.getByRole('button', { name: /^今日/u })
const notice = () => list().queryByText(listCopy.stateFailed, { exact: false })
const settled = () => act(flush)

const NUMBERS = ['全部 2', '直接相关 2', '相邻 0', '未读 2']
/** What stays: only the number of unread papers says more than the library knows. */
const STAYING = ['全部 2', '直接相关 2', '相邻 0', '未读']

/** Three papers in every edition of both pages, and the first one is dismissed. */
async function openPage(page: Page) {
  const synthetic = new FakeReader()
  synthetic.report.auto = ({ kind, date }) =>
    report(edition({ kind, papers: IDS.map((id) => paper(id)), ...(date ? { date } : {}) }))
  synthetic.mark({ [ONE]: { dismissed: true } })
  const app = renderApp(synthetic)
  await settled()
  if (page === 'weekly') {
    await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.weekly }))
    await settled()
  }
  const { library } = synthetic
  const { states } = library
  const answer = states.auto!
  const focus = () =>
    act(async () => {
      window.dispatchEvent(new Event('focus'))
      await flush()
    })
  const retry = async () => {
    await app.user.click(list().getByRole('button', { name: listCopy.retry }))
    await settled()
  }
  return {
    ...app,
    synthetic,
    library,
    states,
    focus,
    retry,
    answers: () => (states.auto = answer),
    /** The next `count` reads have no answer. */
    failNext: (count: number) => {
      let left = count
      states.auto = (keys) => (left-- > 0 ? refuse() : answer(keys))
    }
  }
}

/** The page looks as before, but it says that something could not be read. */
function expectLastConfirmed(page: Page): void {
  expect(rowNames()).toEqual([TWO, THREE])
  expect(list().getByText(/，已忽略 1 篇$/u)).toBeVisible()
  if (page === 'today') {
    expect(chips()).toEqual(STAYING)
    expect(chip('未读')).toBeDisabled()
  }
  expect(today()).not.toHaveTextContent(/\d/u)
  expect(notice()).toBeVisible()
  // The star, the clock and the button that dismisses. The title can still open the paper.
  for (const id of [TWO, THREE]) {
    const [title, ...marks] = item(id).getAllByRole('button')
    expect(title).toBeEnabled()
    const buttons = marks.filter((one) => one.closest('.tr-marks'))
    expect(buttons).toHaveLength(3)
    for (const button of buttons) expect(button).toBeDisabled()
  }
}
/** Nothing says how many are left or how many are dismissed. */
function expectNoNumbers(page: Page): void {
  expect(list().queryByText(/已忽略/u)).toBeNull()
  if (page === 'today') expect(chips()).toEqual(['全部', '直接相关', '相邻', '未读'])
}
function expectAllListed(page: Page): void {
  expect(rowNames()).toEqual(IDS)
  expectNoNumbers(page)
}

describe.each(PAGES)('marks that cannot be read again on the page %s', (page) => {
  it.each([1, Infinity])('keep the list and its numbers when %d reads fail', async (count) => {
    const { synthetic, library, states, failNext, focus, answers, retry, command } =
      await openPage(page)
    expect(rowNames()).toEqual([TWO, THREE])
    if (page === 'today') expect(chips()).toEqual(NUMBERS)
    const reads = states.count
    failNext(count)
    library.changeOutside(() => synthetic.mark({ [TWO]: { saved: true } }))
    await focus()
    expect(states.count).toBeGreaterThan(reads)
    expectLastConfirmed(page)

    // The commands of the menu write nothing either.
    act(() => row(TWO).focus())
    act(() => command('save-selected'))
    act(() => command('dismiss-selected'))
    await settled()
    expect(library.changes()).toEqual([])
    expectLastConfirmed(page)

    if (count > 1) {
      await retry()
      expectLastConfirmed(page)
    }
    answers()
    await retry()
    expect(rowNames()).toEqual([TWO, THREE])
    expect(notice()).toBeNull()
    expect(item(TWO).getByRole('button', { name: listCopy.unsave })).toBeEnabled()
    if (page === 'today') expect(chips()).toEqual(NUMBERS)
  })

  it('take over what the retry reads', async () => {
    const { synthetic, library, failNext, focus, answers, retry } = await openPage(page)
    failNext(Infinity)
    library.changeOutside(() =>
      synthetic.mark({ [ONE]: { dismissed: false }, [THREE]: { dismissed: true } })
    )
    await focus()
    expectLastConfirmed(page)
    answers()
    await retry()
    expect(rowNames()).toEqual([ONE, TWO])
    // The next failure keeps the new list and not the first one.
    failNext(Infinity)
    library.changeOutside()
    await focus()
    expect(rowNames()).toEqual([ONE, TWO])
    expect(list().getByText(/，已忽略 1 篇$/u)).toBeVisible()
  })

  it('are not kept for another edition, nor when the first one comes back', async () => {
    const { user, library, failNext, focus, answers, retry } = await openPage(page)
    const goTo = async (which: 'older' | 'newer') => {
      const name =
        page === 'today'
          ? which === 'older'
            ? '2026年12月19日'
            : '2026年12月20日'
          : which === 'older'
            ? weeklyCopy.previous
            : weeklyCopy.next
      await user.click(list().getByRole('button', { name }))
      await settled()
    }
    failNext(Infinity)
    library.changeOutside()
    await focus()
    expectLastConfirmed(page)
    await goTo('older')
    expectAllListed(page)
    expect(notice()).toBeVisible()
    await goTo('newer')
    expectAllListed(page)
    answers()
    await retry()
    expect(rowNames()).toEqual([TWO, THREE])
    expect(list().getByText(/，已忽略 1 篇$/u)).toBeVisible()
  })

  it('are not a choice that was only on screen and that nobody could confirm', async () => {
    const { user, library, failNext } = await openPage(page)
    library.change.auto = null
    await user.click(item(TWO).getByRole('button', { name: readerCopy.dismiss }))
    expect(rowNames()).toEqual([THREE])
    failNext(Infinity)
    library.change.last.fail()
    await settled()
    await settled()
    expect(rowNames()).toEqual([TWO, THREE])
    expect(item(TWO).getAllByRole('button').at(-1)).toBeDisabled()
    expectNoNumbers(page)
    expect(notice()).toBeVisible()
  })

  it.each([true, false])(
    'do not count a dismissal without an answer; stored: %s',
    async (isStored) => {
      const { user, library, failNext, command, answers, retry } = await openPage(page)
      const facts = list()
        .getByText(/，已忽略 1 篇$/u)
        .textContent!.split('，已忽略')[0]!
      library.change.auto = (change) => {
        if (isStored) library.commit(change)
        return refuse()
      }
      failNext(Infinity)
      await user.click(item(TWO).getByRole('button', { name: readerCopy.dismiss }))
      await settled()
      await settled()
      expect(library.marks(arxivKey(TWO)).dismissed).toBe(isStored)
      const expectUnknown = () => {
        // The first one was confirmed before and stays away; the numbers of the report stay.
        expect(rowNames()).toEqual([TWO, THREE])
        expectNoNumbers(page)
        expect(list().getByText(facts, { exact: true })).toBeVisible()
        expect(notice()).toBeVisible()
        const marks = item(TWO)
          .getAllByRole('button')
          .filter((one) => one.closest('.tr-marks'))
        expect(marks).toHaveLength(3)
        for (const button of marks) expect(button).toBeDisabled()
      }
      expectUnknown()
      act(() => row(TWO).focus())
      act(() => command('save-selected'))
      act(() => command('dismiss-selected'))
      await settled()
      expect(library.change.count).toBe(1)
      await retry()
      expectUnknown()

      answers()
      await retry()
      expect(notice()).toBeNull()
      expect(rowNames()).toEqual(isStored ? [THREE] : [TWO, THREE])
      const left = isStored ? 1 : 2
      expect(list().getByText(`${facts}，已忽略 ${3 - left} 篇`)).toBeVisible()
      if (page === 'today')
        expect(chips()).toEqual([`全部 ${left}`, `直接相关 ${left}`, '相邻 0', `未读 ${left}`])
    }
  )

  it('stay when undo comes too late, because somebody else has written', async () => {
    const { user, library, failNext, focus, command } = await openPage(page)
    await user.click(item(TWO).getByRole('button', { name: readerCopy.dismiss }))
    await settled()
    failNext(Infinity)
    library.changeOutside()
    await focus()
    expect(rowNames()).toEqual([THREE])
    act(() => command('undo'))
    await settled()
    expect(library.undo.count).toBe(0)
    expect(rowNames()).toEqual([THREE])
    expect(list().getByText(/，已忽略 2 篇$/u)).toBeVisible()
  })

  it('do not hide a paper that undo brought back but nobody could read', async () => {
    const { user, library, states, focus, command, answers, retry } = await openPage(page)
    await user.click(item(TWO).getByRole('button', { name: readerCopy.dismiss }))
    await settled()
    const takeBack = library.undo.auto!
    library.undo.auto = async (id) => {
      const reply = await takeBack(id)
      // The same answer says that another process has written, too.
      library.changeOutside()
      return { ...reply, status: library.status }
    }
    states.auto = refuse
    act(() => command('undo'))
    await settled()
    await settled()
    expect(library.marks(arxivKey(TWO)).dismissed).toBe(false)
    // The paper that nobody touched stays away, and no number is told.
    expect(rowNames()).toEqual([TWO, THREE])
    expect(list().queryByText(/已忽略/u)).toBeNull()
    expect(notice()).toBeVisible()
    answers()
    await focus()
    await retry()
    expect(rowNames()).toEqual([TWO, THREE])
    expect(list().getByText(/，已忽略 1 篇$/u)).toBeVisible()
  })
})
