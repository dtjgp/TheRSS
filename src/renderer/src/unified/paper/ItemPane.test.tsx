// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardItem, TheRSSApi } from '../../../../shared/api'
import type { DiscoverResultItem } from '../../../../shared/discover'
import type { WorkVersion } from '../../../../shared/library'
import type { LocalResearchRecord, LocalResearchTarget } from '../../../../shared/localResearch'
import { arxivKey, type FakeLibrary } from '../app/fakeLibrary.testSupport'
import { currentSelection } from '../app/selection'
import { fakeApi, messageTextOf, renderWithServices } from '../app/services.testSupport'
import type { ItemTarget } from '../app/triage'
import { detailCopy } from '../copy/detail'
import { projectCopy } from '../copy/projects'
import { itemCopy, libraryCopy, listCopy, readerCopy, TAB_NAMES } from '../copy/common'
import { FakeMethod, FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { ItemPane, type ItemPaneProps } from './ItemPane'
import { savedVersion } from './reading/savedVersion.testSupport'
import { mayUseContent } from './reading/useOwnRecord'
import type { DetailSubject, ResearchItem } from './subject'

/** The analysis and the wiki have their own tests; here they only ask the one question. */
vi.mock('./analysis/AnalysisTab', () => ({
  AnalysisTab: ({ subject }: { readonly subject: DetailSubject }) => (
    <button disabled={!mayUseContent(subject)}>Analyze</button>
  )
}))
vi.mock('../wiki/useWikiEntries', () => ({
  useWikiEntries: (subject: DetailSubject) =>
    ['Promote', 'Capture'].map((label) => ({
      id: label,
      label,
      disabled: !mayUseContent(subject),
      onSelect: () => undefined
    }))
}))

const ID = 'arxiv:2612.24109'
const FOUND = {
  id: ID,
  source: 'arxiv',
  kind: 'paper',
  externalId: '2612.24109v2',
  title: 'Found by search B',
  summary: 'Text B',
  url: 'https://arxiv.org/abs/2612.24109v2',
  publishedAt: '2026-12-19T00:00:00.000Z',
  updatedAt: '2026-12-19T00:00:00.000Z',
  score: 1,
  reasons: [],
  saved: true
} as unknown as DiscoverResultItem
const STORED = { ...FOUND, title: 'Saved from search A', summary: 'Text A' }
const KEY = arxivKey('2612.24109')
const TARGET: ItemTarget = {
  itemId: ID,
  itemKind: 'paper',
  title: FOUND.title,
  externalId: '2612.24109v2',
  sessionId: 'session-b'
}

const OTHER = { ...FOUND, title: 'Not this one', summary: 'Text of another paper' }

let stored: object | null
/** The number of the stored row, which only the record of the work can tell. */
let storedNumber: string
let reads: FakeMethod<LocalResearchTarget, LocalResearchRecord | null>
const record = () =>
  stored && ({ kind: 'saved', item: stored as DashboardItem } as LocalResearchRecord)
/** The versions that the main process names for the work: a row of another paper is none of them. */
const versions = (): WorkVersion[] => {
  if (!stored || !storedNumber.startsWith('2612.24109')) return []
  return [savedVersion(stored as ResearchItem, storedNumber)]
}
/** The next reads wait for the test. */
const holdReads = () => {
  reads.auto = null
}
const answerReads = async () => {
  reads.auto = record
  await act(async () => {
    for (const call of reads.calls) call.reply(record())
    await flush()
  })
}

beforeEach(() => {
  stored = STORED
  storedNumber = FOUND.externalId
  reads = new FakeMethod<LocalResearchTarget, LocalResearchRecord | null>(record)
})

async function open(
  props: Partial<ItemPaneProps> = {},
  more: Partial<TheRSSApi> = {},
  prepare?: (library: FakeLibrary) => unknown
) {
  const reader = new FakeReader()
  const { library } = reader
  library.put(KEY, { marks: { saved: stored !== null } })
  library.work.auto = (key) => {
    library.put(KEY, { versions: versions() })
    return library.recordReply(key)
  }
  library.change.auto = (change) => {
    if ('mark' in change && change.mark === 'saved') stored = change.value ? FOUND : null
    holdReads()
    return library.commit(change)
  }
  library.undo.auto = (id) => {
    stored = STORED
    return library.takeBack(id)
  }
  prepare?.(library)
  const view = renderWithServices(
    <ItemPane item={FOUND} sessionId="session-b" onClose={() => undefined} {...props} />,
    fakeApi(reader, { getLocalResearch: reads.invoke, ...more })
  )
  await act(flush)
  return { ...view, library, user: userEvent.setup() }
}

const title = () => screen.getByRole('heading', { level: 1 }).textContent
const star = () => screen.getByRole('button', { name: /^(收藏|取消收藏)$/u })

/** Off for a short time: a press does nothing, but the button keeps the focus and its looks. */
const expectShortlyOff = (element: HTMLElement) => {
  expect(element).toBeEnabled()
  expect(element).toHaveAttribute('aria-disabled', 'true')
}
const expectOn = (element: HTMLElement) => {
  expect(element).toBeEnabled()
  expect(element).not.toHaveAttribute('aria-disabled')
}
/**
 * Everything that writes the item or sends its content. `again`: its record is only read once more,
 * so the marks are off without looking so at once.
 */
async function expectActions(user: ReturnType<typeof userEvent.setup>, enabled: boolean | 'again') {
  const isOn = enabled === true
  const has = (element: HTMLElement) =>
    isOn ? expect(element).toBeEnabled() : expect(element).toBeDisabled()
  const hasMark = enabled === 'again' ? expectShortlyOff : isOn ? expectOn : has
  hasMark(star())
  hasMark(screen.getByRole('button', { name: /待读$/u }))
  hasMark(screen.getByRole('button', { name: readerCopy.joinProject }))
  expect(currentSelection()!.toggleSave !== null).toBe(isOn)
  await user.click(screen.getByRole('tab', { name: TAB_NAMES.analysis }))
  has(screen.getByRole('button', { name: 'Analyze' }))
  await user.click(screen.getByRole('button', { name: readerCopy.more }))
  const menu = within(screen.getByRole('menu'))
  has(menu.getByRole('menuitem', { name: 'Promote' }))
  has(menu.getByRole('menuitem', { name: 'Capture' }))
  hasMark(menu.getByRole('menuitem', { name: readerCopy.dismiss }))
  hasMark(menu.getByRole('menuitem', { name: /^加入项目…/u }))
  expect(currentSelection()!.dismiss !== null).toBe(isOn)
  await user.keyboard('{Escape}')
}

describe('the actions of an item while its saved record is read again', () => {
  it('cannot save the result of search B while the content of A is shown', async () => {
    const { user, library } = await open()
    expect(title()).toBe('Saved from search A')
    await expectActions(user, true)
    await user.click(star())
    await act(flush)
    expect(title()).toBe('Saved from search A')
    await expectActions(user, 'again')
    await user.click(star())
    expect(library.changes()).toMatchObject([{ value: false }])
    await answerReads()
    expect(title()).toBe('Found by search B')
    await expectActions(user, true)
    await user.click(star())
    await act(flush)
    expect(library.changes().slice(1)).toMatchObject([
      { value: true, origin: { kind: 'session', sessionId: 'session-b', itemId: ID } }
    ])
    await expectActions(user, 'again')
    await answerReads()
    await expectActions(user, true)
  })

  it('wait also when the item was changed and changed back before the answer', async () => {
    const { user, services } = await open()
    await user.click(star())
    await act(flush)
    const early = reads.last
    await act(() => services.undo.run())
    await act(async () => {
      early.reply(null)
      await flush()
    })
    expect(stored).toBe(STORED)
    await expectActions(user, 'again')
    await answerReads()
    expect(title()).toBe('Saved from search A')
    await expectActions(user, true)
  })

  it('wait when an operation elsewhere may have replaced the stored content', async () => {
    stored = null
    const { user, services } = await open()
    await expectActions(user, true)
    await act(async () => {
      await services.triage.withSource(TARGET, () => {
        holdReads()
        return Promise.resolve()
      })
    })
    expect(services.library.getSnapshot().works.get(KEY)?.marks.saved).toBe(false)
    await expectActions(user, 'again')
    await answerReads()
    await expectActions(user, true)
  })

  it('stay disabled after a failed check, until it was repeated', async () => {
    const { user } = await open()
    await user.click(star())
    await act(async () => {
      await flush()
      reads.last.fail()
      await flush()
    })
    // Rule 4 of the second review: what is on screen stays, and it is said that it can be old.
    expect(title()).toBe('Saved from search A')
    expect(screen.getByText(itemCopy.mayHaveChanged)).toBeVisible()
    await expectActions(user, false)
    reads.auto = record
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    await user.click(screen.getByRole('button', { name: itemCopy.retry }))
    await act(flush)
    expect(screen.queryByText(itemCopy.mayHaveChanged)).toBeNull()
    expect(title()).toBe('Found by search B')
    await expectActions(user, true)
  })

  it('do not trust an answer that is older than a confirmed state', async () => {
    stored = null
    const { user, services } = await open()
    const { triage } = services
    await act(async () => {
      await triage.withSource(TARGET, () => {
        holdReads()
        return Promise.resolve()
      })
    })
    const early = reads.last
    // The item is saved somewhere else, with its content of the search, after that read.
    await act(async () => {
      const work = { key: KEY, origin: { kind: 'item', itemId: ID }, label: ID } as const
      services.library.setMark(work, 'saved', true, 'user')
      await flush()
      early.reply({ kind: 'saved', item: STORED } as unknown as LocalResearchRecord)
      await flush()
    })
    expect(title()).toBe('Found by search B')
    expect(reads.last).not.toBe(early)
    await expectActions(user, 'again')
    await answerReads()
    await expectActions(user, true)
  })

  it('look off at once while the record was never read', async () => {
    stored = null
    holdReads()
    const { user } = await open()
    await expectActions(user, false)
    await answerReads()
    await expectActions(user, true)
  })

  it('look off at once when the work is dismissed', async () => {
    const { user, services } = await open()
    holdReads()
    const work = { key: KEY, origin: { kind: 'item', itemId: ID }, label: ID } as const
    await act(async () => {
      services.library.setMark(work, 'dismissed', true, 'user')
      await flush()
    })
    const names = [/收藏$/u, /待读$/u, readerCopy.joinProject]
    for (const name of names) expect(screen.getByRole('button', { name })).toBeDisabled()
    expectShortlyOff(screen.getByRole('button', { name: readerCopy.restore }))
    await answerReads()
    expectOn(screen.getByRole('button', { name: readerCopy.restore }))
    await user.click(screen.getByRole('button', { name: readerCopy.restore }))
  })

  it('send nothing for a press, and open no projects', async () => {
    const { user, library } = await open()
    await user.click(star())
    await act(flush)
    expect(library.changes()).toHaveLength(1)
    await user.click(star())
    await user.click(screen.getByRole('button', { name: /待读$/u }))
    await user.click(screen.getByRole('button', { name: readerCopy.joinProject }))
    expect(screen.queryByRole('menu')).toBeNull()
    await user.click(screen.getByRole('button', { name: readerCopy.more }))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.dismiss }))
    await user.click(screen.getByRole('menuitem', { name: /^加入项目…/u }))
    // The menu is still there, with its own entries.
    expect(screen.getByRole('menuitem', { name: readerCopy.dismiss })).toBeVisible()
    await answerReads()
    expect(library.changes()).toHaveLength(1)
  })

  describe.each(['toolbar', 'more'])('in the projects that were opened before, from %s', (from) => {
    /** The menu is open when the write ends and the record is read again. */
    const openProjects = async (
      prepare?: (user: ReturnType<typeof userEvent.setup>) => unknown
    ) => {
      const { user, library, services } = await open({}, {}, (it) => it.putProject('Edge'))
      await act(async () => {
        services.library.start()
        await flush()
      })
      const { auto } = library.change
      library.change.auto = null
      await user.click(star())
      if (from === 'toolbar')
        await user.click(screen.getByRole('button', { name: readerCopy.joinProject }))
      else {
        await user.click(screen.getByRole('button', { name: readerCopy.more }))
        await user.click(screen.getByRole('menuitem', { name: /^加入项目…/u }))
      }
      await prepare?.(user)
      await act(async () => {
        stored = null
        holdReads()
        library.finishChange()
        library.change.auto = auto
        await flush()
      })
      expectShortlyOff(star())
      return { user, library }
    }
    const project = () => screen.getByRole('menuitemcheckbox', { name: 'Edge' })

    it('a press on a project sends nothing, now or later', async () => {
      const { user, library } = await openProjects(() => act(() => project().focus()))
      expectShortlyOff(project())
      expect(project()).toHaveFocus()
      await user.keyboard('{Enter}')
      act(() => project().click())
      await answerReads()
      expect(library.changes()).toHaveLength(1)
      expectOn(project())
      expect(project()).toHaveFocus()
      await user.keyboard('{Enter}')
      await act(flush)
      expect(library.changes().slice(1)).toMatchObject([{ kind: 'member', value: true }])
    })

    it('a new project is not sent, and its name stays', async () => {
      const { user, library } = await openProjects(async (it) => {
        await it.click(screen.getByRole('menuitem', { name: projectCopy.create }))
        await it.keyboard('Radio')
      })
      const field = () => screen.getByRole('textbox')
      const save = () => screen.getByRole('button', { name: projectCopy.save })
      expectShortlyOff(save())
      await user.keyboard('{Enter}')
      expect(field()).toHaveFocus()
      await user.click(save())
      expect(field()).toHaveFocus()
      await user.keyboard('2')
      await answerReads()
      expect(library.changes()).toHaveLength(1)
      expect(field()).toHaveValue('Radio2')
      expect(field()).toHaveFocus()
      expectOn(save())
      await user.keyboard('{Enter}')
      await act(flush)
      expect(library.changes().slice(1)).toMatchObject([{ kind: 'create-project', name: 'Radio2' }])
    })
  })
})

it('closes the menu “more” when the same item comes from another search', async () => {
  const { user, rerender } = await open()
  await user.click(screen.getByRole('button', { name: readerCopy.more }))
  expect(screen.getByRole('menu')).toBeVisible()
  rerender(<ItemPane item={FOUND} sessionId="session-c" onClose={() => undefined} />)
  expect(screen.queryByRole('menu')).toBeNull()
})

it('keeps the focus on the star while the record is read again', async () => {
  const { user } = await open()
  star().focus()
  await user.keyboard('{Enter}')
  await act(flush)
  expectShortlyOff(star())
  expect(star()).toHaveFocus()
  await answerReads()
  expect(star()).toHaveAccessibleName(listCopy.save)
  expect(star()).toHaveFocus()
  // The user has moved on during the next check.
  await user.keyboard('{Enter}')
  await act(flush)
  screen.getByRole('tab', { name: TAB_NAMES.reading }).focus()
  await answerReads()
  expect(screen.getByRole('tab', { name: TAB_NAMES.reading })).toHaveFocus()
})

it('R09: shows what another process changed in the saved record, also when the star stays', async () => {
  const { user, library, services } = await open()
  expect(title()).toBe('Saved from search A')
  holdReads()
  const early = reads.last
  stored = { ...STORED, title: 'Changed elsewhere' }
  library.changeOutside()
  await act(async () => {
    services.library.focused()
    await flush()
  })
  // The old text stays, but nothing may be done with it.
  expect(title()).toBe('Saved from search A')
  await expectActions(user, 'again')
  early.reply({ kind: 'saved', item: STORED } as unknown as LocalResearchRecord)
  await act(flush)
  await expectActions(user, 'again')
  await answerReads()
  expect(title()).toBe('Changed elsewhere')
  await expectActions(user, true)
})

describe('a saved record that became another paper', () => {
  type View = Awaited<ReturnType<typeof open>>
  const NOTICE = detailCopy.reading.otherRecord
  /** Another process writes the row, and the user comes back to the page. */
  const change = async ({ library, services }: View, row: object, number: string) => {
    stored = row
    storedNumber = number
    library.changeOutside()
    await act(async () => {
      services.library.focused()
      await flush()
    })
  }
  const NEWER = {
    ...{ itemId: ID, sessionId: 'session-9', title: 'Newer', retrievedAt: FOUND.publishedAt },
    ...{ updatedAt: FOUND.publishedAt, currentSourceHash: 'old', sourceHash: 'new' }
  }
  const expectOpened = () => {
    expect(title()).toBe(FOUND.title)
    expect(screen.getByText(FOUND.summary)).toBeVisible()
    expect(screen.queryByText(OTHER.summary)).toBeNull()
    expect(screen.queryByText(itemCopy.savedVersion)).toBeNull()
    expect(screen.getByText(NOTICE)).toBeVisible()
  }
  const expectSaved = (text: string) => {
    expect(title()).toBe(text)
    expect(screen.queryByText(NOTICE)).toBeNull()
  }
  /** Nothing that needs the record can be used. The marks are of the work and do not wait for it. */
  const expectOnlyMarks = async (user: View['user']) => {
    expect(star()).toBeEnabled()
    expect(currentSelection()).toMatchObject({
      toggleSave: expect.any(Function) as unknown,
      dismiss: expect.any(Function) as unknown
    })
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.analysis }))
    expect(screen.getByRole('button', { name: 'Analyze' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: readerCopy.more }))
    const menu = within(screen.getByRole('menu'))
    for (const name of ['Promote', 'Capture'])
      expect(menu.getByRole('menuitem', { name })).toBeDisabled()
    expect(menu.getByRole('menuitem', { name: readerCopy.dismiss })).toBeEnabled()
    expect(menu.getByRole('menuitem', { name: listCopy.queue })).toBeEnabled()
    expect(menu.queryByRole('menuitem', { name: detailCopy.update.entry })).toBeNull()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
  }

  it('is not shown when the item is opened', async () => {
    stored = OTHER
    storedNumber = '2601.00777v1'
    const { user } = await open()
    expectOpened()
    await expectOnlyMarks(user)
  })

  it.each([
    ['another version', '2612.24109v3'],
    ['another paper', '2601.00777v1']
  ])('is not shown when its number is of %s, also with the same texts', async (_name, number) => {
    storedNumber = number
    await open()
    expectOpened()
  })

  it('is replaced by what was opened when the change comes later, and used again after the correction', async () => {
    const view = await open()
    expectSaved(STORED.title)
    await change(view, OTHER, '2601.00777v1')
    expectOpened()
    await expectOnlyMarks(view.user)
    await change(view, { ...STORED, title: 'Corrected' }, FOUND.externalId)
    expectSaved('Corrected')
    await expectActions(view.user, true)
  })

  it('is never on screen while the work is still asked, and the marks do not wait for that', async () => {
    const view = await open()
    const { work } = view.library
    const answer = work.auto
    work.auto = null
    await change(view, OTHER, '2601.00777v1')
    expect(title()).toBe(STORED.title)
    await expectOnlyMarks(view.user)
    work.auto = answer
    view.library.put(KEY, { versions: versions() })
    await act(async () => {
      for (const call of work.calls) call.reply(view.library.recordReply(call.args))
      await flush()
    })
    expectOpened()
  })

  it('is read again when it changed between the two answers', async () => {
    const view = await open()
    // The row is the other paper for one read, and right again when the work is asked.
    let once = true
    reads.auto = () => {
      const item = once ? OTHER : STORED
      once = false
      return { kind: 'saved', item } as unknown as LocalResearchRecord
    }
    await change(view, STORED, FOUND.externalId)
    expectSaved(STORED.title)
    await expectActions(view.user, true)
  })

  it('stays unknown when the two answers never agree, until the user tries again', async () => {
    const view = await open()
    reads.auto = () => ({ kind: 'saved', item: OTHER }) as unknown as LocalResearchRecord
    const before = reads.count
    await change(view, STORED, FOUND.externalId)
    expect(reads.count - before).toBeLessThanOrEqual(4)
    expect(title()).toBe(STORED.title)
    expect(screen.getByText(itemCopy.mayHaveChanged)).toBeVisible()
    await expectOnlyMarks(view.user)
    reads.auto = record
    await view.user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
    await view.user.click(screen.getByRole('button', { name: itemCopy.retry }))
    await act(flush)
    expect(screen.queryByText(itemCopy.mayHaveChanged)).toBeNull()
    await expectActions(view.user, true)
  })

  it.each([
    ['is not read yet', null],
    ['cannot be read', refuse]
  ])('is unknown and not lost while the work %s', async (_name, answer) => {
    const { user, container } = await open({}, {}, (library) => (library.work.auto = answer))
    expect(title()).toBe(FOUND.title)
    expect(screen.getByText(FOUND.summary)).toBeVisible()
    expect(container).not.toHaveTextContent('已经不存在')
    expect(screen.queryAllByText(itemCopy.recordUnknown)).toHaveLength(answer ? 1 : 0)
    if (answer) {
      expect(star()).toBeDisabled()
      expect(currentSelection()).toMatchObject({ toggleSave: null, dismiss: null })
    } else await expectOnlyMarks(user)
  })

  it('does not hold a mark back while the work is still read', async () => {
    const { user, library } = await open({}, {}, (known) => (known.work.auto = null))
    await user.click(star())
    await act(flush)
    expect(library.changes()).toMatchObject([{ key: KEY, mark: 'saved', value: false }])
  })

  it('is lost only when the work was read and has no such version', async () => {
    const view = await open({}, {}, (library) => (library.work.auto = null))
    const { library, container } = view
    expect(container).not.toHaveTextContent('已经不存在')
    library.put(KEY, { versions: [] })
    await act(async () => {
      for (const call of library.work.calls) call.reply(library.recordReply(call.args))
      await flush()
    })
    expectOpened()
    expect(container).toHaveTextContent('这条记录已经不存在或无法读取')
  })

  it('without a work is shown and does not stay in the state of reading', async () => {
    const { externalId, ...row } = STORED
    expect(externalId).toBe(storedNumber)
    stored = row
    const item = row as unknown as DashboardItem
    const { user, library, container } = await open({ item, sessionId: null })
    expectSaved(STORED.title)
    expect(library.work.count).toBe(0)
    expect(container).not.toHaveTextContent(itemCopy.recordUnknown)
    await user.click(screen.getByRole('tab', { name: TAB_NAMES.analysis }))
    expect(screen.getByRole('button', { name: 'Analyze' })).toBeEnabled()
  })

  it('does not lend its texts to a record that was opened without a number', async () => {
    const row: Partial<typeof OTHER> = { ...OTHER, url: 'https://arxiv.org/abs/2601.00777v1' }
    delete row.externalId
    stored = row
    storedNumber = '2601.00777v1'
    const view = await open({
      item: row as unknown as DashboardItem,
      sessionId: null,
      workKey: KEY
    })
    expect(title()).toBe(itemCopy.unknownTitle)
    expect(screen.queryByText(OTHER.summary)).toBeNull()
    expect(document.querySelector('a[href*="2601.00777"]')).toBeNull()
    expect(screen.getByText(NOTICE)).toBeVisible()
    await change(view, STORED, FOUND.externalId)
    expectSaved(STORED.title)
    // What was proven once is known, also when the row is lost again.
    await change(view, OTHER, '2601.00777v1')
    expect(title()).toBe(STORED.title)
    expect(screen.getByText(NOTICE)).toBeVisible()
  })

  it('is not offered a newer search result, which can only be of the other paper', async () => {
    const view = await open({}, { getSavedSourceUpdate: () => Promise.resolve(NEWER) })
    const hasUpdate = () => view.container.textContent.includes('有较新的检索结果')
    expect(hasUpdate()).toBe(true)
    await change(view, OTHER, '2601.00777v1')
    expect(hasUpdate()).toBe(false)
    await expectOnlyMarks(view.user)
    await change(view, STORED, FOUND.externalId)
    expect(hasUpdate()).toBe(true)
  })

  it('says that nothing was saved when a mark is refused', async () => {
    stored = OTHER
    storedNumber = '2601.00777v1'
    const { user, library, services } = await open()
    library.unusable.add(ID)
    library.change.auto = (sent) => library.commit(sent)
    await user.click(star())
    await act(flush)
    expect(messageTextOf(services)).toBe(libraryCopy.refused.missingWork)
    expect(star()).toHaveAccessibleName(listCopy.unsave)
    expectOpened()
  })
})

describe('R1: a row that was opened without a number, for example from the end of an analysis', () => {
  const rowOf = ({ externalId: _number, ...row }: typeof OTHER) => row as unknown as DashboardItem
  /** Another process has written another paper into the row, and nothing is saved. */
  const TAKEN = rowOf({ ...OTHER, url: 'https://arxiv.org/abs/2601.00777v1' })
  const OWN = rowOf(FOUND)
  const row = (item: DashboardItem) => ({ item, sessionId: null, workKey: KEY })
  const copied = vi.fn<(text: string) => Promise<void>>()
  const copyNumber = async (user: ReturnType<typeof userEvent.setup>) => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: copied },
      configurable: true
    })
    await user.click(screen.getByRole('button', { name: readerCopy.more }))
    await user.click(screen.getByRole('menuitem', { name: readerCopy.copyNumber }))
  }
  const expectNothingOfOther = async (view: Awaited<ReturnType<typeof open>>) => {
    expect(view.container).not.toHaveTextContent(OTHER.title)
    expect(view.container).not.toHaveTextContent(OTHER.summary)
    expect(document.querySelector('a[href*="2601.00777"]')).toBeNull()
    await view.user.click(screen.getByRole('tab', { name: TAB_NAMES.analysis }))
    expect(screen.getByRole('button', { name: 'Analyze' })).toBeDisabled()
    await copyNumber(view.user)
    expect(copied.mock.calls).toEqual([['2612.24109']])
    await view.user.click(screen.getByRole('button', { name: readerCopy.more }))
    for (const name of ['Promote', 'Capture'])
      expect(screen.getByRole('menuitem', { name })).toBeDisabled()
    await view.user.keyboard('{Escape}')
    await view.user.click(screen.getByRole('tab', { name: TAB_NAMES.reading }))
  }
  beforeEach(() => {
    copied.mockReset().mockResolvedValue()
    storedNumber = '2601.00777v1'
  })

  it.each([
    ['the work is still read', null, itemCopy.recordUnknown, false],
    ['the work cannot be read', refuse, itemCopy.recordUnknown, true],
    ['the work has no such version', undefined, detailCopy.reading.otherRecord, true]
  ])('lends nothing to the opened work while %s', async (_name, answer, text, isSaid) => {
    for (const saved of [null, TAKEN]) {
      copied.mockClear()
      stored = saved
      const view = await open(row(TAKEN), {}, (library) => {
        if (answer !== undefined) library.work.auto = answer
      })
      expect(screen.queryAllByText(text)).toHaveLength(isSaid ? 1 : 0)
      await expectNothingOfOther(view)
      view.unmount()
    }
  })

  it('is not used either when the check of the saved record fails', async () => {
    const view = await open(row(TAKEN), { getLocalResearch: () => Promise.reject(new Error()) })
    expect(screen.getByText(itemCopy.recordUnknown)).toBeVisible()
    await expectNothingOfOther(view)
  })

  it('is used when the work has it, also when it is not saved', async () => {
    stored = null
    const { user } = await open(row(OWN), {}, (library) => {
      library.work.auto = (key) => {
        library.put(KEY, { versions: [savedVersion(FOUND, FOUND.externalId)] })
        return library.recordReply(key)
      }
    })
    expect(title()).toBe(FOUND.title)
    expect(screen.getByText(FOUND.summary)).toBeVisible()
    await expectActions(user, true)
  })

  it('has the text that the work has now, when it was read before a correction', async () => {
    stored = null
    await open(row(TAKEN), {}, (library) => {
      library.work.auto = (key) => {
        library.put(KEY, { versions: [savedVersion(FOUND, FOUND.externalId)] })
        return library.recordReply(key)
      }
    })
    expect(title()).toBe(FOUND.title)
    expect(screen.getByText(FOUND.summary)).toBeVisible()
    expect(screen.queryByText(OTHER.summary)).toBeNull()
  })

  it('keeps what was proven when the row is lost later', async () => {
    stored = null
    let versionsNow = [savedVersion(FOUND, FOUND.externalId)]
    const view = await open(row(OWN), {}, (library) => {
      library.work.auto = (key) => {
        library.put(KEY, { versions: versionsNow })
        return library.recordReply(key)
      }
    })
    versionsNow = []
    view.library.changeOutside()
    await act(async () => {
      view.services.library.focused()
      await flush()
    })
    expect(title()).toBe(FOUND.title)
    expect(screen.getByText(detailCopy.reading.otherRecord)).toBeVisible()
    await view.user.click(screen.getByRole('tab', { name: TAB_NAMES.analysis }))
    expect(screen.getByRole('button', { name: 'Analyze' })).toBeDisabled()
  })

  it('of an analysis whose work nobody can name is only shown', async () => {
    stored = null
    const { user, library } = await open({
      item: TAKEN,
      sessionId: null,
      workKey: null,
      initialTab: 'analysis',
      analysisId: 'analysis-1'
    })
    expect(library.work.count).toBe(0)
    expect(screen.getByRole('button', { name: 'Analyze' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: readerCopy.more }))
    for (const name of ['Promote', 'Capture'])
      expect(screen.getByRole('menuitem', { name })).toBeDisabled()
    expect(screen.queryByRole('menuitem', { name: readerCopy.copyNumber })).toBeNull()
  })
})

it.each([
  ['newer', 0],
  ['busy', 1]
] as const)(
  'R7: a library that failed as “%s” has %i ways to try again',
  async (problem, count) => {
    await open({}, {}, (library) => library.fail(problem))
    expect(screen.getByText(itemCopy.recordUnknown)).toBeVisible()
    expect(screen.queryAllByRole('button', { name: itemCopy.retry })).toHaveLength(count)
  }
)
