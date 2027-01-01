// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardItem } from '../../../../shared/api'
import type { LocalAgentStatus } from '../../../../shared/models'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { detailCopy } from '../copy/detail'
import { readerCopy, TAB_NAMES } from '../copy/common'
import { MessageBar } from '../shell/MessageBar'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { edition, paper, SCOPE, TICKET } from '../today/today.testSupport'
import { ABSTRACT, FakeAnalyses, TITLE, versionOf } from './analysis/analysis.testSupport'
import { AnalysisTab } from './analysis/AnalysisTab'
import { ItemPane } from './ItemPane'
import type { DetailSubject } from './subject'
import { WorkPane } from './WorkPane'

/**
 * D1 on the pages: another program writes the row and nobody says so. The first press sends nothing
 * and shows what the row is now, and the second one sends that.
 */

const copy = detailCopy.analysis
const NUMBER = '2601.00001'
const ID = `arxiv:${NUMBER}v2`
const KEY = arxivKey(NUMBER)
const LOCAL = versionOf(ID)

let fake: FakeAnalyses
let reader: FakeReader
const sent = () => fake.fromItem.count + fake.fromSession.count
const rowOf = (extra: object = {}) =>
  ({
    ...{ id: ID, source: 'arxiv', kind: 'paper', title: TITLE, summary: ABSTRACT, url: LOCAL.url },
    ...{ publishedAt: LOCAL.publishedAt, score: 1, reasons: [], triageState: 'saved', ...extra }
  }) as unknown as DashboardItem

function store(extra: { readonly title?: string; readonly summary?: string }): void {
  // Not `changeOutside`: the library has nothing to tell by itself.
  reader.library.put(KEY, { versions: [{ ...LOCAL, ...extra, saved: true }] })
  fake.record.auto = () => ({ kind: 'saved', item: rowOf(extra) }) as never
}

const report: DetailSubject = {
  ...{ kind: 'report', ticket: { scope: SCOPE, epoch: 1 }, edition: edition() },
  ...{ paper: paper(NUMBER, { title: 'Report title' }), detail: null, reportTicket: TICKET }
}
const PAGES = [
  [
    'a saved item',
    () => <ItemPane item={rowOf()} sessionId={null} workKey={KEY} onClose={vi.fn()} />
  ],
  ['a work of the library', () => <WorkPane workKey={KEY} entry={null} onClose={vi.fn()} />],
  ['a paper of a daily report', () => <AnalysisTab subject={report} />]
] as const

beforeEach(() => {
  fake = new FakeAnalyses()
  reader = new FakeReader()
  reader.library.put(KEY, { marks: { saved: true, read: true } })
  Element.prototype.scrollIntoView = vi.fn()
})

const settle = () =>
  act(async () => {
    for (let step = 0; step < 6; step++) await flush()
  })
async function open(page: () => React.JSX.Element) {
  store({})
  const api = fakeApi(reader, {
    ...fake.api,
    getLocalAgentStatuses: () =>
      Promise.resolve([{ runner: 'claude', label: 'claude', available: true } as LocalAgentStatus]),
    findLocalPaper: async () => {
      const { itemId, title, externalId } = reader.library.works.get(KEY)!.versions[0]!
      return { status: 'found', itemId, title, externalId, sessionId: null }
    }
  })
  const view = renderWithServices(
    <>
      {page()}
      <MessageBar />
    </>,
    api
  )
  const user = userEvent.setup()
  act(() => view.services.library.start())
  await settle()
  const tab = async (name: string) => {
    const found = screen.queryByRole('tab', { name })
    if (found) await user.click(found)
    await settle()
  }
  const press = async () => {
    const start = await screen.findByRole('button', { name: copy.start })
    await vi.waitFor(() => expect(start).not.toHaveAttribute('aria-disabled', 'true'))
    await user.click(start)
    await settle()
  }
  return { ...view, tab, press }
}

describe.each(PAGES)('%s', (_name, page) => {
  it.each([
    ['title', { title: 'Another title' }],
    ['abstract', { summary: 'Another abstract.' }]
  ])('with another %s is shown again, and sent after the next press', async (_what, change) => {
    const { tab, press } = await open(page)
    await tab(TAB_NAMES.analysis)
    store(change)
    await press()
    expect(sent()).toBe(0)
    expect(document.body).toHaveTextContent(copy.changed)
    if (screen.queryByRole('region', { name: readerCopy.paperRegion })) {
      await tab(TAB_NAMES.reading)
      expect(document.body).toHaveTextContent(Object.values(change)[0]!)
      await tab(TAB_NAMES.analysis)
    } else if ('title' in change) expect(document.body).toHaveTextContent(change.title!)
    await press()
    expect(sent()).toBe(1)
    expect(document.body).toHaveTextContent(copy.done('title' in change ? change.title! : TITLE))
  })

  it('without a change is sent at once', async () => {
    const { tab, press } = await open(page)
    await tab(TAB_NAMES.analysis)
    await press()
    expect(sent()).toBe(1)
  })
})
