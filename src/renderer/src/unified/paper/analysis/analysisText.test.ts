// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest'
import type { WorkVersion } from '../../../../../shared/library'
import { fakeApi, messageTextOf } from '../../app/services.testSupport'
import { createServices, type AppServices } from '../../app/services'
import { detailCopy } from '../../copy/detail'
import { FakeReader, flush } from '../../today/fakeReader.testSupport'
import {
  ABSTRACT,
  FakeAnalyses,
  ITEM,
  keyOf,
  target,
  TITLE,
  versionOf
} from './analysis.testSupport'
import type { AnalysisTarget } from './analysisRuns'

/** D1: only the text that the user has seen is sent. A change needs another look and another press. */

const KEY = keyOf(ITEM)
const NUMBER = '2601.00001'
const urlOf = (number: string) => `https://arxiv.org/abs/${number}`
const V2 = { externalId: `${NUMBER}v2`, url: urlOf(`${NUMBER}v2`) }
type Row = Pick<WorkVersion, 'title' | 'summary' | 'externalId' | 'url'>
const SEEN: Row = { title: TITLE, summary: ABSTRACT, ...V2 }

let fake: FakeAnalyses
let reader: FakeReader
let app: AppServices
const sent = () => fake.fromItem.count + fake.fromSession.count
const message = () => messageTextOf(app)
const changesOf = () => app.triage.getSnapshot().changes.get(ITEM) ?? 0

/** What the database has now. Both ways to read it give the same row. */
function store(row: Row, isSaved: boolean): void {
  reader.library.put(KEY, { versions: [versionOf(ITEM, { ...row, saved: isSaved })] })
  storeSaved(row, isSaved)
}
function storeSaved({ externalId: _number, ...row }: Row, isSaved = true): void {
  const item = { ...row, id: ITEM, source: 'arxiv', kind: 'paper', triageState: 'saved' }
  fake.record.auto = () => (isSaved ? ({ kind: 'saved', item } as never) : null)
}
/** The user has read `row` and presses. */
async function press(row: Row, extra: Partial<AnalysisTarget> = {}): Promise<void> {
  const { title, summary, externalId } = row
  const shown = { title, summary, externalId, sessionId: null }
  app.analysis.start(target(ITEM, { ...shown, ...extra }), 'claude')
  await flush()
  await flush()
}

beforeEach(() => {
  fake = new FakeAnalyses()
  reader = new FakeReader()
  fake.feed(reader.library)
  app = createServices(fakeApi(reader, fake.api))
})

const CHANGES: readonly (readonly [string, Partial<Row>])[] = [
  ['its title', { title: 'Another title' }],
  ['its abstract', { summary: 'Another abstract.' }],
  ['one letter of its abstract', { summary: 'an abstract.' }],
  ['its version', { externalId: `${NUMBER}v3`, url: urlOf(`${NUMBER}v3`) }]
]

describe.each([
  ['a saved row', true],
  ['a row that is not saved', false]
])('%s of the same paper', (_name, isSaved) => {
  it.each(CHANGES)('is not sent when %s has changed', async (_what, change) => {
    const now = { ...SEEN, ...change }
    store(now, isSaved)
    const before = changesOf()
    await press(SEEN)
    expect(sent()).toBe(0)
    expect(fake.stored.size).toBe(0)
    expect(message()).toBe('内容已改变，没有开始分析。请核对后再点一次。')
    expect(app.analysis.getSnapshot().runs.get(ITEM)).toBeUndefined()
    // Every page reads it again, and what it shows then can be sent.
    expect(changesOf()).toBe(before + 1)
    await press(now)
    expect(sent()).toBe(1)
    expect(message()).toBe(detailCopy.analysis.done(now.title))
  })

  it.each<readonly [string, Partial<Row>, Partial<Row>]>([
    ['nothing', {}, {}],
    [
      'only blanks and line ends',
      { summary: 'One  two\r\nthree' },
      { summary: ' One two\nthree ' }
    ],
    ['only blanks of the title', { title: 'A long\n  title' }, { title: 'A long title' }],
    ['only the form of a letter', { title: 'Poincar\u00e9' }, { title: 'Poincare\u0301' }],
    ['a version that the page does not know', { externalId: NUMBER }, {}],
    ['a version that is not stored', {}, { externalId: NUMBER, url: urlOf(NUMBER) }]
  ])('is sent when %s is different', async (_what, seen, now) => {
    store({ ...SEEN, ...now }, isSaved)
    await press({ ...SEEN, ...seen })
    expect(sent()).toBe(1)
  })
})

it('is not sent when the row changes between the two readings before the request', async () => {
  store(SEEN, true)
  reader.library.put(KEY, { versions: [versionOf(ITEM, { ...SEEN, title: 'Another title' })] })
  await press(SEEN)
  expect(sent()).toBe(0)
})

describe('an old record whose work nobody can name', () => {
  const old = { workKey: null }

  it('is sent as before', async () => {
    storeSaved(SEEN)
    await press(SEEN, old)
    expect(fake.fromItem.count).toBe(1)
  })

  it.each(CHANGES)('is not sent when %s has changed', async (_what, change) => {
    const now = { ...SEEN, ...change }
    storeSaved(now)
    await press(SEEN, old)
    expect(sent()).toBe(0)
    expect(message()).toBe(detailCopy.analysis.changed)
    await press(now, old)
    expect(fake.fromItem.count).toBe(1)
  })
})

it('a result of a search is sent as before, also when this computer has another text', async () => {
  store({ ...SEEN, summary: 'Another abstract.' }, false)
  await press(SEEN, { sessionId: 'session', shows: 'search' })
  expect(fake.fromSession.count).toBe(1)
})
