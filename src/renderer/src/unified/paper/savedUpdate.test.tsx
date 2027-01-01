// @vitest-environment jsdom

import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  SavedSourceUpdateCandidate,
  SavedSourceUpdateRequest,
  SavedSourceUpdateResult,
  SavedSourceUpdateStatus
} from '../../../../shared/savedSourceUpdate'
import type { WorkVersion } from '../../../../shared/library'
import type { LocalResearchRecord, LocalResearchTarget } from '../../../../shared/localResearch'
import { arxivKey } from '../app/fakeLibrary.testSupport'
import { fakeApi, messageTextOf, renderWithServices } from '../app/services.testSupport'
import { useAppServices, useObservable } from '../app/services'
import { SurfaceContext } from '../app/surface'
import { Dialog } from '../components/Dialog'
import { detailCopy } from '../copy/detail'
import { messageCopy, readerCopy } from '../copy/common'
import { textOf } from '../copy/language'
import { FakeMethod, flush, FakeReader, refuse } from '../today/fakeReader.testSupport'
import { versionOf } from './analysis/analysis.testSupport'
import { holdEnter } from './notes/press.testSupport'
import { WorkPane } from './WorkPane'

const copy = detailCopy.update
const NUMBER = '2601.00001'
const KEY = arxivKey(NUMBER)
const V1 = versionOf(`arxiv:${NUMBER}v1`, { title: 'Saved title', saved: true })
const FOUND: SavedSourceUpdateCandidate = {
  ...{ itemId: V1.itemId, sessionId: 'session-2', title: 'Newer title' },
  retrievedAt: new Date(2026, 11, 19, 9).toISOString(),
  updatedAt: '2026-12-18T00:00:00.000Z',
  ...{ currentSourceHash: 'old', sourceHash: 'new' }
}

let reader: FakeReader
let find: FakeMethod<string, SavedSourceUpdateCandidate | null>
let apply: FakeMethod<SavedSourceUpdateRequest, SavedSourceUpdateResult>
const result = (status: SavedSourceUpdateStatus) =>
  ({ status, item: null }) as unknown as SavedSourceUpdateResult
/** The row after the update: the content of the search, and the time when that was made. */
const REPLACED = {
  ...{ ...V1, title: 'Newer title', summary: 'Newer abstract', authors: ['B. Author'] },
  obtainedAt: FOUND.retrievedAt
}
/** What the main process does before it answers. It counts this like a write of another process. */
const replace = (row: WorkVersion = REPLACED) => {
  reader.library.changeOutside(() => reader.library.put(KEY, { versions: [row] }))
  find.auto = () => null
}
/** The candidate as the stored search has it. */
let searched: FakeMethod<LocalResearchTarget, LocalResearchRecord | null>
const foundRecord = (extra: object = {}) => {
  const { itemId } = REPLACED
  const snapshot = { id: FOUND.sessionId, items: [{ ...REPLACED, id: itemId, ...extra }] }
  return { kind: 'discover', itemId, snapshot } as unknown as LocalResearchRecord
}

// A date of another year is shown with its year, so the day of the run must not matter. Only `Date`
// stands still; the timers stay real.
beforeEach(() => void vi.setSystemTime(new Date(2026, 11, 31, 12)))
afterEach(() => void vi.useRealTimers())
beforeEach(() => {
  reader = new FakeReader()
  searched = new FakeMethod<LocalResearchTarget, LocalResearchRecord | null>(() => foundRecord())
  reader.library.put(KEY, { marks: { saved: true }, versions: [V1] })
  find = new FakeMethod<string, SavedSourceUpdateCandidate | null>(() => FOUND)
  apply = new FakeMethod(() => {
    replace()
    return result('updated')
  })
  Element.prototype.scrollIntoView = vi.fn()
})

/** The one dialog of the application, without the rest of its frame. */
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
const page = (
  <>
    <WorkPane workKey={KEY} entry={null} onClose={vi.fn()} />
    <OpenDialog />
  </>
)
async function show(content = page) {
  const api = fakeApi(reader, {
    getSavedSourceUpdate: find.invoke,
    applySavedSourceUpdate: apply.invoke,
    getLocalResearch: searched.invoke
  })
  const view = renderWithServices(content, api)
  await act(flush)
  await act(flush)
  const user = userEvent.setup()
  return {
    ...view,
    user,
    message: () => messageTextOf(view.services),
    openMenu: () => user.click(screen.getByRole('button', { name: readerCopy.more }))
  }
}
type Shown = Awaited<ReturnType<typeof show>>
const pane = () => screen.getByRole('region', { name: readerCopy.paperRegion })
const entry = () => screen.queryByRole('menuitem', { name: new RegExp(copy.entry) })
/** It keeps its place and the focus, and a press does nothing. */
const expectOff = () => expect(entry()).toHaveAttribute('aria-disabled', 'true')
const confirm = () => screen.getByRole('button', { name: copy.confirm })
async function begin({ openMenu, user }: Shown) {
  await openMenu()
  await user.click(entry()!)
}
const settle = () =>
  act(async () => {
    await flush()
    await flush()
  })
const NOTICE = '有较新的检索结果（12月19日）'

describe('W14: a newer search result of a saved item', () => {
  it('W14-ok: is named, explained and confirmed before it replaces the saved text', async () => {
    const view = await show()
    expect(pane()).toHaveTextContent(NOTICE)
    await begin(view)
    expect(screen.getByRole('dialog')).toHaveTextContent('Newer title')
    expect(screen.getByRole('dialog')).toHaveTextContent(
      '会替换收藏中保存的标题和摘要。已有的分析会保留，并可能显示“已过期”。'
    )
    expect(apply.count).toBe(0)
    await view.user.click(confirm())
    await settle()
    expect(apply.calls.map(({ args }) => args)).toEqual([
      { itemId: V1.itemId, sessionId: 'session-2', expectedSourceHash: 'old', sourceHash: 'new' }
    ])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(view.message()).toBe('已更新为 12月19日的检索结果')
    expect(view.services.undo.getSnapshot().available).toBe(false)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Newer title')
    expect(pane()).not.toHaveTextContent(NOTICE)
    await view.openMenu()
    expect(entry()).toBeNull()
  })

  it('W14-ok: nothing is written when the user does not confirm', async () => {
    const view = await show()
    await begin(view)
    await view.user.click(screen.getByRole('button', { name: copy.cancel }))
    expect(apply.count).toBe(0)
    expect(pane()).toHaveTextContent(NOTICE)
  })

  it('W14-ok: is not looked for when the work is not saved or was dismissed', async () => {
    reader.library.put(KEY, { marks: { saved: false } })
    const first = await show()
    expect(find.count).toBe(0)
    first.unmount()
    reader.library.put(KEY, { marks: { saved: true, dismissed: true } })
    await show()
    expect(find.count).toBe(0)
    expect(pane()).not.toHaveTextContent(NOTICE)
  })

  it('W14-ok: is looked for again when the user comes back to the page with the open work', async () => {
    find.auto = () => null
    /** The page stays in the document while another one is shown. */
    function Pages() {
      const [active, setActive] = useState(true)
      return (
        <>
          <button onClick={() => setActive(!active)}>Other page</button>
          <SurfaceContext value={{ id: 'library', active }}>
            <WorkPane workKey={KEY} entry={null} onClose={vi.fn()} />
          </SurfaceContext>
        </>
      )
    }
    const { user } = await show(<Pages />)
    const before = find.count
    expect(before).toBeGreaterThan(0)
    await user.click(screen.getByText('Other page'))
    find.auto = () => FOUND
    await settle()
    expect(find.count).toBe(before)
    expect(pane()).not.toHaveTextContent(NOTICE)
    await user.click(screen.getByText('Other page'))
    await settle()
    expect(find.count).toBe(before + 1)
    expect(pane()).toHaveTextContent(NOTICE)
  })

  it('W14-fail: a check without an answer shows no line, and the entry says so', async () => {
    find.auto = refuse
    const { openMenu } = await show()
    expect(pane()).not.toHaveTextContent('较新的检索结果')
    await openMenu()
    expectOff()
    expect(entry()).toHaveTextContent('无法检查')
  })

  it.each([
    ['conflict', '内容已经改变，没有更新。'],
    ['unavailable', '这条收藏已不可用，没有更新。']
  ] as const)('W14-fail: “%s” is said in the reader, and it looks again', async (status, text) => {
    apply.auto = () => result(status)
    const view = await show()
    const before = find.count
    await begin(view)
    await view.user.click(confirm())
    await settle()
    expect(pane()).toHaveTextContent(text)
    expect(find.count).toBe(before + 1)
    // The next action ends the text of this one.
    apply.auto = () => result('unchanged')
    find.auto = () => null
    await begin(view)
    await view.user.click(confirm())
    await settle()
    expect(pane()).not.toHaveTextContent(text)
    expect(pane()).not.toHaveTextContent(NOTICE)
    expect(view.message()).toBeUndefined()
  })

  const lose = async (happens: () => void) => {
    apply.auto = () => {
      happens()
      return refuse()
    }
    const view = await show()
    await begin(view)
    await view.user.click(confirm())
    await settle()
    expect(apply.count).toBe(1)
    return view
  }

  it('W14-lost: the row, its time and the stored search tell that it was replaced', async () => {
    const view = await lose(() => replace())
    expect(view.message()).toBe(copy.done(FOUND.retrievedAt))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Newer title')
    expect(searched.calls.map(({ args }) => args)).toEqual([
      { kind: 'discover', sessionId: 'session-2', itemId: V1.itemId }
    ])
  })

  it('W14-lost: equal check values of a candidate that is still offered prove nothing', async () => {
    // Only the authors differ, and the value of the analyses does not have them.
    const same = { ...FOUND, title: V1.title, sourceHash: 'old' }
    find.auto = () => same
    const view = await lose(() => undefined)
    expect(pane()).toHaveTextContent(copy.failed)
    expect(view.message()).toBeUndefined()
    expect(pane()).toHaveTextContent(NOTICE)
  })

  it.each([
    ['is not of the work any more', () => replace({ ...REPLACED, itemId: 'arxiv:2601.00777v1' })],
    ['has other authors', () => replace({ ...REPLACED, authors: ['A. Author'] })],
    ['has another text', () => replace({ ...REPLACED, summary: 'A third text' })],
    ['has another number', () => replace({ ...REPLACED, externalId: `${NUMBER}v3` })],
    ['is from another time', () => replace({ ...REPLACED, obtainedAt: V1.obtainedAt })],
    ['has only an estimated time', () => replace({ ...REPLACED, about: true })],
    [
      'cannot be compared, because the search is gone',
      () => {
        replace()
        searched.auto = () => null
      }
    ],
    [
      'cannot be compared, because the search cannot be read',
      () => {
        replace()
        searched.auto = refuse
      }
    ],
    [
      'cannot be compared, because the work cannot be read',
      () => {
        replace()
        reader.library.work.auto = refuse
      }
    ]
  ])('W14-lost: it is unknown when the row %s', async (_name, happens) => {
    const view = await lose(happens)
    expect(pane()).toHaveTextContent(copy.unknown)
    expect(view.message()).toBeUndefined()
  })

  it.each([
    ['is still there', () => FOUND, copy.failed],
    ['cannot be read', refuse, copy.unknown],
    ['is a third one', () => ({ ...FOUND, currentSourceHash: 'other' }), copy.unknown]
  ])('W14-lost: when the old text %s, nothing else is claimed', async (_name, left, text) => {
    await lose(() => {
      find.auto = left
    })
    expect(pane()).toHaveTextContent(text)
  })

  it('W14-lost: can be read again beside the words, which stay until that is done', async () => {
    const view = await lose(() => {
      replace()
      find.auto = refuse
    })
    expect(pane()).toHaveTextContent('无法确认收藏是否已更新，请重新读取后核对。')
    const reread = () => screen.getByRole('button', { name: '重新读取' })
    await view.openMenu()
    expectOff()
    await view.user.keyboard('{Escape}')
    await view.user.click(reread())
    await settle()
    expect(pane()).toHaveTextContent(copy.unknown)
    find.auto = () => null
    const reads = reader.library.states.count
    await view.user.click(reread())
    await settle()
    expect(reader.library.states.count).toBeGreaterThan(reads)
    expect(pane()).not.toHaveTextContent(copy.unknown)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Newer title')
    expect(apply.count).toBe(1)
  })

  it('W14-again: one write at a time, also for a key that stays down', async () => {
    apply.auto = null
    const view = await show()
    await begin(view)
    await holdEnter(confirm)
    expect(apply.count).toBe(1)
    await view.openMenu()
    expectOff()
    expect(entry()).toHaveTextContent(copy.writing)
    replace()
    await act(async () => {
      apply.last.reply(result('updated'))
      await flush()
    })
    expect(apply.count).toBe(1)
  })

  it('W14-away: the end does not cover a newer message', async () => {
    apply.auto = null
    const view = await show()
    await begin(view)
    await view.user.click(confirm())
    const { beginAction, notify } = view.services
    act(() => void notify({ text: () => 'Something newer' }, beginAction()))
    replace()
    await act(async () => {
      apply.last.reply(result('updated'))
      await flush()
      await flush()
    })
    expect(view.message()).toBe('Something newer')
    // The reader of the item says it.
    expect(pane()).toHaveTextContent('已更新为 12月19日的检索结果')
  })

  describe('R4: two versions of one work', () => {
    const V2 = versionOf(`arxiv:${NUMBER}v2`, { title: 'Second', saved: true })
    beforeEach(() => {
      reader.library.put(KEY, { marks: { saved: true }, versions: [V1, V2] })
      find.auto = (itemId) => ({ ...FOUND, itemId })
      apply.auto = null
    })

    it('W14-again: the second one waits until the first one has ended', async () => {
      const view = await show()
      await begin(view)
      await view.user.click(confirm())
      await view.user.click(screen.getByRole('button', { name: 'v2' }))
      await settle()
      await view.openMenu()
      expectOff()
      expect(entry()).toHaveTextContent(copy.writing)
      await view.user.keyboard('{Escape}')
      await act(async () => {
        apply.last.reply(result('unchanged'))
        await flush()
      })
      await view.openMenu()
      expect(entry()).toBeEnabled()
      expect(entry()).not.toHaveAttribute('aria-disabled')
      expect(apply.calls.map(({ args }) => args.itemId)).toEqual([V1.itemId])
    })

    it('W14-again: a confirmation that was already open is refused too', async () => {
      const view = await show()
      const { updates } = view.services.analysis
      const write = (itemId: string) =>
        updates.write({ itemId, workKey: KEY, line: KEY }, { ...FOUND, itemId })
      await act(async () => {
        void write(V1.itemId)
        void write(V2.itemId)
        await flush()
      })
      expect(apply.count).toBe(1)
      expect(view.message()).toBe(messageCopy.undoBusy)
    })
  })

  it('W14-away: an old answer does not replace a newer one', async () => {
    find.auto = null
    const view = await show()
    await act(async () => {
      void view.services.analysis.updates.check(V1.itemId)
      find.calls.at(-1)!.reply(null)
      await flush()
      find.calls[0]!.reply(FOUND)
      await flush()
    })
    expect(pane()).not.toHaveTextContent(NOTICE)
  })
})
