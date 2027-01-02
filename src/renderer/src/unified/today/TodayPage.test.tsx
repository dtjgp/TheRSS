// @vitest-environment jsdom

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ReportReaderResult } from '../../../../shared/reportReader'
import {
  libraryCopy,
  emptyEditionCopy,
  failureCopy,
  listCopy,
  noticeCopy,
  PAGE_NAMES,
  readerCopy,
  setupCopy,
  setupMessages,
  shellCopy,
  TAB_NAMES
} from '../copy/common'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { renderApp } from '../unifiedApp.testSupport'
import { FakeReader, flush, refuse } from './fakeReader.testSupport'
import {
  config,
  edition,
  failedEdition,
  note,
  OTHER_SCOPE,
  paper,
  replacedConfig,
  report,
  tokenFor
} from './today.testSupport'

const IDS = ['2601.00001', '2601.00002', '2601.00003'] as const
const [ONE, TWO, THREE] = IDS

/** Three direct papers in one edition; a paper reply adds its note. */
function threePapers(extra: Partial<ReportReaderResult> = {}): FakeReader {
  const reader = new FakeReader()
  const papers = IDS.map((id) => paper(id))
  reader.report.auto = ({ date, arxivId }) =>
    report(
      edition({
        papers,
        ...extra,
        ...(date ? { date } : {}),
        ...(arxivId ? { note: note(arxivId) } : {})
      })
    )
  return reader
}

const showing = (result: ReportReaderResult): FakeReader => {
  const reader = new FakeReader()
  reader.report.auto = () => report(result)
  return reader
}

const list = () => within(screen.getByRole('region', { name: listCopy.region }))
const title = () => list().getByRole('heading', { level: 1 })
const row = (id: string) => list().getByRole('button', { name: new RegExp(`^Paper ${id}`, 'u') })
const rowNames = () =>
  list()
    .queryAllByRole('listitem')
    .map((item) => item.querySelector('[data-paper]')?.getAttribute('data-paper'))
const filter = (name: string) => list().getByRole('button', { name: new RegExp(`^${name}`, 'u') })
const reader = () => screen.queryByRole('region', { name: readerCopy.paperRegion })
const inReader = () => within(reader()!)
const settled = async () => {
  await screen.findByRole('region', { name: listCopy.region })
  await act(flush)
}

describe('the state of an edition', () => {
  it('shows a partial edition with a notice above its papers', async () => {
    renderApp(showing(edition({ status: 'partial' })))
    await settled()
    expect(list().getByText(listCopy.partial)).toBeVisible()
    expect(rowNames()).toHaveLength(2)
  })

  it.each(['no-results', 'no-source'] as const)('explains %s without filters', async (status) => {
    renderApp(showing(edition({ status, papers: [] })))
    await settled()
    const { heading, text } = emptyEditionCopy[status]
    expect(list().getByRole('heading', { name: heading })).toBeVisible()
    expect(list().getByText(text!)).toBeVisible()
    expect(list().queryByRole('group', { name: listCopy.filters })).toBeNull()
  })

  it.each(['missing', 'unavailable', 'invalid'] as const)(
    'names the %s edition and reads the same date again',
    async (status) => {
      const synthetic = showing(failedEdition(status, { date: '2026-12-19' }))
      const { user, container } = renderApp(synthetic)
      await settled()
      const message = failureCopy(status, 'auto', [])
      expect(list().getByRole('heading', { name: message.heading })).toBeVisible()
      expect(title()).toHaveTextContent('12月19日')
      expect(container).not.toHaveTextContent('English service detail')
      synthetic.report.auto = ({ date }) => report(edition(date ? { date } : {}))
      await user.click(list().getByRole('button', { name: listCopy.reload }))
      expect(synthetic.report.last.args.date).toBe('2026-12-19')
      expect(await screen.findAllByRole('listitem')).toHaveLength(2)
      expect(title()).toHaveFocus()
    }
  )

  it('shows a failed request without the raw error', async () => {
    const synthetic = new FakeReader()
    synthetic.report.auto = refuse
    const { container } = renderApp(synthetic)
    await settled()
    expect(list().getByText('读取失败')).toBeVisible()
    expect(container).not.toHaveTextContent(/SQLITE|private/u)
  })

  it('names the searched folders when there is no edition', async () => {
    renderApp(showing(failedEdition('missing', { dates: [], date: null, layout: 'legacy' })))
    await settled()
    expect(title()).toHaveTextContent(PAGE_NAMES.today)
    expect(list().getByText('查找过的位置：Literature/Digests/ArXiv_Daily')).toBeVisible()
  })
})

describe('the rows', () => {
  it('keeps the returned order and shows every label', async () => {
    const papers = [
      paper(THREE, { priority: 'weak' }),
      paper(ONE, { reason: '' }),
      paper(TWO, { priority: 'unclassified' })
    ]
    const synthetic = showing(edition({ papers, scanned: null }))
    synthetic.mark({ [ONE]: { read: true, saved: true } })
    synthetic.library.putNotes(arxivKey(ONE), ['Synthetic'])
    renderApp(synthetic)
    await settled()
    expect(rowNames()).toEqual([THREE, ONE, TWO])
    const [weak, direct, unclassified] = list().getAllByRole('listitem')
    expect(weak).toHaveTextContent(`弱相关 · arXiv ${THREE} · 12月20日`)
    expect(direct).toHaveTextContent(`直接相关 · arXiv ${ONE} · 12月20日 · 有摘记`)
    expect(direct).not.toHaveTextContent('Synthetic reason')
    expect(unclassified).toHaveTextContent('未分类')
    expect(row(ONE)).toHaveAccessibleName(/已读/u)
    expect(row(TWO)).toHaveAccessibleName(/未读/u)
    expect(list().getByText('入选 3 篇')).toBeVisible()
    expect(within(direct!).getByRole('button', { name: listCopy.unsave })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(filter('全部')).toHaveTextContent('全部 3')
    expect(filter('相邻')).toHaveTextContent('相邻 0')
    expect(filter('未读')).toHaveTextContent('未读 2')
  })

  it('opens a paper from anywhere in its row, and the star only saves it', async () => {
    const synthetic = threePapers()
    const { user } = renderApp(synthetic)
    await settled()
    await user.click(list().getAllByRole('button', { name: listCopy.save })[1]!)
    expect(reader()).toBeNull()
    expect(synthetic.changes()).toEqual([{ arxivId: TWO, saved: true }])
    await user.click(list().getAllByText('Synthetic reason')[2]!)
    expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent(THREE)
  })

  it('does nothing when the area around a disabled star is pressed', async () => {
    const synthetic = threePapers()
    synthetic.library.states.auto = null
    const { user } = renderApp(synthetic)
    await settled()
    const star = list().getAllByRole('button', { name: libraryCopy.unknownMarks.saved })[0]!
    expect(star).toBeDisabled()
    // The button ignores the pointer while it is disabled, so its surroundings get the press.
    await user.click(star.parentElement!)
    expect(reader()).toBeNull()
    expect(synthetic.report.count).toBe(1)
  })

  it('offers all papers when a filter matches none', async () => {
    const { user } = renderApp(threePapers())
    await settled()
    await user.click(filter('相邻'))
    expect(list().getByText(listCopy.noMatch)).toBeVisible()
    await user.click(list().getByRole('button', { name: listCopy.showAll }))
    expect(rowNames()).toHaveLength(3)
    expect(title()).toHaveFocus()
  })
})

describe('the dates', () => {
  const dates = [
    '2027-01-02',
    '2026-12-31',
    '2026-12-30',
    '2026-12-29',
    '2026-12-28',
    '2026-12-27',
    '2025-11-10'
  ]

  it('shows five editions, the oldest on the left, and every date in the menu', async () => {
    const { user } = renderApp(threePapers({ dates, date: dates[0]! }))
    await settled()
    const strip = within(list().getByRole('group', { name: listCopy.chooseDate }))
    const labels = () =>
      strip
        .getAllByRole('button')
        .slice(0, -1)
        .map((button) => button.textContent)
    expect(labels()).toEqual(['12月28日', '12月29日', '12月30日', '12月31日', '2'])
    expect(title()).toHaveTextContent('1月2日')
    await user.click(filter('相邻'))

    await user.click(strip.getByRole('button', { name: '2026年12月31日' }))
    await act(flush)
    expect(title()).toHaveTextContent('2026年12月31日')
    expect(filter('全部')).toHaveAttribute('aria-pressed', 'true')
    expect(labels()).toContain('1月2日')

    await user.click(strip.getByRole('button', { name: listCopy.moreDates }))
    const items = screen.getAllByRole('menuitemradio')
    expect(items).toHaveLength(dates.length)
    expect(items[1]).toHaveFocus()
    await user.click(items.at(-1)!)
    await act(flush)
    expect(title()).toHaveTextContent('2025年11月10日')
  })

  it('does nothing when the shown date is chosen again', async () => {
    const synthetic = threePapers()
    const { user } = renderApp(synthetic)
    await settled()
    await user.click(filter('直接相关'))
    await user.click(list().getByRole('button', { name: '2026年12月20日' }))
    expect(synthetic.report.count).toBe(1)
    expect(filter('直接相关')).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('the reading state', () => {
  it('hides the unread number and disables its actions when the state cannot be read', async () => {
    const synthetic = threePapers()
    const { user } = renderApp(synthetic)
    await settled()
    await user.click(filter('未读'))
    synthetic.library.states.auto = refuse
    synthetic.library.work.auto = refuse
    synthetic.library.change.auto = refuse
    await user.click(list().getAllByRole('button', { name: listCopy.save })[0]!)
    await waitFor(() => expect(list().getByText(listCopy.stateFailed)).toBeVisible())
    expect(filter('未读')).toBeDisabled()
    expect(filter('未读')).toHaveTextContent(/^未读$/u)
    expect(filter('全部')).toHaveAttribute('aria-pressed', 'true')
    expect(rowNames()).toHaveLength(3)
    // Only the paper of the lost reply is unknown.
    const { saved } = libraryCopy.unknownMarks
    const stars = list().getAllByRole<HTMLButtonElement>('button', {
      name: (name) => name === saved || name === listCopy.save
    })
    expect(stars[0]).toHaveAccessibleName(saved)
    expect(stars.map(({ disabled }) => disabled)).toEqual([true, false, false])
    expect(screen.getByRole('button', { name: /^今日$/u })).toBeVisible()
    await user.click(row(ONE))
    expect(inReader().getByRole('button', { name: saved })).toBeDisabled()

    synthetic.library.states.auto = (keys) =>
      synthetic.library.reply(keys.map(synthetic.library.stateOf))
    await user.click(list().getByRole('button', { name: listCopy.retry }))
    await waitFor(() => expect(filter('未读')).toBeEnabled())
    expect(filter('全部')).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('messages that do not depend on the papers', () => {
  it('does not offer a filter change for an unfinished scan without papers', async () => {
    renderApp(showing(edition({ status: 'partial', papers: [] })))
    await settled()
    expect(list().getByText(listCopy.partial)).toBeVisible()
    expect(list().queryByText(listCopy.noMatch)).toBeNull()
    expect(list().queryByRole('button', { name: listCopy.showAll })).toBeNull()
  })

  it.each([
    ['no-results', edition({ status: 'no-results', papers: [] })],
    ['no-source', edition({ status: 'no-source', papers: [] })],
    ['a damaged edition', failedEdition('invalid', { date: '2026-12-19' })]
  ])('offers to read the state again beside %s', async (_name, result) => {
    const synthetic = showing(result)
    synthetic.library.projects.auto = refuse
    const { user } = renderApp(synthetic)
    await settled()
    await waitFor(() => expect(list().getByText(listCopy.stateFailed)).toBeVisible())
    synthetic.library.projects.auto = () => synthetic.library.reply([])
    await user.click(list().getByRole('button', { name: listCopy.retry }))
    await waitFor(() => expect(list().queryByText(listCopy.stateFailed)).toBeNull())
  })
})

describe('another source', () => {
  const moveTo = (synthetic: FakeReader, result: ReportReaderResult) => {
    synthetic.config.auto = () => config({ sourceScope: OTHER_SCOPE })
    synthetic.report.auto = () => report(result, { sourceScope: OTHER_SCOPE })
  }

  it('does not open its whole report because the old one was open', async () => {
    const synthetic = threePapers()
    const { user } = renderApp(synthetic)
    await settled()
    await user.click(list().getByRole('button', { name: listCopy.fullReport }))
    moveTo(synthetic, edition({ body: 'Report of the other source' }))
    await user.click(row(ONE))
    await act(flush)
    await user.click(list().getByRole('button', { name: listCopy.reload }))
    await act(flush)
    expect(rowNames()).toHaveLength(2)
    expect(screen.queryByRole('region', { name: readerCopy.reportRegion })).toBeNull()
  })

  it('starts with all papers at the top of the list', async () => {
    const synthetic = threePapers()
    const { user, container } = renderApp(synthetic)
    await settled()
    await user.click(filter('直接相关'))
    container.querySelector('.tr-list .tr-scroll')!.scrollTop = 120
    moveTo(synthetic, edition({ papers: [paper(TWO, { priority: 'adjacent' })] }))
    await user.click(row(ONE))
    await act(flush)
    await user.click(list().getByRole('button', { name: listCopy.reload }))
    await act(flush)
    expect(filter('全部')).toHaveAttribute('aria-pressed', 'true')
    expect(rowNames()).toEqual([TWO])
    expect(container.querySelector('.tr-list .tr-scroll')!.scrollTop).toBe(0)
  })
})

describe('closing a paper under the unread filter', () => {
  const openUnread = async (ids: readonly string[], read: readonly string[] = []) => {
    const synthetic = threePapers()
    synthetic.mark(Object.fromEntries(read.map((id) => [id, { read: true }])))
    const { user } = renderApp(synthetic)
    await settled()
    await user.click(filter('未读'))
    await user.click(row(ids[0]!))
    await act(flush)
    for (const id of ids.slice(1)) {
      await user.click(row(id))
      await act(flush)
    }
    return user
  }

  it('keeps the open paper listed and then moves to the next row', async () => {
    const user = await openUnread([ONE])
    expect(rowNames()).toEqual([ONE, TWO, THREE])
    expect(filter('未读')).toHaveTextContent('未读 2')
    await user.keyboard('{Escape}')
    expect(rowNames()).toEqual([TWO, THREE])
    expect(row(TWO)).toHaveFocus()
  })

  it('moves to the previous row after the last one', async () => {
    const user = await openUnread([THREE])
    await user.keyboard('{Escape}')
    expect(row(TWO)).toHaveFocus()
  })

  it('moves to the filter when the list becomes empty', async () => {
    const user = await openUnread([ONE], [TWO, THREE])
    await user.keyboard('{Escape}')
    expect(filter('未读')).toHaveFocus()
  })

  it('keeps every paper of this reading session until the reader closes', async () => {
    const user = await openUnread([ONE, TWO])
    expect(rowNames()).toEqual([ONE, TWO, THREE])
    expect(inReader().getByRole('button', { name: readerCopy.previous })).toBeEnabled()
    await user.click(inReader().getByRole('button', { name: readerCopy.close }))
    expect(rowNames()).toEqual([THREE])
    expect(row(THREE)).toHaveFocus()
  })
})

describe('the reader beside the list', () => {
  it('closes when a new filter leaves the paper out, and keeps the focus on the filter', async () => {
    const { user } = renderApp(threePapers())
    await settled()
    await user.click(row(ONE))
    await act(flush)
    await user.click(filter('直接相关'))
    expect(reader()).not.toBeNull()
    await user.click(filter('相邻'))
    expect(reader()).toBeNull()
    expect(filter('相邻')).toHaveFocus()
  })

  it('closes one layer with each Escape: menu, focus reading, reader', async () => {
    const { user, container } = renderApp(threePapers())
    await settled()
    await user.click(row(TWO))
    await act(flush)
    expect(inReader().getByRole('heading', { level: 1 })).toHaveFocus()
    await user.click(inReader().getByRole('button', { name: readerCopy.focus }))
    expect(container.firstChild).toHaveClass('tr-frame--focus')
    await user.click(inReader().getByRole('button', { name: readerCopy.more }))
    expect(screen.getByRole('menu')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(inReader().getByRole('button', { name: readerCopy.more })).toHaveFocus()
    expect(container.firstChild).toHaveClass('tr-frame--focus')
    await user.keyboard('{Escape}')
    expect(container.firstChild).not.toHaveClass('tr-frame--focus')
    expect(reader()).not.toBeNull()
    fireEvent.keyDown(document.body, { key: 'Escape', isComposing: true })
    fireEvent.keyDown(document.body, { key: 'Escape', keyCode: 229 })
    expect(reader()).not.toBeNull()
    await user.keyboard('{Escape}')
    expect(reader()).toBeNull()
    expect(row(TWO)).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(list().getAllByRole('listitem')).toHaveLength(3)
  })

  it('leaves focus reading when the reader closes', async () => {
    const { user, container } = renderApp(threePapers())
    await settled()
    await user.click(row(TWO))
    await user.click(inReader().getByRole('button', { name: readerCopy.focus }))
    await user.click(inReader().getByRole('button', { name: readerCopy.leaveFocus }))
    await user.click(inReader().getByRole('button', { name: readerCopy.focus }))
    await user.click(inReader().getByRole('button', { name: readerCopy.close }))
    expect(container.firstChild).not.toHaveClass('tr-frame--focus')
  })

  it('returns to the scroll position from before the reader opened', async () => {
    const { user, container } = renderApp(threePapers())
    await settled()
    const scroller = container.querySelector('.tr-list .tr-scroll')!
    scroller.scrollTop = 120
    await user.click(row(TWO))
    scroller.scrollTop = 40
    await user.keyboard('{Escape}')
    expect(scroller.scrollTop).toBe(120)
  })

  it('switches between the whole report and a paper', async () => {
    const { user } = renderApp(threePapers({ body: '# Daily text' }))
    await settled()
    await user.click(row(ONE))
    await act(flush)
    const open = list().getByRole('button', { name: listCopy.fullReport })
    await user.click(open)
    expect(reader()).toBeNull()
    const whole = screen.getByRole('region', { name: readerCopy.reportRegion })
    expect(within(whole).getByText('Daily text')).toBeVisible()
    expect(within(whole).getByText(readerCopy.reportTitle('2026-12-20'))).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(open).toHaveFocus()
    await user.click(open)
    await user.click(row(TWO))
    expect(screen.queryByRole('region', { name: readerCopy.reportRegion })).toBeNull()
    expect(reader()).not.toBeNull()
  })

  it('removes the report when another date is chosen', async () => {
    const { user } = renderApp(threePapers())
    await settled()
    await user.click(list().getByRole('button', { name: listCopy.fullReport }))
    await user.click(list().getByRole('button', { name: '2026年12月19日' }))
    await user.click(list().getByRole('button', { name: '2026年12月20日' }))
    await act(flush)
    expect(screen.queryByRole('region', { name: readerCopy.reportRegion })).toBeNull()
  })

  it('shows all papers when the open one has another relevance after reading again', async () => {
    const synthetic = threePapers()
    const { user } = renderApp(synthetic)
    await settled()
    await user.click(filter('直接相关'))
    synthetic.report.auto = ({ arxivId }) =>
      report(
        edition({
          papers: [paper(ONE, { priority: 'adjacent' }), paper(TWO)],
          editionToken: tokenFor('b'),
          ...(arxivId ? { note: note(arxivId) } : {})
        })
      )
    await user.click(row(ONE))
    await user.click(await screen.findByRole('button', { name: readerCopy.reload }))
    await act(flush)
    expect(filter('全部')).toHaveAttribute('aria-pressed', 'true')
    expect(rowNames()).toEqual([ONE, TWO])
    await user.keyboard('{Escape}')
    expect(row(ONE)).toHaveFocus()
  })

  it('reads a changed edition again and says when the paper has gone', async () => {
    const synthetic = threePapers()
    const { user } = renderApp(synthetic)
    await settled()
    const changed = edition({
      papers: [paper(TWO)],
      editionToken: tokenFor('b')
    })
    synthetic.report.auto = () => report(changed)
    await user.click(row(ONE))
    expect(await screen.findByRole('heading', { name: readerCopy.changedHeading })).toHaveFocus()
    expect(inReader().queryByRole('button', { name: listCopy.save })).toBeNull()
    await user.click(inReader().getByRole('button', { name: readerCopy.reload }))
    expect(await screen.findByText(noticeCopy['paper-gone'])).toBeVisible()
    expect(reader()).toBeNull()
    expect(title()).toHaveFocus()
  })
})

describe('the first use', () => {
  it('disables all actions while one runs and says when nothing was saved', async () => {
    const synthetic = new FakeReader()
    synthetic.config.auto = replacedConfig
    synthetic.confirm.auto = null
    const { user } = renderApp(synthetic)
    const { heading, text } = setupMessages.replaced
    expect(await screen.findByRole('heading', { name: heading })).toBeVisible()
    expect(screen.getByText(text!)).toBeVisible()
    expect(screen.getByText('/synthetic/vault')).toBeVisible()
    const confirm = screen.getByRole('button', { name: setupCopy.confirm })
    const other = screen.getByRole('button', { name: setupCopy.chooseOther })
    await user.click(confirm)
    expect(confirm).toBeDisabled()
    expect(other).toBeDisabled()
    synthetic.confirm.last.fail()
    expect(await screen.findByRole('alert')).toHaveTextContent(setupCopy.notSaved)
    expect(confirm).toBeEnabled()
    await user.click(other)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(synthetic.report.count + synthetic.library.states.count).toBe(0)
  })

  it.each([
    ['unconfigured', { settings: { enabled: false, root: null } }, setupCopy.choose],
    [
      'environment',
      { settings: { enabled: false }, env: '/synthetic/env' },
      setupCopy.useEnvironment
    ],
    ['unavailable', { status: 'unavailable' }, setupCopy.recheck],
    ['daily-off', { settings: { daily: false } }, setupCopy.enableDaily]
  ] as const)('explains %s with its own action', async (reason, change, action) => {
    const base = config()
    const synthetic = new FakeReader()
    synthetic.config.auto = () =>
      ({
        ...base,
        status: 'status' in change ? change.status : base.status,
        envOverridePath: 'env' in change ? change.env : null,
        settings: { ...base.settings, ...('settings' in change ? change.settings : {}) }
      }) as typeof base
    const unchanged = synthetic.config.auto
    synthetic.save.auto = () => unchanged()
    const { user } = renderApp(synthetic)
    expect(
      await screen.findByRole('heading', { name: setupMessages[reason].heading })
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: action }))
    expect(synthetic.report.count + synthetic.library.states.count).toBe(0)
  })

  it('tries the settings again', async () => {
    const synthetic = new FakeReader()
    synthetic.config.auto = refuse
    const { user } = renderApp(synthetic)
    const retry = await screen.findByRole('button', { name: setupCopy.retry })
    synthetic.config.auto = () => config()
    await user.click(retry)
    await settled()
    expect(title()).toHaveTextContent('12月20日')
    expect(title()).toHaveFocus()
  })

  it('shows what it reads while it starts, without taking the focus', async () => {
    const synthetic = new FakeReader()
    synthetic.config.auto = null
    synthetic.report.auto = null
    renderApp(synthetic)
    expect(screen.getByText(setupCopy.starting)).toBeVisible()
    synthetic.config.last.reply(config())
    expect(await screen.findByText(listCopy.loading)).toBeVisible()
    expect(document.body).toHaveFocus()
    expect(screen.getByRole('navigation', { name: shellCopy.navigation })).toBeVisible()
  })
})

it('the command “analyze” of a row makes the paper read only when “reading” shows its text', async () => {
  const synthetic = threePapers()
  const { user, command } = renderApp(synthetic)
  await settled()
  const reads = () =>
    synthetic.library.changes().filter((change) => change.kind === 'mark' && change.mark === 'read')
  const tab = (name: string) => inReader().getByRole('tab', { name: new RegExp(`^${name}`, 'u') })
  act(() => row(ONE).focus())
  act(() => command('analyze-selected'))
  await act(flush)
  expect(tab(TAB_NAMES.analysis)).toHaveAttribute('aria-selected', 'true')
  expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent(`Paper ${ONE}`)
  expect(reads()).toEqual([])
  await user.click(tab(TAB_NAMES.reading))
  await act(flush)
  expect(reads()).toMatchObject([{ value: true, by: 'opening', origin: { report: 'daily' } }])
  await user.click(inReader().getByRole('button', { name: readerCopy.more }))
  await user.click(screen.getByRole('menuitem', { name: readerCopy.markUnread }))
  await act(flush)
  await user.click(tab(TAB_NAMES.relations))
  await user.click(tab(TAB_NAMES.reading))
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
  await act(flush)
  expect(reads()).toHaveLength(2)
  expect(synthetic.marks(ONE).read).toBe(false)
})
