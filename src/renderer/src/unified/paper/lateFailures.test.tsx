// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TheRSSApi } from '../../../../shared/api'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { textOf } from '../copy/language'
import { wikiCopy } from '../copy/wiki'
import { readerCopy } from '../copy/common'
import { FakeMethod, FakeReader, flush } from '../today/fakeReader.testSupport'
import { versionOf } from './analysis/analysis.testSupport'
import { WorkPane } from './WorkPane'

const NUMBER = '2601.00001'
const KEY = arxivKey(NUMBER)
const NEWER = 'Something newer'

let reader: FakeReader
let openNote: FakeMethod<string, { opened: true }>
let share: FakeMethod<unknown, { shown: boolean }>
let write: FakeMethod<string, void>
beforeEach(() => {
  reader = new FakeReader()
  reader.library.put(KEY, { versions: [versionOf(`arxiv:${NUMBER}v1`)] })
  openNote = new FakeMethod<string, { opened: true }>(null)
  share = new FakeMethod<unknown, { shown: boolean }>(null)
  write = new FakeMethod<string, void>(null)
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh)' })
})
afterEach(() => vi.unstubAllGlobals())

const reading = <WorkPane workKey={KEY} entry={null} onClose={vi.fn()} />
async function show() {
  const status = { arxivId: NUMBER, status: 'recorded', disposition: 'l1', location: null }
  const answers = {
    openLlmWikiNote: openNote.invoke,
    shareLink: share.invoke,
    getLlmWikiStatuses: () =>
      Promise.resolve({ checkedAt: '2026-12-27T00:00:00.000Z', statuses: { [NUMBER]: status } })
  } as unknown as Partial<TheRSSApi>
  const view = renderWithServices(reading, fakeApi(reader, answers))
  await act(flush)
  const user = userEvent.setup()
  // The clipboard that `setup` brings always works.
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: write.invoke } })
  return {
    ...view,
    message: () => {
      const { message } = view.services.shell.getSnapshot()
      return message ? textOf(message.text) : undefined
    },
    choose: async (label: string) => {
      await user.click(screen.getByRole('button', { name: readerCopy.more }))
      await user.click(screen.getByRole('menuitem', { name: label }))
    }
  }
}
const info = () => document.querySelector('.tr-article-meta')!

const ACTIONS = [
  [readerCopy.copyNumber, () => write.last.fail(), readerCopy.numberNotCopied],
  [wikiCopy.openInObsidian, () => openNote.last.fail(), wikiCopy.obsidianFailed],
  [wikiCopy.share, () => share.last.reply({ shown: false }), wikiCopy.shareFailed]
] as const

describe.each(ACTIONS)('“%s” that fails late', (label, fail, text) => {
  it('is said beside the action when a newer one has the message', async () => {
    const { services, message, choose } = await show()
    await choose(label)
    act(() => void services.notify({ text: () => NEWER }))
    await act(async () => {
      fail()
      await flush()
    })
    expect(message()).toBe(NEWER)
    expect(info()).toHaveTextContent(text)
    // The next try ends the old text.
    await choose(label)
    expect(info()).not.toHaveTextContent(text)
  })

  it('has the message bar when nothing newer happened, and is said once', async () => {
    const { message, choose } = await show()
    await choose(label)
    await act(async () => {
      fail()
      await flush()
    })
    expect(message()).toBe(text)
    expect(info()).not.toHaveTextContent(text)
  })

  it('belongs to its paper: after that was closed, another reader says nothing', async () => {
    const { services, message, choose, rerender } = await show()
    await choose(label)
    act(() => void services.notify({ text: () => NEWER }))
    rerender(<WorkPane workKey={arxivKey('2601.00002')} entry={null} onClose={vi.fn()} />)
    await act(async () => {
      fail()
      await flush()
    })
    expect(message()).toBe(NEWER)
    expect(info()).not.toHaveTextContent(text)
    rerender(reading)
    await act(flush)
    expect(info()).not.toHaveTextContent(text)
  })
})

it('a late success of copying is not worth a line', async () => {
  const { services, choose } = await show()
  await choose(readerCopy.copyNumber)
  act(() => void services.notify({ text: () => NEWER }))
  await act(async () => {
    write.last.reply()
    await flush()
  })
  expect(info()).not.toHaveTextContent(readerCopy.numberCopied)
})

describe('R12: two failures that arrive late, in the other order', () => {
  const late = async (fail: () => void) =>
    act(async () => {
      fail()
      await flush()
    })
  const [copying, , sharing] = ACTIONS

  it('the older one does not take the place of the newer one', async () => {
    const { services, message, choose } = await show()
    await choose(wikiCopy.share)
    await choose(readerCopy.copyNumber)
    act(() => void services.notify({ text: () => NEWER }))
    await late(copying[1])
    expect(info()).toHaveTextContent(readerCopy.numberNotCopied)
    await late(sharing[1])
    expect(info()).toHaveTextContent(readerCopy.numberNotCopied)
    expect(info()).not.toHaveTextContent(wikiCopy.shareFailed)
    expect(message()).toBe(NEWER)
  })

  it('the newer one takes the place of the older one', async () => {
    const { services, choose } = await show()
    await choose(wikiCopy.share)
    await choose(readerCopy.copyNumber)
    act(() => void services.notify({ text: () => NEWER }))
    await late(sharing[1])
    expect(info()).toHaveTextContent(wikiCopy.shareFailed)
    await late(copying[1])
    expect(info()).toHaveTextContent(readerCopy.numberNotCopied)
    expect(info()).not.toHaveTextContent(wikiCopy.shareFailed)
  })

  it('the older one is not lost when the newer action has succeeded', async () => {
    const { services, choose } = await show()
    await choose(wikiCopy.share)
    await choose(readerCopy.copyNumber)
    act(() => void services.notify({ text: () => NEWER }))
    await late(() => write.last.reply())
    await late(sharing[1])
    expect(info()).toHaveTextContent(wikiCopy.shareFailed)
  })
})
