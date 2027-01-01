// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReaderReportEnvelope } from '../../../../shared/readerWorkspace'
import type { ReportReaderResult } from '../../../../shared/reportReader'
import type { AppServices } from '../app/services'
import { weeklyCopy } from '../copy/weekly'
import { listCopy, PAGE_NAMES } from '../copy/common'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { config, DATES, edition, failedEdition, report, settings } from '../today/today.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

/** The format menu belongs to another step, so a test chooses the format on the controller. */
const seen = vi.hoisted(() => ({ services: null as unknown }))
vi.mock('../commands/useAppCommands', () => ({
  useAppCommands: (services: unknown) => {
    seen.services = services
  }
}))
beforeEach(() => {
  seen.services = null
})

const list = () => within(screen.getByRole('region', { name: listCopy.region }))
const reset = () => list().queryByRole('button', { name: listCopy.resetFormat })
const weekly = (extra: Partial<ReportReaderResult>) => report(edition({ kind: 'weekly', ...extra }))
const failed = (
  status: Parameters<typeof failedEdition>[0],
  extra: Partial<ReportReaderResult> = {}
) => report(failedEdition(status, { kind: 'weekly', date: DATES[0], ...extra }))

async function openWeekly(reader: FakeReader) {
  const app = renderApp(reader)
  await act(flush)
  await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.weekly }))
  await act(flush)
  return app
}

/** The newest weekly has papers in the format of the setting, and another answer in Markdown. */
async function chooseMarkdown(other: () => ReaderReportEnvelope) {
  const reader = new FakeReader()
  const { auto } = reader.report
  reader.report.auto = (request) => (request.format === 'markdown' ? other() : auto!(request))
  const app = await openWeekly(reader)
  expect(list().getAllByRole('listitem')).toHaveLength(2)
  expect(reset()).toBeNull()
  act(() => (seen.services as AppServices).weekly.setFormat('markdown'))
  await act(flush)
  return { ...app, reader }
}

describe('a weekly without a paper in the chosen format', () => {
  it.each<[string, () => ReaderReportEnvelope]>([
    ['no file of this date', () => failed('missing')],
    ['no file at all', () => failed('missing', { dates: [], date: null })],
    ['a folder that cannot be read', () => failed('unavailable')],
    ['a file that cannot be read', () => failed('invalid')],
    ['a failed request', refuse],
    ['no results', () => weekly({ status: 'no-results', papers: [] })],
    ['no source', () => weekly({ status: 'no-source', papers: [] })],
    ['a partial report', () => weekly({ status: 'partial', papers: [], selected: 3 })]
  ])('returns to the setting after %s', async (_name, other) => {
    const { reader, user } = await chooseMarkdown(other)
    expect(list().queryAllByRole('listitem')).toHaveLength(0)
    expect(list().queryByText(/阅读设置/u)).toBeNull()
    await user.click(reset()!)
    await act(flush)
    expect(reader.report.last.args).toEqual({ kind: 'weekly', date: DATES[0] })
    expect(list().getAllByRole('listitem')).toHaveLength(2)
    expect(reset()).toBeNull()
    expect(list().getByRole('heading', { level: 1 })).toHaveFocus()
    expect(reader.save.count).toBe(0)
  })

  it('offers to read again beside it, and names the choice as the reason', async () => {
    const { reader, user } = await chooseMarkdown(() => failed('missing'))
    expect(list().getByText(/^这一期现在只读取 Markdown，/u)).toBeVisible()
    await user.click(list().getByRole('button', { name: listCopy.reload }))
    await act(flush)
    expect(reader.report.last.args).toMatchObject({ date: DATES[0], format: 'markdown' })
    expect(reset()).toBeVisible()
  })
})

it('has nothing to return to while the setting decides the format', async () => {
  const reader = new FakeReader()
  reader.config.auto = () => config({ settings: settings({ format: 'json' }) })
  reader.report.auto = ({ kind }) =>
    kind === 'weekly' ? failed('missing', { dates: [], date: null }) : report(edition())
  await openWeekly(reader)
  expect(list().getByText(/^阅读设置只读取 JSON，/u)).toBeVisible()
  expect(reset()).toBeNull()
  expect(list().getByRole('button', { name: listCopy.reload })).toBeVisible()
})

describe('the editions beside one in a chosen format', () => {
  const [newest, middle, oldest] = DATES
  const title = () => list().getByRole('heading', { level: 1 })
  const step = (name: string) => list().getByRole('button', { name })

  /** Only the edition in the middle has Markdown, and a reply lists the dates of its format. */
  async function openMiddle(other: () => ReaderReportEnvelope) {
    const reader = new FakeReader()
    reader.report.auto = ({ kind, date, format }) => {
      if (kind === 'daily') return report(edition())
      return format === 'markdown' ? other() : weekly({ date: date ?? newest })
    }
    const app = await openWeekly(reader)
    await app.user.click(step(weeklyCopy.previous))
    await act(flush)
    act(() => (seen.services as AppServices).weekly.setFormat('markdown'))
    await act(flush)
    expect(reader.report.last.args).toMatchObject({ date: middle, format: 'markdown' })
    expect(title()).toHaveTextContent('12月19日周报')
    return { ...app, reader }
  }

  it.each<[string, () => ReaderReportEnvelope]>([
    ['is read', () => weekly({ date: middle, dates: [middle], format: 'markdown' })],
    ['is missing', () => failed('missing', { date: middle, dates: [oldest] })],
    ['has no file at all', () => failed('missing', { date: middle, dates: [] })]
  ])('stay in reach when it %s, and use the setting', async (_name, other) => {
    const { reader, user } = await openMiddle(other)
    expect(step(weeklyCopy.previous)).toBeEnabled()
    expect(step(weeklyCopy.next)).toBeEnabled()
    await user.click(step(weeklyCopy.next))
    await act(flush)
    expect(title()).toHaveTextContent('12月20日周报')
    expect(reader.report.last.args).toEqual({ kind: 'weekly', date: newest })
    await user.click(step(weeklyCopy.previous))
    await act(flush)
    await user.click(step(weeklyCopy.previous))
    await act(flush)
    expect(title()).toHaveTextContent('12月18日周报')
    expect(reader.report.last.args).toEqual({ kind: 'weekly', date: oldest })
    expect(list().getAllByRole('listitem')).toHaveLength(2)
  })
})
