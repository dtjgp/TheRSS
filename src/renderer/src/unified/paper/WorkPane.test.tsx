// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryEntry, WorkKey, WorkVersion } from '../../../../shared/library'
import { arxivKey, itemKey } from '../app/fakeLibrary.testSupport'
import { currentSelection } from '../app/selection'
import { fakeApi, renderWithServices } from '../app/services.testSupport'
import { detailCopy } from '../copy/detail'
import { recordCopy } from '../copy/search'
import { itemCopy, listCopy, paperNumber, readerCopy, shortDate, TAB_NAMES } from '../copy/common'
import { FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { DATES, edition, FIRST, paper, report, SECOND } from '../today/today.testSupport'
import { mayUseContent } from './reading/useOwnRecord'
import type { DetailSubject } from './subject'
import { WorkPane, type WorkPaneProps } from './WorkPane'

const subjects: string[] = []
const checks: unknown[] = []
/** What the analysis gets, and whether its content may be used. */
const last = () => {
  const { subject } = given
  return { opened: 'opened' in subject! ? subject.opened : null, may: mayUseContent(subject!) }
}
const given: { subject: DetailSubject | null } = { subject: null }
vi.mock('./analysis/AnalysisTab', () => ({
  AnalysisTab: ({ subject }: { readonly subject: DetailSubject }) => {
    subjects.push(subject.kind)
    given.subject = subject
    checks.push('checked' in subject ? subject.checked : null)
    return <p>Analysis of {subject.kind}</p>
  }
}))
vi.mock('../wiki/useWikiEntries', () => ({ useWikiEntries: () => [] }))

const KEY = arxivKey(FIRST)
const version = (number: string, extra: Partial<WorkVersion> = {}): WorkVersion => ({
  itemId: `arxiv:${number}`,
  source: 'arxiv',
  externalId: number,
  title: `Title of ${number}`,
  authors: ['A. Author', 'B. Author'],
  summary: `Abstract of ${number}`,
  url: `https://arxiv.org/abs/${number}`,
  publishedAt: '2026-12-17T00:00:00.000Z',
  obtainedAt: new Date(2026, 11, 28, 14, 5).toISOString(),
  about: false,
  saved: true,
  ...extra
})
const READ = { kind: 'mark', mark: 'read', by: 'opening' } as const
const V2 = version(`${FIRST}v2`)
const V1 = version(`${FIRST}v1`, { about: true, saved: false })

let reader: FakeReader
async function show(props: Partial<WorkPaneProps> = {}) {
  const onClose = vi.fn()
  const element = (extra: Partial<WorkPaneProps> = {}) => (
    <WorkPane workKey={KEY} entry={null} onClose={onClose} {...props} {...extra} />
  )
  const view = renderWithServices(element(), fakeApi(reader))
  await act(flush)
  return {
    ...view,
    onClose,
    user: userEvent.setup(),
    change: async (extra: Partial<WorkPaneProps>) => {
      view.rerender(element(extra))
      await act(flush)
    }
  }
}
const title = () => screen.getByRole('heading', { level: 1 })
const button = (name: string) => screen.getByRole('button', { name })
const pane = () => screen.getByRole('region', { name: readerCopy.paperRegion })

// A date of another year is shown with its year, so the day of the run must not matter. Only `Date`
// stands still; the timers stay real.
beforeEach(() => void vi.setSystemTime(new Date(2026, 11, 31, 12)))
afterEach(() => void vi.useRealTimers())
beforeEach(() => {
  reader = new FakeReader()
  subjects.length = 0
  Element.prototype.scrollIntoView = vi.fn()
})

describe('which content is shown', () => {
  it('the newest daily report of the current source, like on the page of today', async () => {
    reader.library.put(KEY, { editions: [DATES[1], DATES[2]], versions: [V2] })
    await show()
    expect(reader.report.calls.map(({ args }) => [args.date, args.arxivId])).toEqual([
      [DATES[1], undefined],
      [DATES[1], FIRST]
    ])
    expect(title()).toHaveTextContent(`Paper ${FIRST}`)
    expect(pane()).toHaveTextContent('Synthetic reason')
    expect(pane()).toHaveTextContent(shortDate(DATES[1]))
    // Opening it is reading it. Nobody chose a content, so the write names only the work.
    expect(reader.library.changes()).toEqual([
      { ...READ, key: KEY, value: true, origin: { kind: 'work' } }
    ])
  })

  it('else the stored version, with its authors and the time when it was obtained', async () => {
    reader.library.put(KEY, { versions: [V2] })
    await show()
    expect(title()).toHaveTextContent(V2.title)
    expect(pane()).toHaveTextContent(V2.summary!)
    expect(pane()).toHaveTextContent(itemCopy.authors(V2.authors))
    expect(pane()).toHaveTextContent('取得于 12月28日 14:05')
    expect(reader.report.count).toBe(0)
    expect(reader.library.changes()).toMatchObject([{ ...READ, origin: { kind: 'work' } }])
  })

  it('else only what is known: the title with its source, the number and the original', async () => {
    const from = { report: 'weekly', date: '2026-12-20' } as const
    reader.library.put(KEY, { entry: { title: { text: 'From a weekly', from } } })
    await show()
    expect(title()).toHaveTextContent('From a weekly')
    expect(pane()).toHaveTextContent(itemCopy.titleFrom(from))
    expect(pane()).toHaveTextContent(paperNumber(FIRST))
    expect(pane()).toHaveTextContent(itemCopy.noContent)
    for (const link of screen.getAllByRole('link', { name: readerCopy.openOriginal }))
      expect(link).toHaveAttribute('href', `https://arxiv.org/abs/${FIRST}`)
    // There was nothing to read.
    expect(reader.library.changes()).toEqual([])
  })

  it('says that a title is unknown, also for a work without any record', async () => {
    await show()
    expect(title()).toHaveTextContent(itemCopy.unknownTitle)
    expect(pane()).toHaveTextContent(paperNumber(FIRST))
    expect(button(listCopy.save)).toBeEnabled()
  })

  it('no paper, but a local item that nothing describes any more', async () => {
    await show({ workKey: itemKey('github:owner/name') })
    expect(pane()).toHaveTextContent(itemCopy.noItemContent)
    expect(screen.queryByRole('link', { name: readerCopy.openOriginal })).toBeNull()
  })
})

describe('what cannot be read', () => {
  it('the daily report: the stored version takes its place, until it can be read', async () => {
    reader.library.put(KEY, { editions: [DATES[1]], versions: [V2] })
    reader.report.auto = refuse
    const { user } = await show()
    expect(title()).toHaveTextContent(V2.title)
    expect(pane()).toHaveTextContent(itemCopy.dailyFailed)
    reader.report.auto = ({ date }) => report(edition(date ? { date } : {}))
    await user.click(button(itemCopy.retry))
    await act(flush)
    expect(title()).toHaveTextContent(`Paper ${FIRST}`)
    expect(pane()).not.toHaveTextContent(itemCopy.dailyFailed)
  })

  it('the daily report on screen, after a setting: it stays, and the work can be marked', async () => {
    reader.library.put(KEY, { editions: [DATES[1]], versions: [V2] })
    reader.report.auto = ({ date }) => report(edition(date ? { date } : {}))
    const { services, user } = await show()
    const { auto } = reader.report
    reader.report.auto = refuse
    await act(async () => {
      await services.readerSettings.save('obsidian', { obsidian: true })
      await flush()
    })
    expect(title()).toHaveTextContent(`Paper ${FIRST}`)
    expect(pane()).toHaveTextContent('Synthetic reason')
    expect(pane()).toHaveTextContent(itemCopy.dailyOutdated)
    expect(button(listCopy.save)).toBeEnabled()
    reader.report.auto = auto
    await user.click(button(itemCopy.retry))
    await act(flush)
    expect(pane()).toHaveTextContent('Synthetic reason')
    expect(pane()).not.toHaveTextContent(itemCopy.dailyOutdated)
  })

  it.each([
    ['nobody answers', () => refuse()],
    ['the paper has left the edition', () => report(edition({ papers: [paper(SECOND)] }))]
  ])('the daily report without a stored version, because %s', async (_, answer) => {
    reader.library.put(KEY, { editions: [DATES[1]] })
    reader.report.auto = answer
    await show()
    // The work itself was read, so its marks can be changed and the text names only the report.
    expect(pane()).toHaveTextContent(itemCopy.dailyFailedAlone)
    expect(pane()).not.toHaveTextContent(itemCopy.recordFailed)
    expect(button(listCopy.save)).toBeEnabled()
    expect(title()).not.toHaveTextContent(itemCopy.unknownTitle)
    expect(title()).toHaveTextContent(paperNumber(FIRST))
    expect(button(itemCopy.retry)).toBeEnabled()
  })

  it('the record itself: the opened row keeps its title, and nothing is called unknown', async () => {
    reader.library.put(KEY, { versions: [V2] })
    const answer = reader.library.work.auto
    reader.library.work.auto = refuse
    const entry: LibraryEntry = {
      ...reader.library.entryOf(KEY),
      title: { text: 'The title of the row', from: 'item' }
    }
    const { user } = await show({ entry })
    expect(title()).toHaveTextContent('The title of the row')
    expect(pane()).toHaveTextContent(itemCopy.recordFailed)
    reader.library.work.auto = answer
    await user.click(button(itemCopy.retry))
    await act(flush)
    expect(title()).toHaveTextContent(V2.title)
  })

  it('R2-05: the record on screen again: the text stays, and it is said that it can be old', async () => {
    reader.library.put(KEY, { versions: [V2] })
    const answer = reader.library.work.auto
    const { user, services } = await show()
    expect(pane()).not.toHaveTextContent(itemCopy.mayHaveChanged)
    reader.library.changeOutside(() =>
      reader.library.put(KEY, { versions: [{ ...V2, title: 'Changed elsewhere' }] })
    )
    reader.library.work.auto = refuse
    await act(async () => {
      services.library.focused()
      await flush()
    })
    expect(title()).toHaveTextContent(V2.title)
    expect(pane()).toHaveTextContent(itemCopy.mayHaveChanged)
    // Nothing is saved or analysed that can be another version now.
    expect(button(listCopy.save)).toBeDisabled()
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.analysis }))
    expect(checks.at(-1)).toBe(false)
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    // Another failure changes nothing.
    await user.click(button(itemCopy.retry))
    await act(flush)
    expect(title()).toHaveTextContent(V2.title)
    expect(pane()).toHaveTextContent(itemCopy.mayHaveChanged)

    reader.library.work.auto = answer
    await user.click(button(itemCopy.retry))
    await act(flush)
    expect(title()).toHaveTextContent('Changed elsewhere')
    expect(pane()).not.toHaveTextContent(itemCopy.mayHaveChanged)
    expect(button(listCopy.save)).toBeEnabled()
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.analysis }))
    expect(checks.at(-1)).toBe(true)
  })

  it('a version that was asked for: nothing uses its text while it can be old', async () => {
    reader.library.put(KEY, { versions: [V2] })
    const { user, services } = await show({ itemId: V2.itemId })
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.analysis }))
    expect(last()).toEqual({ opened: { itemId: V2.itemId, state: 'own' }, may: true })
    reader.library.changeOutside(() => undefined)
    reader.library.work.auto = refuse
    await act(async () => {
      services.library.focused()
      await flush()
    })
    expect(last()).toEqual({ opened: { itemId: V2.itemId, state: 'unknown' }, may: false })
  })

  describe.each(['the record', 'a version', 'the record on screen'])(
    'S1: “retry” that goes away with its focus, for %s',
    (what) => {
      it.each([false, true])('the user has moved meanwhile: %s', async (hasMoved) => {
        reader.library.put(KEY, { versions: [V2] })
        const { work } = reader.library
        if (what === 'the record') work.auto = refuse
        const { user, services } = await show(what === 'a version' ? { itemId: V1.itemId } : {})
        if (what === 'the record on screen') {
          reader.library.changeOutside(() => undefined)
          work.auto = refuse
          await act(async () => {
            services.library.focused()
            await flush()
          })
        }
        work.auto = null
        act(() => button(itemCopy.retry).focus())
        await user.keyboard('{Enter}')
        await act(flush)
        const other = button(readerCopy.close)
        if (hasMoved) act(() => other.focus())
        reader.library.put(KEY, { versions: [V2, V1] })
        await act(async () => {
          work.last.reply(reader.library.recordReply(KEY))
          await flush()
        })
        expect(screen.queryByRole('button', { name: itemCopy.retry })).toBeNull()
        expect(hasMoved ? other : title()).toHaveFocus()
      })
    }
  )

  it('has no retry anywhere for the library of a newer application', async () => {
    reader.library.put(KEY, { versions: [V2] })
    const { services } = await show()
    const failure = { phase: 'failed', problem: 'newer', fault: null } as const
    reader.library.status = failure
    await act(async () => {
      services.library.focused()
      services.records.read(KEY)
      await flush()
    })
    expect(services.library.getSnapshot().status).toEqual(failure)
    expect(pane()).toHaveTextContent(itemCopy.mayHaveChanged)
    expect(screen.queryByRole('button', { name: itemCopy.retry })).toBeNull()
  })

  it('has no retry for a record that a newer application keeps', async () => {
    reader.library.status = { phase: 'failed', problem: 'newer', fault: null }
    await show()
    expect(pane()).toHaveTextContent(itemCopy.recordFailed)
    expect(screen.queryByRole('button', { name: itemCopy.retry })).toBeNull()
  })

  it('says nothing about an analysis before the content is known', async () => {
    reader.library.put(KEY, { versions: [V2] })
    reader.library.work.auto = null
    await show({ initialTab: 'analysis' })
    expect(subjects).toEqual([])
    await act(async () => {
      for (const { reply } of reader.library.work.calls) reply(reader.library.recordReply(KEY))
      await flush()
    })
    expect(new Set(subjects)).toEqual(new Set(['item']))
  })
})

describe('the versions of a work', () => {
  beforeEach(() => reader.library.put(KEY, { versions: [V2, V1] }))

  it('are named, and another one replaces the whole content', async () => {
    const { user } = await show()
    expect(pane()).toHaveTextContent('版本 v2，另有 v1')
    await user.click(button('v1'))
    expect(title()).toHaveTextContent(V1.title)
    expect(title()).toHaveFocus()
    expect(pane()).toHaveTextContent('版本 v1，另有 v2')
    expect(pane()).toHaveTextContent('约 12月28日取得')
    // The marks belong to the work, so the user can mark it as unread between two versions.
    expect(reader.library.changes()).toHaveLength(1)
  })

  it('stand beside the daily report, in both directions', async () => {
    reader.library.put(KEY, { editions: [DATES[0]] })
    const { user } = await show()
    expect(pane()).toHaveTextContent(`${itemCopy.daily}，另有 v2 v1`)
    await user.click(button('v1'))
    expect(title()).toHaveTextContent(V1.title)
    await user.click(button(itemCopy.daily))
    await act(flush)
    expect(title()).toHaveTextContent(`Paper ${FIRST}`)
  })

  it('one that was asked for is shown in place of the daily report', async () => {
    reader.library.put(KEY, { editions: [DATES[0]] })
    await show({ itemId: V1.itemId })
    expect(title()).toHaveTextContent(V1.title)
    expect(reader.report.count).toBe(0)
  })
})

describe('a version that was asked for and is not there any more', () => {
  const says = (text: string) => expect(pane()).toHaveTextContent(text)
  const isGone = () => {
    says(recordCopy.unavailable)
    expect(title()).toHaveTextContent(paperNumber(FIRST))
    for (const { title: other, summary } of [V1, V2]) {
      expect(pane()).not.toHaveTextContent(other)
      expect(pane()).not.toHaveTextContent(summary!)
    }
    // Neither the daily report nor a write for another version.
    expect(reader.report.count).toBe(0)
    expect(screen.queryByRole('button', { name: listCopy.save })).toBeNull()
    expect(screen.queryByRole('button', { name: readerCopy.joinProject })).toBeNull()
    expect(currentSelection()).toMatchObject({ toggleSave: null, dismiss: null })
  }

  it.each([
    ['another version', { versions: [V2] }],
    ['a daily report', { versions: [V2], editions: [DATES[0]] }],
    ['nothing', { versions: [] }]
  ])('is not replaced by %s, and nothing becomes read', async (_name, work) => {
    reader.library.put(KEY, {
      ...work,
      entry: { title: { text: V2.title, from: 'item' } }
    })
    const { user } = await show({ itemId: V1.itemId })
    isGone()
    expect(reader.library.changes()).toEqual([])
    // The other versions are of the same work, but no action takes one of them in its place.
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.analysis }))
    expect(last()).toEqual({ opened: { itemId: V1.itemId, state: 'other' }, may: false })
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    // The same version is shown as soon as it can be read.
    reader.library.put(KEY, { versions: [V2, V1] })
    await user.click(button(itemCopy.retry))
    await act(flush)
    expect(title()).toHaveTextContent(V1.title)
    expect(pane()).not.toHaveTextContent(recordCopy.unavailable)
    expect(reader.library.changes()).toMatchObject([
      { mark: 'read', by: 'opening', origin: { kind: 'item', itemId: V1.itemId } }
    ])
  })

  it('also when nothing is stored for the whole work', async () => {
    await show({ itemId: V1.itemId })
    isGone()
    expect(reader.library.changes()).toEqual([])
  })

  it('also when it goes away while it is on screen, and its notes stay', async () => {
    reader.library.put(KEY, { versions: [V2, V1] })
    reader.library.putNotes(KEY, ['About the work'])
    const { user, services } = await show({ itemId: V1.itemId })
    expect(title()).toHaveTextContent(V1.title)
    await act(async () => {
      reader.library.changeOutside(() => reader.library.put(KEY, { versions: [V2] }))
      services.library.focused()
      await flush()
    })
    isGone()
    await user.click(screen.getByRole('tab', { name: new RegExp(TAB_NAMES.notes, 'u') }))
    expect(pane()).toHaveTextContent('About the work')
  })

  it('M1: a note is written for the work and for none of its versions, with the draft', async () => {
    reader.library.put(KEY, { versions: [V2, V1] })
    const { user, services } = await show({ itemId: V1.itemId })
    await user.click(screen.getByRole('tab', { name: new RegExp(TAB_NAMES.notes, 'u') }))
    await user.type(screen.getByRole('textbox'), 'Begun with v1')
    await act(async () => {
      reader.library.changeOutside(() => reader.library.put(KEY, { versions: [V2] }))
      services.library.focused()
      await flush()
    })
    expect(title()).toHaveTextContent(paperNumber(FIRST))
    expect(screen.getByRole('textbox')).toHaveValue('Begun with v1')
    await user.click(button(detailCopy.notes.save))
    await act(flush)
    expect(reader.library.changes().filter(({ kind }) => kind === 'add-note')).toMatchObject([
      { key: KEY, origin: { kind: 'work' }, text: 'Begun with v1' }
    ])
    expect(pane()).toHaveTextContent('Begun with v1')
  })

  it('says “loading” while an older record without it is read again, and not that it is gone', async () => {
    reader.library.put(KEY, { versions: [V2] })
    const { services, change } = await show()
    expect(title()).toHaveTextContent(V2.title)
    const { auto } = reader.library.work
    reader.library.work.auto = null
    act(() => services.records.read(KEY))
    await change({ itemId: V1.itemId, key: 'again' } as Partial<WorkPaneProps>)
    expect(pane()).not.toHaveTextContent(V2.title)
    expect(pane()).not.toHaveTextContent(recordCopy.unavailable)
    says(readerCopy.loadingPaper)
    reader.library.put(KEY, { versions: [V2, V1] })
    reader.library.work.auto = auto
    await act(async () => {
      reader.library.work.last.reply(reader.library.recordReply(KEY))
      await flush()
    })
    expect(title()).toHaveTextContent(V1.title)
  })

  it('a version that the user chose later falls back as before', async () => {
    reader.library.put(KEY, { versions: [V2, V1] })
    const { user, services } = await show({ itemId: V2.itemId })
    await user.click(button('v1'))
    expect(title()).toHaveTextContent(V1.title)
    await act(async () => {
      reader.library.changeOutside(() => reader.library.put(KEY, { versions: [V2] }))
      services.library.focused()
      await flush()
    })
    expect(title()).toHaveTextContent(V2.title)
  })
})

describe('Q2, Q3: a version that was asked for, before this opening has read it', () => {
  const ENTRY = { title: { text: V2.title, from: 'item' } } as const
  beforeEach(() =>
    reader.library.put(KEY, { versions: [V2, V1], entry: ENTRY, marks: { saved: true } })
  )
  /** Nothing of the work can be changed: with a button, a menu or a command. */
  const canWriteNothing = () => {
    for (const name of [listCopy.save, listCopy.unsave, listCopy.queue, readerCopy.joinProject])
      expect(screen.queryByRole('button', { name })).toBeNull()
    expect(screen.queryByRole('button', { name: readerCopy.more })).toBeNull()
    expect(currentSelection()).toMatchObject({ toggleSave: null, dismiss: null })
    for (const { title: text, summary } of [V1, V2]) {
      expect(pane()).not.toHaveTextContent(text)
      expect(pane()).not.toHaveTextContent(summary!)
    }
    expect(reader.library.changes()).toEqual([])
  }
  const answer = async () => {
    await act(async () => {
      reader.library.work.last.reply(reader.library.recordReply(KEY))
      await flush()
    })
  }
  const readOf = (itemId: string) => ({
    ...{ key: KEY, mark: 'read', by: 'opening' },
    origin: { kind: 'item', itemId }
  })

  it('writes nothing while it is read, after a failure and during another try', async () => {
    const { auto } = reader.library.work
    reader.library.work.auto = null
    const { user } = await show({ itemId: V1.itemId })
    expect(reader.library.work.count).toBe(1)
    expect(pane()).toHaveTextContent(readerCopy.loadingPaper)
    expect(title()).toHaveTextContent(paperNumber(FIRST))
    canWriteNothing()

    await act(async () => {
      reader.library.work.last.fail()
      await flush()
    })
    expect(pane()).toHaveTextContent(itemCopy.recordFailed)
    canWriteNothing()

    await user.click(button(itemCopy.retry))
    expect(pane()).toHaveTextContent(readerCopy.loadingPaper)
    canWriteNothing()

    await answer()
    reader.library.work.auto = auto
    expect(title()).toHaveTextContent(V1.title)
    await user.click(button(listCopy.unsave))
    await act(flush)
    await user.click(button(listCopy.save))
    await act(flush)
    const origin = { kind: 'item', itemId: V1.itemId }
    expect(reader.library.changes()).toMatchObject([
      readOf(V1.itemId),
      { mark: 'saved', value: false, origin },
      { mark: 'saved', value: true, origin }
    ])
  })

  /** The library page stays behind the record page with the same paper. */
  async function openAgain(isFollowed: boolean, before: () => void = () => undefined) {
    const view = await show()
    const { services, change } = view
    if (isFollowed) act(() => void services.records.follow(KEY))
    expect(services.records.getSnapshot().get(KEY)).toMatchObject({ phase: 'ready' })
    await markUnread(view.user)
    const { length } = reader.library.changes()
    const { count } = reader.library.work
    before()
    const { auto } = reader.library.work
    reader.library.work.auto = null
    await change({ itemId: V1.itemId, key: 'again' } as Partial<WorkPaneProps>)
    return {
      ...view,
      auto,
      reads: () => reader.library.work.count - count,
      written: () => reader.library.changes().slice(length)
    }
  }
  const markUnread = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(button(readerCopy.more))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.markUnread }))
    await act(flush)
  }

  it.each([true, false])(
    'does not trust what is known from before, with the paper open elsewhere: %s',
    async (isFollowed) => {
      const { reads, written } = await openAgain(isFollowed, () =>
        reader.library.put(KEY, { versions: [V2] })
      )
      expect(reads()).toBe(1)
      expect(pane()).toHaveTextContent(readerCopy.loadingPaper)
      expect(pane()).not.toHaveTextContent(V1.title)
      expect(pane()).not.toHaveTextContent(V2.title)
      expect(screen.queryByRole('button', { name: listCopy.unsave })).toBeNull()
      expect(currentSelection()).toMatchObject({ toggleSave: null, dismiss: null })
      expect(written()).toEqual([])
      await answer()
      expect(pane()).toHaveTextContent(recordCopy.unavailable)
      expect(written()).toEqual([])
    }
  )

  it.each([true, false])(
    'shows it and marks it as read after one reading, with the paper open elsewhere: %s',
    async (isFollowed) => {
      const { reads, written } = await openAgain(isFollowed)
      expect(written()).toEqual([])
      await answer()
      expect(reads()).toBe(1)
      expect(title()).toHaveTextContent(V1.title)
      expect(written()).toMatchObject([readOf(V1.itemId)])
    }
  )

  it('starts its own reading while an older one of another page is on its way', async () => {
    const { services, change } = await show()
    act(() => void services.records.follow(KEY))
    reader.library.work.auto = null
    act(() => services.records.read(KEY))
    const old = reader.library.work.last
    const oldReply = reader.library.recordReply(KEY)
    const { length } = reader.library.changes()
    reader.library.put(KEY, { versions: [V2] })
    await change({ itemId: V1.itemId, key: 'again' } as Partial<WorkPaneProps>)
    expect(reader.library.work.last).not.toBe(old)
    await act(async () => {
      old.reply(oldReply)
      await flush()
    })
    expect(pane()).toHaveTextContent(readerCopy.loadingPaper)
    await answer()
    expect(pane()).toHaveTextContent(recordCopy.unavailable)
    expect(reader.library.changes()).toHaveLength(length)
  })

  it('does not say “failed” again before the new reading has failed', async () => {
    reader.library.work.auto = refuse
    const { services, change } = await show()
    expect(services.records.getSnapshot().get(KEY)).toMatchObject({ phase: 'failed' })
    reader.library.work.auto = null
    await change({ itemId: V1.itemId, key: 'again' } as Partial<WorkPaneProps>)
    expect(pane()).toHaveTextContent(readerCopy.loadingPaper)
    expect(reader.library.changes()).toEqual([])
  })

  it('writes nothing for it when another paper is opened meanwhile', async () => {
    const other = arxivKey(SECOND)
    reader.library.put(other, { versions: [version(SECOND)] })
    const { auto } = reader.library.work
    reader.library.work.auto = null
    const { change } = await show({ itemId: V1.itemId })
    const late = reader.library.work.last
    reader.library.work.auto = auto
    await change({ workKey: other, itemId: undefined } as unknown as Partial<WorkPaneProps>)
    await act(async () => {
      late.reply(reader.library.recordReply(KEY))
      await flush()
    })
    expect(title()).toHaveTextContent(`Title of ${SECOND}`)
    expect(reader.library.changes()).toMatchObject([
      { ...READ, key: other, origin: { kind: 'work' } }
    ])
  })

  it('checks another version of the same paper, too', async () => {
    const { change } = await show({ itemId: V2.itemId })
    expect(title()).toHaveTextContent(V2.title)
    reader.library.work.auto = null
    await change({ itemId: V1.itemId })
    expect(pane()).toHaveTextContent(readerCopy.loadingPaper)
    expect(pane()).not.toHaveTextContent(V2.title)
    await answer()
    expect(title()).toHaveTextContent(V1.title)
  })

  it('a paper without such a version keeps its marks while it is read', async () => {
    reader.library.work.auto = null
    await show()
    expect(button(listCopy.unsave)).toBeEnabled()
  })
})

it('keeps the focus on “next” while the works and their kinds of content change', async () => {
  const other = arxivKey(SECOND)
  reader.library.put(KEY, { editions: [DATES[0]] })
  reader.library.put(other, { versions: [version(SECOND)] })
  const onOpen = vi.fn()
  const { user, change } = await show({ steps: { previous: null, next: other, onOpen } })
  await user.click(button(readerCopy.next))
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(other)
  await change({ workKey: other as WorkKey, steps: { previous: KEY, next: KEY, onOpen } })
  expect(title()).toHaveTextContent(`Title of ${SECOND}`)
  expect(button(readerCopy.next)).toHaveFocus()
})

it('has the marks, the projects and the original in this order', async () => {
  reader.library.put(KEY, { versions: [V2] })
  const { container } = await show()
  const toolbar = container.querySelector('.tr-reader-toolbar')!
  const names = [...toolbar.querySelectorAll('button, a')].map((one) =>
    one.getAttribute('aria-label')
  )
  expect(names).toEqual([
    readerCopy.close,
    listCopy.save,
    listCopy.queue,
    readerCopy.joinProject,
    readerCopy.openOriginal,
    readerCopy.focus,
    readerCopy.more
  ])
})

it('shows the note that a search found, without taking the focus from a draft', async () => {
  reader.library.put(KEY, { versions: [V2] })
  reader.library.putNotes(KEY, ['The first note', 'The second note'])
  const noteId = reader.library.works.get(KEY)!.notes[0]!.id
  const { change } = await show({ noteId })
  expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(TAB_NAMES.notes)
  const line = screen.getByText('The first note').closest('li')!
  expect(line).toHaveFocus()
  const draft = screen.getByRole('textbox')
  draft.focus()
  await change({ noteId: reader.library.works.get(KEY)!.notes[1]!.id })
  expect(draft).toHaveFocus()
  expect(within(pane()).getByText('The second note')).toBeVisible()
})

it('opens another paper of the same report as a work of its own', async () => {
  reader.library.put(KEY, { editions: [DATES[0]] })
  const { user, services } = await show({ initialTab: 'relations' })
  const project = reader.library.putProject('KV Cache')
  reader.library.put(KEY, { projectIds: [project.id] })
  reader.library.put(arxivKey(SECOND), { projectIds: [project.id] })
  await act(async () => {
    services.library.start()
    services.library.request([KEY, arxivKey(SECOND)], true)
    await flush()
  })
  const open = screen.getAllByRole('button', { name: /打开.*2601\.00002/u })
  await user.click(open[0]!)
  expect(services.shell.getSnapshot().record?.target).toEqual({
    kind: 'work',
    key: arxivKey(SECOND)
  })
})

it('R10: every version has the marks of the work that the library names', async () => {
  // The number of the item alone would make another work of it.
  const key = arxivKey('2612.24109')
  const sources = ['v2', 'v1'].map((name) =>
    version(`2612.24109${name}`, {
      itemId: `folo:64:${name}`,
      source: 'folo:64' as WorkVersion['source']
    })
  )
  reader.library.put(key, { versions: sources, marks: { read: true } })
  const { user } = await show({ workKey: key })
  await user.click(button(listCopy.save))
  await user.click(button('v1'))
  await act(flush)
  await user.click(button(listCopy.queue))
  await act(flush)
  expect(reader.library.changes()).toMatchObject([
    // v2 is on screen, but only v1 was chosen.
    { key, mark: 'saved', origin: { kind: 'work' } },
    { key, mark: 'queued', origin: { kind: 'item', itemId: 'folo:64:v1' } }
  ])
  expect([...reader.library.works.keys()]).toEqual([key])
})
