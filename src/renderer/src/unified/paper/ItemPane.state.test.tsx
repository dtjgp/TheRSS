// @vitest-environment jsdom

import { act, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardItem, TheRSSApi } from '../../../../shared/api'
import type { DiscoverResultItem } from '../../../../shared/discover'
import type { WorkKey, WorkVersion } from '../../../../shared/library'
import type { LocalResearchRecord, LocalResearchTarget } from '../../../../shared/localResearch'
import type { LocalAgentStatus } from '../../../../shared/models'
import type { SavedSourceUpdateRequest } from '../../../../shared/savedSourceUpdate'
import { arxivKey, itemKey, type FakeLibrary } from '../app/fakeLibrary.testSupport'
import { fakeApi, messageTextOf, renderWithServices } from '../app/services.testSupport'
import { useAppServices, useObservable } from '../app/services'
import { Dialog } from '../components/Dialog'
import { detailCopy } from '../copy/detail'
import { wikiCopy } from '../copy/wiki'
import { itemCopy, libraryCopy, listCopy, messageCopy, readerCopy, TAB_NAMES } from '../copy/common'
import { textOf } from '../copy/language'
import { FakeMethod, FakeReader, flush, refuse } from '../today/fakeReader.testSupport'
import { FakeAnalyses } from './analysis/analysis.testSupport'
import { ItemPane, type ItemPaneProps } from './ItemPane'
import { savedVersion } from './reading/savedVersion.testSupport'
import type { OpenedState } from './subject'

/**
 * The content of an opened record has one state, and every action asks only that. Here the real
 * tabs and menus are used, so that no part can have an own opinion.
 */

const analysis = detailCopy.analysis
const NUMBER = '2612.24109'
const KEY = arxivKey(NUMBER)
const V2 = {
  ...{ id: `arxiv:${NUMBER}v2`, source: 'arxiv', kind: 'paper', externalId: `${NUMBER}v2` },
  ...{
    title: 'The opened paper',
    summary: 'Its abstract',
    url: `https://arxiv.org/abs/${NUMBER}v2`
  },
  ...{ publishedAt: '2026-12-19T00:00:00.000Z', updatedAt: '2026-12-19T00:00:00.000Z' },
  ...{ score: 1, reasons: [], triageState: 'saved' }
} as unknown as DiscoverResultItem
const V1 = { ...V2, id: `arxiv:${NUMBER}v1`, externalId: `${NUMBER}v1`, title: 'The first version' }
const REPO = {
  ...V2,
  ...{ id: 'github:one/two', source: 'github', kind: 'repository', externalId: 'one/two' },
  ...{ title: 'Some code', url: 'https://github.com/one/two' }
} as unknown as DiscoverResultItem
/** The row of an analysis has no number of its own. */
const rowOf = ({ externalId: _number, ...row }: DiscoverResultItem) =>
  row as unknown as DashboardItem

const STATES = ['checking', 'own', 'other', 'unknown'] as const satisfies readonly OpenedState[]
/** What the library says about the work, so that the opened record gets this state. */
const answerFor: Readonly<
  Record<
    OpenedState,
    (own: WorkVersion, others: readonly WorkVersion[]) => WorkVersion[] | 'held' | 'no'
  >
> = {
  checking: () => 'held',
  own: (own, others) => [own, ...others],
  other: (_own, others) => [...others],
  unknown: () => 'no'
}

let stored: DashboardItem | null
let applied: string[]
let asked: string[]
let fake: FakeAnalyses
beforeEach(() => {
  applied = []
  asked = []
  fake = new FakeAnalyses()
  vi.stubGlobal('navigator', navigator)
  Object.defineProperty(navigator, 'userAgent', {
    value: 'Mozilla/5.0 (Macintosh)',
    configurable: true
  })
  Element.prototype.scrollIntoView = vi.fn()
  return () => vi.unstubAllGlobals()
})

function OpenDialog() {
  const { shell } = useAppServices()
  const { dialog } = useObservable(shell)
  if (!dialog) return null
  return (
    <Dialog key={dialog.id} label={textOf(dialog.label)} onClose={shell.closeDialog}>
      {dialog.render(shell.closeDialog)}
    </Dialog>
  )
}

interface Opening {
  readonly item?: DiscoverResultItem
  readonly key?: WorkKey
  /** Opened from a search, whose results have their own number. */
  readonly isFound?: boolean
  readonly others?: readonly WorkVersion[]
  readonly props?: Partial<ItemPaneProps>
}

async function open(
  state: OpenedState,
  { item = V2, key = KEY, isFound = false, others = [], props = {} }: Opening = {}
) {
  stored = rowOf(item)
  const reader = new FakeReader()
  const { library } = reader
  const own = savedVersion(item, (item as { externalId: string }).externalId)
  const settle = async (next: OpenedState) => {
    const versions = answerFor[next](own, others)
    library.work.auto =
      versions === 'held'
        ? null
        : versions === 'no'
          ? refuse
          : (wanted) => library.recordReply(wanted)
    if (typeof versions === 'object') library.put(key, { versions })
    await act(async () => {
      if (versions === 'no') for (const call of library.work.calls) call.fail()
      else if (versions !== 'held')
        for (const call of library.work.calls) call.reply(library.recordReply(key))
      await flush()
      await flush()
    })
  }
  library.put(key, {
    marks: { saved: true },
    versions: [],
    entry: { itemKind: item.kind ?? 'paper' }
  })
  await settle(state)
  const reads = new FakeMethod<LocalResearchTarget, LocalResearchRecord | null>((target) =>
    target.kind === 'saved' && stored ? { kind: 'saved', item: stored } : null
  )
  const answers: Partial<TheRSSApi> = {
    ...fake.api,
    getLocalResearch: reads.invoke,
    getLocalAgentStatuses: () =>
      Promise.resolve([{ runner: 'claude', label: 'claude', available: true } as LocalAgentStatus]),
    shareLink: () => Promise.resolve({ shown: true }),
    getSavedSourceUpdate: (itemId) => {
      asked.push(itemId)
      return Promise.resolve({
        ...{ itemId, sessionId: 'session-9', title: 'Newer', retrievedAt: item.publishedAt },
        ...{ updatedAt: item.publishedAt, currentSourceHash: 'old', sourceHash: 'new' }
      })
    },
    applySavedSourceUpdate: ({ itemId }: SavedSourceUpdateRequest) => {
      applied.push(itemId)
      return Promise.resolve({ status: 'updated' } as never)
    }
  }
  // The capture is offered only when the application has it.
  answers.previewLlmWikiInboxCapture = () => Promise.reject(new Error('Not used'))
  answers.confirmLlmWikiInboxCapture = () => Promise.reject(new Error('Not used'))
  answers.cancelLlmWikiInboxCapture = () => Promise.reject(new Error('Not used'))
  const page = (more: Partial<ItemPaneProps> = {}) => (
    <>
      <ItemPane
        item={isFound ? item : rowOf(item)}
        sessionId={isFound ? 'session-1' : null}
        workKey={key}
        onClose={() => undefined}
        {...props}
        {...more}
      />
      <OpenDialog />
    </>
  )
  const view = renderWithServices(page(), fakeApi(reader, answers))
  await act(async () => {
    view.services.library.start()
    await flush()
    await flush()
  })
  const { triage } = view.services
  /** Another process changed the row, and the page asks again. */
  const askAgain = async (next: OpenedState) => {
    await act(async () => {
      // The first read never brings the old answer.
      library.work.auto = null
      triage.hold(item.id)(true)
      await flush()
    })
    await settle(next)
  }
  return { ...view, library, reads, page, settle, askAgain, user: userEvent.setup() }
}
type View = Awaited<ReturnType<typeof open>>

const title = () => screen.getByRole('heading', { level: 1 })
const pane = () => screen.getByRole('region', { name: readerCopy.paperRegion })
const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(`^${name}`, 'u') })
const openMore = ({ user }: View) =>
  user.click(screen.getByRole('button', { name: readerCopy.more }))
const start = () => screen.getByRole('button', { name: analysis.start })
const canStart = () => start().getAttribute('aria-disabled') !== 'true'

const ACTIONS = [
  ...['分享', '复制编号', '打开原文', '提升到知识库', '写入 Inbox', '分析', '更新收藏', '标记'],
  ...['加入项目', '摘记']
] as const
type Action = (typeof ACTIONS)[number]

/** Asks the page itself which of its actions can be used now. */
async function usable(view: View): Promise<Action[]> {
  const isOn = (element: HTMLElement | null) =>
    element !== null && !element.matches(':disabled, [aria-disabled=true]')
  const { user } = view
  const toolbar = within(pane())
  const link = toolbar.queryByRole('link', { name: readerCopy.openOriginal })
  await openMore(view)
  const entry = (name: string) =>
    isOn(
      within(screen.getByRole('menu')).queryByRole('menuitem', {
        name: new RegExp(`^${name}`, 'u')
      })
    )
  const marks = [listCopy.queue, readerCopy.dismiss].map(entry)
  marks.push(isOn(toolbar.queryByRole('button', { name: listCopy.unsave })))
  expect(new Set(marks).size).toBe(1)
  const projects = [
    entry(readerCopy.joinProjectEntry),
    isOn(toolbar.getAllByRole('button', { name: readerCopy.joinProject })[0]!)
  ]
  expect(new Set(projects).size).toBe(1)
  const answers: Omit<Record<Action, boolean>, '分析' | '摘记'> = {
    分享: entry(wikiCopy.share),
    复制编号: entry(readerCopy.copyNumber),
    打开原文: link !== null,
    提升到知识库: entry(wikiCopy.promote),
    '写入 Inbox': entry(wikiCopy.capture),
    更新收藏: entry(detailCopy.update.entry),
    标记: marks[0]!,
    加入项目: projects[0]!
  }
  await user.keyboard('{Escape}')
  await user.click(tab(TAB_NAMES.analysis))
  // Counts only what is sent. Without any text of a work, the button explains that instead.
  if (canStart()) await user.click(start())
  await act(flush)
  const 分析 = fake.fromSession.calls.length + fake.fromItem.calls.length > 0
  await user.click(tab(TAB_NAMES.notes))
  await user.type(screen.getByRole('textbox', { name: detailCopy.notes.field }), 'x')
  const 摘记 = isOn(screen.getByRole('button', { name: detailCopy.notes.save }))
  const all: Record<Action, boolean> = { ...answers, 分析, 摘记 }
  return ACTIONS.filter((name) => all[name])
}

/** Of the work and not of its content. A number names the paper and its address at arXiv. */
const OF_WORK = ['标记', '加入项目', '摘记'] as const
const OF_NUMBER = ['复制编号', '打开原文'] as const
const CONTENT = ['分享', '分析', '更新收藏'] as const
const inOrder = (names: readonly Action[]) => ACTIONS.filter((name) => names.includes(name))

describe('B2, B5: the actions of an opened record in each state', () => {
  const paperRow = { others: [savedVersion(V1, V1.externalId)] }
  const code = { item: REPO, key: itemKey(REPO.id) }
  const PAPER_ALL = [...CONTENT, '提升到知识库', ...OF_NUMBER, ...OF_WORK] as const
  const CODE_ALL = [...CONTENT, '写入 Inbox', '打开原文', ...OF_WORK] as const
  const TABLE: readonly (readonly [string, Opening, Record<OpenedState, readonly Action[]>])[] = [
    [
      'a paper from an analysis',
      paperRow,
      {
        checking: [...OF_NUMBER, ...OF_WORK],
        own: PAPER_ALL,
        other: [...OF_NUMBER, ...OF_WORK],
        unknown: [...OF_NUMBER, '摘记']
      }
    ],
    [
      'a paper from a search',
      { ...paperRow, isFound: true },
      {
        checking: [...OF_NUMBER, ...OF_WORK],
        own: PAPER_ALL,
        other: [...OF_NUMBER, ...OF_WORK],
        unknown: [...OF_NUMBER, '摘记']
      }
    ],
    [
      'code from an analysis',
      code,
      { checking: OF_WORK, own: CODE_ALL, other: OF_WORK, unknown: ['摘记'] }
    ],
    [
      'code from a search',
      { ...code, isFound: true },
      {
        // The address is what the search returned.
        checking: ['打开原文', ...OF_WORK],
        own: CODE_ALL,
        other: ['打开原文', ...OF_WORK],
        unknown: ['打开原文', '摘记']
      }
    ]
  ]
  const cases = TABLE.flatMap(([name, opening, expected]) =>
    STATES.map((state) => [name, state, opening, expected[state]] as const)
  )

  it.each(cases)('%s, “%s”', async (_name, state, opening, expected) => {
    const view = await open(state, opening)
    expect(await usable(view)).toEqual(inOrder(expected))
    expect(new Set(asked)).toEqual(new Set(state === 'own' ? [(opening.item ?? V2).id] : []))
  })

  it('explain a work without any text, and send nothing', async () => {
    const view = await open('other', code)
    await view.user.click(tab(TAB_NAMES.analysis))
    await view.user.click(start())
    expect(pane()).toHaveTextContent(analysis.nothingToAnalyze(false))
    expect([...fake.fromItem.calls, ...fake.fromSession.calls]).toEqual([])
  })

  it.each(STATES)('follow the state when it becomes “%s” later', async (state) => {
    const view = await open('own', paperRow)
    await view.askAgain(state)
    const ofWork = state === 'unknown' ? (['摘记'] as const) : OF_WORK
    const expected = state === 'own' ? PAPER_ALL : [...OF_NUMBER, ...ofWork]
    expect(await usable(view)).toEqual(inOrder(expected))
  })
})

describe('S1: the address of code from an analysis', () => {
  const code = { item: REPO, key: itemKey(REPO.id) }
  const link = () => within(pane()).queryByRole('link', { name: readerCopy.openOriginal })

  it.each(['checking', 'other', 'unknown'] as const)(
    'is the last proven one while the record is “%s”, also when the row has another one',
    async (state) => {
      const view = await open('own', code)
      expect(link()).toHaveAttribute('href', REPO.url)
      stored = rowOf({ ...REPO, title: 'Other code', url: 'https://github.com/three/four' })
      await view.askAgain(state)
      expect(link()).toHaveAttribute('href', REPO.url)
      expect(pane()).not.toHaveTextContent('Other code')
    }
  )

  it.each(['checking', 'other', 'unknown'] as const)(
    'is not there when nothing was proven yet and the record is “%s”',
    async (state) => {
      await open(state, code)
      expect(link()).toBeNull()
    }
  )
})

describe('B2: the confirmation of a newer result', () => {
  const v1 = { others: [savedVersion(V1, V1.externalId)] }
  const ask = async (view: View) => {
    await openMore(view)
    await view.user.click(screen.getByRole('menuitem', { name: detailCopy.update.entry }))
  }
  const confirm = ({ user }: View) =>
    user.click(screen.getByRole('button', { name: detailCopy.update.confirm }))

  it('replaces only the record that was opened', async () => {
    const view = await open('own', v1)
    await ask(view)
    await confirm(view)
    expect(applied).toEqual([V2.id])
  })

  it.each(['checking', 'other', 'unknown'] as const)(
    'asks the state again: “%s” by then changes nothing, also not another version',
    async (state) => {
      const view = await open('own', v1)
      await ask(view)
      await view.askAgain(state)
      await confirm(view)
      await act(flush)
      expect(applied).toEqual([])
      expect(asked).not.toContain(V1.id)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(messageTextOf(view.services)).toBe(messageCopy.recordUnknown)
    }
  )
})

describe('S2: a confirmation whose page is not there any more', () => {
  const ask = async (view: View) => {
    await openMore(view)
    await view.user.click(screen.getByRole('menuitem', { name: detailCopy.update.entry }))
  }
  const confirm = async ({ user }: View) => {
    await user.click(screen.getByRole('button', { name: detailCopy.update.confirm }))
    await act(flush)
  }

  it('changes nothing after the reader was closed', async () => {
    const view = await open('own')
    await ask(view)
    view.rerender(<OpenDialog />)
    await confirm(view)
    expect(applied).toEqual([])
    expect(messageTextOf(view.services)).toBe(messageCopy.recordUnknown)
  })

  it.each([
    ['source', { item: { ...V2, source: 'openalex' } as unknown as DiscoverResultItem }],
    ['search', { sessionId: 'session-2' }]
  ])('changes nothing when the same number is from another %s', async (_name, change) => {
    const view = await open('own', { isFound: true })
    await ask(view)
    view.rerender(view.page(change))
    await confirm(view)
    expect(applied).toEqual([])
  })
})

describe('N5: the update in an open menu', () => {
  it.each(['checking', 'other', 'unknown'] as const)(
    'stays in its place with the focus when the record becomes “%s”',
    async (state) => {
      const onClose = vi.fn()
      const view = await open('own', { props: { onClose } })
      await openMore(view)
      const menu = screen.getByRole('menu')
      const names = () =>
        within(menu)
          .getAllByRole('menuitem')
          .map(({ textContent }) => textContent)
      const entry = within(menu).getByRole('menuitem', { name: detailCopy.update.entry })
      const at = names().indexOf(detailCopy.update.entry)
      act(() => entry.focus())
      await view.askAgain(state)
      expect(entry).toHaveFocus()
      expect(entry).toHaveAttribute('aria-disabled', 'true')
      expect(names().indexOf(detailCopy.update.entry)).toBe(at)
      await view.user.keyboard('{Enter}')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(menu).toBeInTheDocument()
      // The keys still start from it.
      await view.user.keyboard('{ArrowUp}')
      expect(menu.contains(document.activeElement)).toBe(true)
      expect(entry).not.toHaveFocus()
      await view.user.keyboard('{Escape}')
      expect(screen.queryByRole('menu')).toBeNull()
      expect(onClose).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: readerCopy.more })).toHaveFocus()
      expect(applied).toEqual([])
      // A menu that is opened now has no such entry.
      await openMore(view)
      expect(screen.queryByRole('menuitem', { name: detailCopy.update.entry })).toBeNull()
    }
  )

  it('can be used again when the record is proven while the menu is open', async () => {
    const view = await open('own')
    await openMore(view)
    const entry = screen.getByRole('menuitem', { name: detailCopy.update.entry })
    act(() => entry.focus())
    await view.askAgain('checking')
    await view.settle('own')
    expect(entry).toHaveFocus()
    expect(entry).not.toHaveAttribute('aria-disabled')
    await view.user.keyboard('{Enter}')
    expect(screen.getByRole('dialog')).toHaveTextContent('Newer')
  })
})

describe('B5: a page that is checked and then proven', () => {
  const others = [savedVersion(V1, V1.externalId)]

  it('says that it is checked, and neither refuses an analysis nor leads elsewhere', async () => {
    const view = await open('checking', { others, props: { initialTab: 'analysis' } })
    expect(pane()).toHaveTextContent('正在核实本机记录')
    expect(pane()).not.toHaveTextContent('不能分析')
    expect(screen.queryByRole('button', { name: /^查看 v/u })).toBeNull()
    expect(pane().textContent.split(NUMBER)).toHaveLength(2)
    expect(canStart()).toBe(false)
    await view.settle('own')
    expect(pane()).not.toHaveTextContent('正在核实本机记录')
    expect(title()).toHaveTextContent(V2.title)
    expect(canStart()).toBe(true)
  })

  it('has its title from the first moment when the library knows the work', async () => {
    const view = await open('own', { others })
    const known = view.library
    known.put(KEY, { entry: { title: { text: V2.title, from: 'item' } } })
    await act(async () => {
      view.services.records.read(KEY)
      await flush()
    })
    view.rerender(<p>Another page</p>)
    known.work.auto = null
    const titles: (string | null)[] = []
    const watch = new MutationObserver(() => titles.push(title().textContent))
    watch.observe(document.body, { childList: true, characterData: true, subtree: true })
    view.rerender(view.page())
    await act(flush)
    expect(title()).toHaveTextContent(V2.title)
    await view.settle('own')
    watch.disconnect()
    expect(new Set(titles)).toEqual(new Set([V2.title]))
  })

  it.each(['own', 'other'] as const)(
    'keeps the open menu and its focus when it becomes “%s”',
    async (state) => {
      const view = await open('checking', { others })
      await openMore(view)
      const menu = screen.getByRole('menu')
      const focused = screen.getByRole('menuitem', { name: listCopy.queue })
      act(() => focused.focus())
      const names = () =>
        within(menu)
          .getAllByRole('menuitem')
          .map(({ textContent }) => textContent)
      const before = names()
      await view.settle(state)
      expect(menu).toBeInTheDocument()
      expect(focused).toHaveFocus()
      const isEnabled = (name: string) =>
        !within(menu)
          .getByRole('menuitem', { name: new RegExp(`^${name}`, 'u') })
          .matches(':disabled')
      expect(isEnabled(wikiCopy.share)).toBe(state === 'own')
      // Nothing changes its place; only the update is new.
      const shared = names().filter((name) => name !== detailCopy.update.entry)
      expect(shared.map((name) => name.slice(0, 3))).toEqual(before.map((name) => name.slice(0, 3)))
    }
  )

  it('keeps the tab, the draft, its focus and the place of the page', async () => {
    const view = await open('checking', { others })
    await view.user.click(tab(TAB_NAMES.notes))
    const draft = screen.getByRole('textbox', { name: detailCopy.notes.field })
    await view.user.type(draft, 'still here')
    const place = document.querySelector('.tr-scroll')!
    place.scrollTop = 40
    await view.settle('own')
    expect(draft).toBeInTheDocument()
    expect(draft).toHaveValue('still here')
    expect(draft).toHaveFocus()
    expect(document.querySelector('.tr-scroll')).toBe(place)
    expect(place.scrollTop).toBe(40)
  })

  describe('closes the menu for another object, so that no entry can act on it', () => {
    const closed = async (view: View, props: Partial<ItemPaneProps>) => {
      await openMore(view)
      view.rerender(view.page(props))
      expect(screen.queryByRole('menu')).toBeNull()
    }
    const other = { ...V2, id: 'arxiv:2601.00777v1', externalId: '2601.00777v1' }
    const next = { item: rowOf(other), workKey: arxivKey('2601.00777') }

    it.each(STATES)('another paper, while the first one is “%s”', async (state) => {
      await closed(await open(state, { others }), next)
    })
    it.each(STATES)('another search, while the first one is “%s”', async (state) => {
      const view = await open(state, { others, isFound: true })
      await closed(view, { sessionId: 'session-2' })
    })
  })
})

it('B7: the library of a newer application leaves no retry in any tab', async () => {
  const old = fake.add(V2.id)
  fake.read.auto = refuse
  const failWith = (problem: 'newer' | 'busy') => (library: FakeLibrary) => library.fail(problem)
  for (const [problem, isOffered] of [
    ['newer', false],
    ['busy', true]
  ] as const) {
    const view = await open('unknown', { props: { analysisId: old.id } })
    failWith(problem)(view.library)
    await act(async () => {
      view.services.library.retry()
      await flush()
      await flush()
    })
    let count = 0
    for (const name of [TAB_NAMES.reading, TAB_NAMES.analysis, TAB_NAMES.relations]) {
      await view.user.click(tab(name))
      await act(flush)
      count += screen.queryAllByRole('button', { name: itemCopy.retry }).length
    }
    expect(count > 0).toBe(isOffered)
    expect(pane()).not.toHaveTextContent(libraryCopy.unknown)
    view.unmount()
  }
})

describe('the place of a write when the record cannot be read again', () => {
  const FOUND = { kind: 'session', sessionId: 'session-1', itemId: V2.id }
  const WORK = { kind: 'work' }
  const others = [savedVersion(V1, V1.externalId)]
  const marks = [listCopy.unsave, readerCopy.joinProject]
  const toolbar = (name: string) => within(pane()).getAllByRole('button', { name })[0]!
  const save = () => screen.getByRole('button', { name: detailCopy.notes.save })
  const field = () => screen.getByRole('textbox', { name: detailCopy.notes.field })
  const write = async (view: View, text: string) => {
    await view.user.click(tab(TAB_NAMES.notes))
    await view.user.type(field(), text)
    await view.user.click(save())
    await act(flush)
  }
  const notes = ({ library }: View) =>
    library.changes().filter((change) => change.kind === 'add-note')
  /** A search result that nothing is stored for. */
  const forget = ({ library, services }: View) => {
    library.works.delete(KEY)
    return act(async () => {
      services.library.request([KEY], true)
      services.records.read(KEY)
      await flush()
    })
  }

  it.each([
    ['a search result', true],
    ['a saved record', false]
  ])(
    'of %s: the note goes to the work, and to the record after a good answer',
    async (_n, isFound) => {
      const view = await open('own', { others, isFound })
      await view.askAgain('unknown')
      await write(view, 'After the failure')
      expect(notes(view)).toMatchObject([{ key: KEY, origin: WORK, text: 'After the failure' }])
      await view.user.click(tab(TAB_NAMES.reading))
      view.library.work.auto = (key) => view.library.recordReply(key)
      await view.user.click(screen.getByRole('button', { name: itemCopy.retry }))
      await act(flush)
      await write(view, 'After the answer')
      // A saved row stands for the result as before.
      expect(notes(view).at(-1)).toMatchObject({ origin: { kind: 'item', itemId: V2.id } })
    }
  )

  it.each(['the row', 'the work'])(
    'the marks and projects stop when %s fails, also while it is read again',
    async (what) => {
      const view = await open('own', { others })
      const { library, reads, services, user } = view
      const [rowAnswer, workAnswer] = [reads.auto, library.work.auto]
      if (what === 'the row') reads.auto = refuse
      else library.work.auto = refuse
      await act(async () => {
        services.triage.hold(V2.id)(true)
        await flush()
        await flush()
      })
      for (const name of marks) expect(toolbar(name)).toBeDisabled()
      reads.auto = what === 'the row' ? null : rowAnswer
      library.work.auto = what === 'the row' ? workAnswer : null
      await user.click(screen.getByRole('button', { name: itemCopy.retry }))
      await act(flush)
      for (const name of marks) expect(toolbar(name)).toBeDisabled()
      const count = library.changes().length
      for (const name of marks) await user.click(toolbar(name))
      expect(library.changes()).toHaveLength(count)
      await act(async () => {
        if (what === 'the row') reads.last.reply({ kind: 'saved', item: stored! })
        else for (const call of library.work.calls) call.reply(library.recordReply(KEY))
        await flush()
        await flush()
      })
      for (const name of marks) expect(toolbar(name)).toBeEnabled()
    }
  )

  it('of a result that the library does not have: the note goes to the result', async () => {
    const view = await open('own', { isFound: true })
    await forget(view)
    expect(view.library.stateOf(KEY).isStored).toBe(false)
    await view.askAgain('unknown')
    await write(view, 'The first note')
    expect(notes(view)).toMatchObject([{ key: KEY, origin: FOUND }])
  })

  it('a refused note stays with a reason, and is saved once after a good answer', async () => {
    const view = await open('own', { others, isFound: true })
    await view.askAgain('unknown')
    const { library, services, user } = view
    const { auto } = library.change
    library.change.auto = () =>
      library.reply({
        ...{ result: 'refused', reason: 'missing', works: [], projects: null, notes: null }
      } as never)
    await write(view, 'Kept')
    expect(messageTextOf(services)).toBe(libraryCopy.refused.missingNoteWork)
    expect(field()).toHaveValue('Kept')
    expect(library.texts(KEY)).toEqual([])
    library.change.auto = auto
    await user.click(tab(TAB_NAMES.reading))
    library.work.auto = (key) => library.recordReply(key)
    await user.click(screen.getByRole('button', { name: itemCopy.retry }))
    await act(flush)
    await user.click(tab(TAB_NAMES.notes))
    expect(field()).toHaveValue('Kept')
    await user.click(save())
    await act(flush)
    expect(library.texts(KEY)).toEqual(['Kept'])
    expect(field()).toHaveValue('')
    expect(save()).toBeDisabled()
  })

  it.each([
    ['a search result', true],
    ['a saved record', false]
  ])(
    'of %s whose row is another paper now: every write names the opened work',
    async (_n, isFound) => {
      const view = await open('other', { others, isFound })
      await write(view, 'About the opened paper')
      expect(notes(view)).toMatchObject([{ key: KEY, origin: WORK }])
      await view.user.click(toolbar(listCopy.unsave))
      await act(flush)
      expect(view.library.changes().every((change) => 'key' in change && change.key === KEY)).toBe(
        true
      )
      expect(view.library.changes().at(-1)).toMatchObject({ mark: 'saved', value: false })
    }
  )

  it('without a work nothing can be written, and the page says why', async () => {
    stored = rowOf(V2)
    const reader = new FakeReader()
    const reads = new FakeMethod<LocalResearchTarget, LocalResearchRecord | null>(refuse)
    renderWithServices(
      <ItemPane item={rowOf(V2)} sessionId={null} onClose={() => undefined} />,
      fakeApi(reader, { ...fake.api, getLocalResearch: reads.invoke })
    )
    await act(flush)
    await userEvent.setup().click(tab(TAB_NAMES.notes))
    expect(pane()).toHaveTextContent(detailCopy.notes.noWork)
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})
