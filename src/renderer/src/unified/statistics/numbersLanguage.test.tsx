// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Statistics, StatisticsResult } from '../../../../shared/unifiedSettings'
import { fakeUnified } from '../app/unified.testSupport'
import { PAGE_NAMES } from '../copy/common'
import { setLanguage } from '../copy/language'
import { roundTrip } from '../copy/roundTrip.testSupport'
import { statisticsCopy } from '../copy/statistics'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

/** LA6 and LA8 for the statistics and the help. */
beforeEach(() => setLanguage('zh'))
afterEach(() => setLanguage('zh'))

const days = Array.from({ length: 7 }, (_, index) => ({
  ...{ date: `2026-12-${24 + index}`, searches: index % 2, results: index * 700 },
  ...{ analyses: 0, legacyToday: index === 0 ? 12 : 0 }
}))
const statistics: Statistics = {
  ...{ generatedAt: '2026-12-30T12:00:00.000Z', days },
  inRange: { searches: 3, results: 14_700, analyses: 0 },
  allTime: { searches: 40, results: 20_000, analyses: 1, analyzedPapers: 1 },
  sources: (['arxiv', 'github', 'folo:611', 'folo:208', 'gone-source'] as const).map((source) => ({
    ...{ source, results: 100 }
  })),
  legacyToday: { inRange: 12, allTime: 52, firstDate: '2025-11-02', lastDate: '2026-12-24' }
}

describe('the statistics', () => {
  const open = async (result: StatisticsResult) => {
    const { api } = fakeUnified({}, { getStatistics: async () => result })
    const app = renderApp(new FakeReader(), { unified: api })
    await act(flush)
    await app.user.click(screen.getByRole('button', { name: PAGE_NAMES.statistics }))
    await act(flush)
    return app
  }

  it('change as a chart and as a table, with their meanings', async () => {
    const { user } = await open({ status: 'ready', statistics })
    await user.click(screen.getByText(statisticsCopy.meaning))
    roundTrip(() => {
      expect(screen.getByText('Dec 24–30, 2026')).toBeVisible()
      expect(screen.getByRole('img', { name: 'Dec 25: 700 results, 1 search' })).toBeVisible()
      expect(screen.getByRole('option', { name: 'Last 7 days' })).toBeInTheDocument()
      expect(screen.getByText('2 other sources')).toBeVisible()
      expect(
        screen.getByText('All time: 40 searches, 20,000 results and 1 analysis. 1 paper analyzed.')
      ).toBeVisible()
    })
    await user.click(screen.getByRole('button', { name: statisticsCopy.showTable }))
    roundTrip(() =>
      expect(screen.getByRole('table', { name: 'Results per day' })).toHaveTextContent(
        'DateSearchesResultsAnalysesHistorical data'
      )
    )
  })

  it('change their failure', async () => {
    await open({ status: 'failed' })
    roundTrip(() => expect(screen.getByText('Can’t load the statistics')).toBeVisible())
  })
})

it('changes the help while it is open, and says which texts the system decides', async () => {
  const { command } = renderApp()
  await act(flush)
  act(() => command('open-help'))
  roundTrip(() => {
    expect(screen.getByRole('dialog', { name: 'TheRSS help' })).toBeVisible()
    expect(screen.getByText(/system language of this Mac/u)).toBeVisible()
  })
})
