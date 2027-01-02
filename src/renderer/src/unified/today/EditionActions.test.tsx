// @vitest-environment jsdom

import { act, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReportReaderResult } from '../../../../shared/reportReader'
import type { AppServices } from '../app/services'
import { emptyEditionCopy, listCopy } from '../copy/common'
import { renderApp } from '../unifiedApp.testSupport'
import { EditionActions } from './EditionActions'
import { FakeReader, flush, refuse } from './fakeReader.testSupport'
import { config, DATES, edition, failedEdition, FIRST, report, settings } from './today.testSupport'

/** The format menu belongs to another step, so a test chooses the format on the controller. */
const seen = vi.hoisted(() => ({ services: null as unknown }))
vi.mock('../commands/useAppCommands', () => ({
  useAppCommands: (services: unknown) => {
    seen.services = services
  }
}))
const today = () => (seen.services as AppServices).today

beforeEach(() => {
  seen.services = null
})

const list = () => within(screen.getByRole('region', { name: listCopy.region }))
const reset = () => list().queryByRole('button', { name: listCopy.resetFormat })

/** A folder whose newest edition has papers in the format of the setting only. */
async function chooseMarkdown(other: () => ReturnType<typeof report> | Promise<never>) {
  const reader = new FakeReader()
  reader.report.auto = ({ format, date }) =>
    format === 'markdown' ? other() : report(edition(date ? { date } : {}))
  const page = renderApp(reader)
  await screen.findByRole('region', { name: listCopy.region })
  await act(flush)
  act(() => today().openPaper(FIRST))
  await act(flush)
  expect(reset()).toBeNull()
  act(() => today().setFormat('markdown'))
  await act(flush)
  return { ...page, reader }
}

const answered = (result: ReportReaderResult) => () => report(result)

describe('an edition without a paper in the chosen format', () => {
  it.each([
    ['no file of this date', answered(failedEdition('missing', { date: DATES[0] }))],
    ['no file at all', answered(failedEdition('missing', { dates: [], date: null }))],
    ['a file that cannot be read', answered(failedEdition('invalid', { date: DATES[0] }))],
    ['a failed request', refuse],
    ['no results', answered(edition({ status: 'no-results', papers: [] }))],
    ['no source', answered(edition({ status: 'no-source', papers: [] }))],
    ['an incomplete scan', answered(edition({ status: 'partial', papers: [] }))]
  ])('returns to the setting after %s', async (_name, other) => {
    const { reader, user } = await chooseMarkdown(other as never)
    expect(list().queryAllByRole('listitem')).toHaveLength(0)
    expect(list().queryByText(/阅读设置/u)).toBeNull()
    await user.click(reset()!)
    await act(flush)
    expect(reader.report.last.args).toEqual({ kind: 'daily', date: DATES[0] })
    expect(list().getAllByRole('listitem')).toHaveLength(2)
    expect(reset()).toBeNull()
    expect(list().getByRole('heading', { level: 1 })).toHaveFocus()
    expect(reader.save.count).toBe(0)
  })

  it('keeps the offer to read again beside it', async () => {
    const { reader, user } = await chooseMarkdown(refuse as never)
    await user.click(list().getByRole('button', { name: listCopy.reload }))
    await act(flush)
    expect(reader.report.last.args).toEqual({
      kind: 'daily',
      date: DATES[0],
      format: 'markdown'
    })
    expect(reset()).toBeVisible()
  })

  it('is not offered while the setting decides the format', async () => {
    const reader = new FakeReader()
    reader.config.auto = () => config({ settings: settings({ format: 'json' }) })
    reader.report.auto = answered(edition({ status: 'no-results', papers: [] }))
    renderApp(reader)
    expect(
      await screen.findByRole('heading', { name: emptyEditionCopy['no-results'].heading })
    ).toBeVisible()
    expect(reset()).toBeNull()
  })
})

describe('EditionActions', () => {
  const controller = () => ({ reloadEdition: vi.fn(), setFormat: vi.fn() })

  it('shows nothing without an action', () => {
    const { container } = render(
      <EditionActions snapshot={{ format: null }} controller={controller()} />
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('works with the controller of any report page', async () => {
    const weekly = controller()
    render(<EditionActions snapshot={{ format: 'json' }} controller={weekly} reload />)
    const user = userEvent.setup()
    expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual([
      '重新读取',
      '恢复自动'
    ])
    await user.click(screen.getByRole('button', { name: '恢复自动' }))
    expect(weekly.setFormat).toHaveBeenCalledExactlyOnceWith(null)
    expect(weekly.reloadEdition).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '重新读取' }))
    expect(weekly.reloadEdition).toHaveBeenCalledOnce()
  })
})
