// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { TheRSSApi } from '../../../../shared/api'
import type {
  LlmWikiBatchStatusRequest,
  LlmWikiBatchStatusResponse,
  LlmWikiLibraryStatus
} from '../../../../shared/llmWikiLibrary'
import { createWikiStatusStore } from '../app/wikiStatus'
import { WIKI_NAMES, workListCopy } from '../copy/library'
import { wikiStatusCopy } from '../copy/common'
import { FakeMethod } from '../today/fakeMethod.testSupport'
import { flush } from '../today/fakeReader.testSupport'
import {
  button,
  fill,
  id,
  newReader,
  reader,
  region,
  rowOf,
  settle,
  show
} from './libraryPage.testSupport'
import { contradicts } from './workRows'

beforeEach(newReader)

type Statuses = NonNullable<TheRSSApi['getLlmWikiStatuses']>
const RECORDED = '已收录'

/** The rows ask the same wiki that the filter uses. `hold` keeps the answers back. */
function wiki() {
  const asked: Parameters<Statuses>[0][] = []
  let gate: Promise<void> | null = null
  const getLlmWikiStatuses: Statuses = async (request) => {
    asked.push(request)
    const { recorded } = reader.library
    const checkedAt = '2026-12-27T00:00:00.000Z'
    const none = { recordPath: null, level: null, readStatus: null, reason: null }
    const statuses = request.arxivIds.map((arxivId) => {
      const isRecorded = recorded?.has(arxivId) === true
      const status = recorded === null ? 'unavailable' : isRecorded ? 'recorded' : 'not-found'
      const notePath = isRecorded ? 'note.md' : null
      return [arxivId, { arxivId, status, notePath, checkedAt, ...none }] as const
    })
    await gate
    return { checkedAt, statuses: Object.fromEntries(statuses) }
  }
  return {
    asked,
    answers: { getLlmWikiStatuses },
    hold() {
      let open = (): void => undefined
      gate = new Promise((resolve) => (open = resolve))
      return async () => {
        gate = null
        open()
        await settle()
      }
    }
  }
}
const choice = () => screen.getByRole('combobox', { name: workListCopy.wiki })
const row = (index: number) => rowOf(index).closest('li')!

describe('the wiki status of the rows', () => {
  it.each([
    { name: 'recorded', before: [], after: [id(1)] },
    { name: 'other', before: [id(1)], after: [] }
  ] as const)(
    'never contradicts the filter “$name” after the wiki has changed',
    async ({ name, before, after }) => {
      fill(1)
      reader.library.recorded = new Set(before)
      const { asked, answers, hold } = wiki()
      const { user, command } = await show(undefined, answers)
      const isRecordedNow = name === 'recorded'
      expect(row(1).textContent?.includes(RECORDED)).toBe(!isRecordedNow)
      act(() => command('show-today'))
      await settle()
      reader.library.recorded = new Set(after)
      const release = hold()
      act(() => command('show-saved'))
      await user.selectOptions(choice(), WIKI_NAMES[name])
      await settle()
      // The filter has the work already, and the old status would say the opposite.
      expect(row(1)).not.toHaveTextContent(RECORDED)
      await release()
      expect(row(1).textContent?.includes(RECORDED)).toBe(isRecordedNow)
      // The scan of the main process is good enough; nobody asked for a new one.
      expect(asked.every(({ refresh }) => refresh !== true)).toBe(true)
    }
  )

  it('is asked once for each reading of a row, and not again when the page only renders', async () => {
    fill(60)
    const { asked, answers } = wiki()
    const { user } = await show(undefined, answers)
    expect(asked.map(({ arxivIds }) => arxivIds.length)).toEqual([50])
    await user.click(rowOf(3))
    await user.click(rowOf(4))
    await settle()
    // The reader asks for its own paper only when nobody knows it.
    expect(asked).toHaveLength(1)
    await user.click(button(workListCopy.more(50)))
    await settle()
    expect(asked.map(({ arxivIds }) => arxivIds.length)).toEqual([50, 10])
  })

  it('is unknown after an answer was lost, and never the old one', async () => {
    fill(1)
    reader.library.recorded = new Set([id(1)])
    const { answers } = wiki()
    let isLost = false
    const { command } = await show(undefined, {
      getLlmWikiStatuses: (request) =>
        isLost ? Promise.reject(new Error('Lost')) : answers.getLlmWikiStatuses(request)
    })
    expect(row(1)).toHaveTextContent(RECORDED)
    act(() => command('show-today'))
    isLost = true
    act(() => command('show-saved'))
    await settle()
    expect(row(1)).not.toHaveTextContent(RECORDED)
    expect(row(1)).toHaveTextContent(wikiStatusCopy.unavailable)
    expect(region()).toHaveTextContent(workListCopy.all(1))
  })
})

describe('a repeated request for the wiki status', () => {
  const setup = () => {
    const read = new FakeMethod<LlmWikiBatchStatusRequest, LlmWikiBatchStatusResponse>(null)
    const store = createWikiStatusStore({ getLlmWikiStatuses: read.invoke })
    const answer = async (call: number, status: LlmWikiLibraryStatus['status']) => {
      const statuses = { [id(1)]: { arxivId: id(1), status } as LlmWikiLibraryStatus }
      read.calls[call]?.reply({ checkedAt: '2026-12-27T00:00:00.000Z', statuses })
      await flush()
    }
    const match = () => {
      const found = store.getSnapshot().get(id(1))
      return typeof found === 'object' ? found.status : found
    }
    return { read, store, answer, match }
  }

  it('keeps the known status until the answer, and does not scan the wiki', async () => {
    const { read, store, answer, match } = setup()
    store.request([id(1)], true)
    expect(match()).toBe('pending')
    await answer(0, 'recorded')
    store.request([id(1)])
    expect(read.count).toBe(1)
    store.request([id(1)], true)
    expect(read.last.args).toEqual({ arxivIds: [id(1)] })
    expect(match()).toBe('recorded')
    await answer(1, 'not-found')
    expect(match()).toBe('not-found')
  })

  it('does not take the place of a new scan that is on its way', async () => {
    const { read, store, answer, match } = setup()
    store.refresh([id(1)])
    store.request([id(1)], true)
    expect(read.count).toBe(1)
    await answer(0, 'recorded')
    expect(match()).toBe('recorded')
    store.request([id(1)], true)
    expect(read.count).toBe(2)
  })
})

describe('a status beside the filter', () => {
  it.each([
    ['recorded', 'recorded', false],
    ['recorded', 'not-found', true],
    ['recorded', 'note-missing', true],
    ['recorded', 'unavailable', false],
    ['other', 'recorded', true],
    ['other', 'ambiguous', false],
    ['all', 'recorded', false],
    ['all', 'not-found', false]
  ] as const)('“%s” and “%s”: %s', (filter, status, isWrong) => {
    expect(contradicts(filter, status)).toBe(isWrong)
  })
})
