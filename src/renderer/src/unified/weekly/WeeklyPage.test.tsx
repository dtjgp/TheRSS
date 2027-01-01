// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ReportReaderResult } from '../../../../shared/reportReader'
import { weeklyCopy } from '../copy/weekly'
import {
  libraryCopy,
  listCopy,
  messageCopy,
  noticeCopy,
  PAGE_NAMES,
  readerCopy,
  setupCopy,
  setupMessages,
  shellCopy,
  TAB_NAMES
} from '../copy/common'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import {
  config,
  edition,
  failedEdition,
  note,
  paper,
  replacedConfig,
  report,
  settings,
  tokenFor
} from '../today/today.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

const DATES = ['2026-12-20', '2026-12-13', '2026-12-06']
const DAILY = '2026-12-17'
const [WEAK, SECOND, FIRST, NEXT] = [
  '2601.00001',
  '2601.00002',
  '2601.00003',
  '2601.00004'
] as const
const PAPERS = [
  paper(WEAK, { priority: 'weak' }),
  paper(SECOND, { priority: 'adjacent', sourceDate: DAILY }),
  paper(FIRST, { sourceDate: DAILY }),
  paper(NEXT, { priority: 'adjacent' })
]
const PERIODS: Readonly<Record<string, Partial<ReportReaderResult>>> = {
  '2026-12-20': { coverageStart: '2026-12-14', coverageEnd: '2026-12-20' },
  '2026-12-13': { coverageStart: '2026-12-07', coverageEnd: '2026-12-13' },
  '2026-12-06': { coverageStart: '2026-11-30', coverageEnd: '2026-12-06' }
}
const weekly = (date = DATES[0]!, extra: Partial<ReportReaderResult> = {}) =>
  edition({ kind: 'weekly', dates: DATES, date, papers: PAPERS, ...PERIODS[date], ...extra })

/** Three weekly editions with the same four papers, beside ordinary daily editions. */
function reports(extra: Partial<ReportReaderResult> = {}): FakeReader {
  const synthetic = new FakeReader()
  synthetic.report.auto = ({ kind, date, arxivId }) =>
    report(
      kind === 'weekly'
        ? weekly(date, { ...extra, ...(arxivId ? { note: note(arxivId) } : {}) })
        : edition({
            papers: [paper(FIRST), paper(SECOND)],
            ...(date ? { date } : {}),
            ...(arxivId ? { note: note(arxivId) } : {})
          })
    )
  return synthetic
}

/** The daily reports answer as usual, and every weekly request gets this result. */
function showing(result: ReportReaderResult): FakeReader {
  const synthetic = reports()
  const { auto } = synthetic.report
  synthetic.report.auto = (request) => (request.kind === 'weekly' ? report(result) : auto!(request))
  return synthetic
}

const list = () => within(screen.getByRole('region', { name: listCopy.region }))
const title = () => list().getByRole('heading', { level: 1 })
const button = (name: string | RegExp) => list().getByRole('button', { name })
const row = (id: string) => button(new RegExp(`^Paper ${id}`, 'u'))
const rowNames = () =>
  list()
    .queryAllByRole('listitem')
    .map((item) => item.querySelector('[data-paper]')?.getAttribute('data-paper'))
const reader = () => screen.queryByRole('region', { name: readerCopy.paperRegion })
const inReader = () => within(reader()!)
const wholeReport = () => screen.queryByRole('region', { name: readerCopy.reportRegion })
const weeklyDates = ({ report: { calls } }: FakeReader) =>
  calls.filter(({ args }) => args.kind === 'weekly').map(({ args }) => args.date ?? null)

async function openWeekly(synthetic = reports()) {
  const app = renderApp(synthetic)
  await act(flush)
  await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.weekly }))
  await act(flush)
  return app
}

describe('one weekly', () => {
  it('shows its period, the summary and the papers in groups', async () => {
    await openWeekly()
    expect(title()).toHaveTextContent('12月14日至20日')
    expect(list().getByText('推荐精读 4 篇，其中 2 篇可追溯到对应日报')).toBeVisible()
    expect(
      list()
        .getAllByRole('heading', { level: 2 })
        .map(({ textContent }) => textContent)
    ).toEqual(['直接相关', '相邻研究', '弱相关'])
    expect(rowNames()).toEqual([FIRST, SECOND, NEXT, WEAK])
    expect(list().queryByRole('group', { name: listCopy.filters })).toBeNull()
  })

  it('names the source of a row last, and only the source and the marks are buttons', async () => {
    await openWeekly()
    const [first, , unknown] = list().getAllByRole('listitem')
    expect(first).toHaveTextContent('直接相关 · arXiv 2601.00003 · 来自 12月17日日报')
    expect(
      within(first!)
        .getAllByRole('button')
        .map((one) => one.getAttribute('aria-label') ?? one.textContent)
    ).toEqual([
      'Paper 2601.00003，未读',
      '来自 12月17日日报',
      listCopy.save,
      listCopy.queue,
      readerCopy.dismiss
    ])
    expect(unknown).toHaveTextContent('相邻 · arXiv 2601.00004')
    expect(unknown).not.toHaveTextContent('来自')
  })

  it('opens a paper, marks it read and steps through the papers in the order of the list', async () => {
    const { user, reader: synthetic } = await openWeekly()
    await user.click(row(FIRST))
    expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent(FIRST)
    expect(inReader().getByRole('button', { name: readerCopy.fromDaily(DAILY) })).toBeVisible()
    await waitFor(() => expect(row(FIRST)).toHaveAccessibleName(/已读$/u))
    expect(row(FIRST)).toHaveAttribute('aria-current', 'true')
    expect(inReader().getByRole('button', { name: readerCopy.previous })).toBeDisabled()
    await user.click(inReader().getByRole('button', { name: readerCopy.next }))
    expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent(SECOND)
    await user.keyboard('{Escape}')
    expect(reader()).toBeNull()
    expect(row(SECOND)).toHaveFocus()
    expect(synthetic.changes()).toContainEqual({ arxivId: FIRST, read: true })
  })

  it('saves from the row, from the reader and from the context menu, and can undo', async () => {
    const { user, reader: synthetic } = await openWeekly()
    const star = (item: HTMLElement) =>
      within(item).getByRole('button', { name: /^(?:收藏|取消收藏)$/u })
    await user.click(star(list().getAllByRole('listitem')[0]!))
    expect(await screen.findByText(libraryCopy.marks.saved.on)).toBeVisible()
    await user.click(screen.getByRole('button', { name: messageCopy.undo }))
    await waitFor(() =>
      expect(star(list().getAllByRole('listitem')[0]!)).toHaveAttribute('aria-pressed', 'false')
    )
    await user.click(row(SECOND))
    await user.click(star(reader()!))
    await user.pointer({ keys: '[MouseRight]', target: row(NEXT) })
    await user.click(screen.getByRole('menuitem', { name: readerCopy.markRead }))
    await act(flush)
    expect(synthetic.changes()).toEqual([
      { arxivId: FIRST, saved: true },
      { arxivId: SECOND, read: true },
      { arxivId: SECOND, saved: true },
      { arxivId: NEXT, read: true }
    ])
    expect(synthetic.library.undo.count).toBe(1)
    expect(synthetic.marks(FIRST).saved).toBe(false)
  })

  it('marks the open paper as unread from the menu of the reader', async () => {
    const { user, reader: synthetic } = await openWeekly()
    await user.click(row(FIRST))
    await waitFor(() => expect(row(FIRST)).toHaveAccessibleName(/已读$/u))
    await user.click(inReader().getByRole('button', { name: readerCopy.more }))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.markUnread }))
    await waitFor(() => expect(row(FIRST)).toHaveAccessibleName(/未读$/u))
    expect(synthetic.changes()).toEqual([
      { arxivId: FIRST, read: true },
      { arxivId: FIRST, read: false }
    ])
  })

  it('shows papers but no states while the saved records cannot be read', async () => {
    const synthetic = reports()
    synthetic.library.states.auto = refuse
    const { user } = await openWeekly(synthetic)
    expect(list().getByText(listCopy.stateFailed)).toBeVisible()
    expect(row(FIRST)).toHaveAccessibleName(`Paper ${FIRST}`)
    const { saved } = libraryCopy.unknownMarks
    for (const star of list().getAllByRole('button', { name: saved })) expect(star).toBeDisabled()
    synthetic.mark({ [FIRST]: { read: true } })
    synthetic.library.states.auto = (keys) =>
      synthetic.library.reply(keys.map(synthetic.library.stateOf))
    await user.click(button(listCopy.retry))
    await waitFor(() => expect(row(FIRST)).toHaveAccessibleName(/已读$/u))
  })

  it('shows the whole report and gives the focus back to its button', async () => {
    const { user } = await openWeekly(reports({ body: '## 概要\n\n第一段。' }))
    await user.click(button(listCopy.fullReport))
    const region = within(wholeReport()!)
    expect(region.getByRole('heading', { level: 1 })).toHaveTextContent('12月14日至20日 完整周报')
    expect(region.getByText('第一段。')).toBeVisible()
    await user.click(region.getByRole('button', { name: readerCopy.close }))
    expect(wholeReport()).toBeNull()
    expect(button(listCopy.fullReport)).toHaveFocus()
  })
})

describe('the editions', () => {
  it('can be stepped through, and the ends have no further step', async () => {
    const { user } = await openWeekly()
    const [older, newer] = [button(weeklyCopy.previous), button(weeklyCopy.next)]
    expect(newer).toBeDisabled()
    await user.click(row(FIRST))
    await user.click(older)
    await act(flush)
    expect(title()).toHaveTextContent('12月7日至13日')
    expect(reader()).toBeNull()
    expect(newer).toBeEnabled()
    await user.click(older)
    await act(flush)
    expect(title()).toHaveTextContent('11月30日至12月6日')
    expect(older).toBeDisabled()
    // The used button cannot keep the focus.
    expect(title()).toHaveFocus()
    await user.click(newer)
    await act(flush)
    expect(title()).toHaveTextContent('12月7日至13日')
  })

  it('close the whole report of the last one', async () => {
    const { user } = await openWeekly(reports({ body: 'Text' }))
    await user.click(button(listCopy.fullReport))
    await user.click(button(weeklyCopy.previous))
    await act(flush)
    expect(wholeReport()).toBeNull()
  })

  it('show only the last choice when their answers arrive in another order', async () => {
    const synthetic = reports()
    const { user } = await openWeekly(synthetic)
    synthetic.report.auto = null
    await user.click(button(weeklyCopy.previous))
    expect(list().getByText(weeklyCopy.loading)).toBeVisible()
    expect(title()).toHaveTextContent('12月13日周报')
    await user.click(button(weeklyCopy.previous))
    const [first, second] = synthetic.report.calls.slice(-2)
    expect([first!.args.date, second!.args.date]).toEqual(['2026-12-13', '2026-12-06'])
    second!.reply(report(weekly('2026-12-06')))
    await act(flush)
    first!.reply(report(weekly('2026-12-13')))
    await act(flush)
    expect(title()).toHaveTextContent('11月30日至12月6日')
  })
})

describe('the state of a weekly', () => {
  it('is reading until the answer arrives', async () => {
    const synthetic = reports()
    const { auto } = synthetic.report
    synthetic.report.auto = (request) =>
      request.kind === 'weekly' ? new Promise(() => undefined) : auto!(request)
    await openWeekly(synthetic)
    expect(title()).toHaveTextContent(PAGE_NAMES.weekly)
    expect(list().getByText('正在读取周报')).toBeVisible()
    expect(button(weeklyCopy.previous)).toBeDisabled()
    expect(button(weeklyCopy.next)).toBeDisabled()
  })

  it.each([
    ['missing', '没有找到周报'],
    ['unavailable', '读不到这一期周报'],
    ['invalid', '文件读取失败']
  ] as const)('explains %s and reads the same edition again', async (status, heading) => {
    const synthetic = showing(
      failedEdition(status, { kind: 'weekly', dates: DATES, date: '2026-12-13' })
    )
    const { user, container } = await openWeekly(synthetic)
    expect(list().getByRole('heading', { name: heading })).toBeVisible()
    expect(rowNames()).toEqual([])
    expect(list().queryByRole('button', { name: listCopy.fullReport })).toBeNull()
    expect(container).not.toHaveTextContent('English service detail')
    if (status === 'missing')
      expect(list().getByText('查找过的位置：Literatures/Digests/ArXiv_Weekly')).toBeVisible()
    synthetic.report.auto = reports().report.auto
    await user.click(button(listCopy.reload))
    await act(flush)
    expect(weeklyDates(synthetic)).toEqual([null, '2026-12-13'])
    expect(title()).toHaveTextContent('12月7日至13日')
    expect(title()).toHaveFocus()
  })

  it('names the searched places when there is no weekly at all', async () => {
    await openWeekly(
      showing(failedEdition('missing', { kind: 'weekly', dates: [], date: null, layout: 'legacy' }))
    )
    expect(title()).toHaveTextContent(PAGE_NAMES.weekly)
    expect(list().getByRole('heading', { name: '没有找到周报' })).toBeVisible()
    expect(list().getByText('查找过的位置：Literature/Digests/ArXiv_Weekly')).toBeVisible()
  })

  it('is partial above its papers, and shows the reason as plain text', async () => {
    const detail = '1 linked note could not be matched: <b>KV</b>'
    const { user } = await openWeekly(showing(weekly(DATES[0], { status: 'partial', detail })))
    expect(list().getByText('这一期周报的部分内容没有完整读取或对应。')).toBeVisible()
    expect(rowNames()).toHaveLength(4)
    const reason = button('查看原因')
    expect(reason).toHaveAttribute('aria-expanded', 'false')
    expect(list().queryByText(detail)).toBeNull()
    await user.click(reason)
    expect(reason).toHaveAttribute('aria-expanded', 'true')
    expect(list().getByText(detail)).toBeVisible()
    await user.click(reason)
    expect(list().queryByText(detail)).toBeNull()
  })

  it('is partial without papers, which is not a week without recommendations', async () => {
    await openWeekly(showing(weekly(DATES[0], { status: 'partial', papers: [], selected: 3 })))
    expect(list().getByText('报告记录推荐精读 3 篇，没有识别出论文')).toBeVisible()
    expect(list().getByText('这一期周报的部分内容没有完整读取或对应。')).toBeVisible()
    expect(list().getByRole('heading', { name: '没有识别出论文' })).toBeVisible()
    expect(list().queryByText('这一周没有推荐精读的论文')).toBeNull()
    expect(button(listCopy.fullReport)).toBeVisible()
  })

  it('has recommendations that were not identified, also when the report is complete', async () => {
    await openWeekly(showing(weekly(DATES[0], { status: 'no-results', papers: [], selected: 3 })))
    expect(list().getByText('报告记录推荐精读 3 篇，没有识别出论文')).toBeVisible()
    expect(list().getByRole('heading', { name: '没有识别出论文' })).toBeVisible()
    expect(list().queryByText('这一周没有推荐精读的论文')).toBeNull()
    expect(button(listCopy.fullReport)).toBeVisible()
  })

  it('is not a week without recommendations when the report records no number', async () => {
    await openWeekly(
      showing(weekly(DATES[0], { status: 'no-results', papers: [], selected: null }))
    )
    expect(list().getByRole('heading', { name: '没有识别出论文' })).toBeVisible()
    expect(list().queryByText(/推荐精读/u)).toBeNull()
  })

  it.each([
    ['no-source', '这一期没有取得资料来源', '这不表示没有相关论文。'],
    ['no-results', '这一周没有推荐精读的论文', null]
  ] as const)('explains %s and offers the whole report', async (status, heading, text) => {
    await openWeekly(showing(weekly(DATES[0], { status, papers: [], selected: 0 })))
    expect(list().getByRole('heading', { name: heading })).toBeVisible()
    if (text) expect(list().getByText(text)).toBeVisible()
    expect(button(listCopy.fullReport)).toBeVisible()
    expect(list().queryByText(weeklyCopy.partial)).toBeNull()
  })

  it('has changed when the file is another one than the list', async () => {
    const synthetic = reports()
    const { user } = await openWeekly(synthetic)
    const { auto } = synthetic.report
    synthetic.report.auto = ({ arxivId }) =>
      report(
        weekly(DATES[0], {
          editionToken: tokenFor('b'),
          ...(arxivId ? { note: note(arxivId) } : {})
        })
      )
    await user.click(row(FIRST))
    await act(flush)
    expect(inReader().getByRole('heading', { name: '这一期周报已更新' })).toBeVisible()
    await user.click(inReader().getByRole('button', { name: readerCopy.reload }))
    await act(flush)
    expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent(FIRST)
    synthetic.report.auto = auto
  })
})

describe('the source of the weekly', () => {
  it('can be turned on when only the weekly reports are off', async () => {
    const synthetic = reports()
    synthetic.config.auto = () => config({ settings: settings({ weekly: false }) })
    const { user } = await openWeekly(synthetic)
    expect(screen.getByRole('heading', { name: '周报已关闭' })).toBeVisible()
    expect(weeklyDates(synthetic)).toEqual([])
    await user.click(screen.getByRole('button', { name: setupCopy.enableWeekly }))
    await act(flush)
    expect(synthetic.save.last.args).toMatchObject({ daily: true, weekly: true })
    expect(title()).toHaveTextContent('12月14日至20日')
  })

  it('asks before it reads a replaced folder, as today does', async () => {
    const synthetic = reports()
    synthetic.config.auto = replacedConfig
    await openWeekly(synthetic)
    expect(screen.getByRole('heading', { name: setupMessages.replaced.heading })).toBeVisible()
    expect(weeklyDates(synthetic)).toEqual([])
  })

  it('waits without a list while the settings are read', async () => {
    const synthetic = reports()
    synthetic.config.auto = null
    await openWeekly(synthetic)
    expect(within(screen.getByRole('main')).getByText(setupCopy.starting)).toBeVisible()
  })
})

describe('the daily edition of a paper', () => {
  const fromDaily = readerCopy.fromDaily(DAILY)
  const back = () => screen.getByRole('button', { name: shellCopy.backToWeekly })

  it('is shown as off when the daily reports are off, and the way back stays', async () => {
    const synthetic = reports()
    synthetic.config.auto = () => config({ settings: settings({ daily: false }) })
    const { user } = await openWeekly(synthetic)
    const [source] = list().getAllByRole('button', { name: fromDaily })
    await user.click(source!)
    expect(screen.getByRole('heading', { name: setupMessages['daily-off'].heading })).toBeVisible()
    expect(screen.getByRole('button', { name: setupCopy.enableDaily })).toBeVisible()
    await user.click(back())
    expect(source).toHaveFocus()
    expect(title()).toHaveTextContent('12月14日至20日')
  })

  it('is read again when its file has a paper that the shown list does not have yet', async () => {
    const synthetic = reports()
    const added = '2601.00099'
    let daily = [paper(SECOND)]
    synthetic.report.auto = ({ kind, arxivId }) => {
      const papers = kind === 'weekly' ? [paper(added, { sourceDate: DATES[0]! })] : daily
      const extra = { papers, ...(arxivId ? { note: note(arxivId) } : {}) }
      return report(kind === 'weekly' ? weekly(DATES[0], extra) : edition(extra))
    }
    // Today shows the edition of this date before the file changes.
    const { user } = await openWeekly(synthetic)
    daily = [paper(SECOND), paper(added)]
    await user.click(button(readerCopy.fromDaily(DATES[0]!)))
    await act(flush)
    expect(title()).toHaveTextContent('12月20日')
    expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent(added)
    expect(rowNames()).toEqual([SECOND, added])
    expect(screen.queryByText(noticeCopy['paper-gone'])).toBeNull()
    expect(synthetic.changes()).toEqual([{ arxivId: added, read: true }])
    await user.click(back())
    expect(title()).toHaveTextContent('12月14日至20日')
    expect(button(readerCopy.fromDaily(DATES[0]!))).toHaveFocus()
  })

  it('can be missing', async () => {
    const synthetic = reports()
    const { auto } = synthetic.report
    synthetic.report.auto = (request) =>
      request.kind === 'daily' && request.date === DAILY
        ? report(failedEdition('missing', { date: DAILY }))
        : auto!(request)
    const { user } = await openWeekly(synthetic)
    await user.click(list().getAllByRole('button', { name: fromDaily })[0]!)
    await act(flush)
    expect(screen.getByRole('heading', { name: '没有找到这一期日报' })).toBeVisible()
    await user.click(back())
    expect(title()).toHaveTextContent('12月14日至20日')
  })

  it('can be without the paper', async () => {
    const synthetic = reports()
    const { auto } = synthetic.report
    synthetic.report.auto = (request) =>
      request.kind === 'daily'
        ? report(edition({ date: DAILY, papers: [paper(NEXT)] }))
        : auto!(request)
    const { user } = await openWeekly(synthetic)
    await user.click(list().getAllByRole('button', { name: fromDaily })[0]!)
    await act(flush)
    expect(screen.getByText(noticeCopy['paper-gone'])).toBeVisible()
    expect(row(NEXT)).toBeVisible()
    await user.click(back())
    expect(rowNames()).toEqual([FIRST, SECOND, NEXT, WEAK])
  })
})

it('the command “analyze” of a row makes the paper read only when “reading” shows its text', async () => {
  const synthetic = reports()
  const { user, command } = await openWeekly(synthetic)
  const reads = () =>
    synthetic.library.changes().filter((change) => change.kind === 'mark' && change.mark === 'read')
  const tab = (name: string) => inReader().getByRole('tab', { name: new RegExp(`^${name}`, 'u') })
  act(() => row(FIRST).focus())
  act(() => command('analyze-selected'))
  await act(flush)
  expect(tab(TAB_NAMES.analysis)).toHaveAttribute('aria-selected', 'true')
  expect(inReader().getByRole('heading', { level: 1 })).toHaveTextContent(`Paper ${FIRST}`)
  expect(reads()).toEqual([])
  await user.click(tab(TAB_NAMES.reading))
  await act(flush)
  expect(reads()).toMatchObject([{ value: true, by: 'opening', origin: { report: 'weekly' } }])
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
  expect(synthetic.marks(FIRST).read).toBe(false)
})
