// @vitest-environment jsdom

import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TheRSSApi } from '../../../../shared/api'
import type { LocalPaperLookup } from '../../../../shared/discoverHistory'
import type { AnalysisArtifactState } from '../../../../shared/models'
import type { ReportReaderResult } from '../../../../shared/reportReader'
import { arxivKey, FakeLibrary } from '../app/fakeLibrary.testSupport'
import { renderWithServices } from '../app/services.testSupport'
import { fakeUnified } from '../app/unified.testSupport'
import type { MenuEntry } from '../components/Menu'
import { textOf } from '../copy/language'
import { wikiCopy } from '../copy/wiki'
import { libraryCopy, wikiStatusCopy } from '../copy/common'
import type { DetailSubject, OpenedState } from '../paper/subject'
import { flush } from '../today/fakeReader.testSupport'
import {
  edition,
  FIRST,
  note,
  paper,
  report,
  SCOPE,
  TICKET,
  tokenFor
} from '../today/today.testSupport'
import { useWikiEntries } from './useWikiEntries'
import { FakeWiki, paperItem, repositoryItem, wikiStatus } from './wiki.testSupport'

const FOUND: LocalPaperLookup = {
  status: 'found',
  itemId: `arxiv:${FIRST}v2`,
  externalId: `${FIRST}v2`,
  title: 'The local title',
  sessionId: 'session-9'
}
const NOTE_TOKEN = tokenFor('b')

const item = (extra: object = {}): DetailSubject => ({
  kind: 'item',
  item: paperItem,
  sessionId: 'session-1',
  ...extra
})

const NOT_READY = {
  seq: 1,
  status: { phase: 'failed', problem: 'busy', fault: null },
  value: null
} as const

/** An open report paper. `result` is null for a paper that is not open. */
function reportPaper(
  result: ReportReaderResult | null = edition({
    note: note(FIRST),
    noteToken: NOTE_TOKEN
  } as Partial<ReportReaderResult>),
  obsidianEnabled = true
): DetailSubject {
  return {
    kind: 'report',
    ticket: { scope: SCOPE, epoch: 1 },
    edition: result ?? edition(),
    paper: paper(FIRST),
    reportTicket: TICKET,
    detail: result && report(result, { obsidianEnabled })
  }
}

describe('the menu entries of the wiki and of sharing', () => {
  let wiki: FakeWiki
  const calls = {
    openReaderInObsidian: vi.fn<NonNullable<TheRSSApi['openReaderInObsidian']>>(),
    openLlmWikiNote: vi.fn<TheRSSApi['openLlmWikiNote']>(),
    shareLink: vi.fn<NonNullable<TheRSSApi['shareLink']>>(),
    findLocalPaper: vi.fn<NonNullable<TheRSSApi['findLocalPaper']>>()
  }
  const show = async (subject: DetailSubject, answers: Partial<TheRSSApi> = {}) => {
    let entries: readonly MenuEntry[] = []
    function Probe() {
      entries = useWikiEntries(subject)
      return null
    }
    const view = renderWithServices(<Probe />, wiki.api({ ...calls, ...answers }))
    await act(flush)
    return {
      ...view,
      labels: () => entries.map(({ label }) => label),
      entry: (label: string) => entries.find((one) => one.label === label)!,
      select: async (label: string) => {
        act(() => entries.find((one) => one.label === label)!.onSelect())
        await act(flush)
      },
      message: () => {
        const { message } = view.services.shell.getSnapshot()
        return message ? textOf(message.text) : undefined
      }
    }
  }

  beforeEach(() => {
    wiki = new FakeWiki()
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (Macintosh)' })
    calls.openReaderInObsidian.mockReset().mockResolvedValue({ opened: true })
    calls.openLlmWikiNote.mockReset().mockResolvedValue({ opened: true })
    calls.shareLink.mockReset().mockResolvedValue({ shown: true })
    calls.findLocalPaper.mockReset().mockResolvedValue(FOUND)
  })
  afterEach(() => vi.unstubAllGlobals())

  describe('the test package (P9)', () => {
    it.each([
      ['a report paper', reportPaper(), wikiCopy.promote],
      ['a paper', item(), wikiCopy.promote],
      ['another item', item({ item: repositoryItem }), wikiCopy.capture]
    ])('cannot write %s to the wiki, but it can still read', async (_name, subject, label) => {
      const { api } = fakeUnified({ mode: 'test-package', canWriteWiki: false })
      const { entry, labels, services } = await show(subject, { unified: api })
      await act(async () => void (await services.preferences.first()))
      expect(entry(label)).toMatchObject({ disabled: true, hint: '测试包不写入知识库' })
      if (labels().includes(wikiCopy.openInObsidian) && subject.kind === 'report')
        expect(entry(wikiCopy.openInObsidian).disabled).toBe(false)
      expect(entry(wikiCopy.share).disabled).toBe(false)
    })
  })

  describe('which entries exist', () => {
    it('has the entries of a paper, of other items and of an old analysis', async () => {
      const paperEntries = [wikiCopy.openInObsidian, wikiCopy.share, wikiCopy.promote]
      expect((await show(reportPaper())).labels()).toEqual(paperEntries)
      expect((await show(item())).labels()).toEqual(paperEntries)
      expect((await show(item({ item: repositoryItem }))).labels()).toEqual([
        wikiCopy.share,
        wikiCopy.capture
      ])
      const state = { artifact: {}, freshness: 'source_missing' } as AnalysisArtifactState
      expect((await show({ kind: 'analysis', state })).labels()).toEqual([])
    })

    it('leaves out what this computer, the address or the application does not have', async () => {
      const local = { ...repositoryItem, url: 'http://127.0.0.1/' }
      expect((await show(item({ item: local }))).labels()).toEqual([wikiCopy.capture])
      const secret = { ...repositoryItem, url: 'https://user:key@example.org/' }
      expect((await show(item({ item: secret }))).labels()).toEqual([wikiCopy.capture])
      const other = { ...paperItem, source: 'folo:1', url: 'https://example.org/' }
      expect((await show(item({ item: other }))).labels()).toEqual([wikiCopy.share])
      vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (X11; Linux)' })
      expect((await show(item({ item: repositoryItem }))).labels()).toEqual([wikiCopy.capture])
    })
  })

  it('R1: shares only an address that is known to be of the opened object', async () => {
    const row: { externalId?: string } = { ...paperItem }
    delete row.externalId
    const open = async (extra: object) =>
      (await show(item({ item: row, sessionId: null, ...extra }))).entry(wikiCopy.share)
    const opened = (state: OpenedState) => ({ opened: { itemId: paperItem.id, state } })
    for (const state of ['checking', 'other', 'unknown'] as const)
      expect(await open({ workKey: arxivKey(FIRST), ...opened(state) })).toMatchObject({
        disabled: true,
        hint: wikiCopy.notChecked
      })
    expect(await open({ workKey: null, ...opened('own') })).toMatchObject({ disabled: false })
    // A list or a work gives only contents that are its own, and does not name an opened record.
    expect(await open({ workKey: arxivKey(FIRST), checked: false })).toMatchObject({
      disabled: false
    })
    const { labels } = await show({ kind: 'work', key: arxivKey(FIRST), entry: null })
    expect(labels()).not.toContain(wikiCopy.share)
  })

  it('cannot promote or capture while the library is not ready', async () => {
    const { entry, services } = await show(reportPaper(), {
      library: { ...new FakeLibrary().api, projects: () => Promise.resolve(NOT_READY) }
    })
    await act(async () => {
      services.library.start()
      await flush()
    })
    expect(entry(wikiCopy.promote)).toMatchObject({ disabled: true, hint: libraryCopy.notReady })
    expect(entry(wikiCopy.share).disabled).toBe(false)
  })

  describe('Obsidian', () => {
    it('opens the note of a report paper with the token of its own reply', async () => {
      const { select, message } = await show(reportPaper())
      await select(wikiCopy.openInObsidian)
      expect(calls.openReaderInObsidian).toHaveBeenCalledExactlyOnceWith({
        kind: 'daily',
        date: '2026-12-20',
        expectedScope: SCOPE,
        expectedTarget: NOTE_TOKEN,
        format: 'json',
        arxivId: FIRST
      })
      expect(message()).toBeUndefined()
    })

    it.each([
      ['there is no note', { note: note(FIRST, { status: 'missing' }) }],
      ['the note belongs to another paper', { note: note('2601.00002'), noteToken: NOTE_TOKEN }],
      ['the note has no token', { note: note(FIRST) }]
    ])('opens the edition without a number when %s', async (_name, extra) => {
      const result = edition({ kind: 'weekly', format: 'markdown', ...extra })
      const { select } = await show(reportPaper(result))
      await select(wikiCopy.openInObsidian)
      expect(calls.openReaderInObsidian).toHaveBeenCalledExactlyOnceWith({
        kind: 'weekly',
        date: '2026-12-20',
        expectedScope: SCOPE,
        expectedTarget: tokenFor('a'),
        format: 'markdown'
      })
    })

    it('explains why a report paper cannot be opened', async () => {
      const hintOf = async (subject: DetailSubject) => {
        const entry = (await show(subject)).entry(wikiCopy.openInObsidian)
        expect(entry.disabled).toBe(true)
        return entry.hint
      }
      expect(await hintOf(reportPaper(null))).toBe(wikiCopy.openPaperFirst)
      expect(await hintOf(reportPaper(edition(), false))).toBe(wikiCopy.obsidianOff)
      const nothing = { ...edition(), editionToken: undefined }
      expect(await hintOf(reportPaper(nothing))).toBe(wikiCopy.nothingToOpen)
      expect(await hintOf(reportPaper(edition({ format: null })))).toBe(wikiCopy.nothingToOpen)
    })

    it('says when Obsidian did not open', async () => {
      calls.openReaderInObsidian.mockRejectedValue(new Error('/Users/someone/private'))
      const { select, message } = await show(reportPaper())
      await select(wikiCopy.openInObsidian)
      expect(message()).toBe(wikiCopy.obsidianFailed)
    })

    it('opens a collected item through the wiki', async () => {
      const { entry, select, message } = await show(item())
      expect(entry(wikiCopy.openInObsidian).disabled).toBe(false)
      await select(wikiCopy.openInObsidian)
      expect(calls.openLlmWikiNote).toHaveBeenCalledExactlyOnceWith(FIRST)
      expect(message()).toBeUndefined()
      calls.openLlmWikiNote.mockRejectedValue(new Error('failed'))
      await select(wikiCopy.openInObsidian)
      expect(message()).toBe(wikiCopy.obsidianFailed)
    })

    it('opens a record without a note', async () => {
      wiki.status.mockResolvedValue({
        checkedAt: '',
        statuses: { [FIRST]: wikiStatus({ notePath: null }) }
      })
      expect((await show(item())).entry(wikiCopy.openInObsidian).disabled).toBe(false)
    })

    it.each(['note-missing', 'ambiguous', 'not-found', 'unavailable'] as const)(
      'does not open an item with the status %s',
      async (status) => {
        const reply = wikiStatus({ status })
        wiki.status.mockResolvedValue({ checkedAt: '', statuses: { [FIRST]: reply } })
        const entry = (await show(item())).entry(wikiCopy.openInObsidian)
        expect(entry).toMatchObject({ disabled: true, hint: wikiStatusCopy.detail(reply) })
      }
    )

    it('waits for the status, and explains a failed one', async () => {
      wiki.status.mockReturnValue(new Promise(() => {}))
      expect((await show(item())).entry(wikiCopy.openInObsidian)).toMatchObject({
        disabled: true,
        hint: wikiStatusCopy.checkingDetail
      })
      wiki.status.mockRejectedValue(new Error('failed'))
      expect((await show(item())).entry(wikiCopy.openInObsidian)).toMatchObject({
        disabled: true,
        hint: wikiStatusCopy.unavailable
      })
    })

    it('says that no wiki was selected', async () => {
      wiki.status.mockRejectedValue(new Error('failed'))
      const getWiki = async () => ({ status: 'unselected' }) as const
      const unified = fakeUnified({}, { getWiki }).api
      expect((await show(item(), { unified })).entry(wikiCopy.openInObsidian)).toMatchObject({
        disabled: true,
        hint: wikiStatusCopy.unselected
      })
    })
  })

  describe('sharing', () => {
    it('gives only the title and the address', async () => {
      const { select, message } = await show(reportPaper())
      await select(wikiCopy.share)
      expect(calls.shareLink).toHaveBeenLastCalledWith({
        title: `Paper ${FIRST}`,
        url: `https://arxiv.org/abs/${FIRST}`
      })
      expect(message()).toBeUndefined()
      const long = await show(item({ item: { ...repositoryItem, title: 'x'.repeat(1_200) } }))
      await long.select(wikiCopy.share)
      expect(calls.shareLink).toHaveBeenLastCalledWith({
        title: 'x'.repeat(1_000),
        url: repositoryItem.url
      })
    })

    it('says when the menu of the system did not open', async () => {
      calls.shareLink.mockResolvedValue({ shown: false })
      const { select, message, services } = await show(item())
      await select(wikiCopy.share)
      expect(message()).toBe(wikiCopy.shareFailed)
      act(() => services.shell.closeMessage())
      calls.shareLink.mockRejectedValue(new Error('failed'))
      await select(wikiCopy.share)
      expect(message()).toBe(wikiCopy.shareFailed)
    })
  })

  describe('promotion and capture', () => {
    it('promotes the local item of a report paper with its version', async () => {
      const { entry, select, services } = await show(reportPaper())
      expect(calls.findLocalPaper).toHaveBeenCalledExactlyOnceWith(FIRST)
      expect(entry(wikiCopy.promote).disabled).toBe(false)
      await select(wikiCopy.promote)
      expect(textOf(services.shell.getSnapshot().dialog!.label)).toBe(wikiCopy.title.promotion)
      expect(wiki.latest.last.args).toBe(FOUND.itemId)
      expect(wiki.preview.count).toBe(0)
    })

    it.each([
      ['none', { status: 'none' }],
      ['ambiguous', { status: 'ambiguous' }],
      ['pending', null],
      ['failed', new Error('failed')]
    ] as const)('explains why the local item is not known: %s', async (status, reply) => {
      calls.findLocalPaper.mockImplementation(() =>
        reply === null
          ? new Promise(() => {})
          : reply instanceof Error
            ? Promise.reject(reply)
            : Promise.resolve(reply)
      )
      expect((await show(reportPaper())).entry(wikiCopy.promote)).toMatchObject({
        disabled: true,
        hint: wikiCopy.localPaper[status]
      })
    })

    it('looks the paper up again after the lookups were dropped', async () => {
      const { services, entry } = await show(reportPaper())
      act(() => services.localPapers.invalidate())
      await act(flush)
      expect(calls.findLocalPaper).toHaveBeenCalledTimes(2)
      expect(entry(wikiCopy.promote).disabled).toBe(false)
    })

    it('waits until the record of an open item was read', async () => {
      expect((await show(item({ checked: false }))).entry(wikiCopy.promote)).toMatchObject({
        disabled: true,
        hint: wikiCopy.notChecked
      })
      const { entry, select, services } = await show(item({ checked: true, item: repositoryItem }))
      expect(entry(wikiCopy.capture)).toMatchObject({ disabled: false })
      await select(wikiCopy.capture)
      expect(textOf(services.shell.getSnapshot().dialog!.label)).toBe(wikiCopy.title.inbox)
      expect(wiki.previewCapture.last.args).toEqual([repositoryItem.id, 'session-1'])
    })
  })
})
